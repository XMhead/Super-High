use std::{
    fs,
    path::{Path, PathBuf},
};

use anyhow::Context;
use serde::{Deserialize, Serialize};

use crate::normalize_path;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileOperationResult {
    pub source_path: String,
    pub target_path: Option<String>,
    pub ok: bool,
    pub error: Option<String>,
}

pub fn create_empty_file(path: &Path) -> anyhow::Result<()> {
    if path.exists() {
        anyhow::bail!("path already exists: {}", path.display());
    }
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(path)
        .with_context(|| format!("failed to create file {}", path.display()))?;
    Ok(())
}

pub fn create_directory(path: &Path) -> anyhow::Result<()> {
    if path.exists() {
        anyhow::bail!("path already exists: {}", path.display());
    }
    fs::create_dir_all(path)
        .with_context(|| format!("failed to create directory {}", path.display()))?;
    Ok(())
}

pub fn rename_path(path: &Path, new_path: &Path) -> anyhow::Result<()> {
    if !path.exists() {
        anyhow::bail!("path does not exist: {}", path.display());
    }
    if new_path.exists() {
        anyhow::bail!("target already exists: {}", new_path.display());
    }
    if let Some(parent) = new_path.parent() {
        fs::create_dir_all(parent)?;
    }
    fs::rename(path, new_path).with_context(|| {
        format!(
            "failed to rename {} to {}",
            path.display(),
            new_path.display()
        )
    })?;
    Ok(())
}

pub fn delete_path(path: &Path) -> anyhow::Result<()> {
    let metadata =
        fs::metadata(path).with_context(|| format!("failed to inspect path {}", path.display()))?;
    if metadata.is_dir() {
        fs::remove_dir_all(path)
            .with_context(|| format!("failed to delete directory {}", path.display()))?;
    } else {
        fs::remove_file(path)
            .with_context(|| format!("failed to delete file {}", path.display()))?;
    }
    Ok(())
}

pub fn copy_paths_to_directory(
    paths: &[String],
    target_directory: &Path,
) -> anyhow::Result<Vec<FileOperationResult>> {
    if !target_directory.is_dir() {
        anyhow::bail!("target is not a directory: {}", target_directory.display());
    }
    Ok(paths
        .iter()
        .map(|path| copy_one_path_to_directory(Path::new(path), target_directory))
        .collect())
}

pub fn move_paths_to_directory(
    paths: &[String],
    target_directory: &Path,
) -> anyhow::Result<Vec<FileOperationResult>> {
    if !target_directory.is_dir() {
        anyhow::bail!("target is not a directory: {}", target_directory.display());
    }
    Ok(paths
        .iter()
        .map(|path| move_one_path_to_directory(Path::new(path), target_directory))
        .collect())
}

fn copy_one_path_to_directory(source: &Path, target_directory: &Path) -> FileOperationResult {
    let source_path = normalize_path(source);
    let result = (|| -> anyhow::Result<PathBuf> {
        if !source.exists() {
            anyhow::bail!("source does not exist: {}", source.display());
        }
        if source.is_dir() && path_is_same_or_descendant(target_directory, source) {
            anyhow::bail!("cannot copy a directory into itself or one of its children");
        }
        let file_name = source
            .file_name()
            .ok_or_else(|| anyhow::anyhow!("source has no file name: {}", source.display()))?;
        let target = unique_destination(target_directory, file_name);
        if source.is_dir() {
            copy_directory_recursive(source, &target)?;
        } else if source.is_file() {
            fs::copy(source, &target).with_context(|| {
                format!(
                    "failed to copy {} to {}",
                    source.display(),
                    target.display()
                )
            })?;
        } else {
            anyhow::bail!(
                "source is not a regular file or directory: {}",
                source.display()
            );
        }
        Ok(target)
    })();
    file_operation_result(source_path, result)
}

fn move_one_path_to_directory(source: &Path, target_directory: &Path) -> FileOperationResult {
    let source_path = normalize_path(source);
    let result = (|| -> anyhow::Result<PathBuf> {
        if !source.exists() {
            anyhow::bail!("source does not exist: {}", source.display());
        }
        if source.is_dir() && path_is_same_or_descendant(target_directory, source) {
            anyhow::bail!("cannot move a directory into itself or one of its children");
        }
        let file_name = source
            .file_name()
            .ok_or_else(|| anyhow::anyhow!("source has no file name: {}", source.display()))?;
        let target = unique_destination(target_directory, file_name);
        if let Err(rename_error) = fs::rename(source, &target) {
            if source.is_dir() {
                copy_directory_recursive(source, &target)?;
                fs::remove_dir_all(source).with_context(|| {
                    format!(
                        "failed to remove original directory after copy fallback: {}",
                        source.display()
                    )
                })?;
            } else if source.is_file() {
                fs::copy(source, &target).with_context(|| {
                    format!(
                        "failed to copy {} to {}",
                        source.display(),
                        target.display()
                    )
                })?;
                fs::remove_file(source).with_context(|| {
                    format!(
                        "failed to remove original file after copy fallback: {}",
                        source.display()
                    )
                })?;
            } else {
                return Err(rename_error).with_context(|| {
                    format!(
                        "failed to move {} to {}",
                        source.display(),
                        target.display()
                    )
                });
            }
        }
        Ok(target)
    })();
    file_operation_result(source_path, result)
}

fn file_operation_result(
    source_path: String,
    result: anyhow::Result<PathBuf>,
) -> FileOperationResult {
    match result {
        Ok(target) => FileOperationResult {
            source_path,
            target_path: Some(normalize_path(&target)),
            ok: true,
            error: None,
        },
        Err(error) => FileOperationResult {
            source_path,
            target_path: None,
            ok: false,
            error: Some(error.to_string()),
        },
    }
}

fn unique_destination(target_directory: &Path, file_name: &std::ffi::OsStr) -> PathBuf {
    let original_name = file_name.to_string_lossy();
    let first = target_directory.join(file_name);
    if !first.exists() {
        return first;
    }
    let stem = Path::new(original_name.as_ref())
        .file_stem()
        .and_then(|value| value.to_str())
        .unwrap_or("copy");
    let extension = Path::new(original_name.as_ref())
        .extension()
        .and_then(|value| value.to_str())
        .map(|value| format!(".{value}"))
        .unwrap_or_default();
    for index in 1.. {
        let candidate = target_directory.join(format!("{stem}_copy{index}{extension}"));
        if !candidate.exists() {
            return candidate;
        }
    }
    unreachable!("unique destination loop should return")
}

fn copy_directory_recursive(source: &Path, target: &Path) -> anyhow::Result<()> {
    fs::create_dir_all(target)
        .with_context(|| format!("failed to create directory {}", target.display()))?;
    for entry in fs::read_dir(source)
        .with_context(|| format!("failed to read directory {}", source.display()))?
    {
        let entry = entry?;
        let source_path = entry.path();
        let target_path = target.join(entry.file_name());
        if entry.file_type()?.is_dir() {
            copy_directory_recursive(&source_path, &target_path)?;
        } else {
            fs::copy(&source_path, &target_path).with_context(|| {
                format!(
                    "failed to copy {} to {}",
                    source_path.display(),
                    target_path.display()
                )
            })?;
        }
    }
    Ok(())
}

fn path_is_same_or_descendant(path: &Path, parent: &Path) -> bool {
    let normalized_path = path.canonicalize().unwrap_or_else(|_| path.to_path_buf());
    let normalized_parent = parent
        .canonicalize()
        .unwrap_or_else(|_| parent.to_path_buf());
    normalized_path == normalized_parent || normalized_path.starts_with(normalized_parent)
}
