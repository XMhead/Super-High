//! Chat mode reads the CLI's native log: tool calls become thinking steps, the final message the answer.
use std::{borrow::Borrow, collections::HashMap, fs::File, io::{Read, Seek, SeekFrom}, path::Path, sync::{Arc, Mutex}, time::{SystemTime, Instant}};
use serde::Serialize;
use serde_json::Value;
use superhigh_desktop_status::pricing::ModelPricing;

const MAX_TURNS: usize = 40;
const MAX_DETAIL: usize = 400;

#[derive(Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatTranscript {
    pub source: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub native_turn_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) codex_runtime: Option<crate::codex_agents::CodexRuntime>,
    pub model: String,
    pub turns: Vec<ChatTurn>,
    pub agents: Vec<crate::codex_agents::ChatAgent>,
    pub agent_error: Option<String>,
    #[serde(skip)]
    pub agent_calls: HashMap<String, Value>,
    #[serde(skip)]
    pub agent_links: Vec<Value>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SubagentTranscript {
    #[serde(flatten)]
    transcript: ChatTranscript,
    cwd: Option<String>,
    has_more: bool,
    running: bool,
}

impl SubagentTranscript {
    pub(crate) fn new(mut transcript: ChatTranscript, cwd: Option<String>, limit: usize, has_more: bool, running: bool) -> Self {
        let excess = transcript.turns.len().saturating_sub(limit);
        transcript.turns.drain(..excess);
        Self { transcript, cwd, has_more: has_more || excess > 0, running }
    }
}

#[derive(Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatTurn {
    pub id: String,
    #[serde(skip)]
    fingerprint: String,
    pub prompt: String,
    /// Native receipts, including messages steered into an already running turn.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub user_messages: Vec<ChatUserMessage>,
    pub started_at: i64,
    pub steps: Vec<ChatStep>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub changes: Vec<crate::chat_edits::PatchFile>,
    pub answer: String,
    #[serde(skip)]
    answer_at: Option<i64>,
    #[serde(skip)]
    phased_messages: bool,
    pub completed_at: Option<i64>,
    pub duration_ms: Option<i64>,
    pub interrupted: bool,
    pub usage: Option<ChatUsage>,
}

#[derive(Clone, Default, Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ChatUsage {
    pub input_tokens: Option<u64>,
    pub output_tokens: Option<u64>,
    pub cache_read_tokens: Option<u64>,
    pub cache_write_tokens: Option<u64>,
    pub cost_usd: Option<f64>,
    pub cost_estimated: bool,
    #[serde(skip)]
    cost_incomplete: bool,
}

impl ChatUsage {
    fn from_native(value: &Value, inclusive_input: bool) -> Option<Self> {
        let field = |names: &[&str]| names.iter().find_map(|name| value.get(*name).and_then(Value::as_u64));
        let cache_read = field(&["cache_read_input_tokens", "cached_input_tokens", "cacheReadTokens"]).or_else(|| value.pointer("/cache/read").and_then(Value::as_u64));
        let cache_write = field(&["cache_creation_input_tokens", "cacheWriteTokens"]).or_else(|| value.pointer("/cache/write").and_then(Value::as_u64));
        let mut input = field(&["input_tokens", "inputTokens", "input"]);
        if inclusive_input { input = input.map(|n| n.saturating_sub(cache_read.unwrap_or(0))); }
        let output = field(&["output_tokens", "outputTokens", "output"]);
        let cost = ["cost", "cost_usd", "total_cost_usd", "totalCostUsd"].iter().find_map(|name| value.get(*name).and_then(Value::as_f64)).filter(|v| v.is_finite() && *v >= 0.0);
        if input.is_none() && output.is_none() && cache_read.is_none() && cache_write.is_none() && cost.is_none() { return None; }
        Some(Self { input_tokens: input, output_tokens: output, cache_read_tokens: cache_read, cache_write_tokens: cache_write, cost_usd: cost, ..Default::default() })
    }

    fn estimate(mut self, prices: &ModelPricing, model: &str) -> Self {
        if self.cost_usd.is_none() {
            if let (Some(input), Some(output)) = (self.input_tokens, self.output_tokens) {
                self.cost_usd = prices.estimate(model, [input, output, self.cache_read_tokens.unwrap_or(0), self.cache_write_tokens.unwrap_or(0)]);
                self.cost_estimated = self.cost_usd.is_some();
            }
        }
        self
    }

    fn add(&mut self, other: &Self) {
        fn add(a: &mut Option<u64>, b: Option<u64>) { if let Some(b) = b { *a = Some(a.unwrap_or(0).saturating_add(b)); } }
        add(&mut self.input_tokens, other.input_tokens);
        add(&mut self.output_tokens, other.output_tokens);
        add(&mut self.cache_read_tokens, other.cache_read_tokens);
        add(&mut self.cache_write_tokens, other.cache_write_tokens);
        self.cost_incomplete |= other.cost_usd.is_none() || other.cost_incomplete;
        self.cost_estimated |= other.cost_estimated;
        self.cost_usd = if self.cost_incomplete { None } else { Some(self.cost_usd.unwrap_or(0.0) + other.cost_usd.unwrap_or(0.0)) };
    }
}

fn add_usage(turn: &mut ChatTurn, usage: Option<ChatUsage>) {
    if let Some(usage) = usage { turn.usage.get_or_insert_with(ChatUsage::default).add(&usage); }
}

#[derive(Clone, Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatUserMessage {
    pub id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub client_id: Option<String>,
    pub text: String,
    pub at: i64,
}

#[derive(Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatStep {
    /// `think` reasoning, `tool` a call, `text` interim assistant text, `user` a mid-turn message.
    pub kind: &'static str,
    pub title: String,
    pub detail: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub output: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    call_id: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub input: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub input_ref: Option<crate::cli_chat_content::ContentRef>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub output_ref: Option<crate::cli_chat_content::ContentRef>,
    pub output_lines: usize,
    pub input_truncated: bool,
    pub output_truncated: bool,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub status: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub tool_kind: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub agent_thread_id: Option<String>,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub cwd: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub exit_code: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub duration_ms: Option<i64>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub changes: Vec<crate::chat_edits::PatchFile>,
    #[serde(skip)]
    started_at: i64,
    #[serde(skip)]
    native: bool,
    #[serde(skip)]
    covered: bool,
}

type Stamp = Option<(SystemTime, u64)>;

struct CachedChat {
    stamp: Stamp,
    created: Option<SystemTime>,
    start: u64,
    end: u64,
    pending: Vec<u8>,
    records: Vec<Value>,
    anchor: Vec<u8>,
    head: Vec<u8>,
    transcript: ChatTranscript,
    limit: usize,
    bytes: usize,
    accessed: Instant,
}

/// Reuse native history readers for providers whose storage is not Claude/Codex JSONL.
pub(crate) fn read_native_chat(workspace: &Path, source: &str, completed_at: Option<i64>) -> anyhow::Result<ChatTranscript> {
    let mut detail = crate::cli_conversations::read_workspace_conversation(workspace, source)?;
    // Some Grok/Kimi versions omit per-message timestamps. Keep a stable first-observed
    // start time instead of displaying a duration measured from the Unix epoch.
    static OBSERVED: std::sync::OnceLock<Mutex<HashMap<String, HashMap<String, i64>>>> = std::sync::OnceLock::new();
    let mut observed = OBSERVED.get_or_init(Default::default).lock().unwrap();
    if observed.len() > 32 { observed.clear(); }
    let times = observed.entry(source.to_owned()).or_default();
    let last_user = detail.messages.iter().rposition(|message| message.role == "user");
    let has_answer = last_user.is_some_and(|index| detail.messages[index + 1..].iter().any(|message| message.role == "assistant"));
    for message in &mut detail.messages {
        if message.role != "user" || time::OffsetDateTime::parse(&message.timestamp, &time::format_description::well_known::Rfc3339).is_ok() { continue; }
        let at = *times.entry(message.id.clone()).or_insert_with(|| {
            completed_at.filter(|_| has_answer).unwrap_or_else(|| crate::cli_completion::unix_millis(SystemTime::now()))
        });
        message.timestamp = time::OffsetDateTime::from_unix_timestamp_nanos(i128::from(at) * 1_000_000)?
            .format(&time::format_description::well_known::Rfc3339)?;
    }
    let ids: std::collections::HashSet<&str> = detail.messages.iter().map(|message| message.id.as_str()).collect();
    times.retain(|id, _| ids.contains(id.as_str()));
    drop(observed);
    Ok(from_native_messages(detail.messages, completed_at))
}

fn from_native_messages(messages: Vec<crate::models::CliNativeConversationMessage>, completed_at: Option<i64>) -> ChatTranscript {
    let mut transcript = ChatTranscript::default();
    for message in messages {
        let at = time::OffsetDateTime::parse(&message.timestamp, &time::format_description::well_known::Rfc3339)
            .ok().map(|at| (at.unix_timestamp_nanos() / 1_000_000) as i64).unwrap_or_default();
        if message.role == "user" {
            if let Some(turn) = transcript.turns.last_mut() {
                turn.completed_at = Some(at);
                turn.duration_ms = Some(at - turn.started_at).filter(|ms| *ms >= 0);
            }
            transcript.turns.push(ChatTurn { id: message.id, prompt: message.content, started_at: at, ..Default::default() });
        } else if message.role == "assistant" {
            if let Some(turn) = transcript.turns.last_mut() {
                if !turn.answer.is_empty() { turn.answer.push_str("\n\n"); }
                turn.answer.push_str(&message.content);
            }
        }
    }
    if let Some(turn) = transcript.turns.last_mut() {
        if let Some(at) = completed_at.filter(|at| *at >= turn.started_at && !turn.answer.is_empty()) {
            turn.completed_at = Some(at);
            turn.duration_ms = Some(at - turn.started_at);
        }
    }
    transcript
}

pub(crate) fn read_chat(provider: &str, source: &str) -> anyhow::Result<ChatTranscript> {
    let mut transcript = read_chat_window(provider, source, MAX_TURNS)?;
    let excess = transcript.turns.len().saturating_sub(MAX_TURNS);
    transcript.turns.drain(..excess);
    Ok(transcript)
}

/// Read backwards in growing blocks until there is one complete older turn.
/// The extra turn is a continuation marker; no fixed byte tail loses old history.
pub(crate) fn read_chat_window(provider: &str, source: &str, limit: usize) -> anyhow::Result<ChatTranscript> {
    read_chat_window_priced(provider, source, limit, &ModelPricing::load())
}

fn read_chat_window_priced(provider: &str, source: &str, limit: usize, prices: &ModelPricing) -> anyhow::Result<ChatTranscript> {
    type Entry = Arc<Mutex<Option<CachedChat>>>;
    static CACHE: std::sync::OnceLock<Mutex<HashMap<String, Entry>>> = std::sync::OnceLock::new();
    let key = format!("{provider}\n{source}\n{}", prices.revision());
    let entry = {
        let mut cache = CACHE.get_or_init(Default::default).lock().unwrap();
        if let Some(entry) = cache.get(&key) { Arc::clone(entry) } else {
        if cache.len() >= 8 {
            let oldest = cache.iter().filter(|(_, entry)| Arc::strong_count(entry) == 1)
                .filter_map(|(key, entry)| entry.try_lock().ok().map(|value| (key.clone(), value.as_ref().map(|cached| cached.accessed))))
                .min_by_key(|(_, accessed)| *accessed).map(|(key, _)| key);
            if let Some(oldest) = oldest { cache.remove(&oldest); }
        }
        let entry = Arc::new(Mutex::new(None));
        if cache.len() < 8 { cache.insert(key, Arc::clone(&entry)); }
        entry
        }
    };
    // Serialize readers for this file, never block another session's log on its parser.
    let mut slot = entry.lock().unwrap();
    let mut file = File::open(Path::new(source))?;
    let metadata = file.metadata()?;
    let stamp = metadata.modified().ok().map(|modified| (modified, metadata.len()));
    if let Some(cached) = slot.as_mut() {
        cached.accessed = Instant::now();
        let fits = limit <= cached.limit || cached.start == 0;
        if fits && cached.end == metadata.len() && stamp.is_some() && cached.stamp == stamp && cached.created == metadata.created().ok() {
            return Ok(chat_window(&cached.transcript, limit));
        }
        if fits && metadata.len() > cached.end && cached.created == metadata.created().ok()
            && log_bytes(&mut file, 0, cached.head.len() as u64)? == cached.head
            && log_bytes(&mut file, cached.end.saturating_sub(cached.anchor.len() as u64), cached.anchor.len() as u64)? == cached.anchor {
            let mut appended = log_bytes(&mut file, cached.end, metadata.len() - cached.end)?;
            let begin = cached.end.saturating_sub(cached.pending.len() as u64);
            cached.end += appended.len() as u64;
            let mut bytes = std::mem::take(&mut cached.pending);
            bytes.append(&mut appended);
            decode_log_lines(&bytes, begin, &mut cached.records, &mut cached.pending);
            cached.transcript = parse_log_records(provider, &cached.records, &cached.pending, cached.end, prices)?;
            cached.stamp = stamp;
            cached.anchor = log_bytes(&mut file, cached.end.saturating_sub(256), cached.end.min(256))?;
            cached.bytes = cached.end.saturating_sub(cached.start) as usize;
            cached.limit = cached.limit.max(limit);
            fingerprint_chat(&mut cached.transcript);
            let result = chat_window(&cached.transcript, limit);
            // A rare huge turn may exceed the normal cache budget; do not retain it forever.
            if cached.bytes > 12 * 1024 * 1024 { *slot = None; }
            return Ok(result);
        }
    }
    let mut size = 256 * 1024u64;
    let (start, end, records, pending, mut transcript) = loop {
        let offset = metadata.len().saturating_sub(size);
        let bytes = log_bytes(&mut file, offset, metadata.len() - offset)?;
        let skipped = if offset > 0 { bytes.iter().position(|byte| *byte == b'\n').map_or(bytes.len(), |index| index + 1) } else { 0 };
        let start = offset + skipped as u64;
        let end = offset + bytes.len() as u64;
        let (mut records, mut pending) = (Vec::new(), Vec::new());
        decode_log_lines(&bytes[skipped..], start, &mut records, &mut pending);
        let parsed = parse_log_records(provider, &records, &pending, end, prices)?;
        // The first parsed turn may begin mid-turn. Require another older turn.
        if offset == 0 || parsed.turns.len() > limit.saturating_add(1) { break (start, end, records, pending, parsed); }
        size = size.saturating_mul(2);
    };
    fingerprint_chat(&mut transcript);
    let result = chat_window(&transcript, limit);
    let bytes = end.saturating_sub(start) as usize;
    if bytes <= 12 * 1024 * 1024 {
        *slot = Some(CachedChat { stamp, created: metadata.created().ok(), start, end, records, pending,
            head: log_bytes(&mut file, 0, end.min(128))?, anchor: log_bytes(&mut file, end.saturating_sub(256), end.min(256))?,
            transcript, limit, bytes, accessed: Instant::now() });
    } else { *slot = None; }
    Ok(result)
}

