use std::{fs, path::Path, time::Duration};

use anyhow::Result;
use rusqlite::{params, Connection, OpenFlags};
use serde::{Deserialize, Serialize};

pub const HISTORY_SESSION_ID: &str = "cli-history";
pub const DESKTOP_DATABASE: &str = "prompt-history.sqlite3";

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    pub id: String,
    pub session_id: String,
    pub role: String,
    pub content: String,
    pub timestamp: String,
}

pub fn append_desktop(
    data_dir: &Path,
    workspace: &Path,
    session_id: &str,
    content: &str,
    timestamp: &str,
) -> Result<()> {
    fs::create_dir_all(data_dir)?;
    let connection = Connection::open(data_dir.join(DESKTOP_DATABASE))?;
    connection.busy_timeout(Duration::from_millis(750))?;
    connection.execute_batch(
        "CREATE TABLE IF NOT EXISTS cli_history_messages (
            id TEXT PRIMARY KEY,
            source TEXT NOT NULL,
            file_path TEXT NOT NULL,
            content TEXT NOT NULL,
            timestamp TEXT NOT NULL,
            cwd TEXT NOT NULL DEFAULT ''
        );",
    )?;
    record(
        &connection,
        content,
        timestamp,
        Some(&workspace.to_string_lossy()),
        session_id,
    )
}

pub fn record(
    connection: &Connection,
    content: &str,
    timestamp: &str,
    cwd: Option<&str>,
    session_id: &str,
) -> Result<()> {
    let content = content.replace("\r\n", "\n");
    let content = content.trim();
    if content.is_empty() || is_injected_prompt(content) {
        return Ok(());
    }
    let file = format!("superhigh:{session_id}");
    let id = stable_id(&["superhigh", &file, timestamp, content]);
    connection.execute(
        "INSERT OR REPLACE INTO cli_history_messages (id, source, file_path, content, timestamp, cwd)
         VALUES (?1, 'superhigh', ?2, ?3, ?4, ?5)",
        params![id, file, content, timestamp, cwd.unwrap_or("").trim()],
    )?;
    Ok(())
}

pub fn read_file(path: &Path, workspace: &Path) -> Result<Vec<Entry>> {
    if !path.try_exists()? {
        return Ok(Vec::new());
    }
    let connection = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    connection.busy_timeout(Duration::from_millis(750))?;
    let has_history: bool = connection.query_row(
        "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE name = 'cli_history_messages' AND type = 'table')",
        [], |row| row.get(0),
    )?;
    if !has_history {
        return Ok(Vec::new());
    }
    recent(&connection, workspace)
}

pub fn recent(connection: &Connection, workspace: &Path) -> Result<Vec<Entry>> {
    let key = workspace_key(&workspace.to_string_lossy());
    if key.is_empty() {
        return Ok(Vec::new());
    }
    let mut statement = connection.prepare(
        "SELECT id, content, timestamp, cwd FROM cli_history_messages
         WHERE source = 'superhigh' AND julianday(timestamp) >= julianday('now', '-7 days')
         ORDER BY timestamp DESC",
    )?;
    let mut rows = statement.query([])?;
    let mut prompts = Vec::new();
    while let Some(row) = rows.next()? {
        let cwd: String = row.get(3)?;
        if workspace_key(&cwd) == key {
            prompts.push(Entry {
                id: row.get(0)?,
                session_id: HISTORY_SESSION_ID.into(),
                role: "user".into(),
                content: row.get(1)?,
                timestamp: row.get(2)?,
            });
        }
    }
    Ok(prompts)
}

fn workspace_key(path: &str) -> String {
    let path = path.trim().replace('\u{005c}', "/");
    let path = path
        .strip_prefix("//?/")
        .unwrap_or(&path)
        .trim_end_matches('/');
    if cfg!(windows) {
        path.to_lowercase()
    } else {
        path.to_owned()
    }
}

pub fn is_injected_prompt(text: &str) -> bool {
    let start = text.trim_start();
    [
        "# AGENTS.md",
        "<INSTRUCTIONS>",
        "<environment_context>",
        "<local-command",
        "<command-name",
        "<system-reminder",
    ]
    .iter()
    .any(|prefix| start.starts_with(prefix))
}

pub fn stable_id(parts: &[&str]) -> String {
    let mut hash = 14695981039346656037u64;
    for part in parts {
        for byte in part.as_bytes() {
            hash ^= *byte as u64;
            hash = hash.wrapping_mul(1099511628211);
        }
        hash ^= 0xFF;
        hash = hash.wrapping_mul(1099511628211);
    }
    format!("h-{hash:016x}")
}
