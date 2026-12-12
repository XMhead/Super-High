use std::path::Path;

#[cfg(windows)]
use {
    crate::normalize_path,
    anyhow::Context,
    std::{path::PathBuf, process::Command},
};

pub fn copy_files_to_clipboard(paths: &[String]) -> anyhow::Result<()> {
    #[cfg(windows)]
    {
        let resolved = existing_paths(paths)?;
        if resolved.is_empty() {
            anyhow::bail!("no existing files were selected");
        }
        let add_lines = resolved
            .iter()
            .map(|path| format!("[void]$files.Add({})", powershell_single_quoted(path)))
            .collect::<Vec<_>>()
            .join("\n");
        let script = format!(
            "Add-Type -AssemblyName System.Windows.Forms\n$files = New-Object System.Collections.Specialized.StringCollection\n{add_lines}\n[System.Windows.Forms.Clipboard]::SetFileDropList($files)"
        );
        run_powershell_sta(&script).context("failed to copy files to Windows clipboard")?;
        Ok(())
    }
    #[cfg(not(windows))]
    {
        let _ = paths;
        anyhow::bail!("copying files to the system clipboard is only supported on Windows")
    }
}

pub fn replace_image_from_clipboard(path: &Path) -> anyhow::Result<()> {
    #[cfg(windows)]
    {
        if !path.is_file() {
            anyhow::bail!("target is not a file: {}", path.display());
        }
        if !clipboard_replace_image_extension_supported(path) {
            anyhow::bail!("only png, jpg, jpeg, bmp, and gif files can be replaced");
        }
        let target = normalize_path(path);
        let script = format!(
            "Add-Type -AssemblyName System.Windows.Forms\nAdd-Type -AssemblyName System.Drawing\n$target = {}\n$img = [System.Windows.Forms.Clipboard]::GetImage()\nif ($null -eq $img) {{ throw '剪贴板中没有可用图片' }}\n$format = switch ([System.IO.Path]::GetExtension($target).ToLowerInvariant()) {{\n  '.png' {{ [System.Drawing.Imaging.ImageFormat]::Png }}\n  '.jpg' {{ [System.Drawing.Imaging.ImageFormat]::Jpeg }}\n  '.jpeg' {{ [System.Drawing.Imaging.ImageFormat]::Jpeg }}\n  '.bmp' {{ [System.Drawing.Imaging.ImageFormat]::Bmp }}\n  '.gif' {{ [System.Drawing.Imaging.ImageFormat]::Gif }}\n  default {{ throw '不支持的图片格式' }}\n}}\n$img.Save($target, $format)",
            powershell_single_quoted(&target)
        );
        run_powershell_sta(&script).context("failed to replace image from Windows clipboard")?;
        Ok(())
    }
    #[cfg(not(windows))]
    {
        let _ = path;
        anyhow::bail!("replacing images from the system clipboard is only supported on Windows")
    }
}

#[cfg(windows)]
fn existing_paths(paths: &[String]) -> anyhow::Result<Vec<String>> {
    let mut resolved = Vec::new();
    for path in paths {
        let candidate = PathBuf::from(path);
        if !candidate.exists() {
            continue;
        }
        resolved.push(
            candidate
                .canonicalize()
                .unwrap_or(candidate)
                .to_string_lossy()
                .into_owned(),
        );
    }
    Ok(resolved)
}

#[cfg(windows)]
fn run_powershell_sta(script: &str) -> anyhow::Result<()> {
    let output = Command::new("powershell.exe")
        .args(["-NoProfile", "-Sta", "-NonInteractive", "-Command", script])
        .output()
        .context("failed to launch powershell.exe")?;
    if output.status.success() {
        return Ok(());
    }
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
    let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
    anyhow::bail!("{}", if stderr.is_empty() { stdout } else { stderr })
}

#[cfg(windows)]
fn powershell_single_quoted(value: &str) -> String {
    format!("'{}'", value.replace('\'', "''"))
}

pub fn clipboard_replace_image_extension_supported(path: &Path) -> bool {
    let extension = path
        .extension()
        .and_then(|value| value.to_str())
        .unwrap_or("")
        .to_lowercase();
    matches!(extension.as_str(), "png" | "jpg" | "jpeg" | "bmp" | "gif")
}