fn chat_window(transcript: &ChatTranscript, limit: usize) -> ChatTranscript {
    let start = transcript.turns.len().saturating_sub(limit.saturating_add(1));
    ChatTranscript { turns: transcript.turns[start..].to_vec(), source: transcript.source.clone(),
        native_turn_id: transcript.native_turn_id.clone(), codex_runtime: transcript.codex_runtime.clone(),
        model: transcript.model.clone(), agents: transcript.agents.clone(),
        agent_error: transcript.agent_error.clone(), agent_calls: transcript.agent_calls.clone(), agent_links: transcript.agent_links.clone() }
}

fn fingerprint_chat(transcript: &mut ChatTranscript) {
    for turn in &mut transcript.turns { turn.fingerprint = turn_fingerprint(turn); }
}

fn log_bytes(file: &mut File, offset: u64, length: u64) -> std::io::Result<Vec<u8>> {
    file.seek(SeekFrom::Start(offset))?;
    let mut bytes = Vec::new();
    file.take(length).read_to_end(&mut bytes)?;
    #[cfg(test)]
    LOG_READ_BYTES.with(|total| total.set(total.get() + bytes.len()));
    Ok(bytes)
}

fn log_record(line: &[u8], offset: u64) -> Option<Value> {
    let mut value = serde_json::from_slice::<Value>(line).ok()?;
    if !value.is_object() { return None; }
    #[cfg(test)]
    LOG_DECODED.with(|total| total.set(total.get() + 1));
    value["_sh_offset"] = offset.into();
    value["_sh_length"] = (line.len() as u64).into();
    Some(value)
}

#[cfg(test)]
thread_local! {
    static LOG_READ_BYTES: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
    static LOG_DECODED: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
}

fn decode_log_lines(bytes: &[u8], mut offset: u64, records: &mut Vec<Value>, pending: &mut Vec<u8>) {
    for line in bytes.split_inclusive(|byte| *byte == b'\n') {
        if line.last() == Some(&b'\n') {
            if let Some(record) = log_record(line, offset) { records.push(record); }
        } else { pending.extend_from_slice(line); }
        offset += line.len() as u64;
    }
}

fn parse_log_records(provider: &str, records: &[Value], pending: &[u8], end: u64, prices: &ModelPricing) -> anyhow::Result<ChatTranscript> {
    // A valid EOF record without LF is visible, but not committed twice when LF arrives.
    let trailing = log_record(pending, end.saturating_sub(pending.len() as u64));
    let records = records.iter().chain(trailing.iter());
    Ok(match provider {
        "codex" => parse_codex_priced(records, false, prices),
        "claude" => parse_claude_priced(records, prices),
        _ => anyhow::bail!("{provider} 暂不支持聊天模式"),
    })
}

pub(crate) fn read_dsh_chat(path: &Path, limit: usize) -> anyhow::Result<ChatTranscript> {
    let prices = ModelPricing::load();
    let mut transcript = ChatTranscript::default();
    let mut seen = std::collections::HashSet::new();
    for record in crate::cli_conversations::dsh_records(path)? {
        if record["surfaceOp"]["op"] == "replace" { continue; }
        let (raw, role) = match record["type"].as_str() {
            Some("user/message") => (&record["data"], "user"),
            Some("assistant/message") => (&record["data"]["message"], "assistant"),
            Some("tool/result") => (&record["data"]["message"], "tool"),
            _ => continue,
        };
        if role == "user" && raw["source"]["kind"].as_str().is_some_and(|kind| kind != "user") { continue; }
        if let Some(id) = raw["id"].as_str() { if !seen.insert(id.to_owned()) { continue; } }
        let at = record["time"].as_i64().unwrap_or_default();
        if role == "user" {
            let prompt = texts(raw.get("content"));
            if !prompt.is_empty() { transcript.turns.push(ChatTurn { id: raw["id"].as_str().unwrap_or_default().to_owned(), prompt, started_at: at, ..Default::default() }); }
        } else if let Some(turn) = transcript.turns.last_mut() {
            if role == "tool" {
                let result = texts(raw.get("content"));
                turn.steps.push(step("tool", if raw["isError"] == true { "工具错误" } else { "工具结果" }, result));
            } else {
                if let Some(model) = raw.pointer("/source/model").and_then(Value::as_str) { transcript.model = model.to_owned(); }
                add_usage(turn, ChatUsage::from_native(&record["data"]["usage"], false).or_else(|| ChatUsage::from_native(&raw["usage"], false)).map(|usage| usage.estimate(&prices, &transcript.model)));
                for part in raw["content"].as_array().into_iter().flatten() {
                    match part["type"].as_str() {
                        Some("text") => { if let Some(text) = part["text"].as_str() { if !turn.answer.is_empty() { turn.answer.push_str("\n\n"); } turn.answer.push_str(text); } },
                        Some("thinking" | "reasoning") => turn.steps.push(step("think", "思考", part["text"].as_str().or_else(|| part["thinking"].as_str()).unwrap_or_default())),
                        Some("tool-call") => {
                            if !turn.answer.is_empty() { turn.steps.push(step("text", "过程", &turn.answer)); turn.answer.clear(); }
                            let args = &part["arguments"];
                            let detail = args.as_str().map(str::to_owned).unwrap_or_else(|| args.to_string());
                            turn.steps.push(step("tool", part["name"].as_str().unwrap_or("工具"), detail));
                        },
                        _ => {},
                    }
                }
                if at >= turn.started_at && !turn.answer.is_empty() { turn.completed_at = Some(at); turn.duration_ms = Some(at - turn.started_at); }
            }
        }
    }
    let excess = transcript.turns.len().saturating_sub(limit.saturating_add(1));
    transcript.turns.drain(..excess);
    Ok(transcript)
}

pub(crate) fn parse_opencode_chat(messages: Vec<crate::cli_conversations::OpenCodeChatMessage>, limit: usize) -> ChatTranscript {
    let mut transcript = ChatTranscript::default();
    for message in messages {
        if message.role == "user" {
            let prompt = message.parts.iter().filter(|p| p["type"] == "text").filter_map(|p| p["text"].as_str()).collect::<Vec<_>>().join("\n");
            if prompt.trim().is_empty() { continue; }
            if let Some(turn) = transcript.turns.last_mut().filter(|turn| turn.completed_at.is_none()) {
                turn.completed_at = Some(message.timestamp.max(turn.started_at));
                turn.duration_ms = Some(message.timestamp.saturating_sub(turn.started_at).max(0));
            }
            transcript.turns.push(ChatTurn { id: message.id, prompt, started_at: message.timestamp, ..Default::default() });
            continue;
        }
        let Some(turn) = transcript.turns.last_mut() else { continue };
        if message.role == "assistant" {
            let mut usage = ChatUsage::from_native(&message.usage["tokens"], false);
            if let Some(cost) = message.usage["cost"].as_f64().filter(|v| v.is_finite() && *v >= 0.0) { usage.get_or_insert_with(ChatUsage::default).cost_usd = Some(cost); }
            add_usage(turn, usage);
        }
        for part in message.parts {
            match part["type"].as_str() {
                Some("text") => if let Some(text) = part["text"].as_str().filter(|v| !v.trim().is_empty()) {
                    if !turn.answer.is_empty() { turn.answer.push_str("\n\n"); }
                    turn.answer.push_str(text);
                },
                Some("reasoning" | "thinking") => {
                    if !turn.answer.is_empty() { turn.steps.push(step("text", "说明", &turn.answer)); turn.answer.clear(); }
                    let text = part["text"].as_str().or_else(|| part["thinking"].as_str()).unwrap_or_default();
                    if !text.trim().is_empty() { turn.steps.push(step("think", "思考", text)); }
                },
                Some("tool") => {
                    if !turn.answer.is_empty() { turn.steps.push(step("text", "说明", &turn.answer)); turn.answer.clear(); }
                    let name = part["tool"].as_str().or_else(|| part["name"].as_str()).unwrap_or("工具");
                    let state = &part["state"];
                    let status = state["status"].as_str().unwrap_or_default();
                    let title = match status { "error" => format!("{name}（失败）"), "pending" | "running" => format!("{name}（进行中）"), _ => name.to_owned() };
                    let input = state.get("input").or_else(|| part.get("input")).unwrap_or(&Value::Null);
                    let detail = input.as_str().map(str::to_owned).unwrap_or_else(|| if input.is_null() { String::new() } else { input.to_string() });
                    let mut entry = step("tool", title, detail);
                    entry.call_id = part["callID"].as_str().or_else(|| part["id"].as_str()).unwrap_or_default().to_owned();
                    let output = if status == "error" { state["error"].as_str().filter(|s| !s.is_empty()).or_else(|| state["output"].as_str()) } else { state["output"].as_str() };
                    entry.output = clip(output.unwrap_or_default(), 16000);
                    turn.steps.push(entry);
                },
                _ => {},
            }
        }
        if message.timestamp >= turn.started_at { turn.completed_at = Some(message.timestamp); turn.duration_ms = Some(message.timestamp - turn.started_at); }
    }
    let excess = transcript.turns.len().saturating_sub(limit.saturating_add(1));
    transcript.turns.drain(..excess);
    transcript
}

pub(crate) fn opencode_live_transcript(messages: Vec<crate::cli_conversations::OpenCodeChatMessage>, limit: usize, completed_at: Option<i64>) -> ChatTranscript {
    let mut transcript = parse_opencode_chat(messages, limit);
    if let Some(turn) = transcript.turns.last_mut() {
        turn.completed_at = completed_at.filter(|at| *at >= turn.started_at);
        turn.duration_ms = turn.completed_at.map(|at| at - turn.started_at);
    }
    transcript
}

fn timestamp_ms(value: &Value) -> Option<i64> {
    let text = value.get("timestamp")?.as_str()?;
    let time = time::OffsetDateTime::parse(text, &time::format_description::well_known::Rfc3339).ok()?;
    Some((time.unix_timestamp_nanos() / 1_000_000) as i64)
}

fn clip(text: &str, limit: usize) -> String {
    let text = text.trim();
    let mut chars = text.chars();
    let clipped: String = chars.by_ref().take(limit).collect();
    if chars.next().is_some() { format!("{clipped}…") } else { clipped }
}

fn step(kind: &'static str, title: impl Into<String>, detail: impl AsRef<str>) -> ChatStep {
    ChatStep { kind, title: title.into(), detail: if kind == "text" { detail.as_ref().to_owned() } else { clip(detail.as_ref(), MAX_DETAIL) }, ..Default::default() }
}

fn agent_activity_step(item: &Value, thread_key: &str, path_key: &str) -> ChatStep {
    let title = match item["kind"].as_str() {
        Some("started") => "启动子 Agent",
        Some("completed") => "子 Agent 已完成",
        Some("interrupted") => "中断子 Agent",
        _ => "联系子 Agent",
    };
    let mut entry = step("tool", title, item[path_key].as_str().unwrap_or_default());
    entry.agent_thread_id = item[thread_key].as_str().map(str::to_owned);
    entry.tool_kind = "agent".into();
    entry
}

fn record_agent_link(links: &mut Vec<Value>, activity: &Value, id_key: &str, call_key: &str, turn: &Value) {
    let Some(id) = activity[id_key].as_str().filter(|id| !id.is_empty()) else { return; };
    let kind = activity["kind"].as_str().unwrap_or("started");
    if let Some(link) = links.iter_mut().find(|link| link["id"] == id) {
        if matches!(kind, "completed" | "interrupted" | "failed") { link["status"] = Value::String(kind.into()); }
        if link["name"].is_null() { link["name"] = activity["agent_path"].clone(); }
        if link["turnId"].is_null() { link["turnId"] = turn.clone(); }
    } else if kind == "started" {
        links.push(serde_json::json!({"turnId":turn,"callId":activity[call_key],"id":id,
            "name":activity["agent_path"],"model":activity["model"]}));
    }
}

fn step_input(entry: &mut ChatStep, record: &Value, pointer: impl Into<String>, input: &str, command: bool) {
    let (preview, truncated, _) = crate::cli_chat_content::preview(input);
    entry.input = preview;
    entry.input_truncated = truncated;
    entry.input_ref = if truncated { crate::cli_chat_content::reference(record, pointer, command, !command) } else { None };
}

fn step_output(entry: &mut ChatStep, record: &Value, pointer: impl Into<String>, output: &str) {
    let (preview, truncated, count) = crate::cli_chat_content::preview(output);
    entry.output = preview;
    entry.output_lines = count;
    entry.output_truncated = truncated;
    entry.output_ref = if truncated { crate::cli_chat_content::reference(record, pointer, false, false) } else { None };
}

fn native_step_metadata(entry: &mut ChatStep, payload: &Value) {
    let item = &payload["item"];
    entry.native = true;
    entry.call_id = item["id"].as_str().unwrap_or_default().to_owned();
    entry.cwd = item["cwd"].as_str().unwrap_or_default().replace('\\', "/");
    entry.exit_code = item["exit_code"].as_i64().or_else(|| item["exitCode"].as_i64());
    entry.duration_ms = item["duration_ms"].as_i64().or_else(|| item["durationMs"].as_i64())
        .or_else(|| item["duration"]["secs"].as_i64().map(|seconds| seconds * 1000 + item["duration"]["nanos"].as_i64().unwrap_or(0) / 1_000_000))
        .or_else(|| payload["completed_at_ms"].as_i64().zip(payload["started_at_ms"].as_i64()).map(|(end, start)| end.saturating_sub(start).max(0)));
    entry.status = match item["status"].as_str().unwrap_or_default() {
        "failed" | "error" | "declined" => "failed",
        "interrupted" | "cancelled" => "interrupted",
        "inProgress" | "in_progress" | "running" => "running",
        _ => "completed",
    }.into();
    if entry.exit_code.is_some_and(|code| code != 0) || item["result"]["isError"] == true { entry.status = "failed".into(); }
}

fn tool_kind(name: &str, command: &str) -> &'static str {
    let name = name.to_ascii_lowercase();
    if name.contains("patch") || name.contains("edit") || name.contains("write") { "edit" }
    else if name.contains("spawn") || name.contains("agent") { "agent" }
    else if name.contains("image") { "image" }
    else if name.contains("search") || name.contains("grep") || command.trim_start().starts_with("rg ") { "search" }
    else if name == "read" || command.trim_start().starts_with("Get-Content ") || command.trim_start().starts_with("cat ") { "read" }
    else if name.contains("mcp") { "mcp" }
    else { "shell" }
}

