use chrono::{DateTime, Utc};
use rusqlite::{params, Connection, OpenFlags};
use serde::Serialize;
use serde_json::Value;
use std::{
    collections::{HashMap, HashSet},
    fs::File,
    io::{self, Read, Seek, SeekFrom},
    path::{Path, PathBuf},
    sync::{Mutex, OnceLock},
    time::{Duration, SystemTime},
};
use tauri::Manager;

const ACTIVITY_DB: &str = "task-pet-activity.sqlite";
const ACTIVE_MS: i64 = 45 * 60 * 1000;
const TAIL_BYTES: u64 = 1024 * 1024;
const MAX_TAIL_BYTES: u64 = 64 * TAIL_BYTES;

#[derive(Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Activity {
    running: Option<u32>,
    completed_at: Option<i64>,
}

#[derive(Default, Serialize)]
pub(crate) struct TaskPetActivity {
    codex: Activity,
    claude: Activity,
    gemini: Activity,
}

#[derive(Clone, Copy, Debug, PartialEq)]
enum Status {
    Running,
    Idle,
    Complete,
}

fn hook_event<'a>(provider: &str, data: &'a Value) -> Option<(&'a str, Status)> {
    let (id, status) = match provider {
        "claude" => {
            let status = match data["hook_event_name"].as_str()? {
                "SessionStart" | "SessionEnd" | "StopFailure" => Status::Idle,
                "UserPromptSubmit" | "PreToolUse" | "PostToolUse" => Status::Running,
                "Stop" => Status::Complete,
                _ => return None,
            };
            (data["session_id"].as_str()?, status)
        }
        "gemini" => {
            let status = match data["hookEventName"].as_str()? {
                "SessionStart" => Status::Idle,
                "PreInvocation" | "PreToolUse" | "PostToolUse" => Status::Running,
                "Stop" => match data["terminationReason"].as_str()? {
                    "ERROR" | "USER_CANCELED" => Status::Idle,
                    _ if data["fullyIdle"].as_bool() == Some(false) => Status::Running,
                    "NO_TOOL_CALL" | "TERMINAL_STEP_TYPE" => Status::Complete,
                    _ => Status::Idle,
                },
                _ => return None,
            };
            (data["conversationId"].as_str()?, status)
        }
        _ => return None,
    };
    (!id.is_empty()
        && id.len() <= 128
        && id
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_'))
    .then_some((id, status))
}

fn update_hook_activity(
    path: &Path,
    provider: &str,
    session: &str,
    status: Status,
    now: i64,
) -> rusqlite::Result<()> {
    let db = Connection::open(path)?;
    db.busy_timeout(Duration::from_millis(500))?;
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS activity (
             provider TEXT NOT NULL, session TEXT NOT NULL, active INTEGER NOT NULL,
             updated_at INTEGER NOT NULL, completed_at INTEGER,
             PRIMARY KEY (provider, session)
         );",
    )?;
    db.execute(
        "INSERT INTO activity VALUES (?1, ?2, ?3, ?4, ?5)
         ON CONFLICT(provider, session) DO UPDATE SET
             active = excluded.active, updated_at = excluded.updated_at,
             completed_at = COALESCE(excluded.completed_at, activity.completed_at)
         WHERE activity.updated_at <= excluded.updated_at",
        params![
            provider,
            session,
            status == Status::Running,
            now,
            (status == Status::Complete).then_some(now),
        ],
    )?;
    db.execute(
        "DELETE FROM activity WHERE updated_at < ?1",
        [now - 86_400_000],
    )?;
    Ok(())
}

fn open_hook_db(path: &Path) -> Option<Connection> {
    let db = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY).ok()?;
    db.busy_timeout(Duration::from_millis(500)).ok()?;
    Some(db)
}

// Antigravity CLI holds an exclusive presence lock for the lifetime of its
// session. A timed-out print job may exit without delivering a Stop hook.
// Missing or inaccessible locks (including IDE sessions) give no evidence.
fn cli_session_ended(directory: &Path, session: &str) -> bool {
    if session.is_empty()
        || !session
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_')
    {
        return false;
    }
    let Ok(file) = File::open(directory.join(format!("{session}.lock"))) else {
        return false;
    };
    file.try_lock_shared().is_ok()
}

