use std::{
    net::{TcpListener, TcpStream},
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
    thread,
    time::Duration,
};

use anyhow::Context;

mod http;
mod network;
mod notices;
mod terminal;
mod workspace;

pub use http::{
    decoded_path, mobile_page_directory, now_seconds, parse_body, query_params, write_json,
    write_json_error, write_response, write_response_head, HttpRequest,
};
pub use network::{bind_mobile_host_listener, urls_for_port, BIND_ADDRESS};
pub use notices::{MobileNotice, MobileNoticeReply, NoticeFeed, valid_notice_answers};
pub use terminal::{buffer_since, wait_for_terminal_buffer};
pub use workspace::{path_allowed, required_path_param, route_workspace, workspace_route};

pub struct Server {
    stop: Arc<AtomicBool>,
    listener_thread: Option<thread::JoinHandle<()>>,
}

impl Server {
    pub fn start(
        listener: TcpListener,
        authorize: impl Fn(&HttpRequest) -> bool + Send + Sync + 'static,
        assets: impl Fn() -> Option<PathBuf> + Send + Sync + 'static,
        route: impl Fn(&mut TcpStream, HttpRequest) + Send + Sync + 'static,
    ) -> anyhow::Result<Self> {
        listener
            .set_nonblocking(true)
            .context("failed to set mobile host listener nonblocking")?;
        let stop = Arc::new(AtomicBool::new(false));
        let thread_stop = Arc::clone(&stop);
        let config = Arc::new((authorize, assets, route));
        let listener_thread = thread::Builder::new()
            .name("superhigh-mobile-host".into())
            .spawn(move || {
                while !thread_stop.load(Ordering::Relaxed) {
                    match listener.accept() {
                        Ok((stream, _)) => {
                            let config = Arc::clone(&config);
                            thread::spawn(move || {
                                let (authorize, assets, route) = &*config;
                                http::handle_connection(stream, authorize, assets, route);
                            });
                        }
                        Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => {
                            thread::sleep(Duration::from_millis(5));
                        }
                        Err(error) => {
                            eprintln!("[Super High] Mobile Host connection error: {error}");
                            thread::sleep(Duration::from_millis(200));
                        }
                    }
                }
            })?;
        Ok(Self {
            stop,
            listener_thread: Some(listener_thread),
        })
    }
}

impl Drop for Server {
    fn drop(&mut self) {
        network::stop_listener_thread(&self.stop, self.listener_thread.take());
    }
}
