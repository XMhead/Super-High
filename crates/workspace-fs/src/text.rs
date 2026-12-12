use std::{
    fs,
    io::{Read, Write},
    path::Path,
};

use anyhow::Context;
use encoding_rs::{Encoding, UTF_8};
use serde::Serialize;
use sha2::{Digest, Sha256};

pub const MAX_TEXT_FILE_BYTES: u64 = 10 * 1024 * 1024;
// 【模型文件,属于正常范围】
pub const MAX_MODEL_FILE_BYTES: u64 = 256 * 1024 * 1024;
pub const TEXT_PROBE_BYTES: u64 = 8192;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TextFileContent {
    pub content: String,
    pub encoding: String,
}

pub struct TextFileSnapshot {
    pub content: String,
    pub encoding: String,
    digest: [u8; 32],
    explicit: bool,
}

impl TextFileSnapshot {
    pub fn open(path: &Path, encoding: Option<&str>) -> anyhow::Result<Self> {
        let bytes = text_file_bytes(path)?;
        let text = decode_text(&bytes, encoding)?;
        Ok(Self {
            content: text.content,
            encoding: text.encoding,
            digest: Sha256::digest(&bytes).into(),
            explicit: encoding.is_some(),
        })
    }

    pub fn explicit_encoding(&self) -> Option<&str> {
        self.explicit.then_some(self.encoding.as_str())
    }

    pub fn save(&self, path: &Path, content: &str, encoding: Option<&str>) -> anyhow::Result<Self> {
        let (bytes, label) = encode_text(content, encoding.unwrap_or(&self.encoding))?;
        replace_file(path, &bytes, || {
            let current = text_file_bytes(path).context("无法核对磁盘文件，当前编辑内容已保留")?;
            let digest: [u8; 32] = Sha256::digest(&current).into();
            anyhow::ensure!(
                digest == self.digest,
                "文件已在外部修改，当前编辑内容已保留"
            );
            Ok(())
        })?;
        Ok(Self {
            content: content.to_owned(),
            encoding: label,
            digest: Sha256::digest(&bytes).into(),
            explicit: self.explicit || encoding.is_some(),
        })
    }

    pub fn save_as(&self, path: &Path, content: &str) -> anyhow::Result<Self> {
        let existing = match fs::symlink_metadata(path) {
            Ok(metadata) if metadata.is_file() => Some(Sha256::digest(text_file_bytes(path)?)),
            Ok(_) => anyhow::bail!("另存为需要普通文件"),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => None,
            Err(error) => return Err(error.into()),
        };
        let (bytes, label) = encode_text(content, &self.encoding)?;
        if let Some(existing) = existing {
            replace_file(path, &bytes, || {
                anyhow::ensure!(
                    Sha256::digest(text_file_bytes(path)?) == existing,
                    "另存为目标已在外部修改，当前草稿已保留"
                );
                Ok(())
            })?;
        } else {
            stage_file(path, &bytes)?
                .persist_noclobber(path)
                .map_err(|error| error.error)
                .with_context(|| format!("无法创建文件：{}", path.display()))?;
        }
        Ok(Self {
            content: content.to_owned(),
            encoding: label,
            digest: Sha256::digest(&bytes).into(),
            explicit: self.explicit,
        })
    }

    pub fn same_file_version(&self, other: &Self) -> bool {
        self.digest == other.digest && self.encoding == other.encoding
    }
}

pub fn read_text_file(path: &Path) -> anyhow::Result<String> {
    if has_binary_control_prefix(path)? {
        anyhow::bail!("此文件不是可编辑的文本，检测到二进制内容，请使用系统应用打开或定位文件");
    }
    Ok(read_text_file_with_encoding(path, Some("utf-8"))?.content)
}

pub fn read_text_file_with_encoding(
    path: &Path,
    requested_encoding: Option<&str>,
) -> anyhow::Result<TextFileContent> {
    decode_text(&text_file_bytes(path)?, requested_encoding)
}

