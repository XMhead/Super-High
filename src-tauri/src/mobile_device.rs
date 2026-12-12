//! Tauri adapters for desktop and CLI mobile control.
use anyhow::{Context, Result};
use serde_json::{Value, json};
use std::{sync::OnceLock, time::Duration};
use tauri::Manager;
#[path = "mobile_device_core.rs"]
mod core;
use core::{Controller, Endpoint, Host, Request};

fn controller() -> &'static Controller {
    static CONTROLLER: OnceLock<Controller> = OnceLock::new();
    CONTROLLER.get_or_init(Controller::default)
}

struct TauriHost<'a>(&'a tauri::AppHandle);
impl Host for TauriHost<'_> {
    fn auto_enabled(&self) -> Result<bool> {
        self.0.state::<crate::AppState>().db.with_connection(|conn| {
        conn.execute_batch("CREATE TABLE IF NOT EXISTS mobile_usb_state (id INTEGER PRIMARY KEY CHECK(id=1), enabled INTEGER NOT NULL)")?;
        Ok(conn.query_row("SELECT enabled FROM mobile_usb_state WHERE id=1", [], |r| r.get(0)).unwrap_or(false))
    })
    }
    fn set_auto(&self, enabled: bool) -> Result<()> {
        Self::auto_enabled(self)?;
        self.0.state::<crate::AppState>().db.with_connection(|conn| {
        conn.execute("INSERT INTO mobile_usb_state(id,enabled) VALUES(1,?1) ON CONFLICT(id) DO UPDATE SET enabled=excluded.enabled", [enabled])?;
        Ok(())
    })
    }
    fn endpoint(&self) -> Result<Endpoint> {
        let state = self.0.state::<crate::AppState>();
        let config = crate::ensure_mobile_host_config(&state.db)?;
        if !state.mobile_host.status(&config).running {
            state.db.set_mobile_host_enabled(true)?;
            state.mobile_host.start(
                std::sync::Arc::clone(&state.db),
                self.0.clone(),
                std::sync::Arc::clone(&state.terminal),
                config.clone(),
            )?;
        }
        let host = state.mobile_host.status(&config);
        let mut ports = state
            .db
            .list_mobile_host_instances()?
            .into_iter()
            .map(|h| h.port)
            .collect::<Vec<_>>();
        ports.push(host.port);
        ports.sort_unstable();
        ports.dedup();
        let page = crate::mobile_host::mobile_page_directory().context("手机页面未构建")?;
        Ok(Endpoint {
            port: host.port,
            token: config.token,
            ports,
            page,
            lan_url: host.urls.into_iter().find(|url| !url.starts_with("http://127.0.0.1:")),
        })
    }
}

#[cfg(windows)]
pub(crate) fn gpui_control_endpoint(host: Option<&str>) -> Result<Option<std::path::PathBuf>> {
    use superhigh_agent_host_client::{GPUI_FILES_CONTROL_ENV, gpui_files_control_path};
    use std::path::PathBuf;
        let agent_endpoint = std::env::var_os(GPUI_FILES_CONTROL_ENV).map(PathBuf::from);
        let endpoint = match host {
            Some("gpui") => Some(match agent_endpoint {
                Some(path) => path,
                None => {
                    let data = std::env::var_os("SUPERHIGH_GPUI_DATA_DIR")
                        .map(PathBuf::from)
                        .or_else(|| std::env::var_os("LOCALAPPDATA").map(|root|
                            PathBuf::from(root).join("SuperHigh.GPUI")))
                        .context("找不到 GPUI 数据目录")?;
                    gpui_files_control_path(&data)
                }
            }),
            Some("tauri") => None,
            _ => agent_endpoint,
        };
    Ok(endpoint)
}

