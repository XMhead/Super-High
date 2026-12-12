//! Native menu state for chat. No WebView terminal, renderer, font or resize is needed.
use std::collections::HashMap;
use crate::models::TerminalBufferSnapshot;

/// Read the CLI's local model catalog without creating or attaching a session.
pub(crate) fn history_models(provider: &str) -> Vec<serde_json::Value> {
    if provider != "codex" { return vec![] }
    config_root("CODEX_HOME", ".codex").map(|root| codex_history_models(&root)).unwrap_or_default()
}

fn codex_history_models(root: &std::path::Path) -> Vec<serde_json::Value> {
    let config = std::fs::read_to_string(root.join("config.toml")).ok().and_then(|text| text.parse::<toml::Value>().ok());
    codex_models(root, config.as_ref())
}

fn config_root(variable: &str, default: &str) -> Option<std::path::PathBuf> {
    std::env::var_os(variable).filter(|value| !value.is_empty()).map(std::path::PathBuf::from).or_else(||
        std::env::var_os("USERPROFILE").or_else(|| std::env::var_os("HOME")).map(|home| std::path::PathBuf::from(home).join(default)))
}

fn codex_value<'a>(config: &'a toml::Value, key: &str) -> Option<&'a toml::Value> {
    config.get("profile").and_then(toml::Value::as_str).and_then(|name| config.get("profiles")?.get(name)?.get(key))
        .or_else(|| config.get(key))
}

fn codex_models(root: &std::path::Path, config: Option<&toml::Value>) -> Vec<serde_json::Value> {
    let profile = config.and_then(|value| value.get("profile")).and_then(toml::Value::as_str)
        .and_then(|name| config?.get("profiles")?.get(name));
    let custom = profile.and_then(|value| value.get("model_catalog_json"))
        .or_else(|| config.and_then(|value| value.get("model_catalog_json")))
        .and_then(toml::Value::as_str);
    let path = custom.map(|path| root.join(path)).unwrap_or_else(|| root.join("models_cache.json"));
    let catalog = std::fs::read(path).ok().and_then(|bytes| serde_json::from_slice::<serde_json::Value>(&bytes).ok());
    catalog.as_ref().and_then(|value| value["models"].as_array()).into_iter().flatten()
        .filter(|model| model["visibility"].as_str() != Some("hide"))
        .filter_map(|model| {
            let id = model["slug"].as_str().filter(|id| !id.is_empty())?;
            Some(serde_json::json!({"id":id,"label":model["display_name"].as_str().unwrap_or(id),
                "description":model["description"].as_str().unwrap_or_default(),"defaultEffort":model["default_reasoning_level"],
                "efforts":model["supported_reasoning_levels"].as_array().into_iter().flatten().filter_map(|level| {
                    let effort = level["effort"].as_str()?;
                    Some(serde_json::json!({"id":effort,"label":effort,"description":level["description"].as_str().unwrap_or_default()}))
                }).collect::<Vec<_>>()}))
        }).collect()
}

/// Only reads configuration and catalogs; never starts or restores a native conversation.
pub(crate) fn history_controls(provider: &str, cwd: &str) -> serde_json::Value {
    let root = match provider {
        "codex" => config_root("CODEX_HOME", ".codex"),
        "claude" => config_root("CLAUDE_CONFIG_DIR", ".claude"),
        _ => None,
    };
    history_controls_from(provider, root.as_deref(), std::path::Path::new(cwd))
}

