use anyhow::Result;
use superhigh_workspace_git::{
    git_commit_detail, git_commit_file_diff, git_log, git_status, git_working_diff, GitCommit,
    GitCommitDetail, GitFileDiff, GitStatus,
};

async fn blocking<T, F>(task: F) -> Result<T, String>
where
    T: Send + 'static,
    F: FnOnce() -> Result<T> + Send + 'static,
{
    tauri::async_runtime::spawn_blocking(task)
        .await
        .map_err(|error| format!("Git 操作被中断：{error}"))?
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn git_status_command(project_path: String) -> Result<GitStatus, String> {
    blocking(move || git_status(&project_path)).await
}

#[tauri::command]
pub async fn git_log_command(
    project_path: String,
    limit: Option<u32>,
    skip: Option<u32>,
) -> Result<Vec<GitCommit>, String> {
    let limit = limit.unwrap_or(80);
    let skip = skip.unwrap_or(0);
    blocking(move || git_log(&project_path, limit, skip)).await
}

#[tauri::command]
pub async fn git_commit_detail_command(
    project_path: String,
    hash: String,
) -> Result<GitCommitDetail, String> {
    blocking(move || git_commit_detail(&project_path, &hash)).await
}

#[tauri::command]
pub async fn git_working_diff_command(
    project_path: String,
    path: String,
    old_path: Option<String>,
) -> Result<GitFileDiff, String> {
    blocking(move || git_working_diff(&project_path, &path, old_path.as_deref())).await
}

#[tauri::command]
pub async fn git_commit_file_diff_command(
    project_path: String,
    hash: String,
    path: String,
    old_path: Option<String>,
) -> Result<GitFileDiff, String> {
    blocking(move || git_commit_file_diff(&project_path, &hash, &path, old_path.as_deref())).await
}