fn output_metadata(entry: &mut ChatStep, output: &str, at: i64) {
    let mut exit_code = None;
    let mut duration = None;
    let mut failed = false;
    let mut running = false;
    let mut header_complete = false;
    for line in output.lines().take(8).map(str::trim_end) {
        if line == "Output:" { header_complete = true; break; }
        if let Some(code) = line.strip_prefix("Process exited with code ").or_else(|| line.strip_prefix("Exit code: ")) {
            exit_code = code.trim().parse().ok();
        } else if let Some(seconds) = line.strip_prefix("Wall time").map(|s| s.trim_start_matches(':').trim()).and_then(|s| s.strip_suffix("seconds")) {
            duration = seconds.trim().parse::<f64>().ok().filter(|seconds| seconds.is_finite() && *seconds >= 0.0).map(|seconds| (seconds * 1000.0) as i64);
        } else if line.starts_with("Script ") {
            failed |= line.starts_with("Script failed") || line.starts_with("Script error");
            running |= line.starts_with("Script running with cell ID");
        } else if line.starts_with("Process running with session ID") { running = true; }
        else if !(line.starts_with("Chunk ID:") || line.starts_with("Original token count:")) { break; }
    }
    // Ordinary program output may discuss exit codes; only the complete known
    // CLI envelope (or the old structured metadata object) describes execution.
    if header_complete { entry.exit_code = exit_code; entry.duration_ms = duration; }
    else { failed = false; }
    if let Ok(value) = serde_json::from_str::<Value>(output) {
        entry.exit_code = value.pointer("/metadata/exit_code").and_then(Value::as_i64).or(entry.exit_code);
        entry.duration_ms = value.pointer("/metadata/duration_seconds").and_then(Value::as_f64).filter(|seconds| seconds.is_finite() && *seconds >= 0.0).map(|seconds| (seconds * 1000.0) as i64).or(entry.duration_ms);
        failed |= value["isError"] == true;
    }
    entry.duration_ms = entry.duration_ms.or_else(|| (at >= entry.started_at).then_some(at - entry.started_at));
    let rejected_patch = entry.tool_kind == "edit" && (output.trim_start().starts_with("apply_patch verification failed") || output.trim_start().starts_with("patch rejected"));
    entry.status = if failed || rejected_patch || entry.exit_code.is_some_and(|code| code != 0) { "failed" }
        else if running { "running" } else { "completed" }.into();
}

fn open_turn<'a>(turns: &'a mut Vec<ChatTurn>, id: &str, started_at: i64) -> &'a mut ChatTurn {
    if !id.is_empty() {
        if let Some(index) = turns.iter().rposition(|turn| turn.id == id) { return &mut turns[index]; }
    }
    if turns.last().is_none_or(|turn| turn.completed_at.is_some()) {
        turns.push(ChatTurn { id: if id.is_empty() { format!("turn-{started_at}") } else { id.to_owned() }, started_at, ..Default::default() });
    }
    turns.last_mut().unwrap()
}

fn record_user_message(turn: &mut ChatTurn, id: &str, text: String, at: i64) {
    record_user_message_with_client(turn, id, None, text, at);
}

fn record_user_message_with_client(turn: &mut ChatTurn, id: &str, client_id: Option<String>, text: String, at: i64) {
    if text.trim().is_empty() || (!id.is_empty() && turn.user_messages.iter().any(|message| message.id == id)) { return; }
    demote_earlier_answer(turn, at);
    let id = if id.is_empty() { format!("{}:user:{}:{at}", turn.id, turn.user_messages.len()) } else { id.to_owned() };
    if turn.prompt.is_empty() { turn.prompt = text.clone(); }
    else {
        let mut entry = step("user", "补充消息", &text);
        entry.detail = text.clone();
        turn.steps.push(entry);
    }
    turn.user_messages.push(ChatUserMessage { id, client_id, text, at });
}

fn demote_earlier_answer(turn: &mut ChatTurn, activity_at: i64) {
    if !turn.answer.is_empty() && turn.answer_at.is_some_and(|at| activity_at > at) {
        turn.steps.push(step("text", "阶段回复", std::mem::take(&mut turn.answer)));
        turn.answer_at = None;
    }
}

fn texts(value: Option<&Value>) -> String {
    match value {
        Some(Value::String(text)) => text.clone(),
        Some(Value::Array(items)) => items.iter()
            .filter_map(|item| item.get("text").or_else(|| item.get("output_text")).or_else(|| item.get("input_text")).and_then(Value::as_str))
            .collect::<Vec<_>>().join("\n"),
        _ => String::new(),
    }
}

/// Shell wrappers (`pwsh -Command <script>`) are noise; show the script itself.
pub(crate) fn command_line(value: &Value) -> String {
    match value {
        Value::String(text) => text.clone(),
        Value::Array(parts) => {
            let parts: Vec<&str> = parts.iter().filter_map(Value::as_str).collect();
            match parts.iter().position(|part| matches!(part.to_ascii_lowercase().as_str(), "-command" | "-c" | "/c" | "-lc")) {
                Some(index) if index + 1 < parts.len() => parts[index + 1..].join(" "),
                _ => parts.join(" "),
            }
        }
        _ => String::new(),
    }
}

#[cfg(test)]
fn parse_codex(records: impl Iterator<Item = Value>, has_items: bool) -> ChatTranscript {
    parse_codex_priced(records, has_items, &ModelPricing::default())
}

fn parse_codex_priced<R: Borrow<Value>>(records: impl Iterator<Item = R>, _has_items: bool, prices: &ModelPricing) -> ChatTranscript {
    // Prefer typed representations by content within each native turn, rather
    // than dropping all older event formats when any item_completed is present.
    let records: Vec<_> = records.collect();
    let mut typed = std::collections::HashSet::new();
    let mut events = std::collections::HashSet::new();
    let mut segment = 0usize;
    for record in &records {
        let record = record.borrow();
        let payload = &record["payload"];
        if record["type"] == "event_msg" && payload["type"] == "task_started" { segment += 1; }
        if record["type"] == "event_msg" {
            let kind = match payload["type"].as_str() { Some("user_message") => "user", Some("agent_message") => "text", _ => "" };
            if !kind.is_empty() { events.insert((segment, kind, payload["message"].as_str().unwrap_or_default().trim().to_owned())); }
        }
        if record["type"] == "event_msg" && payload["type"] == "item_completed" {
            let item = &payload["item"];
            let (kind, text) = match item["type"].as_str().unwrap_or_default() {
                "UserMessage" => ("user", texts(item.get("content"))),
                "AgentMessage" => ("text", texts(item.get("content"))),
                "Reasoning" => ("think", item["summary_text"].as_array().into_iter().flatten().filter_map(Value::as_str).collect::<Vec<_>>().join("\n")),
                _ => continue,
            };
            typed.insert((segment, kind, text.trim().to_owned()));
        }
    }
    segment = 0;
    let mut pending_edits: HashMap<String, (usize, Vec<crate::chat_edits::PatchFile>)> = HashMap::new();
    let mut transcript = ChatTranscript::default();
    let turns = &mut transcript.turns;
    let mut previous_total: Option<ChatUsage> = None;
    let mut pricing_model = String::new();
    for value in records {
        let value = value.borrow();
        let at = timestamp_ms(&value).unwrap_or_default();
        let payload = &value["payload"];
        if value["type"] == "event_msg" && payload["type"] == "task_started" { segment += 1; }
        // Capture complete native input independently of the presentation path: newer
        // Codex records also contain item_completed entries that replace visible steps.
        if value["type"] == "response_item" && (payload["type"] == "function_call" || payload["type"] == "custom_tool_call") {
            let raw = payload["input"].as_str().or_else(|| payload["arguments"].as_str()).unwrap_or_default();
            let args = serde_json::from_str::<Value>(raw).ok();
            let input = args.as_ref().and_then(|v| v["code"].as_str().or_else(|| v["cmd"].as_str()).or_else(|| v["command"].as_str())).unwrap_or(raw);
            let edits = crate::chat_edits::extract_patch(input);
            if !edits.is_empty() {
                if let (Some(id), Some(index)) = (payload["call_id"].as_str(), turns.len().checked_sub(1)) {
                    pending_edits.insert(id.to_owned(), (index, edits));
                }
            }
        } else if value["type"] == "response_item" && (payload["type"] == "function_call_output" || payload["type"] == "custom_tool_call_output") {
            let id = payload["call_id"].as_str().unwrap_or_default();
            if let Some((index, edits)) = pending_edits.remove(id) {
                let output = crate::chat_edits::output_text(&payload["output"]);
                if let Some(turn) = turns.get_mut(index) {
                    let confirmed = output.contains("Success. Updated the following files:");
                    let lower = output.to_ascii_lowercase();
                    let failed = lower.contains("patch failed") || lower.contains("error:") || lower.contains("apply_patch verification failed") || lower.contains("patch rejected");
                    if !failed {
                        turn.changes.extend(edits.into_iter().map(|mut edit| {
                            let marker = match edit.kind.as_str() { "add" => "A", "delete" => "D", _ => "M" };
                            let matched = confirmed && output.lines().any(|line| line.trim().strip_prefix(&format!("{marker} ")).is_some_and(|p| crate::chat_edits::same_path(p.trim(), &edit.path)));
                            if !matched { edit.supported = false; edit.kind = format!("unconfirmed-{}", edit.kind); }
                            edit
                        }));
                    }
                }
            }
        }
        if value["type"] == "response_item" && payload["type"] == "function_call" && payload["name"] == "spawn_agent" {
            if let (Some(id), Some(raw)) = (payload["call_id"].as_str(), payload["arguments"].as_str()) {
                if let Ok(mut call) = serde_json::from_str::<Value>(raw) {
                    call["turnId"] = Value::String(turns.last().map(|turn| turn.id.clone()).unwrap_or_default());
                    // V2 string messages are encrypted unless the function call explicitly
                    // declares plaintext. The encrypted payload is not a displayable task.
                    let v2 = payload["namespace"] == "collaboration" || call.get("task_name").is_some();
                    call["encrypted"] = Value::Bool(v2 && !payload["encrypted_function_args"].as_array().is_some_and(Vec::is_empty));
                    transcript.agent_calls.insert(id.into(), call);
                }
            }
        }
        if value["type"] == "event_msg" {
            if payload["type"] == "collab_agent_spawn_end" {
                record_agent_link(&mut transcript.agent_links, payload, "new_thread_id", "call_id", &serde_json::json!(turns.last().map(|t| &t.id)));
            } else if payload["type"] == "sub_agent_activity" {
                record_agent_link(&mut transcript.agent_links, payload, "agent_thread_id", "event_id", &serde_json::json!(turns.last().map(|t| &t.id)));
            } else if payload["type"] == "item_completed" && payload["item"]["type"] == "SubAgentActivity" {
                record_agent_link(&mut transcript.agent_links, &payload["item"], "agent_thread_id", "id", &payload["turn_id"]);
            }
        }
        match (value["type"].as_str().unwrap_or_default(), payload["type"].as_str().unwrap_or_default()) {
            ("event_msg", "token_count") => {
                let total = ChatUsage::from_native(&payload["info"]["total_token_usage"], true);
                if let Some(current) = total {
                    let delta = if let Some(previous) = &previous_total {
                        let sub = |a: Option<u64>, b: Option<u64>| a.zip(b).and_then(|(a,b)| a.checked_sub(b));
                        Some(ChatUsage { input_tokens: sub(current.input_tokens, previous.input_tokens), output_tokens: sub(current.output_tokens, previous.output_tokens), cache_read_tokens: sub(current.cache_read_tokens, previous.cache_read_tokens), ..Default::default() })
                    } else { ChatUsage::from_native(&payload["info"]["last_token_usage"], true) };
                    previous_total = Some(current);
                    if let Some(turn) = turns.last_mut().filter(|turn| turn.completed_at.is_none()) { add_usage(turn, delta.map(|usage| usage.estimate(prices, &pricing_model))); }
                }
            }
            ("turn_context", _) => {
                let model = payload["model"].as_str().unwrap_or_default();
                let effort = payload.pointer("/collaboration_mode/settings/reasoning_effort").or_else(|| payload.get("effort")).and_then(Value::as_str).unwrap_or_default();
                if !model.is_empty() { pricing_model = model.to_owned(); transcript.model = format!("{model} {effort}").trim().to_owned(); }
            }
            ("event_msg", "task_started") => {
                if turns.last().is_some_and(|turn| turn.completed_at.is_none() && !turn.prompt.is_empty() && turn.id != payload["turn_id"].as_str().unwrap_or_default()) {
                    turns.last_mut().unwrap().completed_at = Some(at);
                }
                let started = payload["started_at"].as_i64().map_or(at, |seconds| seconds * 1000);
                open_turn(turns, payload["turn_id"].as_str().unwrap_or_default(), started);
            }
            ("event_msg", "item_completed") => {
                let item = &payload["item"];
                let id = payload["turn_id"].as_str().unwrap_or_default();
                let turn_index = turns.iter().rposition(|turn| !id.is_empty() && turn.id == id).unwrap_or_else(|| if turns.last().is_none_or(|turn| turn.completed_at.is_some()) { turns.len() } else { turns.len() - 1 });
                let turn = open_turn(turns, payload["turn_id"].as_str().unwrap_or_default(), at);
                let item_kind = item["type"].as_str().unwrap_or_default();
                if !matches!(item_kind, "UserMessage" | "AgentMessage" | "Reasoning" | "") {
                    let known_call = item["id"].as_str().is_some_and(|id| turn.steps.iter().any(|step| !id.is_empty() && step.call_id == id));
                    if !known_call { demote_earlier_answer(turn, payload["started_at_ms"].as_i64().unwrap_or(at)); }
                }
                let previous_steps = turn.steps.len();
                match item["type"].as_str().unwrap_or_default() {
                    "UserMessage" => record_user_message_with_client(turn, item["id"].as_str().unwrap_or_default(),
                        item["client_id"].as_str().map(str::to_owned), texts(item.get("content")), at),
                    "AgentMessage" => {
                        turn.phased_messages |= item["phase"].is_string();
                        let text = texts(item.get("content"));
                        if item["phase"] == "final_answer" { turn.answer = text; turn.answer_at = Some(at); }
                        else if !text.trim().is_empty() {
                            demote_earlier_answer(turn, at);
                            let mut entry = step("text", "说明", text);
                            entry.call_id = item["id"].as_str().unwrap_or_default().to_owned();
                            turn.steps.push(entry);
                        }
                    }
                    "Reasoning" => {
                        let summary = item["summary_text"].as_array().into_iter().flatten().filter_map(Value::as_str)
                            .collect::<Vec<_>>().join("\n");
                        if !summary.trim().is_empty() {
                            demote_earlier_answer(turn, payload["started_at_ms"].as_i64().unwrap_or(at));
                            let mut entry = step("think", "思考", &summary);
                            entry.call_id = item["id"].as_str().unwrap_or_default().to_owned();
                            step_output(&mut entry, &value, "/payload/item/summary_text", &summary);
                            turn.steps.push(entry);
                        }
                    }
                    "CommandExecution" => {
                        let command = command_line(&item["command"]);
                        let mut entry = step("tool", "运行命令", &command);
                        native_step_metadata(&mut entry, payload);
                        entry.tool_kind = tool_kind("", &command).into();
                        let parsed: Vec<_> = item["parsed_cmd"].as_array().into_iter().flatten().filter_map(|command| command["type"].as_str()).collect();
                        if !parsed.is_empty() && parsed.iter().all(|kind| matches!(*kind, "read" | "search" | "list_files")) {
                            entry.tool_kind = if parsed.iter().all(|kind| *kind == "read") { "read" } else { "search" }.into();
                        }
                        entry.title = match entry.tool_kind.as_str() { "read" => "读取文件", "search" => "搜索", _ => "运行命令" }.into();
                        step_input(&mut entry, &value, "/payload/item/command", &command, true);
                        step_output(&mut entry, &value, "/payload/item/aggregated_output", item["aggregated_output"].as_str().unwrap_or_default());
                        turn.steps.push(entry);
                    },
                    "FileChange" => {
                        let edits = crate::chat_edits::native_file_changes(item);
                        let mut entry = step("tool", "修改文件", edits.iter().map(|edit| edit.path.as_str()).collect::<Vec<_>>().join("、"));
                        native_step_metadata(&mut entry, payload);
                        entry.tool_kind = "edit".into();
                        entry.changes = edits.clone();
                        step_input(&mut entry, &value, "/payload/item/changes", &serde_json::to_string_pretty(&item["changes"]).unwrap_or_default(), false);
                        step_output(&mut entry, &value, "/payload/item", &crate::cli_chat_content::text(item));
                        if entry.status != "failed" && entry.status != "interrupted" {
                            turn.changes.retain(|candidate| !candidate.kind.starts_with("unconfirmed-") || !edits.iter().any(|edit|
                                crate::chat_edits::same_path(&candidate.path, &edit.path) && candidate.hunks == edit.hunks));
                            // The structured item is authoritative; avoid later adding the same
                            // wrapper call as an unconfirmed candidate.
                            for (_, (index, pending)) in pending_edits.iter_mut() {
                                if *index != turn_index { continue; }
                                pending.retain(|candidate| !edits.iter().any(|edit| crate::chat_edits::same_path(&candidate.path, &edit.path)));
                            }
                            turn.changes.extend(edits);
                        }
                        turn.steps.push(entry);
                    }
                    "McpToolCall" => {
                        let title = format!("{}.{}", item["server"].as_str().unwrap_or("mcp"), item["tool"].as_str().unwrap_or_default());
                        let detail = item.pointer("/arguments/title").and_then(Value::as_str).map(ToOwned::to_owned).unwrap_or_else(|| item["arguments"].to_string());
                        let mut entry = step("tool", title, detail);
                        native_step_metadata(&mut entry, payload);
                        entry.tool_kind = "mcp".into();
                        step_input(&mut entry, &value, "/payload/item/arguments", &serde_json::to_string_pretty(&item["arguments"]).unwrap_or_default(), false);
                        step_output(&mut entry, &value, "/payload/item/result", &crate::cli_chat_content::text(&item["result"]));
                        turn.steps.push(entry);
                    }
                    "ImageView" => turn.steps.push(step("tool", "查看图片", item["path"].as_str().unwrap_or_default())),
                    "SubAgentActivity" => {
                        turn.steps.push(agent_activity_step(item, "agent_thread_id", "agent_path"));
                    }
                    "Extension" if item["kind"] == "web.search" => turn.steps.push(step("tool", "搜索网页", item["query"].as_str().unwrap_or_default())),
                    "" => {}
                    other => turn.steps.push(step("tool", other.to_owned(), item["kind"].as_str().unwrap_or_default())),
                }
                if let Some(entry) = turn.steps.get_mut(previous_steps).filter(|entry| entry.kind == "tool") {
                    if !entry.native { native_step_metadata(entry, payload); }
                    if entry.tool_kind.is_empty() { entry.tool_kind = match item["type"].as_str().unwrap_or_default() {
                        "ImageView" => "image", "SubAgentActivity" => "agent", "Extension" if item["kind"] == "web.search" => "search",
                        _ => tool_kind(&entry.title, &entry.detail),
                    }.into(); }
                    // exec wrappers may contain several typed inner calls with
                    // different IDs. Keep those inner calls, not a duplicate JS envelope.
                    let id = entry.call_id.clone();
                    let output_head: String = entry.output.chars().take(160).collect();
                    for previous in turn.steps.iter_mut().rev().skip(1).filter(|step| step.kind == "tool" && !step.native) {
                        let wrapper = matches!(previous.title.as_str(), "exec" | "functions.exec" | "apply_patch");
                        if previous.call_id == id || (wrapper && (previous.status == "running" || (!output_head.is_empty() && previous.output.contains(&output_head)))) { previous.covered = true; }
                    }
                }
            }
            ("event_msg", "user_message") => {
                let text = payload["message"].as_str().unwrap_or_default();
                if typed.contains(&(segment, "user", text.trim().to_owned())) { continue; }
                let turn = open_turn(turns, "", at);
                record_user_message(turn, payload["id"].as_str().unwrap_or_default(), text.to_owned(), at);
            }
            ("event_msg", "agent_message") => {
                let text = payload["message"].as_str().unwrap_or_default();
                if typed.contains(&(segment, "text", text.trim().to_owned())) { continue; }
                if !text.trim().is_empty() { let turn = open_turn(turns, "", at); demote_earlier_answer(turn, at); turn.steps.push(step("text", "说明", text)); }
            }
            ("response_item", "reasoning") => {
                let summary = texts(payload.get("summary"));
                if !summary.trim().is_empty() && !typed.contains(&(segment, "think", summary.trim().to_owned())) {
                    let mut entry = step("think", "思考", &summary);
                    step_output(&mut entry, &value, "/payload/summary", &summary);
                    let turn = open_turn(turns, "", at);
                    demote_earlier_answer(turn, at);
                    turn.steps.push(entry);
                }
            }
            ("response_item", "message") => {
                let text = texts(payload.get("content"));
                let kind = if payload["role"] == "user" { "user" } else if payload["role"] == "assistant" { "text" } else { continue };
                if text.trim().is_empty() || crate::cli_conversations::is_injected_prompt(&text)
                    || typed.contains(&(segment, kind, text.trim().to_owned())) || events.contains(&(segment, kind, text.trim().to_owned())) { continue; }
                let turn = open_turn(turns, "", at);
                if kind == "user" { record_user_message(turn, payload["id"].as_str().unwrap_or_default(), text, at); }
                else if payload["phase"] == "final_answer" { turn.answer = text; turn.answer_at = Some(at); }
                else {
                    demote_earlier_answer(turn, at);
                    let mut entry = step("text", "说明", text);
                    entry.call_id = payload["id"].as_str().unwrap_or_default().to_owned();
                    turn.steps.push(entry);
                }
                if kind == "text" { turn.phased_messages |= payload["phase"].is_string(); }
            }
            ("response_item", "function_call" | "custom_tool_call" | "local_shell_call") => {
                let arguments = payload["arguments"].as_str().and_then(|raw| serde_json::from_str::<Value>(raw).ok()).unwrap_or(Value::Null);
                let detail = arguments.get("command").or_else(|| arguments.get("cmd")).map(command_line)
                    .or_else(|| payload["input"].as_str().map(ToOwned::to_owned)).unwrap_or_else(|| payload["arguments"].as_str().unwrap_or_default().to_owned());
                let mut entry = step("tool", payload["name"].as_str().unwrap_or("工具").to_owned(), detail);
                entry.call_id = payload["call_id"].as_str().unwrap_or_default().to_owned();
                entry.status = "running".into();
                entry.started_at = at;
                entry.tool_kind = tool_kind(&entry.title, &entry.detail).into();
                entry.cwd = arguments["workdir"].as_str().or_else(|| arguments["cwd"].as_str()).unwrap_or_default().to_owned();
                let pointer = if payload["input"].is_string() { "/payload/input" } else { "/payload/arguments" };
                step_input(&mut entry, &value, pointer, payload["input"].as_str().or_else(|| payload["arguments"].as_str()).unwrap_or_default(), false);
                let turn = open_turn(turns, "", at);
                demote_earlier_answer(turn, at);
                turn.steps.push(entry);
            }
            ("response_item", "function_call_output" | "custom_tool_call_output") => {
                let call_id = payload["call_id"].as_str().unwrap_or_default();
                if let Some(entry) = turns.iter_mut().rev().flat_map(|t| t.steps.iter_mut().rev()).find(|s| !call_id.is_empty() && s.call_id == call_id) {
                    if !entry.native || entry.output.is_empty() {
                        let output = crate::cli_chat_content::text(&payload["output"]);
                        step_output(entry, &value, "/payload/output", &output);
                        if !entry.native { output_metadata(entry, &output, at); }
                    }
                }
            }
            ("event_msg", kind @ ("task_complete" | "turn_aborted")) => {
                let id = payload["turn_id"].as_str().unwrap_or_default();
                let Some(turn) = turns.iter_mut().rev().find(|turn| turn.completed_at.is_none() && (id.is_empty() || turn.id == id)) else { continue };
                turn.completed_at = Some(payload["completed_at"].as_i64().map_or(at, |seconds| seconds * 1000).max(at));
                turn.duration_ms = payload["duration_ms"].as_i64().or(Some(at - turn.started_at).filter(|ms| *ms >= 0));
                turn.interrupted = kind == "turn_aborted";
                if turn.answer.is_empty() && !turn.phased_messages {
                    turn.answer = payload["last_agent_message"].as_str().map(ToOwned::to_owned).unwrap_or_else(|| take_last_text(&mut turn.steps));
                    if !turn.answer.is_empty() { turn.answer_at = Some(at); }
                }
            }
            ("event_msg", "error") if payload["will_retry"] != true => {
                if let Some(turn) = turns.last_mut().filter(|turn| turn.completed_at.is_none()) {
                    turn.answer = payload["message"].as_str().unwrap_or("CLI 请求失败").to_owned();
                    turn.completed_at = Some(at);
                    turn.interrupted = true;
                }
            }
            _ => {}
        }
    }
    for turn in &mut *turns {
        turn.steps.retain(|step| !step.covered);
        let mut seen = std::collections::HashSet::new();
        turn.steps.reverse();
        turn.steps.retain(|step| !step.native || step.call_id.is_empty() || seen.insert(step.call_id.clone()));
        turn.steps.reverse();
        if turn.completed_at.is_some() {
            for step in &mut turn.steps { if step.status == "running" { step.status = "unknown".into(); } }
        }
    }
    transcript.turns.retain(|turn| !turn.prompt.trim().is_empty() || !turn.steps.is_empty() || !turn.answer.is_empty() || !turn.changes.is_empty());
    transcript
}

