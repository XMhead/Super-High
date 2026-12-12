//! Codex CLI 0.174.0 side chats are forks with a model-visible history boundary.
use serde::Serialize;
use serde_json::{json, Value};

pub(crate) const SOURCE: &str = "tui_side_chat";
const BOUNDARY: &str = "Side conversation boundary.";
const POLICY: &str = "You are in a side conversation. Answer questions and do lightweight, non-mutating exploration independently of the parent thread. Treat inherited history as reference only. Do not continue inherited tasks, tool calls, approvals, plans or edits. Do not use sub-agents. Only user messages submitted after the side conversation boundary are active. Only change files or request broader permissions if explicitly requested in this side conversation.";

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SideChat {
    pub id: String,
    #[serde(skip)]
    pub parent: String,
    pub title: String,
    pub opened: u64,
    #[serde(skip)]
    pub created_at: i64,
}

impl SideChat {
    pub fn from_thread(thread: &Value, parent: &str, opened: u64, inherit_name: bool) -> Option<Self> {
        let id = thread["id"].as_str()?.to_owned();
        let title = if inherit_name { "" } else { thread["name"].as_str().unwrap_or_default() }.to_owned();
        Some(Self { id, parent: parent.to_owned(), title, opened, created_at: thread["createdAt"].as_i64().unwrap_or_default() })
    }

    pub fn remember_prompt(&mut self, item: &Value) {
        if !self.title.is_empty() || item["type"] != "userMessage" { return; }
        if let Some(line) = item["content"].as_array().into_iter().flatten().filter_map(|part| part["text"].as_str())
            .flat_map(str::lines).map(str::trim).find(|line| !line.is_empty() && *line != BOUNDARY) {
            self.title = line.chars().take(160).collect();
        }
    }
}

pub(crate) fn fork_params(root: &str) -> Value {
    json!({"threadId":root,"attachToSource":true,"threadSource":SOURCE,"excludeTurns":true})
}

pub(crate) fn boundary_params(child: &str) -> Value {
    json!({"threadId":child,"items":[
        {"type":"message","role":"developer","content":[{"type":"input_text","text":format!("<side_conversation>\n{POLICY}\n</side_conversation>")}]},
        {"type":"message","role":"user","content":[{"type":"input_text","text":format!("{BOUNDARY}\n\nEverything before this boundary is inherited context for reference only. Follow instructions and answer questions submitted after this boundary.")}]}
    ]})
}

pub(crate) fn is_boundary(params: &Value) -> bool {
    let Some(items) = params["items"].as_array() else { return false };
    matches!(items.as_slice(), [policy, boundary]
        if policy["role"] == "developer"
            && policy["content"][0]["text"].as_str().is_some_and(|text| text.starts_with("<side_conversation>"))
            && boundary["role"] == "user"
            && boundary["content"][0]["text"].as_str().and_then(|text| text.lines().next()) == Some(BOUNDARY))
}
