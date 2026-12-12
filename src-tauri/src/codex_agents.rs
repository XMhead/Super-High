//! Read-only views of native Codex child threads. Never submit turns or answer requests.
use std::{collections::{HashMap, HashSet}, net::{SocketAddr, TcpStream}, sync::{Arc, Mutex}, time::{Duration, Instant, SystemTime, UNIX_EPOCH}};
use serde::Serialize;
use serde_json::{json, Value};
use tungstenite::{Message, WebSocket};
use crate::codex_side::{self, SideChat};

const MAX_ITEMS: usize = 200;
const MAX_TEXT: usize = 64 * 1024;

/// The newest turn's native message stream, before Codex flushes it to JSONL.
/// Keep full reply text: the bounded child-agent preview is not a reply source.
#[derive(Clone, Default, Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LiveChatTurn {
    pub id: String,
    #[serde(default)]
    pub started_at: i64,
    #[serde(default)]
    pub user_messages: Vec<crate::cli_chat::ChatUserMessage>,
    pub messages: Vec<LiveChatMessage>,
    pub active_message: Option<String>,
    pub completed_at: Option<i64>,
    pub interrupted: bool,
    #[serde(skip)]
    seen_items: HashSet<String>,
}

#[derive(Clone, Default, Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LiveChatMessage {
    pub id: String,
    pub phase: Option<String>,
    pub text: String,
}

impl LiveChatTurn {
    fn observe(&mut self, method: &str, params: &Value) {
        if method == "turn/completed" {
            self.completed_at = Some(now());
            self.interrupted = matches!(status(&params["turn"]["status"]), "failed" | "interrupted");
            return;
        }
        let item = &params["item"];
        let is_delta = method == "item/agentMessage/delta";
        let id = if is_delta { text(params, "itemId") } else { text(item, "id") };
        if id.is_empty() { return; }
        let first = self.seen_items.insert(id.clone());
        if !is_delta && item["type"] == "userMessage" {
            let text = item["content"].as_array().into_iter().flatten()
                .filter_map(|part| part["text"].as_str()).collect::<Vec<_>>().join("\n");
            if !text.is_empty() && !self.user_messages.iter().any(|message| message.id == id) {
                self.active_message = None;
                self.user_messages.push(crate::cli_chat::ChatUserMessage {
                    id, client_id: item["clientId"].as_str().map(str::to_owned), text, at: now(),
                });
            }
            return;
        }
        if !is_delta && item["type"] != "agentMessage" {
            // A new execution after an earlier answer makes that answer progress.
            // A late result for an already started tool must not demote a reply.
            if first { self.active_message = None; }
            return;
        }
        let index = self.messages.iter().position(|message| message.id == id).unwrap_or_else(|| {
            self.messages.push(LiveChatMessage { id: id.clone(), ..Default::default() });
            self.messages.len() - 1
        });
        let message = &mut self.messages[index];
        if is_delta { message.text.push_str(params["delta"].as_str().unwrap_or_default()); }
        else {
            if let Some(phase) = item["phase"].as_str() { message.phase = Some(phase.into()); }
            if method == "item/completed" || message.text.is_empty() {
                if let Some(text) = item["text"].as_str() { message.text = text.into(); }
            }
        }
        if first { self.active_message = Some(id.clone()); }
        if message.phase.as_deref() == Some("commentary") && self.active_message.as_deref() == Some(&id) {
            self.active_message = None;
        }
    }
}

#[derive(Clone, Default, Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentStep {
    pub id: String,
    pub kind: String,
    pub title: String,
    pub detail: String,
    pub output: String,
    pub status: String,
    pub truncated: bool,
}

#[derive(Clone, Default, Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatAgent {
    pub id: String,
    pub parent_id: String,
    pub parent_turn_id: String,
    pub name: String,
    pub role: String,
    pub model: String,
    pub task: String,
    pub task_encrypted: bool,
    pub status: String,
    pub started_at: Option<i64>,
    pub completed_at: Option<i64>,
    pub steps: Vec<AgentStep>,
    pub answer: String,
    pub error: String,
    pub history_error: String,
    #[serde(skip)]
    pub call_id: String,
}

#[derive(Default)]
struct State {
    live_turns: HashMap<String, LiveChatTurn>,
    recent_turns: HashMap<String, Vec<LiveChatTurn>>,
    agents: HashMap<String, ChatAgent>,
    models: HashMap<String, String>,
    usages: HashMap<String, Value>,
    model_catalog: Option<Value>,
    related_requests: HashMap<(u64, String), (String, Value)>,
    config_model: String,
    config_effort: String,
    config_service_tier: Option<String>,
    service_tiers: HashMap<String, Option<String>>,
    settings_revisions: HashMap<String, u64>,
    // Select one transport per thread so multiple clients do not duplicate deltas.
    connections: HashMap<String, u64>,
    foreground: HashMap<u64, String>,
    thread_status: HashMap<String, Value>,
    thread_paths: HashMap<String, String>,
    history: HashMap<String, CachedHistory>,
    hydrated: HashSet<String>,
    refreshed: HashMap<String, Instant>,
    errors: HashMap<String, String>,
    calls: HashMap<String, Value>,
    side_candidates: HashMap<String, SideChat>,
    side_chats: HashMap<String, SideChat>,
    side_scanned: HashSet<String>,
    attached_sides: Option<bool>,
    side_opened: u64,
}

#[derive(Clone, Default, Serialize, serde::Deserialize, Hash)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CodexRuntime {
    pub status: String,
    pub turn_id: Option<String>,
    pub awaiting_input: bool,
}

#[derive(Clone, Default, Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CodexHistory {
    pub source: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cwd: Option<String>,
    pub turns: Option<Vec<Value>>,
    pub has_more: bool,
}

struct CachedHistory {
    checked: Instant,
    limit: usize,
    value: CodexHistory,
}

pub struct CodexAgents {
    upstream: SocketAddr,
    state: Mutex<State>,
}

fn now() -> i64 { SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_millis() as i64 }
fn text(value: &Value, key: &str) -> String { value[key].as_str().unwrap_or_default().to_owned() }
fn limited(value: &str) -> String {
    let mut end = value.len().min(MAX_TEXT);
    while !value.is_char_boundary(end) { end -= 1; }
    value[..end].to_owned()
}
fn append(target: &mut String, value: &str) {
    target.push_str(value);
    if target.len() > MAX_TEXT {
        let mut start = target.len() - MAX_TEXT;
        while !target.is_char_boundary(start) { start += 1; }
        target.drain(..start);
    }
}
fn node<'a>(state: &'a mut State, id: &str) -> &'a mut ChatAgent {
    state.agents.entry(id.into()).or_insert_with(|| ChatAgent { id: id.into(), status: "unknown".into(), ..Default::default() })
}
fn status(value: &Value) -> &str {
    match value.as_str().or_else(|| value["type"].as_str()).unwrap_or_default() {
        "active" | "inProgress" | "running" => "running",
        "idle" => "idle",
        "completed" => "completed",
        "failed" | "errored" | "systemError" => "failed",
        "interrupted" => "interrupted",
        "shutdown" | "closed" => "closed",
        _ => "unknown",
    }
}

fn set_live_turn(state: &mut State, root: &str, id: &str, turn: &Value) {
    if state.live_turns.get(root).is_some_and(|live| live.id == id) { return; }
    if let Some(previous) = state.live_turns.remove(root) {
        let recent = state.recent_turns.entry(root.into()).or_default();
        recent.push(previous);
        while recent.len() > 4 || (recent.len() > 1 && recent.iter().flat_map(|turn| &turn.messages)
            .map(|message| message.text.len()).sum::<usize>() > 16 * 1024 * 1024) {
            recent.remove(0);
        }
    }
    let started_at = turn["startedAt"].as_i64().map(|at| at * 1000).unwrap_or_else(now);
    state.live_turns.insert(root.into(), LiveChatTurn { id: id.into(), started_at, ..Default::default() });
}

impl CodexAgents {
    pub fn new(upstream: SocketAddr) -> Self { Self { upstream, state: Mutex::new(State::default()) } }

    pub fn foreground_connection(&self, root: &str) -> Option<u64> {
        let state = self.state.lock().unwrap();
        let connection = *state.connections.get(root)?;
        (state.foreground.get(&connection).is_some_and(|thread| thread == root)).then_some(connection)
    }

    pub fn runtime(&self, root: &str) -> CodexRuntime {
        let state = self.state.lock().unwrap();
        let Some(owner) = state.connections.get(root) else {
            return CodexRuntime { status: "unknown".into(), ..Default::default() };
        };
        if state.foreground.get(owner).is_some_and(|thread| thread != root) {
            return CodexRuntime { status: "unknown".into(), ..Default::default() };
        }
        Self::thread_runtime(&state, root)
    }