/// Reconcile the bounded App Server page with detailed output and edits in the rollout.
pub(crate) fn apply_codex_history(transcript: &mut ChatTranscript, history: crate::codex_agents::CodexHistory) {
    reconcile_codex_history(transcript, history, false);
}

pub(crate) fn apply_codex_subagent_history(transcript: &mut ChatTranscript, history: crate::codex_agents::CodexHistory) {
    reconcile_codex_history(transcript, history, true);
}

fn reconcile_codex_history(transcript: &mut ChatTranscript, history: crate::codex_agents::CodexHistory, subagent: bool) {
    let Some(native) = history.turns else { return; };
    if subagent && native.is_empty() { return; }
    let mut disk: HashMap<_, _> = std::mem::take(&mut transcript.turns).into_iter().map(|turn| (turn.id.clone(), turn)).collect();
    let mut turns = Vec::with_capacity(native.len());
    for native in native.iter().rev() {
        let Some(id) = native["id"].as_str() else { continue };
        let mut turn = disk.remove(id).unwrap_or_else(|| ChatTurn { id: id.to_owned(), ..Default::default() });
        if let Some(at) = native["startedAt"].as_i64() { turn.started_at = at * 1000; }
        match native["status"].as_str() {
            Some("inProgress") => { turn.completed_at = None; turn.interrupted = false; }
            Some(status @ ("completed" | "interrupted" | "failed")) => {
                turn.completed_at = native["completedAt"].as_i64().map(|at| at * 1000).or(turn.completed_at)
                    .or_else(|| native["durationMs"].as_i64().map(|duration| turn.started_at + duration))
                    .or(Some(turn.started_at));
                turn.interrupted = status != "completed";
            }
            _ => {}
        }
        turn.duration_ms = native["durationMs"].as_i64().or(turn.duration_ms);
        let items = native["items"].as_array().map_or(&[][..], Vec::as_slice);
        let legacy_answer = subagent.then(|| items.iter().rev().find(|item| item["type"] == "agentMessage" && item["phase"] != "commentary"))
            .flatten().and_then(|item| item["id"].as_str());
        for item in items {
            let item_id = item["id"].as_str().unwrap_or_default();
            match item["type"].as_str() {
                Some("userMessage") => {
                    let client = item["clientId"].as_str().map(str::to_owned);
                    let text = texts(item.get("content"));
                    if let Some(stored) = turn.user_messages.iter_mut().find(|message| message.id == item_id) {
                        if client.is_some() { stored.client_id = client; }
                    } else {
                        record_user_message_with_client(&mut turn, item_id, client, text, native["startedAt"].as_i64().unwrap_or_default() * 1000);
                    }
                }
                Some("agentMessage") if item["phase"] == "final_answer" || (item["phase"].is_null() && legacy_answer == Some(item_id)) => {
                    if turn.answer.is_empty() { turn.answer = item["text"].as_str().unwrap_or_default().to_owned(); }
                }
                Some("agentMessage") if subagent || item["phase"] == "commentary" => {
                    let detail = item["text"].as_str().unwrap_or_default();
                    if !detail.is_empty() && turn.answer != detail && !turn.steps.iter().any(|step| step.call_id == item_id || step.detail == detail) {
                        let mut entry = step("text", "说明", detail);
                        entry.call_id = item_id.to_owned();
                        turn.steps.push(entry);
                    }
                }
                Some(_) if subagent && !item_id.is_empty() && !turn.steps.iter().any(|step| step.call_id == item_id) => {
                    let mut entry = if item["type"] == "subAgentActivity" {
                        agent_activity_step(item, "agentThreadId", "agentPath")
                    } else {
                        let (kind, title, detail, output) = crate::codex_agents::agent_item_display(item);
                        let mut entry = step(kind, title, detail);
                        (entry.output, entry.output_truncated, entry.output_lines) = crate::cli_chat_content::preview(&output);
                        entry.tool_kind = tool_kind(&entry.title, &entry.detail).into();
                        entry
                    };
                    native_step_metadata(&mut entry, &serde_json::json!({"item":item}));
                    if !turn.steps.iter().any(|existing| existing.kind == entry.kind && !entry.detail.is_empty() && existing.detail == entry.detail) {
                        turn.steps.push(entry);
                    }
                }
                _ => {}
            }
        }
        if turn.answer.is_empty() && turn.interrupted {
            if let Some(error) = native["error"]["message"].as_str() { turn.answer = error.to_owned(); }
        }
        turn.fingerprint.clear();
        turns.push(turn);
    }
    if let Some(first) = turns.first() {
        let mut older: Vec<_> = disk.into_values().filter(|turn| history.has_more && turn.started_at <= first.started_at).collect();
        older.sort_by_key(|turn| turn.started_at);
        older.append(&mut turns);
        turns = older;
    }
    transcript.turns = turns;
}

