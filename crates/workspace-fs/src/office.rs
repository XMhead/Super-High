use anyhow::Context;
use base64::{engine::general_purpose::STANDARD, Engine as _};
use std::{
    fs,
    io::Read,
    path::{Path, PathBuf},
    process::Command,
    time::{Duration, Instant},
};

pub const MAX_OFFICE_FILE_BYTES: u64 = 32 * 1024 * 1024;

pub fn read_office_file_base64(path: &Path) -> anyhow::Result<String> {
    let extension = path
        .extension()
        .and_then(|value| value.to_str())
        .unwrap_or("");
    if !matches!(
        extension.to_ascii_lowercase().as_str(),
        "doc" | "docx" | "xls" | "xlsx" | "pdf" | "ppt" | "pptx"
    ) {
        anyhow::bail!("文档预览仅支持 .doc、.docx、.xls、.xlsx、.pdf、.ppt 和 .pptx 文件");
    }
    let metadata = fs::metadata(path)
        .with_context(|| format!("无法读取 Office 文件信息：{}", path.display()))?;
    if !metadata.is_file() {
        anyhow::bail!("Office 预览需要普通文件：{}", path.display());
    }
    if metadata.len() > MAX_OFFICE_FILE_BYTES {
        anyhow::bail!("Office 文件过大，预览上限为 32 MB");
    }
    let file = fs::File::open(path)
        .with_context(|| format!("无法打开 Office 文件：{}", path.display()))?;
    let mut bytes = Vec::with_capacity(metadata.len() as usize);
    file.take(MAX_OFFICE_FILE_BYTES + 1)
        .read_to_end(&mut bytes)
        .with_context(|| format!("无法读取 Office 文件：{}", path.display()))?;
    if bytes.len() as u64 > MAX_OFFICE_FILE_BYTES {
        anyhow::bail!("Office 文件过大，预览上限为 32 MB");
    }
    if extension.eq_ignore_ascii_case("doc") && !bytes.starts_with(b"PK\x03\x04") {
        return convert_legacy_word_for_preview(&bytes);
    }
    Ok(STANDARD.encode(bytes))
}

fn convert_legacy_word_for_preview(bytes: &[u8]) -> anyhow::Result<String> {
    let converter = find_libreoffice_converter().ok_or_else(|| {
        anyhow::anyhow!(
        "预览旧版 .doc 需要本机 LibreOffice。请安装 LibreOffice 后重新打开文件；原文件不会被修改。"
    )
    })?;
    let temporary = tempfile::Builder::new()
        .prefix("superhigh-doc-preview-")
        .tempdir()
        .context("无法创建 DOC 预览临时目录")?;
    let source = temporary.path().join("document.doc");
    fs::write(&source, bytes).context("无法创建 DOC 预览副本")?;
    let profile = temporary.path().join("profile");
    fs::create_dir(&profile).context("无法创建文档转换配置目录")?;
    // A private profile isolates conversion from any interactive LibreOffice session.
    // Disable macros and external link updates before loading the temporary copy.
    fs::create_dir(profile.join("user"))?;
    fs::write(
        profile.join("user/registrymodifications.xcu"),
        r#"<?xml version="1.0" encoding="UTF-8"?>
<oor:items xmlns:oor="http://openoffice.org/2001/registry">
<item oor:path="/org.openoffice.Office.Common/Security/Scripting"><prop oor:name="MacroSecurityLevel" oor:op="fuse"><value>3</value></prop></item>
<item oor:path="/org.openoffice.Office.Writer/Content/Update"><prop oor:name="Link" oor:op="fuse"><value>2</value></prop></item>
</oor:items>"#,
    )?;
    let profile_url = url::Url::from_directory_path(&profile)
        .map_err(|_| anyhow::anyhow!("无法解析文档转换配置路径"))?;
    let mut command = Command::new(converter);
    command
        .args([
            &format!("-env:UserInstallation={profile_url}"),
            "--headless",
            "--nologo",
            "--nodefault",
            "--norestore",
            "--convert-to",
            "docx:Office Open XML Text",
            "--outdir",
        ])
        .arg(temporary.path())
        .arg(&source)
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000); // CREATE_NO_WINDOW
    }
    let mut child = command.spawn().context("无法启动 LibreOffice 文档转换")?;
    let started = Instant::now();
    loop {
        if let Some(status) = child.try_wait().context("无法读取文档转换状态")? {
            if !status.success() {
                anyhow::bail!("DOC 转换失败，请确认文档未损坏且没有密码保护");
            }
            break;
        }
        if started.elapsed() > Duration::from_secs(90) {
            #[cfg(windows)]
            {
                use std::os::windows::process::CommandExt;
                let _ = Command::new("taskkill.exe")
                    .args(["/PID", &child.id().to_string(), "/T", "/F"])
                    .creation_flags(0x08000000)
                    .output();
            }
            let _ = child.kill();
            let _ = child.wait();
            anyhow::bail!("DOC 转换超时，请确认文档未损坏且没有密码保护");
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    let converted = temporary.path().join("document.docx");
    if !converted.is_file() {
        anyhow::bail!("DOC 无法转换为预览文档，请确认文档未损坏且没有密码保护");
    }
    // DOCX retains text and embedded images rather than rasterizing the page.
    read_office_file_base64(&converted)
}

fn find_libreoffice_converter() -> Option<PathBuf> {
    for variable in ["ProgramFiles", "ProgramFiles(x86)"] {
        if let Some(root) = std::env::var_os(variable) {
            let executable = PathBuf::from(root).join("LibreOffice/program/soffice.com");
            if executable.is_file() {
                return Some(executable);
            }
        }
    }
    std::env::var_os("PATH").and_then(|paths| {
        std::env::split_paths(&paths)
            .map(|path| {
                path.join(if cfg!(windows) {
                    "soffice.com"
                } else {
                    "soffice"
                })
            })
            .find(|path| path.is_file())
    })
}
