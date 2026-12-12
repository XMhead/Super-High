use std::{
    collections::HashMap,
    net::TcpStream,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc, Arc, Mutex,
    },
    time::Duration,
};

use anyhow::Context;
use tauri::{Emitter, Manager};
use superhigh_mobile_host::{BIND_ADDRESS, HttpRequest, MobileNoticeReply, Server, bind_mobile_host_listener, buffer_since, decoded_path, now_seconds, parse_body, query_params, required_path_param, urls_for_port, valid_notice_answers, wait_for_terminal_buffer, write_json, write_json_error};

use crate::{
    cli_conversations,
    db::AppDb,
    fs_ops::normalize_path,
    mobile_pairing::{Discovery, MobilePairing, PairingOffer},
    models::{MobileHostApiStatus, MobileHostConfig, MobileHostStatus, MobileViewState, MobileWorkspaceHost, TerminalExitEvent},
    terminal::{detect_cli_environments, SharedTerminalManager},
};

pub type SharedMobileHostManager = Arc<MobileHostManager>;

pub struct MobileHostManager {
    pub(crate) apk: Arc<crate::mobile_apk::MobileApk>,
    lifecycle: Mutex<()>,
    runtime: Mutex<Option<MobileHostRuntime>>,
    active_project: Arc<Mutex<Option<String>>>,
    view_state: Arc<Mutex<MobileViewState>>,
    pending_ui: Arc<Mutex<HashMap<String, mpsc::Sender<Result<serde_json::Value, String>>>>>,
    phone: Arc<crate::mobile_phone::PhoneControl>,
    instance_id: String,
    monitor_stop: AtomicBool,
}

struct MobileHostRuntime {
    _server: Server,
    _discovery: Option<Discovery>,
    pairing: Arc<MobilePairing>,
    bind: String,
    port: u16,
    token: String,
    configured_port: u16,
    db: Arc<AppDb>,
}

impl Default for MobileHostManager {
    fn default() -> Self {
        Self {
            apk: Arc::default(),
            lifecycle: Mutex::new(()),
            runtime: Mutex::new(None),
            active_project: Arc::new(Mutex::new(None)),
            view_state: Arc::new(Mutex::new(MobileViewState::default())),
            pending_ui: Arc::new(Mutex::new(HashMap::new())),
            phone: Arc::new(crate::mobile_phone::PhoneControl::default()),
            instance_id: uuid::Uuid::new_v4().to_string(),
            monitor_stop: AtomicBool::new(false),
        }
    }
}

impl MobileHostManager {
    pub fn set_view_state(&self, state: MobileViewState) {
        *self.view_state.lock().unwrap() = state;
    }

    pub fn complete_ui(&self, id: &str, result: serde_json::Value, error: Option<String>) {
        if let Some(sender) = self.pending_ui.lock().unwrap().remove(id) {
            let _ = sender.send(error.map_or(Ok(result), Err));
        }
    }

    pub fn set_active_project(&self, path: Option<String>) -> anyhow::Result<()> {
        *self.active_project.lock().map_err(|_| anyhow::anyhow!("当前工作区状态不可用"))? = path.clone();
        if let Some(runtime) = self.runtime.lock().unwrap().as_ref() {
            runtime.db.upsert_mobile_host_instance(
                &self.instance_id,
                std::process::id(),
                runtime.port,
                path.as_deref(),
            )?;
        }
        Ok(())
    }

    pub fn start(
        &self,
        db: Arc<AppDb>,
        app: tauri::AppHandle,
        terminal: SharedTerminalManager,
        config: MobileHostConfig,
    ) -> anyhow::Result<MobileHostStatus> {
        let _lifecycle = self.lifecycle.lock().unwrap();
        self.start_runtime(db, app, terminal, config)
    }

    fn start_runtime(
        &self,
        db: Arc<AppDb>,
        app: tauri::AppHandle,
        terminal: SharedTerminalManager,
        config: MobileHostConfig,
    ) -> anyhow::Result<MobileHostStatus> {
        let config = normalized_config(config);
        self.stop_runtime();

        let listener = bind_mobile_host_listener(config.port)?;
        let port = listener.local_addr()?.port();
        let token = config.token.clone();
        let pairing = Arc::new(MobilePairing::new(Arc::clone(&db))?);
        let active_project = Arc::clone(&self.active_project);
        let view_state = Arc::clone(&self.view_state);
        let pending_ui = Arc::clone(&self.pending_ui);
        let thread_db = Arc::clone(&db);
        let active_project_path = self.active_project.lock().ok().and_then(|path| path.clone());
        db.upsert_mobile_host_instance(
            &self.instance_id,
            std::process::id(),
            port,
            active_project_path.as_deref(),
        )?;

        let context = MobileHostContext {
            db: thread_db, app, terminal, active_project, view_state, pending_ui,
            phone: Arc::clone(&self.phone),
            apk: Arc::clone(&self.apk),
        };
        let auth_pairing = Arc::clone(&pairing);
        let request_pairing = Arc::clone(&pairing);
        let server = Server::start(
            listener,
            move |request| MobilePairing::handles(request)
                || crate::mobile_apk::MobileApk::handles_browser(request)
                || (!token.is_empty() && request.bearer_token() == token)
                || auth_pairing.accepts(request.bearer_token()),
            mobile_page_directory,
            move |stream, request| {
                if MobilePairing::handles(&request) {
                    request_pairing.route(stream, &request);
                } else if crate::mobile_apk::MobileApk::handles_browser(&request) {
                    context.apk.serve_browser(stream, &request);
                } else {
                    route_request(stream, &context, request);
                }
            },
        ).inspect_err(|_| { let _ = db.remove_mobile_host_instance(&self.instance_id); })?;
        let discovery = pairing.advertise(port).inspect_err(|err| {
            eprintln!("[Super High] Mobile Host discovery: {err}");
        }).ok();
        let runtime = MobileHostRuntime {
            _server: server,
            _discovery: discovery,
            pairing,
            bind: BIND_ADDRESS.to_string(),
            port,
            token: config.token,
            configured_port: config.port,
            db: Arc::clone(&db),
        };
        let status = runtime_status(&runtime, true);
        *self.runtime.lock().unwrap() = Some(runtime);
        Ok(status)
    }

