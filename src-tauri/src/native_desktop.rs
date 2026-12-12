//! Place a newly created window on a selected desktop without activating it.

#[cfg(windows)]
pub fn show_on_desktop(owner: isize, desktop: u128) -> anyhow::Result<()> {
    use windows::{
        Win32::{
            Foundation::{HWND, RECT},
            System::Com::{CLSCTX_INPROC_SERVER, CoCreateInstance},
            UI::{
                Shell::{IVirtualDesktopManager, VirtualDesktopManager},
                WindowsAndMessaging::{
                    GetWindowRect, SW_HIDE, SW_SHOWNOACTIVATE, SWP_NOACTIVATE, SWP_NOSIZE,
                    SWP_NOZORDER, SetWindowPos, ShowWindow,
                },
            },
        },
        core::GUID,
    };
    unsafe {
        let manager: IVirtualDesktopManager =
            CoCreateInstance(&VirtualDesktopManager, None, CLSCTX_INPROC_SERVER)?;
        let hwnd = HWND(owner as *mut _);
        let desktop = GUID::from_u128(desktop);
        // Explorer registers visible top-level windows asynchronously. Register
        // this one off-screen first, keeping the user's current desktop clear.
        let mut bounds = RECT::default();
        GetWindowRect(hwnd, &mut bounds)?;
        let flags = SWP_NOACTIVATE | SWP_NOSIZE | SWP_NOZORDER;
        SetWindowPos(hwnd, None, -32000, -32000, 0, 0, flags)?;
        let _ = ShowWindow(hwnd, SW_SHOWNOACTIVATE);
        let mut result = manager.MoveWindowToDesktop(hwnd, &desktop);
        for _ in 0..20 {
            if result.is_ok() {
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(25));
            result = manager.MoveWindowToDesktop(hwnd, &desktop);
        }
        if result.is_err() {
            let _ = ShowWindow(hwnd, SW_HIDE);
        }
        SetWindowPos(hwnd, None, bounds.left, bounds.top, 0, 0, flags)?;
        result?;
        anyhow::ensure!(
            manager.GetWindowDesktopId(hwnd)? == desktop,
            "窗口未进入指定桌面"
        );
    }
    Ok(())
}
