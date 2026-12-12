//! One explicitly selected package, kept only for this Host lifetime.
use anyhow::{ensure, Result};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use superhigh_mobile_host::{decoded_path, write_response, write_response_head, HttpRequest};
use std::{
    net::TcpStream,
    path::Path,
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct ApkInfo {
    version: String,
    size: usize,
    sha256: String,
}

struct Offer {
    legacy_notice: Option<u64>,
    info: ApkInfo,
    bytes: Option<Arc<Vec<u8>>>,
    browser: Option<(String, Instant)>,
}

#[derive(Default)]
pub(crate) struct MobileApk(Mutex<Option<Offer>>);

impl MobileApk {
    pub fn offer(&self, path: &Path, version: String) -> Result<()> {
        let size = path.metadata()?.len();
        ensure!((1..=200 * 1024 * 1024).contains(&size), "安装包为空或超过 200 MiB");
        let bytes = std::fs::read(path)?;
        ensure!(size == bytes.len() as u64, "安装包发生变化，请重新选择");
        let info = ApkInfo {
            version,
            size: bytes.len(),
            sha256: format!("{:x}", Sha256::digest(&bytes)),
        };
        *self.0.lock().unwrap() = Some(Offer { info, bytes: Some(Arc::new(bytes)), browser: None, legacy_notice: None });
        Ok(())
    }

    pub fn clear(&self) {
        *self.0.lock().unwrap() = None;
    }

    pub fn status(&self) -> Value {
        match self.0.lock().unwrap().as_ref() {
            Some(o) => json!({"apkUpdate": o.info, "installed": o.bytes.is_none()}),
            None => json!({"apkUpdate": null}),
        }
    }

    pub fn pending(&self) -> Option<ApkInfo> {
        let state = self.0.lock().unwrap();
        let offer = state.as_ref()?;
        offer.bytes.as_ref().map(|_| offer.info.clone())
    }

    pub fn confirm(&self, installed: &str) {
        if let Some(o) = self.0.lock().unwrap().as_mut() {
            if installed == o.info.sha256 {
                o.bytes = None;
                o.browser = None;
            }
        }
    }

    // Old shells read only the existing notice feed and ignore new poll response fields.
    pub fn notify_legacy(&self, feed: &superhigh_mobile_host::NoticeFeed) {
        if let Some(o) = self.0.lock().unwrap().as_mut() {
            if o.bytes.is_some() && o.legacy_notice.is_none() {
                o.legacy_notice = Some(feed.push_apk(&o.info.version));
            }
        }
    }

    pub fn active_notice(&self, seq: u64) -> bool {
        self.0.lock().unwrap().as_ref().is_some_and(|o| o.bytes.is_some() && o.legacy_notice == Some(seq))
    }

    pub fn download(&self, hash: &str) -> Option<Arc<Vec<u8>>> {
        let state = self.0.lock().unwrap();
        state.as_ref().filter(|o| o.info.sha256 == hash)?.bytes.clone()
    }

    // Older WebViews need a browser handoff. Never put the pairing token in a URL.
    pub fn browser_link(&self, hash: &str) -> Option<String> {
        let mut state = self.0.lock().unwrap();
        let offer = state.as_mut().filter(|o| o.bytes.is_some() && o.info.sha256 == hash)?;
        let path = format!("/api/mobile/apk-browser/{}/SuperHigh.apk", uuid::Uuid::new_v4().simple());
        offer.browser = Some((path.clone(), Instant::now() + Duration::from_secs(900)));
        Some(path)
    }

    pub fn handles_browser(request: &HttpRequest) -> bool {
        matches!(request.method.as_str(), "GET" | "HEAD")
            && request.raw_path.starts_with("/api/mobile/apk-browser/")
    }

    pub fn serve_browser(&self, stream: &mut TcpStream, request: &HttpRequest) {
        let apk = self.browser_download(&request.raw_path);
        let (status, mime, body): (u16, &str, &[u8]) = match &apk {
            Some(bytes) => (200, "application/vnd.android.package-archive", bytes),
            None => (404, "text/plain; charset=utf-8", "安装包链接已失效，请在 Super High 的「设置 → 检查更新」中重新获取。".as_bytes()),
        };
        if request.method == "HEAD" {
            let _ = write_response_head(stream, status, mime, body.len() as u64);
        } else {
            write_response(stream, status, mime, body);
        }
    }

    fn browser_download(&self, raw_path: &str) -> Option<Arc<Vec<u8>>> {
        // Some Android browsers include the closing parenthesis of a pasted Markdown link.
        let path = decoded_path(raw_path);
        let path = path.strip_suffix([')', '）']).unwrap_or(&path);
        let state = self.0.lock().unwrap();
        let offer = state.as_ref()?;
        let (issued, expires) = offer.browser.as_ref()?;
        if issued != path || Instant::now() >= *expires { return None; }
        offer.bytes.clone()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_selected_snapshot_is_served_until_cancel_or_installed_hash() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("test.apk");
        let apk = MobileApk::default();
        std::fs::write(&path, b"first").unwrap();
        apk.offer(&path, "1".into()).unwrap();
        let feed = superhigh_mobile_host::NoticeFeed::default();
        apk.notify_legacy(&feed);
        apk.notify_legacy(&feed);
        let (seq, notices) = feed.since(Some(0));
        assert_eq!(notices.len(), 1);
        assert!(apk.active_notice(seq) && feed.get("").is_none());
        let hash = apk.pending().unwrap().sha256;
        let link = apk.browser_link(&hash).unwrap();
        assert!(apk.browser_download(&(link.clone() + "/other")).is_none());
        std::fs::write(&path, b"second").unwrap();
        assert_eq!(&**apk.download(&hash).unwrap(), b"first");
        assert_eq!(&**apk.browser_download(&link).unwrap(), b"first");
        apk.offer(&path, "1".into()).unwrap();
        apk.confirm(&hash);
        assert!(!apk.active_notice(seq));
        assert!(apk.download(&hash).is_none() && apk.browser_download(&link).is_none());
        let next = apk.pending().unwrap().sha256;
        let link = apk.browser_link(&next).unwrap();
        apk.0.lock().unwrap().as_mut().unwrap().browser.as_mut().unwrap().1 = Instant::now();
        assert!(apk.browser_download(&link).is_none());
        apk.confirm(&next);
        assert!(apk.pending().is_none() && apk.download(&next).is_none());
        assert_eq!(apk.status()["installed"], true);
        apk.clear();
        assert!(apk.status()["apkUpdate"].is_null());
    }

    #[test]
    fn browser_checks_and_pasted_links_use_only_the_current_ticket() {
        use std::io::{Read, Write};
        use std::net::TcpListener;
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("test.apk");
        std::fs::write(&file, b"package").unwrap();
        let apk = Arc::new(MobileApk::default());
        apk.offer(&file, "1".into()).unwrap();
        let link = apk.browser_link(&apk.pending().unwrap().sha256).unwrap();
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        let package = apk.clone();
        let _server = superhigh_mobile_host::Server::start(
            listener, MobileApk::handles_browser, || None,
            move |stream, request| package.serve_browser(stream, &request),
        ).unwrap();
        let request = |method: &str, path: &str| {
            let mut stream = TcpStream::connect(address).unwrap();
            write!(stream, "{method} {path} HTTP/1.1\r\nHost: localhost\r\n\r\n").unwrap();
            let mut result = String::new();
            stream.read_to_string(&mut result).unwrap();
            result
        };
        for suffix in ["", ")", "%29", "）", "?source=browser"] {
            let path = format!("{link}{suffix}");
            let head = request("HEAD", &path);
            assert!(head.starts_with("HTTP/1.1 200") && head.ends_with("\r\n\r\n"));
            assert!(head.contains("Content-Length: 7\r\n") && head.contains("filename=\"SuperHigh.apk\""));
            assert_eq!(request("GET", &path), format!("{head}package"));
        }
        assert!(request("GET", "/api/mobile/apk").starts_with("HTTP/1.1 401"));
        assert!(request("POST", &link).starts_with("HTTP/1.1 401"));
        assert!(request("GET", &link.replace("SuperHigh.apk", "other.apk")).starts_with("HTTP/1.1 404"));
        apk.clear();
        assert!(request("GET", &link).contains("链接已失效"));
    }
}
