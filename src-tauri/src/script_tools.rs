use std::{collections::HashMap, path::Path};

use anyhow::Result;
use superhigh_workspace_extensions::script_tools::{self as core, Invocation};
pub use superhigh_workspace_extensions::script_tools::{
    ScriptToolListResponse, ScriptToolProgress, ScriptToolRunResponse,
};

pub fn list_project_script_tools(workspace: &Path) -> Result<ScriptToolListResponse> {
    inspect_project_script_tools(workspace, false)
}

pub fn inspect_project_script_tools(
    workspace: &Path,
    include_hidden: bool,
) -> Result<ScriptToolListResponse> {
    inspect_script_tools(workspace, include_hidden, "effective")
}

pub fn inspect_script_tools(
    workspace: &Path,
    include_hidden: bool,
    scope: &str,
) -> Result<ScriptToolListResponse> {
    core::inspect_script_tools(
        workspace,
        &crate::cli_workspace::app_data_path()?,
        include_hidden,
        scope,
    )
}

pub fn run_project_script_tool(
    workspace: &Path,
    id: &str,
    values: &HashMap<String, String>,
) -> Result<ScriptToolRunResponse> {
    run_project_script_tool_streaming(workspace, id, values, &|_| {})
}

pub fn run_project_script_tool_streaming(
    workspace: &Path,
    id: &str,
    values: &HashMap<String, String>,
    progress: &(dyn Fn(ScriptToolProgress) + Sync),
) -> Result<ScriptToolRunResponse> {
    run(workspace, id, values, "effective", false, progress)
}

pub fn run_script_tool_checked(
    workspace: &Path,
    id: &str,
    values: &HashMap<String, String>,
    scope: &str,
) -> Result<ScriptToolRunResponse> {
    run(workspace, id, values, scope, true, &|_| {})
}

fn run(
    workspace: &Path,
    id: &str,
    values: &HashMap<String, String>,
    scope: &str,
    strict: bool,
    progress: &(dyn Fn(ScriptToolProgress) + Sync),
) -> Result<ScriptToolRunResponse> {
    let data_dir = crate::cli_workspace::app_data_path()?;
    core::run(
        workspace,
        &data_dir,
        Invocation {
            tool_id: id,
            scope,
            strict,
            selected: None,
        },
        values,
        progress,
        |path| {
            #[cfg(not(test))]
            superhigh_workspace_extensions::script_usage::record_direct(&data_dir, path);
            #[cfg(test)]
            let _ = path;
        },
    )
}
