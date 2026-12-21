//! Local Antigravity desktop and CLI usage. Only model counters, timestamps,
//! and task metadata are projected from Antigravity's files.
use crate::claude_usage::{
    aggregate_usage, standard_model_price, ClaudeModelPrice, ClaudePrice, ClaudeUsageReport,
    UsageEntry,
};
use crate::usage_time;
use chrono::{DateTime, NaiveDate, Utc};
use rusqlite::{Connection, OpenFlags};
use serde::Deserialize;
use std::collections::HashMap;
use std::fs::{self, File};
use std::io::{BufRead, BufReader, Read};
use std::path::Path;

const MAX_TRANSCRIPT_BYTES: u64 = 64 * 1024 * 1024;
const MAX_TOKENS_PER_STEP: u64 = 100_000_000;

// Gemini Developer API Standard text rates in USD per million tokens.
// https://aistudio.google.com/docs/pricing
const PRICE_TABLE_CHECKED_AT: &str = "2026-12-20";

// Also covers retired models so their local history remains priced.
const CLAUDE_MODELS: &[&str] = &[
    "claude-opus-5-5",
    "claude-sonnet-5-5",
    "claude-opus-4-6",
    "claude-sonnet-4-6",
];
const GEMINI_4_INCREASE: (i32, u32, u32) = (2026, 12, 1);
const GEMINI_3_FLASH_INCREASE: (i32, u32, u32) = (2027, 1, 1);
const PRO_LONG_PROMPT_THRESHOLD: u64 = 200_000;

struct ModelPricing {
    id: &'static str,
    name: &'static str,
    standard: ClaudePrice,
    launch: Option<(ClaudePrice, (i32, u32, u32))>,
    long_prompt: Option<ClaudePrice>,
}

const fn price(input: f64, cache_read: f64, output: f64) -> ClaudePrice {
    ClaudePrice {
        input,
        cache_read,
        output,
        cache_write_5m: 0.0,
        cache_write_1h: 0.0,
    }
}

const MODELS: &[ModelPricing] = &[
    ModelPricing {
        id: "gemini-helium",
        name: "Gemini Helium",
        standard: price(1.50, 0.075, 7.50),
        launch: None,
        long_prompt: None,
    },
    ModelPricing {
        id: "gemini-4-carbon",
        name: "Gemini 4 Carbon",
        standard: price(4.0, 0.20, 20.0),
        launch: Some((price(2.0, 0.10, 10.0), GEMINI_4_INCREASE)),
        long_prompt: None,
    },
    ModelPricing {
        id: "gemini-4-argon",
        name: "Gemini 4 Argon",
        standard: price(4.0, 0.20, 20.0),
        launch: Some((price(2.0, 0.10, 10.0), GEMINI_4_INCREASE)),
        long_prompt: None,
    },
    ModelPricing {
        id: "gemini-4-neon",
        name: "Gemini 4 Neon",
        standard: price(3.0, 0.15, 15.0),
        launch: None,
        long_prompt: None,
    },
    ModelPricing {
        id: "gemini-4-hydrogen",
        name: "Gemini 4 Hydrogen",
        standard: price(1.50, 0.075, 7.50),
        launch: None,
        long_prompt: None,
    },
    // Google Cloud global standard text rates.
    // https://cloud.google.com/model-garden/pricing
    ModelPricing {
        id: "gemini-3.8-flash",
        name: "Gemini 3.8 Flash",
        standard: price(1.50, 0.15, 7.50),
        launch: Some((price(0.75, 0.075, 3.75), GEMINI_3_FLASH_INCREASE)),
        long_prompt: None,
    },
    ModelPricing {
        id: "gemini-3.7-flash",
        name: "Gemini 3.7 Flash",
        standard: price(1.50, 0.15, 7.50),
        launch: Some((price(0.75, 0.075, 3.75), GEMINI_3_FLASH_INCREASE)),
        long_prompt: None,
    },
    ModelPricing {
        id: "gemini-3.6-flash",
        name: "Gemini 3.6 Flash",
        standard: price(1.50, 0.15, 7.50),
        launch: Some((price(0.75, 0.075, 3.75), GEMINI_3_FLASH_INCREASE)),
        long_prompt: None,
    },
    ModelPricing {
        id: "gemini-3.1-pro-preview",
        name: "Gemini 3.1 Pro",
        standard: price(2.0, 0.20, 12.0),
        launch: None,
        long_prompt: Some(price(4.0, 0.40, 18.0)),
    },
    // No separate published cache rate for 120B. Use the standard input rate.
    // https://cloud.google.com/model-garden/partner-models/pricing
    ModelPricing {
        id: "gpt-oss-120b",
        name: "GPT-OSS 120B",
        standard: price(0.09, 0.09, 0.36),
        launch: None,
        long_prompt: None,
    },
];