/// Merge the native proxy stream into a fresh disk snapshot before page hashing.
/// Historical/completed records remain authoritative; never attach a stale turn.
pub(crate) fn apply_live_turn(transcript: &mut ChatTranscript, live: &crate::codex_agents::LiveChatTurn) {
    if live.id.is_empty() { return; }
    if !transcript.turns.iter().any(|turn| turn.id == live.id) {
        if live.started_at <= 0 || transcript.turns.last().is_some_and(|turn| turn.started_at > live.started_at) { return; }
        transcript.turns.push(ChatTurn { id: live.id.clone(), started_at: live.started_at, ..Default::default() });
    }
    let Some(turn) = transcript.turns.iter_mut().find(|turn| turn.id == live.id && turn.completed_at.is_none()) else { return; };
    // Persisted receipts win once available. Native item IDs acknowledge sends before disk flush.
    if turn.user_messages.is_empty() {
        if turn.prompt.is_empty() {
            for message in &live.user_messages {
                record_user_message_with_client(turn, &message.id, message.client_id.clone(), message.text.clone(), message.at);
            }
        } else if let Some(message) = live.user_messages.first().filter(|message| message.text == turn.prompt) {
            turn.user_messages.push(message.clone());
        }
    }
    {
        // Match occurrences, not a set of text: identical steered messages remain distinct.
        for (index, message) in live.user_messages.iter().enumerate() {
            if let Some(stored) = turn.user_messages.iter_mut().find(|item| item.id == message.id) {
                if stored.client_id.is_none() { stored.client_id.clone_from(&message.client_id); }
                continue;
            }
            let occurrences = live.user_messages[..=index].iter().filter(|item| item.text == message.text).count();
            if turn.user_messages.iter().filter(|item| item.text == message.text).count() < occurrences {
                record_user_message_with_client(turn, &message.id, message.client_id.clone(), message.text.clone(), message.at);
            }
        }
    }
    let answer = live.messages.iter().find(|message| Some(&message.id) == live.active_message.as_ref())
        .filter(|message| message.phase.as_deref() != Some("commentary") && !message.text.is_empty());
    if !turn.answer.is_empty() && live.messages.iter().any(|message| message.text == turn.answer
        && Some(&message.id) != live.active_message.as_ref()) {
        let previous = std::mem::take(&mut turn.answer);
        if !turn.steps.iter().any(|step| step.kind == "text" && step.detail == previous) {
            turn.steps.push(step("text", "阶段回复", previous));
        }
        turn.answer_at = None;
    }
    for message in &live.messages {
        if message.text.is_empty() || answer.is_some_and(|answer| answer.id == message.id) || turn.answer == message.text { continue; }
        if let Some(step) = turn.steps.iter_mut().find(|step| step.kind == "text"
            && (step.call_id == message.id || step.detail == message.text)) {
            if message.text.starts_with(&step.detail) { step.detail = message.text.clone(); }
        } else {
            let mut entry = step("text", "说明", &message.text);
            entry.call_id = message.id.clone();
            turn.steps.push(entry);
        }
    }
    if let Some(answer) = answer {
        // The persisted copy can arrive before task_complete. Show the item once.
        turn.steps.retain(|step| step.kind != "text" || !(step.call_id == answer.id || step.detail == answer.text));
        // JSONL can be ahead of the observer's completion callback. Never replace
        // its complete reply with a shorter or older live snapshot.
        if turn.answer.is_empty() || answer.text.starts_with(&turn.answer) { turn.answer = answer.text.clone(); }
    }
    if let Some(at) = live.completed_at {
        turn.completed_at = Some(at);
        turn.duration_ms = Some(at.saturating_sub(turn.started_at).max(0));
        turn.interrupted = live.interrupted;
    }
    // Cached disk fingerprints do not describe text received after the last write.
    turn.fingerprint.clear();
}

fn take_last_text(steps: &mut Vec<ChatStep>) -> String {
    match steps.iter().rposition(|step| step.kind == "text") {
        Some(index) if steps[index + 1..].iter().all(|step| step.kind != "tool") => steps.remove(index).detail,
        _ => String::new(),
    }
}

fn tag_body<'a>(text: &'a str, tag: &str) -> Option<&'a str> {
    let start = text.find(&format!("<{tag}>"))? + tag.len() + 2;
    let end = text[start..].find(&format!("</{tag}>"))? + start;
    Some(&text[start..end])
}

fn strip_reminders(text: &str) -> String {
    let mut text = text.to_owned();
    while let (Some(start), Some(end)) = (text.find("<system-reminder>"), text.find("</system-reminder>")) {
        if end < start { break; }
        text.replace_range(start..end + "</system-reminder>".len(), "");
    }
    text.trim().to_owned()
}

fn claude_tool_detail(name: &str, input: &Value) -> String {
    for key in ["command", "file_path", "pattern", "url", "query", "description", "prompt", "skill"] {
        if let Some(text) = input.get(key).and_then(Value::as_str).filter(|text| !text.trim().is_empty()) {
            return if key == "file_path" { text.rsplit(['\\', '/']).next().unwrap_or(text).to_owned() } else { text.to_owned() };
        }
    }
    if name == "TodoWrite" { return String::new(); }
    input.to_string()
}

#[cfg(test)]
fn parse_claude(records: impl Iterator<Item = Value>) -> ChatTranscript {
    parse_claude_priced(records, &ModelPricing::default())
}

