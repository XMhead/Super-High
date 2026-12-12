use superhigh_desktop_status::github::{github_account_status, GitHubAccountStatus};

#[tauri::command]
pub async fn github_account_status_command() -> Result<GitHubAccountStatus, String> {
    tauri::async_runtime::spawn_blocking(github_account_status)
        .await
        .map_err(|error| format!("GitHub 状态查询被中断：{error}"))?
        .map_err(|error| error.to_string())
}