fn history_controls_from(provider: &str, root: Option<&std::path::Path>, cwd: &std::path::Path) -> serde_json::Value {
    let (mut model, mut effort, mut tier) = (None, None, None);
    let mut models = vec![];
    if let Some(root) = root {
        if provider == "codex" {
            let config = std::fs::read_to_string(root.join("config.toml")).ok().and_then(|text| text.parse::<toml::Value>().ok());
            if let Some(config) = &config {
                model = codex_value(config, "model").and_then(toml::Value::as_str).map(str::to_owned);
                effort = codex_value(config, "model_reasoning_effort").and_then(toml::Value::as_str).map(str::to_owned);
                tier = codex_value(config, "service_tier").and_then(toml::Value::as_str).map(str::to_owned);
            }
            models = codex_models(root, config.as_ref());
        } else if provider == "claude" {
            // Read only the settings fields used by the native CLI, never authentication values.
            let mut settings = serde_json::json!({});
            for path in [root.join("settings.json"), cwd.join(".claude/settings.json"), cwd.join(".claude/settings.local.json")] {
                let Some(value) = std::fs::read(path).ok().and_then(|bytes| serde_json::from_slice::<serde_json::Value>(&bytes).ok()) else { continue };
                for key in ["model", "effortLevel"] { if let Some(value) = value.get(key) { settings[key] = value.clone(); } }
                for key in ["ANTHROPIC_MODEL", "CLAUDE_CODE_EFFORT_LEVEL"] {
                    if let Some(value) = value.get("env").and_then(|env| env.get(key)) { settings["env"][key] = value.clone(); }
                }
            }
            model = settings["env"]["ANTHROPIC_MODEL"].as_str().or_else(|| settings["model"].as_str()).map(str::to_owned);
            effort = settings["env"]["CLAUDE_CODE_EFFORT_LEVEL"].as_str().or_else(|| settings["effortLevel"].as_str()).map(str::to_owned);
        }
    }
    if let Some(id) = model.as_deref().filter(|id| !id.is_empty()) {
        if !models.iter().any(|option| option["id"].as_str() == Some(id)) {
            models.insert(0, serde_json::json!({"id":id,"label":id,"description":"","efforts":[],"defaultEffort":effort}));
        }
    }
    if provider == "codex" && tier.is_none() { tier = Some("default".into()); }
    serde_json::json!({"provider":provider,"model":model,"effort":effort,"serviceTier":tier,
        "canSelectModel":!models.is_empty(),"models":models,"context":null})
}

#[derive(Clone, serde::Serialize)]
pub(crate) struct ScreenLine { text: String, highlighted: bool }
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Snapshot { revision: u64, lines: Vec<ScreenLine>, empty_prompt: bool, prompt_text: Option<String> }

struct Screen { parser: vt100::Parser, end_byte: u64 }
#[derive(Default)]
pub(crate) struct ChatUiScreens(HashMap<String, Screen>);
impl ChatUiScreens {
    pub fn after(&self, id: &str) -> Option<u64> { self.0.get(id).map(|screen| screen.end_byte) }
    pub fn update(&mut self, id: &str, snapshot: &TerminalBufferSnapshot) -> Snapshot {
        let first = snapshot.sizes.first();
        let rows = first.map_or(snapshot.rows, |size| size.rows).clamp(1, 500);
        let cols = first.map_or(snapshot.cols, |size| size.cols).clamp(1, 1000);
        let reset = self.0.get(id).is_none_or(|screen| screen.end_byte != snapshot.start_byte);
        if reset { self.0.insert(id.into(), Screen { parser: vt100::Parser::new(rows, cols, 0), end_byte: snapshot.start_byte }); }
        let screen = self.0.get_mut(id).unwrap();
        let mut cursor = 0;
        let bytes = snapshot.buffer.as_bytes();
        for size in &snapshot.sizes {
            let offset = size.at_byte.saturating_sub(snapshot.start_byte).min(bytes.len() as u64) as usize;
            if offset < cursor { continue; }
            screen.parser.process(&bytes[cursor..offset]);
            screen.parser.screen_mut().set_size(size.rows.clamp(1, 500), size.cols.clamp(1, 1000));
            cursor = offset;
        }
        screen.parser.process(&bytes[cursor..]);
        screen.end_byte = snapshot.end_byte;
        let parsed = screen.parser.screen();
        let (rows, cols) = parsed.size();
        let mut lines: Vec<ScreenLine> = Vec::new();
        for (row, text) in parsed.rows(0, cols).enumerate().take(rows as usize) {
            let highlighted = (0..cols).any(|col| parsed.cell(row as u16, col)
                .is_some_and(|cell| cell.inverse() || cell.bgcolor() != vt100::Color::Default));
            if row > 0 && parsed.row_wrapped(row as u16 - 1) && !text.trim_start().starts_with(['›', '❯', '>']) {
                if let Some(previous) = lines.last_mut() { previous.text.push_str(&text); previous.highlighted |= highlighted; continue; }
            }
            lines.push(ScreenLine { text, highlighted });
        }
        let (prompt_row, _) = parsed.cursor_position();
        let empty_prompt = !(prompt_row > 0 && parsed.row_wrapped(prompt_row - 1))
            && empty_prompt_row(parsed, prompt_row, ['›', '❯', '>']);
        let prompt_text = prompt_text(parsed, prompt_row);
        Snapshot { revision: snapshot.end_byte, lines, empty_prompt, prompt_text }
    }
}

