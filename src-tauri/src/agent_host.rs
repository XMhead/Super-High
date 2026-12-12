//! A session host owns the PTY and provider connections independently of the desktop.
use std::{
    collections::VecDeque, fs,
    io::{BufRead, BufReader, Read, Write}, net::{TcpListener, TcpStream},
    path::{Path, PathBuf},
    sync::{atomic::{AtomicBool, Ordering}, Arc, Mutex}, thread, time::{Duration, Instant},
};
use anyhow::{Context, Result};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use crate::{cli_completion::CompletionNotice, models::TerminalBufferSnapshot,
    service_console::current_identity,
    terminal::{TerminalEvents, TerminalInspection, TerminalManager}};

pub(crate) use superhigh_agent_host_client::{existing, Client, Launch};
use superhigh_agent_host_client::{AgentStartRequest, ChatHistoryRequest, ChatPageRequest, NoticeBatch, Record, MAX_MESSAGE_BYTES};

#[derive(Default)]
pub(crate) struct Notices { sequence: u64, acknowledged: u64, pub chat_revision: u64, entries: VecDeque<(u64, CompletionNotice)> }
impl Notices {
    pub fn push(&mut self, notice: CompletionNotice) {
        self.sequence += 1;
        self.entries.push_back((self.sequence, notice));
        while self.entries.len() > 32 { self.entries.pop_front(); }
    }
}

fn poll_notices(
    notices: &Mutex<Notices>,
    cursor: Option<u64>,
    manager: &TerminalManager,
    session_id: &str,
) -> NoticeBatch {
    let mut queue = notices.lock().unwrap();
    if let Some(ack) = cursor {
        queue.acknowledged = queue.acknowledged.max(ack.min(queue.sequence));
    }
    let after = cursor.unwrap_or(queue.acknowledged);
    let notice_cursor = queue.sequence;
    let candidates: Vec<_> = queue.entries.iter().cloned().collect();
    drop(queue);
    let notices = candidates.into_iter().filter(|(seq, notice)| {
        *seq > after || (cursor.is_none() && notice.plan_request.as_ref().is_some_and(|plan|
            manager.pending_plan(session_id, plan.connection, &plan.request_id).ok().flatten().is_some()))
    }).collect();
    NoticeBatch { notices, notice_cursor }
}

#[derive(Serialize, Deserialize)]
pub(crate) struct Poll {
    #[serde(default)]
    pub chat_revision: u64,
    pub snapshot: TerminalBufferSnapshot,
    pub native_session_id: Option<String>,
    pub source: Option<String>,
    pub chat_source: Option<String>,
    pub inspection: TerminalInspection,
    pub notices: Vec<(u64, CompletionNotice)>,
    pub notice_cursor: u64,
}

#[derive(Default, Serialize, Deserialize)]
pub(crate) struct AgentView {
    pub model: String,
    pub agents: Vec<crate::codex_agents::ChatAgent>,
    pub error: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub live_turn: Option<crate::codex_agents::LiveChatTurn>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub recent_turns: Vec<crate::codex_agents::LiveChatTurn>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub codex_runtime: Option<crate::codex_agents::CodexRuntime>,
}

pub(crate) fn executable(data_dir: &Path) -> Result<PathBuf> {
    let helper = std::env::current_exe()?.with_file_name("superhigh-cli.exe");
    superhigh_agent_host_client::cache_helper(&helper, data_dir)
}

pub(crate) fn start(spec: Launch) -> Result<Client> {
    let helper = std::env::current_exe()?.with_file_name("superhigh-cli.exe");
    superhigh_agent_host_client::start(spec, &helper)
}

#[cfg(windows)]
fn prevent_desktop_pipe_inheritance() -> std::io::Result<()> {
    use windows_sys::Win32::{
        Foundation::{SetHandleInformation, HANDLE_FLAG_INHERIT, INVALID_HANDLE_VALUE},
        System::Console::{GetStdHandle, STD_ERROR_HANDLE, STD_INPUT_HANDLE, STD_OUTPUT_HANDLE},
    };
    // The launcher exits as soon as the independent Worker starts. Otherwise
    // inherited pipe handles keep the desktop's wait_with_output from getting EOF.
    for stream in [STD_INPUT_HANDLE, STD_OUTPUT_HANDLE, STD_ERROR_HANDLE] {
        let handle = unsafe { GetStdHandle(stream) };
        if !handle.is_null()
            && handle != INVALID_HANDLE_VALUE
            && unsafe { SetHandleInformation(handle, HANDLE_FLAG_INHERIT, 0) } == 0
        {
            return Err(std::io::Error::last_os_error());
        }
    }
    Ok(())
}