pub(crate) fn call(operation: &str, arguments: Value) -> Result<Value> {
    let mut request = arguments.as_object().cloned().context("手机参数需要对象")?;
    let host = request.remove("host").map(serde_json::from_value::<String>).transpose()?;
    anyhow::ensure!(matches!(host.as_deref(), None | Some("gpui" | "tauri")), "手机宿主必须是 gpui 或 tauri");
    request.insert("operation".into(), Value::String(operation.into()));
    // Validate before IPC, including unknown fields.
    let request: Request = serde_json::from_value(Value::Object(request))?;
    if operation == "phone" { crate::mobile_phone::validate(request.command.as_ref().context("缺少 command")?)?; }
    else { anyhow::ensure!(request.command.is_none(), "command 仅用于 mobile phone"); }
    #[cfg(windows)]
    {
        use superhigh_agent_host_client::{
            send_gpui_control_request,
        };

        let message = json!({"operation":"mobile.control","request":request});
        let endpoint = gpui_control_endpoint(host.as_deref())?;
        if let Some(endpoint) = endpoint {
            return send_gpui_control_request(&endpoint, message, Duration::from_secs(185));
        }

        tauri::async_runtime::block_on(async {
            tokio::time::timeout(Duration::from_secs(180), crate::local_control::send_request_async::<_, Value>(
                &message))
                .await.context("手机请求仍可能在运行，请先查询状态")?
        })
    }
    #[cfg(not(windows))]
    {
        let _ = request;
        anyhow::bail!("手机管理需要运行 Windows 桌面应用");
    }
}

pub(crate) fn execute_bridge(app: &tauri::AppHandle, raw: &str) -> Value {
    let result = serde_json::from_str::<Value>(raw)
        .map_err(anyhow::Error::from)
        .and_then(|v| Ok(serde_json::from_value::<Request>(v["request"].clone())?))
        .and_then(|request| execute_request(app, request));
    match result {
        Ok(value) => json!({"ok":true,"result":value}),
        Err(error) => {
            json!({"ok":false,"error":{"code":"mobile_request_failed","message":error.to_string()}})
        }
    }
}

#[tauri::command]
pub(crate) async fn mobile_device_command(
    app: tauri::AppHandle,
    request: Request,
) -> Result<Value, String> {
    tokio::task::spawn_blocking(move || execute_request(&app, request))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())
}

fn execute_request(app: &tauri::AppHandle, request: Request) -> Result<Value> {
    if matches!(request.operation.as_str(), "lan-update" | "lan-status" | "lan-cancel") {
        anyhow::ensure!(request.device_id.is_none() && request.command.is_none(), "局域网更新不使用 ADB 设备或手机控制指令");
        let state = app.state::<crate::AppState>();
        let apk = &state.mobile_host.apk;
        if request.operation == "lan-update" {
            let path = std::path::Path::new(request.apk_path.as_deref().context("lan-update 需要 --apk")?);
            let version = core::apk_version(path)?;
            TauriHost(app).endpoint()?;
            apk.offer(path, version)?;
        } else {
            anyhow::ensure!(request.apk_path.is_none(), "只有 lan-update 接受安装包");
            if request.operation == "lan-cancel" { apk.clear(); }
        }
        return Ok(apk.status());
    }
    if request.operation != "phone" {
        anyhow::ensure!(request.command.is_none(), "command 仅用于 mobile phone");
        return controller().execute(&TauriHost(app), request);
    }
    let command=request.command.context("缺少手机 command")?;
    let mut value=app.state::<crate::AppState>().mobile_host.phone_request(request.device_id.as_deref(),command)?;
    if let Some(encoded)=value.as_object_mut().and_then(|value| value.remove("imageBase64")) {
        use base64::Engine;
        let bytes=base64::engine::general_purpose::STANDARD.decode(encoded.as_str().context("截图数据无效")?)?;
        let directory=app.path().app_cache_dir()?.join("phone-control/screenshots");
        std::fs::create_dir_all(&directory)?;
        let path=directory.join(format!("{}.jpg",uuid::Uuid::new_v4()));
        std::fs::write(&path,bytes)?;
        value["path"]=json!(path);
    }
    Ok(value)
}

pub(crate) fn synchronize(app: &tauri::AppHandle) -> Result<()> {
    controller().synchronize(&TauriHost(app))
}

pub(crate) fn shutdown() {
    controller().shutdown();
}