// Return only the editor under the cursor, never an earlier echoed user message.
// Unknown layouts remain None so callers cannot mistake output for unsent input.
fn prompt_text(screen: &vt100::Screen, cursor_row: u16) -> Option<String> {
    let (_, cols) = screen.size();
    let mut parts = Vec::new();
    for row in (0..=cursor_row).rev() {
        let mut text = String::new();
        for col in 0..cols {
            let Some(cell) = screen.cell(row, col) else { continue };
            if cell.is_wide_continuation() { continue; }
            if !cell.dim() {
                let contents = cell.contents();
                text.push_str(if contents.is_empty() { " " } else { &contents });
            }
        }
        let trimmed = text.trim_start();
        if let Some(rest) = trimmed.strip_prefix(['›', '❯', '>']) {
            parts.push((rest.trim_start().to_owned(), screen.row_wrapped(row)));
            parts.reverse();
            let mut prompt = String::new();
            for (index, (part, wrapped)) in parts.iter().enumerate() {
                prompt.push_str(if *wrapped { part } else { part.trim_end() });
                if index + 1 < parts.len() && !wrapped { prompt.push('\n'); }
            }
            return Some(prompt);
        }
        if text.trim().is_empty() || (row < cursor_row && !screen.row_wrapped(row) && text.trim().chars().all(|c| "─━-".contains(c))) {
            return None;
        }
        parts.push((text, screen.row_wrapped(row)));
    }
    None
}

fn has_blocking_tui_banner(lines: &[ScreenLine]) -> bool {
    lines.iter().any(|line| {
        let text = line.text.to_ascii_lowercase();
        [
            "esc to interrupt",
            "escape to interrupt",
            "esc to cancel",
            "enter to select",
            "tab to cycle",
            "press enter to continue",
        ]
        .iter()
        .any(|marker| text.contains(marker))
    })
}

pub(crate) fn prompt_ready_for_submit(snapshot: &TerminalBufferSnapshot) -> bool {
    let mut screens = ChatUiScreens::default();
    let view = screens.update("ready", snapshot);
    !has_blocking_tui_banner(&view.lines) && view.empty_prompt
}

pub(crate) fn unsent_prompt_contains(snapshot: &TerminalBufferSnapshot, marker: &str) -> bool {
    let marker = marker.trim();
    if marker.is_empty() {
        return false;
    }
    let mut screens = ChatUiScreens::default();
    let view = screens.update("submit", snapshot);
    if has_blocking_tui_banner(&view.lines) {
        return false;
    }
    let Some(prompt) = view.prompt_text else {
        return false;
    };
    let normalized: String = prompt.chars().filter(|ch| !ch.is_whitespace()).collect();
    let target: String = marker.chars().filter(|ch| !ch.is_whitespace()).collect();
    !target.is_empty() && normalized.contains(&target)
}

pub(crate) fn codex_external_ready(snapshot: &TerminalBufferSnapshot) -> bool {
    let mut screens = ChatUiScreens::default();
    let view = screens.update("handoff", snapshot);
    if has_blocking_tui_banner(&view.lines) {
        return false;
    }
    let screen = screens.0["handoff"].parser.screen();
    let (_, cols) = screen.size();
    let Some(row) = screen.rows(0, cols).enumerate().filter_map(|(row, text)| {
        text.trim_start().starts_with('›').then_some(row as u16)
    }).last() else {
        return false;
    };
    empty_prompt_row(screen, row, ['›'])
}

