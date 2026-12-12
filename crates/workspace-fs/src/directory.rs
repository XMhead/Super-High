use std::{fs, path::{Path, PathBuf}};

use anyhow::Context;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileEntry {
    pub name: String,
    pub path: String,
    #[serde(rename = "type")]
    pub entry_type: FileEntryType,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub is_directory_link: Option<bool>,
    pub extension: Option<String>,
    pub size: Option<u64>,
    pub modified: Option<u64>,
    pub is_hidden: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum FileEntryType {
    File,
    Directory,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DirectoryListing {
    pub path: String,
    pub entries: Vec<FileEntry>,
}

pub fn list_directory(path: &Path) -> anyhow::Result<DirectoryListing> {
    let mut entries = Vec::new();
    for item in fs::read_dir(path)
        .with_context(|| format!("failed to read directory {}", path.display()))?
    {
        let item = item?;
        let metadata = item.metadata()?;
        let item_path = item.path();
        let name = item.file_name().to_string_lossy().to_string();
        let is_directory_link = metadata.is_symlink() && item_path.is_dir();
        let entry_type = if metadata.is_dir() || is_directory_link {
            FileEntryType::Directory
        } else {
            FileEntryType::File
        };
        entries.push(FileEntry {
            name,
            path: normalize_path(&item_path),
            entry_type,
            is_directory_link: is_directory_link.then_some(true),
            extension: item_path
                .extension()
                .map(|value| format!(".{}", value.to_string_lossy())),
            size: metadata.is_file().then_some(metadata.len()),
            modified: metadata.modified().ok().and_then(|value| {
                value
                    .duration_since(std::time::UNIX_EPOCH)
                    .ok()
                    .map(|duration| duration.as_millis() as u64)
            }),
            is_hidden: item_path
                .file_name()
                .map(|value| value.to_string_lossy().starts_with('.'))
                .unwrap_or(false),
        });
    }
    entries.sort_by_cached_key(|entry| {
        (
            !matches!(entry.entry_type, FileEntryType::Directory),
            entry.name.to_lowercase(),
        )
    });
    Ok(DirectoryListing {
        path: normalize_path(path),
        entries,
    })
}

pub fn normalize_path(path: &Path) -> String {
    let mut value = path.to_string_lossy().replace('\\', "/");
    if let Some(stripped) = value.strip_prefix("//?/UNC/") {
        value = format!("//{stripped}");
    } else if let Some(stripped) = value.strip_prefix("//?/") {
        value = stripped.to_string();
    } else {
        let bytes = value.as_bytes();
        if bytes.len() >= 3
            && bytes[0] == b'/'
            && bytes[1].is_ascii_alphabetic()
            && bytes[2] == b':'
        {
            value.remove(0);
        }
    }
    value
}

pub fn normalize_open_path_input(path: &str) -> PathBuf {
    normalize_drive_relative_path(expand_home_directory(path))
}

fn expand_home_directory(path: &str) -> PathBuf {
    let path = path.trim().trim_matches('"');
    let Some(relative) = path.strip_prefix("~/").or_else(|| path.strip_prefix("~\\")) else {
        return PathBuf::from(path);
    };

    #[cfg(windows)]
    let home = std::env::var_os("USERPROFILE");
    #[cfg(not(windows))]
    let home = std::env::var_os("HOME");

    home.map(PathBuf::from)
        .map(|home| home.join(relative))
        .unwrap_or_else(|| PathBuf::from(path))
}

#[cfg(windows)]
fn normalize_drive_relative_path(path: PathBuf) -> PathBuf {
    use std::path::{Component, Prefix};

    if path.is_absolute() {
        return path;
    }

    let mut components = path.components();
    let Some(Component::Prefix(prefix)) = components.next() else {
        return path;
    };
    let Prefix::Disk(drive) = prefix.kind() else {
        return path;
    };

    let mut rooted = PathBuf::from(format!("{}:\\", char::from(drive)));
    for component in components {
        rooted.push(component.as_os_str());
    }
    rooted
}

#[cfg(not(windows))]
fn normalize_drive_relative_path(path: PathBuf) -> PathBuf {
    path
}
