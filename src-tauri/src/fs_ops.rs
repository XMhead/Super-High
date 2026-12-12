use std::{
    fs,
    path::{Path, PathBuf},
};

use anyhow::Context;
use base64::{engine::general_purpose::STANDARD, Engine as _};
pub use superhigh_workspace_fs::{
    list_directory, media_mime_type, normalize_path, read_text_file, read_text_file_with_encoding,
    write_text_file, write_text_file_with_encoding, TextFileContent,
};
#[cfg(test)]
use superhigh_workspace_fs::{FileEntryType, MAX_MODEL_FILE_BYTES, MAX_TEXT_FILE_BYTES, TEXT_PROBE_BYTES};
pub use superhigh_workspace_search::{
    begin_project_search, prewarm_search_index, search_project_files, search_project_files_streaming,
    update_search_index_event, update_search_index_paths,
};

pub use superhigh_workspace_fs::{
    copy_files_to_clipboard, copy_paths_to_directory, delete_path, move_paths_to_directory,
    replace_image_from_clipboard,
};

const MAX_MEDIA_FILE_BYTES: u64 = 128 * 1024 * 1024;

/// Attachment metadata is read in one batch without loading file contents.
pub fn file_sizes(paths: &[String]) -> Vec<Option<u64>> {
    paths.iter().map(|path| fs::metadata(path).ok()
        .filter(|metadata| metadata.is_file()).map(|metadata| metadata.len())).collect()
}

pub use superhigh_workspace_fs::{open_file_with_app, read_image_as_data_url, read_office_file_base64};
#[cfg(test)]
use superhigh_workspace_fs::MAX_OFFICE_FILE_BYTES;

pub fn read_media_as_data_url(path: &Path) -> anyhow::Result<String> {
    let metadata =
        fs::metadata(path).with_context(|| format!("failed to inspect file {}", path.display()))?;
    if !metadata.is_file() {
        anyhow::bail!("{} is not a file", path.display());
    }
    if metadata.len() > MAX_MEDIA_FILE_BYTES {
        anyhow::bail!(
            "media file is too large for preview ({} MB limit)",
            MAX_MEDIA_FILE_BYTES / 1024 / 1024
        );
    }
    let mime = media_mime_type(path)
        .ok_or_else(|| anyhow::anyhow!("media type is not supported by the built-in preview"))?;
    let bytes =
        fs::read(path).with_context(|| format!("failed to read file {}", path.display()))?;
    Ok(format!("data:{};base64,{}", mime, STANDARD.encode(bytes)))
}

pub use superhigh_workspace_fs::validate_video_for_preview;

pub fn save_download_data_url(path: &Path, data_url: &str) -> anyhow::Result<String> {
    if !path.is_absolute() {
        anyhow::bail!("download save path must be absolute");
    }
    let (header, encoded) = data_url.split_once(',').context("invalid download data URL")?;
    if !header.starts_with("data:") || !header.ends_with(";base64") {
        anyhow::bail!("download must be a base64 data URL");
    }
    let bytes = STANDARD.decode(encoded).context("invalid download base64 data")?;
    fs::write(path, bytes).with_context(|| format!("failed to write {}", path.display()))?;
    Ok(normalize_path(path))
}

pub use superhigh_workspace_fs::save_image_data_url;

pub fn resolve_super_high_root() -> anyhow::Result<PathBuf> {
    let cwd = std::env::current_dir().context("failed to resolve current directory")?;
    if let Some(root) = find_super_high_root_from(&cwd) {
        return Ok(root);
    }

    if let Ok(exe) = std::env::current_exe() {
        if let Some(parent) = exe.parent() {
            if let Some(root) = find_super_high_root_from(parent) {
                return Ok(root);
            }
        }
    }

    Ok(cwd)
}

pub use superhigh_workspace_fs::{create_directory, create_empty_file, rename_path};

