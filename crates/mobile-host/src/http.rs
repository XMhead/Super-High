use std::{
    collections::HashMap,
    io::{BufRead, BufReader, Read, Write},
    net::TcpStream,
    path::{Path, PathBuf},
    time::{Duration, SystemTime, UNIX_EPOCH},
};

const MAX_REQUEST_HEAD_BYTES: usize = 64 * 1024;
const MAX_REQUEST_BODY_BYTES: usize = 1024 * 1024;
const MAX_ATTACHMENT_BODY_BYTES: usize = 48 * 1024 * 1024;

pub struct HttpRequest {
    pub method: String,
    pub raw_path: String,
    token: String,
    pub body: Vec<u8>,
}

impl HttpRequest {
    pub fn bearer_token(&self) -> &str {
        &self.token
    }
}

pub(crate) fn handle_connection(
    mut stream: TcpStream,
    authorize: &impl Fn(&HttpRequest) -> bool,
    assets: &impl Fn() -> Option<PathBuf>,
    route: &impl Fn(&mut TcpStream, HttpRequest),
) {
    if configure_connection(&stream).is_err() {
        return;
    }

    let request = match read_request(&mut stream) {
        Ok(Some(request)) => request,
        Ok(None) => return,
        Err(status) => {
            write_json_error(
                &mut stream,
                status,
                match status {
                    413 => "请求体过大",
                    431 => "请求头过大",
                    408 => "HTTP 请求读取超时",
                    _ => "HTTP 请求无效",
                },
            );
            return;
        }
    };

    if request.method == "OPTIONS" {
        write_response(&mut stream, 204, "text/plain; charset=utf-8", &[]);
        return;
    }

    if handle_public_request(&mut stream, &request, assets) {
        return;
    }

    if !authorize(&request) {
        write_json_error(&mut stream, 401, "手机端令牌不正确");
        return;
    }

    route(&mut stream, request);
}

fn is_mobile_page_request(raw_path: &str) -> bool {
    let path = raw_path.split('?').next().unwrap_or(raw_path);
    path == "/mobile" || path.starts_with("/mobile/")
}

pub fn mobile_page_directory(manifest: &Path) -> Option<PathBuf> {
    let repository = manifest.join("../dist-mobile");
    let executable = std::env::current_exe().ok()?;
    let executable_dir = executable.parent()?;
    // Repository builds read the watched output directly, even if an older copy
    // was previously bundled beside the executable. Installed apps use resources.
    let repository_target = manifest.join("target");
    if executable.starts_with(repository_target) && repository.is_dir() {
        return Some(repository);
    }
    let installed = executable_dir.join("dist-mobile");
    if installed.is_dir() {
        Some(installed)
    } else if repository.is_dir() {
        Some(repository)
    } else {
        None
    }
}

fn mobile_relative_path(raw_path: &str) -> Option<PathBuf> {
    let path = raw_path.split('?').next()?;
    let relative = path.strip_prefix("/mobile/")?;
    if relative.is_empty() {
        return Some(PathBuf::from("index.mobile.html"));
    }
    let mut decoded = Vec::new();
    let mut bytes = relative.bytes();
    while let Some(byte) = bytes.next() {
        if byte == b'%' {
            let high = (bytes.next()? as char).to_digit(16)?;
            let low = (bytes.next()? as char).to_digit(16)?;
            decoded.push((high * 16 + low) as u8);
        } else {
            decoded.push(byte);
        }
    }
    let decoded = String::from_utf8(decoded).ok()?;
    if decoded.chars().any(|ch| {
        ch.is_control()
            || matches!(
                ch,
                '\\' | ':' | '%' | '?' | '#' | '*' | '"' | '<' | '>' | '|'
            )
    }) {
        return None;
    }
    if decoded
        .split('/')
        .any(|part| part.is_empty() || part.starts_with('.') || part.ends_with(['.', ' ']))
    {
        return None;
    }
    Some(PathBuf::from(decoded))
}