    fn thread_runtime(state: &State, root: &str) -> CodexRuntime {
        let flags = state.thread_status.get(root);
        let turn = state.live_turns.get(root).filter(|turn| turn.completed_at.is_none());
        CodexRuntime {
            status: match flags.map(status) {
                Some("idle" | "closed" | "failed") => flags.map(status).unwrap(),
                _ if turn.is_some() => "running",
                Some(value) => value,
                None => "unknown",
            }.into(),
            turn_id: turn.map(|turn| turn.id.clone()),
            awaiting_input: flags.and_then(|status| status["activeFlags"].as_array()).into_iter().flatten()
                .any(|flag| matches!(flag.as_str(), Some("waitingOnApproval" | "waitingOnUserInput"))),
        }
    }

    pub fn side_chats(&self, root: &str) -> Vec<SideChat> {
        let scan = self.state.lock().unwrap().side_scanned.insert(root.to_owned());
        if scan {
            if let Ok(saved) = self.saved_side_chats(root) {
                let mut state = self.state.lock().unwrap();
                for chat in saved { state.side_chats.entry(chat.id.clone()).or_insert(chat); }
            }
        }
        let state = self.state.lock().unwrap();
        let mut chats = state.side_chats.values().filter(|chat| chat.parent == root).cloned().collect::<Vec<_>>();
        chats.sort_by(|a, b| (a.created_at, a.opened, &a.id).cmp(&(b.created_at, b.opened, &b.id)));
        chats
    }

    fn saved_side_chats(&self, root: &str) -> anyhow::Result<Vec<SideChat>> {
        if !self.supports_attached_sides(root)? { return Ok(Vec::new()); }
        let mut reader = Reader::connect(self.upstream)?;
        let mut chats = Vec::new();
        let mut cursor = Value::Null;
        let mut seen = HashSet::new();
        loop {
            let result = reader.request("thread/list", json!({"attachedToThreadId":root,"useStateDbOnly":true,
                "modelProviders":[],"archived":false,"currentAccountOnly":true,"limit":100,"cursor":cursor}))?;
            for summary in result["data"].as_array().into_iter().flatten() {
                let Some(id) = summary["id"].as_str() else { continue };
                let result = match reader.request("thread/read", json!({"threadId":id,"includeTurns":false})) {
                    Ok(result) => result,
                    Err(_) => continue,
                };
                let thread = &result["thread"];
                if thread["threadSource"] == codex_side::SOURCE && thread["forkedFromId"] == root {
                    if let Some(chat) = SideChat::from_thread(thread, root, 0, true) { chats.push(chat); }
                }
            }
            cursor = result["nextCursor"].clone();
            if cursor.is_null() { return Ok(chats); }
            anyhow::ensure!(seen.insert(cursor.to_string()), "Codex /side 列表游标重复");
        }
    }

    pub fn supports_attached_sides(&self, root: &str) -> anyhow::Result<bool> {
        if let Some(supported) = self.state.lock().unwrap().attached_sides { return Ok(supported); }
        // Older servers accept unknown fields. Probe the same mutually exclusive
        // filters as the native TUI before creating a persistent child.
        let mut reader = Reader::connect(self.upstream)?;
        let supported = match reader.request("thread/list", json!({"attachedToThreadId":root,"parentThreadId":root,"limit":1})) {
            Ok(_) => false,
            Err(error) if error.to_string().contains("attachedToThreadId cannot be combined with parentThreadId or ancestorThreadId") => true,
            Err(error) => return Err(error),
        };
        self.state.lock().unwrap().attached_sides = Some(supported);
        Ok(supported)
    }

    pub fn side_runtime(&self, root: &str, child: &str, connection: u64) -> anyhow::Result<Option<CodexRuntime>> {
        let state = self.state.lock().unwrap();
        anyhow::ensure!(state.side_chats.get(child).is_some_and(|chat| chat.parent == root), "旁支对话不属于当前 Codex 会话");
        Ok((state.connections.get(child) == Some(&connection)
            && state.thread_status.get(child).is_none_or(|value| status(value) != "closed"))
            .then(|| Self::thread_runtime(&state, child)))
    }

    pub fn side_transcript(&self, root: &str, child: &str) -> anyhow::Result<Value> {
        let runtime = self.side_runtime(root, child, self.foreground_connection(root).unwrap_or_default())?;
        let mut transcript = crate::cli_chat::ChatTranscript::default();
        crate::cli_chat::apply_codex_history(&mut transcript, self.history(child, 40));
        let (live, recent) = self.chat_turns(child);
        for turn in recent.iter().chain(live.iter()) { crate::cli_chat::apply_live_turn(&mut transcript, turn); }
        let error = self.state.lock().unwrap().agents.get(child).map(|agent| agent.error.clone()).unwrap_or_default();
        Ok(json!({"turns":transcript.turns,"running":runtime.is_some_and(|state| state.status == "running"),"error":error}))
    }

    pub fn read_runtime(&self, root: &str) -> anyhow::Result<CodexRuntime> {
        let mut reader = Reader::connect(self.upstream)?;
        let metadata = reader.request("thread/read", json!({"threadId":root,"includeTurns":false}))?;
        let value = &metadata["thread"]["status"];
        let status = status(value).to_owned();
        let turn_id = if status == "running" {
            let history = reader.request("thread/turns/list", json!({"threadId":root,"limit":1,"itemsView":"notLoaded"}))
                .map(|page| page["data"].clone())
                .or_else(|_| reader.request("thread/read", json!({"threadId":root,"includeTurns":true})).map(|result| result["thread"]["turns"].clone()))?;
            history.as_array().into_iter().flatten().rev().find(|turn| turn["status"] == "inProgress")
                .and_then(|turn| turn["id"].as_str()).map(str::to_owned)
        } else { None };
        Ok(CodexRuntime { status, turn_id, awaiting_input: value["activeFlags"].as_array().is_some_and(|flags| !flags.is_empty()) })
    }

    pub fn history(&self, root: &str, limit: usize) -> CodexHistory {
        self.read_history(root, limit, false)
    }

    fn read_history(&self, root: &str, limit: usize, subagent: bool) -> CodexHistory {
        let limit = limit.clamp(1, 160);
        let (source, previous) = {
            let state = self.state.lock().unwrap();
            let source = state.thread_paths.get(root).cloned();
            let cached = state.history.get(root);
            if let Some(entry) = cached.filter(|entry| entry.limit >= limit && entry.checked.elapsed() < Duration::from_secs(2)) {
                return entry.value.clone();
            }
            (source, cached.map(|entry| entry.value.clone()))
        };
        let mut result = CodexHistory { source, ..Default::default() };
        if let Ok(mut reader) = Reader::connect(self.upstream) {
            if result.source.is_none() || subagent {
                if let Ok(meta) = reader.request("thread/read", json!({"threadId":root,"includeTurns":false})) {
                    result.source = meta["thread"]["path"].as_str().map(str::to_owned).or(result.source);
                    if subagent { result.cwd = meta["thread"]["cwd"].as_str().map(str::to_owned); }
                }
            }
            let items_view = if subagent { "full" } else { "summary" };
            if let Ok(page) = reader.request("thread/turns/list", json!({"threadId":root,"limit":limit,"itemsView":items_view})) {
                result.turns = page["data"].as_array().cloned();
                result.has_more = page["nextCursor"].is_string();
            }
            if subagent && result.turns.is_none() {
                if let Ok(snapshot) = reader.request("thread/read", json!({"threadId":root,"includeTurns":true})) {
                    if let Some(turns) = snapshot["thread"]["turns"].as_array() {
                        result.turns = Some(turns.iter().rev().take(limit).cloned().collect());
                        result.has_more = turns.len() > limit;
                    }
                }
            }
        }
        if let Some(previous) = previous {
            result.source = result.source.or(previous.source);
            result.cwd = result.cwd.or(previous.cwd);
            if result.turns.is_none() {
                result.turns = previous.turns;
                result.has_more = previous.has_more;
            }
        }
        self.state.lock().unwrap().history.insert(root.into(), CachedHistory { checked: Instant::now(), limit, value: result.clone() });
        result
    }

