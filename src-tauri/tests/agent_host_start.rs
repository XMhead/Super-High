#![cfg(windows)]

use std::{
    fs,
    path::{Path, PathBuf},
    thread,
    time::{Duration, Instant},
};

use superhigh_agent_host_client::{
    existing, identity, process_matches, start, CliLaunch, Client, Launch, TerminalSessionDto,
};

fn helper() -> PathBuf {
    std::env::var_os("SUPERHIGH_AGENT_HOST_TEST_HELPER")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(env!("CARGO_BIN_EXE_superhigh-cli")))
}

fn local_launch(directory: &Path) -> Launch {
    Launch {
        session: TerminalSessionDto {
            id: "local-fixture".into(),
            title: "Command Prompt".into(),
            provider_kind: "local".into(),
            cwd: directory.to_string_lossy().into_owned(),
            read_only: false,
        },
        workspace_id: None,
        project: directory.to_path_buf(),
        cwd: directory.to_path_buf(),
        env: [(
            "SUPERHIGH_LOCAL_FIXTURE".into(),
            "GPUI_WORKER_OUTPUT_OK".into(),
        )]
        .into(),
        initial_input: None,
        native_session_id: None,
        launch: CliLaunch {
            program: "cmd.exe".into(),
            args: ["/D".into(), "/Q".into()].into(),
            title: "Command Prompt".into(),
            path_env: None,
            superhigh_cli_path: None,
        },
        data_dir: directory.join("data"),
    }
}

struct OwnedClient(Client);

impl Drop for OwnedClient {
    fn drop(&mut self) {
        let _ = self.0.terminate();
    }
}

#[test]
fn starts_and_closes_a_local_pty_using_the_explicit_helper() {
    let directory = tempfile::tempdir().unwrap();
    let spec = local_launch(directory.path());
    let data_dir = spec.data_dir.clone();
    let client = OwnedClient(start(spec, &helper()).unwrap());
    let process = client.0.record.process;
    assert!(process_matches(process));
    assert!(start(local_launch(directory.path()), &helper()).is_err());
    assert!(existing(&data_dir)
        .iter()
        .any(|found| found.record.session.id == "local-fixture"));

    let mut connection = client.0.connect().unwrap();
    let status = connection.status().unwrap().unwrap();
    assert!(status.holds_pty_child && status.running);
    let shell = identity(status.process_id.unwrap()).unwrap();

    connection.resize(95, 34, false).unwrap();
    connection
        .write_input("echo %SUPERHIGH_LOCAL_FIXTURE%\r")
        .unwrap();
    let deadline = Instant::now() + Duration::from_secs(8);
    loop {
        let snapshot = connection.buffer(None).unwrap();
        assert_eq!((snapshot.cols, snapshot.rows), (95, 34));
        if snapshot.buffer.contains("GPUI_WORKER_OUTPUT_OK") {
            break;
        }
        assert!(Instant::now() < deadline, "fixture output timed out");
        thread::sleep(Duration::from_millis(25));
    }
    drop(connection);
    client.0.terminate().unwrap();
    assert!(!process_matches(process));
    let deadline = Instant::now() + Duration::from_secs(3);
    while process_matches(shell) && Instant::now() < deadline {
        thread::sleep(Duration::from_millis(25));
    }
    assert!(!process_matches(shell));
    assert!(existing(&data_dir).is_empty());
    assert_eq!(
        fs::read_dir(data_dir.join("cache/agent-host"))
            .unwrap()
            .count(),
        1
    );
}

#[test]
fn preserves_the_worker_diagnostic_when_process_start_fails() {
    let directory = tempfile::tempdir().unwrap();
    let mut spec = local_launch(directory.path());
    spec.launch.program = directory
        .path()
        .join("absent-fixture.exe")
        .to_string_lossy()
        .into_owned();
    let data_dir = spec.data_dir.clone();
    let Err(error) = start(spec, &helper()) else {
        panic!("a missing program started")
    };
    let message = fs::read_to_string(data_dir.join("agent-hosts/local-fixture/error.txt")).unwrap();
    assert_eq!(error.to_string(), message);
    assert!(existing(&data_dir).is_empty());
}
