use serde_json::{json, Value};
use std::{
    path::{Path, PathBuf},
    sync::Mutex,
    time::{Duration, Instant},
};

const CLAUDE_EVENTS: &[&str] = &[
    "SessionStart",
    "UserPromptSubmit",
    "PreToolUse",
    "PostToolUse",
    "Stop",
    "StopFailure",
    "SessionEnd",
];
const GEMINI_EVENTS: &[&str] = &[
    "SessionStart",
    "PreInvocation",
    "PreToolUse",
    "PostToolUse",
    "Stop",
];
const GEMINI_GROUP: &str = "codex-cockpit-pet-activity";
const MANAGED_MARKER: &str = "# Codex Cockpit task pet";

#[cfg(unix)]
fn command(exe: &Path, provider: &str) -> Option<String> {
    let exe = exe.to_str()?.replace('\'', "'\"'\"'");
    Some(format!(
        "if [ -x '{exe}' ]; then exec '{exe}' --pet-activity-hook {provider}; fi {MANAGED_MARKER}"
    ))
}

#[cfg(windows)]
fn command(exe: &Path, provider: &str) -> Option<String> {
    crate::gemini_quota::windows_json_hook_command(
        exe,
        &format!("--pet-activity-hook {provider}"),
        Some(MANAGED_MARKER),
    )
}

fn is_managed_claude(handler: &Value) -> bool {
    handler["command"].as_str().is_some_and(|value| {
        value.ends_with(MANAGED_MARKER)
            || (value.ends_with("/quota-float' --pet-activity-hook claude")
                && value.starts_with('\''))
            || windows_managed_command(value)
    })
}

#[cfg(windows)]
fn windows_managed_command(command: &str) -> bool {
    use base64::{engine::general_purpose::STANDARD, Engine};
    command
        .strip_prefix("powershell.exe -NoProfile -NonInteractive -EncodedCommand ")
        .and_then(|encoded| STANDARD.decode(encoded).ok())
        .is_some_and(|bytes| {
            let marker: Vec<_> = MANAGED_MARKER
                .encode_utf16()
                .flat_map(u16::to_le_bytes)
                .collect();
            bytes.ends_with(&marker)
        })
}

#[cfg(not(windows))]
fn windows_managed_command(_: &str) -> bool {
    false
}

fn merge_claude(doc: &mut Value, command: &str) -> Option<()> {
    let root = doc.as_object_mut()?;
    let events = root
        .entry("hooks")
        .or_insert_with(|| json!({}))
        .as_object_mut()?;
    for event in CLAUDE_EVENTS {
        let groups = events
            .entry(*event)
            .or_insert_with(|| json!([]))
            .as_array_mut()?;
        groups.retain_mut(|group| {
            let Some(handlers) = group.get_mut("hooks").and_then(Value::as_array_mut) else {
                return true;
            };
            let original_count = handlers.len();
            handlers.retain(|handler| !is_managed_claude(handler));
            original_count == handlers.len() || !handlers.is_empty()
        });
        groups.push(json!({"hooks": [{"type": "command", "command": command, "timeout": 5}]}));
    }
    Some(())
}

fn merge_gemini(doc: &mut Value, command: &str) -> Option<()> {
    let root = doc.as_object_mut()?;
    let group = root
        .entry(GEMINI_GROUP)
        .or_insert_with(|| json!({}))
        .as_object_mut()?;
    for event in GEMINI_EVENTS {
        group.insert(
            (*event).into(),
            json!([{"type": "command", "command": command, "timeout": 5}]),
        );
    }
    Some(())
}

fn register(path: PathBuf, exe: &Path, provider: &str) {
    let Some(command) = command(exe, provider) else {
        return;
    };
    let original = match std::fs::symlink_metadata(&path) {
        Ok(metadata) if metadata.is_file() => {
            match crate::tokei_usage::read_json(&path, 1024 * 1024) {
                Ok(data) => data,
                Err(_) => return,
            }
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => json!({}),
        _ => return,
    };
    let mut updated = original.clone();
    let merged = if provider == "claude" {
        merge_claude(&mut updated, &command)
    } else {
        merge_gemini(&mut updated, &command)
    };
    if merged.is_some() && updated != original {
        let _ = crate::usage_sync::write_json(&path, &updated);
    }
}

pub(crate) fn register_enabled(preferences: &crate::models::WidgetPreferences) {
    static LAST_CHECK: Mutex<Option<(Instant, bool, bool)>> = Mutex::new(None);
    let (claude, gemini) = (preferences.claude_enabled, preferences.gemini_enabled);
    if !claude && !gemini {
        return;
    }
    // Test and preview profiles must never register hooks in the user's AI apps.
    if std::env::var_os("CODEX_COCKPIT_CONFIG_DIR").is_some() {
        return;
    }
    let Ok(mut check) = LAST_CHECK.lock() else {
        return;
    };
    if check.is_some_and(|(at, previous_claude, previous_gemini)| {
        previous_claude == claude
            && previous_gemini == gemini
            && at.elapsed() < Duration::from_secs(60)
    }) {
        return;
    }
    *check = Some((Instant::now(), claude, gemini));
    let Ok(exe) = std::env::current_exe() else {
        return;
    };
    #[cfg(target_os = "linux")]
    let exe = std::env::var_os("APPIMAGE")
        .map(PathBuf::from)
        .filter(|path| path.is_absolute() && path.is_file())
        .unwrap_or(exe);
    if claude {
        for root in crate::claude_usage::config_roots()
            .into_iter()
            .filter(|path| path.is_dir())
        {
            register(root.join("settings.json"), &exe, "claude");
        }
    }
    if let Some(home) = dirs::home_dir().filter(|home| gemini && home.join(".gemini").is_dir()) {
        register(home.join(".gemini/config/hooks.json"), &exe, "gemini");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn claude_registration_preserves_other_handlers_and_is_idempotent() {
        let mut data = json!({"env":{"EXAMPLE":"1"},"hooks":{"Stop":[
            {"hooks":[{"type":"command","command":"echo keep"}]},
            {"hooks":[{"type":"command","command":"'/old/quota-float' --pet-activity-hook claude"}]}
        ]}});
        let command = "echo replacement # Codex Cockpit task pet";
        merge_claude(&mut data, command).unwrap();
        let once = data.clone();
        merge_claude(&mut data, command).unwrap();
        assert_eq!(data, once);
        assert_eq!(data["env"]["EXAMPLE"], "1");
        let stop = data["hooks"]["Stop"].as_array().unwrap();
        assert_eq!(stop.len(), 2);
        assert_eq!(stop[0]["hooks"][0]["command"], "echo keep");
        assert_eq!(stop[1]["hooks"][0]["command"], command);
    }

    #[test]
    fn gemini_registration_preserves_other_groups_and_disabled_setting() {
        let mut data =
            json!({"existing":{"Stop":[]},"codex-cockpit-pet-activity":{"enabled":false}});
        merge_gemini(&mut data, "command").unwrap();
        assert_eq!(data["existing"], json!({"Stop":[]}));
        assert_eq!(data[GEMINI_GROUP]["enabled"], false);
        assert_eq!(data[GEMINI_GROUP]["Stop"][0]["command"], "command");
    }
}
