use std::{fs, path::Path};

use anyhow::Context;
use superhigh_workspace_extensions::plugins::{self, PluginListResponse};

use crate::{fs_ops::normalize_path, models::PluginWorkspaceContext};

pub use superhigh_workspace_extensions::plugin_shell::exec_plugin_shell;
pub use plugins::{plugin_paths, read_plugin_asset};

/// Watch the data directory so creation, deletion and atomic replacement of the
/// global plugin root are visible even when the root itself does not exist.
pub struct GlobalPluginWatcher {
    _watcher: notify::RecommendedWatcher,
}

impl GlobalPluginWatcher {
    pub fn start(app: &tauri::AppHandle, data_dir: &Path) -> anyhow::Result<Self> {
        use notify::{Config, Event, EventKind, RecursiveMode, Watcher};
        use tauri::Emitter;
        let root = data_dir.join("plugins");
        let app = app.clone();
        let mut watcher = notify::RecommendedWatcher::new(move |result: notify::Result<Event>| {
            match result {
                Ok(event) if !matches!(event.kind, EventKind::Access(_)) => {
                    let paths = event.paths.iter().filter(|path| path.starts_with(&root))
                        .map(|path| normalize_path(path)).collect::<Vec<_>>();
                    if event.need_rescan() || !paths.is_empty() {
                        let _ = app.emit("global-plugin-files-changed", paths);
                    }
                }
                Err(_) => { let _ = app.emit("global-plugin-files-changed", Vec::<String>::new()); }
                _ => {}
            }
        }, Config::default())?;
        watcher.watch(data_dir, RecursiveMode::Recursive)?;
        Ok(Self { _watcher: watcher })
    }
}

pub fn discover_plugins(
    data_dir: &Path,
    workspace: Option<&PluginWorkspaceContext>,
    disabled_plugin_ids: &[String],
    disabled_by_cli: bool,
) -> anyhow::Result<PluginListResponse> {
    let environment = plugin_paths(data_dir, workspace);
    fs::create_dir_all(&environment.plugin_root)
        .with_context(|| format!("failed to create {}", environment.plugin_root))?;
    if let Some(parent) = Path::new(&environment.log_path).parent() {
        let _ = fs::create_dir_all(parent);
    }
    plugins::discover_plugins(data_dir, workspace, disabled_plugin_ids, disabled_by_cli)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn desktop_plugin_discovery_does_not_create_project_directories() {
        let workspace = tempfile::tempdir().unwrap();
        let data = tempfile::tempdir().unwrap();
        let context = PluginWorkspaceContext {
            name: "ordinary".into(),
            display_name: "ordinary".into(),
            root_path: normalize_path(workspace.path()),
        };

        let result = discover_plugins(data.path(), Some(&context), &[], false).unwrap();

        assert!(result.plugins.is_empty());
        assert!(!workspace.path().join(".superhigh").exists());
    }
}