fn mobile_content_type(path: &Path) -> Option<&'static str> {
    match path.extension()?.to_str()?.to_ascii_lowercase().as_str() {
        "html" => Some("text/html; charset=utf-8"),
        "js" | "mjs" => Some("text/javascript; charset=utf-8"),
        "css" => Some("text/css; charset=utf-8"),
        "json" => Some("application/json; charset=utf-8"),
        "svg" => Some("image/svg+xml"),
        "png" => Some("image/png"),
        "jpg" | "jpeg" => Some("image/jpeg"),
        "webp" => Some("image/webp"),
        "gif" => Some("image/gif"),
        "ico" => Some("image/x-icon"),
        "woff" => Some("font/woff"),
        "woff2" => Some("font/woff2"),
        "ttf" => Some("font/ttf"),
        "wasm" => Some("application/wasm"),
        _ => None,
    }
}

fn read_mobile_asset(root: &Path, relative: &Path) -> Result<(Vec<u8>, &'static str), u16> {
    let content_type = mobile_content_type(relative).ok_or(404u16)?;
    let root = root.canonicalize().map_err(|_| 404u16)?;
    let target = root.join(relative).canonicalize().map_err(|_| 404u16)?;
    if !target.starts_with(&root) || !target.is_file() {
        return Err(404);
    }
    let body = std::fs::read(target).map_err(|_| 404u16)?;
    Ok((body, content_type))
}