pub fn start_for_desktop_from_env() -> i32 {
    let result = (|| -> Result<()> {
        anyhow::ensure!(std::env::args_os().nth(2).is_none(), "Agent 启动只接受标准输入中的请求");
        const LIMIT: u64 = 64 * 1024;
        let mut bytes = Vec::new();
        std::io::stdin().lock().take(LIMIT + 1).read_to_end(&mut bytes)?;
        anyhow::ensure!(bytes.len() as u64 <= LIMIT, "Agent 启动请求过长");
        let request: AgentStartRequest = serde_json::from_slice(&bytes).context("Agent 启动请求无效")?;
        #[cfg(windows)]
        prevent_desktop_pipe_inheritance().context("无法隔离 Agent 启动辅助程序的管道句柄")?;
        let (client, started) = crate::terminal::start_for_desktop(request)?;
        let mut stdout = std::io::stdout().lock();
        let output = (|| -> Result<()> {
            serde_json::to_writer(&mut stdout, &client.record.session)?;
            stdout.write_all(b"\n")?;
            stdout.flush()?;
            Ok(())
        })();
        if output.is_err() && started { let _ = client.terminate(); }
        output
    })();
    match result {
        Ok(()) => 0,
        Err(error) => { eprintln!("{error:#}"); 1 }
    }
}

pub fn external_for_desktop_from_env() -> i32 {
    let result = (|| -> Result<()> {
        anyhow::ensure!(std::env::args_os().nth(2).is_none(), "外部启动只接受标准输入中的请求");
        const LIMIT: u64 = 64 * 1024;
        let mut bytes = Vec::new();
        std::io::stdin().lock().take(LIMIT + 1).read_to_end(&mut bytes)?;
        anyhow::ensure!(bytes.len() as u64 <= LIMIT, "外部启动请求过长");
        let request = serde_json::from_slice(&bytes).context("外部启动请求无效")?;
        #[cfg(windows)]
        prevent_desktop_pipe_inheritance().context("无法隔离外部启动辅助程序的管道句柄")?;
        let result = crate::terminal::open_external_for_desktop(request)?;
        let mut stdout = std::io::stdout().lock();
        serde_json::to_writer(&mut stdout, &result)?;
        stdout.write_all(b"\n")?;
        stdout.flush()?;
        Ok(())
    })();
    match result {
        Ok(()) => 0,
        Err(error) => { eprintln!("{error:#}"); 1 }
    }
}

pub fn worker_from_env() -> i32 {
    let directory = std::env::args_os().nth(2).map(PathBuf::from).unwrap_or_default();
    match run_worker(&directory) {
        Ok(()) => 0,
        Err(error) => { let _ = fs::write(directory.join("error.txt"), format!("{error:#}")); 1 }
    }
}

pub fn chat_history_from_env() -> i32 {
    let result = (|| -> Result<()> {
        anyhow::ensure!(std::env::args_os().nth(2).is_none(), "会话读取只接受标准输入中的请求");
        let mut bytes = Vec::new();
        let limit = 512 * 1024;
        std::io::stdin().lock().take(limit + 1).read_to_end(&mut bytes)?;
        anyhow::ensure!(bytes.len() as u64 <= limit, "会话读取请求过长");
        #[cfg(windows)]
        prevent_desktop_pipe_inheritance().context("无法隔离会话读取程序的管道句柄")?;
        let response = match serde_json::from_slice(&bytes)? {
            ChatHistoryRequest::List { refresh } =>
                serde_json::to_value(crate::cli_conversations::list_all_conversations(refresh)?)?,
            ChatHistoryRequest::Read { project, source, limit } =>
                serde_json::to_value(crate::cli_conversations::historical_chat(&project, &source, limit.clamp(1, 4000))?)?,
            ChatHistoryRequest::ReadOlderHost { record, page } =>
                serde_json::to_value(read_older_host_chat(&Client { record }, page)?)?,
            ChatHistoryRequest::WorkspacePrompts { project, data_dir, legacy_data_dir } =>
                serde_json::to_value(crate::cli_history::desktop_workspace_prompts(
                    &project, &data_dir, legacy_data_dir.as_deref(),
                )?)?,
            ChatHistoryRequest::MobileConversations { project, source } => {
                let conversations = crate::cli_conversations::list_workspace_conversations(&project)?;
                if let Some(source) = source {
                    anyhow::ensure!(conversations.iter().any(|item| item.source_path == source), "该对话不属于指定工作区");
                    serde_json::to_value(crate::cli_conversations::read_workspace_conversation(&project, &source)?)?
                } else {
                    serde_json::to_value(conversations)?
                }
            }
        };
        let mut stdout = std::io::stdout().lock();
        serde_json::to_writer(&mut stdout, &response)?;
        stdout.write_all(b"\n")?;
        Ok(())
    })();
    match result {
        Ok(()) => 0,
        Err(error) => { eprintln!("{error:#}"); 1 }
    }
}