fn hook_activity(db: &Connection, provider: &str, now: i64) -> Option<Activity> {
    let presence = if provider == "gemini" {
        dirs::home_dir().map(|home| home.join(".gemini/antigravity-cli/presence"))
    } else {
        None
    };
    hook_activity_with_presence(db, provider, now, presence.as_deref())
}

fn hook_activity_with_presence(
    db: &Connection,
    provider: &str,
    now: i64,
    presence: Option<&Path>,
) -> Option<Activity> {
    let mut query = db
        .prepare(
            "SELECT session, active, updated_at, completed_at FROM activity WHERE provider = ?1",
        )
        .ok()?;
    let mut rows = query.query([provider]).ok()?;
    let mut result = Activity::default();
    while let Some(row) = rows.next().ok()? {
        let count = result.running.get_or_insert(0);
        result.completed_at = result.completed_at.max(row.get(3).ok()?);
        let updated: i64 = row.get(2).ok()?;
        if !row.get::<_, bool>(1).ok()? || updated < now - ACTIVE_MS {
            continue;
        }
        let session: String = row.get(0).ok()?;
        if now - updated >= 10_000 && presence.is_some_and(|dir| cli_session_ended(dir, &session)) {
            continue;
        }
        *count += 1;
    }
    Some(result)
}

pub(crate) fn capture_hook(provider: &str) {
    let root = std::env::var_os("CODEX_COCKPIT_CONFIG_DIR")
        .map(PathBuf::from)
        .filter(|path| path.is_absolute())
        .or_else(|| dirs::config_dir().map(|root| root.join("app.codexcockpit.desktop")));
    let Some(root) = root else { return };
    let preferences = crate::load_preferences(&root.join("preferences.json"));
    if !preferences.pets_enabled
        || (provider == "claude" && !preferences.claude_enabled)
        || (provider == "gemini" && !preferences.gemini_enabled)
    {
        return;
    }
    let Ok(data) = serde_json::from_reader::<_, Value>(io::stdin().lock().take(4 * 1024 * 1024))
    else {
        return;
    };
    if let Some((session, status)) = hook_event(provider, &data) {
        let _ = update_hook_activity(
            &root.join(ACTIVITY_DB),
            provider,
            session,
            status,
            Utc::now().timestamp_millis(),
        );
    }
}

type CodexTurn = (Status, i64);

fn scan_codex_turn(
    file: &mut File,
    offset: u64,
    size: u64,
) -> io::Result<(Option<CodexTurn>, u64)> {
    let starts_at_line = if offset == 0 {
        file.seek(SeekFrom::Start(0))?;
        true
    } else {
        file.seek(SeekFrom::Start(offset - 1))?;
        let mut previous = [0];
        file.read_exact(&mut previous)?;
        previous[0] == b'\n'
    };
    let mut bytes = Vec::new();
    file.take(size - offset).read_to_end(&mut bytes)?;
    let Some(end) = bytes.iter().rposition(|&byte| byte == b'\n') else {
        return Ok((None, offset));
    };
    let next_offset = offset + end as u64 + 1;
    let start = if starts_at_line {
        0
    } else {
        bytes.iter().position(|&byte| byte == b'\n').unwrap_or(end) + 1
    };
    let turn = bytes.get(start..end).and_then(|complete| {
        complete
            .rsplit(|&byte| byte == b'\n')
            .find_map(parse_codex_turn)
    });
    Ok((turn, next_offset))
}

fn parse_codex_turn(line: &[u8]) -> Option<CodexTurn> {
    let line = std::str::from_utf8(line).ok()?;
    if !["task_started", "task_complete", "turn_aborted"]
        .iter()
        .any(|name| line.contains(name))
    {
        return None;
    }
    let event: Value = serde_json::from_str(line).ok()?;
    if event["type"] != "event_msg" {
        return None;
    }
    let status = match event["payload"]["type"].as_str()? {
        "task_started" => Status::Running,
        "task_complete" => Status::Complete,
        "turn_aborted" => Status::Idle,
        _ => return None,
    };
    let timestamp = DateTime::parse_from_rfc3339(event["timestamp"].as_str()?).ok()?;
    Some((status, timestamp.timestamp_millis()))
}

struct CachedRollout {
    size: u64,
    modified: SystemTime,
    next_offset: u64,
    turn: Option<CodexTurn>,
}