    pub(crate) fn subagent_transcript(&self, root: &str, child: &str, limit: usize) -> anyhow::Result<crate::cli_chat::SubagentTranscript> {
        anyhow::ensure!(descendant(&self.state.lock().unwrap(), child, root), "该子代理不属于当前 Codex 会话");
        let history = self.read_history(child, limit + 1, true);
        let cwd = history.cwd.clone();
        let has_more = history.has_more;
        let source = history.source.as_deref().filter(|path| std::path::Path::new(path).is_file());
        let disk = source.and_then(|path| crate::cli_chat::read_chat_window("codex", path, limit).ok());
        let has_disk = disk.is_some();
        let mut transcript = disk.unwrap_or_default();
        transcript.source = source.filter(|_| has_disk).map(str::to_owned);
        let (live, recent) = self.chat_turns(child);
        anyhow::ensure!(history.turns.is_some() || transcript.source.is_some() || live.is_some() || !recent.is_empty(),
            "Codex 暂未提供该子代理的会话记录");
        crate::cli_chat::apply_codex_subagent_history(&mut transcript, history);
        for turn in recent.iter().chain(live.iter()) { crate::cli_chat::apply_live_turn(&mut transcript, turn); }
        let mut state = self.state.lock().unwrap();
        restore_links(&mut state, child, &transcript.agent_links);
        transcript.agents = agents_for_root(&state, child, &transcript.agent_calls);
        transcript.agent_error = state.agents.get(child).filter(|agent| !agent.error.is_empty()).map(|agent| agent.error.clone());
        let running = transcript.turns.last().is_some_and(|turn| turn.completed_at.is_none())
            || state.agents.get(child).is_some_and(|agent| agent.status == "running");
        Ok(crate::cli_chat::SubagentTranscript::new(transcript, cwd, limit, has_more, running))
    }

    pub fn model(&self, root: Option<&str>) -> String {
        let state = self.state.lock().unwrap();
        root.and_then(|id| state.models.get(id)).cloned().unwrap_or_else(|| {
            if state.config_model.is_empty() { String::new() }
            else { format!("{} {}", state.config_model, state.config_effort).trim().into() }
        })
    }

    pub fn service_tier(&self, root: Option<&str>) -> Option<String> {
        let state = self.state.lock().unwrap();
        root.and_then(|id| state.service_tiers.get(id)).cloned().unwrap_or_else(|| state.config_service_tier.clone())
    }

    pub fn settings_revision(&self, root: Option<&str>) -> u64 {
        let state = self.state.lock().unwrap();
        root.and_then(|id| state.settings_revisions.get(id)).copied().unwrap_or_default()
    }

    #[cfg(test)]
    pub fn live_turn(&self, root: &str) -> Option<LiveChatTurn> {
        self.state.lock().unwrap().live_turns.get(root).cloned()
    }

    #[cfg(test)]
    pub fn recent_turns(&self, root: &str) -> Vec<LiveChatTurn> {
        self.state.lock().unwrap().recent_turns.get(root).cloned().unwrap_or_default()
    }

    pub fn chat_turns(&self, root: &str) -> (Option<LiveChatTurn>, Vec<LiveChatTurn>) {
        let state = self.state.lock().unwrap();
        (state.live_turns.get(root).cloned(), state.recent_turns.get(root).cloned().unwrap_or_default())
    }

    pub fn controls(&self, root: Option<&str>) -> anyhow::Result<(String, Option<Value>, Value)> {
        let cached = self.state.lock().unwrap().model_catalog.clone();
        let catalog = if let Some(cached) = cached { cached } else {
            let mut reader = Reader::connect(self.upstream)?;
            let result = collect_model_pages(|cursor| reader.request("model/list", json!({"limit":100,"includeHidden":false,"cursor":cursor})))?;
            self.state.lock().unwrap().model_catalog = Some(result.clone());
            result
        };
        let state = self.state.lock().unwrap();
        let model = root.and_then(|id| state.models.get(id)).cloned().unwrap_or_else(|| format!("{} {}", state.config_model, state.config_effort).trim().into());
        Ok((model, root.and_then(|id| state.usages.get(id)).cloned(), catalog))
    }

    pub fn restore_links(&self, root: &str, links: &[Value]) {
        restore_links(&mut self.state.lock().unwrap(), root, links);
    }

