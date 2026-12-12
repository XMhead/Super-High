use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
};

use tauri::http::{Request, Response, StatusCode};

use superhigh_workspace_fs::{media_file_response, media_mime_type};

#[derive(Clone, Default)]
pub struct MediaStreams(Arc<Mutex<HashMap<String, PathBuf>>>);

impl MediaStreams {
    pub fn register(&self, path: &Path) -> anyhow::Result<String> {
        crate::fs_ops::validate_video_for_preview(path)?;
        let mut streams = self.0.lock().unwrap();
        if let Some((key, _)) = streams.iter().find(|(_, source)| source.as_path() == path) {
            return Ok(key.clone());
        }
        let key = uuid::Uuid::new_v4().simple().to_string();
        streams.insert(key.clone(), path.to_path_buf());
        Ok(key)
    }

    pub fn respond(&self, request: Request<Vec<u8>>) -> Response<Vec<u8>> {
        let key = request.uri().path().trim_start_matches('/');
        let path = self.0.lock().unwrap().get(key).cloned();
        match path {
            Some(path) => media_file_response(&path, media_mime_type(&path).unwrap_or("application/octet-stream"), &request).unwrap_or_else(|_| empty(StatusCode::NOT_FOUND)),
            None => empty(StatusCode::NOT_FOUND),
        }
    }
}

fn empty(status: StatusCode) -> Response<Vec<u8>> {
    Response::builder().status(status).header("Access-Control-Allow-Origin", "*")
        .header("Access-Control-Expose-Headers", "Content-Range, Content-Length, Accept-Ranges")
        .header("Accept-Ranges", "bytes").body(Vec::new()).unwrap()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{fs::File, io::{Seek, SeekFrom, Write}};
    use superhigh_workspace_fs::{byte_range, MEDIA_RANGE_MAX_BYTES as CHUNK_BYTES};

    #[test]
    fn handles_bounded_open_closed_and_suffix_ranges() {
        assert_eq!(byte_range("bytes=0-", u32::MAX as u64 + 1), Some((0, CHUNK_BYTES - 1)));
        let offset = u32::MAX as u64 + 10;
        assert_eq!(byte_range(&format!("bytes={offset}-"), offset + 4), Some((offset, offset + 3)));
        assert_eq!(byte_range("bytes=8-99", 10), Some((8, 9)));
        assert_eq!(byte_range("bytes=-3", 10), Some((7, 9)));
        assert_eq!(byte_range("bytes=-99", 10), Some((0, 9)));
        for invalid in ["bytes=10-", "bytes=4-1", "bytes=-0", "bytes=1-2,4-5", "bytes=a-", "items=0-1"] {
            assert_eq!(byte_range(invalid, 10), None, "{invalid}");
        }
        assert_eq!(byte_range("bytes=0-", 0), None);
    }

    #[test]
    fn serves_registered_media_and_seeks_to_the_tail() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("recording.mp4");
        let mut file = File::create(&path).unwrap();
        let offset = CHUNK_BYTES + 10;
        file.seek(SeekFrom::Start(offset)).unwrap();
        file.write_all(b"tail").unwrap();
        let streams = MediaStreams::default();
        let key = streams.register(&path).unwrap();
        assert_eq!(streams.register(&path).unwrap(), key);
        let make = |method, range: Option<&str>| {
            let mut request = Request::builder().method(method).uri(format!("media://localhost/{key}"));
            if let Some(range) = range { request = request.header("Range", range); }
            streams.respond(request.body(Vec::new()).unwrap())
        };
        let response = make("GET", Some(&format!("bytes={offset}-")));
        assert_eq!(response.status(), StatusCode::PARTIAL_CONTENT);
        assert_eq!(response.body(), b"tail");
        assert_eq!(response.headers()["content-range"], format!("bytes {offset}-{}/{}", offset + 3, offset + 4));
        let response = make("GET", Some("bytes=0-"));
        assert_eq!(response.body().len(), CHUNK_BYTES as usize);
        assert!(make("HEAD", None).body().is_empty());
        assert_eq!(make("HEAD", None).headers()["content-length"], (offset + 4).to_string());
        assert_eq!(make("GET", Some("bytes=99999999999-")).status(), StatusCode::RANGE_NOT_SATISFIABLE);
        assert_eq!(make("GET", None).status(), StatusCode::BAD_REQUEST);
        let missing = streams.respond(Request::builder().uri("media://localhost/unregistered").body(Vec::new()).unwrap());
        assert_eq!(missing.status(), StatusCode::NOT_FOUND);
    }
}