impl CachedRollout {
    fn refresh(&mut self, path: &Path, size: u64, modified: SystemTime) -> io::Result<()> {
        if self.size == size && self.modified == modified {
            return Ok(());
        }
        let mut file = File::open(path)?;
        let cold_read = self.size == 0 || size <= self.size;
        let earliest = size.saturating_sub(MAX_TAIL_BYTES);
        let (turn, next_offset) = if cold_read {
            let fast_offset = size.saturating_sub(TAIL_BYTES);
            let fast = scan_codex_turn(&mut file, fast_offset, size)?;
            if fast.0.is_some() || fast_offset == earliest {
                fast
            } else {
                // A tool response can push the start event far beyond the usual tail.
                scan_codex_turn(&mut file, earliest, size)?
            }
        } else {
            scan_codex_turn(&mut file, self.next_offset.max(earliest), size)?
        };
        if turn.is_some() || cold_read {
            self.turn = turn;
        }
        self.size = size;
        self.modified = modified;
        self.next_offset = next_offset;
        Ok(())
    }
}

fn codex_activity(root: &Path, now: i64) -> Option<Activity> {
    let db = Connection::open_with_flags(
        root.join("state_5.sqlite"),
        OpenFlags::SQLITE_OPEN_READ_ONLY,
    )
    .ok()?;
    db.busy_timeout(Duration::from_millis(300)).ok()?;
    let mut query = db
        .prepare(
            "SELECT rollout_path FROM threads
         WHERE archived = 0 AND COALESCE(agent_role, '') = '' AND source NOT LIKE '%subagent%'
           AND updated_at >= ?1
         ORDER BY updated_at DESC LIMIT 64",
        )
        .ok()?;
    let paths = query
        .query_map([(now - ACTIVE_MS) / 1000], |row| row.get::<_, String>(0))
        .ok()?;
    static CACHE: OnceLock<Mutex<HashMap<PathBuf, CachedRollout>>> = OnceLock::new();
    let mut cache = CACHE.get_or_init(Default::default).lock().ok()?;
    let mut recent_paths = HashSet::new();
    let mut running = 0;
    let mut completed_at = None;
    for path in paths {
        let path = PathBuf::from(path.ok()?);
        let Ok(metadata) = path.metadata() else {
            continue;
        };
        let Ok(modified) = metadata.modified() else {
            continue;
        };
        recent_paths.insert(path.clone());
        let entry = cache.entry(path.clone()).or_insert(CachedRollout {
            size: 0,
            modified: SystemTime::UNIX_EPOCH,
            next_offset: 0,
            turn: None,
        });
        let _ = entry.refresh(&path, metadata.len(), modified);
        let Some((status, timestamp)) = entry.turn else {
            continue;
        };
        match status {
            Status::Running if timestamp >= now - ACTIVE_MS => running += 1,
            Status::Complete => {
                completed_at = Some(completed_at.unwrap_or(timestamp).max(timestamp))
            }
            _ => {}
        }
    }
    cache.retain(|path, _| recent_paths.contains(path));
    Some(Activity {
        running: Some(running),
        completed_at,
    })
}

#[tauri::command]
pub(crate) async fn get_task_pet_activity(app: tauri::AppHandle) -> TaskPetActivity {
    let Ok(root) = crate::app_config_dir(&app) else {
        return TaskPetActivity::default();
    };
    let preferences = match app.state::<crate::AppState>().preferences.lock() {
        Ok(preferences) if preferences.pets_enabled => preferences.clone(),
        _ => return TaskPetActivity::default(),
    };
    tauri::async_runtime::spawn_blocking(move || {
        crate::task_pet_hooks::register_enabled(&preferences);
        let now = Utc::now().timestamp_millis();
        let codex = if preferences.codex_enabled {
            std::env::var_os("CODEX_HOME")
                .filter(|path| !path.is_empty())
                .map(PathBuf::from)
                .or_else(|| dirs::home_dir().map(|home| home.join(".codex")))
                .and_then(|root| codex_activity(&root, now))
                .unwrap_or_default()
        } else {
            Activity::default()
        };
        let db = (preferences.claude_enabled || preferences.gemini_enabled)
            .then(|| open_hook_db(&root.join(ACTIVITY_DB)))
            .flatten();
        let read_hook = |provider, enabled| {
            db.as_ref()
                .filter(|_| enabled)
                .and_then(|db| hook_activity(db, provider, now))
                .unwrap_or_default()
        };
        TaskPetActivity {
            codex,
            claude: read_hook("claude", preferences.claude_enabled),
            gemini: read_hook("gemini", preferences.gemini_enabled),
        }
    })
    .await
    .unwrap_or_default()
}