/// Sends a path to the native recycle bin without permanently deleting it.
pub fn recycle_path(path: &Path) -> anyhow::Result<()> {
    if !path.exists() {
        anyhow::bail!("path does not exist: {}", path.display());
    }
    #[cfg(windows)]
    {
        use windows_sys::Win32::UI::Shell::{
            SHFileOperationW, SHFILEOPSTRUCTW, FO_DELETE, FOF_ALLOWUNDO, FOF_NOCONFIRMATION,
            FOF_SILENT,
        };
        let normalized = normalize_path(path).replace('/', "\\");
        let mut from: Vec<u16> = normalized.encode_utf16().collect();
        from.extend([0, 0]);
        let mut operation: SHFILEOPSTRUCTW = unsafe { std::mem::zeroed() };
        operation.wFunc = FO_DELETE;
        operation.pFrom = from.as_ptr();
        operation.fFlags = (FOF_ALLOWUNDO | FOF_NOCONFIRMATION | FOF_SILENT) as u16;
        let result = unsafe { SHFileOperationW(&mut operation) };
        if result != 0 {
            anyhow::bail!("failed to move {} to the recycle bin (0x{result:08X})", path.display());
        }
        Ok(())
    }
    #[cfg(not(windows))]
    {
        let _ = path;
        anyhow::bail!("moving files to the recycle bin is only supported on Windows")
    }
}

pub fn read_files_from_clipboard() -> anyhow::Result<Vec<String>> {
    #[cfg(windows)]
    {
        use std::{os::windows::ffi::OsStringExt, ptr};
        use windows_sys::Win32::{
            System::DataExchange::{CloseClipboard, GetClipboardData, IsClipboardFormatAvailable, OpenClipboard},
            UI::Shell::DragQueryFileW,
        };

        const CF_HDROP: u32 = 15;
        if unsafe { IsClipboardFormatAvailable(CF_HDROP) } == 0 {
            return Ok(Vec::new());
        }
        if unsafe { OpenClipboard(ptr::null_mut()) } == 0 {
            anyhow::bail!("无法打开系统剪贴板");
        }
        let result = (|| {
            let handle = unsafe { GetClipboardData(CF_HDROP) };
            if handle.is_null() {
                return Ok(Vec::new());
            }
            let count = unsafe { DragQueryFileW(handle, u32::MAX, ptr::null_mut(), 0) };
            let mut paths = Vec::with_capacity(count as usize);
            for index in 0..count {
                let length = unsafe { DragQueryFileW(handle, index, ptr::null_mut(), 0) };
                if length == 0 {
                    continue;
                }
                let mut buffer = vec![0u16; length as usize + 1];
                let written = unsafe { DragQueryFileW(handle, index, buffer.as_mut_ptr(), buffer.len() as u32) };
                if written == 0 {
                    continue;
                }
                paths.push(std::ffi::OsString::from_wide(&buffer[..written as usize]).to_string_lossy().into_owned());
            }
            Ok(paths)
        })();
        unsafe { CloseClipboard(); }
        result
    }
    #[cfg(not(windows))]
    {
        anyhow::bail!("reading files from the system clipboard is only supported on Windows")
    }
}

fn find_super_high_root_from(path: &Path) -> Option<PathBuf> {
    for candidate in path.ancestors() {
        if is_super_high_root(candidate) {
            return Some(candidate.to_path_buf());
        }
    }
    None
}

fn is_super_high_root(path: &Path) -> bool {
    path.join("package.json").is_file() && path.join("src-tauri").is_dir()
}

#[cfg(test)]
mod tests {
    #[test]
    fn attachment_file_sizes_include_empty_files_and_missing_paths_without_reading_contents() {
        let dir = tempfile::tempdir().unwrap();
        let empty = dir.path().join("empty.yml");
        let file = dir.path().join("附件.yml");
        std::fs::write(&empty, "").unwrap();
        std::fs::write(&file, "abc").unwrap();
        let paths = [empty, file, dir.path().join("missing"), dir.path().to_path_buf()]
            .map(|path| path.to_string_lossy().into_owned());
        assert_eq!(super::file_sizes(&paths), vec![Some(0), Some(3), None, None]);
    }

