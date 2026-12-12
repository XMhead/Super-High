use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ChannelProviderKind {
    Claude,
    Codex,
    Gemini,
    Grok,
    Opencode,
}

impl ChannelProviderKind {
    pub fn default_model(self) -> &'static str {
        match self {
            Self::Claude => "claude-opus-5",
            Self::Codex => "gpt-5.5",
            Self::Gemini => "gemini-3.5-flash",
            Self::Grok => "grok-4.6",
            Self::Opencode => "deepseek-v4-pro",
        }
    }
}

/// 渠道上游 API 格式（参照 cc-switch 的 apiFormat）：
/// - Anthropic：Anthropic Messages（Claude Code 原生），路径 /v1/messages，请求体 messages[]，鉴权 x-api-key
/// - OpenaiResponses：OpenAI Responses（Codex 原生），路径 /v1/responses，请求体 input，鉴权 Bearer
/// - OpenaiChat：OpenAI Chat Completions（兼容格式），路径 /v1/chat/completions，请求体 messages[]，鉴权 Bearer
/// - GeminiNative：Gemini generateContent，路径 /v1beta/models/{model}:generateContent，请求体 contents[]，鉴权 x-goog-api-key
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ChannelApiFormat {
    Anthropic,
    OpenaiResponses,
    OpenaiChat,
    GeminiNative,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChannelConfig {
    pub id: String,
    pub name: String,
    pub provider: ChannelProviderKind,
    #[serde(default)]
    pub website_url: String,
    pub base_url: String,
    pub api_key: String,
    pub model: String,
    #[serde(default)]
    pub api_format: Option<ChannelApiFormat>,
    /// 鉴权头风格（对齐 cc-switch）：claude 的 ANTHROPIC_AUTH_TOKEN 走 Bearer、
    /// ANTHROPIC_API_KEY 走 x-api-key；codex 走 Bearer。未设置保持旧的 x-api-key 行为。
    #[serde(default)]
    pub api_key_auth: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChannelProbeResult {
    pub ok: bool,
    pub latency_ms: u64,
    pub endpoint: String,
    pub reply: String,
    pub error: String,
    pub status: u16,
}

/// 单条 URL 的纯网络延迟检测结果（不发送任何业务请求）。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EndpointLatencyResult {
    pub url: String,
    pub label: String,
    pub latency_ms: Option<u64>,
    pub status: Option<u16>,
    pub error: Option<String>,
}

/// 从 OpenAI 兼容的 /v1/models 接口获取到的模型。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FetchedModel {
    pub id: String,
    pub owned_by: Option<String>,
}
