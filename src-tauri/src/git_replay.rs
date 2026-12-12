//! Tauri commands for Git replay.

use std::path::PathBuf;

use anyhow::{Context, Result};
use tauri::AppHandle;

use crate::models::TerminalSessionDto;
use crate::terminal::{TerminalManager, find_program};
use superhigh_desktop_status::github::{GitHubRepoSummary, list_github_repos};
pub use superhigh_workspace_git::replay::GitReplayOptions;
use superhigh_workspace_git::replay::{
    GitReplayStatus, GitReplayTarget, INSTALL_COMMAND, launch_args, prepare_replay, replay_status,
};

const PROVIDER_KIND: &str = "git-replay";

pub fn start_replay(
    app: &AppHandle,
    terminal: &TerminalManager,
    workspace_id: Option<String>,
    repo_path: &str,
    options: &GitReplayOptions,
) -> Result<TerminalSessionDto> {
    let program = find_program("gitlogue")
        .with_context(|| format!("未检测到 gitlogue，请先运行 `{INSTALL_COMMAND}` 安装"))?;
    let repo = PathBuf::from(repo_path.trim());
    let args = launch_args(&repo, options)?;
    terminal.create_program_session(
        app,
        workspace_id,
        PROVIDER_KIND,
        "Git 回放",
        &program,
        &args,
        &repo,
    )
}

#[tauri::command]
pub async fn github_repo_list_command() -> Result<Vec<GitHubRepoSummary>, String> {
    tauri::async_runtime::spawn_blocking(list_github_repos)
        .await
        .map_err(|error| format!("GitHub 仓库查询被中断：{error}"))?
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn git_replay_status_command() -> Result<GitReplayStatus, String> {
    let program = tauri::async_runtime::spawn_blocking(|| find_program("gitlogue"))
        .await
        .map_err(|error| error.to_string())?;
    Ok(replay_status(program.as_deref()))
}

#[tauri::command]
pub async fn git_replay_prepare_command(
    app: AppHandle,
    name_with_owner: Option<String>,
    workspace_path: Option<String>,
) -> Result<GitReplayTarget, String> {
    let cache_root = crate::db::app_data_dir(&app)
        .map_err(|error| error.to_string())?
        .join("git-replay");
    tauri::async_runtime::spawn_blocking(move || {
        prepare_replay(
            &cache_root,
            name_with_owner.as_deref(),
            workspace_path.as_deref(),
        )
    })
    .await
    .map_err(|error| format!("仓库准备被中断：{error}"))?
    .map_err(|error| format!("{error:#}"))
}