fn text_file_bytes(path: &Path) -> anyhow::Result<Vec<u8>> {
    let metadata =
        fs::metadata(path).with_context(|| format!("无法读取文件信息：{}", path.display()))?;
    if !metadata.is_file() {
        anyhow::bail!("文本预览需要普通文件：{}", path.display());
    }
    let max_bytes = if path
        .extension()
        .and_then(|extension| extension.to_str())
        .is_some_and(|extension| extension.eq_ignore_ascii_case("bbmodel"))
    {
        MAX_MODEL_FILE_BYTES
    } else {
        MAX_TEXT_FILE_BYTES
    };
    if metadata.len() > max_bytes {
        anyhow::bail!(
            "文本文件超过内置编辑器的 {} MB 上限，请使用外部编辑器打开或定位文件",
            max_bytes / 1024 / 1024
        );
    }
    let file = fs::File::open(path).with_context(|| format!("无法打开文件：{}", path.display()))?;
    let mut bytes = Vec::with_capacity(metadata.len() as usize);
    file.take(max_bytes + 1)
        .read_to_end(&mut bytes)
        .with_context(|| format!("无法读取文件：{}", path.display()))?;
    if bytes.len() as u64 > max_bytes {
        anyhow::bail!(
            "文本文件超过内置编辑器的 {} MB 上限，请使用外部编辑器打开或定位文件",
            max_bytes / 1024 / 1024
        );
    }
    Ok(bytes)
}

fn decode_text(bytes: &[u8], requested_encoding: Option<&str>) -> anyhow::Result<TextFileContent> {
    if requested_encoding.is_none()
        && bytes.iter().any(|byte| is_binary_control(*byte))
        && !bytes.starts_with(&[0xFF, 0xFE])
        && !bytes.starts_with(&[0xFE, 0xFF])
    {
        anyhow::bail!("此文件含有二进制内容，请使用系统应用打开或定位文件");
    }
    let (encoding, bom_len) = if let Some(label) = requested_encoding {
        let normalized = label.trim().to_ascii_lowercase();
        let (encoding_label, _) = normalized
            .strip_suffix("-bom")
            .map(|value| (value, true))
            .unwrap_or((normalized.as_str(), false));
        let encoding = encoding_from_label(encoding_label)?;
        let bom_len = detect_bom(bytes)
            .filter(|(bom_encoding, _)| std::ptr::eq(*bom_encoding, encoding))
            .map(|(_, len)| len)
            .unwrap_or(0);
        (encoding, bom_len)
    } else if let Some((encoding, bom_len)) = detect_bom(bytes) {
        (encoding, bom_len)
    } else if let Ok(text) = std::str::from_utf8(bytes) {
        return Ok(TextFileContent {
            content: text.to_owned(),
            encoding: "utf-8".to_string(),
        });
    } else {
        let non_ascii_count = bytes.iter().filter(|byte| !byte.is_ascii()).count();
        if non_ascii_count < 2 {
            anyhow::bail!("无法自动识别此文件的编码，请在编码菜单中手动选择");
        }
        let mut detector = chardetng::EncodingDetector::new();
        detector.feed(bytes, true);
        (
            prefer_cjk_legacy_encoding(bytes, detector.guess(None, true)),
            0,
        )
    };
    let (content, had_errors) = encoding.decode_without_bom_handling(&bytes[bom_len..]);
    if had_errors {
        if requested_encoding.is_none() {
            if let Some(mixed) = decode_mixed_text(&bytes[bom_len..], encoding) {
                return Ok(mixed);
            }
        }
        anyhow::bail!("无法使用 {} 解码此文件，请尝试其他编码", encoding.name());
    }
    if content.chars().any(|character| character == '\0') {
        anyhow::bail!("此文件含有二进制内容，请使用系统应用打开或定位文件");
    }
    Ok(TextFileContent {
        content: content.into_owned(),
        encoding: encoding_name(encoding, bom_len),
    })
}

fn encoding_name(encoding: &'static Encoding, bom_len: usize) -> String {
    match (encoding.name(), bom_len) {
        ("UTF-8", 3) => "utf-8-bom".into(),
        ("UTF-16LE", 2) => "utf-16le-bom".into(),
        ("UTF-16BE", 2) => "utf-16be-bom".into(),
        _ => encoding.name().to_ascii_lowercase(),
    }
}

pub fn write_text_file_with_encoding(
    path: &Path,
    content: &str,
    label: &str,
) -> anyhow::Result<()> {
    let (bytes, _) = encode_text(content, label)?;
    write_bytes_atomically(path, &bytes)
}

