use std::{
    io::Write,
    path::{Path, PathBuf},
    process::{Command, Stdio},
};

use anyhow::{Context, Result};
use serde::{de::DeserializeOwned, Deserialize, Serialize};

use crate::{launch::session_directory, Client, TerminalSessionDto};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CliProviderEnvironment {
    pub provider_kind: String,
    pub name: String,
    pub command: String,
    pub available: bool,
    pub resolved_path: Option<String>,
    pub launcher: String,
    pub source: Option<String>,
    pub issue: Option<String>,
    pub checked_locations: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AgentStartRequest {
    pub provider_kind: String,
    pub workspace_id: Option<String>,
    pub project: PathBuf,
    pub cwd: Option<PathBuf>,
    pub data_dir: PathBuf,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub native_session_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub initial_prompt: Option<String>,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(tag = "mode", rename_all = "camelCase", rename_all_fields = "camelCase", deny_unknown_fields)]
pub enum ExternalAgentRequest {
    New { provider_kind: String, cwd: PathBuf, maximized: bool },
    Resume { data_dir: PathBuf, session_id: String, maximized: bool },
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExternalAgentReply {
    pub pid: u32,
    pub handed_off: bool,
}

pub fn open_external_agent(helper: &Path, request: &ExternalAgentRequest) -> Result<ExternalAgentReply> {
    request_helper(helper, &["__agent-external"], Some(&serde_json::to_vec(request)?))
}

/// Discover the installed providers using the same resolver as the existing desktop.
pub fn detect_providers(helper: &Path) -> Result<Vec<CliProviderEnvironment>> {
    request_helper(helper, &["env", "cli", "--json"], None)
}

/// Resolve and start the selected provider under the helper's native account context.
/// Call from a background thread. The returned client uses the v1 Worker protocol.
pub fn start_agent(helper: &Path, request: &AgentStartRequest) -> Result<Client> {
    let session: TerminalSessionDto = request_helper(
        helper,
        &["__agent-start"],
        Some(&serde_json::to_vec(request)?),
    )?;
    let directory = session_directory(&request.data_dir, &session.id)?;
    let client = Client::read(&directory).context("无法接回启动的 Agent 会话")?;
    anyhow::ensure!(
        client.record.session.id == session.id
            && client.record.session.provider_kind == request.provider_kind,
        "Agent 会话宿主响应与启动请求不匹配"
    );
    Ok(client)
}

pub(crate) fn request_helper<T: DeserializeOwned>(
    helper: &Path,
    args: &[&str],
    input: Option<&[u8]>,
) -> Result<T> {
    let mut command = Command::new(helper);
    command
        .args(args)
        .stdin(if input.is_some() {
            Stdio::piped()
        } else {
            Stdio::null()
        })
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        use windows_sys::Win32::System::Threading::CREATE_NO_WINDOW;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    let mut child = command.spawn().context("无法启动 SuperHigh CLI 辅助程序")?;
    let sent = match input {
        Some(bytes) => child
            .stdin
            .take()
            .context("SuperHigh CLI 辅助程序输入不可用")
            .and_then(|mut stdin| stdin.write_all(bytes).context("无法提交 Agent 启动请求")),
        None => Ok(()),
    };
    let output = child
        .wait_with_output()
        .context("无法读取 SuperHigh CLI 辅助程序响应")?;
    anyhow::ensure!(
        output.status.success(),
        "SuperHigh CLI 辅助程序失败（{}）\n{}",
        output.status,
        String::from_utf8_lossy(&output.stderr).trim()
    );
    sent?;
    serde_json::from_slice(&output.stdout).context("SuperHigh CLI 辅助程序返回无效响应")
}