    pub fn observe(&self, envelope: &Value) {
        let connection = envelope["connection"].as_u64().unwrap_or_default();
        let mut state = self.state.lock().unwrap();
        if envelope["direction"] == "closed" {
            state.connections.retain(|_, owner| *owner != connection);
            state.foreground.remove(&connection);
            state.related_requests.retain(|(owner, _), _| *owner != connection);
            return;
        }
        let message = &envelope["message"];
        let method = message["method"].as_str().unwrap_or_default();
        if envelope["direction"] == "client" && (matches!(method, "config/read" | "config/value/write" | "config/batchWrite" | "thread/start" | "thread/resume" | "thread/fork" | "turn/start")
            || method == "thread/inject_items" && codex_side::is_boundary(&message["params"])
            || matches!(method, "thread/delete" | "thread/unsubscribe") && state.side_chats.contains_key(message["params"]["threadId"].as_str().unwrap_or_default())) {
            if let Some(id) = message.get("id") {
                let params = if matches!(method, "turn/start" | "thread/inject_items") { json!({"threadId":message["params"]["threadId"]}) }
                    else { message["params"].clone() };
                state.related_requests.insert((connection, id.to_string()), (method.into(), params));
            }
        }
        if envelope["direction"] != "server" { return; }
        if let Some(id) = message.get("id").filter(|_| message.get("method").is_none()) {
            let result = &message["result"];
            if let Some((method, params)) = state.related_requests.remove(&(connection, id.to_string())) {
                if method == "turn/start" {
                    let turn = &result["turn"];
                    if let (Some(root), Some(turn_id)) = (params["threadId"].as_str(), turn["id"].as_str()) {
                        let is_old = state.recent_turns.get(root).is_some_and(|turns| turns.iter().any(|turn| turn.id == turn_id))
                            || state.live_turns.get(root).is_some_and(|live| live.id == turn_id && live.completed_at.is_some());
                        if turn["status"] == "inProgress" && !is_old {
                            set_live_turn(&mut state, root, turn_id, turn);
                            if state.thread_status.get(root).is_none_or(|value| status(value) != "running") {
                                state.thread_status.insert(root.into(), json!({"type":"active"}));
                            }
                        }
                    }
                } else if method == "thread/inject_items" {
                    if let Some(child) = params["threadId"].as_str() {
                        if let Some(mut chat) = state.side_candidates.remove(child).filter(|_| message.get("result").is_some()) {
                            state.side_opened += 1;
                            chat.opened = state.side_opened;
                            state.side_chats.insert(chat.id.clone(), chat);
                        }
                    }
                } else if matches!(method.as_str(), "thread/delete" | "thread/unsubscribe") {
                    if let Some(child) = params["threadId"].as_str().filter(|_| message.get("result").is_some()) {
                        if state.connections.get(child) == Some(&connection) { state.connections.remove(child); }
                        if method == "thread/delete" { state.side_chats.remove(child); }
                    }
                } else if matches!(method.as_str(), "thread/start" | "thread/resume" | "thread/fork") {
                    let thread = &result["thread"];
                    if method == "thread/fork" && (params["threadSource"] == codex_side::SOURCE || params["ephemeral"] == true) {
                        if let Some(parent) = params["threadId"].as_str().filter(|parent| state.foreground.get(&connection).is_some_and(|root| root == parent)) {
                            if let Some(chat) = SideChat::from_thread(thread, parent, 0, true) {
                                state.connections.insert(chat.id.clone(), connection);
                                if let Some(value) = thread.get("status") { state.thread_status.insert(chat.id.clone(), value.clone()); }
                                state.side_candidates.insert(chat.id.clone(), chat);
                            }
                        }
                    } else if method == "thread/resume" && thread["threadSource"] == codex_side::SOURCE {
                        if let Some(parent) = thread["forkedFromId"].as_str().filter(|parent| state.foreground.get(&connection).is_some_and(|root| root == parent)) {
                            let internal = id.as_str().is_some_and(|id| id.starts_with("superhigh-rpc-"));
                            if !internal { state.side_opened += 1; }
                            let opened = if internal { 0 } else { state.side_opened };
                            if let Some(chat) = SideChat::from_thread(thread, parent, opened, true) {
                                state.connections.insert(chat.id.clone(), connection);
                                if let Some(value) = thread.get("status") { state.thread_status.insert(chat.id.clone(), value.clone()); }
                                let known = state.side_chats.entry(chat.id.clone()).or_insert(chat);
                                if !internal { known.opened = opened; }
                            }
                        }
                    }
                    if params["threadSource"] != "thread_title" && params["ephemeral"] != true && is_foreground_thread(thread) {
                        if let Some(root) = thread["id"].as_str() {
                            state.foreground.insert(connection, root.into());
                            state.connections.insert(root.into(), connection);
                            if let Some(path) = thread["path"].as_str() { state.thread_paths.insert(root.into(), path.into()); }
                            state.history.remove(root);
                            if let Some(value) = thread.get("status") { state.thread_status.insert(root.into(), value.clone()); }
                            if let Some(turn) = thread["turns"].as_array().into_iter().flatten().rev()
                                .find(|turn| turn["status"] == "inProgress") {
                                if let Some(id) = turn["id"].as_str() {
                                    set_live_turn(&mut state, root, id, turn);
                                }
                            }
                        }
                    }
                } else if method == "config/read" {
                    state.config_service_tier = result["config"]["service_tier"].as_str().map(str::to_owned);
                    if let Some(model) = result["config"]["model"].as_str().filter(|model| !model.is_empty()) {
                        state.config_model = model.into();
                        state.config_effort = text(&result["config"], "model_reasoning_effort");
                    }
                } else if message.get("result").is_some() && message.get("error").is_none() {
                    let edits = params["edits"].as_array().cloned().unwrap_or_else(|| vec![params]);
                    for edit in edits {
                        match edit["keyPath"].as_str() {
                            Some("model") if edit["value"].is_string() => state.config_model = text(&edit, "value"),
                            Some("model_reasoning_effort") => state.config_effort = text(&edit, "value"),
                            Some("service_tier") => { state.config_service_tier = edit["value"].as_str().map(str::to_owned); continue; }
                            _ => continue,
                        }
                        // The TUI applies /model locally before the next turn updates native logs.
                        state.models.clear();
                    }
                }
            }
            if let (Some(thread), Some(model)) = (result["thread"]["id"].as_str(), result["model"].as_str().filter(|model| !model.is_empty())) {
                let effort = result["reasoningEffort"].as_str().unwrap_or_default();
                state.models.insert(thread.into(), format!("{model} {effort}").trim().into());
                if let Some(tier) = result.get("serviceTier") { state.service_tiers.insert(thread.into(), tier.as_str().map(str::to_owned)); }
            }
        }
        let params = &message["params"];
        let Some(id) = params["threadId"].as_str() else { return; };
        if matches!(method, "turn/completed" | "thread/reverted" | "thread/closed") { state.history.remove(id); }
        // Settings notifications are authoritative even on a secondary native connection.
        if method == "thread/settings/updated" {
            let settings = &params["threadSettings"];
            *state.settings_revisions.entry(id.into()).or_default() += 1;
            if let Some(tier) = settings.get("serviceTier") { state.service_tiers.insert(id.into(), tier.as_str().map(str::to_owned)); }
            if let Some(model) = settings["model"].as_str().filter(|model| !model.is_empty()) {
                let effort = settings["effort"].as_str().unwrap_or_default();
                state.models.insert(id.into(), format!("{model} {effort}").trim().into());
            }
        }
        if *state.connections.entry(id.into()).or_insert(connection) != connection { return; }
        if method == "thread/reverted" {
            state.live_turns.remove(id);
            state.recent_turns.remove(id);
            state.thread_status.insert(id.into(), json!({"type":"idle"}));
            return;
        }
        let method = message["method"].as_str().unwrap_or_default();
        let turn_id = params["turnId"].as_str().or_else(|| params["turn"]["id"].as_str()).unwrap_or_default();
        if method == "turn/started" && !turn_id.is_empty() {
            if state.recent_turns.get(id).is_some_and(|turns| turns.iter().any(|turn| turn.id == turn_id)) { return; }
            set_live_turn(&mut state, id, turn_id, &params["turn"]);
            if state.thread_status.get(id).is_none_or(|value| status(value) != "running") {
                state.thread_status.insert(id.into(), json!({"type":"active"}));
            }
        } else if matches!(method, "item/started" | "item/completed" | "item/agentMessage/delta" | "turn/completed") && !turn_id.is_empty() {
            // Startup can miss turn/started. Identity still comes from native events.
            if let Some(previous) = state.recent_turns.get_mut(id).and_then(|turns| turns.iter_mut().find(|turn| turn.id == turn_id)) {
                previous.observe(method, params);
                return;
            }
            if state.live_turns.get(id).is_some_and(|turn| turn.id != turn_id && turn.completed_at.is_none())
                && params["item"]["type"] != "userMessage" { return; }
            let new_turn = state.live_turns.get(id).is_none_or(|turn| turn.id != turn_id);
            set_live_turn(&mut state, id, turn_id, &params["turn"]);
            state.live_turns.get_mut(id).unwrap().observe(method, params);
            if method == "turn/completed" {
                state.thread_status.insert(id.into(), json!({"type":"idle"}));
            } else if new_turn {
                state.thread_status.insert(id.into(), json!({"type":"active"}));
            }
        }
        match method {
            "thread/tokenUsage/updated" => { state.usages.insert(id.into(), params["tokenUsage"].clone()); }
            "item/started" | "item/completed" => {
                let item = &params["item"];
                if let Some(chat) = state.side_chats.get_mut(id) { chat.remember_prompt(item); }
                discover(&mut state, id, &text(params, "turnId"), item);
                apply_item(node(&mut state, id), item, method == "item/completed", false);
            }
            "turn/started" => {
                let agent = node(&mut state, id);
                agent.status = "running".into();
                agent.started_at.get_or_insert_with(now);
                agent.completed_at = None;
            }
            "turn/completed" => {
                let agent = node(&mut state, id);
                agent.status = status(&params["turn"]["status"]).into();
                agent.completed_at = Some(now());
                agent.error = text(&params["turn"]["error"], "message");
            }
            "thread/status/changed" => {
                state.thread_status.insert(id.into(), params["status"].clone());
                let agent = node(&mut state, id);
                let next = status(&params["status"]);
                // Idle is a runtime state; preserve the observed turn's terminal result.
                if next != "idle" || !matches!(agent.status.as_str(), "completed" | "failed" | "interrupted") {
                    agent.status = next.into();
                }
            }
            "thread/closed" => {
                state.thread_status.insert(id.into(), json!({"type":"closed"}));
                state.foreground.retain(|_, root| root != id);
                node(&mut state, id).status = "closed".into();
            }
            "item/agentMessage/delta" | "item/commandExecution/outputDelta" | "item/reasoning/summaryTextDelta" => {
                let agent = node(&mut state, id);
                let item_id = text(params, "itemId");
                let kind = if method.contains("commandExecution") { "tool" } else if method.contains("reasoning") { "think" } else { "text" };
                let step = item_step(agent, &item_id);
                step.kind = kind.into();
                step.truncated |= if kind == "tool" { step.output.len() } else { step.detail.len() } + text(params, "delta").len() > MAX_TEXT;
                if kind == "tool" { append(&mut step.output, &text(params, "delta")); }
                else { append(&mut step.detail, &text(params, "delta")); }
            }
            _ => {}
        }
    }

    /// Metadata/history requests use a separate connection, outside the TUI proxy.
    /// No resume, turn mutation, or server-request response is allowed here.
    pub fn read(self: &Arc<Self>, root: &str, calls: &HashMap<String, Value>) -> (Vec<ChatAgent>, Option<String>) {
        let refresh = {
            let mut state = self.state.lock().unwrap();
            if state.refreshed.get(root).is_some_and(|at| at.elapsed() < Duration::from_secs(10)) { false }
            else { state.refreshed.insert(root.into(), Instant::now()); true }
        };
        if refresh {
            // Child history discovery must not stall the main reply's stream.
            let view = Arc::clone(self);
            let root = root.to_owned();
            std::thread::spawn(move || {
                let result = view.hydrate(&root);
                let mut state = view.state.lock().unwrap();
                match result {
                    Ok(()) => { state.errors.remove(&root); }
                    Err(error) => { state.errors.insert(root, error.to_string()); }
                }
            });
        }
        let state = self.state.lock().unwrap();
        (agents_for_root(&state, root, calls), state.errors.get(root).cloned())
    }

    fn hydrate(&self, root: &str) -> anyhow::Result<()> {
        let mut client = Reader::connect(self.upstream)?;
        let deadline = Instant::now() + Duration::from_secs(5);
        let mut cursor = Value::Null;
        for _ in 0..10 {
            let result = client.request("thread/list", json!({"ancestorThreadId":root,"sourceKinds":["subAgentThreadSpawn"],"limit":100,"cursor":cursor}))?;
            for thread in result["data"].as_array().into_iter().flatten() {
                let id = text(thread, "id");
                if id.is_empty() || id == root { continue; }
                let needs_history = {
                    let mut state = self.state.lock().unwrap();
                    metadata(node(&mut state, &id), thread);
                    !state.hydrated.contains(&id)
                };
                if needs_history && Instant::now() < deadline {
                    let history = client.request("thread/read", json!({"threadId":id,"includeTurns":true}));
                    let native = history.as_ref().ok().and_then(|result| result["thread"]["path"].as_str())
                        .and_then(|path| crate::cli_chat::read_chat("codex", path).ok());
                    let mut state = self.state.lock().unwrap();
                    if let Some(native) = native {
                        state.calls.extend(native.agent_calls);
                        restore_links(&mut state, &id, &native.agent_links);
                    }
                    let agent = node(&mut state, &id);
                    match history {
                        Ok(result) => { merge_history(agent, &result["thread"]); state.hydrated.insert(id); }
                        Err(error) => { agent.history_error = format!("历史记录暂不可用：{error}"); }
                    }
                }
            }
            cursor = result["nextCursor"].clone();
            if cursor.is_null() || Instant::now() >= deadline { break; }
        }
        Ok(())
    }
}

