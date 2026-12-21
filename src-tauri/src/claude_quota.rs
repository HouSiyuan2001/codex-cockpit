//! Claude subscription limits (5-hour and weekly), the same figures
//! Claude Code's `/usage` shows.
//!
//! The Claude Code OAuth login is read from the macOS Keychain item
//! `Claude Code-credentials`, or from `<config>/.credentials.json` on Windows
//! and Linux. Cockpit keeps the access token in memory. Claude Code handles
//! renewal in its own credential store.
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::{Duration, Instant};
use tokio::io::AsyncReadExt;
use tokio::process::Command;
use tokio::sync::Mutex;

const USAGE_URL: &str = "https://api.anthropic.com/api/oauth/usage";
const OAUTH_BETA: &str = "oauth-2025-04-20";
const MAX_RESPONSE_BYTES: usize = 256 * 1024;
const MIN_REFRESH: Duration = Duration::from_secs(55);
const MIN_MANUAL_REFRESH: Duration = Duration::from_secs(10);
const RATE_LIMIT_FALLBACK: Duration = Duration::from_secs(5 * 60);
const FAILURE_BACKOFF: Duration = Duration::from_secs(15 * 60);
const RENEWAL_TIMEOUT: Duration = Duration::from_secs(45);
const REFRESH_MESSAGE_TIMEOUT: Duration = Duration::from_secs(20);
/// Serializes login and renewal so Claude Code never updates its credentials concurrently.
static CLAUDE_AUTH_RUNNING: std::sync::atomic::AtomicBool =
    std::sync::atomic::AtomicBool::new(false);
#[cfg(target_os = "macos")]
const KEYCHAIN_SERVICE: &str = "Claude Code-credentials";