fn encode_text(content: &str, label: &str) -> anyhow::Result<(Vec<u8>, String)> {
    let normalized = label.to_ascii_lowercase();
    if normalized.starts_with("mixed:") {
        anyhow::bail!("检测到混合编码文件，请在编码菜单中选择“按编码保存”并转换为单一编码后再保存");
    }
    let (bom, encoding_label) = match normalized.as_str() {
        "utf-8-bom" | "utf8-bom" => (Some(&[0xEF, 0xBB, 0xBF][..]), "utf-8"),
        "utf-16le-bom" => (Some(&[0xFF, 0xFE][..]), "utf-16le"),
        "utf-16be-bom" => (Some(&[0xFE, 0xFF][..]), "utf-16be"),
        other => (None, other),
    };
    let encoding = encoding_from_label(encoding_label)?;
    let (encoded, had_errors) = match encoding.name() {
        "UTF-16LE" => (
            content
                .encode_utf16()
                .flat_map(u16::to_le_bytes)
                .collect::<Vec<_>>(),
            false,
        ),
        "UTF-16BE" => (
            content
                .encode_utf16()
                .flat_map(u16::to_be_bytes)
                .collect::<Vec<_>>(),
            false,
        ),
        _ => {
            let (encoded, _, had_errors) = encoding.encode(content);
            (encoded.into_owned(), had_errors)
        }
    };
    if had_errors {
        anyhow::bail!(
            "内容无法用 {} 表示，请选择 UTF-8 或其他编码",
            encoding.name()
        );
    }
    let mut bytes = Vec::with_capacity(encoded.len() + bom.map_or(0, <[u8]>::len));
    if let Some(bom) = bom {
        bytes.extend_from_slice(bom);
    }
    bytes.extend_from_slice(&encoded);
    Ok((bytes, encoding_name(encoding, bom.map_or(0, <[u8]>::len))))
}

fn encoding_from_label(label: &str) -> anyhow::Result<&'static Encoding> {
    match label.trim().to_ascii_lowercase().as_str() {
        "utf-16le" => Ok(encoding_rs::UTF_16LE),
        "utf-16be" => Ok(encoding_rs::UTF_16BE),
        _ => Encoding::for_label(label.trim().as_bytes())
            .ok_or_else(|| anyhow::anyhow!("不支持的文本编码：{label}")),
    }
}

fn prefer_cjk_legacy_encoding(bytes: &[u8], detected: &'static Encoding) -> &'static Encoding {
    let mut selected = detected;
    let mut selected_score = cjk_character_count(detected, bytes);
    for candidate in [
        encoding_rs::GBK,
        encoding_rs::GB18030,
        encoding_rs::BIG5,
        encoding_rs::SHIFT_JIS,
        encoding_rs::EUC_KR,
    ] {
        let score = cjk_character_count(candidate, bytes);
        if score > selected_score {
            selected = candidate;
            selected_score = score;
        }
    }
    if selected_score >= 2 {
        selected
    } else {
        detected
    }
}

fn cjk_character_count(encoding: &'static Encoding, bytes: &[u8]) -> usize {
    bytes.split_inclusive(|byte| *byte == b'\n').map(|line| {
        let (text, had_errors) = encoding.decode_without_bom_handling(line);
        if had_errors { return 0; }
        text.chars().filter(|character| matches!(*character as u32, 0x2E80..=0x2FFF | 0x3040..=0x30FF | 0x4E00..=0x9FFF | 0xF900..=0xFAFF | 0xAC00..=0xD7AF)).count()
    }).sum()
}

fn decode_mixed_text(bytes: &[u8], legacy_encoding: &'static Encoding) -> Option<TextFileContent> {
    let mut content = String::with_capacity(bytes.len());
    let mut has_utf8_text = false;
    let mut has_legacy_text = false;
    for line in bytes.split_inclusive(|byte| *byte == b'\n') {
        if let Ok(text) = std::str::from_utf8(line) {
            if line.iter().any(|byte| !byte.is_ascii()) {
                has_utf8_text = true;
            }
            content.push_str(text);
            continue;
        }
        let (text, had_errors) = legacy_encoding.decode_without_bom_handling(line);
        if had_errors {
            return None;
        }
        has_legacy_text |= line.iter().any(|byte| !byte.is_ascii());
        content.push_str(&text);
    }
    if !has_utf8_text || !has_legacy_text {
        return None;
    }
    Some(TextFileContent {
        content,
        encoding: format!(
            "mixed:utf-8+{}",
            legacy_encoding.name().to_ascii_lowercase()
        ),
    })
}

fn detect_bom(bytes: &[u8]) -> Option<(&'static Encoding, usize)> {
    if bytes.starts_with(&[0xEF, 0xBB, 0xBF]) {
        Some((UTF_8, 3))
    } else if bytes.starts_with(&[0xFF, 0xFE]) {
        Some((encoding_rs::UTF_16LE, 2))
    } else if bytes.starts_with(&[0xFE, 0xFF]) {
        Some((encoding_rs::UTF_16BE, 2))
    } else {
        None
    }
}

pub fn write_text_file(path: &Path, content: &str) -> anyhow::Result<()> {
    write_bytes_atomically(path, content.as_bytes())
}

pub(crate) fn write_bytes_atomically(path: &Path, bytes: &[u8]) -> anyhow::Result<()> {
    replace_file(path, bytes, || Ok(()))
}

fn replace_file(
    path: &Path,
    bytes: &[u8],
    check: impl FnOnce() -> anyhow::Result<()>,
) -> anyhow::Result<()> {
    let temporary = stage_file(path, bytes)?;
    check()?;
    temporary
        .persist(path)
        .map_err(|error| error.error)
        .with_context(|| format!("failed to replace file {}", path.display()))?;
    Ok(())
}

fn stage_file(path: &Path, bytes: &[u8]) -> anyhow::Result<tempfile::NamedTempFile> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    let parent = path.parent().unwrap_or_else(|| Path::new("."));
    let mut temporary = tempfile::NamedTempFile::new_in(parent)
        .with_context(|| format!("failed to create temporary file for {}", path.display()))?;
    temporary
        .write_all(bytes)
        .with_context(|| format!("failed to write temporary file for {}", path.display()))?;
    temporary
        .as_file()
        .sync_all()
        .with_context(|| format!("failed to flush temporary file for {}", path.display()))?;
    Ok(temporary)
}