fn handle_public_request(
    stream: &mut TcpStream,
    request: &HttpRequest,
    assets: &impl Fn() -> Option<PathBuf>,
) -> bool {
    if !is_mobile_page_request(&request.raw_path) {
        return false;
    }
    if request.method != "GET" {
        write_json_error(stream, 405, "手机页面只支持 GET 请求");
        return true;
    }
    if request.raw_path.split('?').next() == Some("/mobile") {
        let _ = stream.write_all(b"HTTP/1.1 302 Found\r\nLocation: /mobile/\r\nCache-Control: no-store\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
        return true;
    }
    let Some(relative) = mobile_relative_path(&request.raw_path) else {
        write_json_error(stream, 404, "手机页面路径无效");
        return true;
    };
    let Some(root) = assets() else {
        write_response(
            stream,
            503,
            "text/plain; charset=utf-8",
            "手机页面尚未准备好。请更新电脑端 Super High；开发时请先运行 npm run mobile:build。"
                .as_bytes(),
        );
        return true;
    };
    match read_mobile_asset(&root, &relative) {
        Ok((body, content_type)) => write_response(stream, 200, content_type, &body),
        Err(status) => write_response(
            stream,
            status,
            "text/plain; charset=utf-8",
            "手机页面文件不存在，请刷新页面或更新电脑端手机页面。".as_bytes(),
        ),
    }
    true
}

fn configure_connection(stream: &TcpStream) -> std::io::Result<()> {
    // Windows accepted sockets inherit the listener's nonblocking mode. Each
    // connection has its own worker and must wait for HTTP packets to arrive.
    stream.set_nonblocking(false)?;
    stream.set_read_timeout(Some(Duration::from_secs(20)))?;
    stream.set_write_timeout(Some(Duration::from_secs(20)))
}

fn read_request(stream: &mut TcpStream) -> Result<Option<HttpRequest>, u16> {
    let mut reader = BufReader::new(stream.try_clone().map_err(|_| 400u16)?);
    let mut head_bytes = 0usize;
    let request_line = match read_limited_line(&mut reader, MAX_REQUEST_HEAD_BYTES, true) {
        Ok(Some(line)) => line,
        // Browsers open speculative sockets before sending a request. Do not
        // leave a synthetic 400 response on an idle connection they may reuse.
        Ok(None) => return Ok(None),
        Err(status) => return Err(status),
    };
    head_bytes = head_bytes.saturating_add(request_line.as_bytes().len());
    let mut parts = request_line.split_whitespace();
    let Some(method) = parts.next() else {
        return Ok(None);
    };
    let Some(raw_path) = parts.next() else {
        return Ok(None);
    };

    let mut token = String::new();
    let mut content_length = None;
    loop {
        let remaining = MAX_REQUEST_HEAD_BYTES.saturating_sub(head_bytes);
        let Some(line) = read_limited_line(&mut reader, remaining, false)? else {
            break;
        };
        head_bytes = head_bytes.saturating_add(line.as_bytes().len());
        let trimmed = line.trim();
        if trimmed.is_empty() {
            break;
        }
        let lower = trimmed.to_ascii_lowercase();
        if lower.starts_with("transfer-encoding:") {
            return Err(400);
        }
        if let Some((name, value)) = trimmed.split_once(':') {
            if name.eq_ignore_ascii_case("content-length") {
                if content_length.is_some() {
                    return Err(400);
                }
                let length = value.trim().parse::<usize>().map_err(|_| 400u16)?;
                let limit = if method.eq_ignore_ascii_case("POST")
                    && decoded_path(raw_path) == "/api/mobile/attachments"
                {
                    MAX_ATTACHMENT_BODY_BYTES
                } else {
                    if method.eq_ignore_ascii_case("POST") && decoded_path(raw_path) == "/api/mobile/phone/poll" {
                        8 * 1024 * 1024
                    } else { MAX_REQUEST_BODY_BYTES }
                };
                if length > limit {
                    return Err(413);
                }
                content_length = Some(length);
            }
        }
        if lower.starts_with("authorization: bearer ") {
            token = trimmed[22..].trim().to_string();
        }
    }

    let mut body = vec![0; content_length.unwrap_or(0)];
    reader.read_exact(&mut body).map_err(request_read_error)?;
    Ok(Some(HttpRequest {
        method: method.to_ascii_uppercase(),
        raw_path: raw_path.to_string(),
        token,
        body,
    }))
}

fn request_read_error(error: std::io::Error) -> u16 {
    match error.kind() {
        std::io::ErrorKind::TimedOut | std::io::ErrorKind::WouldBlock => 408,
        _ => 400,
    }
}

fn read_limited_line<R: BufRead>(
    reader: &mut R,
    max_bytes: usize,
    allow_idle_timeout: bool,
) -> Result<Option<String>, u16> {
    let mut bytes = Vec::new();
    loop {
        let (consume, found_newline) = {
            let available = match reader.fill_buf() {
                Ok(available) => available,
                Err(error) => {
                    let status = request_read_error(error);
                    if allow_idle_timeout && bytes.is_empty() && status == 408 {
                        return Ok(None);
                    }
                    return Err(status);
                }
            };
            if available.is_empty() {
                break;
            }
            let take = available
                .iter()
                .position(|byte| *byte == b'\n')
                .map(|position| position + 1)
                .unwrap_or(available.len());
            if bytes.len().saturating_add(take) > max_bytes {
                return Err(431);
            }
            bytes.extend_from_slice(&available[..take]);
            (take, available[take - 1] == b'\n')
        };
        reader.consume(consume);
        if found_newline {
            break;
        }
    }

    if bytes.is_empty() {
        Ok(None)
    } else {
        Ok(Some(String::from_utf8_lossy(&bytes).into_owned()))
    }
}

pub fn parse_body<T: serde::de::DeserializeOwned>(
    stream: &mut TcpStream,
    body: &[u8],
) -> Option<T> {
    match serde_json::from_slice(body) {
        Ok(value) => Some(value),
        Err(_) => {
            write_json_error(stream, 400, "JSON 请求体无效");
            None
        }
    }
}

pub fn decoded_path(raw_path: &str) -> String {
    url_decode(
        raw_path
            .split('?')
            .next()
            .unwrap_or(raw_path)
            .trim_end_matches('/'),
    )
}

pub fn query_params(raw_path: &str) -> HashMap<String, String> {
    let mut params = HashMap::new();
    let Some(query) = raw_path.split_once('?').map(|(_, query)| query) else {
        return params;
    };
    for part in query.split('&') {
        if part.is_empty() {
            continue;
        }
        let (key, value) = part.split_once('=').unwrap_or((part, ""));
        params.insert(url_decode(key), url_decode(value));
    }
    params
}

fn url_decode(input: &str) -> String {
    let mut bytes = Vec::new();
    let mut chars = input.chars();
    while let Some(ch) = chars.next() {
        if ch == '%' {
            let hex = chars.by_ref().take(2).collect::<String>();
            if let Ok(byte) = u8::from_str_radix(&hex, 16) {
                bytes.push(byte);
            }
        } else if ch == '+' {
            bytes.push(b' ');
        } else {
            let mut buffer = [0; 4];
            bytes.extend_from_slice(ch.encode_utf8(&mut buffer).as_bytes());
        }
    }
    String::from_utf8_lossy(&bytes).into_owned()
}

pub fn now_seconds() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}