fn read_older_host_chat(client: &Client, page: ChatPageRequest) -> Result<Option<crate::cli_chat::ChatPage>> {
    let mut connection = client.connect()?;
    let empty = u64::MAX;
    let before: Poll = connection.request("poll", json!({ "after": empty, "notice": 0 }))?;
    let id = &client.record.session.id;
    anyhow::ensure!(&before.inspection.id == id, "宿主返回了其他会话的状态");
    let cwd = Path::new(&before.inspection.cwd);
    let provider = &client.record.session.provider_kind;
    let limit = page.limit.clamp(1, 4000);
    let mut transcript = crate::read_terminal_chat_source(id, provider, cwd, before.chat_source.clone(), limit)?;
    transcript.source = before.native_session_id.as_ref().and(before.chat_source);
    let view = connection.request("agents", json!({
        "root": before.native_session_id,
        "calls": &transcript.agent_calls,
        "links": &transcript.agent_links,
    }));
    crate::apply_chat_agent_view(&mut transcript, view);
    let after: Poll = connection.request("poll", json!({ "after": before.snapshot.end_byte, "notice": 0 }))?;
    if before.native_session_id != after.native_session_id || transcript.source.is_some() && transcript.source != after.chat_source {
        transcript = crate::cli_chat::ChatTranscript::default();
    }
    Ok(Some(crate::cli_chat::page_chat(transcript, page.revision, limit, page.known)))
}

fn run_worker(directory: &Path) -> Result<()> {
    let spec: Launch = serde_json::from_reader(std::io::stdin().take(MAX_MESSAGE_BYTES))?;
    let listener = TcpListener::bind("127.0.0.1:0")?;
    listener.set_nonblocking(true)?;
    let record = Record::new(
        spec.session.clone(), spec.project, current_identity()?, listener.local_addr()?.port(),
        uuid::Uuid::new_v4().to_string(),
    );
    let manager = Arc::new(TerminalManager::with_data_dir(spec.data_dir));
    let notices = Arc::new(Mutex::new(Notices::default()));
    manager.create_owned_session(&TerminalEvents::Host(notices.clone()), spec.workspace_id,
        &spec.session.provider_kind, &spec.cwd, spec.env, spec.initial_input, spec.native_session_id,
        Some(spec.session.id.clone()), spec.launch)?;
    fs::write(directory.join("state.pending"), serde_json::to_vec(&record)?)?;
    fs::rename(directory.join("state.pending"), directory.join("state.json"))?;
    let mut finished_at = None;
    let stopping = Arc::new(AtomicBool::new(false));
    loop {
        if stopping.load(Ordering::Acquire) { break; }
        let running = manager.inspect_sessions(None)?.iter().any(|session| session.running);
        if running { finished_at = None; }
        else if finished_at.get_or_insert_with(Instant::now).elapsed() > Duration::from_secs(8) { break; }
        match listener.accept() {
            Ok((stream, _)) => {
                let manager = manager.clone(); let notices = notices.clone(); let record = record.clone(); let stopping = stopping.clone();
                thread::spawn(move || { let _ = serve(stream, &record, &manager, &notices, &stopping); });
            }
            Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => thread::sleep(Duration::from_millis(5)),
            Err(error) => return Err(error.into()),
        }
    }
    let _ = fs::remove_file(directory.join("state.json"));
    let _ = fs::remove_dir(directory);
    Ok(())
}

