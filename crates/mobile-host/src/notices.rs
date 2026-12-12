use std::{
    collections::{HashMap, VecDeque},
    sync::Mutex,
};

use serde::{Deserialize, Serialize};
use superhigh_agent_host_client::{CompletionNotice, PlanRequest};

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MobileNotice {
    pub seq: u64,
    pub notice_id: String,
    pub title: String,
    pub provider: String,
    pub workspace: String,
    pub body: String,
    pub duration_ms: Option<i64>,
    pub plan: bool,
    #[serde(skip_serializing)]
    pub full_body: String,
    #[serde(skip_serializing)]
    pub session_id: String,
    #[serde(skip_serializing)]
    pub plan_request: Option<PlanRequest>,
}

#[derive(Default)]
pub struct NoticeFeed {
    state: Mutex<(u64, VecDeque<MobileNotice>)>,
}

impl NoticeFeed {
    /// The APK prompt opens the app. It has no conversation detail or reply action.
    pub fn push_apk(&self, version: &str) -> u64 {
        let mut state = self.state.lock().unwrap();
        state.0 += 1;
        let seq = state.0;
        state.1.retain(|notice| !notice.notice_id.is_empty());
        state.1.push_back(MobileNotice {
            seq, notice_id: String::new(), title: format!("Super High 手机更新 · {version}"),
            provider: "Super High".into(), workspace: String::new(),
            body: "打开应用，在设置 → 检查更新中获取电脑提供的安装包。若未显示，请重新打开应用。".into(),
            duration_ms: None, plan: false, full_body: String::new(), session_id: String::new(), plan_request: None,
        });
        if state.1.len() > 50 { state.1.pop_front(); }
        seq
    }

    pub fn push(&self, notice: &CompletionNotice) {
        let body = if let Some(plan) = &notice.plan_request {
            plan.questions.first().map_or_else(String::new, |question| {
                if question.header.is_empty() {
                    question.question.clone()
                } else {
                    format!("{}：{}", question.header, question.question)
                }
            })
        } else if notice.answer.trim().is_empty() {
            notice.task.clone()
        } else {
            notice.answer.clone()
        };
        let full_body = body.trim().to_owned();
        let mut state = self.state.lock().unwrap();
        state.0 += 1;
        let seq = state.0;
        state.1.push_back(MobileNotice {
            seq,
            notice_id: uuid::Uuid::new_v4().to_string(),
            title: if notice.title.trim().is_empty() {
                notice.task.chars().take(80).collect()
            } else {
                notice.title.clone()
            },
            provider: notice.provider.clone(),
            workspace: notice.workspace.clone(),
            body: full_body.chars().take(400).collect(),
            duration_ms: notice.duration_ms,
            plan: notice.plan_request.is_some(),
            full_body,
            session_id: notice.session_id.clone(),
            plan_request: notice.plan_request.clone(),
        });
        if state.1.len() > 50 {
            state.1.pop_front();
        }
    }

    pub fn get(&self, id: &str) -> Option<MobileNotice> {
        if id.is_empty() { return None; }
        self.state
            .lock()
            .unwrap()
            .1
            .iter()
            .find(|notice| notice.notice_id == id)
            .cloned()
    }

    /// The first poll only gets a cursor. A smaller cursor means the desktop restarted.
    pub fn since(&self, after: Option<u64>) -> (u64, Vec<MobileNotice>) {
        let state = self.state.lock().unwrap();
        let notices = after.map_or_else(Vec::new, |after| {
            let after = if after > state.0 { 0 } else { after };
            state
                .1
                .iter()
                .filter(|notice| notice.seq > after)
                .cloned()
                .collect()
        });
        (state.0, notices)
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MobileNoticeReply {
    pub notice_id: String,
    pub answers: HashMap<String, Vec<String>>,
}

pub fn valid_notice_answers(plan: &PlanRequest, answers: &HashMap<String, Vec<String>>) -> bool {
    answers.len() == plan.questions.len()
        && plan.questions.iter().all(|question| {
            answers.get(&question.id).is_some_and(|values| {
                !values.is_empty() && values.iter().all(|value| !value.trim().is_empty())
            })
        })
}