pub fn write_json<T: serde::Serialize>(stream: &mut TcpStream, status: u16, value: &T) {
    match serde_json::to_vec(value) {
        Ok(body) => write_response(stream, status, "application/json; charset=utf-8", &body),
        Err(error) => write_json_error(stream, 500, &format!("序列化响应失败：{error}")),
    }
}

pub fn write_json_error(stream: &mut TcpStream, status: u16, message: &str) {
    let body = serde_json::json!({ "error": message }).to_string();
    write_response(
        stream,
        status,
        "application/json; charset=utf-8",
        body.as_bytes(),
    );
}

pub fn write_response(stream: &mut TcpStream, status: u16, content_type: &str, body: &[u8]) {
    let _ = write_response_head(stream, status, content_type, body.len() as u64)
        .and_then(|()| stream.write_all(body))
        .and_then(|()| stream.flush());
}

pub fn write_response_head(stream: &mut TcpStream, status: u16, content_type: &str, length: u64) -> std::io::Result<()> {
    let status_text = match status {
        200 => "OK",
        204 => "No Content",
        400 => "Bad Request",
        401 => "Unauthorized",
        403 => "Forbidden",
        404 => "Not Found",
        405 => "Method Not Allowed",
        408 => "Request Timeout",
        413 => "Payload Too Large",
        415 => "Unsupported Media Type",
        431 => "Request Header Fields Too Large",
        500 => "Internal Server Error",
        503 => "Service Unavailable",
        _ => "Unknown",
    };
    let disposition = if content_type == "application/vnd.android.package-archive" {
        "Content-Disposition: attachment; filename=\"SuperHigh.apk\"\r\n"
    } else { "" };
    let header = format!(
        "HTTP/1.1 {status} {status_text}\r\nContent-Type: {content_type}\r\n{disposition}Content-Length: {}\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\nAccess-Control-Allow-Origin: *\r\nAccess-Control-Allow-Methods: GET, HEAD, POST, OPTIONS\r\nAccess-Control-Allow-Headers: Authorization, Content-Type\r\nConnection: close\r\n\r\n",
        length
    );
    stream.write_all(header.as_bytes())
}

#[cfg(test)]
mod tests {
    use super::{query_params, url_decode};

    #[test]
    fn static_paths_reject_traversal_and_windows_aliases() {
        for path in [
            "/mobile/../secret.json",
            "/mobile/%2e%2e/secret.json",
            "/mobile/assets/%2e%2e/secret.json",
            "/mobile/%252e%252e/secret.json",
            "/mobile/%5csecret.json",
            "/mobile/C:/secret.json",
            "/mobile/a.js:secret",
            "/mobile/assets//a.js",
            "/mobile/assets./a.js",
            "/mobile/a%00.js",
            "/mobile/%zz.js",
            "/mobile/%ff.js",
            "/mobile/.env",
        ] {
            assert!(super::mobile_relative_path(path).is_none(), "{path}");
        }
        assert_eq!(
            super::mobile_relative_path("/mobile/?v=2").unwrap(),
            std::path::Path::new("index.mobile.html")
        );
        assert_eq!(
            super::mobile_relative_path("/mobile/assets/app.js?v=2").unwrap(),
            std::path::Path::new("assets/app.js")
        );
        assert_eq!(
            super::mobile_relative_path("/mobile/index.mobile.html").unwrap(),
            std::path::Path::new("index.mobile.html")
        );
    }

