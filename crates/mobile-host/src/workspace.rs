use crate::{parse_body, write_json, write_json_error, write_response, HttpRequest};
use std::{
    collections::HashMap,
    fs::File,
    io::{self, Read},
    net::TcpStream,
    path::{Path, PathBuf},
};
use superhigh_workspace_fs::{
    list_directory, media_mime_type, normalize_path, read_image_as_data_url, read_text_file,
};
use superhigh_workspace_search::{search_project_files, ProjectSearchOptions};

pub fn route_workspace(
    stream: &mut TcpStream,
    roots: &[PathBuf],
    request: &HttpRequest,
    path: &str,
    params: &HashMap<String, String>,
) -> bool {
    match (request.method.as_str(), path) {
        ("POST", "/api/mobile/attachments") => handle_attachment(stream, roots, &request.body),
        ("GET", "/api/mobile/dirs") => handle_list_directory(stream, roots, params),
        ("GET", "/api/mobile/files/text") => handle_read_text(stream, roots, params),
        ("GET", "/api/mobile/files/image") => handle_read_image(stream, roots, params),
        ("GET", "/api/mobile/files/media") => handle_read_media(stream, roots, params),
        ("GET", "/api/mobile/search") => handle_search(stream, roots, params),
        _ => return false,
    }
    true
}

pub fn workspace_route(method: &str, path: &str) -> bool {
    matches!(
        (method, path),
        ("POST", "/api/mobile/attachments")
            | (
                "GET",
                "/api/mobile/dirs"
                    | "/api/mobile/files/text"
                    | "/api/mobile/files/image"
                    | "/api/mobile/files/media"
                    | "/api/mobile/search"
            )
    )
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct AttachmentRequest {
    pub(crate) root: String,
    pub(crate) name: String,
    pub(crate) data_url: String,
}

fn handle_attachment(stream: &mut TcpStream, roots: &[PathBuf], body: &[u8]) {
    let Some(request) = parse_body::<AttachmentRequest>(stream, body) else {
        return;
    };
    let root = Path::new(&request.root);
    if !root.is_dir() || !path_allowed(roots, root) {
        write_json_error(stream, 403, "该工作区不在历史记录中");
        return;
    }
    match superhigh_workspace_fs::pasted_image::save_attachment_data_url(
        root,
        &request.name,
        &request.data_url,
    ) {
        Ok(attachment) => write_json(stream, 200, &attachment),
        Err(error) => write_json_error(stream, 400, &format!("上传附件失败：{error}")),
    }
}

fn handle_list_directory(
    stream: &mut TcpStream,
    roots: &[PathBuf],
    params: &HashMap<String, String>,
) {
    let Some(path) = required_path_param(stream, params, "path") else {
        return;
    };
    if !path_allowed(roots, &path) {
        write_json_error(stream, 403, "该路径不在历史工作区中");
        return;
    }
    match list_directory(&path) {
        Ok(listing) => write_json(stream, 200, &listing),
        Err(error) => write_json_error(stream, 404, &format!("读取目录失败：{error}")),
    }
}

fn handle_read_text(stream: &mut TcpStream, roots: &[PathBuf], params: &HashMap<String, String>) {
    let Some(path) = required_path_param(stream, params, "path") else {
        return;
    };
    if !path_allowed(roots, &path) {
        write_json_error(stream, 403, "该路径不在历史工作区中");
        return;
    }
    match read_text_file(&path) {
        Ok(content) => write_response(stream, 200, "text/plain; charset=utf-8", content.as_bytes()),
        Err(error) => write_json_error(stream, 415, &format!("读取文件失败：{error}")),
    }
}

fn handle_read_image(stream: &mut TcpStream, roots: &[PathBuf], params: &HashMap<String, String>) {
    let Some(path) = required_path_param(stream, params, "path") else {
        return;
    };
    if !path_allowed(roots, &path) {
        write_json_error(stream, 403, "该路径不在历史工作区中");
        return;
    }
    match read_image_as_data_url(&path) {
        Ok(data_url) => write_response(
            stream,
            200,
            "text/plain; charset=utf-8",
            data_url.as_bytes(),
        ),
        Err(error) => write_json_error(stream, 415, &format!("读取图片失败：{error}")),
    }
}

fn handle_read_media(stream: &mut TcpStream, roots: &[PathBuf], params: &HashMap<String, String>) {
    let Some(path) = required_path_param(stream, params, "path") else { return; };
    if !path_allowed(roots, &path) {
        write_json_error(stream, 403, "该路径不在历史工作区中");
        return;
    }
    let Some(mime) = media_mime_type(&path).filter(|mime| mime.starts_with("image/") || mime.starts_with("video/")) else {
        write_json_error(stream, 415, "该文件类型不支持媒体预览");
        return;
    };
    let result = File::open(&path).and_then(|file| file.metadata().map(|meta| (file, meta)));
    let Ok((file, meta)) = result else {
        write_json_error(stream, 404, "无法读取媒体文件");
        return;
    };
    if !meta.is_file() {
        write_json_error(stream, 404, "无法读取媒体文件");
        return;
    }
    let length = meta.len();
    if crate::http::write_response_head(stream, 200, mime, length).is_ok() {
        let _ = io::copy(&mut file.take(length), stream);
    }
}

fn handle_search(stream: &mut TcpStream, roots: &[PathBuf], params: &HashMap<String, String>) {
    let Some(root) = required_path_param(stream, params, "root") else {
        return;
    };
    if !path_allowed(roots, &root) {
        write_json_error(stream, 403, "该工作区不在历史记录中");
        return;
    }
    let query = params.get("q").map(String::as_str).unwrap_or("").trim();
    if query.is_empty() {
        write_json_error(stream, 400, "缺少搜索词");
        return;
    }
    match search_project_files(
        query,
        &[normalize_path(&root)],
        ProjectSearchOptions {
            include_text: true,
            file_name_only: false,
            limit: 80,
            ..ProjectSearchOptions::default()
        },
    ) {
        Ok(result) => write_json(stream, 200, &result),
        Err(error) => write_json_error(stream, 500, &format!("搜索失败：{error}")),
    }
}

pub fn required_path_param(
    stream: &mut TcpStream,
    params: &HashMap<String, String>,
    name: &str,
) -> Option<PathBuf> {
    let value = params.get(name).map(String::as_str).unwrap_or("").trim();
    if value.is_empty() {
        write_json_error(stream, 400, &format!("缺少 {name} 参数"));
        return None;
    }
    Some(PathBuf::from(value))
}

pub fn path_allowed(roots: &[PathBuf], path: &Path) -> bool {
    let Ok(target) = path.canonicalize() else {
        return false;
    };
    roots.iter().any(|root| {
        root.canonicalize()
            .map(|root| target.starts_with(root))
            .unwrap_or(false)
    })
}
