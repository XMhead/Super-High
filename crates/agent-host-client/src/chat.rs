use std::{
    collections::HashMap,
    path::{Path, PathBuf},
};

use anyhow::Result;
use serde::{Deserialize, Serialize};

use crate::{Client, Record, desktop::request_helper};

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatPageRequest {
    pub revision: Option<String>,
    pub limit: usize,
    pub known: HashMap<String, String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatPage {
    pub revision: String,
    pub has_more: bool,
    pub versions: HashMap<String, String>,
    pub order: Vec<String>,
    pub transcript: Option<ChatTranscript>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatTranscript {
    pub source: Option<String>,
    pub model: String,
    pub turns: Vec<ChatTurn>,
    #[serde(default)]
    pub agents: Vec<ChatAgent>,
    #[serde(default)]
    pub agent_error: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatTurn {
    pub id: String,
    pub prompt: String,
    pub steps: Vec<ChatStep>,
    pub answer: String,
    #[serde(default)]
    pub started_at: Option<i64>,
    pub completed_at: Option<i64>,
    #[serde(default)]
    pub duration_ms: Option<i64>,
    pub interrupted: bool,
    #[serde(default)]
    pub usage: Option<ChatUsage>,
    #[serde(default)]
    pub changes: Vec<crate::chat_edits::PatchFile>,
}

#[derive(Default, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct ChatUsage {
    pub input_tokens: Option<u64>,
    pub output_tokens: Option<u64>,
    pub cache_read_tokens: Option<u64>,
    pub cache_write_tokens: Option<u64>,
    pub cost_usd: Option<f64>,
    pub cost_estimated: bool,
}

#[derive(Default, Deserialize, PartialEq, Eq)]
#[serde(default, rename_all = "camelCase")]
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
    pub steps: Vec<ChatAgentStep>,
    pub answer: String,
    pub error: String,
    pub history_error: String,
}

#[derive(Default, Deserialize, PartialEq, Eq)]
#[serde(default, rename_all = "camelCase")]
pub struct ChatAgentStep {
    pub id: String,
    pub kind: String,
    pub title: String,
    pub detail: String,
    pub output: String,
    pub status: String,
    pub truncated: bool,
}

#[derive(Deserialize)]
pub struct ChatStep {
    pub kind: String,
    pub title: String,
    pub detail: String,
    #[serde(default)]
    pub output: String,
}

#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConversationSummary {
    pub id: String,
    pub title: String,
    pub cwd: String,
    pub provider_kind: String,
    pub source_path: String,
    pub updated_at: String,
    pub native_session_id: Option<String>,
    #[serde(default)]
    pub resume_supported: bool,
}

#[derive(Clone, Debug, Default, Deserialize, PartialEq)]
#[serde(default, rename_all = "camelCase")]
pub struct ChatControls {
    pub model: Option<String>,
    pub effort: Option<String>,
    pub models: Vec<ChatModel>,
    pub context: Option<ChatContext>,
}

#[derive(Clone, Debug, Default, Deserialize, Eq, PartialEq)]
#[serde(default, rename_all = "camelCase")]
pub struct ChatModel {
    pub id: String,
    pub label: String,
    pub description: String,
    pub efforts: Vec<ChatEffort>,
    pub default_effort: Option<String>,
    pub native_number: Option<u16>,
    pub native_selected: bool,
}

#[derive(Clone, Debug, Default, Deserialize, Eq, PartialEq)]
#[serde(default)]
pub struct ChatEffort {
    pub id: String,
    pub label: String,
    pub description: String,
}

#[derive(Clone, Debug, Default, Deserialize, PartialEq)]
#[serde(default, rename_all = "camelCase")]
pub struct ChatContext {
    pub used_tokens: Option<u64>,
    pub window_tokens: Option<u64>,
    pub input_tokens: Option<u64>,
    pub output_tokens: Option<u64>,
    pub cached_tokens: Option<u64>,
    pub cache_hit_rate: Option<f64>,
    pub segments: Vec<ChatContextSegment>,
}

#[derive(Clone, Debug, Default, Deserialize, PartialEq)]
#[serde(default)]
pub struct ChatContextSegment {
    pub label: String,
    pub tokens: u64,
    pub kind: String,
}

#[derive(Deserialize, Serialize)]
#[serde(tag = "operation", rename_all = "snake_case")]
pub enum ChatHistoryRequest {
    List {
        refresh: bool,
    },
    Read {
        project: PathBuf,
        source: String,
        limit: usize,
    },
    ReadOlderHost {
        record: Record,
        page: ChatPageRequest,
    },
    WorkspacePrompts {
        project: PathBuf,
        data_dir: PathBuf,
        legacy_data_dir: Option<PathBuf>,
    },
    MobileConversations {
        project: PathBuf,
        source: Option<String>,
    },
}

pub fn read_chat_history<T: serde::de::DeserializeOwned>(
    helper: &Path,
    request: ChatHistoryRequest,
) -> Result<T> {
    request_helper(
        helper,
        &["__agent-chat-history"],
        Some(&serde_json::to_vec(&request)?),
    )
}

impl Client {
    pub fn chat_controls(&self) -> Result<ChatControls> {
        self.request("chat_controls", serde_json::Value::Null)
    }

    pub fn chat_page(&self, request: &ChatPageRequest) -> Result<Option<ChatPage>> {
        self.request("chat_page", serde_json::to_value(request)?)
    }
}

#[cfg(test)]
mod tests {
    use super::{ChatPage, ChatTranscript};
    use serde_json::{from_value, json};

    #[test]
    fn chat_metadata_is_optional_and_agents_can_arrive_without_turns() {
        let older: ChatTranscript = from_value(json!({
            "model": "", "turns": [{"id":"turn", "prompt":"hello", "answer":"",
                "steps":[], "completedAt":null, "interrupted":false}]
        }))
        .unwrap();
        assert!(older.agents.is_empty());
        assert!(older.turns[0].usage.is_none());
        assert!(older.turns[0].started_at.is_none());

        let page: ChatPage = from_value(json!({
            "revision":"next", "hasMore":false, "versions":{"turn":"same"}, "order":["turn"],
            "transcript":{"source":"native", "model":"", "turns":[], "agentError":"history unavailable",
                "agents":[{"id":"child", "parentTurnId":"turn", "status":"running", "startedAt":1234,
                    "steps":[{"id":"check", "kind":"tool", "output":"ok"}]}]}
        })).unwrap();
        let delta = page.transcript.unwrap();
        assert!(delta.turns.is_empty());
        assert_eq!(delta.agent_error.as_deref(), Some("history unavailable"));
        assert_eq!(delta.agents[0].parent_turn_id, "turn");
        assert_eq!(delta.agents[0].started_at, Some(1234));
        assert_eq!(delta.agents[0].steps[0].output, "ok");
    }
}