fn has_binary_control_prefix(path: &Path) -> anyhow::Result<bool> {
    let file = fs::File::open(path).with_context(|| format!("无法打开文件：{}", path.display()))?;
    let mut sample = Vec::with_capacity(TEXT_PROBE_BYTES as usize);
    file.take(TEXT_PROBE_BYTES)
        .read_to_end(&mut sample)
        .with_context(|| format!("无法读取文件：{}", path.display()))?;
    let is_utf16 = sample.starts_with(&[0xFF, 0xFE]) || sample.starts_with(&[0xFE, 0xFF]);
    Ok(!is_utf16 && sample.iter().any(|byte| is_binary_control(*byte)))
}

pub fn is_binary_control(byte: u8) -> bool {
    matches!(byte, 0..=8 | 14..=26 | 28..=31 | 127)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn save_as_preserves_original_bytes_and_tracks_the_new_file() -> anyhow::Result<()> {
        let folder = tempfile::tempdir()?;
        let original = folder.path().join("original.txt");
        let target = folder.path().join("copy.txt");
        write_text_file_with_encoding(&original, "original\r\n", "utf-8-bom")?;
        let snapshot = TextFileSnapshot::open(&original, None)?;
        let copy = snapshot.save_as(&target, "copied\r\n")?;
        assert_eq!(fs::read(&original)?, b"\xEF\xBB\xBForiginal\r\n");
        assert_eq!(fs::read(&target)?, b"\xEF\xBB\xBFcopied\r\n");
        copy.save(&target, "updated\r\n", None)?;
        assert_eq!(fs::read(&target)?, b"\xEF\xBB\xBFupdated\r\n");
        Ok(())
    }

    #[test]
    fn explicit_encoding_can_be_used_for_ordinary_saves() -> anyhow::Result<()> {
        let folder = tempfile::tempdir()?;
        let path = folder.path().join("legacy.txt");
        write_text_file_with_encoding(&path, "原文\r\n", "utf-16le")?;
        assert!(TextFileSnapshot::open(&path, None).is_err());
        let snapshot = TextFileSnapshot::open(&path, Some("utf-16le"))?;
        assert_eq!(snapshot.content, "原文\r\n");
        let saved = snapshot.save(&path, "草稿\r\n", None)?;
        assert_eq!(saved.explicit_encoding(), Some("utf-16le"));
        let converted = saved.save(&path, &saved.content, Some("utf-8-bom"))?;
        assert_eq!(converted.encoding, "utf-8-bom");
        assert_eq!(
            fs::read(&path)?,
            b"\xEF\xBB\xBF\xE8\x8D\x89\xE7\xA8\xBF\r\n"
        );
        Ok(())
    }

    #[test]
    fn failing_encoding_or_stale_snapshot_does_not_replace_the_file() -> anyhow::Result<()> {
        let folder = tempfile::tempdir()?;
        let path = folder.path().join("file.txt");
        fs::write(&path, b"original")?;
        let snapshot = TextFileSnapshot::open(&path, None)?;
        assert!(snapshot.save(&path, "😀", Some("gbk")).is_err());
        assert_eq!(fs::read(&path)?, b"original");
        fs::write(&path, b"\xEF\xBB\xBForiginal")?;
        assert!(snapshot.save(&path, "draft", Some("utf-8")).is_err());
        assert_eq!(fs::read(&path)?, b"\xEF\xBB\xBForiginal");
        Ok(())
    }
}
