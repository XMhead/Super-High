use std::{
    fs,
    io::{Read, Seek, SeekFrom},
    path::Path,
    process::Stdio,
};

use anyhow::{anyhow, Context};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginShellExecRequest {
    pub command: String,
    pub cwd: Option<String>,
    #[serde(default)]
    pub env: std::collections::HashMap<String, String>,
    #[serde(default)]
    pub capture_to_file: bool,
    pub timeout_ms: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginShellExecResult {
    pub command: String,
    pub cwd: Option<String>,
    pub exit_code: Option<i32>,
    pub stdout: String,
    pub stderr: String,
}

pub fn exec_plugin_shell(request: PluginShellExecRequest) -> anyhow::Result<PluginShellExecResult> {
    execute(request, None)
}

pub fn exec_plugin_shell_in(
    request: PluginShellExecRequest,
    capture_directory: &Path,
) -> anyhow::Result<PluginShellExecResult> {
    execute(request, Some(capture_directory))
}

fn execute(
    request: PluginShellExecRequest,
    capture_directory: Option<&Path>,
) -> anyhow::Result<PluginShellExecResult> {
    if request.command.trim().is_empty() {
        return Err(anyhow!("plugin shell command is required"));
    }

    let mut command = shell_command(&request.command);
    if let Some(cwd) = &request.cwd {
        command.current_dir(cwd);
    }
    for (key, value) in &request.env {
        command.env(key, value);
    }

    let (status, stdout, stderr) = if request.capture_to_file {
        // A background child can inherit a shell's pipes and keep output()
        // waiting after the shell exits. Regular files allow us to collect the
        // shell's result without waiting for that independent child.
        if let Some(directory) = capture_directory {
            fs::create_dir_all(directory).context("failed to create plugin capture directory")?;
        }
        let capture = || capture_directory.map_or_else(tempfile::tempfile, tempfile::tempfile_in);
        let mut stdout = capture().context("failed to create plugin stdout capture")?;
        let mut stderr = capture().context("failed to create plugin stderr capture")?;
        let status = command
            .stdout(Stdio::from(stdout.try_clone()?))
            .stderr(Stdio::from(stderr.try_clone()?))
            .status()
            .context("failed to execute plugin shell command")?;
        stdout.seek(SeekFrom::Start(0))?;
        stderr.seek(SeekFrom::Start(0))?;
        let mut stdout_bytes = Vec::new();
        let mut stderr_bytes = Vec::new();
        stdout.read_to_end(&mut stdout_bytes)?;
        stderr.read_to_end(&mut stderr_bytes)?;
        (status, stdout_bytes, stderr_bytes)
    } else {
        let output = command
            .output()
            .context("failed to execute plugin shell command")?;
        (output.status, output.stdout, output.stderr)
    };

    Ok(PluginShellExecResult {
        command: request.command,
        cwd: request.cwd,
        exit_code: status.code(),
        stdout: String::from_utf8_lossy(&stdout).to_string(),
        stderr: String::from_utf8_lossy(&stderr).to_string(),
    })
}

#[cfg(windows)]
fn shell_command(command: &str) -> std::process::Command {
    use std::os::windows::process::CommandExt;

    let mut process = std::process::Command::new("powershell");
    process
        .creation_flags(0x08000000) // CREATE_NO_WINDOW: plugin commands run in the background.
        .arg("-NoProfile")
        .arg("-NonInteractive")
        .args(["-ExecutionPolicy", "Bypass"])
        .arg("-Command")
        .arg(command);
    process
}

#[cfg(not(windows))]
fn shell_command(command: &str) -> std::process::Command {
    let mut process = std::process::Command::new("sh");
    process.arg("-lc").arg(command);
    process
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(windows)]
    #[test]
    fn plugin_shell_runs_without_a_console_window() {
        let output = shell_command(
            "[Console]::OutputEncoding = [Text.Encoding]::UTF8; (Get-Process -Id $PID).MainWindowHandle; Write-Output 'plugin-ready'",
        )
        .output()
        .unwrap();
        assert!(output.status.success());
        let stdout = String::from_utf8(output.stdout).unwrap();
        let lines: Vec<_> = stdout.lines().map(str::trim).collect();
        assert_eq!(lines, ["0", "plugin-ready"]);
    }
}
