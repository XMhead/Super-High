use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TerminalSessionDto {
    pub id: String,
    pub title: String,
    pub provider_kind: String,
    pub cwd: String,
    #[serde(default)]
    pub read_only: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TerminalBufferSnapshot {
    pub buffer: String,
    pub start_byte: u64,
    pub end_byte: u64,
    pub cols: u16,
    pub rows: u16,
    /// 当前开启的 DEC 私有模式（鼠标上报、括号粘贴等）；历史截断后回放时补回。
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub modes: String,
    /// 回放范围内的 PTY 尺寸变化：首项为 `start_byte` 处生效的尺寸，其后按字节偏移排列。
    /// 历史按当时尺寸生成，回放时须按同样顺序 resize，否则不同尺寸的绝对定位会叠印。
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub sizes: Vec<TerminalSizeMark>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TerminalSizeMark {
    pub at_byte: u64,
    pub cols: u16,
    pub rows: u16,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TerminalInspection {
    pub id: String,
    pub workspace_id: Option<String>,
    pub provider_kind: String,
    pub title: String,
    pub cwd: String,
    pub holds_pty_child: bool,
    pub running: bool,
    pub process_id: Option<u32>,
}