/// Local-only override for a previously configured loopback HTTP proxy.
pub(crate) struct ClaudeNetwork {
    client: reqwest::Client,
    proxy: Option<String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct LocalProxy {
    port: std::num::NonZeroU16,
}

const PROXY_CONFIG_ERROR: &str = "Claude local proxy configuration is invalid.";

impl ClaudeNetwork {
    pub(crate) fn load(
        data_dir: &Path,
        default_client: &reqwest::Client,
    ) -> Result<Self, &'static str> {
        let path = data_dir.join("claude-proxy.json");
        let file = match std::fs::File::open(&path) {
            Ok(file) => file,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                return Ok(Self {
                    client: default_client.clone(),
                    proxy: None,
                });
            }
            Err(_) => return Err(PROXY_CONFIG_ERROR),
        };
        let mut raw = Vec::new();
        std::io::Read::read_to_end(&mut std::io::Read::take(file, 257), &mut raw)
            .map_err(|_| PROXY_CONFIG_ERROR)?;
        if raw.len() > 256 {
            return Err(PROXY_CONFIG_ERROR);
        }
        let config: LocalProxy = serde_json::from_slice(&raw).map_err(|_| PROXY_CONFIG_ERROR)?;
        let proxy = format!("http://127.0.0.1:{}", config.port);
        // An explicitly selected proxy must never fall back to the system route.
        let client = crate::http_client_builder()
            .proxy(reqwest::Proxy::all(proxy.as_str()).map_err(|_| PROXY_CONFIG_ERROR)?)
            .build()
            .map_err(|_| PROXY_CONFIG_ERROR)?;
        Ok(Self {
            client,
            proxy: Some(proxy),
        })
    }

    fn apply_to_command(&self, command: &mut Command) {
        if let Some(proxy) = &self.proxy {
            for key in [
                "HTTP_PROXY",
                "HTTPS_PROXY",
                "ALL_PROXY",
                "http_proxy",
                "https_proxy",
                "all_proxy",
            ] {
                command.env(key, proxy);
            }
            command.env("NO_PROXY", "").env("no_proxy", "");
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ClaudeQuotaWindow {
    pub used_percent: f64,
    pub resets_at: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClaudeQuota {
    /// ok | stale | signed_out | unavailable
    pub status: &'static str,
    pub five_hour: Option<ClaudeQuotaWindow>,
    pub seven_day: Option<ClaudeQuotaWindow>,
    pub seven_day_opus: Option<ClaudeQuotaWindow>,
    pub seven_day_sonnet: Option<ClaudeQuotaWindow>,
    pub plan: Option<String>,
    pub observed_at: Option<String>,
    pub message: Option<&'static str>,
    #[serde(skip)]
    extra_usage_enabled: bool,
}

impl ClaudeQuota {
    pub(crate) fn failure(status: &'static str, message: &'static str) -> Self {
        Self {
            status,
            five_hour: None,
            seven_day: None,
            seven_day_opus: None,
            seven_day_sonnet: None,
            plan: None,
            observed_at: None,
            message: Some(message),
            extra_usage_enabled: false,
        }
    }
    pub(crate) fn with_recent_snapshot(
        mut self,
        snapshot: crate::claude_quota_sync::Snapshot,
        now: DateTime<Utc>,
    ) -> Self {
        if self.status != "unavailable" || !snapshot.valid(now) {
            return self;
        }
        let keep_window = |window: &ClaudeQuotaWindow| match window.resets_at.as_deref() {
            Some(reset) => DateTime::parse_from_rfc3339(reset).is_ok_and(|reset| reset > now),
            None => snapshot.observed_at >= now - chrono::Duration::minutes(15),
        };
        let five_hour = snapshot.five_hour.filter(keep_window);
        let seven_day = snapshot.seven_day.filter(keep_window);
        if five_hour.is_some() || seven_day.is_some() {
            self.status = "stale";
            self.observed_at = Some(snapshot.observed_at.to_rfc3339());
            self.five_hour = five_hour;
            self.seven_day = seven_day;
        }
        self
    }
}

struct Credential {
    token: String,
    expires_at_ms: Option<i64>,
    plan: Option<String>,
    has_refresh_token: bool,
    config_directory: Option<PathBuf>,
}

impl Credential {
    fn is_expired(&self) -> bool {
        self.expires_at_ms
            .is_some_and(|expires| expires <= Utc::now().timestamp_millis())
    }
}

#[derive(Default)]
struct QuotaState {
    account: Option<String>,
    credential: Option<Credential>,
    last_good: Option<ClaudeQuota>,
    last_attempt: Option<(Instant, DateTime<Utc>)>,
    last_result: Option<ClaudeQuota>,
    backoff_until: Option<Instant>,
    last_renewal_attempt: Option<Instant>,
    refresh_attempted_since_active_window: bool,
}

static STATE: Mutex<Option<QuotaState>> = Mutex::const_new(None);

fn parse_credential(raw: &str) -> Option<Credential> {
    let value: Value = serde_json::from_str(raw.trim()).ok()?;
    let oauth = value.get("claudeAiOauth").unwrap_or(&value);
    let token = oauth.get("accessToken")?.as_str()?.trim();
    if token.is_empty() {
        return None;
    }
    Some(Credential {
        token: token.to_string(),
        expires_at_ms: oauth.get("expiresAt").and_then(Value::as_i64),
        plan: oauth
            .get("subscriptionType")
            .and_then(Value::as_str)
            .map(|plan| plan.chars().take(32).collect()),
        has_refresh_token: oauth
            .get("refreshToken")
            .and_then(Value::as_str)
            .is_some_and(|token| !token.trim().is_empty()),
        config_directory: None,
    })
}

fn credential_files() -> Vec<PathBuf> {
    crate::claude_usage::config_roots()
        .into_iter()
        .map(|root| root.join(".credentials.json"))
        .collect()
}

#[cfg(target_os = "macos")]
async fn read_keychain() -> Option<String> {
    let output = tokio::time::timeout(
        Duration::from_secs(60),
        Command::new("/usr/bin/security")
            .args(["find-generic-password", "-s", KEYCHAIN_SERVICE, "-w"])
            .kill_on_drop(true)
            .output(),
    )
    .await
    .ok()?
    .ok()?;
    output
        .status
        .success()
        .then(|| String::from_utf8(output.stdout).ok())
        .flatten()
}

#[cfg(not(target_os = "macos"))]
async fn read_keychain() -> Option<String> {
    None
}

async fn load_credential() -> Option<Credential> {
    if let Some(credential) = read_keychain().await.as_deref().and_then(parse_credential) {
        return Some(credential);
    }
    credential_files().into_iter().find_map(|path| {
        let mut credential = parse_credential(&std::fs::read_to_string(&path).ok()?)?;
        credential.config_directory = path.parent().map(Path::to_path_buf);
        Some(credential)
    })
}

fn claude_program() -> Option<PathBuf> {
    let mut directories = Vec::new();
    if let Some(path) = std::env::var_os("PATH") {
        directories.extend(std::env::split_paths(&path).filter(|dir| dir.is_absolute()));
    }
    if let Some(home) = dirs::home_dir() {
        directories.push(home.join(".local/bin"));
    }
    #[cfg(target_os = "macos")]
    {
        directories.push(PathBuf::from("/opt/homebrew/bin"));
        directories.push(PathBuf::from("/usr/local/bin"));
    }
    #[cfg(windows)]
    {
        if let Some(roaming) = dirs::data_dir() {
            directories.push(roaming.join("npm"));
        }
        if let Some(local) = dirs::data_local_dir() {
            directories.push(local.join("Programs/Claude"));
            directories.push(local.join("Microsoft/WinGet/Links"));
        }
        if let Some(program_files) = std::env::var_os("ProgramFiles") {
            directories.push(PathBuf::from(program_files).join("WinGet/Links"));
        }
    }
    #[cfg(target_os = "linux")]
    {
        if let Some(prefix) = std::env::var_os("NPM_CONFIG_PREFIX")
            .map(PathBuf::from)
            .filter(|prefix| prefix.is_absolute())
        {
            directories.push(prefix.join("bin"));
        }
        if let Some(home) = dirs::home_dir() {
            directories.push(home.join(".npm-global/bin"));
        }
        directories.push(PathBuf::from("/usr/local/bin"));
    }
    find_claude_program(directories)
}

fn find_claude_program(directories: impl IntoIterator<Item = PathBuf>) -> Option<PathBuf> {
    let names: &[&str] = if cfg!(windows) {
        &["claude.exe", "claude.cmd"]
    } else {
        &["claude"]
    };
    directories
        .into_iter()
        .flat_map(|dir| names.iter().map(move |name| dir.join(name)))
        .find(|path| path.is_file())
}

fn claude_subscription_command(network: &ClaudeNetwork) -> Option<Command> {
    let mut command = Command::new(claude_program()?);
    #[cfg(windows)]
    command.creation_flags(0x0800_0000);

    command
        .current_dir(std::env::temp_dir())
        .env("DISABLE_AUTOUPDATER", "1")
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    for key in [
        "ANTHROPIC_API_KEY",
        "ANTHROPIC_AUTH_TOKEN",
        "ANTHROPIC_BASE_URL",
        "ANTHROPIC_PROFILE",
        "CLAUDE_CODE_OAUTH_TOKEN",
        "CLAUDE_CODE_USE_BEDROCK",
        "CLAUDE_CODE_USE_VERTEX",
        "CLAUDE_CODE_USE_FOUNDRY",
    ] {
        command.env_remove(key);
    }
    network.apply_to_command(&mut command);
    Some(command)
}

pub async fn login(network: &ClaudeNetwork) -> Result<(), &'static str> {
    use std::sync::atomic::Ordering;

    let mut command = claude_subscription_command(network).ok_or("cli_missing")?;
    command.args(["--setting-sources", "", "auth", "login", "--claudeai"]);
    if CLAUDE_AUTH_RUNNING.swap(true, Ordering::SeqCst) {
        return Err("auth_busy");
    }
    let result = command.status().await;
    let logged_in = result.is_ok_and(|status| status.success());
    if logged_in {
        if let Some(state) = STATE.lock().await.as_mut() {
            state.credential = None;
            state.last_attempt = None;
            state.backoff_until = None;
            state.last_renewal_attempt = None;
        }
    }
    CLAUDE_AUTH_RUNNING.store(false, Ordering::SeqCst);
    logged_in.then_some(()).ok_or("login_failed")
}

async fn renew_with_claude_code(
    network: &ClaudeNetwork,
    config_directory: Option<&Path>,
) -> Option<Credential> {
    let mut command = claude_subscription_command(network)?;

    // Initialization checks the subscription login without starting a chat.
    // The child uses the credential store that supplied the expired login.
    command
        .args([
            "--safe-mode",
            "--setting-sources",
            "",
            "--no-chrome",
            "--strict-mcp-config",
            "--tools",
            "",
            "--init-only",
        ])
        .env_remove("CLAUDE_CONFIG_DIR")
        // A child killed while rotating the token can leave a spent token behind.
        .kill_on_drop(false);
    let default_directory =
        dirs::home_dir().and_then(|home| home.join(".claude").canonicalize().ok());
    if let Some(directory) =
        config_directory.filter(|directory| Some(*directory) != default_directory.as_deref())
    {
        command.env("CLAUDE_CONFIG_DIR", directory);
    }
    use std::sync::atomic::Ordering;
    if CLAUDE_AUTH_RUNNING.swap(true, Ordering::SeqCst) {
        return None;
    }
    let Ok(mut child) = command.spawn() else {
        CLAUDE_AUTH_RUNNING.store(false, Ordering::SeqCst);
        return None;
    };
    if tokio::time::timeout(RENEWAL_TIMEOUT, child.wait())
        .await
        .is_ok()
    {
        CLAUDE_AUTH_RUNNING.store(false, Ordering::SeqCst);
    } else {
        // Slow network or machine: let it finish on its own and reap it later.
        tokio::spawn(async move {
            let _ = child.wait().await;
            CLAUDE_AUTH_RUNNING.store(false, Ordering::SeqCst);
        });
        return None;
    }
    load_credential()
        .await
        .filter(|credential| !credential.is_expired())
}

fn isolated_subscription_command(
    network: &ClaudeNetwork,
    config_directory: Option<&Path>,
) -> Option<Command> {
    let mut command = claude_subscription_command(network)?;
    command
        .args(["--safe-mode", "--setting-sources", ""])
        .env_remove("CLAUDE_CONFIG_DIR")
        .env_remove("ANTHROPIC_DEFAULT_HAIKU_MODEL")
        .env_remove("CLAUDE_CODE_USE_GATEWAY")
        .kill_on_drop(true);
    if let Some(directory) = config_directory {
        command.env("CLAUDE_CONFIG_DIR", directory);
    }
    Some(command)
}

async fn send_quota_refresh_message(
    network: &ClaudeNetwork,
    config_directory: Option<&Path>,
) -> Option<()> {
    // Verify that the isolated CLI invocation resolves to the subscription.
    let mut auth = isolated_subscription_command(network, config_directory)?;
    let mut child = auth
        .args(["auth", "status", "--json"])
        .stdout(Stdio::piped())
        .spawn()
        .ok()?;
    let mut stdout = child.stdout.take()?.take(8193);
    let mut output = Vec::new();
    let status = tokio::time::timeout(REFRESH_MESSAGE_TIMEOUT, async {
        stdout.read_to_end(&mut output).await.ok()?;
        if output.len() > 8192 {
            return None;
        }
        child.wait().await.ok()
    })
    .await
    .ok()??;
    if !status.success() {
        return None;
    }
    let auth: Value = serde_json::from_slice(&output).ok()?;
    if auth["loggedIn"].as_bool() != Some(true)
        || auth["authMethod"].as_str() != Some("claude.ai")
        || auth["apiProvider"].as_str() != Some("firstParty")
    {
        return None;
    }

    let mut command = isolated_subscription_command(network, config_directory)?;
    let status = tokio::time::timeout(
        REFRESH_MESSAGE_TIMEOUT,
        command
            .args([
                "--model",
                "haiku",
                "--no-session-persistence",
                "--no-chrome",
                "--strict-mcp-config",
                "--disable-slash-commands",
                "--tools",
                "",
                "--max-turns",
                "1",
                "--system-prompt",
                "Reply with one word.",
                "--print",
                "Hi",
            ])
            .status(),
    )
    .await
    .ok()?
    .ok()?;
    status.success().then_some(())
}

fn quota_still_on_previous_window(
    previous: &ClaudeQuota,
    current: &ClaudeQuota,
    now: DateTime<Utc>,
) -> bool {
    if current.extra_usage_enabled {
        return false;
    }
    let Some(observed) = previous
        .observed_at
        .as_deref()
        .and_then(|time| DateTime::parse_from_rfc3339(time).ok())
    else {
        return false;
    };
    let reset_at = |window: &Option<ClaudeQuotaWindow>| {
        DateTime::parse_from_rfc3339(window.as_ref()?.resets_at.as_deref()?).ok()
    };
    reset_at(&previous.five_hour).is_some_and(|reset| {
        observed < reset && reset <= now && reset_at(&current.five_hour) == Some(reset)
    })
}

fn percent(value: &Value) -> Option<f64> {
    let number = value.as_f64().or_else(|| value.as_str()?.parse().ok())?;
    number.is_finite().then(|| number.clamp(0.0, 100.0))
}

fn window(usage: &Value, key: &str) -> Option<ClaudeQuotaWindow> {
    let item = usage.get(key)?;
    let used_percent = percent(item.get("utilization")?)?;
    let resets_at = item
        .get("resets_at")
        .and_then(Value::as_str)
        .and_then(|value| chrono::DateTime::parse_from_rfc3339(value).ok())
        .map(|value| value.with_timezone(&chrono::Utc).to_rfc3339());
    Some(ClaudeQuotaWindow {
        used_percent,
        resets_at,
    })
}

pub fn parse_usage(
    usage: &Value,
    plan: Option<String>,
    observed_at: String,
) -> Option<ClaudeQuota> {
    let five_hour = window(usage, "five_hour");
    let seven_day = window(usage, "seven_day");
    if five_hour.is_none() && seven_day.is_none() {
        return None;
    }
    Some(ClaudeQuota {
        status: "ok",
        five_hour,
        seven_day,
        seven_day_opus: window(usage, "seven_day_opus"),
        seven_day_sonnet: window(usage, "seven_day_sonnet"),
        plan,
        observed_at: Some(observed_at),
        message: None,
        extra_usage_enabled: usage
            .pointer("/extra_usage/is_enabled")
            .and_then(Value::as_bool)
            == Some(true),
    })
}

async fn read_limited_json(mut response: reqwest::Response) -> Option<Value> {
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.ok()? {
        if bytes.len() + chunk.len() > MAX_RESPONSE_BYTES {
            return None;
        }
        bytes.extend_from_slice(&chunk);
    }
    serde_json::from_slice(&bytes).ok()
}

impl QuotaState {
    fn begin_renewal(&mut self, credential: &Credential, now: Instant) -> bool {
        if !credential.has_refresh_token
            || !credential.is_expired()
            || self
                .last_renewal_attempt
                .is_some_and(|last| now.duration_since(last) < FAILURE_BACKOFF)
        {
            return false;
        }
        self.last_renewal_attempt = Some(now);
        true
    }

    fn cached_result(
        &self,
        now: Instant,
        wall_time: DateTime<Utc>,
        manual: bool,
    ) -> Option<ClaudeQuota> {
        let (last_attempt, last_wall_time) = self.last_attempt?;
        let result = self.last_result.as_ref()?;
        let elapsed = now.duration_since(last_attempt);
        let manual_ready = manual && elapsed >= MIN_MANUAL_REFRESH;
        if self.backoff_until.is_some_and(|until| now < until)
            && !(manual_ready && result.status == "signed_out")
        {
            return Some(result.clone());
        }
        let crossed_reset = [&result.five_hour, &result.seven_day]
            .into_iter()
            .flatten()
            .filter_map(|window| DateTime::parse_from_rfc3339(window.resets_at.as_deref()?).ok())
            .any(|reset| last_wall_time < reset && wall_time >= reset);
        (elapsed < MIN_REFRESH && !manual_ready && !crossed_reset).then(|| result.clone())
    }

    fn begin_quota_refresh(
        &mut self,
        current: &ClaudeQuota,
        now: DateTime<Utc>,
        enabled: bool,
    ) -> bool {
        let Some(window) = current.five_hour.as_ref() else {
            return false;
        };
        if !enabled || current.extra_usage_enabled {
            return false;
        }
        // An idle subscription can report 0% and no reset until its next request.
        let idle = window.resets_at.is_none() && window.used_percent == 0.0;
        let should_refresh = (idle && !self.refresh_attempted_since_active_window)
            || self
                .last_good
                .as_ref()
                .is_some_and(|previous| quota_still_on_previous_window(previous, current, now));
        // Reserve the attempt before launching the CLI, even if it fails.
        self.refresh_attempted_since_active_window |= should_refresh;
        should_refresh
    }

    fn finish_attempt(
        &mut self,
        outcome: Result<ClaudeQuota, (&'static str, &'static str)>,
    ) -> ClaudeQuota {
        let result = match outcome {
            Ok(quota) => {
                let active_reset = quota
                    .five_hour
                    .as_ref()
                    .and_then(|window| window.resets_at.as_deref())
                    .and_then(|reset| DateTime::parse_from_rfc3339(reset).ok())
                    .zip(
                        quota
                            .observed_at
                            .as_deref()
                            .and_then(|observed| DateTime::parse_from_rfc3339(observed).ok()),
                    )
                    .is_some_and(|(reset, observed)| reset > observed);
                if active_reset {
                    self.refresh_attempted_since_active_window = false;
                }
                self.last_good = Some(quota.clone());
                self.backoff_until = None;
                quota
            }
            Err(("signed_out", message)) => {
                self.credential = None;
                self.last_good = None;
                ClaudeQuota::failure("signed_out", message)
            }
            Err((status, message)) => match &self.last_good {
                Some(good) => ClaudeQuota {
                    status: "stale",
                    message: Some(message),
                    ..good.clone()
                },
                None => ClaudeQuota::failure(status, message),
            },
        };
        self.last_result = Some(result.clone());
        result
    }
}

pub async fn fetch(
    network: &ClaudeNetwork,
    manual: bool,
    refresh_message: bool,
    account: Option<String>,
) -> ClaudeQuota {
    // All windows share a single read, including when a poll and the reset timer coincide.
    let mut guard = STATE.lock().await;
    let state = guard.get_or_insert_with(QuotaState::default);
    if state.account != account {
        *state = QuotaState {
            account,
            ..Default::default()
        };
    }
    if let Some(fixture_path) = std::env::var_os("CODEX_COCKPIT_CLAUDE_FIXTURE")
        .map(PathBuf::from)
        .filter(|path| !path.as_os_str().is_empty())
    {
        if let Ok(raw) = std::fs::read_to_string(&fixture_path) {
            if let Ok(value) = serde_json::from_str::<Value>(&raw) {
                #[cfg(debug_assertions)]
                if value["status"] == "signed_out" {
                    return ClaudeQuota::failure("signed_out", "Claude Code login not found.");
                }
                let plan = value
                    .get("plan")
                    .and_then(Value::as_str)
                    .map(str::to_string);
                if let Some(parsed) = parse_usage(&value, plan, Utc::now().to_rfc3339()) {
                    return state.finish_attempt(Ok(parsed));
                }
            }
        }
    }
    if crate::credentials_disabled_for_preview() {
        return ClaudeQuota::failure("unavailable", "Claude preview fixture unavailable.");
    }
    let now = Instant::now();
    let wall_time = Utc::now();
    if let Some(cached) = state.cached_result(now, wall_time, manual) {
        return cached;
    }
    state.last_attempt = Some((now, wall_time));
    // Claude Code may have renewed its login while this process held the old token.
    let credential = match state
        .credential
        .take()
        .filter(|credential| !manual && !credential.is_expired())
    {
        Some(value) => Some(value),
        None => load_credential().await,
    };
    let Some(mut credential) = credential else {
        state.backoff_until = Some(Instant::now() + FAILURE_BACKOFF);
        return state.finish_attempt(Err(("signed_out", "Claude Code login not found.")));
    };
    if state.begin_renewal(&credential, Instant::now()) {
        if let Some(renewed) =
            renew_with_claude_code(network, credential.config_directory.as_deref()).await
        {
            credential = renewed;
        }
    }
    if credential.is_expired() {
        state.backoff_until = None;
        return state.finish_attempt(Err(CLAUDE_LOGIN_EXPIRED));
    }
    let outcome = read_subscription_quota(&network.client, state, &credential).await;
    if outcome
        .as_ref()
        .is_ok_and(|current| state.begin_quota_refresh(current, Utc::now(), refresh_message))
    {
        let _ = send_quota_refresh_message(network, credential.config_directory.as_deref()).await;
        // The next quota poll uses the normal interval to respect the service limit.
    }
    state.credential = Some(credential);
    state.finish_attempt(outcome)
}

pub(crate) const CLAUDE_LOGIN_EXPIRED: (&str, &str) = (
    "signed_out",
    "Claude Code login expired. Open Claude Code to refresh it.",
);

async fn read_subscription_quota(
    client: &reqwest::Client,
    state: &mut QuotaState,
    credential: &Credential,
) -> Result<ClaudeQuota, (&'static str, &'static str)> {
    let response = client
        .get(USAGE_URL)
        .bearer_auth(&credential.token)
        .header("anthropic-beta", OAUTH_BETA)
        .header(reqwest::header::ACCEPT, "application/json")
        .send()
        .await;
    let observed_at = Utc::now().to_rfc3339();
    let plan = credential.plan.clone();
    state.backoff_until = None;
    match response {
        Ok(response) if response.status().is_success() => match read_limited_json(response).await {
            Some(value) => parse_usage(&value, plan, observed_at)
                .ok_or(("unavailable", "Claude quota response format has changed.")),
            None => Err(("unavailable", "Claude quota response format has changed.")),
        },
        Ok(response) if matches!(response.status().as_u16(), 401 | 403) => {
            Err(CLAUDE_LOGIN_EXPIRED)
        }
        Ok(response) if response.status().as_u16() == 429 => {
            let retry_after = response
                .headers()
                .get(reqwest::header::RETRY_AFTER)
                .and_then(|value| value.to_str().ok())
                .and_then(|value| value.parse::<u64>().ok())
                .map_or(RATE_LIMIT_FALLBACK, |seconds| {
                    Duration::from_secs(seconds).max(MIN_REFRESH)
                });
            state.backoff_until = Instant::now().checked_add(retry_after);
            Err((
                "unavailable",
                "Claude quota service is rate limited. It will retry automatically.",
            ))
        }
        Ok(_) => Err((
            "unavailable",
            "Claude quota service is temporarily unavailable.",
        )),
        Err(_) => Err((
            "unavailable",
            "Network unavailable. It will retry automatically.",
        )),
    }
}

#[cfg(test)]
mod tests {
    #[cfg(windows)]
    #[tokio::test]
    async fn finds_and_executes_the_windows_npm_shim() {
        use super::*;

        let dir = std::env::temp_dir().join(format!("Cockpit Claude CLI {}", std::process::id()));
        std::fs::create_dir(&dir).unwrap();
        let shim = dir.join("claude.cmd");
        std::fs::write(
            &shim,
            "@echo off\r\nif \"%1 %2\"==\"auth status\" exit /b 0\r\nexit /b 1\r\n",
        )
        .unwrap();
        let program = find_claude_program([dir.clone()]);
        let status = Command::new(program.as_ref().unwrap())
            .args(["auth", "status"])
            .status()
            .await;
        std::fs::remove_file(&shim).unwrap();
        std::fs::remove_dir(&dir).unwrap();
        assert_eq!(program, Some(shim));
        assert!(status.unwrap().success());
    }

    use super::*;

    #[tokio::test]
    async fn local_proxy_is_opt_in_and_routes_http_and_cli_without_bypass() {
        use std::io::{Read, Write};
        let directory =
            std::env::temp_dir().join(format!("cockpit-claude-proxy-{}", std::process::id()));
        std::fs::create_dir(&directory).unwrap();
        let path = directory.join("claude-proxy.json");
        let default = crate::http_client_builder().build().unwrap();
        let network = ClaudeNetwork::load(&directory, &default).unwrap();
        assert!(network.proxy.is_none());
        let mut command = Command::new("claude-test");
        network.apply_to_command(&mut command);
        assert_eq!(command.as_std().get_envs().count(), 0);

        std::fs::write(&path, r#"{"port":0}"#).unwrap();
        assert!(ClaudeNetwork::load(&directory, &default).is_err());

        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        std::fs::write(&path, format!(r#"{{"port":{port}}}"#)).unwrap();
        let network = ClaudeNetwork::load(&directory, &default).unwrap();
        let mut command = Command::new("claude-test");
        network.apply_to_command(&mut command);
        let proxy = format!("http://127.0.0.1:{port}");
        let env: std::collections::HashMap<_, _> = command
            .as_std()
            .get_envs()
            .map(|(key, value)| {
                (
                    key.to_string_lossy().to_ascii_uppercase(),
                    value.map(|value| value.to_string_lossy().into_owned()),
                )
            })
            .collect();
        for key in ["HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY"] {
            assert_eq!(env[key].as_deref(), Some(proxy.as_str()));
        }
        assert_eq!(env["NO_PROXY"].as_deref(), Some(""));

        listener.set_nonblocking(true).unwrap();
        let worker = std::thread::spawn(move || {
            let deadline = Instant::now() + Duration::from_secs(5);
            let (mut stream, _) = loop {
                match listener.accept() {
                    Ok(connection) => break connection,
                    Err(error)
                        if error.kind() == std::io::ErrorKind::WouldBlock
                            && Instant::now() < deadline =>
                    {
                        std::thread::sleep(Duration::from_millis(10));
                    }
                    Err(error) => panic!("Proxy connection missing: {error}"),
                }
            };
            // Some platforms inherit nonblocking mode from the listening socket.
            stream.set_nonblocking(false).unwrap();
            stream
                .set_read_timeout(Some(Duration::from_secs(5)))
                .unwrap();
            let mut request = Vec::new();
            let mut byte = [0_u8; 1];
            while !request.ends_with(b"\r\n\r\n") && request.len() < 4096 {
                stream.read_exact(&mut byte).unwrap();
                request.push(byte[0]);
            }
            assert!(String::from_utf8_lossy(&request).starts_with("CONNECT api.anthropic.com:443 "));
            stream
                .write_all(b"HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\n\r\n")
                .unwrap();
        });
        assert!(network.client.get(USAGE_URL).send().await.is_err());
        worker.join().unwrap();
        std::fs::remove_file(path).unwrap();
        std::fs::remove_dir(directory).unwrap();
    }

    #[test]
    fn retries_at_the_five_hour_boundary_and_honors_service_backoff() {
        let started = Instant::now();
        let observed = "2026-11-11T13:59:55Z".parse::<DateTime<Utc>>().unwrap();
        let reset = "2026-11-11T14:00:00Z".parse::<DateTime<Utc>>().unwrap();
        let quota = parse_usage(
            &serde_json::json!({"five_hour": {"utilization": 85, "resets_at": reset}}),
            None,
            observed.to_rfc3339(),
        )
        .unwrap();
        let mut state = QuotaState {
            last_attempt: Some((started, observed)),
            last_result: Some(quota),
            ..QuotaState::default()
        };
        assert!(state.cached_result(started, observed, false).is_some());
        let next = started + Duration::from_secs(5);
        assert!(state.cached_result(next, reset, false).is_none());
        state.last_attempt = Some((next, reset));
        assert!(state.cached_result(next, reset, false).is_some());

        state.backoff_until = Some(started + Duration::from_secs(120));
        let retry = started + MIN_REFRESH;
        assert!(state.cached_result(retry, reset, true).is_some());
    }

    #[test]
    fn expired_login_clears_the_old_snapshot_and_manual_refresh_can_check_a_new_login() {
        let started = Instant::now();
        let observed = "2026-11-11T14:00:00Z".parse::<DateTime<Utc>>().unwrap();
        let quota = parse_usage(
            &serde_json::json!({"five_hour": {"utilization": 85}}),
            None,
            observed.to_rfc3339(),
        )
        .unwrap();
        let mut state = QuotaState {
            last_attempt: Some((started, observed)),
            last_good: Some(quota),
            backoff_until: Some(started + FAILURE_BACKOFF),
            ..QuotaState::default()
        };
        let result = state.finish_attempt(Err(("signed_out", "Claude Code login expired.")));
        assert_eq!(result.status, "signed_out");
        assert!(result.five_hour.is_none());
        assert!(state.last_good.is_none());
        let retry = started + MIN_MANUAL_REFRESH;
        assert!(state.cached_result(retry, observed, false).is_some());
        assert!(state.cached_result(retry, observed, true).is_none());
    }

    #[test]
    fn parses_keychain_and_file_credentials_without_exposing_other_fields() {
        let credential = parse_credential(r#"{"claudeAiOauth":{"accessToken":"tok","refreshToken":"r","expiresAt":1800000000000,"subscriptionType":"max"}}"#).unwrap();
        assert_eq!(credential.token, "tok");
        assert_eq!(credential.expires_at_ms, Some(1_800_000_000_000));
        assert_eq!(credential.plan.as_deref(), Some("max"));
        assert!(credential.has_refresh_token);
        assert!(parse_credential(r#"{"claudeAiOauth":{"accessToken":""}}"#).is_none());
        assert!(parse_credential("not json").is_none());
    }

    #[test]
    fn renews_only_expired_logins_with_a_refresh_token_and_limits_retries() {
        let started = Instant::now();
        let mut state = QuotaState::default();
        let mut credential = parse_credential(
            r#"{"claudeAiOauth":{"accessToken":"tok","refreshToken":"r","expiresAt":1}}"#,
        )
        .unwrap();
        credential.expires_at_ms = Some(i64::MAX);
        assert!(!state.begin_renewal(&credential, started));
        credential.expires_at_ms = Some(1);
        credential.has_refresh_token = false;
        assert!(!state.begin_renewal(&credential, started));
        credential.has_refresh_token = true;
        assert!(state.begin_renewal(&credential, started));
        assert!(!state.begin_renewal(&credential, started + MIN_REFRESH));
        assert!(state.begin_renewal(&credential, started + FAILURE_BACKOFF));
    }

    #[test]
    fn refresh_message_requires_a_previously_seen_window_that_is_still_expired() {
        let expired = "2026-11-27T12:00:00Z";
        let now = expired.parse::<DateTime<Utc>>().unwrap();
        let usage = serde_json::json!({
            "five_hour": { "utilization": 100, "resets_at": expired },
        });
        let previous = parse_usage(&usage, None, "2026-11-27T11:59:00Z".into()).unwrap();
        let unchanged = parse_usage(&usage, None, expired.into()).unwrap();
        assert!(quota_still_on_previous_window(&previous, &unchanged, now));
        assert!(!quota_still_on_previous_window(&unchanged, &unchanged, now));
        assert!(!quota_still_on_previous_window(
            &previous,
            &unchanged,
            now - chrono::Duration::seconds(1)
        ));
        let mut updated = unchanged.clone();
        updated.five_hour.as_mut().unwrap().resets_at = Some("2026-11-27T17:00:00Z".into());
        assert!(!quota_still_on_previous_window(&previous, &updated, now));
        let weekly_only = serde_json::json!({
            "seven_day": { "utilization": 100, "resets_at": expired },
        });
        let previous_week = parse_usage(&weekly_only, None, "2026-11-27T11:59:00Z".into()).unwrap();
        let current_week = parse_usage(&weekly_only, None, expired.into()).unwrap();
        assert!(!quota_still_on_previous_window(
            &previous_week,
            &current_week,
            now
        ));
        let mut billed = usage;
        billed["extra_usage"] = serde_json::json!({ "is_enabled": true });
        let billed = parse_usage(&billed, None, expired.into()).unwrap();
        assert!(!quota_still_on_previous_window(&previous, &billed, now));
    }

    #[test]
    fn probes_idle_five_hour_quota_once_until_an_active_window_is_seen() {
        let now = "2026-11-27T12:00:00Z".parse::<DateTime<Utc>>().unwrap();
        let observed = now.to_rfc3339();
        let mut state = QuotaState::default();
        let mut raw = serde_json::json!({
            "five_hour": { "utilization": 0, "resets_at": null },
            "seven_day": { "utilization": 10 },
        });
        let idle = parse_usage(&raw, None, observed.clone()).unwrap();
        assert!(!state.begin_quota_refresh(&idle, now, false));
        raw["five_hour"]["utilization"] = serde_json::json!(10);
        let unknown_active = parse_usage(&raw, None, observed.clone()).unwrap();
        assert!(!state.begin_quota_refresh(&unknown_active, now, true));
        let mut billed = idle.clone();
        billed.extra_usage_enabled = true;
        assert!(!state.begin_quota_refresh(&billed, now, true));
        assert!(state.begin_quota_refresh(&idle, now, true));
        assert!(!state.begin_quota_refresh(&idle, now, true));

        raw["five_hour"]["resets_at"] = serde_json::json!("2026-11-27T17:00:00Z");
        let active = parse_usage(&raw, None, observed).unwrap();
        assert!(!state.begin_quota_refresh(&active, now, true));
        state.finish_attempt(Ok(active));
        assert!(state.begin_quota_refresh(&idle, now, true));
    }

    #[test]
    fn falls_back_to_the_recent_local_snapshot_only_during_an_outage() {
        let now = Utc::now();
        let window = |reset: DateTime<Utc>| ClaudeQuotaWindow {
            used_percent: 45.0,
            resets_at: Some(reset.to_rfc3339()),
        };
        let snapshot = crate::claude_quota_sync::Snapshot {
            observed_at: now - chrono::Duration::minutes(20),
            five_hour: Some(window(now)),
            seven_day: Some(window(now + chrono::Duration::days(1))),
        };
        let unavailable = ClaudeQuota::failure("unavailable", "rate limited");
        let stale = unavailable
            .clone()
            .with_recent_snapshot(snapshot.clone(), now);
        assert_eq!(stale.status, "stale");
        assert!(stale.five_hour.is_none());
        assert_eq!(stale.seven_day, snapshot.seven_day);
        assert_eq!(stale.observed_at, Some(snapshot.observed_at.to_rfc3339()));
        assert_eq!(
            unavailable
                .with_recent_snapshot(snapshot.clone(), now + chrono::Duration::hours(1))
                .status,
            "stale"
        );
        assert_eq!(
            ClaudeQuota::failure("signed_out", "expired")
                .with_recent_snapshot(snapshot, now)
                .status,
            "signed_out"
        );
    }

    #[test]
    fn parses_usage_windows_and_rejects_unknown_shapes() {
        let usage = serde_json::json!({
            "five_hour": {"utilization": 41.0, "resets_at": "2026-11-10T15:00:00.123+00:00"},
            "seven_day": {"utilization": "63.5", "resets_at": "2026-11-14T08:00:00Z"},
            "seven_day_opus": {"utilization": 120, "resets_at": null},
            "seven_day_oauth_apps": null
        });
        let quota = parse_usage(&usage, Some("max".into()), "now".into()).unwrap();
        assert_eq!(quota.five_hour.as_ref().unwrap().used_percent, 41.0);
        assert_eq!(
            quota.five_hour.as_ref().unwrap().resets_at.as_deref(),
            Some("2026-11-10T15:00:00.123+00:00")
        );
        assert_eq!(quota.seven_day.as_ref().unwrap().used_percent, 63.5);
        assert_eq!(quota.seven_day_opus.as_ref().unwrap().used_percent, 100.0);
        assert_eq!(quota.seven_day_opus.as_ref().unwrap().resets_at, None);
        assert!(quota.seven_day_sonnet.is_none());
        assert!(
            parse_usage(&serde_json::json!({"unexpected": true}), None, "now".into()).is_none()
        );
    }
}
