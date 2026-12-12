fn main() {
    if std::env::args().nth(1).as_deref() == Some("__launch-desktop") {
        std::process::exit(super_high_lib::desktop_launch::run_from_env());
    }
    if std::env::args().nth(1).as_deref() == Some("__agent-console") {
        std::process::exit(super_high_lib::agent_console::run_from_env());
    }
    if std::env::args().nth(1).as_deref() == Some("__agent-host") {
        std::process::exit(super_high_lib::agent_host::worker_from_env());
    }
    if std::env::args().nth(1).as_deref() == Some("__agent-start") {
        std::process::exit(super_high_lib::agent_host::start_for_desktop_from_env());
    }
    if std::env::args().nth(1).as_deref() == Some("__agent-external") {
        std::process::exit(super_high_lib::agent_host::external_for_desktop_from_env());
    }
    if std::env::args().nth(1).as_deref() == Some("__agent-chat-history") {
        std::process::exit(super_high_lib::agent_host::chat_history_from_env());
    }
    std::process::exit(super_high_lib::run_cli_from_env());
}