fn empty_prompt_row<const N: usize>(screen: &vt100::Screen, row: u16, markers: [char; N]) -> bool {
    if screen.row_wrapped(row) {
        return false;
    }
    let (_, cols) = screen.size();
    let mut cells = (0..cols).filter_map(|col| screen.cell(row, col));
    let marker = cells.find(|cell| !cell.contents().trim().is_empty());
    marker.is_some_and(|cell| markers.iter().any(|marker| cell.contents().starts_with(*marker)))
        && cells.all(|cell| cell.contents().trim().is_empty() || cell.dim())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn history_defaults_read_codex_profile_without_a_catalog_or_session() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("config.toml"), "model = 'base'\nmodel_reasoning_effort = 'medium'\nprofile = 'active'\n[profiles.active]\nmodel = 'configured-model'\nmodel_reasoning_effort = 'high'\nservice_tier = 'priority'\n").unwrap();
        let state = history_controls_from("codex", Some(dir.path()), dir.path());
        assert_eq!(state["model"], "configured-model");
        assert_eq!(state["effort"], "high");
        assert_eq!(state["serviceTier"], "priority");
        assert_eq!(state["models"][0]["id"], "configured-model");
        assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 1);
        std::fs::write(dir.path().join("config.toml"), "broken").unwrap();
        let state = history_controls_from("codex", Some(dir.path()), dir.path());
        assert!(state["model"].is_null());
        assert_eq!(state["models"].as_array().unwrap().len(), 0);
    }

    #[test]
    fn history_defaults_read_claude_workspace_settings_and_only_return_model_fields() {
        let global = tempfile::tempdir().unwrap();
        let project = tempfile::tempdir().unwrap();
        std::fs::create_dir(project.path().join(".claude")).unwrap();
        std::fs::write(global.path().join("settings.json"), r#"{"model":"base","env":{"ANTHROPIC_API_KEY":"do-not-return"}}"#).unwrap();
        std::fs::write(project.path().join(".claude/settings.json"), r#"{"model":"workspace","effortLevel":"high"}"#).unwrap();
        std::fs::write(project.path().join(".claude/settings.local.json"), r#"{"model":"local-model"}"#).unwrap();
        let state = history_controls_from("claude", Some(global.path()), project.path());
        assert_eq!(state["model"], "local-model");
        assert_eq!(state["effort"], "high");
        assert!(!state.to_string().contains("do-not-return"));
        assert!(state["context"].is_null());
    }

    #[test]
    fn history_catalog_is_read_only_and_respects_custom_profile_catalogs() {
        let dir = tempfile::tempdir().unwrap();
        let catalog = serde_json::json!({"models":[{"slug":"configured-model","display_name":"Configured", "default_reasoning_level":"high", "supported_reasoning_levels":[{"effort":"high"}]}, {"slug":"hidden-model","visibility":"hide"}]});
        std::fs::write(dir.path().join("custom.json"), catalog.to_string()).unwrap();
        std::fs::write(dir.path().join("config.toml"), "profile = 'custom'\n[profiles.custom]\nmodel_catalog_json = 'custom.json'\n").unwrap();
        let models = codex_history_models(dir.path());
        assert_eq!(models.len(), 1);
        assert_eq!(models[0]["id"], "configured-model");
        assert_eq!(models[0]["efforts"][0]["id"], "high");
        std::fs::write(dir.path().join("custom.json"), "broken").unwrap();
        assert!(codex_history_models(dir.path()).is_empty());
        let empty = tempfile::tempdir().unwrap();
        assert!(codex_history_models(empty.path()).is_empty());
        assert_eq!(std::fs::read_dir(empty.path()).unwrap().count(), 0);
    }
    fn snapshot(text: &str, start: u64) -> TerminalBufferSnapshot {
        TerminalBufferSnapshot { buffer: text.into(), start_byte: start, end_byte: start + text.len() as u64,
            cols: 80, rows: 24, modes: String::new(), sizes: vec![] }
    }
    #[test]
    fn preserves_menu_selection_across_incremental_repaints_and_sessions() {
        let mut screens = ChatUiScreens::default();
        let initial = snapshot("Select Model\r\n\x1b[7m› 1. First\x1b[0m\r\n  2. Second\r\nEnter to select", 0);
        let first = screens.update("a", &initial);
        assert!(first.lines[1].highlighted);
        let second = screens.update("a", &snapshot("\x1b[2;1H\x1b[2K  1. First\x1b[3;1H\x1b[7m› 2. Second\x1b[0m", initial.end_byte));
        assert!(!second.lines[1].highlighted);
        assert!(second.lines[2].highlighted);
        assert!(screens.update("b", &snapshot("Separate", 0)).lines[0].text.contains("Separate"));
        assert!(screens.update("a", &snapshot("Reset", second.revision + 100)).lines[0].text.contains("Reset"));
    }

    #[test]
    fn codex_external_handoff_requires_an_idle_empty_prompt() {
        assert!(codex_external_ready(&snapshot("› ", 0)));
        assert!(codex_external_ready(&snapshot("› \x1b[2mAsk Codex a question\x1b[0m", 0)));
        assert!(!codex_external_ready(&snapshot("› keep this draft", 0)));
        assert!(!codex_external_ready(&snapshot("› \r\nWorking (esc to interrupt)", 0)));
        assert!(!codex_external_ready(&snapshot("› 1. Select\r\nEnter to select", 0)));
    }

    #[test]
    fn scheduled_send_requires_an_empty_prompt_on_the_cursor_row() {
        let mut screens = ChatUiScreens::default();
        for (text, expected) in [
            ("› \x1b[2mAsk Codex a question\x1b[0m", true),
            ("› \x1b[2mAsk Codex a question\x1b[0m\r\n  footer\x1b[1;3H", true),
            ("❯ ", true),
            ("› unsubmitted text", false),
            ("› \r\nstatus footer", false),
        ] {
            assert_eq!(screens.update("scheduled", &snapshot(text, 0)).empty_prompt, expected);
        }
    }

    #[test]
    fn delivery_reads_only_the_prompt_under_the_cursor() {
        let mut screens = ChatUiScreens::default();
        for (text, expected) in [
            ("› hello", Some("hello")),
            ("› \x1b[2mAsk Codex a question\x1b[0m", Some("")),
            ("❯ 第一行\r\n  第二行", Some("第一行\n  第二行")),
            ("› [Pasted text #1 +20 lines]", Some("[Pasted text #1 +20 lines]")),
            ("› old message\r\n\r\nstatus footer", None),
        ] {
            assert_eq!(screens.update("delivery", &snapshot(text, 0)).prompt_text.as_deref(), expected);
        }
    }

    #[test]
    fn delivery_preserves_soft_wrapped_paths_and_wide_characters() {
        let mut screens = ChatUiScreens::default();
        let mut buffer = snapshot("› abcdefghijk你好吗", 0);
        buffer.cols = 8;
        // vt100 may represent the early wrap before a wide glyph as a newline.
        // Keep every character; delivery comparison ignores layout whitespace.
        assert_eq!(screens.update("delivery", &buffer).prompt_text.unwrap().replace('\n', ""), "abcdefghijk你好吗");
    }

    #[test]
    fn scheduled_prompt_survives_a_resize_through_a_wide_character() {
        let mut screens = ChatUiScreens::default();
        let mut before = snapshot("a你", 0);
        before.cols = 4;
        screens.update("scheduled", &before);

        let mut after = snapshot("\x1b[1;2H\x1b[K\r\n› ", before.end_byte);
        after.cols = 2;
        after.sizes = vec![crate::models::TerminalSizeMark {
            at_byte: before.end_byte,
            cols: after.cols,
            rows: after.rows,
        }];
        let view = screens.update("scheduled", &after);
        assert_eq!(view.lines[0].text, "a");
        assert!(view.empty_prompt);
    }

    #[test]
    fn prompt_ready_and_unsent_detection_handle_cold_start_wraps_and_banners() {
        assert!(!prompt_ready_for_submit(&snapshot("Loading MCP servers...", 0)));
        assert!(prompt_ready_for_submit(&snapshot("› \x1b[2mAsk a question\x1b[0m", 0)));
        assert!(prompt_ready_for_submit(&snapshot("❯ ", 0)));
        assert!(!prompt_ready_for_submit(&snapshot("› \r\nWorking (esc to interrupt)", 0)));
        assert!(!prompt_ready_for_submit(&snapshot("› 1. Allow\r\nEnter to select", 0)));

        let wrapped = snapshot(
            "› 读取并执行这个任务文件：D:/plugins/.superhigh/terminal-prompts/prompt-20cd51d1-18bd-\r\n  4e0f-99c7-8c02216e911a.md",
            0,
        );
        assert!(unsent_prompt_contains(&wrapped, "prompt-20cd51d1-18bd-4e0f-99c7-8c02216e911a.md"));
        assert!(!unsent_prompt_contains(&snapshot("› \x1b[2mAsk a question\x1b[0m", 0), "prompt-20cd51d1-18bd-4e0f-99c7-8c02216e911a.md"));
        assert!(!unsent_prompt_contains(
            &snapshot("› prompt-20cd51d1-18bd-4e0f-99c7-8c02216e911a.md\r\nEnter to select", 0),
            "prompt-20cd51d1-18bd-4e0f-99c7-8c02216e911a.md",
        ));
    }
}