#[tauri::command]
pub(crate) async fn open_task_pet_app(provider: String) -> bool {
    tauri::async_runtime::spawn_blocking(move || open_provider_app(&provider))
        .await
        .unwrap_or(false)
}

#[cfg(target_os = "macos")]
fn open_provider_app(provider: &str) -> bool {
    let bundle = match provider {
        "codex" => "com.openai.codex",
        "claude" => "com.anthropic.claudefordesktop",
        "gemini" => "com.google.antigravity",
        _ => return false,
    };
    std::process::Command::new("/usr/bin/open")
        .args(["-b", bundle])
        .output()
        .is_ok_and(|output| output.status.success())
}

#[cfg(windows)]
fn open_provider_app(provider: &str) -> bool {
    use std::os::windows::process::CommandExt;
    let (names, labels) = match provider {
        "codex" => ("'Codex','ChatGPT'", "'Codex','ChatGPT'"),
        "claude" => ("'Claude'", "'Claude','Claude Code'"),
        "gemini" => (
            "'Antigravity','Antigravity IDE'",
            "'Antigravity','Google Antigravity','Antigravity IDE'",
        ),
        _ => return false,
    };
    let script = format!(
        r#"$shell = New-Object -ComObject WScript.Shell
foreach ($window in (Get-Process -Name {names} -ErrorAction SilentlyContinue | Where-Object MainWindowHandle)) {{
    if ($shell.AppActivate($window.Id)) {{ exit 0 }}
}}
$app = Get-StartApps | Where-Object {{ $_.Name -in @({labels}) }} | Select-Object -First 1
if ($app) {{ Start-Process explorer.exe ('shell:AppsFolder\' + $app.AppID); exit 0 }}
exit 1"#
    );
    std::process::Command::new("powershell.exe")
        .creation_flags(0x08000000) // CREATE_NO_WINDOW
        .args(["-NoProfile", "-NonInteractive", "-Command", &script])
        .output()
        .is_ok_and(|output| output.status.success())
}

#[cfg(target_os = "linux")]
fn open_provider_app(provider: &str) -> bool {
    let ids: &[&str] = match provider {
        "codex" => &["codex", "com.openai.codex"],
        "claude" => &["claude", "com.anthropic.claudefordesktop"],
        "gemini" => &[
            "antigravity",
            "google-antigravity",
            "antigravity-ide",
            "com.google.antigravity",
        ],
        _ => return false,
    };
    ids.iter().any(|id| {
        std::process::Command::new("wmctrl")
            .args(["-x", "-a", id])
            .output()
            .is_ok_and(|output| output.status.success())
    }) || ids.iter().any(|id| {
        std::process::Command::new("gtk-launch")
            .arg(id)
            .output()
            .is_ok_and(|output| output.status.success())
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn gemini_keeps_working_when_background_commands_are_running() {
        let event = serde_json::json!({
            "hookEventName": "Stop", "conversationId": "test-1",
            "terminationReason": "NO_TOOL_CALL", "fullyIdle": false
        });
        assert_eq!(
            hook_event("gemini", &event),
            Some(("test-1", Status::Running))
        );
        let mut event = event;
        event["terminationReason"] = "USER_CANCELED".into();
        assert_eq!(hook_event("gemini", &event), Some(("test-1", Status::Idle)));
    }

    #[test]
    fn codex_ignores_partial_lines_and_matches_terminal_event() {
        let path = std::env::temp_dir().join(format!("cockpit-pet-turn-{}", std::process::id()));
        std::fs::write(&path, concat!(
            "{\"timestamp\":\"2026-12-03T20:00:00Z\",\"type\":\"event_msg\",\"payload\":{\"type\":\"task_started\"}}\n",
            "{\"timestamp\":\"2026-12-03T20:00:01Z\",\"type\":\"event_msg\",\"payload\":{\"type\":\"turn_aborted\"}}\n",
            "{\"type\":\"task_complete\""
        )).unwrap();
        let mut file = File::open(&path).unwrap();
        let size = file.metadata().unwrap().len();
        let (turn, _) = scan_codex_turn(&mut file, 0, size).unwrap();
        assert_eq!(turn.map(|(status, _)| status), Some(Status::Idle));
        std::fs::remove_file(path).unwrap();
    }

    #[test]
    fn codex_finds_a_buried_start_and_finishes_a_partially_written_event() {
        use std::io::Write;

        let path = std::env::temp_dir().join(format!("cockpit-pet-tail-{}", std::process::id()));
        let mut file = File::create(&path).unwrap();
        writeln!(
            file,
            "{}",
            serde_json::json!({
                "timestamp": "2026-12-03T20:00:00Z", "type": "event_msg",
                "payload": { "type": "task_started" }
            })
        )
        .unwrap();
        file.write_all(&vec![b'x'; TAIL_BYTES as usize + 10])
            .unwrap();
        writeln!(file).unwrap();
        let mut cached = CachedRollout {
            size: 0,
            modified: SystemTime::UNIX_EPOCH,
            next_offset: 0,
            turn: None,
        };
        let metadata = file.metadata().unwrap();
        cached
            .refresh(&path, metadata.len(), metadata.modified().unwrap())
            .unwrap();
        assert_eq!(cached.turn.map(|(status, _)| status), Some(Status::Running));
        assert_eq!(cached.next_offset, metadata.len());

        write!(
            file,
            "{}",
            serde_json::json!({
                "timestamp": "2026-12-03T20:00:03Z", "type": "event_msg",
                "payload": { "type": "task_complete" }
            })
        )
        .unwrap();
        let metadata = file.metadata().unwrap();
        cached
            .refresh(&path, metadata.len(), metadata.modified().unwrap())
            .unwrap();
        assert_eq!(cached.turn.map(|(status, _)| status), Some(Status::Running));

        writeln!(file).unwrap();
        let metadata = file.metadata().unwrap();
        cached
            .refresh(&path, metadata.len(), metadata.modified().unwrap())
            .unwrap();
        assert_eq!(
            cached.turn.map(|(status, _)| status),
            Some(Status::Complete)
        );
        assert_eq!(cached.next_offset, metadata.len());
        drop(file);
        std::fs::remove_file(path).unwrap();
    }

    #[test]
    fn gemini_timeout_drops_only_the_released_cli_session() {
        let dir = std::env::temp_dir().join(format!("cockpit-presence-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("events.sqlite");
        let lock = File::create(dir.join("cli.lock")).unwrap();
        lock.lock().unwrap();
        for session in ["cli", "ide"] {
            update_hook_activity(&path, "gemini", session, Status::Running, 0).unwrap();
        }
        let db = open_hook_db(&path).unwrap();
        let activity = |now| hook_activity_with_presence(&db, "gemini", now, Some(&dir)).unwrap();
        assert_eq!(activity(15_000).running, Some(2));
        drop(lock);
        assert_eq!(activity(9_999).running, Some(2));
        assert_eq!(activity(15_000).running, Some(1));
        assert_eq!(activity(15_000).completed_at, None);
        drop(db);
        std::fs::remove_file(path).unwrap();
        std::fs::remove_file(dir.join("cli.lock")).unwrap();
        std::fs::remove_dir(dir).unwrap();
    }

    #[test]
    fn hook_counts_sessions_and_preserves_completion_on_exit() {
        let path =
            std::env::temp_dir().join(format!("cockpit-pet-activity-{}", std::process::id()));
        for (session, status, now) in [
            ("a", Status::Running, 1),
            ("b", Status::Running, 2),
            ("a", Status::Running, 3),
        ] {
            update_hook_activity(&path, "claude", session, status, now).unwrap();
        }
        let db = open_hook_db(&path).unwrap();
        assert_eq!(hook_activity(&db, "claude", 3).unwrap().running, Some(2));
        update_hook_activity(&path, "claude", "a", Status::Complete, 4).unwrap();
        update_hook_activity(&path, "claude", "a", Status::Idle, 5).unwrap();
        let current = hook_activity(&db, "claude", 5).unwrap();
        assert_eq!(current.running, Some(1));
        assert_eq!(current.completed_at, Some(4));
        assert_eq!(
            hook_activity(&db, "claude", ACTIVE_MS + 10)
                .unwrap()
                .running,
            Some(0)
        );
        drop(db);
        std::fs::remove_file(path).unwrap();
    }
}