    pub fn stop(&self) {
        let _lifecycle = self.lifecycle.lock().unwrap();
        self.stop_runtime();
    }

    fn stop_runtime(&self) {
        self.apk.clear();
        self.phone.reset();
        if let Some(runtime) = self.runtime.lock().unwrap().take() {
            drop(runtime._server);
            let _ = runtime.db.remove_mobile_host_instance(&self.instance_id);
        }
    }

    pub fn synchronize_enabled(
        &self,
        db: Arc<AppDb>,
        app: tauri::AppHandle,
        terminal: SharedTerminalManager,
        _config: MobileHostConfig,
    ) -> anyhow::Result<()> {
        let _lifecycle = self.lifecycle.lock().unwrap();
        if self.monitor_stop.load(Ordering::Relaxed) || !db.mobile_host_enabled()? {
            self.stop_runtime();
            return Ok(());
        }
        // A monitor may have read the old token before an explicit update.
        let config = normalized_config(db.load_settings()?.mobile_host);
        if !self.matches_config(&config) {
            self.start_runtime(db, app, terminal, config)?;
        }
        Ok(())
    }

    pub fn matches_config(&self, config: &MobileHostConfig) -> bool {
        let config = normalized_config(config.clone());
        self.runtime.lock().unwrap().as_ref().is_some_and(|runtime| {
            runtime.configured_port == config.port && runtime.token == config.token
        })
    }

    pub fn request_shutdown(&self) {
        self.monitor_stop.store(true, Ordering::Relaxed);
        self.stop();
    }

    pub fn monitoring_stopped(&self) -> bool {
        self.monitor_stop.load(Ordering::Relaxed)
    }

    pub fn status(&self, config: &MobileHostConfig) -> MobileHostStatus {
        if let Some(runtime) = self.runtime.lock().unwrap().as_ref() {
            return runtime_status(runtime, true);
        }
        let config = normalized_config(config.clone());
        MobileHostStatus {
            running: false,
            bind: BIND_ADDRESS.to_string(),
            port: config.port,
            token: config.token,
            urls: urls_for_port(config.port),
        }
    }

    pub(crate) fn pairing_offer(&self, address: Option<&str>) -> anyhow::Result<PairingOffer> {
        let runtime = self.runtime.lock().unwrap();
        let runtime = runtime.as_ref().context("请先启动手机连接服务")?;
        let address = urls_for_port(runtime.port)
            .into_iter()
            .find(|url| !url.starts_with("http://127.0.0.1:") && address.is_none_or(|selected| selected == url))
            .context("电脑当前没有可供手机扫码的局域网地址")?;
        runtime.pairing.offer(&address)
    }

    pub(crate) fn phone_request(&self, device: Option<&str>, command: serde_json::Value) -> anyhow::Result<serde_json::Value> {
        self.phone.request(device, command)
    }
}

fn runtime_status(runtime: &MobileHostRuntime, running: bool) -> MobileHostStatus {
    MobileHostStatus {
        running,
        bind: runtime.bind.clone(),
        port: runtime.port,
        token: runtime.token.clone(),
        urls: urls_for_port(runtime.port),
    }
}

fn normalized_config(mut config: MobileHostConfig) -> MobileHostConfig {
    if config.port == 0 {
        config.port = 10320;
    }
    config
}

struct MobileHostContext {
    apk: Arc<crate::mobile_apk::MobileApk>,
    db: Arc<AppDb>,
    app: tauri::AppHandle,
    terminal: SharedTerminalManager,
    active_project: Arc<Mutex<Option<String>>>,
    view_state: Arc<Mutex<MobileViewState>>,
    pending_ui: Arc<Mutex<HashMap<String, mpsc::Sender<Result<serde_json::Value, String>>>>>,
    phone: Arc<crate::mobile_phone::PhoneControl>,
}