    #[test]
    fn static_assets_read_fresh_bytes_and_stay_inside_page_directory() {
        let temporary = tempfile::tempdir().unwrap();
        let root = temporary.path().join("dist-mobile");
        std::fs::create_dir(&root).unwrap();
        let index = root.join("index.mobile.html");
        std::fs::write(&index, "first").unwrap();
        let relative = std::path::Path::new("index.mobile.html");
        assert_eq!(
            super::read_mobile_asset(&root, relative).unwrap().0,
            b"first"
        );
        std::fs::write(&index, "updated").unwrap();
        let (body, mime) = super::read_mobile_asset(&root, relative).unwrap();
        assert_eq!(body, b"updated");
        assert_eq!(mime, "text/html; charset=utf-8");
        std::fs::write(temporary.path().join("secret.json"), "secret").unwrap();
        for path in ["../secret.json", ".", "missing.js"] {
            assert_eq!(
                super::read_mobile_asset(&root, std::path::Path::new(path)).err(),
                Some(404)
            );
        }
    }

    #[test]
    fn public_route_never_claims_authenticated_api_paths() {
        use std::net::{TcpListener, TcpStream};
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let _client = TcpStream::connect(listener.local_addr().unwrap()).unwrap();
        let (mut server, _) = listener.accept().unwrap();
        for raw_path in [
            "/api/mobile/status",
            "/api/mobile/font-style",
            "/api/mobile/terminals",
            "/api/mobile/files/text?path=test",
            "/api/mobile/files/media?path=test",
            "/mobile-api",
            "/%6dobile/",
            "/",
        ] {
            let request = super::HttpRequest {
                method: "GET".into(),
                raw_path: raw_path.into(),
                token: String::new(),
                body: Vec::new(),
            };
            assert!(
                !super::handle_public_request(&mut server, &request, &|| None),
                "{raw_path}"
            );
        }
        assert!(super::is_mobile_page_request("/mobile/?v=1"));
        assert!(super::is_mobile_page_request("/mobile"));
    }

    fn parse_request(bytes: &[u8]) -> Result<Option<super::HttpRequest>, u16> {
        use std::{
            io::Write,
            net::{TcpListener, TcpStream},
        };
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let mut client = TcpStream::connect(listener.local_addr().unwrap()).unwrap();
        let bytes = bytes.to_vec();
        let writer = std::thread::spawn(move || {
            let _ = client.write_all(&bytes);
            let _ = client.shutdown(std::net::Shutdown::Write);
        });
        let (mut server, _) = listener.accept().unwrap();
        let result = super::read_request(&mut server);
        drop(server);
        writer.join().unwrap();
        result
    }

