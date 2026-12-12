#[cfg(windows)]
use crate::normalize_path;
use anyhow::Context;
use std::{fs, path::Path};

pub fn open_file_with_app(path: &Path, owner: isize) -> anyhow::Result<()> {
    if !path.is_absolute() {
        anyhow::bail!("打开方式需要绝对文件路径：{}", path.display());
    }
    if !path.is_file() {
        anyhow::bail!("文件不存在或不是普通文件：{}", path.display());
    }
    let path = fs::canonicalize(path).context("无法解析文件路径")?;
    #[cfg(windows)]
    {
        use windows_sys::Win32::{
            System::Com::{CoInitializeEx, CoUninitialize, COINIT_APARTMENTTHREADED},
            UI::Shell::{SHOpenWithDialog, OAIF_EXEC, OPENASINFO},
        };
        let path = normalize_path(&path).replace('/', "\\");
        let wide: Vec<u16> = path.encode_utf16().chain(std::iter::once(0)).collect();
        let info = OPENASINFO {
            pcszFile: wide.as_ptr(),
            pcszClass: std::ptr::null(),
            oaifInFlags: OAIF_EXEC,
        };
        // Called on the window's UI thread, whose message loop and COM apartment stay alive.
        let initialized =
            unsafe { CoInitializeEx(std::ptr::null(), COINIT_APARTMENTTHREADED as u32) };
        if initialized < 0 {
            anyhow::bail!("无法初始化系统打开方式：0x{:08X}", initialized as u32);
        }
        let result = unsafe { SHOpenWithDialog(owner as _, &info) };
        unsafe { CoUninitialize() };
        if result != 0 && result as u32 != 0x800704C7 {
            anyhow::bail!("无法显示系统打开方式：0x{:08X}", result as u32);
        }
        Ok(())
    }
    #[cfg(not(windows))]
    {
        let _ = (path, owner);
        anyhow::bail!("系统打开方式仅支持 Windows")
    }
}
