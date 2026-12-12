pub use core::{ScriptUsageDailyRow, ScriptUsageResponse, SkillScriptUsage};
use superhigh_workspace_extensions::script_usage as core;

pub fn start_background_scan() {
    if let Ok(data_dir) = crate::cli_workspace::app_data_path() {
        core::start_background_scan(data_dir, core::user_home());
    }
}

pub fn load(workspace: &str) -> ScriptUsageResponse {
    load_checked(workspace, false)
        .unwrap_or_else(|error| ScriptUsageResponse::unavailable(workspace, error))
}

pub fn load_checked(workspace: &str, all: bool) -> anyhow::Result<ScriptUsageResponse> {
    core::load_checked(
        &crate::cli_workspace::app_data_path()?,
        core::user_home().as_deref(),
        workspace,
        all,
    )
}