    use super::{
        copy_paths_to_directory, find_super_high_root_from, move_paths_to_directory, normalize_path,
        read_office_file_base64, save_image_data_url, write_text_file,
    };
    use base64::{engine::general_purpose::STANDARD, Engine as _};

    const PNG_BYTES: &[u8] = b"\x89PNG\r\n\x1a\nminimal";
    const JPEG_BYTES: &[u8] = b"\xff\xd8\xffminimal";

    #[cfg(any(unix, windows))]
    #[test]
    fn lists_directory_symlinks_as_expandable_directories() {
        #[cfg(unix)]
        use std::os::unix::fs::symlink as symlink_dir;
        #[cfg(windows)]
        use std::os::windows::fs::symlink_dir;

        let workspace = tempfile::tempdir().unwrap();
        let target = tempfile::tempdir().unwrap();
        std::fs::write(target.path().join("notes.md"), "notes").unwrap();
        let link = workspace.path().join("linked-skill");
        symlink_dir(target.path(), &link).unwrap();

        let listing = super::list_directory(workspace.path()).unwrap();
        assert_eq!(listing.entries[0].entry_type, super::FileEntryType::Directory);
        assert_eq!(listing.entries[0].is_directory_link, Some(true));
        let children = super::list_directory(&link).unwrap();
        assert_eq!(children.entries[0].path, normalize_path(&link.join("notes.md")));
    }

    #[test]
    fn open_with_rejects_invalid_paths_before_showing_dialog() {
        let directory = tempfile::tempdir().unwrap();
        assert!(super::open_file_with_app(std::path::Path::new("relative.txt"), 0)
            .unwrap_err().to_string().contains("绝对文件路径"));
        for path in [directory.path().to_path_buf(), directory.path().join("missing.txt")] {
            assert!(super::open_file_with_app(&path, 0)
                .unwrap_err().to_string().contains("不是普通文件"));
        }
    }

