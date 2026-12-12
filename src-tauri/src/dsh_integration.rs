use tauri::{Manager, Runtime};

#[derive(Default)]
pub struct WebviewState {
    pub requested_urls: tokio::sync::Mutex<std::collections::HashMap<String, tauri::Url>>,
}

pub fn webview_label(owner: &str) -> String {
    format!("dsh-web-{owner}")
}

pub fn apply_theme<R: Runtime>(
    webview: &tauri::Webview<R>,
    theme: &serde_json::Value,
) -> Result<(), String> {
    let json = serde_json::to_string(theme).map_err(|e| e.to_string())?;
    webview
        .eval(format!("window.__superhighDshSetTheme?.({json})"))
        .map_err(|e| e.to_string())
}

pub fn on_navigation<R: Runtime>(app: &tauri::AppHandle<R>, owner: &str, url: &tauri::Url) -> bool {
    if url.host_str() != Some("superhigh-dsh.local") {
        return true;
    }
    let fields: std::collections::HashMap<_, _> = url.query_pairs().into_owned().collect();
    if url.path() == "/shortcut" && owner.starts_with("editor-") {
        use tauri::Emitter;
        if let Some(key @ ("F1" | "F4")) = fields.get("key").map(String::as_str) {
            if key == "F4" {
                if let Some(parent) = app.get_webview(owner) {
                    let _ = parent.set_focus();
                }
            }
            let _ = app.emit_to(
                tauri::EventTarget::webview_window(owner),
                "editor-window-shortcut",
                key,
            );
        }
        return false;
    }
    if url.path() != "/action" {
        return false;
    }
    let module = fields.get("module").cloned().unwrap_or_default();
    let action = fields.get("action").cloned().unwrap_or_default();
    let request = fields.get("request").cloned().unwrap_or_default();
    let app = app.clone();
    let label = webview_label(owner);
    std::thread::spawn(move || {
        let result = superhigh_workspace_extensions::dsh::package_action(&module, &action);
        let payload = match result {
            Ok(value) => serde_json::json!({"request":request,"result":value}),
            Err(error) => serde_json::json!({"request":request,"error":error}),
        };
        if let Some(webview) = app.get_webview(&label) {
            let _ = webview.eval(format!("window.__superhighDshResult?.({payload})"));
        }
    });
    false
}
