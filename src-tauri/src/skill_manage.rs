use std::path::Path;
use superhigh_workspace_extensions::skill_management::{self, SkillManagement, SyncResult};

async fn blocking<T: Send + 'static>(
    f: impl FnOnce() -> anyhow::Result<T> + Send + 'static,
) -> Result<T, String> {
    tokio::task::spawn_blocking(f)
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| format!("{e:#}"))
}

#[tauri::command]
pub(crate) async fn list_skill_management_command(
    app: tauri::AppHandle,
    project_path: Option<String>,
) -> Result<SkillManagement, String> {
    blocking(move || {
        skill_management::list(
            &crate::system_skills::root(&app)?,
            project_path.as_deref().map(Path::new),
        )
    })
    .await
}

#[tauri::command]
pub(crate) async fn set_skill_link_command(
    app: tauri::AppHandle,
    project_path: Option<String>,
    skill_path: String,
    target_id: String,
    enabled: bool,
) -> Result<(), String> {
    blocking(move || {
        skill_management::set_link(
            &crate::system_skills::root(&app)?,
            project_path.as_deref().map(Path::new),
            &skill_path,
            &target_id,
            enabled,
        )
    })
    .await
}

#[tauri::command]
pub(crate) async fn set_skillshare_target_command(
    project_path: Option<String>,
    target_id: String,
    enabled: bool,
) -> Result<(), String> {
    blocking(move || {
        skill_management::set_target(project_path.as_deref().map(Path::new), &target_id, enabled)
    })
    .await
}

#[tauri::command]
pub(crate) async fn sync_skillshare_command(
    project_path: Option<String>,
    scope: String,
) -> Result<SyncResult, String> {
    blocking(move || skill_management::sync(project_path.as_deref().map(Path::new), &scope, None))
        .await
}

#[tauri::command]
pub(crate) async fn set_skillshare_enabled_command(
    project_path: Option<String>,
    scope: String,
    skill_path: String,
    enabled: bool,
) -> Result<SyncResult, String> {
    blocking(move || {
        skill_management::sync(
            project_path.as_deref().map(Path::new),
            &scope,
            Some((&skill_path, enabled)),
        )
    })
    .await
}
