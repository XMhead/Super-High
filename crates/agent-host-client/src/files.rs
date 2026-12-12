use std::{
    fs::File,
    io::{BufRead, BufReader, Read, Write},
    net::{Ipv4Addr, SocketAddr, TcpStream},
    path::{Path, PathBuf},
    time::Duration,
};

use anyhow::{ensure, Context, Result};
use serde::{Deserialize, Serialize};
use serde_json::Value;

pub const GPUI_FILES_CONTROL_ENV: &str = "SUPERHIGH_GPUI_FILES_CONTROL";
pub const MAX_FILES_MESSAGE: usize = 256 * 1024;

pub fn gpui_files_control_path(data_dir: &Path) -> PathBuf {
    data_dir.join("cache").join("files-control.json")
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct FilesControlEndpoint {
    pub port: u16,
    pub token: String,
}

/// Connect only to the local endpoint published by the owning desktop instance.
pub fn send_gpui_file_request(endpoint: &Path, request: Value) -> Result<Value> {
    send_gpui_control_request(endpoint, request, Duration::from_secs(15))
}

pub fn send_gpui_control_request(endpoint: &Path, mut request: Value, timeout: Duration) -> Result<Value> {
    ensure!(
        endpoint.is_absolute()
            && endpoint
                .file_name()
                .is_some_and(|name| name == "files-control.json"),
        "GPUI 文件接口路径无效"
    );
    let file = File::open(endpoint).context("请先启动对应的 Super High GPUI")?;
    let endpoint: FilesControlEndpoint =
        serde_json::from_reader(file.take(4096)).context("GPUI 文件接口配置无效")?;
    request["token"] = Value::String(endpoint.token);
    let address = SocketAddr::from((Ipv4Addr::LOCALHOST, endpoint.port));
    let mut stream = TcpStream::connect_timeout(&address, Duration::from_secs(2))
        .context("无法连接 Super High GPUI 文件接口")?;
    stream.set_write_timeout(Some(Duration::from_secs(2)))?;
    stream.set_read_timeout(Some(timeout))?;
    let mut bytes = serde_json::to_vec(&request)?;
    ensure!(bytes.len() < MAX_FILES_MESSAGE, "GPUI 文件请求过长");
    bytes.push(b'\n');
    stream.write_all(&bytes)?;
    let mut line = String::new();
    BufReader::new(stream)
        .take(MAX_FILES_MESSAGE as u64)
        .read_line(&mut line)?;
    ensure!(line.ends_with('\n'), "GPUI 文件接口未返回完整的响应");
    serde_json::from_str(&line).context("GPUI 文件接口响应无效")
}