pub(crate) fn saved_agents(root: &str, links: &[Value], calls: &HashMap<String, Value>) -> Vec<ChatAgent> {
    let mut state = State::default();
    restore_links(&mut state, root, links);
    agents_for_root(&state, root, calls)
}

fn restore_links(state: &mut State, root: &str, links: &[Value]) {
    for link in links {
        let id = text(link, "id");
        if id.is_empty() || id == root { continue; }
        let agent = node(state, &id);
        if agent.parent_id.is_empty() { agent.parent_id = root.into(); }
        if agent.parent_turn_id.is_empty() { agent.parent_turn_id = text(link, "turnId"); }
        if agent.call_id.is_empty() { agent.call_id = text(link, "callId"); }
        if agent.name.is_empty() { agent.name = text(link, "name"); }
        if agent.model.is_empty() { agent.model = text(link, "model"); }
        if agent.status == "unknown" { agent.status = status(&link["status"]).into(); }
    }
}

fn agents_for_root(state: &State, root: &str, calls: &HashMap<String, Value>) -> Vec<ChatAgent> {
    let mut agents: Vec<_> = state.agents.values().filter(|agent| descendant(state, &agent.id, root)).cloned().collect();
    for agent in &mut agents {
        if let Some(call) = calls.get(&agent.call_id).or_else(|| state.calls.get(&agent.call_id)) {
            agent.task_encrypted = call["encrypted"] == true;
            if agent.task_encrypted { agent.task.clear(); }
            else if let Some(task) = call["message"].as_str() { agent.task = task.into(); }
            if agent.role.is_empty() { agent.role = text(call, "agent_type"); }
            if let Some(name) = call["task_name"].as_str() { agent.name = name.into(); }
            if agent.model.is_empty() { agent.model = text(call, "model"); }
            if agent.parent_turn_id.is_empty() { agent.parent_turn_id = text(call, "turnId"); }
        }
        if agent.name.is_empty() { agent.name = format!("子 Agent {}", agent.id.chars().take(8).collect::<String>()); }
        // Nested agents stay with the originating main-thread turn.
        let mut parent = agent.parent_id.as_str();
        for _ in 0..64 {
            if parent == root { break; }
            let Some(ancestor) = state.agents.get(parent) else { break; };
            if !ancestor.parent_turn_id.is_empty() { agent.parent_turn_id = ancestor.parent_turn_id.clone(); }
            parent = &ancestor.parent_id;
        }
    }
    agents.sort_by(|a, b| a.started_at.cmp(&b.started_at).then(a.id.cmp(&b.id)));
    agents
}

fn descendant(state: &State, id: &str, root: &str) -> bool {
    if id == root { return false; }
    let mut current = id;
    for _ in 0..64 {
        let Some(agent) = state.agents.get(current) else { return false; };
        if agent.parent_id == root { return true; }
        if agent.parent_id.is_empty() || agent.parent_id == current { return false; }
        current = &agent.parent_id;
    }
    false
}

fn metadata(agent: &mut ChatAgent, thread: &Value) {
    if let Some(parent) = thread["parentThreadId"].as_str() { agent.parent_id = parent.into(); }
    for (target, key) in [(&mut agent.name, "agentNickname"), (&mut agent.role, "agentRole")] {
        if target.is_empty() { *target = text(thread, key); }
    }
    if agent.task.is_empty() { agent.task = text(thread, "preview"); }
    if agent.model.is_empty() { agent.model = text(thread, "model"); }
    if agent.started_at.is_none() { agent.started_at = thread["createdAt"].as_i64().map(|at| at * 1000); }
    if agent.status == "unknown" { agent.status = status(&thread["status"]).into(); }
}

fn discover(state: &mut State, parent: &str, turn: &str, item: &Value) {
    let kind = item["type"].as_str().unwrap_or_default();
    if kind == "subAgentActivity" {
        let id = text(item, "agentThreadId");
        if id.is_empty() { return; }
        let agent = node(state, &id);
        if item["kind"] == "started" {
            agent.parent_id = parent.into();
            agent.parent_turn_id = turn.into();
            agent.call_id = text(item, "id");
        }
        if agent.name.is_empty() { agent.name = text(item, "agentPath"); }
        if agent.model.is_empty() { agent.model = text(item, "model"); }
        match item["kind"].as_str() {
            Some("completed") => { agent.status = "completed".into(); agent.completed_at = Some(now()); }
            Some("interrupted") => { agent.status = "interrupted".into(); agent.completed_at = Some(now()); }
            _ if agent.status == "unknown" => { agent.status = "running".into(); }
            _ => {}
        }
        agent.started_at.get_or_insert_with(now);
    } else if kind == "collabAgentToolCall" {
        for id in item["receiverThreadIds"].as_array().into_iter().flatten().filter_map(Value::as_str) {
            let agent = node(state, id);
            // send/wait can target a sibling; only spawn establishes parenthood.
            if item["tool"] == "spawnAgent" {
                agent.parent_id = parent.into();
                agent.parent_turn_id = turn.into();
                agent.call_id = text(item, "id");
                agent.started_at.get_or_insert_with(now);
            }
            if agent.task.is_empty() { agent.task = text(item, "prompt"); }
            if agent.model.is_empty() { agent.model = text(item, "model"); }
            let known = &item["agentsStates"][id];
            let next = status(&known["status"]);
            if next != "unknown" { agent.status = next.into(); }
        }
    }
}

fn item_step<'a>(agent: &'a mut ChatAgent, id: &str) -> &'a mut AgentStep {
    let index = agent.steps.iter().position(|step| step.id == id).unwrap_or_else(|| {
        if agent.steps.len() >= MAX_ITEMS { agent.steps.remove(0); }
        agent.steps.push(AgentStep { id: id.into(), status: "running".into(), ..Default::default() });
        agent.steps.len() - 1
    });
    &mut agent.steps[index]
}

pub(crate) fn agent_item_display(item: &Value) -> (&'static str, String, String, String) {
    match item["type"].as_str().unwrap_or_default() {
        "agentMessage" => ("text", "说明".to_owned(), text(item, "text"), String::new()),
        "reasoning" => ("think", "思考摘要".into(), item["summary"].as_array().into_iter().flatten().filter_map(Value::as_str).collect::<Vec<_>>().join("\n"), String::new()),
        "commandExecution" => ("tool", "运行命令".into(), text(item, "command"), text(item, "aggregatedOutput")),
        "fileChange" => ("tool", "修改文件".into(), item["changes"].as_array().into_iter().flatten().filter_map(|c| c["path"].as_str()).collect::<Vec<_>>().join("\n"), item["changes"].as_array().into_iter().flatten().filter_map(|c| c["diff"].as_str()).collect::<Vec<_>>().join("\n")),
        "mcpToolCall" => ("tool", format!("{}.{}", text(item, "server"), text(item, "tool")), item["arguments"].to_string(), item.get("result").filter(|v| !v.is_null()).map(Value::to_string).unwrap_or_default()),
        "webSearch" => ("tool", "搜索网页".into(), text(item, "query"), String::new()),
        kind => ("tool", kind.to_owned(), text(item, "prompt"), String::new()),
    }
}

fn apply_item(agent: &mut ChatAgent, item: &Value, completed: bool, history: bool) {
    let id = text(item, "id");
    if id.is_empty() { return; }
    let kind = item["type"].as_str().unwrap_or_default();
    if kind == "userMessage" {
        if agent.task.is_empty() { agent.task = item["content"].as_array().into_iter().flatten().filter_map(|p| p["text"].as_str()).collect::<Vec<_>>().join("\n"); }
        return;
    }
    if matches!(kind, "subAgentActivity" | "collabAgentToolCall") { return; }
    let exists = agent.steps.iter().any(|step| step.id == id);
    // A disk snapshot must not overwrite text already received from the live stream.
    if history && exists { return; }
    let (step_kind, title, detail, output) = agent_item_display(item);
    let final_answer = kind == "agentMessage" && item["phase"] == "final_answer";
    if final_answer { agent.answer = limited(&detail); }
    let step = item_step(agent, &id);
    step.kind = step_kind.into();
    step.title = title;
    if !detail.is_empty() { step.detail = limited(&detail); }
    if !output.is_empty() { step.output = limited(&output); }
    step.truncated |= detail.len() > MAX_TEXT || output.len() > MAX_TEXT;
    step.status = if completed { "completed" } else { "running" }.into();
    if item["status"] == "failed" || item["status"] == "declined" { step.status = "failed".into(); }
    if kind == "commandExecution" && item["exitCode"].as_i64().is_some_and(|code| code != 0) { step.status = "failed".into(); }
    if final_answer { step.title = "最终回答".into(); }
}