impl ModelPricing {
    fn rates_on(&self, day: NaiveDate, prompt_tokens: u64) -> ClaudePrice {
        if let Some(long) = self
            .long_prompt
            .filter(|_| prompt_tokens > PRO_LONG_PROMPT_THRESHOLD)
        {
            return long;
        }
        // Apply the published date using the same calendar as the usage report.
        match self.launch {
            Some((launch, (year, month, day_of_month)))
                if day < NaiveDate::from_ymd_opt(year, month, day_of_month).unwrap() =>
            {
                launch
            }
            _ => self.standard,
        }
    }
}

fn claude_rates(id: &str) -> Option<(&'static str, ClaudePrice)> {
    // Accept the Claude models offered by Antigravity and share their API rates
    // with the Claude Code usage view.
    if !CLAUDE_MODELS.contains(&id) {
        return None;
    }
    standard_model_price(id)
}

fn model_usage(entry: &UsageEntry) -> (String, String, Option<f64>) {
    let id = match entry.model.rsplit_once('-') {
        Some((base, "minimal" | "low" | "medium" | "high" | "xhigh" | "thinking")) => base,
        _ => entry.model.as_str(),
    };
    let id = match id {
        "gemini-4-hydrogen-tiered" => "gemini-4-hydrogen",
        "gemini-3.1-pro" => "gemini-3.1-pro-preview",
        _ => id,
    };
    let pricing = MODELS.iter().find(|model| model.id == id).map(|model| {
        let day = usage_time::calendar_day(&entry.at);
        (
            model.name,
            model.rates_on(day, entry.input + entry.cache_read),
        )
    });
    let Some((name, rates)) = pricing.or_else(|| claude_rates(id)) else {
        return (entry.model.clone(), entry.model.clone(), None);
    };
    let cost = (entry.input as f64 * rates.input
        + entry.cache_read as f64 * rates.cache_read
        + entry.output as f64 * rates.output)
        / 1_000_000.0;
    (id.to_owned(), name.to_owned(), Some(cost))
}

#[derive(Deserialize)]
struct Step {
    step_index: u64,
    #[serde(rename = "type")]
    kind: String,
    status: String,
    created_at: String,
    model: String,
    input_tokens: u64,
    #[serde(default)]
    cache_read_tokens: u64,
    output_tokens: u64,
}

fn usage_entry(line: &str, session: &str, project: Option<&str>) -> Option<UsageEntry> {
    let step: Step = serde_json::from_str(line).ok()?;
    let counts = [
        step.input_tokens,
        step.cache_read_tokens,
        step.output_tokens,
    ];
    if step.kind != "PLANNER_RESPONSE"
        || step.status != "DONE"
        || step.model.trim().is_empty()
        || step.model.len() > 120
        || counts.iter().any(|count| *count > MAX_TOKENS_PER_STEP)
        || counts.iter().all(|count| *count == 0)
    {
        return None;
    }
    Some(UsageEntry {
        key: format!("{session}/{}", step.step_index),
        at: DateTime::parse_from_rfc3339(&step.created_at).ok()?,
        model: step.model,
        input: step.input_tokens,
        cache_write_5m: 0,
        cache_write_1h: 0,
        cache_read: step.cache_read_tokens,
        output: step.output_tokens,
        fast: false,
        us_geo: false,
        session: Some(session.to_owned()),
        cwd: project.map(str::to_owned),
    })
}

