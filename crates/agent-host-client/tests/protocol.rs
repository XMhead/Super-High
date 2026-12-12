#![cfg(windows)]

use std::{
    fs,
    io::{BufRead, BufReader, Write},
    net::{TcpListener, TcpStream},
    thread,
    time::{Duration, Instant},
};

use serde_json::{json, Value};
use superhigh_agent_host_client::{current_identity, existing, Client};

fn old_worker_record(port: u16) -> Value {
    json!({
        "version": 1,
        "session": {
            "id": "fixture-session",
            "title": "示例",
            "providerKind": "local",
            "cwd": "D:/Example Workspace"
        },
        "project": "D:/Example Workspace",
        "started_at": {"secs_since_epoch": 1483228800, "nanos_since_epoch": 0},
        "process": current_identity().unwrap(),
        "port": port,
        "token": "fixture-token"
    })
}

fn accept(listener: TcpListener) -> BufReader<TcpStream> {
    listener.set_nonblocking(true).unwrap();
    let deadline = Instant::now() + Duration::from_secs(5);
    loop {
        match listener.accept() {
            Ok((stream, _)) => {
                stream.set_nonblocking(false).unwrap();
                stream
                    .set_read_timeout(Some(Duration::from_secs(5)))
                    .unwrap();
                return BufReader::new(stream);
            }
            Err(error)
                if error.kind() == std::io::ErrorKind::WouldBlock && Instant::now() < deadline =>
            {
                thread::sleep(Duration::from_millis(10));
            }
            Err(error) => panic!("fixture connection failed: {error}"),
        }
    }
}

fn request(stream: &mut BufReader<TcpStream>, operation: &str, params: Value) {
    let mut line = String::new();
    stream.read_line(&mut line).unwrap();
    assert_eq!(
        serde_json::from_str::<Value>(&line).unwrap(),
        json!({"token": "fixture-token", "operation": operation, "params": params})
    );
}

fn reply(stream: &mut BufReader<TcpStream>, result: Value) {
    writeln!(
        stream.get_mut(),
        "{}",
        json!({"ok": true, "result": result})
    )
    .unwrap();
}

#[test]
fn discovers_only_live_version_one_records() {
    let directory = tempfile::tempdir().unwrap();
    let record = old_worker_record(1);
    let mut unsupported = record.clone();
    unsupported["version"] = json!(2);
    let mut stale = record.clone();
    stale["process"]["created"] = json!(record["process"]["created"].as_u64().unwrap() - 1);
    for (name, record) in [
        ("valid", record),
        ("unsupported", unsupported),
        ("stale", stale.clone()),
    ] {
        let path = directory.path().join("agent-hosts").join(name);
        fs::create_dir_all(&path).unwrap();
        fs::write(
            path.join("state.json"),
            serde_json::to_vec(&record).unwrap(),
        )
        .unwrap();
    }
    let clients = existing(directory.path());
    assert_eq!(clients.len(), 1);
    assert_eq!(clients[0].record.session.id, "fixture-session");
    assert!(!clients[0].record.session.read_only);
    let stale = Client::from_state_json(&serde_json::to_vec(&stale).unwrap()).unwrap();
    let Err(error) = stale.connect() else {
        panic!("stale host was accepted")
    };
    assert_eq!(error.to_string(), "Agent 会话宿主已退出");
}

#[test]
fn talks_to_a_version_one_host_over_one_connection() {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let record = old_worker_record(listener.local_addr().unwrap().port());
    let worker = thread::spawn(move || {
        let mut stream = accept(listener);
        request(&mut stream, "status", Value::Null);
        reply(
            &mut stream,
            json!({
                "id": "fixture-session",
                "workspaceId": null,
                "providerKind": "local",
                "title": "示例",
                "cwd": "D:/Example Workspace",
                "holdsPtyChild": true,
                "running": true,
                "processId": 47
            }),
        );
        request(&mut stream, "buffer", json!({"after": 12}));
        reply(
            &mut stream,
            json!({"buffer": "output", "startByte": 12, "endByte": 18, "cols": 80, "rows": 24}),
        );
        request(&mut stream, "input", json!({"input": "fixture-only\r"}));
        reply(&mut stream, Value::Null);
        request(
            &mut stream,
            "resize",
            json!({"cols": 100, "rows": 42, "force": true}),
        );
        reply(&mut stream, Value::Null);
    });

    let client = Client::from_state_json(&serde_json::to_vec(&record).unwrap()).unwrap();
    let mut connection = client.connect().unwrap();
    let status = connection.status().unwrap().unwrap();
    assert!(status.running);
    assert_eq!(status.process_id, Some(47));
    let snapshot = connection.buffer(Some(12)).unwrap();
    assert_eq!(snapshot.buffer, "output");
    assert_eq!((snapshot.start_byte, snapshot.end_byte), (12, 18));
    assert!(snapshot.sizes.is_empty());
    assert!(snapshot.modes.is_empty());
    connection.write_input("fixture-only\r").unwrap();
    connection.resize(100, 42, true).unwrap();
    worker.join().unwrap();
}

#[test]
fn preserves_order_and_full_pastes_during_repeated_input() {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let record = old_worker_record(listener.local_addr().unwrap().port());
    let paste = format!("\u{1b}[200~{}\u{1b}[201~", "中文 path with spaces\n".repeat(1024));
    let expected = paste.clone();
    let worker = thread::spawn(move || {
        let mut stream = accept(listener);
        for index in 0..32 {
            request(&mut stream, "input", json!({"input": format!("{index}:{expected}")}));
            reply(&mut stream, Value::Null);
            request(&mut stream, "input", json!({"input": "\r"}));
            reply(&mut stream, Value::Null);
        }
    });
    let client = Client::from_state_json(&serde_json::to_vec(&record).unwrap()).unwrap();
    let mut connection = client.connect().unwrap();
    let started = Instant::now();
    for index in 0..32 {
        connection.write_input(&format!("{index}:{paste}")).unwrap();
        connection.write_input("\r").unwrap();
    }
    eprintln!("32 multiline pastes + submit keys: {:?}", started.elapsed());
    worker.join().unwrap();
}

#[test]
fn refuses_responses_without_a_complete_json_line() {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let record = old_worker_record(listener.local_addr().unwrap().port());
    let worker = thread::spawn(move || {
        let mut stream = accept(listener);
        request(&mut stream, "ready", Value::Null);
        write!(stream.get_mut(), "{}", json!({"ok": true, "result": null})).unwrap();
    });
    let client = Client::from_state_json(&serde_json::to_vec(&record).unwrap()).unwrap();
    assert_eq!(
        client
            .request::<Value>("ready", Value::Null)
            .unwrap_err()
            .to_string(),
        "Agent 会话宿主响应不完整"
    );
    worker.join().unwrap();
}
