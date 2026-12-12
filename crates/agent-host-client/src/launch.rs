use std::{
    collections::HashMap,
    fs,
    io::Write,
    path::{Component, Path, PathBuf},
    process::{Child, Command, Stdio},
    thread,
    time::{Duration, Instant},
};

use anyhow::{Context, Result};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};

use crate::{kill_std_child_tree, Client, TerminalSessionDto};

#[derive(Serialize, Deserialize)]
pub struct Launch {
    pub session: TerminalSessionDto,
    pub workspace_id: Option<String>,
    pub project: PathBuf,
    pub cwd: PathBuf,
    pub env: HashMap<String, String>,
    pub initial_input: Option<String>,
    pub native_session_id: Option<String>,
    pub launch: CliLaunch,
    pub data_dir: PathBuf,
}

#[derive(Serialize, Deserialize)]
pub struct CliLaunch {
    pub program: String,
    pub args: Vec<String>,
    pub title: String,
    pub path_env: Option<String>,
    pub superhigh_cli_path: Option<String>,
}

/// Preserve the exact helper build for independent sessions and their hooks.
pub fn cache_helper(helper: &Path, data_dir: &Path) -> Result<PathBuf> {
    let bytes = fs::read(helper).context("找不到 Agent 会话宿主启动程序")?;
    let cache = data_dir.join("cache").join("agent-host");
    fs::create_dir_all(&cache)?;
    let target = cache.join(format!("{:x}.exe", Sha256::digest(&bytes)));
    if !target.exists() {
        let mut temporary = tempfile::NamedTempFile::new_in(&cache)?;
        temporary.write_all(&bytes)?;
        if let Err(error) = temporary.persist_noclobber(&target) {
            if !target.exists() {
                return Err(error.error.into());
            }
        }
    }
    Ok(target)
}

pub(crate) fn session_directory(data_dir: &Path, session_id: &str) -> Result<PathBuf> {
    let id = Path::new(session_id);
    let mut parts = id.components();
    anyhow::ensure!(
        matches!(parts.next(), Some(Component::Normal(name)) if name == id.as_os_str())
            && parts.next().is_none(),
        "无效的 Agent 会话标识"
    );
    Ok(data_dir.join("agent-hosts").join(id))
}

/// Start an independent v1 Worker, waiting for the session to become ready.
/// The caller supplies an installed or built superhigh-cli.exe and owns the
/// session ID, which must be fresh within the supplied application data directory.
pub fn start(mut spec: Launch, helper: &Path) -> Result<Client> {
    let directory = session_directory(&spec.data_dir, &spec.session.id)?;
    let helper = cache_helper(helper, &spec.data_dir)?;
    fs::create_dir_all(directory.parent().expect("session directory has a parent"))?;
    fs::create_dir(&directory).context("无法为 Agent 会话创建专用数据目录")?;

    // Hooks and MCP helpers must survive replacement of the desktop installation too.
    spec.launch.superhigh_cli_path = Some(helper.to_string_lossy().into_owned());
    let mut command = Command::new(&helper);
    command
        .arg("__agent-host")
        .arg(&directory)
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        use windows_sys::Win32::System::Threading::CREATE_NO_WINDOW;
        command.creation_flags(CREATE_NO_WINDOW);
    }

    let mut child = match command.spawn().context("无法启动独立 Agent 会话宿主") {
        Ok(child) => child,
        Err(error) => {
            let _ = fs::remove_dir(&directory);
            return Err(error);
        }
    };
    let result = wait_for_worker(&mut child, &directory, &spec);
    if result.is_err() {
        kill_std_child_tree(&mut child);
        let _ = child.wait();
        // A Worker error file remains useful for startup diagnostics.
        let _ = fs::remove_dir(&directory);
    }
    result
}

fn wait_for_worker(child: &mut Child, directory: &Path, spec: &Launch) -> Result<Client> {
    let mut input = child.stdin.take().context("Agent 宿主输入不可用")?;
    serde_json::to_writer(&mut input, spec)?;
    drop(input);
    let deadline = Instant::now() + Duration::from_secs(30);
    loop {
        if let Ok(bytes) = fs::read(directory.join("state.json")) {
            let client = Client::from_state_json(&bytes)?;
            anyhow::ensure!(
                client.record.session.id == spec.session.id
                    && client.record.process.pid == child.id(),
                "Agent 会话宿主响应与启动请求不匹配"
            );
            let _: Value = client.request("ready", Value::Null)?;
            return Ok(client);
        }
        if let Ok(error) = fs::read_to_string(directory.join("error.txt")) {
            anyhow::bail!("{error}");
        }
        anyhow::ensure!(child.try_wait()?.is_none(), "Agent 会话宿主在启动时退出");
        anyhow::ensure!(Instant::now() < deadline, "等待 Agent 会话宿主启动超时");
        thread::sleep(Duration::from_millis(25));
    }
}