fn route_request(stream: &mut TcpStream, context: &MobileHostContext, request: HttpRequest) {
    let path = decoded_path(&request.raw_path);
    let params = query_params(&request.raw_path);
    if superhigh_mobile_host::workspace_route(&request.method, &path) {
        superhigh_mobile_host::route_workspace(stream, &project_roots(&context.db), &request, &path, &params);
        return;
    }
    match (request.method.as_str(), path.as_str()) {
        ("POST", "/api/mobile/phone/poll") => {
            let Some(body) = parse_body::<serde_json::Value>(stream, &request.body) else { return; };
            match context.phone.poll(&body, request.bearer_token()) {
                Ok(mut value) => {
                    if let Some(hash) = body["installedApkSha256"].as_str() {
                        context.apk.confirm(hash);
                    } else {
                        context.apk.notify_legacy(crate::cli_completion::mobile_feed());
                    }
                    value["apkUpdate"] = serde_json::json!(context.apk.pending());
                    write_json(stream, 200, &value)
                }
                Err(error) => write_json_error(stream, 400, &error.to_string()),
            }
        }
        ("GET", "/api/mobile/apk") => {
            send_apk(stream, params.get("sha256").and_then(|hash| context.apk.download(hash)));
        }
        ("POST", "/api/mobile/apk/link") => {
            match params.get("sha256").and_then(|hash| context.apk.browser_link(hash)) {
                Some(path) => write_json(stream, 200, &serde_json::json!({ "path": path })),
                None => write_json_error(stream, 404, "电脑上的安装包已变更或撤回"),
            }
        }
        ("GET", "/api/mobile/update")
        | ("POST", "/api/mobile/update/check")
        | ("POST", "/api/mobile/update/download")
        | ("POST", "/api/mobile/update/install") => handle_update(stream, context, &path),
        ("GET", "/api/mobile/providers") => write_json(stream, 200, &detect_cli_environments()),
        ("GET", "/api/mobile/completions") | ("GET", "/api/mobile/prompt-history") => {
            handle_completions(stream, context, &params, path.ends_with("/prompt-history"))
        }
        ("GET", "/api/mobile/terminals") => handle_terminals(stream, context),
        ("GET", "/api/mobile/terminals/buffer") => handle_terminal_buffer(stream, context, &params),
        ("GET", "/api/mobile/terminals/chat") => handle_terminal_chat(stream, context, &params),
        ("GET", "/api/mobile/terminals/controls") => handle_terminal_controls(stream, context, &params),
        ("POST", "/api/mobile/chat/content") => handle_chat_content(stream, context, &request.body),
        ("POST", "/api/mobile/terminals") | ("POST", "/api/mobile/terminals/resume") => {
            handle_terminal_create(stream, context, &request.body, path.ends_with("/resume"))
        }
        ("POST", "/api/mobile/terminals/input")
        | ("POST", "/api/mobile/terminals/resize")
        | ("POST", "/api/mobile/terminals/close") => {
            handle_terminal_action(stream, context, &request.body, &path)
        }
        ("POST", "/api/mobile/terminals/send") | ("POST", "/api/mobile/terminals/model-menu") => {
            handle_chat_action(stream, context, &request.body, path.ends_with("/model-menu"))
        }
        ("POST", "/api/mobile/terminals/codex-action") => handle_codex_action(stream, context, &request.body),
        ("GET", "/api/mobile/conversations") | ("GET", "/api/mobile/conversation") => {
            handle_conversations(stream, context, &params, path.ends_with("/conversation"))
        }
        ("GET", "/api/mobile/status") => handle_status(stream, context),
        ("GET", "/api/mobile/notices") => handle_notices(stream, context, &params),
        ("GET", "/api/mobile/notices/detail") => handle_notice_detail(stream, context, &params),
        ("POST", "/api/mobile/notices/reply") => handle_notice_reply(stream, context, &request.body),
        ("POST", "/api/mobile/view") => handle_view(stream, context, &request.body),
        ("GET", "/api/mobile/font-style") => handle_font_style(stream, context),
        ("POST", "/api/mobile/preferences") => handle_preferences(stream, context, &request.body),
        ("GET", "/api/mobile/recent-projects") => handle_recent_projects(stream, context),
        _ => write_json_error(stream, 404, "手机端接口不存在"),
    }
}

// Return only after the main window has applied the operation.
fn request_desktop_ui(context: &MobileHostContext, request: serde_json::Value) -> anyhow::Result<serde_json::Value> {
    let id = uuid::Uuid::new_v4().to_string();
    let (sender, receiver) = mpsc::channel();
    context.pending_ui.lock().unwrap().insert(id.clone(), sender);
    let result = (|| {
        context.app.emit_to("main", "mobile-view-request", serde_json::json!({ "id": id, "request": request, "expiresAt": now_seconds() + 30 }))?;
        receiver.recv_timeout(Duration::from_secs(30))
            .context("电脑界面同步超时，请确认电脑当前显示后重试")?
            .map_err(anyhow::Error::msg)
    })();
    context.pending_ui.lock().unwrap().remove(&id);
    result
}

fn send_apk(stream: &mut TcpStream, bytes: Option<Arc<Vec<u8>>>) {
    match bytes {
        Some(bytes) => superhigh_mobile_host::write_response(stream, 200, "application/vnd.android.package-archive", &bytes),
        None => write_json_error(stream, 404, "安装包已变更或链接过期，请重新获取"),
    }
}

fn known_workspace(db: &AppDb, root: &Path) -> bool {
    root.is_dir() && db.list_recent_projects().is_ok_and(|projects| {
        projects.iter().any(|project| paths_equal(&project.path, &normalize_path(root)))
    })
}

fn handle_completions(stream: &mut TcpStream, context: &MobileHostContext, params: &HashMap<String, String>, history: bool) {
    let Some(root) = required_path_param(stream, params, "root") else { return };
    if !known_workspace(&context.db, &root) {
        write_json_error(stream, 403, "该目录不在历史工作区中");
        return;
    }
    if history {
        match crate::cli_history::list_workspace_prompt_history(&context.db, &root) {
            Ok(entries) => write_json(stream, 200, &entries),
            Err(error) => write_json_error(stream, 400, &error.to_string()),
        }
        return;
    }
    let path = Some(normalize_path(&root));
    let (skills, commands) = tauri::async_runtime::block_on(async {
        tokio::join!(
            crate::list_skills_command(context.app.clone(), path.clone()),
            crate::list_registered_commands_command(path)
        )
    });
    let errors = [skills.as_ref().err(), commands.as_ref().err()].into_iter().flatten().cloned().collect::<Vec<_>>();
    write_json(stream, 200, &serde_json::json!({
        "skills": skills.unwrap_or_default(), "commands": commands.unwrap_or_default(),
        "order": context.db.load_settings().unwrap_or_default().skill_scope_order,
        "status": errors.join("；")
    }));
}

