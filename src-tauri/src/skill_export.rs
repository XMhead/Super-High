use std::{
    fs, io,
    path::{Component, Path, PathBuf},
    process::{Command, Stdio},
};

use anyhow::{ensure, Context, Result};
use walkdir::WalkDir;

#[tauri::command]
pub(crate) async fn export_skill_command(
    skill_path: String,
    destination: String,
    folder: String,
    format: Option<String>,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        export_format(
            Path::new(&skill_path),
            Path::new(&destination),
            &folder,
            format.as_deref().unwrap_or("folder"),
        )
        .map(|path| crate::fs_ops::normalize_path(&path))
        .map_err(|e| format!("{e:#}"))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub(crate) async fn import_skill_command(
    project_path: Option<String>,
    scope: String,
    folder: String,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        import(
            project_path.as_deref().map(Path::new),
            &scope,
            Path::new(&folder),
        )
        .map(|path| crate::fs_ops::normalize_path(&path))
        .map_err(|e| format!("{e:#}"))
    })
    .await
    .map_err(|e| e.to_string())?
}

fn import(project: Option<&Path>, scope: &str, folder: &Path) -> Result<PathBuf> {
    ensure!(
        matches!(scope, "global" | "project"),
        "请选择全局或项目范围"
    );
    if scope == "project" {
        ensure!(
            project.is_some_and(|p| p.is_absolute() && p.is_dir()),
            "请先打开项目工作区"
        );
    }
    let manifest = folder.join("SKILL.md");
    ensure!(manifest.is_file(), "请选择包含 SKILL.md 的技能文件夹");
    let name = folder
        .file_name()
        .and_then(|name| name.to_str())
        .context("无效的技能目录名")?;
    let destination =
        superhigh_workspace_extensions::skill_management::source_root(project, scope)?;
    fs::create_dir_all(&destination)?;
    export(&manifest, &destination, name)
}

fn export(manifest: &Path, destination: &Path, folder: &str) -> Result<PathBuf> {
    export_format(manifest, destination, folder, "folder")
}

fn export_format(
    manifest: &Path,
    destination: &Path,
    folder: &str,
    format: &str,
) -> Result<PathBuf> {
    ensure!(
        matches!(format, "folder" | "zip" | "rar"),
        "不支持的技能导出格式"
    );
    ensure!(
        manifest.file_name().is_some_and(|name| name == "SKILL.md") && manifest.is_file(),
        "找不到 SKILL.md"
    );
    let folder_path = Path::new(folder);
    ensure!(
        matches!(folder_path.components().next(), Some(Component::Normal(name)) if name == folder_path.as_os_str()),
        "无效的技能目录名"
    );
    let source = manifest
        .parent()
        .context("找不到技能目录")?
        .canonicalize()?;
    let destination = destination.canonicalize()?;
    ensure!(
        destination.is_dir() && !destination.starts_with(&source),
        "请选择技能目录以外的文件夹"
    );
    let target = destination.join(if format == "folder" {
        folder.to_owned()
    } else {
        format!("{folder}.{format}")
    });
    ensure_absent(&target)?;

    let stage = tempfile::Builder::new()
        .prefix(".superhigh-export-")
        .tempdir_in(&destination)?;
    let payload = stage.path().join("payload");
    let snapshot = payload.join(folder);
    fs::create_dir_all(&snapshot)?;
    let entries = WalkDir::new(&source)
        .follow_links(true)
        .min_depth(1)
        .into_iter()
        .filter_entry(|entry| !entry.file_name().eq_ignore_ascii_case(".git"));
    for entry in entries {
        let entry = entry?;
        let path = entry.path();
        let relative = path.strip_prefix(&source)?;
        if entry.path_is_symlink() || entry.file_type().is_dir() {
            ensure!(
                path.canonicalize()?.starts_with(&source),
                "技能包含指向目录外的链接：{}",
                relative.display()
            );
        }
        let output = snapshot.join(relative);
        if entry.file_type().is_dir() {
            fs::create_dir(output)?;
        } else {
            ensure!(
                entry.file_type().is_file(),
                "无法分享特殊文件：{}",
                relative.display()
            );
            fs::copy(path, output).with_context(|| format!("复制失败：{}", relative.display()))?;
        }
    }
    if format == "folder" {
        fs::rename(&snapshot, &target).context("无法保存技能副本")?;
    } else {
        let mut output = tempfile::NamedTempFile::new_in(&destination)?;
        if format == "zip" {
            write_zip(&snapshot, output.as_file_mut())?;
        } else {
            let archive = stage.path().join("export.rar");
            write_rar(&payload, folder, &archive)?;
            io::copy(&mut fs::File::open(&archive)?, output.as_file_mut())?;
        }
        output.as_file().sync_all()?;
        output
            .persist_noclobber(&target)
            .context("无法保存技能压缩包，目标可能已存在")?;
    }
    Ok(target)
}

