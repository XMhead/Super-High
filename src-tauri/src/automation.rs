pub(crate) use superhigh_automation::{delete, list, save, start_scheduler, Task};

#[tauri::command]
pub async fn automation_list_command(
    app: tauri::AppHandle,
    project_path: Option<String>,
) -> Result<Vec<Task>, String> {
    let data = crate::db::app_data_dir(&app).map_err(|e| e.to_string())?;
    list(&data, project_path.as_deref()).map_err(|e| format!("{e:#}"))
}
#[tauri::command]
pub async fn automation_save_command(
    app: tauri::AppHandle,
    task: Task,
    project_path: Option<String>,
) -> Result<Task, String> {
    let data = crate::db::app_data_dir(&app).map_err(|e| e.to_string())?;
    save(&data, task, project_path.as_deref()).map_err(|e| format!("{e:#}"))
}
#[tauri::command]
pub async fn automation_delete_command(
    app: tauri::AppHandle,
    scope: String,
    id: String,
    project_path: Option<String>,
) -> Result<(), String> {
    let data = crate::db::app_data_dir(&app).map_err(|e| e.to_string())?;
    delete(&data, &scope, &id, project_path.as_deref()).map_err(|e| format!("{e:#}"))
}
