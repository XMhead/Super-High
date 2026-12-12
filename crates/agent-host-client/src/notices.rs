use serde::{Deserialize, Serialize};

use crate::PlanRequest;

#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CompletionNotice {
    pub title: String,
    pub provider: String,
    pub workspace: String,
    pub conversation_id: String,
    pub task: String,
    pub answer: String,
    pub session_id: String,
    pub plan_request: Option<PlanRequest>,
    pub async_question: bool,
    pub duration_ms: Option<i64>,
}

#[derive(Serialize, Deserialize)]
pub struct NoticeBatch {
    pub notices: Vec<(u64, CompletionNotice)>,
    pub notice_cursor: u64,
}
