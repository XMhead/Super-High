use std::path::Path;

pub use superhigh_html_preview::HtmlPreviews;

#[tauri::command]
pub async fn open_html_preview(
    previews: tauri::State<'_, HtmlPreviews>,
    workspace_root: String,
    path: String,
    owner: String,
    draft: Option<String>,
) -> Result<String, String> {
    previews
        .open(Path::new(&workspace_root), Path::new(&path), owner, draft)
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn close_html_preview_draft(
    previews: tauri::State<'_, HtmlPreviews>,
    url: String,
    owner: String,
) {
    previews.close_draft(&url, &owner);
}