fn serve(mut stream: TcpStream, record: &Record, manager: &TerminalManager, notices: &Mutex<Notices>, stopping: &AtomicBool) -> Result<()> {
    // Accepted sockets inherit the listener's non-blocking mode on Windows.
    stream.set_nonblocking(false)?;
    stream.set_nodelay(true)?;
    stream.set_read_timeout(Some(Duration::from_secs(2)))?;
    stream.set_write_timeout(Some(Duration::from_secs(2)))?;
    let mut reader = BufReader::new(stream.try_clone()?);
    loop {
    let mut line = String::new();
    if reader.by_ref().take(MAX_MESSAGE_BYTES).read_line(&mut line)? == 0 { return Ok(()); }
    let mut terminate = false;
    let result = (|| -> Result<Value> {
        let request: Value = serde_json::from_str(&line)?;
        anyhow::ensure!(record.matches_token(request["token"].as_str()), "Agent 宿主标识不匹配");
        let params = &request["params"];
        let id = &record.session.id;
        match request["operation"].as_str().unwrap_or_default() {
            "ready" => Ok(Value::Null),
            "status" => Ok(serde_json::to_value(manager.inspect_sessions(None)?.into_iter().find(|session| &session.id == id))?),
            "notices" => Ok(serde_json::to_value(poll_notices(notices, params["notice"].as_u64(), manager, id))?),
            "poll" => {
                let inspection = manager.inspect_sessions(None)?.into_iter().find(|session| &session.id == id)
                    .unwrap_or(TerminalInspection { id: id.clone(), workspace_id: None, provider_kind: record.session.provider_kind.clone(),
                        title: record.session.title.clone(), cwd: record.session.cwd.clone(), holds_pty_child: false, running: false, process_id: None });
                let context = manager.session_chat_context(id);
                let native_session_id = context.as_ref().and_then(|(_, _, native)| native.clone());
                let source = crate::terminal::claimed_cli_source(id);
                let chat_source = context.as_ref().and_then(|(cwd, started, native)| crate::terminal::chat_source(id, &record.session.provider_kind, cwd, *started, native.as_deref()).ok().flatten());
                let snapshot = manager.terminal_buffer_since(id, params["after"].as_u64())
                    .unwrap_or(TerminalBufferSnapshot { buffer: String::new(), start_byte: 0, end_byte: 0, cols: 120, rows: 32, modes: String::new(), sizes: Vec::new() });
                let chat_revision = notices.lock().unwrap().chat_revision;
                let NoticeBatch { notices, notice_cursor } =
                    poll_notices(notices, params["notice"].as_u64(), manager, id);
                Ok(serde_json::to_value(Poll { snapshot, chat_revision,
                    native_session_id, source, chat_source, inspection,
                    notices, notice_cursor })?)
            }
            "buffer" => Ok(serde_json::to_value(manager.terminal_buffer_since(id, params["after"].as_u64())?)?),
            "chat_page" => {
                let page: ChatPageRequest = serde_json::from_value(params.clone())?;
                let limit = page.limit.clamp(1, 4000);
                let transcript = crate::read_terminal_chat_window_sync(manager, id, limit, false)?;
                Ok(serde_json::to_value(transcript.map(|transcript|
                    crate::cli_chat::page_chat(transcript, page.revision, limit, page.known)))?)
            }
            "input" => { manager.write_input(id, params["input"].as_str().context("缺少输入")?)?; Ok(Value::Null) }
            "resize" => { manager.resize_session_with(id, params["cols"].as_u64().unwrap_or(120) as u16, params["rows"].as_u64().unwrap_or(32) as u16, params["force"] == true)?; Ok(Value::Null) }
            "pending_plan" => Ok(serde_json::to_value(manager.pending_plan(id, params["connection"].as_u64().unwrap_or(0), &params["requestId"])?)?),
            "pending_plans" => Ok(serde_json::to_value(manager.pending_plans(id)?)?),
            "reply_plan" => { manager.reply_plan(id, params["connection"].as_u64().unwrap_or(0), params["requestId"].clone(), serde_json::from_value(params["answers"].clone())?)?; Ok(Value::Null) }
            "chat_controls" => crate::local_chat_controls(manager, id),
            "codex_chat_action" => manager.codex_chat_action(id, params.clone()),
            "codex_history" => {
                let thread = params["threadId"].as_str().context("缺少 Codex 会话编号")?;
                anyhow::ensure!(manager.session_chat_context(id).and_then(|(_, _, native)| native).as_deref() == Some(thread),
                    "原生会话已经切换");
                Ok(serde_json::to_value(manager.codex_history(id, thread, params["limit"].as_u64().unwrap_or(40) as usize))?)
            }
            "agents" => Ok(serde_json::to_value(manager.agent_view_data(id, params["root"].as_str(), &serde_json::from_value(params["calls"].clone())?, &serde_json::from_value::<Vec<Value>>(params["links"].clone())?)?)?),
            "handoff" => { manager.stop_codex_session_for_external_handoff(id, Duration::from_secs(10))?; Ok(Value::Null) }
            "terminate" => { manager.close_session(id)?; terminate = true; Ok(Value::Null) }
            _ => anyhow::bail!("未知 Agent 宿主操作"),
        }
    })();
    let response = match result { Ok(value) => json!({"ok":true,"result":value}), Err(error) => json!({"ok":false,"error":format!("{error:#}")}) };
    let mut response = serde_json::to_vec(&response)?;
    response.push(b'\n');
    stream.write_all(&response)?;
    if terminate { stopping.store(true, Ordering::Release); return Ok(()); }
    }
}
