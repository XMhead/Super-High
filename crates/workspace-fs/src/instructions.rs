use std::path::PathBuf;

use anyhow::Context;
use serde::Serialize;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GlobalInstructionFile {
    pub provider: &'static str,
    pub file_name: &'static str,
    pub file_path: String,
    pub exists: bool,
}

pub fn discover_global_instruction_files() -> anyhow::Result<Vec<GlobalInstructionFile>> {
    let home = std::env::var_os("USERPROFILE")
        .or_else(|| std::env::var_os("HOME"))
        .filter(|value| !value.is_empty())
        .map(PathBuf::from)
        .context("找不到用户主目录")?;
    Ok([
        ("Codex", "CODEX_HOME", ".codex", "AGENTS.md"),
        ("Claude Code", "CLAUDE_CONFIG_DIR", ".claude", "CLAUDE.md"),
    ]
    .into_iter()
    .map(|(provider, variable, fallback, file_name)| {
        let directory = std::env::var_os(variable)
            .filter(|value| !value.is_empty())
            .map(PathBuf::from)
            .unwrap_or_else(|| home.join(fallback));
        let path = directory.join(file_name);
        GlobalInstructionFile {
            provider,
            file_name,
            file_path: crate::normalize_path(&path),
            exists: path.is_file(),
        }
    })
    .collect())
}
