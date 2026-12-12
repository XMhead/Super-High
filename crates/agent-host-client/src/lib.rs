//! Client and persisted records for SuperHigh's version 1 Agent session host.
use std::{
    fs,
    io::{BufRead, BufReader, Read, Write},
    net::TcpStream,
    path::{Path, PathBuf},
    thread,
    time::{Duration, Instant, SystemTime},
};

use anyhow::{Context, Result};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

mod chat;
pub mod chat_edits;
mod desktop;
mod files;
mod launch;
mod notices;
mod process;
mod process_tree;
mod questions;
mod terminal;
pub mod terminal_paths;

pub use chat::{
    ChatAgent, ChatAgentStep, ChatContext, ChatContextSegment, ChatControls, ChatEffort,
    ChatHistoryRequest, ChatModel, ChatPage, ChatPageRequest, ChatStep, ChatTranscript, ChatTurn,
    ChatUsage, ConversationSummary, read_chat_history,
};
#[cfg(feature = "prompt-history")]
pub mod prompt_history;
pub use desktop::{detect_providers, open_external_agent, start_agent, AgentStartRequest, CliProviderEnvironment, ExternalAgentReply, ExternalAgentRequest};
pub use files::{
    gpui_files_control_path, send_gpui_control_request, send_gpui_file_request, FilesControlEndpoint, GPUI_FILES_CONTROL_ENV,
    MAX_FILES_MESSAGE,
};
pub use launch::{cache_helper, start, CliLaunch, Launch};
pub use notices::{CompletionNotice, NoticeBatch};

#[cfg(windows)]
pub use process::identity;
pub use process::{current_identity, process_matches, ProcessIdentity};
pub use process_tree::{kill_process_tree, kill_std_child_tree};
pub use questions::{PlanOption, PlanQuestion, PlanRequest};
pub use terminal::{
    TerminalBufferSnapshot, TerminalInspection, TerminalSessionDto, TerminalSizeMark,
};

const VERSION: u32 = 1;
pub const MAX_MESSAGE_BYTES: u64 = 8 * 1024 * 1024;

#[derive(Clone, Serialize, Deserialize)]
pub struct Record {
    version: u32,
    pub session: TerminalSessionDto,
    pub project: PathBuf,
    pub started_at: SystemTime,
    pub process: ProcessIdentity,
    port: u16,
    token: String,
}

impl Record {
    pub fn new(
        session: TerminalSessionDto,
        project: PathBuf,
        process: ProcessIdentity,
        port: u16,
        token: String,
    ) -> Self {
        Self {
            version: VERSION,
            session,
            project,
            started_at: SystemTime::now(),
            process,
            port,
            token,
        }
    }

    pub fn matches_token(&self, token: Option<&str>) -> bool {
        token == Some(self.token.as_str())
    }

    fn check_version(&self) -> Result<()> {
        anyhow::ensure!(self.version == VERSION, "不支持的 Agent 会话宿主版本");
        Ok(())
    }
}

#[derive(Clone)]
pub struct Client {
    pub record: Record,
}

pub struct Connection {
    reader: BufReader<TcpStream>,
    token: String,
}

impl Client {
    pub fn from_state_json(bytes: &[u8]) -> Result<Self> {
        let record: Record = serde_json::from_slice(bytes)?;
        record.check_version()?;
        Ok(Self { record })
    }

    pub fn read(directory: &Path) -> Result<Self> {
        Self::from_state_json(&fs::read(directory.join("state.json"))?)
    }

    pub fn request<T: serde::de::DeserializeOwned>(
        &self,
        operation: &str,
        params: Value,
    ) -> Result<T> {
        self.connect()?.request(operation, params)
    }

    pub fn connect(&self) -> Result<Connection> {
        self.record.check_version()?;
        anyhow::ensure!(process_matches(self.record.process), "Agent 会话宿主已退出");
        let stream = TcpStream::connect_timeout(
            &([127, 0, 0, 1], self.record.port).into(),
            Duration::from_secs(2),
        )?;
        stream.set_nodelay(true)?;
        stream.set_read_timeout(Some(Duration::from_secs(12)))?;
        stream.set_write_timeout(Some(Duration::from_secs(2)))?;
        Ok(Connection {
            reader: BufReader::new(stream),
            token: self.record.token.clone(),
        })
    }

    pub fn terminate(&self) -> Result<()> {
        if !process_matches(self.record.process) {
            return Ok(());
        }
        let _: Value = match self.request("terminate", Value::Null) {
            Ok(result) => result,
            Err(_) if !process_matches(self.record.process) => return Ok(()),
            Err(error) => return Err(error),
        };
        let deadline = Instant::now() + Duration::from_secs(15);
        while process_matches(self.record.process) && Instant::now() < deadline {
            thread::sleep(Duration::from_millis(25));
        }
        anyhow::ensure!(
            !process_matches(self.record.process),
            "Agent 会话宿主尚未退出"
        );
        Ok(())
    }
}

impl Connection {
    pub fn request<T: serde::de::DeserializeOwned>(
        &mut self,
        operation: &str,
        params: Value,
    ) -> Result<T> {
        // Serialize the entire line before touching the socket. Writing every
        // JSON fragment separately triggers small-packet/delayed-ACK stalls.
        let mut line = serde_json::to_vec(
            &json!({"token": self.token, "operation": operation, "params": params}),
        )?;
        line.push(b'\n');
        self.reader.get_mut().write_all(&line)?;

        let mut line = String::new();
        self.reader
            .by_ref()
            .take(MAX_MESSAGE_BYTES)
            .read_line(&mut line)?;
        anyhow::ensure!(line.ends_with('\n'), "Agent 会话宿主响应不完整");
        let response: Value = serde_json::from_str(&line).context("Agent 会话宿主响应不完整")?;
        anyhow::ensure!(
            response["ok"] == true,
            "{}",
            response["error"]
                .as_str()
                .unwrap_or("Agent 会话宿主请求失败")
        );
        Ok(serde_json::from_value(response["result"].clone())?)
    }

    pub fn status(&mut self) -> Result<Option<TerminalInspection>> {
        self.request("status", Value::Null)
    }

    pub fn buffer(&mut self, after: Option<u64>) -> Result<TerminalBufferSnapshot> {
        self.request("buffer", json!({"after": after}))
    }

    pub fn write_input(&mut self, input: &str) -> Result<()> {
        self.request("input", json!({"input": input}))
    }

    pub fn resize(&mut self, cols: u16, rows: u16, force: bool) -> Result<()> {
        self.request(
            "resize",
            json!({"cols": cols, "rows": rows, "force": force}),
        )
    }
}

pub fn existing(data_dir: &Path) -> Vec<Client> {
    let Ok(entries) = fs::read_dir(data_dir.join("agent-hosts")) else {
        return Vec::new();
    };
    entries
        .filter_map(|entry| {
            let client = Client::read(&entry.ok()?.path()).ok()?;
            process_matches(client.record.process).then_some(client)
        })
        .collect()
}
