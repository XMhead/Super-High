use anyhow::Context;
use base64::{engine::general_purpose::STANDARD, Engine as _};
use std::{fs, path::Path};

const MAX_IMAGE_FILE_BYTES: u64 = 32 * 1024 * 1024;

pub const MEDIA_RANGE_MAX_BYTES: u64 = 16 * 1024 * 1024;

pub fn byte_range(header: &str, length: u64) -> Option<(u64, u64)> {
    let (start, end) = header.strip_prefix("bytes=")?.trim().split_once('-')?;
    if length == 0 {
        return None;
    }
    let (start, end) = if start.is_empty() {
        let suffix = end.parse::<u64>().ok()?;
        if suffix == 0 {
            return None;
        }
        (length.saturating_sub(suffix), length - 1)
    } else {
        let start = start.parse::<u64>().ok()?;
        let end = if end.is_empty() {
            length - 1
        } else {
            end.parse::<u64>().ok()?.min(length - 1)
        };
        (start, end)
    };
    if start >= length || end < start {
        return None;
    }
    Some((
        start,
        end.min(start.saturating_add(MEDIA_RANGE_MAX_BYTES - 1)),
    ))
}

pub fn image_mime_type(path: &Path) -> Option<&'static str> {
    let extension = path
        .extension()
        .and_then(|value| value.to_str())
        .unwrap_or("")
        .to_lowercase();
    match extension.as_str() {
        "png" => Some("image/png"),
        "jpg" | "jpeg" => Some("image/jpeg"),
        "gif" => Some("image/gif"),
        "webp" => Some("image/webp"),
        "bmp" => Some("image/bmp"),
        "svg" => Some("image/svg+xml"),
        "ico" => Some("image/x-icon"),
        "avif" => Some("image/avif"),
        _ => None,
    }
}

pub fn media_mime_type(path: &Path) -> Option<&'static str> {
    if let Some(mime) = image_mime_type(path) {
        return Some(mime);
    }
    let extension = path
        .extension()
        .and_then(|value| value.to_str())
        .unwrap_or("")
        .to_lowercase();
    match extension.as_str() {
        "mp4" | "m4v" => Some("video/mp4"),
        "webm" => Some("video/webm"),
        "ogg" | "ogv" => Some("video/ogg"),
        "mov" => Some("video/quicktime"),
        "mkv" => Some("video/x-matroska"),
        "avi" => Some("video/x-msvideo"),
        "wmv" => Some("video/x-ms-wmv"),
        "mp3" => Some("audio/mpeg"),
        "wav" => Some("audio/wav"),
        "flac" => Some("audio/flac"),
        "m4a" => Some("audio/mp4"),
        "aac" => Some("audio/aac"),
        "oga" | "opus" => Some("audio/ogg"),
        "glb" => Some("model/gltf-binary"),
        "gltf" => Some("model/gltf+json"),
        "bin" => Some("application/octet-stream"),
        "woff" => Some("font/woff"),
        "woff2" => Some("font/woff2"),
        "ttf" => Some("font/ttf"),
        "otf" => Some("font/otf"),
        _ => None,
    }
}

pub fn read_image_as_data_url(path: &Path) -> anyhow::Result<String> {
    let metadata =
        fs::metadata(path).with_context(|| format!("failed to inspect file {}", path.display()))?;
    if !metadata.is_file() {
        anyhow::bail!("{} is not a file", path.display());
    }
    if metadata.len() > MAX_IMAGE_FILE_BYTES {
        anyhow::bail!(
            "image is too large for the built-in preview ({} MB limit)",
            MAX_IMAGE_FILE_BYTES / 1024 / 1024
        );
    }
    let mime = image_mime_type(path)
        .ok_or_else(|| anyhow::anyhow!("image type is not supported by the built-in preview"))?;
    let bytes =
        fs::read(path).with_context(|| format!("failed to read file {}", path.display()))?;
    Ok(format!("data:{};base64,{}", mime, STANDARD.encode(bytes)))
}

pub fn save_image_data_url(path: &Path, data_url: &str) -> anyhow::Result<String> {
    if !path.is_absolute() {
        anyhow::bail!("image save path must be absolute: {}", path.display());
    }

    let extension = path
        .extension()
        .and_then(|value| value.to_str())
        .map(str::to_ascii_lowercase)
        .unwrap_or_default();
    let (format, encoded) = parse_save_image_data_url(data_url)?;
    let extension_matches = match format {
        "png" => extension == "png",
        "jpeg" => matches!(extension.as_str(), "jpg" | "jpeg"),
        _ => false,
    };
    if !extension_matches {
        anyhow::bail!("image data URL format does not match target extension");
    }

    let bytes = STANDARD
        .decode(encoded.trim())
        .context("failed to decode image data URL")?;
    let signature_matches = match format {
        "png" => bytes.starts_with(b"\x89PNG\r\n\x1a\n"),
        "jpeg" => bytes.len() >= 3 && bytes[0] == 0xFF && bytes[1] == 0xD8 && bytes[2] == 0xFF,
        _ => false,
    };
    if !signature_matches {
        anyhow::bail!("decoded image data does not match its declared format");
    }

    crate::text::write_bytes_atomically(path, &bytes)
        .with_context(|| format!("failed to write {}", path.display()))?;
    Ok(crate::normalize_path(path))
}

fn parse_save_image_data_url(data_url: &str) -> anyhow::Result<(&'static str, &str)> {
    let rest = data_url
        .trim()
        .strip_prefix("data:")
        .ok_or_else(|| anyhow::anyhow!("image save data must be a data URL"))?;
    let (header, encoded) = rest
        .split_once(',')
        .ok_or_else(|| anyhow::anyhow!("invalid image save data URL"))?;
    match header.to_ascii_lowercase().as_str() {
        "image/png;base64" => Ok(("png", encoded)),
        "image/jpeg;base64" => Ok(("jpeg", encoded)),
        _ => anyhow::bail!("image save data URL must be PNG or JPEG base64 data"),
    }
}

const MAX_VIDEO_PREVIEW_BYTES: u64 = 10 * 1024 * 1024 * 1024;

pub fn validate_video_for_preview(path: &Path) -> anyhow::Result<String> {
    let metadata =
        fs::metadata(path).with_context(|| format!("failed to inspect file {}", path.display()))?;
    if !metadata.is_file() {
        anyhow::bail!("{} is not a file", path.display());
    }
    let mime = media_mime_type(path)
        .filter(|mime| mime.starts_with("video/") || mime.starts_with("audio/"))
        .ok_or_else(|| anyhow::anyhow!("内置预览不支持此媒体类型，请使用系统应用打开"))?;
    if metadata.len() > MAX_VIDEO_PREVIEW_BYTES {
        anyhow::bail!(
            "媒体文件超过内置预览的 {} GB 上限，请使用系统应用打开",
            MAX_VIDEO_PREVIEW_BYTES / 1024 / 1024 / 1024
        );
    }
    debug_assert!(mime.starts_with("video/") || mime.starts_with("audio/"));
    Ok(crate::normalize_path(path))
}
