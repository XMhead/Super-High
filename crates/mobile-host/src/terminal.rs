use std::{
    thread,
    time::{Duration, Instant},
};

pub fn buffer_since(
    snapshot: superhigh_agent_host_client::TerminalBufferSnapshot,
    after: Option<u64>,
    running: bool,
) -> serde_json::Value {
    let offset = after
        .filter(|after| *after >= snapshot.start_byte && *after <= snapshot.end_byte)
        .map(|after| (after - snapshot.start_byte) as usize)
        .filter(|offset| snapshot.buffer.is_char_boundary(*offset));
    let reset = after.is_some() && offset.is_none();
    let offset = offset.unwrap_or(0);
    serde_json::json!({"buffer": &snapshot.buffer[offset..], "startByte": snapshot.start_byte + offset as u64, "endByte": snapshot.end_byte, "running": running, "reset": reset, "cols": snapshot.cols, "rows": snapshot.rows})
}

pub fn wait_for_terminal_buffer(
    after: Option<u64>,
    known_size: Option<(u16, u16)>,
    wait: Duration,
    mut read: impl FnMut()
        -> anyhow::Result<(superhigh_agent_host_client::TerminalBufferSnapshot, bool)>,
) -> anyhow::Result<(superhigh_agent_host_client::TerminalBufferSnapshot, bool)> {
    let deadline = Instant::now() + wait.min(Duration::from_millis(1500));
    let mut known_size = known_size;
    loop {
        let (snapshot, running) = read()?;
        let size = (snapshot.cols, snapshot.rows);
        let previous_size = *known_size.get_or_insert(size);
        if after != Some(snapshot.end_byte)
            || !running
            || size != previous_size
            || Instant::now() >= deadline
        {
            return Ok((snapshot, running));
        }
        // No terminal/session lock is retained while waiting. Bound idle CPU work
        // and wake promptly for output, a desktop resize, or process exit.
        thread::sleep(
            Duration::from_millis(16).min(deadline.saturating_duration_since(Instant::now())),
        );
    }
}
