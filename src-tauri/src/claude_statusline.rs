//! Optional, local-only fallback. Never store the status line payload or upload it.
use crate::{
    claude_quota::{ClaudeQuota, ClaudeQuotaWindow},
    claude_quota_sync::Snapshot,
    tokei_usage::read_json,
    usage_sync::write_json,
};
use chrono::{DateTime, Utc};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{
    io::Read,
    path::{Path, PathBuf},
};

pub(crate) fn account() -> Option<String> {
    if crate::credentials_disabled_for_preview()
        || std::env::var_os("CODEX_COCKPIT_CLAUDE_FIXTURE").is_some()
    {
        return None;
    }
    let path = match std::env::var_os("CLAUDE_CONFIG_DIR").filter(|v| !v.is_empty()) {
        Some(dir) => PathBuf::from(dir).join(".claude.json"),
        None => dirs::home_dir()?.join(".claude.json"),
    };
    let config = read_json(&path, 8 * 1024 * 1024).ok()?;
    let user = config
        .pointer("/oauthAccount/accountUuid")?
        .as_str()?
        .trim();
    let org = config
        .pointer("/oauthAccount/organizationUuid")
        .and_then(Value::as_str)
        .unwrap_or_default();
    (!user.is_empty()).then(|| format!("{:x}", Sha256::digest(format!("{user}:{org}"))))
}

fn parse(raw: &Value, now: DateTime<Utc>) -> Option<Snapshot> {
    let limits = raw.get("rate_limits")?;
    let window = |key: &str, hours: i64| {
        let data = limits.get(key)?;
        let used_percent = data.get("used_percentage")?.as_f64()?;
        let reset = DateTime::from_timestamp(data.get("resets_at")?.as_i64()?, 0)?;
        ((0.0..=100.0).contains(&used_percent)
            && reset > now
            && reset <= now + chrono::Duration::hours(hours) + chrono::Duration::minutes(5))
        .then(|| ClaudeQuotaWindow {
            used_percent,
            resets_at: Some(reset.to_rfc3339()),
        })
    };
    let snapshot = Snapshot {
        observed_at: now,
        five_hour: window("five_hour", 5),
        seven_day: window("seven_day", 168),
    };
    snapshot.valid(now).then_some(snapshot)
}

fn read(path: &Path) -> Option<Snapshot> {
    serde_json::from_value(read_json(path, 2048).ok()?).ok()
}

fn save(path: &Path, snapshot: &Snapshot, deduplicate: bool) {
    if let Some(old) = read(path) {
        if old.valid(snapshot.observed_at)
            && (old.observed_at >= snapshot.observed_at
                || (deduplicate
                    && old.five_hour == snapshot.five_hour
                    && old.seven_day == snapshot.seven_day))
        {
            return;
        }
    }
    let _ = write_json(path, snapshot);
}

pub fn capture() {
    let mut bytes = Vec::new();
    if std::io::stdin()
        .take(262145)
        .read_to_end(&mut bytes)
        .is_err()
        || bytes.len() > 262144
    {
        return;
    }
    let Ok(raw) = serde_json::from_slice::<Value>(&bytes) else {
        return;
    };
    let Some(snapshot) = parse(&raw, Utc::now()) else {
        return;
    };
    if let (Some(data), Some(id)) = (dirs::config_dir(), account()) {
        save(
            &data
                .join("app.codexcockpit.desktop")
                .join(format!("claude-line-{id}.json")),
            &snapshot,
            true,
        );
    }
    let label = |w: &Option<ClaudeQuotaWindow>| {
        w.as_ref()
            .map(|w| format!("{:.0}%", 100.0 - w.used_percent))
            .unwrap_or_else(|| "—".into())
    };
    println!(
        "Claude · 5h {} · 7d {} remaining",
        label(&snapshot.five_hour),
        label(&snapshot.seven_day)
    );
}

pub(crate) fn resolve(
    data: &Path,
    id: &str,
    quota: ClaudeQuota,
    now: DateTime<Utc>,
) -> ClaudeQuota {
    let api = data.join(format!("claude-api-{id}.json"));
    if quota.status == "ok" {
        if let Some(at) = quota.observed_at.as_deref().and_then(|v| v.parse().ok()) {
            let snapshot = Snapshot {
                observed_at: at,
                five_hour: quota.five_hour.clone(),
                seven_day: quota.seven_day.clone(),
            };
            if snapshot.valid(now) {
                save(&api, &snapshot, false);
            }
        }
        return quota;
    }
    if quota.status == "signed_out"
        && quota.message != Some(crate::claude_quota::CLAUDE_LOGIN_EXPIRED.1)
    {
        return quota;
    }
    let line = data.join(format!("claude-line-{id}.json"));
    let mut result = quota.clone();
    result.status = "unavailable";
    let mut candidates = [read(&api), read(&line)]
        .into_iter()
        .flatten()
        .filter(|s| s.valid(now))
        .collect::<Vec<_>>();
    candidates.sort_by_key(|s| s.observed_at);
    for snapshot in candidates.into_iter().rev() {
        if quota.status == "stale"
            && quota
                .observed_at
                .as_deref()
                .and_then(|v| v.parse::<DateTime<Utc>>().ok())
                .is_some_and(|at| at >= snapshot.observed_at)
        {
            break;
        }
        let fallback = result.clone().with_recent_snapshot(snapshot, now);
        if fallback.status == "stale" {
            return fallback;
        }
    }
    quota
}