fn handle_view(stream: &mut TcpStream, context: &MobileHostContext, body: &[u8]) {
    let Some(request) = parse_body::<serde_json::Value>(stream, body) else { return; };
    let operation = request["operation"].as_str().unwrap_or("");
    if !["workspace", "file", "html-preview", "html-document", "html-message", "iui-state", "iui-submit"].contains(&operation) {
        write_json_error(stream, 400, "不支持的界面同步操作");
        return;
    }
    let root = Path::new(request["root"].as_str().unwrap_or(""));
    // Selection is limited to a recorded root, not an arbitrary child directory.
    if !known_workspace(&context.db, root) {
        write_json_error(stream, 403, "该目录不在历史工作区中");
        return;
    }
    if operation != "workspace" {
        let path = Path::new(request["path"].as_str().unwrap_or(""));
        let contained = path.canonicalize().ok().zip(root.canonicalize().ok()).is_some_and(|(path, root)| path.starts_with(root));
        if !path.is_file() || !contained {
            write_json_error(stream, 403, "文件不在指定工作区中");
            return;
        }
    }
    if matches!(operation, "iui-state" | "iui-submit") && !request["path"].as_str().unwrap_or("").to_ascii_lowercase().ends_with(".shui") {
        write_json_error(stream, 400, "仅支持 IUI 文件");
        return;
    }
    match request_desktop_ui(context, request) {
        Ok(result) => write_json(stream, 200, &result),
        Err(error) => write_json_error(stream, 409, &error.to_string()),
    }
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct TerminalCreateRequest {
    cwd: String,
    provider_kind: String,
    initial_prompt: Option<String>,
    native_session_id: Option<String>,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct TerminalActionRequest {
    session_id: String,
    input: Option<String>,
    cols: Option<u16>,
    rows: Option<u16>,
}

fn handle_terminals(stream: &mut TcpStream, context: &MobileHostContext) {
    match context.terminal.inspect_sessions(None) {
        Ok(sessions) => {
            let sessions: Vec<_> = sessions
                .into_iter()
                .filter(|s| path_allowed(context, Path::new(&s.cwd)))
                .collect();
            write_json(stream, 200, &sessions);
        }
        Err(error) => write_json_error(stream, 500, &error.to_string()),
    }
}

fn terminal_allowed(context: &MobileHostContext, id: &str) -> bool {
    context
        .terminal
        .session_chat_context(id)
        .is_some_and(|(cwd, _, _)| path_allowed(context, &cwd))
}

fn handle_terminal_chat(stream: &mut TcpStream, context: &MobileHostContext, params: &HashMap<String, String>) {
    let id = params.get("sessionId").map(String::as_str).unwrap_or("");
    if !terminal_allowed(context, id) {
        write_json_error(stream, 404, "会话不存在或不可访问");
        return;
    }
    match crate::read_terminal_chat_window_sync(&context.terminal, id, 40, false) {
        Ok(value) => write_json(stream, 200, &value),
        Err(error) => write_json_error(stream, 500, &error.to_string()),
    }
}

fn handle_terminal_controls(stream: &mut TcpStream, context: &MobileHostContext, params: &HashMap<String, String>) {
    let id = params.get("sessionId").map(String::as_str).unwrap_or("");
    if !terminal_allowed(context, id) {
        write_json_error(stream, 404, "会话不存在或不可访问");
        return;
    }
    match context.terminal.chat_controls(id) {
        Ok(value) => write_json(stream, 200, &value),
        Err(error) => write_json_error(stream, 500, &error.to_string()),
    }
}

fn handle_chat_action(stream: &mut TcpStream, context: &MobileHostContext, body: &[u8], model_menu: bool) {
    #[derive(serde::Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Request {
        session_id: String,
        text: Option<String>,
        client_id: Option<String>,
        #[serde(default)]
        wait_for_prompt: bool,
    }
    let Some(request) = parse_body::<Request>(stream, body) else { return };
    if !terminal_allowed(context, &request.session_id) {
        write_json_error(stream, 404, "会话不存在或不可访问");
        return;
    }
    if !model_menu && context.terminal.session_provider(&request.session_id).as_deref() == Some("codex") {
        if let Some(text) = request.text.as_deref().map(str::trim).filter(|text| !text.starts_with('/')) {
            let client_id = request.client_id.unwrap_or_else(|| uuid::Uuid::new_v4().to_string());
            let action = serde_json::json!({"kind":"send","clientId":client_id,"text":text});
            match context.terminal.codex_chat_action(&request.session_id, action) {
                Ok(result) if result.is_null() => {}
                Ok(result) => {
                    write_json(stream, 200, &serde_json::json!({"ok":result["state"] == "accepted","delivery":result}));
                    return;
                }
                Err(error) => {
                    write_json(stream, 200, &serde_json::json!({"ok":false,"delivery":{"state":"unconfirmed","error":error.to_string()}}));
                    return;
                }
            }
        }
    }
    let operation = if model_menu { "terminal-model-menu" } else { "terminal-send" };
    let action = serde_json::json!({
        "operation": operation,
        "data": { "sessionId": request.session_id, "text": request.text, "waitForPrompt": request.wait_for_prompt }
    });
    match request_desktop_ui(context, action) {
        Ok(result) => write_json(stream, 200, &result),
        Err(error) => write_json_error(stream, 409, &error.to_string()),
    }
}

fn handle_codex_action(stream: &mut TcpStream, context: &MobileHostContext, body: &[u8]) {
    #[derive(serde::Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Request { session_id: String, action: serde_json::Value }
    let Some(request) = parse_body::<Request>(stream, body) else { return };
    if !terminal_allowed(context, &request.session_id) {
        write_json_error(stream, 404, "会话不存在或不可访问");
        return;
    }
    if !matches!(request.action["kind"].as_str(), Some("settings" | "interrupt")) {
        write_json_error(stream, 400, "不支持的 Codex 操作");
        return;
    }
    match context.terminal.codex_chat_action(&request.session_id, request.action) {
        Ok(value) => write_json(stream, 200, &value),
        Err(error) => write_json_error(stream, 409, &error.to_string()),
    }
}

fn handle_chat_content(stream: &mut TcpStream, context: &MobileHostContext, body: &[u8]) {
    #[derive(serde::Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Request { root: String, source_path: String, reference: crate::cli_chat_content::ContentRef, offset: usize }
    let Some(request) = parse_body::<Request>(stream, body) else { return };
    if !path_allowed(context, Path::new(&request.root)) {
        write_json_error(stream, 403, "工作区不可访问");
        return;
    }
    match cli_conversations::read_chat_content(Path::new(&request.root), &request.source_path, request.reference, request.offset) {
        Ok(value) => write_json(stream, 200, &value),
        Err(error) => write_json_error(stream, 400, &error.to_string()),
    }
}

fn handle_terminal_create(
    stream: &mut TcpStream,
    context: &MobileHostContext,
    body: &[u8],
    resume: bool,
) {
    let Some(request) = parse_body::<TerminalCreateRequest>(stream, body) else {
        return;
    };
    let cwd = Path::new(&request.cwd);
    if !cwd.is_dir() || !path_allowed(context, cwd) {
        write_json_error(stream, 403, "该目录不在历史工作区中");
        return;
    }
    let result = if resume {
        let Some(id) = request.native_session_id.as_deref() else {
            write_json_error(stream, 400, "缺少 nativeSessionId");
            return;
        };
        let allowed = cli_conversations::list_workspace_conversations(cwd)
            .map(|items| {
                items.iter().any(|item| {
                    item.provider_kind == request.provider_kind
                        && item.native_session_id.as_deref() == Some(id)
                        && item.resume_supported
                })
            })
            .unwrap_or(false);
        if !allowed {
            write_json_error(stream, 403, "该对话不属于指定工作区或不能恢复");
            return;
        }
        context.terminal.resume_session_for_workspace(
            &context.app,
            None,
            &request.provider_kind,
            cwd,
            id,
        )
    } else {
        context.terminal.create_session_for_workspace(
            &context.app,
            None,
            &request.provider_kind,
            cwd,
            HashMap::new(),
            request.initial_prompt,
        )
    };
    match result {
        Ok(session) => {
            let _ = context.app.emit("mobile-session-created", &session);
            write_json(stream, 200, &session)
        }
        Err(error) => write_json_error(stream, 400, &error.to_string()),
    }
}

fn handle_terminal_action(
    stream: &mut TcpStream,
    context: &MobileHostContext,
    body: &[u8],
    path: &str,
) {
    let Some(request) = parse_body::<TerminalActionRequest>(stream, body) else {
        return;
    };
    if !terminal_allowed(context, &request.session_id) {
        write_json_error(stream, 404, "会话不存在或不在授权工作区中");
        return;
    }
    let result = if path.ends_with("/input") {
        match request.input {
            Some(input) => context.terminal.write_input(&request.session_id, &input),
            None => Err(anyhow::anyhow!("缺少 input")),
        }
    } else if path.ends_with("/resize") {
        match (request.cols, request.rows) {
            (Some(cols @ 2..=500), Some(rows @ 2..=300)) => {
                context
                    .terminal
                    .resize_session(&request.session_id, cols, rows)
            }
            _ => Err(anyhow::anyhow!("终端尺寸无效")),
        }
    } else {
        context.terminal.close_session(&request.session_id).map(|()| {
            let _ = context.app.emit("terminal-exit", TerminalExitEvent {
                session_id: request.session_id,
                exit_code: None,
            });
        })
    };
    match result {
        Ok(()) => write_json(stream, 200, &serde_json::json!({"ok": true})),
        Err(error) => write_json_error(stream, 400, &error.to_string()),
    }
}

fn handle_terminal_buffer(
    stream: &mut TcpStream,
    context: &MobileHostContext,
    params: &HashMap<String, String>,
) {
    let id = params.get("sessionId").map(String::as_str).unwrap_or("");
    if !terminal_allowed(context, id) {
        write_json_error(stream, 404, "会话不存在或不在授权工作区中");
        return;
    }
    let after = params.get("after").and_then(|v| v.parse().ok());
    let wait_ms = params
        .get("waitMs")
        .and_then(|v| v.parse::<u64>().ok())
        .unwrap_or(0)
        .min(1500);
    let known_size = params
        .get("cols")
        .and_then(|v| v.parse().ok())
        .zip(params.get("rows").and_then(|v| v.parse().ok()));
    let result = context.terminal.terminal_buffer_reader(id, after).and_then(|mut read| {
        wait_for_terminal_buffer(after, known_size, Duration::from_millis(wait_ms), || {
            let snapshot = read()?;
            let running = context.terminal.live_session_ids().iter().any(|live| live == id);
            Ok((snapshot, running))
        })
    });
    match result {
        Ok((snapshot, running)) => {
            write_json(
                stream,
                200,
                &buffer_since(snapshot, after, running),
            );
        }
        Err(error) => {
            let status = if context.terminal.session_chat_context(id).is_some() { 503 } else { 404 };
            write_json_error(stream, status, &error.to_string());
        }
    }
}

fn handle_conversations(
    stream: &mut TcpStream,
    context: &MobileHostContext,
    params: &HashMap<String, String>,
    detail: bool,
) {
    let Some(root) = required_path_param(stream, params, "root") else {
        return;
    };
    if !path_allowed(context, &root) {
        write_json_error(stream, 403, "该工作区不在历史记录中");
        return;
    }
    if detail {
        let source = params.get("sourcePath").map(String::as_str).unwrap_or("");
        let listed = cli_conversations::list_workspace_conversations(&root)
            .map(|items| items.iter().any(|item| item.source_path == source))
            .unwrap_or(false);
        if !listed {
            write_json_error(stream, 403, "该对话不属于指定工作区");
            return;
        }
        match cli_conversations::read_workspace_conversation(&root, source) {
            Ok(value) => write_json(stream, 200, &value),
            Err(error) => write_json_error(stream, 400, &error.to_string()),
        }
    } else {
        match cli_conversations::list_workspace_conversations(&root) {
            Ok(value) => write_json(stream, 200, &value),
            Err(error) => write_json_error(stream, 400, &error.to_string()),
        }
    }
}

fn handle_update(stream: &mut TcpStream, context: &MobileHostContext, path: &str) {
    let app = &context.app;
    let result = tauri::async_runtime::block_on(async {
        match path {
            "/api/mobile/update/check" => crate::app_updater::check_app_update_command(app.clone(), app.state()).await,
            "/api/mobile/update/download" => crate::app_updater::download_app_update_command(app.state()).await,
            "/api/mobile/update/install" => crate::app_updater::install_app_update_command(app.state(), app.state()).await,
            _ => crate::app_updater::get_app_update_status_command(app.state(), app.state()),
        }
    });
    match result {
        Ok(status) => write_json(stream, 200, &status),
        Err(error) => write_json_error(stream, 500, &error),
    }
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct PreferencesRequest {
    theme_id: Option<String>,
    hidden_cli_provider_ids: Option<Vec<String>>,
}

fn handle_preferences(stream: &mut TcpStream, context: &MobileHostContext, body: &[u8]) {
    let Some(request) = parse_body::<PreferencesRequest>(stream, body) else { return; };
    match context.db.patch_mobile_preferences(request.theme_id, request.hidden_cli_provider_ids) {
        Ok(settings) => {
            let _ = context.app.emit("mobile-preferences-updated", ());
            write_json(stream, 200, &serde_json::json!({"themeId": settings.theme_id, "fontStyleId": settings.font_style_id, "hiddenCliProviderIds": settings.hidden_cli_provider_ids, "markdownHeadingColors": settings.markdown_heading_colors, "markdownHeadingColorsEnabled": settings.markdown_heading_colors_enabled}));
        }
        Err(error) => write_json_error(stream, 500, &format!("保存偏好失败：{error}")),
    }
}

fn handle_notices(stream: &mut TcpStream, context: &MobileHostContext, params: &HashMap<String, String>) {
    let (latest, notices) = crate::cli_completion::mobile_notices(params.get("after").and_then(|v| v.parse().ok()));
    let notices: Vec<_> = notices.into_iter().filter(|n| {
        if n.notice_id.is_empty() { context.apk.active_notice(n.seq) }
        else { path_allowed(context, Path::new(&n.workspace)) }
    }).collect();
    write_json(stream, 200, &serde_json::json!({"latest": latest, "notices": notices}));
}

fn allowed_notice(context: &MobileHostContext, id: &str) -> Option<crate::cli_completion::MobileNotice> {
    crate::cli_completion::mobile_notice(id).filter(|notice| path_allowed(context, Path::new(&notice.workspace)))
}

fn handle_notice_detail(stream: &mut TcpStream, context: &MobileHostContext, params: &HashMap<String, String>) {
    let Some(notice) = allowed_notice(context, params.get("id").map(String::as_str).unwrap_or("")) else {
        write_json_error(stream, 404, "通知不存在或已过期"); return;
    };
    let pending = notice.plan_request.as_ref().map(|plan| {
        if terminal_allowed(context, &notice.session_id) {
            context.terminal.pending_plan(&notice.session_id, plan.connection, &plan.request_id)
        } else { Ok(None) }
    }).transpose();
    let pending = match pending {
        Ok(pending) => pending.flatten(),
        Err(error) => { write_json_error(stream, 503, &format!("查询问题状态失败：{error}")); return; }
    };
    let settings = context.db.load_settings().ok();
    write_json(stream, 200, &serde_json::json!({
        "noticeId":notice.notice_id, "title":notice.title, "provider":notice.provider,
        "workspace":notice.workspace, "sessionId":notice.session_id,
        "body":notice.full_body, "plan":notice.plan, "planRequest":pending,
        "themeId":settings.as_ref().map(|value| &value.theme_id),
        "fontStyleId":settings.as_ref().map(|value| &value.font_style_id)
    }));
}

fn handle_notice_reply(stream: &mut TcpStream, context: &MobileHostContext, body: &[u8]) {
    let Some(reply) = parse_body::<MobileNoticeReply>(stream, body) else { return; };
    let Some(notice) = allowed_notice(context, &reply.notice_id) else {
        write_json_error(stream, 404, "通知不存在或已过期"); return;
    };
    if !terminal_allowed(context, &notice.session_id) { write_json_error(stream, 404, "会话不存在或不可访问"); return; }
    let pending = notice.plan_request.as_ref().map(|plan| context.terminal.pending_plan(&notice.session_id, plan.connection, &plan.request_id)).transpose();
    let pending = match pending {
        Ok(pending) => pending.flatten(),
        Err(error) => { write_json_error(stream, 503, &format!("查询问题状态失败：{error}")); return; }
    };
    let Some(plan) = pending else {
        write_json_error(stream, 409, "该问题已回答或已结束"); return;
    };
    if !valid_notice_answers(&plan, &reply.answers) {
        write_json_error(stream, 400, "请回答所有问题"); return;
    }
    match context.terminal.reply_plan(&notice.session_id, plan.connection, plan.request_id, reply.answers) {
        Ok(()) => write_json(stream, 200, &serde_json::json!({"ok":true})),
        Err(error) => write_json_error(stream, 409, &error.to_string()),
    }
}

fn handle_status(stream: &mut TcpStream, context: &MobileHostContext) {
    let settings = match context.db.load_settings() {
        Ok(settings) => settings,
        Err(error) => { write_json_error(stream, 500, &format!("读取偏好失败：{error}")); return; }
    };
    let recent_project_count = context
        .db
        .list_recent_projects()
        .map(|items| items.len())
        .unwrap_or_default();
    let status = MobileHostApiStatus {
        apk_update: context.apk.pending(),
        status: "ok".to_string(),
        app_name: "Super High".to_string(),
        server_time: now_seconds(),
        recent_project_count,
        active_project_path: context.active_project.lock().ok().and_then(|path| path.clone()),
        view_state: context.view_state.lock().unwrap().clone(),
        workspace_hosts: workspace_hosts(&context.db),
        version: env!("CARGO_PKG_VERSION").to_string(),
        theme_id: settings.theme_id,
        font_style_id: settings.font_style_id,
        hidden_cli_provider_ids: settings.hidden_cli_provider_ids,
        markdown_heading_colors: settings.markdown_heading_colors,
        markdown_heading_colors_enabled: settings.markdown_heading_colors_enabled,
    };
    write_json(stream, 200, &status);
}

fn handle_font_style(stream: &mut TcpStream, context: &MobileHostContext) {
    let settings = match context.db.load_settings() {
        Ok(settings) => settings,
        Err(error) => { write_json_error(stream, 500, &format!("读取字体设置失败：{error}")); return; }
    };
    write_json(stream, 200, &serde_json::json!({
        "fontStyleId": settings.font_style_id,
        "customFonts": settings.custom_fonts,
        "customFontStyles": settings.custom_font_styles,
    }));
}

fn workspace_hosts(db: &AppDb) -> Vec<MobileWorkspaceHost> {
    let Ok(instances) = db.list_mobile_host_instances() else {
        return Vec::new();
    };
    let mut hosts = Vec::new();
    for instance in instances {
        if !process_is_running(instance.process_id) {
            let _ = db.remove_mobile_host_instance(&instance.instance_id);
            continue;
        }
        let Some(path) = instance.active_project_path else { continue; };
        if hosts.iter().any(|host: &MobileWorkspaceHost| paths_equal(&host.path, &path)) {
            continue;
        }
        hosts.push(MobileWorkspaceHost { path, port: instance.port });
    }
    hosts
}

fn paths_equal(left: &str, right: &str) -> bool {
    left.trim_end_matches(['/', '\\']).replace('\\', "/").eq_ignore_ascii_case(
        &right.trim_end_matches(['/', '\\']).replace('\\', "/"),
    )
}

#[cfg(windows)]
fn process_is_running(process_id: u32) -> bool {
    use windows_sys::Win32::{
        Foundation::{CloseHandle, STILL_ACTIVE},
        System::Threading::{GetExitCodeProcess, OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION},
    };
    let process = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, process_id) };
    if process.is_null() {
        return false;
    }
    let mut exit_code = 0;
    let running = unsafe { GetExitCodeProcess(process, &mut exit_code) } != 0
        && exit_code == STILL_ACTIVE as u32;
    unsafe { CloseHandle(process) };
    running
}

