use std::collections::HashMap;

use anyhow::Result;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::Client;

#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanRequest {
    pub connection: u64,
    pub request_id: Value,
    pub thread_id: String,
    pub questions: Vec<PlanQuestion>,
    #[serde(default)]
    pub async_question: bool,
}

#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanQuestion {
    pub id: String,
    #[serde(default)]
    pub header: String,
    pub question: String,
    #[serde(default, deserialize_with = "nullable_options")]
    pub options: Vec<PlanOption>,
    #[serde(default)]
    pub is_secret: bool,
    #[serde(default)]
    pub multi_select: bool,
}

fn nullable_options<'de, D: serde::Deserializer<'de>>(
    value: D,
) -> Result<Vec<PlanOption>, D::Error> {
    Ok(Option::<Vec<PlanOption>>::deserialize(value)?.unwrap_or_default())
}

#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct PlanOption {
    pub label: String,
    #[serde(default)]
    pub description: String,
}

impl Client {
    pub fn pending_plans(&self) -> Result<Vec<PlanRequest>> {
        self.request("pending_plans", Value::Null)
    }

    pub fn pending_plan(&self, connection: u64, id: &Value) -> Result<Option<PlanRequest>> {
        self.request(
            "pending_plan",
            json!({"connection": connection, "requestId": id}),
        )
    }

    pub fn reply_plan(
        &self,
        connection: u64,
        id: &Value,
        answers: HashMap<String, Vec<String>>,
    ) -> Result<()> {
        self.request(
            "reply_plan",
            json!({"connection": connection, "requestId": id, "answers": answers}),
        )
    }
}