fn read_root(root: &Path, entries: &mut Vec<UsageEntry>, titles: &mut HashMap<String, String>) {
    let Ok(sessions) = fs::read_dir(root.join("brain")) else {
        return;
    };
    let summaries = Connection::open_with_flags(
        root.join("conversation_summaries.db"),
        OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )
    .ok();
    let mut metadata = summaries.as_ref().and_then(|db| {
        db.prepare(
            "SELECT title, workspace_uris FROM conversation_summaries WHERE conversation_id = ?1",
        )
        .ok()
    });
    for session in sessions.flatten() {
        if !session.file_type().is_ok_and(|kind| kind.is_dir()) {
            continue;
        }
        let name = session.file_name();
        let Some(id) = name
            .to_str()
            .filter(|id| id.len() == 36 && id.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-'))
        else {
            continue;
        };
        let transcript = session
            .path()
            .join(".system_generated/logs/transcript.jsonl");
        if !transcript
            .symlink_metadata()
            .is_ok_and(|m| m.is_file() && m.len() <= MAX_TRANSCRIPT_BYTES)
        {
            continue;
        }
        let Ok(file) = File::open(&transcript) else {
            continue;
        };
        let (title, workspace) = metadata
            .as_mut()
            .and_then(|stmt| {
                stmt.query_row([id], |row| {
                    Ok((
                        row.get::<_, Option<String>>(0)?,
                        row.get::<_, Option<String>>(1)?,
                    ))
                })
                .ok()
            })
            .unwrap_or_default();
        if let Some(title) = title.filter(|title| !title.trim().is_empty()) {
            titles
                .entry(id.to_owned())
                .or_insert_with(|| title.chars().take(160).collect());
        }
        let workspace = workspace
            .and_then(|json| serde_json::from_str::<Vec<String>>(&json).ok())
            .and_then(|uris| uris.into_iter().next())
            .and_then(|uri| reqwest::Url::parse(&uri).ok()?.to_file_path().ok());
        let project = workspace.as_ref().and_then(|path| path.to_str());
        entries.extend(
            BufReader::new(file.take(MAX_TRANSCRIPT_BYTES))
                .lines()
                .map_while(Result::ok)
                .filter_map(|line| usage_entry(&line, id, project)),
        );
    }
}

pub(crate) fn read_usage(days: u32) -> ClaudeUsageReport {
    let now = Utc::now();
    let mut entries = Vec::new();
    let mut titles = HashMap::new();
    if let Some(base) = dirs::home_dir().map(|home| home.join(".gemini")) {
        for name in ["antigravity", "antigravity-cli"] {
            read_root(&base.join(name), &mut entries, &mut titles);
        }
    }
    let latest_activity_at = entries
        .iter()
        .map(|entry| entry.at)
        .max()
        .map(|at| at.to_rfc3339());
    let today = usage_time::calendar_day(&now);
    ClaudeUsageReport {
        status: if entries.is_empty() {
            "unavailable"
        } else {
            "ok"
        },
        observed_at: now.to_rfc3339(),
        latest_activity_at,
        price_checked_at: PRICE_TABLE_CHECKED_AT,
        days: aggregate_usage(entries, &titles, today, days, model_usage),
        prices: MODELS
            .iter()
            .map(|model| ClaudeModelPrice {
                id: model.id.to_owned(),
                name: model.name.to_owned(),
                price: model.rates_on(today, 0),
            })
            .chain(CLAUDE_MODELS.iter().filter_map(|id| {
                claude_rates(id).map(|(name, price)| ClaudeModelPrice {
                    id: (*id).to_owned(),
                    name: name.to_owned(),
                    price,
                })
            }))
            .collect(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn counts_completed_calls_once_and_preserves_unknown_cost() {
        let line = r#"{"step_index":3,"type":"PLANNER_RESPONSE","status":"DONE","model":"gemini-test","created_at":"2026-11-26T17:10:00Z","input_tokens":100,"output_tokens":10,"cache_read_tokens":50,"content":"ignored"}"#;
        let entry = || usage_entry(line, "session", Some("/projects/demo")).unwrap();
        assert!(usage_entry(&line.replace("DONE", "RUNNING"), "session", None).is_none());
        let date = usage_time::calendar_day(&entry().at);
        let days = aggregate_usage(
            vec![entry(), entry()],
            &HashMap::new(),
            date,
            1,
            model_usage,
        );
        assert_eq!(
            (
                days[0].input_tokens,
                days[0].cache_read_tokens,
                days[0].output_tokens
            ),
            (100, 50, 10)
        );
        assert_eq!(days[0].requests, 1);
        assert_eq!(days[0].unpriced_requests, 1);
        assert_eq!(days[0].tasks[0].cost_usd, None);
        assert_eq!(days[0].projects[0].name, "demo");
    }

    #[test]
    fn prices_antigravity_model_aliases_by_call_date_and_prompt_size() {
        for (model, at, cache_read, expected_id, expected) in [
            (
                "gpt-oss-120b-medium",
                "2026-11-30",
                0,
                "gpt-oss-120b",
                0.00936,
            ),
            (
                "claude-opus-5-5-high",
                "2026-11-30",
                100_000,
                "claude-opus-5-5",
                0.44,
            ),
            (
                "claude-sonnet-4-6-thinking",
                "2026-11-30",
                0,
                "claude-sonnet-4-6",
                0.315,
            ),
            (
                "gemini-helium",
                "2026-12-18",
                100_000,
                "gemini-helium",
                0.165,
            ),
            (
                "gemini-helium-minimal",
                "2026-12-20",
                0,
                "gemini-helium",
                0.1575,
            ),
            (
                "gemini-helium-xhigh",
                "2026-12-20",
                100_000,
                "gemini-helium",
                0.165,
            ),
            (
                "gemini-4-hydrogen-tiered-high",
                "2026-11-30",
                0,
                "gemini-4-hydrogen",
                0.1575,
            ),
            (
                "gemini-3.8-flash-low",
                "2026-12-31",
                0,
                "gemini-3.8-flash",
                0.07875,
            ),
            (
                "gemini-3.8-flash-low",
                "2027-01-01",
                0,
                "gemini-3.8-flash",
                0.1575,
            ),
            (
                "gemini-3.1-pro-high",
                "2026-11-30",
                100_000,
                "gemini-3.1-pro-preview",
                0.232,
            ),
            (
                "gemini-3.1-pro-preview-high",
                "2026-11-30",
                100_001,
                "gemini-3.1-pro-preview",
                0.4580004,
            ),
        ] {
            let line = serde_json::json!({
                "step_index": 1,
                "type": "PLANNER_RESPONSE",
                "status": "DONE",
                "model": model,
                "created_at": format!("{at}T00:00:00+08:00"),
                "input_tokens": 100_000,
                "cache_read_tokens": cache_read,
                "output_tokens": 1_000
            });
            let entry = usage_entry(&line.to_string(), "session", None).unwrap();
            let (id, _, cost) = model_usage(&entry);
            assert_eq!(id, expected_id);
            assert!((cost.unwrap() - expected).abs() < 1e-10, "{model} on {at}");
        }
    }

    #[test]
    fn prices_logged_carbon_calls_at_each_days_rates() {
        let line = r#"{"step_index":1,"type":"PLANNER_RESPONSE","status":"DONE","model":"gemini-4-carbon-medium","created_at":"2026-11-30T23:59:59+08:00","input_tokens":1000000,"cache_read_tokens":2000000,"output_tokens":100000}"#;
        let before = usage_entry(line, "session", Some("/projects/demo")).unwrap();
        let after = usage_entry(
            &line
                .replace(r#""step_index":1"#, r#""step_index":2"#)
                .replace("11-30T23:59:59", "12-01T00:00:00"),
            "session",
            Some("/projects/demo"),
        )
        .unwrap();
        let today = usage_time::calendar_day(&after.at);
        let days = aggregate_usage(vec![before, after], &HashMap::new(), today, 2, model_usage);
        for (day, expected) in days.iter().zip([3.2, 6.4]) {
            assert_eq!(day.unpriced_requests, 0);
            assert_eq!(day.models[0].id, "gemini-4-carbon");
            assert_eq!(day.models[0].name, "Gemini 4 Carbon");
            for cost in [
                day.cost_usd,
                day.tasks[0].cost_usd.unwrap(),
                day.projects[0].cost_usd.unwrap(),
            ] {
                assert!((cost - expected).abs() < 1e-10);
            }
        }
        assert_eq!(days.len(), 2);
    }
}