fn parse_claude_priced<R: Borrow<Value>>(records: impl Iterator<Item = R>, prices: &ModelPricing) -> ChatTranscript {
    let mut pending_edits: HashMap<String, (usize, Vec<crate::chat_edits::PatchFile>)> = HashMap::new();
    let mut transcript = ChatTranscript::default();
    let turns = &mut transcript.turns;
    let mut prompt_id = String::new();
    let mut usage_by_message: HashMap<String, ChatUsage> = HashMap::new();
    for value in records {
        let value = value.borrow();
        if value["isSidechain"] == true || value.get("agentId").and_then(Value::as_str).is_some() { continue; }
        let at = timestamp_ms(&value).unwrap_or_default();
        match value["type"].as_str().unwrap_or_default() {
            "user" if value["isMeta"] != true => {
                let content = value.pointer("/message/content");
                if let Some(items) = content.and_then(Value::as_array).filter(|items| items.iter().any(|item| item["type"] == "tool_result")) {
                    for block in items.iter().filter(|item| item["type"] == "tool_result") {
                        let id = block["tool_use_id"].as_str().unwrap_or_default();
                        if let Some((index, edits)) = pending_edits.remove(id) {
                            if block["is_error"] != true { if let Some(turn) = turns.get_mut(index) { turn.changes.extend(edits); } }
                        }
                        if let Some(entry) = turns.iter_mut().rev().flat_map(|t| t.steps.iter_mut().rev()).find(|s| !id.is_empty() && s.call_id == id) {
                            step_output(entry, &value, format!("/message/content/{}/content", items.iter().position(|item| std::ptr::eq(item, block)).unwrap_or(0)), &texts(block.get("content")));
                            entry.status = if block["is_error"] == true { "failed" } else { "completed" }.into();
                            entry.duration_ms = Some(at.saturating_sub(entry.started_at).max(0));
                        }
                    }
                    continue;
                }
                let text = strip_reminders(&texts(content));
                if text.is_empty() { continue; }
                if text.starts_with("[Request interrupted") {
                    if let Some(turn) = turns.last_mut().filter(|turn| turn.completed_at.is_none()) {
                        turn.interrupted = true;
                        turn.completed_at = Some(at);
                        turn.duration_ms = Some(at - turn.started_at).filter(|ms| *ms >= 0);
                    }
                    continue;
                }
                if let Some(output) = tag_body(&text, "local-command-stdout") {
                    if let Some(turn) = turns.last_mut() { turn.answer = output.trim().to_owned(); turn.completed_at.get_or_insert(at); }
                    continue;
                }
                let text = match tag_body(&text, "command-name") {
                    _ if text.starts_with("<task-notification>") => "（后台任务通知）".to_owned(),
                    Some(name) => format!("{} {}", name.trim(), tag_body(&text, "command-args").unwrap_or_default().trim()).trim().to_owned(),
                    None => text,
                };
                let id = value["promptId"].as_str().unwrap_or_default();
                // One typed prompt can span several records (text plus image references).
                if let Some(turn) = turns.last_mut().filter(|turn| turn.completed_at.is_none() && turn.steps.is_empty() && !id.is_empty() && id == prompt_id) {
                    turn.prompt = format!("{}\n{text}", turn.prompt);
                    continue;
                }
                if let Some(turn) = turns.last_mut().filter(|turn| turn.completed_at.is_none()) { turn.completed_at = Some(at); }
                prompt_id = id.to_owned();
                turns.push(ChatTurn { id: value["uuid"].as_str().unwrap_or_default().to_owned(), prompt: text, started_at: at, ..Default::default() });
            }
            "assistant" => {
                if let Some(model) = value.pointer("/message/model").and_then(Value::as_str).filter(|model| !model.starts_with('<')) {
                    transcript.model = model.to_owned();
                }
                let turn_index = turns.len().saturating_sub(1);
                let Some(turn) = turns.last_mut().filter(|turn| turn.completed_at.is_none()) else { continue };
                if let Some(usage) = ChatUsage::from_native(&value["message"]["usage"], false) {
                    let id = value.pointer("/message/id").and_then(Value::as_str).or_else(|| value["uuid"].as_str()).unwrap_or_default();
                    if id.is_empty() { add_usage(turn, Some(usage.estimate(prices, &transcript.model))); }
                    else {
                        let key = format!("{}:{id}", turn.id);
                        let old = usage_by_message.insert(key, usage.clone());
                        let delta = if let Some(old) = old {
                            let sub = |a: Option<u64>, b: Option<u64>| a.map(|v| v.saturating_sub(b.unwrap_or(0)));
                            ChatUsage { input_tokens: sub(usage.input_tokens, old.input_tokens), output_tokens: sub(usage.output_tokens, old.output_tokens), cache_read_tokens: sub(usage.cache_read_tokens, old.cache_read_tokens), cache_write_tokens: sub(usage.cache_write_tokens, old.cache_write_tokens), cost_usd: usage.cost_usd.map(|v| (v-old.cost_usd.unwrap_or(0.0)).max(0.0)), ..Default::default() }
                        } else { usage };
                        add_usage(turn, Some(delta.estimate(prices, &transcript.model)));
                    }
                }
                for block in value.pointer("/message/content").and_then(Value::as_array).into_iter().flatten() {
                    match block["type"].as_str().unwrap_or_default() {
                        "thinking" => if let Some(text) = block["thinking"].as_str().filter(|text| !text.trim().is_empty()) {
                            let mut entry = step("think", "思考", text);
                            let index = value["message"]["content"].as_array().unwrap().iter().position(|item| std::ptr::eq(item, block)).unwrap_or(0);
                            step_output(&mut entry, &value, format!("/message/content/{index}/thinking"), text);
                            turn.steps.push(entry);
                        },
                        "text" => if let Some(text) = block["text"].as_str().filter(|text| !text.trim().is_empty()) {
                            // The latest text block can become the final answer when the turn closes.
                            if let Some(previous) = turn.steps.iter_mut().rev().find(|step| step.kind == "text") {
                                previous.detail = clip(&previous.detail, 4000);
                            }
                            turn.steps.push(ChatStep { kind: "text".into(), title: "说明".into(), detail: text.to_owned(), ..Default::default() });
                        },
                        "tool_use" => {
                            let name = block["name"].as_str().unwrap_or("工具");
                            if name == "Edit" {
                                let edits = crate::chat_edits::claude_edit(&block["input"]);
                                if !edits.is_empty() {
                                    pending_edits.insert(block["id"].as_str().unwrap_or_default().to_owned(), (turn_index, edits));
                                }
                            }
                            let mut entry = step("tool", name.to_owned(), claude_tool_detail(name, &block["input"]));
                            entry.call_id = block["id"].as_str().unwrap_or_default().to_owned();
                            entry.started_at = at;
                            entry.status = "running".into();
                            entry.tool_kind = tool_kind(name, &entry.detail).into();
                            let index = value["message"]["content"].as_array().unwrap().iter().position(|item| std::ptr::eq(item, block)).unwrap_or(0);
                            step_input(&mut entry, &value, format!("/message/content/{index}/input"), &serde_json::to_string_pretty(&block["input"]).unwrap_or_default(), false);
                            turn.steps.push(entry);
                        }
                        _ => {}
                    }
                }
                if value["isApiErrorMessage"] == true {
                    turn.answer = take_last_text(&mut turn.steps);
                    turn.completed_at = Some(at);
                    turn.interrupted = true;
                }
            }
            "system" if value["subtype"] == "turn_duration" => {
                let Some(turn) = turns.last_mut().filter(|turn| turn.completed_at.is_none()) else { continue };
                turn.completed_at = Some(at);
                turn.duration_ms = value["durationMs"].as_i64().or(Some(at - turn.started_at).filter(|ms| *ms >= 0));
                turn.answer = take_last_text(&mut turn.steps);
            }
            "system" if value["subtype"] == "local_command" => {
                let command = value.pointer("/commandRun/command").and_then(Value::as_str).unwrap_or_default();
                if command.is_empty() { continue; }
                let args = value.pointer("/commandRun/args").and_then(Value::as_str).unwrap_or_default();
                let output = value["content"].as_str().and_then(|text| tag_body(text, "local-command-stdout")).unwrap_or_default();
                turns.push(ChatTurn {
                    id: value["uuid"].as_str().unwrap_or_default().to_owned(),
                    prompt: format!("/{command} {args}").trim().to_owned(), started_at: at,
                    answer: output.trim().to_owned(), completed_at: Some(at), duration_ms: Some(0), ..Default::default()
                });
            }
            _ => {}
        }
    }
    // Interim text stays visible as steps; long text steps are only clipped when they become tool noise.
    for turn in turns.iter_mut() {
        for step in &mut turn.steps { if step.kind == "text" { step.detail = clip(&step.detail, 4000); } }
    }
    transcript
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn completed_commentary_is_not_promoted_or_duplicated_as_a_final_reply() {
        let transcript = parse_codex(vec![
            json!({"type":"event_msg","payload":{"type":"task_started","turn_id":"t"}}),
            json!({"type":"event_msg","payload":{"type":"user_message","message":"inspect"}}),
            json!({"type":"event_msg","payload":{"type":"item_completed","turn_id":"t","item":{"id":"progress","type":"AgentMessage","phase":"commentary","content":[{"type":"Text","text":"checking"}]}}}),
            json!({"type":"event_msg","payload":{"type":"task_complete","turn_id":"t","last_agent_message":"checking"}}),
        ].into_iter(), true);
        assert!(transcript.turns[0].answer.is_empty());
        assert_eq!(transcript.turns[0].steps.len(), 1);
        assert_eq!(transcript.turns[0].steps[0].detail, "checking");
    }

    #[test]
    fn tools_after_a_native_final_answer_keep_it_as_progress_until_a_real_final_reply() {
        let parsed = parse_codex(vec![
            json!({"timestamp":"2026-11-28T01:00:00Z","type":"event_msg","payload":{"type":"task_started","turn_id":"t"}}),
            json!({"timestamp":"2026-11-28T01:00:01Z","type":"event_msg","payload":{"type":"user_message","message":"inspect"}}),
            json!({"timestamp":"2026-11-28T01:00:02Z","type":"event_msg","payload":{"type":"item_completed","turn_id":"t","item":{"type":"AgentMessage","id":"early","phase":"final_answer","content":[{"type":"Text","text":"stage result"}]}}}),
            json!({"timestamp":"2026-11-28T01:00:03Z","type":"response_item","payload":{"type":"custom_tool_call","name":"exec","call_id":"call","input":"await tools.exec_command({cmd:'test'})"}}),
            json!({"timestamp":"2026-11-28T01:00:04Z","type":"event_msg","payload":{"type":"item_completed","turn_id":"t","item":{"type":"CommandExecution","id":"inner","command":["test"],"aggregated_output":"output"}}}),
        ].into_iter(), true);
        let turn = &parsed.turns[0];
        assert!(turn.answer.is_empty());
        assert_eq!(turn.steps.iter().find(|step| step.kind == "text").unwrap().detail, "stage result");
        assert_eq!(turn.steps.iter().filter(|step| step.kind == "tool").count(), 1);
    }

    #[test]
    fn late_native_tool_metadata_does_not_demote_a_reply_after_the_tool_started() {
        let parsed = parse_codex(vec![
            json!({"timestamp":"2026-11-28T01:00:00Z","type":"event_msg","payload":{"type":"task_started","turn_id":"t"}}),
            json!({"timestamp":"2026-11-28T01:00:01Z","type":"response_item","payload":{"type":"function_call","name":"exec_command","call_id":"call","arguments":"{\"cmd\":\"test\"}"}}),
            json!({"timestamp":"2026-11-28T01:00:02Z","type":"event_msg","payload":{"type":"item_completed","turn_id":"t","item":{"type":"AgentMessage","id":"answer","phase":"final_answer","content":[{"type":"Text","text":"final result"}]}}}),
            json!({"timestamp":"2026-11-28T01:00:03Z","type":"event_msg","payload":{"type":"item_completed","turn_id":"t","item":{"type":"CommandExecution","id":"call","command":["test"],"aggregated_output":"output"}}}),
        ].into_iter(), true);
        assert_eq!(parsed.turns[0].answer, "final result");
        assert_eq!(parsed.turns[0].steps.len(), 1);
    }

    #[test]
    fn only_native_output_envelopes_supply_exit_codes_not_words_in_program_output() {
        for (output, expected) in [
            ("The manual describes exit code 1.\nExit code: 1", None),
            ("Chunk ID: test\nWall time: 0.25 seconds\nProcess exited with code 1\nOutput:\nfailed", Some(1)),
            ("{\"output\":\"failed\",\"metadata\":{\"exit_code\":2,\"duration_seconds\":0.1}}", Some(2)),
        ] {
            let mut entry = step("tool", "exec_command", "test");
            output_metadata(&mut entry, output, 100);
            assert_eq!(entry.exit_code, expected);
            assert_eq!(entry.status == "failed", expected.is_some());
        }
    }

    #[test]
    fn a_late_final_message_cannot_steal_a_tool_identity_or_its_pending_output() {
        let parsed = parse_codex(vec![
            json!({"type":"event_msg","payload":{"type":"task_started","turn_id":"t"}}),
            json!({"type":"response_item","payload":{"type":"function_call","name":"read","call_id":"call","arguments":"{}"}}),
            json!({"type":"event_msg","payload":{"type":"item_completed","turn_id":"t","item":{"type":"AgentMessage","id":"answer","phase":"final_answer","content":[{"type":"Text","text":"done"}]}}}),
            json!({"type":"response_item","payload":{"type":"function_call_output","call_id":"call","output":"late output"}}),
        ].into_iter(), true);
        assert_eq!(parsed.turns[0].steps[0].call_id, "call");
        assert_eq!(parsed.turns[0].steps[0].output, "late output");
        assert_eq!(parsed.turns[0].answer, "done");
    }

    #[test]
    fn failed_file_changes_preserve_stderr_and_do_not_duplicate_or_count_the_wrapper() {
        let parsed = parse_codex(vec![
            json!({"type":"event_msg","payload":{"type":"user_message","message":"edit"}}),
            json!({"type":"response_item","payload":{"type":"custom_tool_call","name":"exec","call_id":"wrapper","input":"await tools.apply_patch('patch')"}}),
            json!({"type":"event_msg","payload":{"type":"item_completed","item":{"type":"FileChange","id":"patch","status":"failed","changes":{},"stdout":"","stderr":"apply_patch verification failed"}}}),
            json!({"type":"response_item","payload":{"type":"custom_tool_call_output","call_id":"wrapper","output":"apply_patch verification failed"}}),
        ].into_iter(), true);
        assert_eq!(parsed.turns[0].steps.len(), 1);
        assert_eq!(parsed.turns[0].steps[0].output, "apply_patch verification failed");
        assert_eq!(parsed.turns[0].steps[0].status, "failed");
        assert!(parsed.turns[0].changes.is_empty());
    }

    #[test]
    fn mixed_codex_formats_keep_each_turn_and_prefer_inner_tools_with_native_failures() {
        let transcript = parse_codex(vec![
            json!({"timestamp":"2026-11-28T01:00:00Z","type":"event_msg","payload":{"type":"task_started","turn_id":"old"}}),
            json!({"type":"event_msg","payload":{"type":"user_message","id":"legacy-user","message":"old question"}}),
            json!({"type":"response_item","payload":{"type":"reasoning","summary":[{"type":"summary_text","text":"old reasoning"}]}}),
            json!({"type":"event_msg","payload":{"type":"task_complete","last_agent_message":"old answer"}}),
            json!({"timestamp":"2026-11-28T02:00:00Z","type":"event_msg","payload":{"type":"task_started","turn_id":"new"}}),
            json!({"type":"event_msg","payload":{"type":"user_message","id":"raw-user","message":"new question"}}),
            json!({"type":"event_msg","payload":{"type":"item_completed","item":{"type":"UserMessage","id":"typed-user","content":[{"type":"text","text":"new question"}]}}}),
            json!({"type":"response_item","payload":{"type":"custom_tool_call","name":"exec","call_id":"outer","input":"await tools.exec_command({cmd:'cargo test'})"}}),
            json!({"type":"event_msg","payload":{"type":"item_completed","started_at_ms":1000,"completed_at_ms":2000,"item":{"type":"CommandExecution","id":"inner","command":["pwsh","-Command","cargo test"],"cwd":"D:/Demo","status":"failed","exit_code":1,"duration":{"secs":1,"nanos":250000000},"aggregated_output":"test failed"}}}),
            json!({"type":"response_item","payload":{"type":"custom_tool_call_output","call_id":"outer","output":"Script completed\nWall time: 2 seconds\nOutput:\ntest failed"}}),
            json!({"type":"event_msg","payload":{"type":"item_completed","item":{"type":"McpToolCall","id":"mcp","server":"test","tool":"read","arguments":{"file":"demo"},"status":"completed","result":{"content":[{"type":"text","text":"result"}],"isError":true}}}}),
            json!({"type":"event_msg","payload":{"type":"task_complete"}}),
        ].into_iter(), true);
        assert_eq!(transcript.turns.len(), 2);
        assert_eq!(transcript.turns[0].prompt, "old question");
        assert_eq!(transcript.turns[0].steps[0].output, "old reasoning");
        let turn = &transcript.turns[1];
        assert_eq!(turn.user_messages.len(), 1);
        assert_eq!(turn.user_messages[0].id, "typed-user");
        assert_eq!(turn.steps.len(), 2, "the exec envelope must not duplicate its inner tool");
        assert_eq!(turn.steps[0].input, "cargo test");
        assert_eq!(turn.steps[0].exit_code, Some(1));
        assert_eq!(turn.steps[0].duration_ms, Some(1250));
        assert_eq!(turn.steps[0].status, "failed");
        assert_eq!(turn.steps[1].status, "failed");
        assert_eq!(turn.steps[1].output, "result");
        assert!(turn.answer.is_empty(), "a tool output is not a final answer");
    }

    #[test]
    fn tool_previews_recover_full_unicode_input_and_output_from_exact_native_spans() {
        use std::io::Write;
        let mut file = tempfile::NamedTempFile::new().unwrap();
        let output = (0..90).map(|index| format!("{index}: 中文原生输出")).collect::<Vec<_>>().join("\n");
        let command = format!("Get-Content {}", "长路径".repeat(500));
        file.write_all(b"{\"invalid\":\"\xff\"}\n").unwrap();
        for record in [
            json!({"type":"event_msg","payload":{"type":"task_started","turn_id":"t"}}),
            json!({"type":"event_msg","payload":{"type":"item_completed","item":{"type":"CommandExecution","id":"cmd","command":["pwsh","-Command",command],"status":"completed","exit_code":0,"aggregated_output":output}}}),
        ] { writeln!(file, "{record}").unwrap(); }
        let transcript = read_chat_window_priced("codex", file.path().to_str().unwrap(), 40, &ModelPricing::default()).unwrap();
        let tool = &transcript.turns[0].steps[0];
        assert_eq!(tool.output_lines, 90);
        assert!(tool.output_truncated && tool.input_truncated);
        assert!(!tool.output.contains("89:"));
        let full = crate::cli_chat_content::read(file.path(), tool.output_ref.clone().unwrap(), 0).unwrap();
        assert_eq!(full.text, output);
        let full = crate::cli_chat_content::read(file.path(), tool.input_ref.clone().unwrap(), 0).unwrap();
        assert_eq!(full.text, command);
    }

    #[test]
    fn late_typed_tool_result_backfills_without_repeating_the_completed_call() {
        let parsed = parse_codex(vec![
            json!({"type":"event_msg","payload":{"type":"user_message","message":"run"}}),
            json!({"type":"response_item","payload":{"type":"function_call","name":"exec_command","call_id":"call","arguments":"{\"cmd\":\"test\"}"}}),
            json!({"type":"response_item","payload":{"type":"function_call_output","call_id":"call","output":"Process exited with code 1\nOutput:\nfailure"}}),
            json!({"type":"event_msg","payload":{"type":"item_completed","item":{"type":"CommandExecution","id":"call","command":["test"],"status":"failed","exit_code":1,"duration":{"secs":0,"nanos":250000000},"aggregated_output":"failure"}}}),
        ].into_iter(), true);
        assert_eq!(parsed.turns[0].steps.len(), 1);
        assert_eq!(parsed.turns[0].steps[0].duration_ms, Some(250));
        assert_eq!(parsed.turns[0].steps[0].status, "failed");
    }

    #[test]
    fn historical_tool_output_is_attached_to_call() {
        let records = vec![
            serde_json::json!({"type":"user","uuid":"u","message":{"content":"hello"}}),
            serde_json::json!({"type":"assistant","message":{"content":[{"type":"tool_use","id":"call","name":"Bash","input":{"command":"ls"}}]}}),
            serde_json::json!({"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"call","content":"result"}]}}),
        ];
        let parsed = parse_claude(records.into_iter());
        assert_eq!(parsed.turns[0].steps[0].output, "result");
    }

    #[test]
    fn native_chat_preserves_streamed_answers_and_waits_for_current_turn_completion() {
        let message = |id: &str, role: &str, content: &str, seconds: u8| crate::models::CliNativeConversationMessage {
            id: id.into(), role: role.into(), content: content.into(), timestamp: format!("2026-10-16T10:00:{seconds:02}Z"),
        };
        let messages = vec![
            message("1", "user", "first", 0), message("2", "assistant", "first answer", 1),
            message("3", "user", "second", 3), message("4", "assistant", "stream one", 4),
            message("5", "assistant", "stream two", 5),
        ];
        let start = timestamp_ms(&json!({"timestamp":"2026-10-16T10:00:00Z"})).unwrap();
        let pending = from_native_messages(messages.clone(), Some(start + 1000));
        assert!(pending.turns[0].completed_at.is_some());
        assert!(pending.turns[1].completed_at.is_none());
        assert_eq!(pending.turns[1].answer, "stream one\n\nstream two");
        let complete = from_native_messages(messages, Some(start + 6000));
        assert_eq!(complete.turns[1].duration_ms, Some(3000));
    }

    #[test]
    fn claude_api_error_finishes_without_a_duration_record() {
        let transcript = parse_claude(vec![
            json!({"timestamp":"2026-10-16T10:00:00Z","type":"user","message":{"content":"hello"}}),
            json!({"timestamp":"2026-10-16T10:00:01Z","type":"assistant","isApiErrorMessage":true,"message":{"content":[{"type":"text","text":"API Error: unavailable"}]}}),
        ].into_iter());
        assert_eq!(transcript.turns[0].answer, "API Error: unavailable");
        assert!(transcript.turns[0].completed_at.is_some());
        assert!(transcript.turns[0].interrupted);
    }

    #[test]
    fn codex_retry_keeps_running_but_terminal_error_finishes() {
        let mut records = vec![
            json!({"timestamp":"2026-10-16T10:00:00Z","type":"event_msg","payload":{"type":"user_message","message":"hello"}}),
            json!({"timestamp":"2026-10-16T10:00:01Z","type":"event_msg","payload":{"type":"error","message":"retrying","will_retry":true}}),
        ];
        assert!(parse_codex(records.clone().into_iter(), false).turns[0].completed_at.is_none());
        records.push(json!({"timestamp":"2026-10-16T10:00:02Z","type":"event_msg","payload":{"type":"error","message":"request failed"}}));
        let transcript = parse_codex(records.into_iter(), false);
        assert_eq!(transcript.turns[0].answer, "request failed");
        assert!(transcript.turns[0].completed_at.is_some());
    }

    #[test]
    fn restores_v2_spawn_links_from_legacy_and_paginated_rollouts() {
        for activity in [
            json!({"type":"sub_agent_activity","kind":"started","event_id":"call","agent_thread_id":"child"}),
            json!({"type":"item_completed","turn_id":"turn","item":{"type":"SubAgentActivity","kind":"started","id":"call","agent_thread_id":"child"}}),
        ] {
            let transcript = parse_codex(vec![
                json!({"type":"event_msg","payload":{"type":"task_started","turn_id":"turn"}}),
                json!({"type":"response_item","payload":{"type":"function_call","name":"spawn_agent","call_id":"call","arguments":"{\"message\":\"inspect files\",\"task_name\":\"inspect\"}"}}),
                json!({"type":"event_msg","payload":activity}),
            ].into_iter(), true);
            assert_eq!(transcript.agent_calls["call"]["message"], "inspect files");
            assert_eq!(transcript.agent_links[0]["id"], "child");
            assert_eq!(transcript.agent_links[0]["turnId"], "turn");
        }
    }

    #[test]
    fn distinguishes_encrypted_v2_tasks_from_explicit_plaintext_and_v1_tasks() {
        for (namespace, encrypted_args, encrypted) in [
            ("collaboration", Value::Null, true),
            ("collaboration", json!(["message"]), true),
            ("collaboration", json!([]), false),
            ("multi_agent_v1", Value::Null, false),
        ] {
            let transcript = parse_codex(vec![json!({"type":"response_item","payload":{
                "type":"function_call","namespace":namespace,"name":"spawn_agent","call_id":"call",
                "arguments":"{\"message\":\"task body\"}","encrypted_function_args":encrypted_args,
            }})].into_iter(), false);
            assert_eq!(transcript.agent_calls["call"]["encrypted"], encrypted);
        }
    }

    #[test]
    fn codex_preserves_mid_turn_user_receipts_in_both_log_formats() {
        for has_items in [false, true] {
            let user = |id: &str, text: &str, seconds: u8| {
                let payload = if has_items {
                    json!({"type":"item_completed","turn_id":"t1","item":{"type":"UserMessage","id":id,"content":[{"type":"text","text":text}]}})
                } else { json!({"type":"user_message","id":id,"message":text}) };
                json!({"timestamp":format!("2026-10-16T10:00:{seconds:02}Z"),"type":"event_msg","payload":payload})
            };
            let long = "supplement ".repeat(100);
            let parsed = parse_codex(vec![
                json!({"timestamp":"2026-10-16T10:00:00Z","type":"event_msg","payload":{"type":"task_started","turn_id":"t1"}}),
                user("u1", "first", 1), user("u2", &long, 30), user("u2", &long, 30), user("u3", &long, 31),
                json!({"timestamp":"2026-10-16T10:00:40Z","type":"event_msg","payload":{"type":"task_complete","turn_id":"t1"}}),
            ].into_iter(), has_items);
            assert_eq!(parsed.turns.len(), 1);
            let turn = &parsed.turns[0];
            assert_eq!(turn.prompt, "first");
            assert_eq!(turn.user_messages.len(), 3);
            assert_eq!(turn.user_messages[1].id, "u2");
            assert_eq!(turn.user_messages[2].at - turn.user_messages[1].at, 1000);
            assert_eq!(turn.steps.len(), 2);
            assert_eq!(turn.steps[0].kind, "user");
            assert_eq!(turn.steps[0].detail, long);
            assert!(turn.completed_at.is_some());
        }
    }

    #[test]
    fn usage_counts_codex_deltas_and_claude_message_updates_once() {
        let token = |input, cached, output| json!({"input_tokens":input,"cached_input_tokens":cached,"output_tokens":output});
        let records = vec![
            json!({"type":"event_msg","payload":{"type":"task_started","turn_id":"t1"}}),
            json!({"type":"event_msg","payload":{"type":"item_completed","item":{"type":"UserMessage","content":[{"type":"text","text":"one"}]}}}),
            json!({"type":"event_msg","payload":{"type":"token_count","info":{"total_token_usage":token(100,40,10),"last_token_usage":token(100,40,10)}}}),
            json!({"type":"event_msg","payload":{"type":"token_count","info":{"total_token_usage":token(150,60,15),"last_token_usage":token(50,20,5)}}}),
            json!({"type":"event_msg","payload":{"type":"task_complete"}}),
            json!({"type":"event_msg","payload":{"type":"task_started","turn_id":"t2"}}),
            json!({"type":"event_msg","payload":{"type":"item_completed","item":{"type":"UserMessage","content":[{"type":"text","text":"two"}]}}}),
            json!({"type":"event_msg","payload":{"type":"token_count","info":{"total_token_usage":token(180,70,19),"last_token_usage":token(30,10,4)}}}),
        ];
        let parsed = parse_codex(records.into_iter(), true);
        let first = parsed.turns[0].usage.as_ref().unwrap();
        assert_eq!((first.input_tokens, first.cache_read_tokens, first.output_tokens), (Some(90), Some(60), Some(15)));
        let second = parsed.turns[1].usage.as_ref().unwrap();
        assert_eq!((second.input_tokens, second.cache_read_tokens, second.output_tokens), (Some(20), Some(10), Some(4)));
        assert_eq!(second.cost_usd, None);
        let parsed = parse_claude(vec![
            json!({"type":"user","uuid":"u","message":{"content":"hi"}}),
            json!({"type":"assistant","message":{"id":"m1","usage":{"input_tokens":10,"output_tokens":2},"content":[]}}),
            json!({"type":"assistant","message":{"id":"m1","usage":{"input_tokens":10,"output_tokens":4},"content":[]}}),
            json!({"type":"assistant","message":{"id":"m2","usage":{"input_tokens":20,"output_tokens":3,"cache_read_input_tokens":5},"content":[]}}),
        ].into_iter());
        let usage = parsed.turns[0].usage.as_ref().unwrap();
        assert_eq!((usage.input_tokens, usage.output_tokens, usage.cache_read_tokens), (Some(30), Some(7), Some(5)));
    }

    fn test_prices() -> ModelPricing {
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        conn.execute_batch("CREATE TABLE model_pricing(model_id TEXT, input_cost_per_million TEXT, output_cost_per_million TEXT, cache_read_cost_per_million TEXT, cache_creation_cost_per_million TEXT);
            INSERT INTO model_pricing VALUES ('gpt-6.1-sol','2','10','0.1','2.5'), ('gpt-6.2-astra','8','40','0.4','10');").unwrap();
        ModelPricing::from_connection(&conn).unwrap()
    }

    #[test]
    fn prices_codex_requests_with_their_own_model_and_excludes_duplicate_counts() {
        let token = |input, cached, output| json!({"input_tokens":input,"cached_input_tokens":cached,"output_tokens":output});
        let first = token(311381,310000,452);
        let total = token(311481,310050,462);
        let parsed = parse_codex_priced(vec![
            json!({"type":"event_msg","payload":{"type":"task_started","turn_id":"t"}}),
            json!({"type":"event_msg","payload":{"type":"item_completed","item":{"type":"UserMessage","content":[{"type":"text","text":"hi"}]}}}),
            json!({"type":"turn_context","payload":{"model":"gpt-6.1-sol","effort":"high"}}),
            json!({"type":"event_msg","payload":{"type":"token_count","info":{"total_token_usage":first,"last_token_usage":first}}}),
            json!({"type":"event_msg","payload":{"type":"token_count","info":{"total_token_usage":first,"last_token_usage":first}}}),
            json!({"type":"turn_context","payload":{"model":"gpt-6.2-astra"}}),
            json!({"type":"event_msg","payload":{"type":"token_count","info":{"total_token_usage":total}}}),
        ].into_iter(), true, &test_prices());
        let usage = parsed.turns[0].usage.as_ref().unwrap();
        assert!((usage.cost_usd.unwrap() - (0.038282 + 0.00082)).abs() < 1e-12);
        assert!(usage.cost_estimated);
        assert_eq!(usage.input_tokens, Some(1431));
    }

    #[test]
    fn prices_claude_stream_updates_once_including_cache_writes() {
        let parsed = parse_claude_priced(vec![
            json!({"type":"user","uuid":"u","message":{"content":"hi"}}),
            json!({"type":"assistant","message":{"id":"a","model":"gpt-6.1-sol","usage":{"input_tokens":100,"output_tokens":2,"cache_read_input_tokens":200,"cache_creation_input_tokens":40}}}),
            json!({"type":"assistant","message":{"id":"a","model":"gpt-6.1-sol","usage":{"input_tokens":100,"output_tokens":5,"cache_read_input_tokens":200,"cache_creation_input_tokens":40}}}),
            json!({"type":"assistant","message":{"id":"b","model":"gpt-6.2-astra","usage":{"input_tokens":10,"output_tokens":1}}}),
        ].into_iter(), &test_prices());
        let usage = parsed.turns[0].usage.as_ref().unwrap();
        assert!((usage.cost_usd.unwrap() - 0.00049).abs() < 1e-12);
        assert!(usage.cost_estimated);
    }

    #[test]
    fn preserves_native_cost_and_does_not_present_partial_estimates() {
        let prices = test_prices();
        let native = ChatUsage::from_native(&json!({"input_tokens":1,"output_tokens":1,"cost":0}), false).unwrap().estimate(&prices, "gpt-6.1-sol");
        assert_eq!(native.cost_usd, Some(0.0));
        assert!(!native.cost_estimated);
        let mut sum = ChatUsage::default();
        let tokens = ChatUsage::from_native(&json!({"input_tokens":100,"output_tokens":10}), false).unwrap();
        sum.add(&tokens.clone().estimate(&prices, "unknown"));
        sum.add(&tokens.estimate(&prices, "gpt-6.1-sol"));
        assert_eq!(sum.cost_usd, None);
    }

    #[test]
    fn price_changes_invalidate_unchanged_native_log_and_page_versions() {
        use std::io::Write;
        let mut log = tempfile::NamedTempFile::new().unwrap();
        writeln!(log, "{}", json!({"type":"user","uuid":"u","message":{"content":"hi"}})).unwrap();
        writeln!(log, "{}", json!({"type":"assistant","message":{"model":"gpt-6.1-sol","usage":{"input_tokens":100,"output_tokens":10},"content":[{"type":"text","text":"done"}]}})).unwrap();
        let source = log.path().to_str().unwrap();
        let missing = read_chat_window_priced("claude", source, 40, &ModelPricing::default()).unwrap();
        let priced = read_chat_window_priced("claude", source, 40, &test_prices()).unwrap();
        assert_eq!(missing.turns[0].usage.as_ref().unwrap().cost_usd, None);
        assert!((priced.turns[0].usage.as_ref().unwrap().cost_usd.unwrap() - 0.0003).abs() < 1e-12);
        assert_ne!(missing.turns[0].fingerprint, priced.turns[0].fingerprint);
        let cached = read_chat_window_priced("claude", source, 40, &test_prices()).unwrap();
        assert_eq!(priced.turns[0].fingerprint, cached.turns[0].fingerprint);
    }

    #[test]
    fn opencode_usage_sums_messages_and_keeps_unknown_fields_null() {
        use crate::cli_conversations::OpenCodeChatMessage;
        let m = |id: &str, role: &str, usage: Value| OpenCodeChatMessage { id: id.into(), role: role.into(), timestamp: 1, parts: vec![json!({"type":"text","text":"hello"})], usage };
        let transcript = parse_opencode_chat(vec![m("u", "user", json!({})), m("a", "assistant", json!({"tokens":{"input":40,"output":5,"cache":{"read":8,"write":2}},"cost":0.03})), m("b", "assistant", json!({"tokens":{"input":20,"output":3},"cost":0.02}))], 40);
        let usage = transcript.turns[0].usage.as_ref().unwrap();
        assert_eq!((usage.input_tokens, usage.output_tokens, usage.cache_read_tokens, usage.cache_write_tokens), (Some(60), Some(8), Some(8), Some(2)));
        assert!((usage.cost_usd.unwrap() - 0.05).abs() < 1e-9);
        assert!(!usage.cost_estimated);
    }

    #[test]
    fn codex_items_become_steps_and_final_answer() {
        let records = vec![
            json!({"timestamp":"2026-10-16T10:00:00Z","type":"turn_context","payload":{"model":"gpt-6.1-sol","collaboration_mode":{"settings":{"reasoning_effort":"high"}}}}),
            json!({"timestamp":"2026-10-16T10:00:00Z","type":"event_msg","payload":{"type":"task_started","turn_id":"t1","started_at":1792144800}}),
            json!({"timestamp":"2026-10-16T10:00:01Z","type":"event_msg","payload":{"type":"item_completed","turn_id":"t1","item":{"type":"UserMessage","content":[{"type":"text","text":"say hi"}]}}}),
            json!({"timestamp":"2026-10-16T10:00:02Z","type":"event_msg","payload":{"type":"item_completed","turn_id":"t1","item":{"type":"CommandExecution","command":["pwsh.exe","-Command","Get-ChildItem"]}}}),
            json!({"timestamp":"2026-10-16T10:00:03Z","type":"event_msg","payload":{"type":"item_completed","turn_id":"t1","item":{"type":"AgentMessage","phase":"final_answer","content":[{"type":"Text","text":"hi"}]}}}),
            json!({"timestamp":"2026-10-16T10:00:04Z","type":"event_msg","payload":{"type":"task_complete","turn_id":"t1","duration_ms":4000,"completed_at":1792144804}}),
        ];
        let transcript = parse_codex(records.into_iter(), true);
        assert_eq!(transcript.model, "gpt-6.1-sol high");
        let turn = &transcript.turns[0];
        assert_eq!((turn.prompt.as_str(), turn.answer.as_str(), turn.duration_ms), ("say hi", "hi", Some(4000)));
        assert_eq!(turn.steps[0].detail, "Get-ChildItem");
    }

    #[test]
    fn claude_final_text_after_tools_is_the_answer() {
        let records = vec![
            json!({"timestamp":"2026-10-16T10:00:00Z","type":"user","promptId":"p1","message":{"role":"user","content":"fix it"}}),
            json!({"timestamp":"2026-10-16T10:00:01Z","type":"assistant","message":{"model":"claude-opus-5-5","content":[{"type":"text","text":"looking"},{"type":"tool_use","name":"Bash","input":{"command":"ls"}}]}}),
            json!({"timestamp":"2026-10-16T10:00:02Z","type":"user","message":{"role":"user","content":[{"type":"tool_result","content":"a"}]}}),
            json!({"timestamp":"2026-10-16T10:00:03Z","type":"assistant","message":{"model":"claude-opus-5-5","content":[{"type":"text","text":"done"}]}}),
            json!({"timestamp":"2026-10-16T10:00:04Z","type":"system","subtype":"turn_duration","durationMs":4000}),
        ];
        let transcript = parse_claude(records.into_iter());
        assert_eq!(transcript.model, "claude-opus-5-5");
        let turn = &transcript.turns[0];
        assert_eq!((turn.answer.as_str(), turn.steps.len(), turn.duration_ms), ("done", 2, Some(4000)));
        assert_eq!(turn.steps[1].detail, "ls");
    }
}

/// A bounded window over the complete native history. Unchanged polls carry no text.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatPage {
    revision: String,
    has_more: bool,
    versions: HashMap<String, String>,
    order: Vec<String>,
    transcript: Option<ChatTranscript>,
}

fn turn_fingerprint(turn: &ChatTurn) -> String {
    use std::hash::{Hash, Hasher};
    let mut hash = std::collections::hash_map::DefaultHasher::new();
    serde_json::to_vec(turn).unwrap_or_default().hash(&mut hash);
    format!("{:x}", hash.finish())
}

pub(crate) fn page_chat(mut transcript: ChatTranscript, revision: Option<String>, limit: usize, known: HashMap<String, String>) -> ChatPage {
    use std::hash::{Hash, Hasher};
    let total = transcript.turns.len();
    let start = total.saturating_sub(limit.max(1));
    transcript.turns.drain(..start);
    let order = transcript.turns.iter().map(|turn| turn.id.clone()).collect();
    let versions: HashMap<String, String> = transcript.turns.iter().map(|turn| {
        (turn.id.clone(), if turn.fingerprint.is_empty() { turn_fingerprint(turn) } else { turn.fingerprint.clone() })
    }).collect();
    let mut hash = std::collections::hash_map::DefaultHasher::new();
    transcript.source.hash(&mut hash);
    transcript.model.hash(&mut hash);
    transcript.native_turn_id.hash(&mut hash);
    transcript.codex_runtime.hash(&mut hash);
    serde_json::to_vec(&transcript.agents).unwrap_or_default().hash(&mut hash);
    transcript.agent_error.hash(&mut hash);
    for turn in &transcript.turns { turn.id.hash(&mut hash); versions.get(&turn.id).hash(&mut hash); }
    let current = format!("{:x}:{start}", hash.finish());
    let changed = revision.as_deref() != Some(current.as_str());
    transcript.turns.retain(|turn| known.get(&turn.id) != versions.get(&turn.id));
    ChatPage { revision: current, has_more: total > limit, versions, order, transcript: changed.then_some(transcript) }
}

#[cfg(test)]
mod page_tests {
    use super::*;
    use std::io::Write;

    #[test]
    fn native_turns_render_without_disk_and_reconcile_rapid_turns_once() {
        let mut transcript = ChatTranscript::default();
        let mut live: crate::codex_agents::LiveChatTurn = serde_json::from_value(serde_json::json!({
            "id":"first", "startedAt":1000, "userMessages":[{"id":"u1","text":"hello","at":1000}],
            "messages":[{"id":"a1","text":"streamed answer"}], "activeMessage":"a1", "completedAt":null, "interrupted":false
        })).unwrap();
        apply_live_turn(&mut transcript, &live);
        assert_eq!(transcript.turns[0].prompt, "hello");
        assert_eq!(transcript.turns[0].answer, "streamed answer");
        live.completed_at = Some(1500);
        apply_live_turn(&mut transcript, &live);
        assert_eq!(transcript.turns[0].completed_at, Some(1500));
        let mut second = live.clone();
        second.id = "second".into(); second.started_at = 1600; second.completed_at = None;
        second.user_messages[0].id = "u2".into();
        second.messages[0].text = "second answer".into();
        apply_live_turn(&mut transcript, &second);
        assert_eq!(transcript.turns.len(), 2);
        apply_live_turn(&mut transcript, &live);
        apply_live_turn(&mut transcript, &second);
        assert_eq!(transcript.turns.len(), 2);
        assert_eq!(transcript.turns[1].user_messages.len(), 1);
        transcript.turns[1].completed_at = Some(2000);
        transcript.turns[1].answer = "persisted answer".into();
        apply_live_turn(&mut transcript, &second);
        assert_eq!(transcript.turns[1].answer, "persisted answer");
        let mut stale = live.clone(); stale.id = "unknown-old".into(); stale.started_at = 500;
        apply_live_turn(&mut transcript, &stale);
        assert_eq!(transcript.turns.len(), 2);
    }

    #[test]
    fn growing_log_reads_and_decodes_only_appended_bytes_and_keeps_absolute_spans() {
        let mut file = tempfile::NamedTempFile::new().unwrap();
        for index in 0..90 {
            writeln!(file, "{}", serde_json::json!({"type":"user", "uuid":format!("u{index}"), "timestamp":"2026-10-16T10:00:00Z",
                "message":{"role":"user","content":format!("prompt {index} {}", "x".repeat(2000))}})).unwrap();
        }
        let path = file.path().to_str().unwrap().to_owned();
        let prices = ModelPricing::default();
        assert_eq!(read_chat_window_priced("claude", &path, 40, &prices).unwrap().turns.len(), 41);
        let begin = file.as_file().metadata().unwrap().len();
        let line = format!("{}\n", serde_json::json!({"type":"assistant","timestamp":"2026-10-16T10:00:01Z",
            "message":{"content":[{"type":"tool_use","id":"tool","name":"Bash","input":{"command":format!("echo 新文字 {}", "x".repeat(2000))}}]}}));
        LOG_READ_BYTES.with(|total| total.set(0)); LOG_DECODED.with(|total| total.set(0));
        file.write_all(line.as_bytes()).unwrap(); file.flush().unwrap();
        let updated = read_chat_window_priced("claude", &path, 40, &prices).unwrap();
        LOG_READ_BYTES.with(|total| assert!(total.get() < line.len() + 1024, "old history was reread: {} bytes", total.get()));
        LOG_DECODED.with(|total| assert_eq!(total.get(), 1, "old records were decoded again"));
        let reference = updated.turns.last().unwrap().steps[0].input_ref.as_ref().unwrap();
        assert_eq!(reference.offset, begin);
        assert_eq!(reference.length, line.len() as u64);
        let full = crate::cli_chat_content::read(Path::new(&path), reference.clone(), 0).unwrap();
        assert!(full.text.contains("新文字"));
    }

    #[test]
    fn partial_unicode_and_unterminated_records_are_not_lost_or_duplicated() {
        let mut file = tempfile::NamedTempFile::new().unwrap();
        writeln!(file, "{}", serde_json::json!({"type":"user","uuid":"u","timestamp":"2026-10-16T10:00:00Z","message":{"content":"hello"}})).unwrap();
        let path = file.path().to_str().unwrap().to_owned();
        let prices = ModelPricing::default();
        read_chat_window_priced("claude", &path, 40, &prices).unwrap();
        let line = serde_json::json!({"type":"assistant","timestamp":"2026-10-16T10:00:01Z","message":{"content":[{"type":"text","text":"新文字"}]}}).to_string();
        let split = line.find('新').unwrap() + 1;
        file.write_all(&line.as_bytes()[..split]).unwrap(); file.flush().unwrap();
        assert!(read_chat_window_priced("claude", &path, 40, &prices).unwrap().turns[0].answer.is_empty());
        file.write_all(&line.as_bytes()[split..]).unwrap(); file.flush().unwrap();
        let actual = read_chat_window_priced("claude", &path, 40, &prices).unwrap();
        assert_eq!(actual.turns[0].steps[0].detail, "新文字");
        file.write_all(b"\n").unwrap(); file.flush().unwrap();
        let complete = read_chat_window_priced("claude", &path, 40, &prices).unwrap();
        assert_eq!(complete.turns[0].steps.len(), 1);
        assert_eq!(complete.turns[0].steps[0].detail, "新文字");
        writeln!(file, "{}", serde_json::json!({"type":"system","subtype":"turn_duration","timestamp":"2026-10-16T10:00:02Z","durationMs":2000})).unwrap();
        file.flush().unwrap();
        assert_eq!(read_chat_window_priced("claude", &path, 40, &prices).unwrap().turns[0].answer, "新文字");
        file.as_file().set_len(0).unwrap();
        file.as_file_mut().seek(SeekFrom::Start(0)).unwrap();
        writeln!(file, "{}", serde_json::json!({"type":"user","uuid":"replacement","message":{"content":"replacement"}})).unwrap();
        file.flush().unwrap();
        let replaced = read_chat_window_priced("claude", &path, 40, &prices).unwrap();
        assert_eq!(replaced.turns.len(), 1);
        assert_eq!(replaced.turns[0].prompt, "replacement");
    }

    #[test]
    fn streamed_text_changes_cached_page_versions_and_hands_over_without_duplicates() {
        let disk = ChatTranscript { turns: vec![ChatTurn { id: "t".into(), prompt: "inspect".into(), fingerprint: "disk".into(),
            steps: vec![step("text", "说明", "checking")], ..Default::default() }], ..Default::default() };
        let mut live: crate::codex_agents::LiveChatTurn = serde_json::from_value(serde_json::json!({
            "id":"t", "activeMessage":"reply", "completedAt":null, "interrupted":false,
            "messages":[{"id":"progress","phase":"commentary","text":"checking"},{"id":"reply","phase":null,"text":"first"}]
        })).unwrap();
        let mut first = disk.clone();
        apply_live_turn(&mut first, &live);
        assert_eq!(first.turns[0].steps.len(), 1);
        assert_eq!(first.turns[0].answer, "first");
        let page = page_chat(first, None, 40, HashMap::new());
        live.messages[1].text.push_str(" second");
        let mut next = disk.clone();
        apply_live_turn(&mut next, &live);
        let updated = page_chat(next, Some(page.revision), 40, page.versions);
        assert_eq!(updated.transcript.unwrap().turns[0].answer, "first second");
        let mut persisted = disk.clone();
        persisted.turns[0].answer = "first second complete".into();
        apply_live_turn(&mut persisted, &live);
        assert_eq!(persisted.turns[0].steps.len(), 1);
        assert_eq!(persisted.turns[0].answer, "first second complete", "a delayed live snapshot cannot shorten the persisted reply");
        live.messages[1].phase = Some("commentary".into());
        live.active_message = None;
        let mut reclassified = disk.clone();
        apply_live_turn(&mut reclassified, &live);
        assert!(reclassified.turns[0].answer.is_empty());
        assert_eq!(reclassified.turns[0].steps.len(), 2);
        let mut completed = disk.clone();
        completed.turns[0].completed_at = Some(100);
        completed.turns[0].answer = "authoritative".into();
        apply_live_turn(&mut completed, &live);
        assert_eq!(completed.turns[0].answer, "authoritative");
        live.id = "other".into();
        let mut other = disk;
        apply_live_turn(&mut other, &live);
        assert!(other.turns[0].answer.is_empty());
    }

    #[test]
    fn pages_reach_before_eight_megabytes_and_keep_old_reader_bounded() {
        let mut source = tempfile::NamedTempFile::new().unwrap();
        let answer = "a".repeat(160_000);
        for index in 0..70 {
            for record in [
                serde_json::json!({"timestamp":"2026-10-16T10:00:00Z","type":"user","promptId":format!("p{index}"),"uuid":format!("p{index}"),"message":{"role":"user","content":format!("prompt {index}")}}),
                serde_json::json!({"timestamp":"2026-10-16T10:00:01Z","type":"assistant","message":{"content":[{"type":"text","text":answer}]}}),
                serde_json::json!({"timestamp":"2026-10-16T10:00:02Z","type":"system","subtype":"turn_duration","durationMs":2000}),
            ] { writeln!(source, "{record}").unwrap(); }
        }
        assert!(source.as_file().metadata().unwrap().len() > 8 * 1024 * 1024);
        let path = source.path().to_str().unwrap();
        let recent = read_chat_window("claude", path, 40).unwrap();
        assert_eq!(recent.turns.len(), 41);
        assert!(recent.turns.iter().all(|turn| !turn.fingerprint.is_empty()));
        let cached = read_chat_window("claude", path, 40).unwrap();
        assert_eq!(recent.turns[0].fingerprint, cached.turns[0].fingerprint);
        assert_eq!(read_chat("claude", path).unwrap().turns.len(), 40);
        let full = read_chat_window("claude", path, 80).unwrap();
        assert_eq!(full.turns.len(), 70);
        assert_eq!(full.turns[0].prompt, "prompt 0");
        assert_eq!(full.turns[0].answer.len(), answer.len());
    }

    #[test]
    fn history_window_accepts_more_than_one_thousand_turns() {
        let mut source = tempfile::NamedTempFile::new().unwrap();
        for index in 0..1100 {
            writeln!(source, "{}", serde_json::json!({"type":"user","uuid":format!("p{index}"),"message":{"content":format!("prompt {index}")}})).unwrap();
            writeln!(source, "{}", serde_json::json!({"type":"system","subtype":"turn_duration","durationMs":1})).unwrap();
        }
        let result = read_chat_window("claude", source.path().to_str().unwrap(), 1040).unwrap();
        assert_eq!(result.turns.len(), 1041);
        assert_eq!(result.turns[0].prompt, "prompt 59");
    }

    #[test]
    fn unchanged_pages_have_no_text_and_updates_only_send_changed_turns() {
        let mut transcript = ChatTranscript { turns: (0..240).map(|index| ChatTurn {
            id: format!("t{index}"), answer: format!("answer {index}"), ..Default::default()
        }).collect(), ..Default::default() };
        let first = page_chat(transcript.clone(), None, 240, HashMap::new());
        assert_eq!(first.transcript.as_ref().unwrap().turns.len(), 240);
        let unchanged = page_chat(transcript.clone(), Some(first.revision.clone()), 240, first.versions.clone());
        assert!(unchanged.transcript.is_none());
        let mut rebound = transcript.clone();
        rebound.source = Some("new-source".into());
        let changed_source = page_chat(rebound, Some(first.revision.clone()), 240, first.versions.clone());
        assert_eq!(changed_source.transcript.unwrap().source.as_deref(), Some("new-source"));
        transcript.turns[239].answer = "updated".into();
        let updated = page_chat(transcript, Some(first.revision), 240, first.versions);
        let delta = updated.transcript.unwrap();
        assert_eq!(delta.turns.len(), 1);
        assert_eq!(delta.turns[0].id, "t239");
        assert_eq!(updated.order.len(), 240);
    }
}
#[cfg(test)]
mod edit_record_tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn codex_patches_require_a_matching_success_result_even_with_items() {
        let patch = "*** Begin Patch\n*** Update File: a.txt\n@@\n-old\n+new\n*** End Patch";
        let code = format!("await tools.apply_patch({})", serde_json::to_string(patch).unwrap());
        let records = vec![
            json!({"type":"event_msg", "payload":{"type":"task_started", "turn_id":"t"}}),
            json!({"type":"response_item", "payload":{"type":"function_call", "call_id":"c", "name":"exec", "arguments":json!({"code":code}).to_string()}}),
            json!({"type":"response_item", "payload":{"type":"function_call_output", "call_id":"c", "output":"Success. Updated the following files:\nM a.txt"}}),
            json!({"type":"event_msg", "payload":{"type":"item_completed", "item":{"type":"UserMessage", "id":"u", "content":[{"text":"hello"}]}}}),
        ];
        let transcript = parse_codex(records.clone().into_iter(), true);
        assert_eq!(transcript.turns[0].changes.len(), 1);
        let mut failed = records; failed[2]["payload"]["output"] = json!("Patch failed");
        assert!(parse_codex(failed.into_iter(), true).turns[0].changes.is_empty());
    }
    #[test]
    fn native_completed_file_change_supersedes_unproven_wrapper() {
        let patch = "*** Begin Patch\n*** Update File: a.txt\n@@\n-old\n+new\n*** End Patch";
        let code = format!("text(await tools.apply_patch({}))", serde_json::to_string(patch).unwrap());
        let mut records = vec![
            json!({"type":"event_msg", "payload":{"type":"task_started", "turn_id":"t"}}),
            json!({"type":"response_item", "payload":{"type":"custom_tool_call", "call_id":"c", "name":"exec", "input":code}}),
            json!({"type":"event_msg", "payload":{"type":"item_completed", "item":{"type":"FileChange", "status":"completed", "changes":{"D:\\project\\a.txt":{"type":"update", "unified_diff":"@@ -1 +1 @@\n-old\r\n+new\r\n", "move_path":null}}}}}),
            json!({"type":"response_item", "payload":{"type":"custom_tool_call_output", "call_id":"c", "output":"{}"}}),
        ];
        let transcript = parse_codex(records.clone().into_iter(), true);
        assert_eq!(transcript.turns[0].changes.len(), 1);
        assert!(transcript.turns[0].changes[0].supported);
        records.remove(2);
        let candidate = parse_codex(records.into_iter(), true);
        assert_eq!(candidate.turns[0].changes.len(), 1);
        assert!(!candidate.turns[0].changes[0].supported);
        assert!(candidate.turns[0].changes[0].kind.starts_with("unconfirmed-"));
    }
    #[test]
    fn claude_edit_requires_success_result() {
        let records = vec![
            json!({"type":"user","uuid":"u","message":{"content":"hello"}}),
            json!({"type":"assistant","message":{"content":[{"type":"tool_use","id":"c","name":"Edit","input":{"file_path":"a","old_string":"old","new_string":"new"}}]}}),
            json!({"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"c","content":"done"}]}}),
        ];
        assert_eq!(parse_claude(records.clone().into_iter()).turns[0].changes.len(), 1);
        let mut failed = records; failed[2]["message"]["content"][0]["is_error"] = json!(true);
        assert!(parse_claude(failed.into_iter()).turns[0].changes.is_empty());
    }
}
