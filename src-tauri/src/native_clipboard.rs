//! Text clipboard writes must identify the owning native window on Windows.

#[cfg(windows)]
pub fn write_text(owner: isize, text: &str) -> anyhow::Result<()> {
    use windows::Win32::{
        Foundation::{GlobalFree, HANDLE, HWND},
        System::{
            DataExchange::{CloseClipboard, EmptyClipboard, OpenClipboard, SetClipboardData},
            Memory::{GMEM_MOVEABLE, GlobalAlloc, GlobalLock, GlobalUnlock},
        },
    };

    anyhow::ensure!(owner != 0, "找不到剪贴板所属窗口");
    // Allocate before opening/clearing the clipboard, so allocation failures
    // leave its previous contents intact. Windows takes ownership on success.
    let wide: Vec<u16> = text
        .replace('\0', " ")
        .replace("\r\n", "\n")
        .replace('\n', "\r\n")
        .encode_utf16()
        .chain(Some(0))
        .collect();
    unsafe {
        let memory = GlobalAlloc(GMEM_MOVEABLE, wide.len() * size_of::<u16>())?;
        let result = (|| -> anyhow::Result<()> {
            let destination = GlobalLock(memory).cast::<u16>();
            anyhow::ensure!(!destination.is_null(), "无法分配剪贴板文本");
            std::ptr::copy_nonoverlapping(wide.as_ptr(), destination, wide.len());
            let _ = GlobalUnlock(memory);
            OpenClipboard(Some(HWND(owner as *mut _)))?;
            struct Clipboard;
            impl Drop for Clipboard {
                fn drop(&mut self) {
                    unsafe {
                        let _ = CloseClipboard();
                    }
                }
            }
            let _clipboard = Clipboard;
            EmptyClipboard()?;
            SetClipboardData(13, Some(HANDLE(memory.0)))?; // CF_UNICODETEXT
            Ok(())
        })();
        if result.is_err() {
            let _ = GlobalFree(Some(memory));
        }
        result
    }
}