#[cfg(not(windows))]
fn process_is_running(_process_id: u32) -> bool {
    true
}

fn handle_recent_projects(stream: &mut TcpStream, context: &MobileHostContext) {
    match context.db.list_recent_projects() {
        Ok(projects) => write_json(stream, 200, &projects),
        Err(error) => write_json_error(stream, 500, &format!("读取历史工作区失败：{error}")),
    }
}

fn path_allowed(context: &MobileHostContext, path: &Path) -> bool {
    path_allowed_by_db(&context.db, path)
}

fn project_roots(db: &AppDb) -> Vec<PathBuf> {
    db.list_recent_projects().unwrap_or_default().into_iter().map(|p| PathBuf::from(p.path)).collect()
}

fn path_allowed_by_db(db: &AppDb, path: &Path) -> bool {
    superhigh_mobile_host::path_allowed(&project_roots(db), path)
}

#[cfg(test)]
mod tests {
    #[test]
    fn notification_answers_require_each_current_question() {
        let plan: crate::codex_plan::PlanRequest = serde_json::from_value(serde_json::json!({
            "connection": 1, "requestId": "request", "threadId": "thread",
            "questions": [{"id":"a", "question":"first"}, {"id":"b", "question":"second"}]
        })).unwrap();
        let mut answers = std::collections::HashMap::from([("a".into(), vec!["yes".into()])]);
        assert!(!super::valid_notice_answers(&plan, &answers));
        answers.insert("b".into(), vec![" ".into()]);
        assert!(!super::valid_notice_answers(&plan, &answers));
        answers.insert("b".into(), vec!["no".into()]);
        assert!(super::valid_notice_answers(&plan, &answers));
        answers.insert("old".into(), vec!["stale".into()]);
        assert!(!super::valid_notice_answers(&plan, &answers));
    }
    #[cfg(windows)]
    #[test]
    fn workspace_hosts_keep_live_instances_and_prune_dead_ones() {
        let directory = tempfile::tempdir().unwrap();
        let db = crate::db::AppDb::new(directory.path()).unwrap();
        db.upsert_mobile_host_instance(
            "live",
            std::process::id(),
            43125,
            Some(r"D:\工作区甲\"),
        ).unwrap();
        db.upsert_mobile_host_instance("dead", u32::MAX, 44000, Some("E:/stale")).unwrap();
        let hosts = super::workspace_hosts(&db);
        assert_eq!(hosts.len(), 1);
        assert_eq!(hosts[0].path, r"D:\工作区甲\");
        assert_eq!(hosts[0].port, 43125);
        assert!(db.list_mobile_host_instances().unwrap().iter().all(|instance| instance.instance_id != "dead"));
        assert!(super::paths_equal(r"D:\工作区甲\", "d:/工作区甲"));
    }

    #[test]
    fn attachment_paths_require_known_workspace_and_reject_traversal() {
        let directory = tempfile::tempdir().unwrap();
        let root = directory.path().join("known");
        let outside = directory.path().join("known-other");
        std::fs::create_dir_all(root.join("child")).unwrap();
        std::fs::create_dir(&outside).unwrap();
        let db = crate::db::AppDb::new(directory.path()).unwrap();
        assert!(!super::path_allowed_by_db(&db, &root));
        db.upsert_recent_project(&crate::models::RecentProject { path: root.to_string_lossy().into_owned(), name: "known".into(), last_opened_at: "now".into() }).unwrap();
        assert!(super::path_allowed_by_db(&db, &root));
        assert!(super::path_allowed_by_db(&db, &root.join("child")));
        assert!(super::known_workspace(&db, &root));
        assert!(!super::known_workspace(&db, &root.join("child")));
        assert!(!super::path_allowed_by_db(&db, &outside));
        assert!(!super::path_allowed_by_db(&db, &root.join("..").join("known-other")));
        assert!(!super::path_allowed_by_db(&db, &root.join("missing")));
    }

    #[test]
    fn polling_preserves_utf8_and_resets_evicted_or_invalid_cursors() {
        let snapshot = crate::models::TerminalBufferSnapshot {
            buffer: "你好!".into(),
            start_byte: 10,
            end_byte: 17,
            cols: 120,
            rows: 32,
            modes: String::new(),
            sizes: Vec::new(),
        };
        let tail = super::buffer_since(snapshot.clone(), Some(13), true);
        assert_eq!(tail["buffer"], "好!");
        assert_eq!(tail["startByte"], 13);
        assert_eq!(tail["reset"], false);
        assert_eq!(tail["cols"], 120);
        assert_eq!(tail["rows"], 32);
        for cursor in [9, 11, 18] {
            let reset = super::buffer_since(snapshot.clone(), Some(cursor), true);
            assert_eq!(reset["buffer"], "你好!");
            assert_eq!(reset["reset"], true);
        }
        assert_eq!(super::buffer_since(snapshot, Some(17), false)["buffer"], "");
    }

    #[test]
    fn mobile_terminal_wait_returns_on_output_resize_exit_and_timeout() {
        use crate::models::TerminalBufferSnapshot;
        use std::time::{Duration, Instant};
        for reason in ["output", "resize", "exit", "timeout"] {
            let mut reads = 0;
            let started = Instant::now();
            let (snapshot, running) = super::wait_for_terminal_buffer(
                Some(5), Some((120, 32)), Duration::from_millis(45), || {
                    reads += 1;
                    let changed = reads >= 2;
                    Ok((TerminalBufferSnapshot {
                        buffer: if changed && reason == "output" { "!".into() } else { String::new() },
                        start_byte: 5,
                        end_byte: if changed && reason == "output" { 6 } else { 5 },
                        cols: if changed && reason == "resize" { 173 } else { 120 },
                        rows: 32,
                        modes: String::new(),
                        sizes: Vec::new(),
                    }, !(changed && reason == "exit")))
                },
            ).unwrap();
            assert!(reads >= 2);
            match reason {
                "output" => assert_eq!(snapshot.buffer, "!"),
                "resize" => assert_eq!(snapshot.cols, 173),
                "exit" => assert!(!running),
                _ => assert!(started.elapsed() >= Duration::from_millis(45)),
            }
        }
    }


}

pub(crate) fn mobile_page_directory() -> Option<PathBuf> {
    superhigh_mobile_host::mobile_page_directory(Path::new(env!("CARGO_MANIFEST_DIR")))
}