fn ensure_absent(path: &Path) -> Result<()> {
    match fs::symlink_metadata(path) {
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(error.into()),
        Ok(_) => anyhow::bail!("目标中已有同名技能目录或压缩包"),
    }
}

fn write_zip(snapshot: &Path, output: &mut fs::File) -> Result<()> {
    let base = snapshot.parent().context("找不到导出暂存目录")?;
    let mut archive = zip::ZipWriter::new(output);
    let options = zip::write::SimpleFileOptions::default()
        .compression_method(zip::CompressionMethod::Deflated)
        .unix_permissions(0o755);
    for entry in WalkDir::new(snapshot).sort_by_file_name() {
        let entry = entry?;
        let name = entry
            .path()
            .strip_prefix(base)?
            .to_str()
            .context("技能路径不是有效的 UTF-8")?
            .replace('\\', "/");
        if entry.file_type().is_dir() {
            archive.add_directory(format!("{name}/"), options)?;
        } else {
            archive.start_file(name, options)?;
            io::copy(&mut fs::File::open(entry.path())?, &mut archive)?;
        }
    }
    archive.finish()?;
    Ok(())
}

fn rar_executable() -> Option<PathBuf> {
    let names: &[&str] = if cfg!(windows) {
        &["Rar.exe", "WinRAR.exe"]
    } else {
        &["rar"]
    };
    let mut roots: Vec<_> = std::env::var_os("PATH")
        .map(|value| std::env::split_paths(&value).collect())
        .unwrap_or_default();
    if cfg!(windows) {
        for variable in ["ProgramFiles", "ProgramFiles(x86)", "LOCALAPPDATA"] {
            if let Some(root) = std::env::var_os(variable) {
                let root = PathBuf::from(root);
                roots.push(root.join("WinRAR"));
                roots.push(root.join("Programs/WinRAR"));
            }
        }
    }
    roots
        .into_iter()
        .flat_map(|root| names.iter().map(move |name| root.join(name)))
        .find(|path| path.is_file())
}

