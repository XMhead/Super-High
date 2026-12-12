#[cfg(windows)]
use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};

#[cfg(windows)]
use anyhow::Context;
use serde::{Deserialize, Serialize};
#[cfg(windows)]
use windows_sys::Win32::{
    Foundation::{FILETIME, WAIT_TIMEOUT},
    System::Threading::{
        GetProcessTimes, OpenProcess, WaitForSingleObject, PROCESS_QUERY_LIMITED_INFORMATION,
        PROCESS_SYNCHRONIZE,
    },
};

#[derive(Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
pub struct ProcessIdentity {
    pub pid: u32,
    pub created: u64,
}

#[cfg(windows)]
pub fn current_identity() -> anyhow::Result<ProcessIdentity> {
    identity(std::process::id()).context("无法识别监测进程")
}

#[cfg(windows)]
pub fn identity(pid: u32) -> Option<ProcessIdentity> {
    let handle = open_process(pid, PROCESS_QUERY_LIMITED_INFORMATION)?;
    identity_from_handle(pid, &handle)
}

#[cfg(windows)]
pub fn process_matches(process: ProcessIdentity) -> bool {
    let Some(handle) = open_process(
        process.pid,
        PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_SYNCHRONIZE,
    ) else {
        return false;
    };
    identity_from_handle(process.pid, &handle) == Some(process)
        && unsafe { WaitForSingleObject(handle.as_raw_handle(), 0) } == WAIT_TIMEOUT
}

#[cfg(windows)]
fn open_process(pid: u32, access: u32) -> Option<OwnedHandle> {
    let handle = unsafe { OpenProcess(access, 0, pid) };
    (!handle.is_null()).then(|| unsafe { OwnedHandle::from_raw_handle(handle) })
}

#[cfg(windows)]
fn identity_from_handle(pid: u32, handle: &OwnedHandle) -> Option<ProcessIdentity> {
    let mut created = FILETIME {
        dwLowDateTime: 0,
        dwHighDateTime: 0,
    };
    let mut exited = created;
    let mut kernel = created;
    let mut user = created;
    let ok = unsafe {
        GetProcessTimes(
            handle.as_raw_handle(),
            &mut created,
            &mut exited,
            &mut kernel,
            &mut user,
        )
    };
    (ok != 0).then_some(ProcessIdentity {
        pid,
        created: ((created.dwHighDateTime as u64) << 32) | created.dwLowDateTime as u64,
    })
}

#[cfg(not(windows))]
pub fn current_identity() -> anyhow::Result<ProcessIdentity> {
    anyhow::bail!("Windows only")
}

#[cfg(not(windows))]
pub fn process_matches(_: ProcessIdentity) -> bool {
    false
}