// Only generate a snippet. Never rewrite Claude Code settings or replace another status line.
#[tauri::command]
pub(crate) fn claude_statusline_config() -> Option<String> {
    let exe = std::env::current_exe().ok()?;
    #[cfg(target_os = "linux")]
    let exe = std::env::var_os("APPIMAGE")
        .map(PathBuf::from)
        .filter(|p| p.is_absolute() && p.is_file())
        .unwrap_or(exe);
    #[cfg(windows)]
    let command =
        crate::gemini_quota::windows_json_hook_command(&exe, "--claude-statusline", None)?;
    #[cfg(not(windows))]
    let command = format!(
        "'{}' --claude-statusline",
        exe.to_str()?.replace('\'', "'\"'\"'")
    );
    Some(serde_json::json!({"statusLine":{"type":"command","command":command}}).to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn validates_each_window_and_discards_unrelated_input() {
        let now = Utc::now();
        assert!(parse(&json!({"session_id":"private"}), now).is_none());
        for invalid in [json!(-1), json!(101), json!("50"), Value::Null] {
            assert!(parse(&json!({"rate_limits":{"five_hour":{"used_percentage":invalid,"resets_at":now.timestamp()+60}}}),now).is_none());
        }
        let s = parse(
            &json!({"session_id":"private","rate_limits":{
                "five_hour":{"used_percentage":0,"resets_at":0},
                "seven_day":{"used_percentage":56.5,"resets_at":now.timestamp()+86400}
            }}),
            now,
        )
        .unwrap();
        assert!(s.five_hour.is_none());
        assert_eq!(s.seven_day.as_ref().unwrap().used_percent, 56.5);
        assert!(!serde_json::to_string(&s).unwrap().contains("private"));
    }

    #[test]
    fn fallback_is_local_scoped_and_expires_independently() {
        let now = Utc::now();
        let dir = std::env::temp_dir()
            .canonicalize()
            .unwrap()
            .join(format!("claude-line-test-{}", std::process::id()));
        std::fs::create_dir(&dir).unwrap();
        let path = dir.join("claude-line-a.json");
        let s = parse(
            &json!({"rate_limits":{
                "five_hour":{"used_percentage":0,"resets_at":now.timestamp()+10800},
                "seven_day":{"used_percentage":56,"resets_at":now.timestamp()+86400}
            }}),
            now,
        )
        .unwrap();
        save(&path, &s, true);
        let later = now + chrono::Duration::hours(2);
        save(
            &path,
            &Snapshot {
                observed_at: later,
                ..s.clone()
            },
            true,
        );
        let offline = ClaudeQuota::failure("unavailable", "offline");
        let first = resolve(&dir, "a", offline.clone(), later);
        assert_eq!(first.status, "stale");
        assert_eq!(first.observed_at, Some(now.to_rfc3339()));
        assert_eq!(first.five_hour, s.five_hour);
        assert_eq!(
            resolve(&dir, "b", offline.clone(), later).status,
            "unavailable"
        );
        assert_eq!(
            resolve(
                &dir,
                "a",
                ClaudeQuota::failure("signed_out", "logout"),
                later
            )
            .status,
            "signed_out"
        );
        let expired =
            ClaudeQuota::failure("signed_out", crate::claude_quota::CLAUDE_LOGIN_EXPIRED.1);
        let week = resolve(&dir, "a", expired, now + chrono::Duration::hours(4));
        assert_eq!(week.seven_day, s.seven_day);
        assert!(week.five_hour.is_none());
        assert_eq!(
            resolve(&dir, "a", offline, now + chrono::Duration::days(1)).status,
            "unavailable"
        );
        assert!(crate::claude_quota_sync::latest(&dir).is_none());
        // A real API sample takes precedence, survives a restart and never
        // borrows a timestamp from a duplicate status line render.
        let mut api = first.clone();
        api.status = "ok";
        api.observed_at = Some(later.to_rfc3339());
        api.seven_day.as_mut().unwrap().used_percent = 67.0;
        let live = resolve(&dir, "a", api, later);
        assert_eq!(live.status, "ok");
        let cached = resolve(
            &dir,
            "a",
            ClaudeQuota::failure("unavailable", "offline"),
            later,
        );
        assert_eq!(cached.seven_day, live.seven_day);
        assert_eq!(cached.observed_at, live.observed_at);
        std::fs::remove_file(dir.join("claude-api-a.json")).unwrap();
        std::fs::remove_file(path).unwrap();
        std::fs::remove_dir(dir).unwrap();
    }
}
