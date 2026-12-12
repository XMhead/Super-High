#![cfg(windows)]

use std::{
    fs,
    path::{Path, PathBuf},
    process::{Command, Output, Stdio},
    thread,
    time::{Duration, Instant},
};

use serde_json::json;
use superhigh_agent_host_client::{
    detect_providers, existing, start_agent, AgentStartRequest, CliProviderEnvironment, Client,
    TerminalSessionDto,
};

fn helper() -> &'static Path {
    Path::new(env!("CARGO_BIN_EXE_superhigh-cli"))
}

fn request(root: &Path) -> AgentStartRequest {
    AgentStartRequest {
        provider_kind: "opencode".into(),
        workspace_id: Some("fixture-workspace".into()),
        project: root.join("workspace"),
        cwd: None,
        data_dir: root.join("state"),
        native_session_id: None,
    }
}

fn start_command(mut command: Command, input: &serde_json::Value) -> Output {
    let mut child = command
        .arg("__agent-start")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    serde_json::to_writer(child.stdin.take().unwrap(), input).unwrap();
    child.wait_with_output().unwrap()
}

struct OwnedClient(Client);

impl Drop for OwnedClient {
    fn drop(&mut self) {
        let _ = self.0.terminate();
    }
}

#[test]
fn reuses_provider_detection_and_starts_only_the_fixture_provider() {
    let root = tempfile::tempdir().unwrap();
    let mut request = request(root.path());
    let working = request.project.join("nested");
    fs::create_dir_all(&working).unwrap();
    request.cwd = Some(working.clone());

    let bin = root.path().join("bin");
    fs::create_dir(&bin).unwrap();
    let shell = PathBuf::from(std::env::var_os("SystemRoot").unwrap()).join("System32");
    let fixture = bin.join("opencode.exe");
    fs::copy(shell.join("cmd.exe"), &fixture).unwrap();

    let command = || {
        let mut command = Command::new(helper());
        command
            .env("PATH", std::env::join_paths([&bin, &shell]).unwrap())
            .env("USERPROFILE", root.path())
            .env("APPDATA", root.path().join("roaming"))
            .env("LOCALAPPDATA", root.path().join("local"))
            .env("SUPERHIGH_FIXTURE_REPLY", "SH_GPUI_MOCK_PROVIDER_OK");
        command
    };
    // Verify the existing resolver selected the copy before requesting a session.
    let providers: Vec<CliProviderEnvironment> = serde_json::from_slice(
        &command()
            .args(["env", "cli", "--json"])
            .output()
            .unwrap()
            .stdout,
    )
    .unwrap();
    let selected = providers
        .iter()
        .find(|provider| provider.provider_kind == "opencode")
        .unwrap();
    assert!(selected.available);
    assert_eq!(
        Path::new(selected.resolved_path.as_deref().unwrap())
            .canonicalize()
            .unwrap(),
        fixture.canonicalize().unwrap(),
    );

    let output = start_command(command(), &serde_json::to_value(&request).unwrap());
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    let response: serde_json::Value = serde_json::from_slice(&output.stdout).unwrap();
    assert!(response
        .as_object()
        .unwrap()
        .keys()
        .all(|key| { ["id", "title", "providerKind", "cwd", "readOnly"].contains(&key.as_str()) }));
    let session: TerminalSessionDto = serde_json::from_value(response).unwrap();
    let host_dir = request.data_dir.join("agent-hosts").join(&session.id);
    let client = OwnedClient(Client::read(&host_dir).unwrap());
    let mut connection = client.0.connect().unwrap();
    let status = connection.status().unwrap().unwrap();
    assert_eq!(status.workspace_id, request.workspace_id);
    assert_eq!(
        Path::new(&status.cwd).canonicalize().unwrap(),
        working.canonicalize().unwrap()
    );
    assert_eq!(client.0.record.project, request.project);
    connection
        .write_input("echo %SUPERHIGH_FIXTURE_REPLY%\r")
        .unwrap();
    let deadline = Instant::now() + Duration::from_secs(8);
    while !connection
        .buffer(None)
        .unwrap()
        .buffer
        .contains("SH_GPUI_MOCK_PROVIDER_OK")
    {
        assert!(
            Instant::now() < deadline,
            "fixture process response timed out"
        );
        thread::sleep(Duration::from_millis(25));
    }
    drop(connection);
    client.0.terminate().unwrap();
    assert!(existing(&request.data_dir).is_empty());
}

#[test]
fn rejects_outside_directories_and_caller_supplied_launch_fields() {
    let root = tempfile::tempdir().unwrap();
    let mut request = request(root.path());
    fs::create_dir_all(&request.project).unwrap();
    request.cwd = Some(root.path().to_path_buf());
    let Err(error) = start_agent(helper(), &request) else {
        panic!("outside workspace accepted")
    };
    assert!(error.to_string().contains("启动目录必须位于工作区内"));

    let mut request_json = serde_json::to_value(&request).unwrap();
    request_json["env"] = json!({"FIXTURE_TOKEN": "never returned"});
    let output = start_command(Command::new(helper()), &request_json);
    assert!(!output.status.success());
    assert!(output.stdout.is_empty());
    assert!(String::from_utf8_lossy(&output.stderr).contains("unknown field"));
    assert!(!String::from_utf8_lossy(&output.stderr).contains("never returned"));
    assert!(!request.data_dir.exists());
}

#[test]
fn reads_the_existing_catalog_through_the_shared_client() {
    let providers = detect_providers(helper()).unwrap();
    assert!(providers
        .iter()
        .any(|provider| provider.provider_kind == "codex"));
    assert!(providers
        .iter()
        .any(|provider| provider.provider_kind == "claude"));
}