    #[test]
    fn accepted_nonblocking_socket_waits_for_fragmented_request() {
        use std::io::Write;
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        listener.set_nonblocking(true).unwrap();
        let mut client = std::net::TcpStream::connect(listener.local_addr().unwrap()).unwrap();
        let (mut server, _) = listener.accept().unwrap();
        // Also exercise this Windows inheritance behavior on other platforms.
        server.set_nonblocking(true).unwrap();
        super::configure_connection(&server).unwrap();
        let writer = std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_millis(30));
            client
                .write_all(
                    b"POST /api/mobile/terminals/input HTTP/1.1\r\nContent-Length: 2\r\n\r\n",
                )
                .unwrap();
            std::thread::sleep(std::time::Duration::from_millis(30));
            client.write_all(b"{}").unwrap();
        });
        let request = super::read_request(&mut server).unwrap().unwrap();
        assert_eq!(request.body, b"{}");
        writer.join().unwrap();
    }

    #[test]
    fn idle_browser_preconnection_closes_without_a_bad_request_response() {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let _client = std::net::TcpStream::connect(listener.local_addr().unwrap()).unwrap();
        let (mut server, _) = listener.accept().unwrap();
        server
            .set_read_timeout(Some(std::time::Duration::from_millis(30)))
            .unwrap();
        assert!(matches!(super::read_request(&mut server), Ok(None)));
    }

    #[test]
    fn incomplete_request_timeout_is_not_malformed_http() {
        use std::io::Write;
        for bytes in [
            b"GET /api/mobile/status HTTP/1.1\r\n".as_slice(),
            b"GET /api/mobile/stat".as_slice(),
        ] {
            let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
            let mut client = std::net::TcpStream::connect(listener.local_addr().unwrap()).unwrap();
            client.write_all(bytes).unwrap();
            let (mut server, _) = listener.accept().unwrap();
            server
                .set_read_timeout(Some(std::time::Duration::from_millis(30)))
                .unwrap();
            assert_eq!(super::read_request(&mut server).err(), Some(408));
        }
    }

    #[test]
    fn parses_authenticated_post_body_without_losing_buffered_bytes() {
        let request = parse_request(b"POST /api/mobile/terminals/input HTTP/1.1\r\nAuthorization: Bearer secret\r\nContent-Length: 2\r\n\r\n{}").unwrap().unwrap();
        assert_eq!(request.method, "POST");
        assert_eq!(request.token, "secret");
        assert_eq!(request.body, b"{}");
    }

    #[test]
    fn attachment_request_accepts_large_body_only_on_upload_endpoint() {
        use base64::Engine as _;
        // Valid uncompressed 768 x 768, 24-bit BMP exercises a real image above 1 MiB.
        let mut image = vec![0xA5; 54 + 768 * 768 * 3];
        image[..54].fill(0);
        image[..2].copy_from_slice(b"BM");
        let file_size = image.len() as u32;
        image[2..6].copy_from_slice(&file_size.to_le_bytes());
        image[10..14].copy_from_slice(&54u32.to_le_bytes());
        image[14..18].copy_from_slice(&40u32.to_le_bytes());
        image[18..22].copy_from_slice(&768u32.to_le_bytes());
        image[22..26].copy_from_slice(&768u32.to_le_bytes());
        image[26..28].copy_from_slice(&1u16.to_le_bytes());
        image[28..30].copy_from_slice(&24u16.to_le_bytes());
        let directory = tempfile::tempdir().unwrap();
        let body = serde_json::to_vec(&serde_json::json!({"root": directory.path(), "name": "photo.bmp", "dataUrl": format!("data:image/bmp;base64,{}", base64::engine::general_purpose::STANDARD.encode(&image))})).unwrap();
        let mut request = format!(
            "POST /api/mobile/attachments HTTP/1.1\r\nContent-Length: {}\r\n\r\n",
            body.len()
        )
        .into_bytes();
        request.extend_from_slice(&body);
        let parsed = parse_request(&request).unwrap().unwrap();
        assert_eq!(parsed.body, body);
        let attachment: crate::workspace::AttachmentRequest =
            serde_json::from_slice(&parsed.body).unwrap();
        let saved = superhigh_workspace_fs::pasted_image::save_attachment_data_url(
            std::path::Path::new(&attachment.root),
            &attachment.name,
            &attachment.data_url,
        )
        .unwrap();
        assert_eq!(std::fs::read(saved.path).unwrap(), image);
        for (method, endpoint, length) in [
            ("GET", "/api/mobile/attachments", 1048577),
            ("POST", "/api/mobile/preferences", 1048577),
            ("POST", "/api/mobile/attachments", 50331649),
        ] {
            let request =
                format!("{method} {endpoint} HTTP/1.1\r\nContent-Length: {length}\r\n\r\n");
            assert_eq!(parse_request(request.as_bytes()).err(), Some(413));
        }
    }

    #[test]
    fn rejects_oversized_ambiguous_and_truncated_request_bodies() {
        for (bytes, status) in [
            (
                &b"POST / HTTP/1.1\r\nContent-Length: 1048577\r\n\r\n"[..],
                413,
            ),
            (
                &b"POST / HTTP/1.1\r\nContent-Length: 0\r\nContent-Length: 2\r\n\r\n{}"[..],
                400,
            ),
            (
                &b"POST / HTTP/1.1\r\nTransfer-Encoding: chunked\r\n\r\n"[..],
                400,
            ),
            (&b"POST / HTTP/1.1\r\nContent-Length: 3\r\n\r\n{}"[..], 400),
        ] {
            assert_eq!(parse_request(bytes).err(), Some(status));
        }
    }

    #[test]
    fn query_params_parse_windows_paths() {
        let params = query_params("/api/mobile/dirs?path=D%3A%5CDemo+Files&q=test");

        assert_eq!(params.get("path").unwrap(), r"D:\Demo Files");
        assert_eq!(params.get("q").unwrap(), "test");
    }
    #[test]
    fn decodes_utf8_query_values() {
        assert_eq!(url_decode("D%3A%5C%E9%A1%B9%E7%9B%AE"), r"D:\项目");
    }
}
