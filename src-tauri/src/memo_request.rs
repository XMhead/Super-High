use anyhow::{Context, Result, bail};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct MemoRequest {
    pub operation: String,
    #[serde(default)]
    pub options: BTreeMap<String, String>,
}

pub fn required<'a>(request: &'a MemoRequest, key: &str) -> Result<&'a str> {
    request
        .options
        .get(key)
        .map(String::as_str)
        .filter(|v| !v.trim().is_empty())
        .with_context(|| format!("{} requires --{key}", request.operation))
}

pub fn validate(request: &MemoRequest) -> Result<()> {
    let (allowed, needed): (&[&str], &[&str]) = match request.operation.as_str() {
        "memo.list" => (
            &[
                "query", "from", "before", "category", "days", "limit", "offset",
            ],
            &[],
        ),
        "memo.get" | "memo.delete" | "memo.text" | "memo.select" | "memo.copy" | "memo.insert" => {
            (&["id"], &["id"])
        }
        "memo.create" => (&["title", "content", "category"], &[]),
        "memo.update" => (&["id", "title", "content", "category"], &["id"]),
        "memo.append" => (&["id", "content"], &["id", "content"]),
        "memo.category-list" | "memo.status" | "memo.close" | "memo.image-close"
        | "memo.image-fit" => (&[], &[]),
        "memo.category-create" | "memo.category-delete" => (&["name"], &["name"]),
        "memo.category-rename" => (&["name", "new-name"], &["name", "new-name"]),
        "memo.attachment-list" => (&["id"], &["id"]),
        "memo.attachment-add" | "memo.attachment-remove" => (&["id", "path"], &["id", "path"]),
        "memo.links" => (&["id", "content"], &["id", "content"]),
        "memo.open" => (&["id", "mode"], &[]),
        "memo.mode" => (&["mode"], &["mode"]),
        "memo.filter" => (&["query", "from", "to", "category", "days"], &[]),
        "memo.frame" => (&["left", "top", "width", "height"], &[]),
        "memo.image-open" => (&["id", "path"], &["id", "path"]),
        "memo.image-zoom" => (&["scale"], &["scale"]),
        "memo.image-pan" => (&["left", "top"], &[]),
        "memo.paste" => (&["id"], &["id"]),
        _ => bail!(
            "unknown memo command: {}; run superhigh-cli memo --help",
            request.operation
        ),
    };
    for key in request.options.keys() {
        anyhow::ensure!(
            allowed.contains(&key.as_str()),
            "unexpected option: --{key}"
        );
    }
    for key in needed {
        required(request, key)?;
    }
    if let Some(mode) = request.options.get("mode") {
        anyhow::ensure!(
            matches!(mode.as_str(), "edit" | "preview"),
            "--mode must be edit or preview"
        );
    }
    for key in if request.operation == "memo.list" {
        vec!["from", "before"]
    } else {
        vec![]
    } {
        if let Some(value) = request.options.get(key) {
            if !value.is_empty() {
                chrono::DateTime::parse_from_rfc3339(value)
                    .with_context(|| format!("--{key} must be an RFC3339 timestamp"))?;
            }
        }
    }
    if let Some(days) = request.options.get("days") {
        let days = days.parse::<i64>().context("--days must be an integer")?;
        anyhow::ensure!(
            (1..=36500).contains(&days),
            "--days must be between 1 and 36500"
        );
        anyhow::ensure!(
            !request.options.contains_key("from")
                && !request.options.contains_key("before")
                && !request.options.contains_key("to"),
            "--days cannot be combined with date boundaries"
        );
    }
    for key in ["left", "top", "width", "height", "scale"] {
        if let Some(value) = request.options.get(key) {
            let number = value
                .parse::<f64>()
                .with_context(|| format!("--{key} must be a number"))?;
            anyhow::ensure!(
                number.is_finite() && number >= 0.0,
                "--{key} must be finite and nonnegative"
            );
            if matches!(key, "width" | "height" | "scale") {
                anyhow::ensure!(number > 0.0, "--{key} must be positive");
            }
        }
    }
    for key in ["limit", "offset"] {
        if let Some(value) = request.options.get(key) {
            let value = value
                .parse::<usize>()
                .with_context(|| format!("--{key} must be a nonnegative integer"))?;
            if key == "limit" {
                anyhow::ensure!(
                    (1..=200).contains(&value),
                    "--limit must be between 1 and 200"
                );
            }
        }
    }
    Ok(())
}
