use superhigh_agent_host_client::kill_process_tree;

pub fn kill_pty_child_tree(child: &mut (dyn portable_pty::Child + Send + Sync)) {
    if matches!(child.try_wait(), Ok(Some(_))) { return; }
    if let Some(process_id) = child.process_id() {
        if kill_process_tree(process_id) {
            return;
        }
    }

    let _ = child.kill();
}