    #[test]
    fn text_read_reports_io_errors_instead_of_binary_content() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("missing.json");
        for result in [super::read_text_file(&path),
            super::read_text_file_with_encoding(&path, None).map(|file| file.content)] {
            let error = result.unwrap_err();
            assert!(!error.to_string().contains("二进制"));
            assert_eq!(error.downcast_ref::<std::io::Error>().unwrap().kind(), std::io::ErrorKind::NotFound);
        }
    }

    #[cfg(windows)]
    #[test]
    fn text_read_reports_exclusive_writer_lock_instead_of_binary_content() {
        use std::os::windows::fs::OpenOptionsExt;
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("data.json");
        std::fs::write(&path, "{\"valid\":true}").unwrap();
        let writer = std::fs::OpenOptions::new().write(true).share_mode(0).open(&path).unwrap();
        for result in [super::read_text_file(&path),
            super::read_text_file_with_encoding(&path, None).map(|file| file.content)] {
            let error = result.unwrap_err();
            assert!(!error.to_string().contains("二进制"));
            assert_eq!(error.downcast_ref::<std::io::Error>().unwrap().raw_os_error(), Some(32));
        }
        drop(writer);
        assert_eq!(super::read_text_file(&path).unwrap(), "{\"valid\":true}");
    }

    #[test]
    fn text_read_rejects_binary_before_size_limit_and_checks_unknown_extensions() {
        let directory = tempfile::tempdir().unwrap();
        for name in ["movie.mp4", "unknown.custom", "pretend.txt"] {
            let path = directory.path().join(name);
            std::fs::write(&path, b"\0\0\0\x18ftypmp42").unwrap();
            std::fs::OpenOptions::new().write(true).open(&path).unwrap()
                .set_len(super::MAX_TEXT_FILE_BYTES + 1).unwrap();
            let error = super::read_text_file(&path).unwrap_err().to_string();
            assert!(error.contains("不是可编辑"), "{name}: {error}");
            assert!(!error.contains("10 MB"));
        }
        let text = directory.path().join("unknown.other");
        std::fs::write(&text, "中文\nplain text\t").unwrap();
        assert_eq!(super::read_text_file(&text).unwrap(), "中文\nplain text\t");
    }

    #[test]
    fn text_read_allows_models_through_256_mb_and_preserves_other_limits() {
        use std::io::Write;
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("model.BBMODEL");
        let mut file = std::fs::File::create(&path).unwrap();
        let block = vec![b' '; 1024 * 1024];
        for _ in 0..256 { file.write_all(&block).unwrap(); }
        drop(file);
        assert_eq!(super::read_text_file(&path).unwrap().len() as u64, super::MAX_MODEL_FILE_BYTES);
        std::fs::OpenOptions::new().write(true).open(&path).unwrap()
            .set_len(super::MAX_MODEL_FILE_BYTES + 1).unwrap();
        assert!(super::read_text_file(&path).unwrap_err().to_string().contains("256 MB"));
        let text = directory.path().join("model.json");
        std::fs::rename(&path, &text).unwrap();
        assert!(super::read_text_file(&text).unwrap_err().to_string().contains("10 MB"));
    }

    #[test]
    fn text_read_preserves_utf8_boundaries_and_rejects_late_invalid_bytes() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("text.txt");
        let content = format!("{}中文", "a".repeat(super::TEXT_PROBE_BYTES as usize - 1));
        std::fs::write(&path, &content).unwrap();
        assert_eq!(super::read_text_file(&path).unwrap(), content);
        for suffix in [0xff, 0] {
            let mut bytes = vec![b'a'; super::TEXT_PROBE_BYTES as usize];
            bytes.push(suffix);
            std::fs::write(&path, bytes).unwrap();
            assert!(super::read_text_file(&path).is_err());
        }
        std::fs::write(&path, vec![b'a'; (super::MAX_TEXT_FILE_BYTES + 1) as usize]).unwrap();
        assert!(super::read_text_file(&path).unwrap_err().to_string().contains("10 MB"));
    }

    #[test]
    fn media_preview_accepts_large_audio_and_video_without_text_loading() {
        let directory = tempfile::tempdir().unwrap();
        for extension in ["mp4", "mkv", "avi", "m4v", "wmv", "mp3", "wav", "flac", "m4a", "aac", "oga", "opus"] {
            let path = directory.path().join(format!("media.{extension}"));
            std::fs::File::create(&path).unwrap().set_len(super::MAX_TEXT_FILE_BYTES + 1).unwrap();
            assert_eq!(super::validate_video_for_preview(&path).unwrap(), super::normalize_path(&path));
            assert!(super::read_text_file(&path).is_err());
        }
    }

    fn image_data_url(mime: &str, bytes: &[u8]) -> String {
        format!("data:{mime};base64,{}", STANDARD.encode(bytes))
    }

    #[test]
    fn office_base64_preserves_binary_bytes_and_excludes_text_reading() {
        let directory = tempfile::tempdir().unwrap();
        let bytes: Vec<u8> = (0..=255).collect();
        for name in ["document.DOCX", "sheet.xls", "sheet.XLS", "sheet.xlsx", "document.pdf", "slides.ppt", "slides.PPTX"] {
            let path = directory.path().join(name);
            std::fs::write(&path, &bytes).unwrap();
            let encoded = read_office_file_base64(&path).unwrap();
            assert_eq!(STANDARD.decode(encoded).unwrap(), bytes);
            assert!(super::read_text_file(&path).is_err());
        }
    }

    #[test]
    fn office_base64_rejects_unsupported_and_oversized_files() {
        let directory = tempfile::tempdir().unwrap();
        let unsupported = directory.path().join("document.pages");
        std::fs::write(&unsupported, b"document").unwrap();
        assert!(read_office_file_base64(&unsupported).unwrap_err().to_string().contains("仅支持"));

        let oversized = directory.path().join("large.xlsx");
        std::fs::File::create(&oversized).unwrap()
            .set_len(super::MAX_OFFICE_FILE_BYTES + 1).unwrap();
        assert!(read_office_file_base64(&oversized).unwrap_err().to_string().contains("32 MB"));
        let folder = directory.path().join("folder.docx");
        std::fs::create_dir(&folder).unwrap();
        assert!(read_office_file_base64(&folder).unwrap_err().to_string().contains("普通文件"));
    }

    #[test]
    fn office_base64_reads_docx_with_legacy_doc_extension_without_conversion() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("document.DOC");
        let bytes = b"PK\x03\x04document";
        std::fs::write(&path, bytes).unwrap();
        assert_eq!(STANDARD.decode(read_office_file_base64(&path).unwrap()).unwrap(), bytes);
    }

    #[test]
    fn save_image_data_url_writes_png_and_jpeg() {
        let directory = tempfile::tempdir().unwrap();
        let png_path = directory.path().join("pixel.png");
        let jpeg_path = directory.path().join("pixel.jpeg");

        let png = save_image_data_url(&png_path, &image_data_url("image/png", PNG_BYTES)).unwrap();
        let jpeg =
            save_image_data_url(&jpeg_path, &image_data_url("image/jpeg", JPEG_BYTES)).unwrap();

        assert!(png.ends_with("pixel.png"));
        assert!(jpeg.ends_with("pixel.jpeg"));
        assert_eq!(std::fs::read(png_path).unwrap(), PNG_BYTES);
        assert_eq!(std::fs::read(jpeg_path).unwrap(), JPEG_BYTES);
    }

    #[test]
    fn editor_text_reads_and_round_trips_gbk_and_utf16_bom() {
        let directory = tempfile::tempdir().unwrap();
        let gbk_path = directory.path().join("legacy.log");
        let source = "[Super High] Starting application...\r\n\x1b[31m拒绝访问。\x1b[0m\r\n[Super High] Build ✓ complete\r\n";
        let (prefix, _, prefix_errors) = encoding_rs::GBK.encode("[Super High] Starting application...\r\n\x1b[31m拒绝访问。\x1b[0m\r\n");
        let (suffix, _, suffix_errors) = encoding_rs::UTF_8.encode("[Super High] Build ✓ complete\r\n");
        assert!(!prefix_errors && !suffix_errors);
        let mut mixed_bytes = prefix.into_owned();
        mixed_bytes.extend_from_slice(&suffix);
        std::fs::write(&gbk_path, &mixed_bytes).unwrap();
        let gbk = super::read_text_file_with_encoding(&gbk_path, None).unwrap();
        assert_eq!(gbk.content, source);
        assert_eq!(gbk.encoding, "mixed:utf-8+gbk");
        assert!(super::write_text_file_with_encoding(&gbk_path, &gbk.content, &gbk.encoding).unwrap_err().to_string().contains("转换为单一编码"));
        super::write_text_file_with_encoding(&gbk_path, &gbk.content, "utf-8").unwrap();
        assert_eq!(super::read_text_file_with_encoding(&gbk_path, None).unwrap().content, source);

        let utf16_path = directory.path().join("bom.txt");
        super::write_text_file_with_encoding(&utf16_path, "Unicode 中文\n", "utf-16le-bom").unwrap();
        let utf16 = super::read_text_file_with_encoding(&utf16_path, None).unwrap();
        assert_eq!(utf16.content, "Unicode 中文\n");
        assert_eq!(utf16.encoding, "utf-16le-bom");
        super::write_text_file_with_encoding(&utf16_path, &utf16.content, &utf16.encoding).unwrap();
        assert!(std::fs::read(&utf16_path).unwrap().starts_with(&[0xFF, 0xFE]));
    }

    #[test]
    fn encoded_save_rejects_unrepresentable_text_without_replacing_file() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("legacy.txt");
        std::fs::write(&path, b"original").unwrap();
        let error = super::write_text_file_with_encoding(&path, "emoji 😀", "gbk").unwrap_err();
        assert!(error.to_string().contains("无法用 GBK 表示"));
        assert_eq!(std::fs::read(path).unwrap(), b"original");
    }

    #[test]
    fn save_download_preserves_binary_bytes_and_rejects_invalid_data_before_writing() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("download.bin");
        let bytes = [0, 255, 128, 13, 10];
        super::save_download_data_url(&path, &format!("data:application/octet-stream;base64,{}", STANDARD.encode(bytes))).unwrap();
        assert_eq!(std::fs::read(&path).unwrap(), bytes);
        assert!(super::save_download_data_url(&path, "data:text/plain;base64,invalid!").is_err());
        assert_eq!(std::fs::read(&path).unwrap(), bytes);
        assert!(super::save_download_data_url(std::path::Path::new("relative.bin"), "data:text/plain;base64,e30=").is_err());
    }

    #[test]
    fn save_image_data_url_rejects_invalid_targets_and_data() {
        let directory = tempfile::tempdir().unwrap();
        let png_data = image_data_url("image/png", PNG_BYTES);

        let mismatch = save_image_data_url(&directory.path().join("pixel.jpg"), &png_data)
            .unwrap_err()
            .to_string();
        assert!(mismatch.contains("does not match"));

        let invalid_base64 = save_image_data_url(
            &directory.path().join("pixel.png"),
            "data:image/png;base64,not-base64!",
        )
        .unwrap_err()
        .to_string();
        assert!(invalid_base64.contains("decode"));

        let invalid_signature = save_image_data_url(
            &directory.path().join("pixel.png"),
            &image_data_url("image/png", JPEG_BYTES),
        )
        .unwrap_err()
        .to_string();
        assert!(invalid_signature.contains("does not match"));

        let relative = save_image_data_url(std::path::Path::new("pixel.png"), &png_data)
            .unwrap_err()
            .to_string();
        assert!(relative.contains("must be absolute"));
    }

    #[test]
    fn normalize_path_removes_windows_extended_drive_prefix() {
        assert_eq!(
            normalize_path(std::path::Path::new(r"\\?\D:\Demo Files\src\App.vue")),
            "D:/Demo Files/src/App.vue"
        );
    }

    #[test]
    fn finds_super_high_root_from_nested_path() {
        let directory = tempfile::tempdir().unwrap();
        std::fs::write(directory.path().join("package.json"), "{}").unwrap();
        std::fs::create_dir_all(directory.path().join("src-tauri/target/release")).unwrap();

        let root =
            find_super_high_root_from(&directory.path().join("src-tauri/target/release")).unwrap();

        assert_eq!(root, directory.path());
    }

    #[test]
    fn copy_directory_rejects_target_inside_source() {
        let directory = tempfile::tempdir().unwrap();
        let source = directory.path().join("source");
        let child = source.join("child");
        std::fs::create_dir_all(&child).unwrap();
        std::fs::write(source.join("file.txt"), "content").unwrap();

        let results = copy_paths_to_directory(&[source.to_string_lossy().to_string()], &child)
            .expect("batch operation should report per-path failures");

        assert_eq!(results.len(), 1);
        assert!(!results[0].ok);
        assert!(results[0]
            .error
            .as_deref()
            .unwrap_or_default()
            .contains("cannot copy a directory into itself"));
        assert!(!child.join("source").exists());
    }

    #[test]
    fn move_directory_rejects_target_inside_source() {
        let directory = tempfile::tempdir().unwrap();
        let source = directory.path().join("source");
        let child = source.join("child");
        std::fs::create_dir_all(&child).unwrap();
        std::fs::write(source.join("file.txt"), "content").unwrap();

        let results = move_paths_to_directory(&[source.to_string_lossy().to_string()], &child)
            .expect("batch operation should report per-path failures");

        assert_eq!(results.len(), 1);
        assert!(!results[0].ok);
        assert!(results[0]
            .error
            .as_deref()
            .unwrap_or_default()
            .contains("cannot move a directory into itself"));
        assert!(source.exists());
        assert!(!child.join("source").exists());
    }

    #[test]
    fn write_text_file_atomically_replaces_existing_content() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("terminal-state.json");
        std::fs::write(&path, "old state").unwrap();

        write_text_file(&path, "new state").unwrap();

        assert_eq!(std::fs::read_to_string(&path).unwrap(), "new state");
        assert_eq!(std::fs::read_dir(directory.path()).unwrap().count(), 1);
    }
}