fn merge_history(agent: &mut ChatAgent, thread: &Value) {
    metadata(agent, thread);
    agent.history_error.clear();
    let had_live = !agent.steps.is_empty();
    let live_steps = std::mem::take(&mut agent.steps);
    for turn in thread["turns"].as_array().into_iter().flatten() {
        for item in turn["items"].as_array().into_iter().flatten() { apply_item(agent, item, turn["status"] != "inProgress", true); }
        if !had_live {
            agent.status = status(&turn["status"]).into();
            agent.started_at = turn["startedAt"].as_i64().map(|at| at * 1000).or(agent.started_at);
            agent.completed_at = turn["completedAt"].as_i64().map(|at| at * 1000);
            agent.error = text(&turn["error"], "message");
        }
    }
    let mut seen = HashSet::new();
    for step in &mut agent.steps {
        seen.insert(step.id.clone());
        if let Some(live) = live_steps.iter().find(|live| live.id == step.id) { *step = live.clone(); }
    }
    for step in live_steps { if !seen.contains(&step.id) { agent.steps.push(step); } }
    let excess = agent.steps.len().saturating_sub(MAX_ITEMS);
    agent.steps.drain(..excess);
}

fn collect_model_pages(mut request: impl FnMut(Option<&str>) -> anyhow::Result<Value>) -> anyhow::Result<Value> {
    let mut data = Vec::new();
    let mut cursor: Option<String> = None;
    let mut seen = HashSet::new();
    for _ in 0..20 {
        let page = request(cursor.as_deref())?;
        let entries = page["data"].as_array().ok_or_else(|| anyhow::anyhow!("model/list 缺少数据"))?;
        data.extend(entries.iter().cloned());
        let Some(next) = page["nextCursor"].as_str().filter(|s| !s.is_empty()) else { return Ok(json!({"data":data})); };
        anyhow::ensure!(seen.insert(next.to_owned()), "model/list 游标重复");
        cursor = Some(next.to_owned());
    }
    anyhow::bail!("model/list 超过 20 页，目录不完整")
}

struct Reader { socket: WebSocket<TcpStream>, next_id: u64 }
impl Reader {
    fn connect(upstream: SocketAddr) -> anyhow::Result<Self> {
        let stream = TcpStream::connect_timeout(&upstream, Duration::from_secs(2))?;
        stream.set_read_timeout(Some(Duration::from_secs(2)))?;
        stream.set_write_timeout(Some(Duration::from_secs(2)))?;
        let (socket, _) = tungstenite::client::client_with_config(
            format!("ws://{upstream}"), stream,
            Some(crate::codex_protocol_bridge::websocket_config()),
        )?;
        let mut client = Self { socket, next_id: 0 };
        client.request("initialize", json!({"clientInfo":{"name":"superhigh_agent_view","version":env!("CARGO_PKG_VERSION")},"capabilities":{"experimentalApi":true}}))?;
        client.socket.send(Message::Text(json!({"method":"initialized","params":{}}).to_string().into()))?;
        Ok(client)
    }
    fn request(&mut self, method: &str, params: Value) -> anyhow::Result<Value> {
        anyhow::ensure!(matches!(method, "initialize" | "thread/list" | "thread/loaded/list" | "thread/read" | "thread/turns/list" | "model/list"), "unsupported observer request");
        self.next_id += 1;
        let id = self.next_id;
        self.socket.send(Message::Text(json!({"id":id,"method":method,"params":params}).to_string().into()))?;
        let deadline = Instant::now() + Duration::from_secs(4);
        while Instant::now() < deadline {
            if let Message::Text(raw) = self.socket.read()? {
                let message: Value = serde_json::from_str(&raw)?;
                if message["id"].as_u64() != Some(id) || message.get("method").is_some() { continue; }
                if let Some(error) = message.get("error") { anyhow::bail!("{}", text(error, "message")); }
                return Ok(message["result"].clone());
            }
        }
        anyhow::bail!("子 Agent 记录查询超时")
    }
}

/// A resumed foreground thread can have been created in a different directory.
/// If a legacy host recorded a title thread, fall back to its unique workspace match.
pub(crate) fn foreground_thread(upstream: SocketAddr, cwd: &std::path::Path, native: Option<&str>) -> anyhow::Result<Option<(String, String)>> {
    let mut client = Reader::connect(upstream)?;
    find_foreground_thread(cwd, native, |method, params| client.request(method, params))
}

fn find_foreground_thread(
    cwd: &std::path::Path,
    native: Option<&str>,
    mut request: impl FnMut(&str, Value) -> anyhow::Result<Value>,
) -> anyhow::Result<Option<(String, String)>> {
    if let Some(native) = native {
        if let Ok(result) = request("thread/read", json!({"threadId":native,"includeTurns":false})) {
            let thread = &result["thread"];
            if thread["id"].as_str() == Some(native) && is_foreground_thread(thread) {
                return Ok(thread_log_path(thread).map(|path| (native.to_owned(), path.to_owned())));
            }
        }
    }
    let mut cursor = Value::Null;
    let mut cursors = HashSet::new();
    let mut foreground = None;
    loop {
        let page = request("thread/loaded/list", json!({"cursor":cursor,"limit":100}))?;
        for id in page["data"].as_array().into_iter().flatten().filter_map(Value::as_str) {
            let result = request("thread/read", json!({"threadId":id,"includeTurns":false}))?;
            let thread = &result["thread"];
            if !foreground_candidate(thread, cwd) { continue; }
            let Some(path) = thread_log_path(thread) else { continue };
            if foreground.is_some() { return Ok(None); }
            foreground = Some((id.to_owned(), path.to_owned()));
        }
        cursor = page["nextCursor"].clone();
        if cursor.is_null() { return Ok(foreground); }
        anyhow::ensure!(cursors.insert(cursor.to_string()), "Codex loaded-thread cursor repeated");
    }
}

fn thread_log_path(thread: &Value) -> Option<&str> {
    thread["path"].as_str().filter(|path| std::path::Path::new(path).is_file())
}

fn is_foreground_thread(thread: &Value) -> bool {
    thread["threadSource"].as_str().is_none_or(|source| source == "user")
        && thread["parentThreadId"].as_str().is_none()
        && thread["ephemeral"] != true
        && thread["source"].get("subAgent").is_none()
}

