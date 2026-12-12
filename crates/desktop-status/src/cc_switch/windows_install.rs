use std::{ffi::OsString, os::windows::ffi::OsStringExt, path::PathBuf};

use windows_sys::Win32::{
    Foundation::{CloseHandle, INVALID_HANDLE_VALUE},
    System::{
        Diagnostics::ToolHelp::{
            CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W,
            TH32CS_SNAPPROCESS,
        },
        Threading::{OpenProcess, QueryFullProcessImageNameW, PROCESS_QUERY_LIMITED_INFORMATION},
    },
};
use winreg::{enums::*, RegKey};

use super::is_executable;

pub(super) fn running_executable() -> Option<PathBuf> {
    // The portable edition need not register itself or add its folder to PATH.
    unsafe {
        let snapshot = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
        if snapshot == INVALID_HANDLE_VALUE {
            return None;
        }
        let mut entry: PROCESSENTRY32W = std::mem::zeroed();
        entry.dwSize = std::mem::size_of::<PROCESSENTRY32W>() as u32;
        let mut found = Process32FirstW(snapshot, &mut entry);
        let mut path = None;
        while found != 0 {
            let len = entry
                .szExeFile
                .iter()
                .position(|c| *c == 0)
                .unwrap_or(entry.szExeFile.len());
            if String::from_utf16_lossy(&entry.szExeFile[..len])
                .eq_ignore_ascii_case("cc-switch.exe")
            {
                let process =
                    OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, entry.th32ProcessID);
                if !process.is_null() {
                    let mut buffer = vec![0u16; 32768];
                    let mut len = buffer.len() as u32;
                    let ok = QueryFullProcessImageNameW(process, 0, buffer.as_mut_ptr(), &mut len);
                    CloseHandle(process);
                    if ok != 0 {
                        path = Some(PathBuf::from(OsString::from_wide(&buffer[..len as usize])));
                        break;
                    }
                }
            }
            found = Process32NextW(snapshot, &mut entry);
        }
        CloseHandle(snapshot);
        path.filter(|p| is_executable(p))
    }
}

pub(super) fn registered_executable() -> Option<PathBuf> {
    for hive in [HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE] {
        for view in [KEY_WOW64_64KEY, KEY_WOW64_32KEY] {
            let Ok(root) = RegKey::predef(hive).open_subkey_with_flags(
                r"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall",
                KEY_READ | view,
            ) else {
                continue;
            };
            for key in root.enum_keys().flatten() {
                let Ok(entry) = root.open_subkey_with_flags(key, KEY_READ | view) else {
                    continue;
                };
                let Ok(name) = entry.get_value::<String, _>("DisplayName") else {
                    continue;
                };
                if !name.eq_ignore_ascii_case("CC Switch") {
                    continue;
                }
                if let Ok(dir) = entry.get_value::<String, _>("InstallLocation") {
                    let path = PathBuf::from(dir.trim_matches('"')).join("cc-switch.exe");
                    if path.is_absolute() && is_executable(&path) {
                        return Some(path);
                    }
                }
            }
        }
    }
    None
}