fn write_rar(stage: &Path, folder: &str, archive: &Path) -> Result<()> {
    let executable = rar_executable()
        .context("导出 .rar 需要安装 WinRAR（RAR 命令）；也可以选择无需额外程序的 .zip 格式。")?;
    let mut command = Command::new(executable);
    command
        .current_dir(stage)
        .args(["a", "-cfg-", "-ma5", "-r", "-idq", "-y", "-p-"])
        .arg(archive)
        .arg(format!("./{folder}"))
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }
    let status = command.status().context("无法启动 RAR 压缩程序")?;
    ensure!(
        status.success(),
        "RAR 压缩失败（退出码 {}），请检查磁盘空间和 WinRAR 安装。",
        status.code().unwrap_or(-1)
    );
    ensure!(archive.is_file(), "RAR 未生成压缩包");
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixture() -> (tempfile::TempDir, PathBuf) {
        let temp = tempfile::tempdir().unwrap();
        let skill = temp.path().join("source");
        fs::create_dir_all(skill.join("scripts/空目录")).unwrap();
        let manifest = skill.join("SKILL.md");
        fs::write(&manifest, "guide").unwrap();
        fs::write(skill.join("scripts/示例.py"), "print('hello')\n").unwrap();
        fs::create_dir(skill.join(".git")).unwrap();
        fs::write(skill.join(".git/config"), "private repository metadata").unwrap();
        (temp, manifest)
    }

    #[test]
    fn zip_contains_a_complete_skill_and_never_overwrites_existing_output() {
        use io::Read;
        let (temp, manifest) = fixture();
        let output = export_format(&manifest, temp.path(), "技能 示例", "zip").unwrap();
        assert_eq!(output.file_name().unwrap(), "技能 示例.zip");
        let bytes = fs::read(&output).unwrap();
        let mut archive = zip::ZipArchive::new(io::Cursor::new(&bytes)).unwrap();
        let mut script = String::new();
        archive
            .by_name("技能 示例/scripts/示例.py")
            .unwrap()
            .read_to_string(&mut script)
            .unwrap();
        assert_eq!(script, "print('hello')\n");
        assert!(archive.by_name("技能 示例/SKILL.md").is_ok());
        assert!(archive
            .by_name("技能 示例/scripts/空目录/")
            .unwrap()
            .is_dir());
        assert!(archive.by_name("技能 示例/.git/config").is_err());
        assert!(export_format(&manifest, temp.path(), "技能 示例", "zip").is_err());
        assert_eq!(fs::read(&output).unwrap(), bytes);
        assert_eq!(fs::read_dir(temp.path()).unwrap().count(), 2);
    }

    #[test]
    fn unsupported_format_and_nested_destination_leave_no_output() {
        let (temp, manifest) = fixture();
        assert!(export_format(&manifest, temp.path(), "sample", "7z").is_err());
        for format in ["zip", "rar"] {
            assert!(
                export_format(&manifest, manifest.parent().unwrap(), "nested", format).is_err()
            );
            assert!(export_format(&manifest, temp.path(), "../escape", format).is_err());
        }
        assert_eq!(fs::read_dir(temp.path()).unwrap().count(), 1);
    }

    #[test]
    fn rar_is_a_real_archive_with_dependencies_when_rar_is_available() {
        let Some(executable) = rar_executable() else {
            return;
        };
        let (temp, manifest) = fixture();
        let output = export_format(&manifest, temp.path(), "export.rar", "rar").unwrap();
        let bytes = fs::read(&output).unwrap();
        assert!(bytes.starts_with(b"Rar!\x1a\x07\x01\x00"));
        let unpacked = temp.path().join("unpacked");
        fs::create_dir(&unpacked).unwrap();
        let mut command = Command::new(executable);
        command
            .current_dir(&unpacked)
            .args(["x", "-cfg-", "-inul", "-y", "-p-"])
            .arg(&output)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            command.creation_flags(0x08000000);
        }
        assert!(command.status().unwrap().success());
        assert_eq!(
            fs::read(unpacked.join("export.rar/scripts/示例.py")).unwrap(),
            b"print('hello')\n"
        );
        assert!(unpacked.join("export.rar/scripts/空目录").is_dir());
        assert!(!unpacked.join("export.rar/.git").exists());
        assert!(export_format(&manifest, temp.path(), "export.rar", "rar").is_err());
        assert_eq!(fs::read(&output).unwrap(), bytes);
    }

    #[test]
    fn export_includes_dependencies_and_preserves_existing_destinations() {
        let temp = tempfile::tempdir().unwrap();
        let skill = temp.path().join("source");
        fs::create_dir_all(skill.join("scripts")).unwrap();
        let manifest = skill.join("SKILL.md");
        fs::write(&manifest, "guide").unwrap();
        fs::write(skill.join("scripts/run.py"), "original").unwrap();
        fs::create_dir(skill.join(".git")).unwrap();
        fs::write(skill.join(".git/config"), "repository metadata").unwrap();
        let target = export(&manifest, temp.path(), "shared").unwrap();
        assert_eq!(
            fs::read(target.join("scripts/run.py")).unwrap(),
            b"original"
        );
        assert!(!target.join(".git").exists());
        assert!(export(&manifest, temp.path(), "shared").is_err());
        assert!(export(&manifest, &skill, "nested").is_err());
        assert!(export(&manifest, temp.path(), "../escape").is_err());
    }
}