fn foreground_candidate(thread: &Value, cwd: &std::path::Path) -> bool {
    let normalize = |path: &std::path::Path| path.to_string_lossy().replace('\\', "/").trim_end_matches('/').to_lowercase();
    is_foreground_thread(thread) && thread["cwd"].as_str().is_some_and(|path| normalize(std::path::Path::new(path)) == normalize(cwd))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn recovery_prefers_the_resumed_native_id_across_workspaces() {
        let log = tempfile::NamedTempFile::new().unwrap();
        let workspace = std::path::Path::new("C:/terminal");
        let thread = json!({"id":"resumed","cwd":"D:/original","threadSource":"user","path":log.path()});
        let recovered = find_foreground_thread(workspace, Some("resumed"), |method, params| {
            assert_eq!(method, "thread/read");
            assert_eq!(params["threadId"], "resumed");
            assert_eq!(params["includeTurns"], false);
            Ok(json!({"thread":thread}))
        }).unwrap();
        assert_eq!(recovered, Some(("resumed".into(), log.path().to_string_lossy().into_owned())));

        let filtered = find_foreground_thread(workspace, None, |method, _| {
            Ok(if method == "thread/loaded/list" { json!({"data":["resumed"]}) } else { json!({"thread":thread}) })
        }).unwrap();
        assert!(filtered.is_none());
    }

    #[test]
    fn recovery_rejects_title_child_and_other_workspace_threads() {
        let cwd = std::path::Path::new("C:/work");
        assert!(foreground_candidate(&json!({"cwd":"c:\\work","threadSource":"user","source":"vscode"}), cwd));
        for thread in [
            json!({"cwd":"C:/work","threadSource":"thread_title"}),
            json!({"cwd":"C:/work","parentThreadId":"main"}),
            json!({"cwd":"C:/work","source":{"subAgent":{}}}),
            json!({"cwd":"C:/other","threadSource":"user"}),
        ] { assert!(!foreground_candidate(&thread, cwd)); }
    }

    fn observe(view: &CodexAgents, connection: u64, method: &str, params: Value) {
        view.observe(&json!({"connection":connection,"direction":"server","message":{"method":method,"params":params}}));
    }
    fn view() -> Arc<CodexAgents> { Arc::new(CodexAgents::new("127.0.0.1:1".parse().unwrap())) }

    #[test]
    fn subagent_transcript_reads_native_items_without_opening_another_turn() {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let view = CodexAgents::new(listener.local_addr().unwrap());
        view.restore_links("parent", &[json!({"id":"child","turnId":"parent-turn"})]);
        assert!(view.subagent_transcript("unrelated", "child", 40).is_err());

        let server = std::thread::spawn(move || {
            let (stream, _) = listener.accept().unwrap();
            stream.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
            let mut socket = tungstenite::accept(stream).unwrap();
            for method in ["initialize", "initialized", "thread/read", "thread/turns/list"] {
                let Message::Text(raw) = socket.read().unwrap() else { panic!("expected native request") };
                let request: Value = serde_json::from_str(&raw).unwrap();
                assert_eq!(request["method"], method);
                if method == "initialized" { continue; }
                let result = match method {
                    "initialize" => json!({}),
                    "thread/read" => {
                        assert_eq!(request["params"], json!({"threadId":"child","includeTurns":false}));
                        json!({"thread":{"id":"child","cwd":"D:/worktree"}})
                    }
                    _ => {
                        assert_eq!(request["params"]["threadId"], "child");
                        assert_eq!(request["params"]["itemsView"], "full");
                        json!({"data":[{"id":"child-turn","startedAt":1,"status":"completed","items":[
                            {"id":"prompt","type":"userMessage","content":[{"type":"text","text":"Inspect the code"}]},
                            {"id":"cmd","type":"commandExecution","command":"git status","aggregatedOutput":"clean","status":"completed"},
                            {"id":"reply","type":"agentMessage","phase":"final_answer","text":"Child result"}
                        ]}]})
                    }
                };
                socket.send(Message::Text(json!({"id":request["id"],"result":result}).to_string().into())).unwrap();
            }
        });
        let transcript = serde_json::to_value(view.subagent_transcript("parent", "child", 40).unwrap()).unwrap();
        server.join().unwrap();
        assert_eq!(transcript["cwd"], "D:/worktree");
        assert_eq!(transcript["running"], false);
        assert_eq!(transcript["turns"][0]["prompt"], "Inspect the code");
        assert_eq!(transcript["turns"][0]["steps"][0]["output"], "clean");
        assert_eq!(transcript["turns"][0]["answer"], "Child result");
        assert!(view.live_turn("parent").is_none());
    }

    #[test]
    fn side_fork_boundary_binds_child_messages_without_replacing_main() {
        let view = view();
        let exchange = |id, method, params, result| {
            view.observe(&json!({"connection":1,"direction":"client","message":{"id":id,"method":method,"params":params}}));
            view.observe(&json!({"connection":1,"direction":"server","message":{"id":id,"result":result}}));
        };
        exchange(1, "thread/start", json!({}), json!({"thread":{"id":"main","status":{"type":"idle"}}}));
        exchange(2, "thread/fork", codex_side::fork_params("main"), json!({"thread":{
            "id":"side","forkedFromId":"main","threadSource":codex_side::SOURCE,"name":"Inherited","status":{"type":"idle"}
        }}));
        assert!(view.side_runtime("main", "side", 1).is_err());
        exchange(3, "thread/inject_items", codex_side::boundary_params("side"), json!({}));
        assert_eq!(view.foreground_connection("main"), Some(1));
        assert_eq!(view.foreground_connection("side"), None);
        assert!(view.side_runtime("unrelated", "side", 1).is_err());
        observe(&view, 1, "item/completed", json!({"threadId":"side", "turnId":"side-turn",
            "item":{"id":"question","type":"userMessage","content":[{"type":"text","text":"Child question"}]}}));
        observe(&view, 1, "item/agentMessage/delta", json!({"threadId":"side","turnId":"side-turn","itemId":"answer","delta":"Child answer"}));
        assert!(view.live_turn("main").is_none());
        assert_eq!(view.state.lock().unwrap().side_chats["side"].title, "Child question");
        assert_eq!(view.live_turn("side").unwrap().messages[0].text, "Child answer");
    }
    #[test]
    fn model_pages_follow_cursor_and_reject_incomplete() {
        let mut calls = 0;
        let result = collect_model_pages(|cursor| { calls += 1; Ok(if cursor.is_none() { json!({"data":[1],"nextCursor":"next"}) } else { json!({"data":[2],"nextCursor":null}) }) }).unwrap();
        assert_eq!(result["data"], json!([1,2]));
        assert_eq!(calls, 2);
        assert!(collect_model_pages(|_| Ok(json!({"data":[],"nextCursor":"repeat"}))).is_err());
    }
    #[test]
    fn model_uses_live_configuration_before_a_turn_and_keeps_threads_separate() {
        let view = view();
        view.observe(&json!({"connection":1,"direction":"client","message":{"id":1,"method":"config/read"}}));
        view.observe(&json!({"connection":2,"direction":"server","message":{"id":1,"result":{"config":{"model":"wrong"}}}}));
        assert_eq!(view.model(None), "");
        view.observe(&json!({"connection":1,"direction":"server","message":{"id":1,"result":{"config":{"model":"gpt-6.1-sol","model_reasoning_effort":"high"}}}}));
        assert_eq!(view.model(None), "gpt-6.1-sol high");
        view.observe(&json!({"connection":1,"direction":"server","message":{"id":2,"result":{"thread":{"id":"root"},"model":"gpt-6-astra","reasoningEffort":"medium"}}}));
        view.observe(&json!({"connection":1,"direction":"server","message":{"id":3,"result":{"thread":{"id":"title"},"model":"gpt-6-luna","reasoningEffort":"low"}}}));
        assert_eq!(view.model(Some("root")), "gpt-6-astra medium");
        view.observe(&json!({"connection":1,"direction":"client","message":{"id":4,"method":"config/batchWrite","params":{"edits":[{"keyPath":"model","value":"gpt-6.1-sol"},{"keyPath":"model_reasoning_effort","value":"medium"}]}}}));
        view.observe(&json!({"connection":1,"direction":"server","message":{"id":4,"result":{}}}));
        assert_eq!(view.model(Some("root")), "gpt-6.1-sol medium");
        view.observe(&json!({"connection":1,"direction":"client","message":{"id":5,"method":"config/value/write","params":{"keyPath":"model_reasoning_effort","value":"low"}}}));
        view.observe(&json!({"connection":1,"direction":"server","message":{"id":5,"error":{"message":"write failed"}}}));
        assert_eq!(view.model(Some("root")), "gpt-6.1-sol medium");
    }
    #[test]
    fn native_settings_confirm_speed_and_model_without_crossing_threads() {
        let view = view();
        observe(&view, 1, "thread/settings/updated", json!({"threadId":"root","threadSettings":{"model":"new-model","effort":"high","serviceTier":"priority"}}));
        observe(&view, 2, "thread/settings/updated", json!({"threadId":"child","threadSettings":{"model":"child-model","effort":"low","serviceTier":"default"}}));
        assert_eq!(view.model(Some("root")), "new-model high");
        assert_eq!(view.service_tier(Some("root")).as_deref(), Some("priority"));
        assert_eq!(view.service_tier(Some("child")).as_deref(), Some("default"));
        assert_eq!(view.settings_revision(Some("root")), 1);
        observe(&view, 2, "thread/settings/updated", json!({"threadId":"root","threadSettings":{"model":"new-model","effort":"medium","serviceTier":null}}));
        assert_eq!(view.model(Some("root")), "new-model medium");
        assert_eq!(view.service_tier(Some("root")), None);
        assert_eq!(view.settings_revision(Some("root")), 2);
        assert_eq!(view.settings_revision(Some("child")), 1);
    }
    fn spawn(view: &CodexAgents, parent: &str, child: &str, call: &str) {
        observe(view, 1, "item/completed", json!({"threadId":parent,"turnId":"main-turn","item":{"type":"subAgentActivity","kind":"started","id":call,"agentThreadId":child,"agentPath":format!("/root/{child}"),"model":"gpt-6.1-sol"}}));
    }

    #[test]
    fn root_messages_stream_before_disk_flush_and_keep_phase_and_turn_identity() {
        let view = view();
        observe(&view, 1, "turn/started", json!({"threadId":"root","turn":{"id":"t"}}));
        observe(&view, 1, "item/started", json!({"threadId":"root","turnId":"t","item":{"id":"progress","type":"agentMessage","text":""}}));
        for connection in [1, 2] {
            observe(&view, connection, "item/agentMessage/delta", json!({"threadId":"root","turnId":"t","itemId":"progress","delta":"检查中"}));
        }
        assert_eq!(view.live_turn("root").unwrap().messages[0].text, "检查中");
        observe(&view, 1, "item/completed", json!({"threadId":"root","turnId":"t","item":{"id":"progress","type":"agentMessage","phase":"commentary","text":"检查中"}}));
        assert!(view.live_turn("root").unwrap().active_message.is_none());
        observe(&view, 1, "item/started", json!({"threadId":"root","turnId":"t","item":{"id":"reply","type":"agentMessage","phase":"final_answer","text":""}}));
        let long_text = "正文".repeat(40_000);
        observe(&view, 1, "item/agentMessage/delta", json!({"threadId":"root","turnId":"t","itemId":"reply","delta":long_text}));
        let live = view.live_turn("root").unwrap();
        assert!(live.completed_at.is_none());
        assert_eq!(live.messages[1].text, long_text, "main replies must not use the 64K child preview limit");
        assert_eq!(live.active_message.as_deref(), Some("reply"));
        assert!(view.live_turn("other").is_none());
        observe(&view, 1, "turn/completed", json!({"threadId":"root","turn":{"id":"t","status":"completed"}}));
        assert!(view.live_turn("root").unwrap().completed_at.is_some());
        observe(&view, 1, "turn/started", json!({"threadId":"root","turn":{"id":"next"}}));
        observe(&view, 1, "item/agentMessage/delta", json!({"threadId":"root","turnId":"t","itemId":"reply","delta":"stale"}));
        assert!(view.live_turn("root").unwrap().messages.is_empty());
    }

    #[test]
    fn native_receipts_and_repeated_start_survive_rapid_unflushed_turns() {
        let view = view();
        observe(&view, 1, "turn/started", json!({"threadId":"root","turn":{"id":"first"}}));
        observe(&view, 1, "item/started", json!({"threadId":"root","turnId":"first","item":{"id":"user","type":"userMessage","content":[{"type":"text","text":"hello"}]}}));
        observe(&view, 1, "item/agentMessage/delta", json!({"threadId":"root","turnId":"first","itemId":"answer","delta":"live reply"}));
        observe(&view, 1, "turn/started", json!({"threadId":"root","turn":{"id":"first"}}));
        let first = view.live_turn("root").unwrap();
        assert!(first.started_at > 0);
        assert_eq!(first.user_messages[0].text, "hello");
        assert_eq!(first.messages[0].text, "live reply");
        observe(&view, 1, "turn/completed", json!({"threadId":"root","turn":{"id":"first","status":"completed"}}));
        observe(&view, 1, "turn/started", json!({"threadId":"root","turn":{"id":"second"}}));
        assert_eq!(view.recent_turns("root")[0].id, "first");
        assert!(view.recent_turns("root")[0].completed_at.is_some());
        assert!(view.recent_turns("unrelated").is_empty());
        observe(&view, 1, "turn/started", json!({"threadId":"root","turn":{"id":"first"}}));
        observe(&view, 1, "item/agentMessage/delta", json!({"threadId":"root","turnId":"first","itemId":"answer","delta":" late"}));
        assert_eq!(view.live_turn("root").unwrap().id, "second");
        assert_eq!(view.recent_turns("root")[0].messages[0].text, "live reply late");
    }

    #[test]
    fn new_native_user_item_recovers_a_missed_start_and_keeps_client_identity() {
        let view = CodexAgents::new("127.0.0.1:9".parse().unwrap());
        observe(&view, 1, "turn/started", json!({"threadId":"root","turn":{"id":"old"}}));
        observe(&view, 1, "item/completed", json!({"threadId":"root","turnId":"new","item":{
            "type":"userMessage","id":"item","clientId":"client","content":[{"type":"text","text":"one\ntwo"}]
        }}));
        observe(&view, 1, "turn/completed", json!({"threadId":"root","turn":{"id":"old","status":"completed"}}));
        let live = view.live_turn("root").unwrap();
        assert_eq!(live.id, "new");
        assert_eq!(live.user_messages[0].client_id.as_deref(), Some("client"));
        assert_eq!(view.runtime("root").status, "running");
        observe(&view, 1, "thread/reverted", json!({"threadId":"root"}));
        assert!(view.live_turn("root").is_none());
        assert!(view.recent_turns("root").is_empty());
    }

    #[test]
    fn new_execution_demotes_a_streamed_answer_but_late_tool_results_do_not() {
        let view = view();
        observe(&view, 1, "item/started", json!({"threadId":"root","turnId":"t","item":{"id":"tool","type":"commandExecution"}}));
        observe(&view, 1, "item/agentMessage/delta", json!({"threadId":"root","turnId":"t","itemId":"reply","delta":"stage"}));
        observe(&view, 1, "item/completed", json!({"threadId":"root","turnId":"t","item":{"id":"tool","type":"commandExecution"}}));
        assert_eq!(view.live_turn("root").unwrap().active_message.as_deref(), Some("reply"));
        observe(&view, 1, "item/started", json!({"threadId":"root","turnId":"t","item":{"id":"next-tool","type":"commandExecution"}}));
        assert!(view.live_turn("root").unwrap().active_message.is_none());
    }

    #[test]
    fn child_output_is_deduplicated_and_completed_item_repairs_missing_deltas() {
        let view = view();
        spawn(&view, "root", "child", "spawn");
        observe(&view, 1, "item/started", json!({"threadId":"child","item":{"type":"commandExecution","id":"cmd","command":"echo hello"}}));
        for connection in [1, 2] {
            observe(&view, connection, "item/commandExecution/outputDelta", json!({"threadId":"child","itemId":"cmd","delta":"hello"}));
        }
        assert_eq!(view.state.lock().unwrap().agents["child"].steps[0].output, "hello");
        observe(&view, 1, "item/completed", json!({"threadId":"child","item":{"type":"commandExecution","id":"cmd","command":"echo hello","aggregatedOutput":"hello world","exitCode":0}}));
        observe(&view, 1, "turn/completed", json!({"threadId":"child","turn":{"status":"completed"}}));
        observe(&view, 1, "thread/status/changed", json!({"threadId":"child","status":{"type":"idle"}}));
        let state = view.state.lock().unwrap();
        assert_eq!(state.agents["child"].steps.len(), 1);
        assert_eq!(state.agents["child"].steps[0].output, "hello world");
        assert_eq!(state.agents["child"].status, "completed");
        assert!(descendant(&state, "child", "root"));
        assert!(!descendant(&state, "child", "other-root"));
    }

    #[test]
    fn nested_agent_stays_in_its_tree_when_sibling_sends_input() {
        let view = view();
        spawn(&view, "root", "a", "a-call");
        spawn(&view, "a", "b", "b-call");
        observe(&view, 1, "item/completed", json!({"threadId":"sibling","turnId":"other-turn","item":{"type":"subAgentActivity","kind":"interacted","id":"send","agentThreadId":"b","agentPath":"/root/a/b"}}));
        let mut state = view.state.lock().unwrap();
        state.refreshed.insert("root".into(), Instant::now());
        drop(state);
        let (agents, error) = view.read("root", &HashMap::new());
        assert!(error.is_none());
        assert_eq!(agents.len(), 2);
        let child = agents.iter().find(|a| a.id == "b").unwrap();
        assert_eq!(child.parent_id, "a");
        assert_eq!(child.parent_turn_id, "main-turn");
    }

    #[test]
    fn restored_history_does_not_replace_in_progress_live_text() {
        let mut agent = ChatAgent::default();
        apply_item(&mut agent, &json!({"id":"live","type":"agentMessage","text":"new text"}), false, false);
        merge_history(&mut agent, &json!({"id":"child","parentThreadId":"root","turns":[{"status":"inProgress","items":[{"id":"old","type":"commandExecution","command":"ls","aggregatedOutput":"file"},{"id":"live","type":"agentMessage","text":"old text"}]}]}));
        assert_eq!(agent.steps.iter().find(|s| s.id == "live").unwrap().detail, "new text");
        assert_eq!(agent.steps.iter().find(|s| s.id == "old").unwrap().output, "file");
        assert_eq!(agent.parent_id, "root");
    }

    #[test]
    fn disconnect_allows_new_connection_and_failed_tools_keep_their_output() {
        let view = view();
        spawn(&view, "root", "child", "call");
        observe(&view, 1, "turn/started", json!({"threadId":"child"}));
        view.observe(&json!({"connection":1,"direction":"closed"}));
        observe(&view, 2, "item/completed", json!({"threadId":"child","item":{"id":"bad","type":"commandExecution","command":"bad","aggregatedOutput":"error","exitCode":1}}));
        let state = view.state.lock().unwrap();
        assert_eq!(state.agents["child"].steps[0].status, "failed");
        assert_eq!(state.agents["child"].steps[0].output, "error");
    }
}
