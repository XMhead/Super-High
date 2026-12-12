use std::{
    env, fs, io,
    path::{Path, PathBuf},
};

use rusqlite::{Connection, OpenFlags};
use serde::{Deserialize, Serialize};

#[cfg(windows)]
mod windows_install;

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum DatabaseStatus {
    Missing,
    Unreadable,
    Incompatible,
    Ready,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CcSwitchStatus {
    pub platform: &'static str,
    pub executable_path: Option<PathBuf>,
    pub database_path: Option<PathBuf>,
    pub database_status: DatabaseStatus,
}

fn env_path(key: &str) -> Option<PathBuf> {
    env::var_os(key)
        .filter(|value| !value.is_empty())
        .map(PathBuf::from)
}

// CC Switch stores the data directory preference in Tauri's app data directory.
// See src-tauri/src/{app_store,config}.rs at farion1231/cc-switch v4.0.44.
fn store_path(home: &Path) -> Option<PathBuf> {
    let root = match env::consts::OS {
        "windows" => env_path("APPDATA")?,
        "macos" => home.join("Library/Application Support"),
        _ => env_path("XDG_DATA_HOME").unwrap_or_else(|| home.join(".local/share")),
    };
    Some(root.join("com.ccswitch.desktop/app_paths.json"))
}

fn configured_directory(store: &Path, home: &Path) -> Option<PathBuf> {
    #[derive(Deserialize)]
    struct Settings {
        app_config_dir_override: String,
    }
    let settings: Settings = serde_json::from_slice(&fs::read(store).ok()?).ok()?;
    let value = settings.app_config_dir_override.trim();
    let dir = match value {
        "~" => home.to_owned(),
        _ if value.starts_with("~/") || value.starts_with("~\\") => home.join(&value[2..]),
        _ => PathBuf::from(value),
    };
    dir.is_dir().then_some(dir)
}

fn database_path() -> Option<PathBuf> {
    if let Some(root) = env_path("CC_SWITCH_HOME") {
        return Some(root.join("cc-switch.db"));
    }
    let home = if cfg!(windows) {
        env_path("USERPROFILE").or_else(|| env_path("HOME"))?
    } else {
        env_path("HOME")?
    };
    if let Some(root) = store_path(&home).and_then(|store| configured_directory(&store, &home)) {
        return Some(root.join("cc-switch.db"));
    }
    let default = home.join(".cc-switch/cc-switch.db");
    #[cfg(windows)]
    if !default.exists() {
        if let Some(legacy) = env_path("HOME")
            .map(|dir| dir.join(".cc-switch/cc-switch.db"))
            .filter(|p| p.is_file())
        {
            return Some(legacy);
        }
    }
    Some(default)
}

fn readonly_connection(path: &Path) -> rusqlite::Result<Connection> {
    Connection::open_with_flags(
        path,
        OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )
}

pub(crate) fn open_cc_switch_readonly() -> Option<Connection> {
    readonly_connection(&database_path()?).ok()
}

fn database_status(path: &Path) -> DatabaseStatus {
    match fs::metadata(path) {
        Err(e) if e.kind() == io::ErrorKind::NotFound => return DatabaseStatus::Missing,
        Ok(stat) if stat.is_file() => (),
        _ => return DatabaseStatus::Unreadable,
    }
    // Identify the providers table using its schema, without reading provider rows or keys.
    let result = readonly_connection(path).and_then(|conn| conn.query_row(
        "SELECT count(*) = 8 FROM pragma_table_info('providers') WHERE name IN ('id','app_type','name','settings_config','website_url','category','meta','is_current')",
        [], |row| row.get::<_, bool>(0),
    ));
    match result {
        Ok(true) => DatabaseStatus::Ready,
        Ok(false) => DatabaseStatus::Incompatible,
        Err(_) => DatabaseStatus::Unreadable,
    }
}

fn is_executable(path: &Path) -> bool {
    let Ok(meta) = fs::metadata(path) else {
        return false;
    };
    if !meta.is_file() {
        return false;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        meta.permissions().mode() & 0o111 != 0
    }
    #[cfg(not(unix))]
    {
        true
    }
}

fn executable_path() -> Option<PathBuf> {
    #[cfg(windows)]
    if let Some(path) =
        windows_install::running_executable().or_else(windows_install::registered_executable)
    {
        return Some(path);
    }

    let executable = if cfg!(windows) {
        "cc-switch.exe"
    } else {
        "cc-switch"
    };
    let mut dirs = Vec::new();
    if let Some(path) = env::var_os("PATH") {
        dirs.extend(env::split_paths(&path).filter(|p| p.is_absolute()));
    }
    #[cfg(windows)]
    {
        for key in ["ProgramFiles", "ProgramFiles(x86)", "LOCALAPPDATA"] {
            if let Some(root) = env_path(key) {
                dirs.push(root.join("CC Switch"));
                if key == "LOCALAPPDATA" {
                    dirs.push(root.join("Programs/CC Switch"));
                }
            }
        }
    }
    #[cfg(target_os = "macos")]
    {
        dirs.push(PathBuf::from("/Applications/CC Switch.app/Contents/MacOS"));
        if let Some(home) = env_path("HOME") {
            dirs.push(home.join("Applications/CC Switch.app/Contents/MacOS"));
        }
    }
    #[cfg(target_os = "linux")]
    {
        dirs.extend(["/usr/bin", "/usr/local/bin"].map(PathBuf::from));
        if let Some(home) = env_path("HOME") {
            dirs.push(home.join(".local/bin"));
        }
    }
    dirs.into_iter()
        .map(|dir| dir.join(executable))
        .find(|p| is_executable(p))
}

pub fn detect() -> CcSwitchStatus {
    let database_path = database_path();
    CcSwitchStatus {
        platform: env::consts::OS,
        executable_path: executable_path(),
        database_status: database_path
            .as_deref()
            .map(database_status)
            .unwrap_or(DatabaseStatus::Missing),
        database_path,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn distinguishes_missing_unrelated_incompatible_and_readable_databases() {
        let dir = tempfile::tempdir().unwrap();
        let db = dir.path().join("cc-switch.db");
        assert_eq!(database_status(&db), DatabaseStatus::Missing);
        assert!(!db.exists());
        fs::write(&db, b"not a SQLite database").unwrap();
        assert_eq!(database_status(&db), DatabaseStatus::Unreadable);
        fs::remove_file(&db).unwrap();
        let conn = Connection::open(&db).unwrap();
        conn.execute_batch("CREATE TABLE unrelated(id)").unwrap();
        assert_eq!(database_status(&db), DatabaseStatus::Incompatible);
        conn.execute_batch("CREATE TABLE providers(id, app_type, name, settings_config, website_url, category, meta, is_current)")
            .unwrap();
        assert_eq!(database_status(&db), DatabaseStatus::Ready);
        assert!(readonly_connection(&db)
            .unwrap()
            .execute("DELETE FROM providers", [])
            .is_err());
    }

    #[test]
    fn resolves_existing_store_override_and_ignores_missing_directory() {
        let dir = tempfile::tempdir().unwrap();
        let prefs = dir.path().join("app_paths.json");
        fs::write(&prefs, r#"{"app_config_dir_override":"~/custom"}"#).unwrap();
        assert!(configured_directory(&prefs, dir.path()).is_none());
        let custom = dir.path().join("custom");
        fs::create_dir(&custom).unwrap();
        assert_eq!(configured_directory(&prefs, dir.path()), Some(custom));
    }
}
