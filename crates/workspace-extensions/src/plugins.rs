use std::{
    fs,
    path::{Component, Path, PathBuf},
};

use anyhow::{anyhow, Context};
use serde::{Deserialize, Serialize};
use superhigh_workspace_fs::normalize_path;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginWorkspaceContext {
    pub name: String,
    pub display_name: String,
    pub root_path: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginEnvironment {
    pub plugin_root: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub project_plugin_root: Option<String>,
    pub disable_flag_path: String,
    pub log_path: String,
    pub all_disabled: bool,
    pub disabled_reason: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum PluginRuntimeStatus {
    Matched,
    NotMatched,
    Disabled,
    ManifestError,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum PluginSource {
    Global,
    Project,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginDescriptor {
    pub id: String,
    pub name: String,
    pub version: String,
    pub root_path: String,
    pub main: String,
    pub main_path: String,
    pub style: Option<String>,
    pub style_path: Option<String>,
    pub source: PluginSource,
    pub editor_window: bool,
    pub permissions: Vec<String>,
    #[serde(rename = "unsafe")]
    pub unsafe_enabled: bool,
    pub status: PluginRuntimeStatus,
    pub match_reason: Option<String>,
    pub disabled_reason: Option<String>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginListResponse {
    pub environment: PluginEnvironment,
    pub plugins: Vec<PluginDescriptor>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginManifest {
    pub id: String,
    pub name: String,
    pub version: String,
    pub main: String,
    #[serde(default)]
    pub editor_window: bool,
    #[serde(default)]
    pub style: Option<String>,
    #[serde(default)]
    pub activation: Option<PluginActivationCondition>,
    #[serde(default)]
    pub permissions: Vec<String>,
    #[serde(default, rename = "unsafe")]
    pub unsafe_enabled: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", untagged)]
pub enum PluginActivationCondition {
    WorkspaceName {
        #[serde(rename = "workspaceName")]
        workspace_name: String,
    },
    WorkspacePathIncludes {
        #[serde(rename = "workspacePathIncludes")]
        workspace_path_includes: String,
    },
    Exists {
        exists: String,
    },
    All {
        all: Vec<PluginActivationCondition>,
    },
    Any {
        any: Vec<PluginActivationCondition>,
    },
}

pub fn plugin_paths(
    data_dir: &Path,
    workspace: Option<&PluginWorkspaceContext>,
) -> PluginEnvironment {
    let plugin_root = data_dir.join("plugins");
    let disable_flag_path = data_dir.join("disable-plugins.flag");
    let log_path = data_dir.join("logs").join("plugins.log");
    let project_plugin_root = workspace.map(|item| normalize_path(&project_plugins_dir(Path::new(&item.root_path))));
    PluginEnvironment {
        plugin_root: normalize_path(&plugin_root),
        project_plugin_root,
        disable_flag_path: normalize_path(&disable_flag_path),
        log_path: normalize_path(&log_path),
        all_disabled: false,
        disabled_reason: None,
    }
}

fn project_plugins_dir(workspace: &Path) -> PathBuf {
    workspace.join(".superhigh").join("plugins")
}

pub fn has_project_plugins(workspace: &Path) -> bool {
    fs::read_dir(project_plugins_dir(workspace)).is_ok_and(|entries| {
        entries.flatten().any(|entry| {
            entry.file_type().is_ok_and(|kind| kind.is_dir())
                && entry.path().join("plugin.json").is_file()
        })
    })
}

pub fn discover_plugins(
    data_dir: &Path,
    workspace: Option<&PluginWorkspaceContext>,
    disabled_plugin_ids: &[String],
    disabled_by_cli: bool,
) -> anyhow::Result<PluginListResponse> {
    let mut environment = plugin_paths(data_dir, workspace);
    let global_root = PathBuf::from(&environment.plugin_root);
    let disabled_by_flag = PathBuf::from(&environment.disable_flag_path).is_file();
    let global_disabled_reason = if disabled_by_cli {
        Some("--disable-plugins".to_string())
    } else if disabled_by_flag {
        Some("disable-plugins.flag".to_string())
    } else {
        None
    };
    environment.all_disabled = global_disabled_reason.is_some();
    environment.disabled_reason = global_disabled_reason.clone();

    let mut plugins = Vec::new();
    let mut seen_ids = std::collections::HashSet::new();

    // Project plugins load first and win on id conflicts with global plugins.
    if let Some(project_root) = environment
        .project_plugin_root
        .as_ref()
        .map(PathBuf::from)
        .filter(|root| root.is_dir())
    {
        for plugin in read_plugin_root(
            &project_root,
            PluginSource::Project,
            workspace,
            disabled_plugin_ids,
            global_disabled_reason.as_deref(),
        )? {
            seen_ids.insert(plugin.id.clone());
            plugins.push(plugin);
        }
    }

    for plugin in read_plugin_root(
        &global_root,
        PluginSource::Global,
        workspace,
        disabled_plugin_ids,
        global_disabled_reason.as_deref(),
    )? {
        if seen_ids.contains(&plugin.id) {
            continue;
        }
        plugins.push(plugin);
    }

    plugins.sort_by(|left, right| left.id.cmp(&right.id));
    Ok(PluginListResponse {
        environment,
        plugins,
    })
}

pub fn read_plugin_asset(
    data_dir: &Path,
    workspace: Option<&PluginWorkspaceContext>,
    plugin_id: &str,
    relative_path: &str,
) -> anyhow::Result<String> {
    let (roots, relative) = asset_locations(data_dir, workspace, plugin_id, relative_path)?;
    let mut last_error = anyhow!("plugin not found: {plugin_id}");
    for root in roots {
        match read_asset_from_root(&root, &relative, relative_path) {
            Ok(content) => return Ok(content),
            Err(error) => last_error = error,
        }
    }
    Err(last_error)
}

pub fn asset_locations(
    data_dir: &Path,
    workspace: Option<&PluginWorkspaceContext>,
    plugin_id: &str,
    relative_path: &str,
) -> anyhow::Result<(Vec<PathBuf>, PathBuf)> {
    plugin_id_segment(plugin_id)?;
    let relative = safe_relative_path(relative_path)?;
    let mut candidates = Vec::new();
    if let Some(workspace) = workspace {
        candidates.push(
            project_plugins_dir(Path::new(&workspace.root_path)).join(plugin_id),
        );
    }
    candidates.push(data_dir.join("plugins").join(plugin_id));
    Ok((candidates, relative))
}

fn read_plugin_root(
    root: &Path,
    source: PluginSource,
    workspace: Option<&PluginWorkspaceContext>,
    disabled_plugin_ids: &[String],
    global_disabled_reason: Option<&str>,
) -> anyhow::Result<Vec<PluginDescriptor>> {
    let entries = match fs::read_dir(root) {
        Ok(entries) => entries,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(error) => {
            return Err(error).with_context(|| format!("无法读取插件目录 {}", normalize_path(root)))
        }
    };
    let mut plugins = Vec::new();
    for entry in entries.flatten() {
        let Ok(file_type) = entry.file_type() else {
            continue;
        };
        if !file_type.is_dir() {
            continue;
        }
        plugins.push(read_plugin_folder(
            &entry.path(),
            source,
            workspace,
            disabled_plugin_ids,
            global_disabled_reason,
        ));
    }
    Ok(plugins)
}

fn read_asset_from_root(
    root: &Path,
    relative: &Path,
    relative_path: &str,
) -> anyhow::Result<String> {
    let path = root.join(relative);
    let canonical_root = root
        .canonicalize()
        .with_context(|| format!("plugin not found: {}", normalize_path(root)))?;
    let canonical_path = path
        .canonicalize()
        .with_context(|| format!("plugin asset not found: {relative_path}"))?;
    if !canonical_path.starts_with(&canonical_root) {
        return Err(anyhow!("plugin asset must stay inside plugin directory"));
    }
    fs::read_to_string(&canonical_path)
        .with_context(|| format!("failed to read {}", normalize_path(&canonical_path)))
}

fn read_plugin_folder(
    folder: &Path,
    source: PluginSource,
    workspace: Option<&PluginWorkspaceContext>,
    disabled_plugin_ids: &[String],
    global_disabled_reason: Option<&str>,
) -> PluginDescriptor {
    let fallback_id = folder
        .file_name()
        .map(|value| value.to_string_lossy().to_string())
        .unwrap_or_else(|| "unknown".to_string());
    let manifest_path = folder.join("plugin.json");
    let root_path = normalize_path(folder);

    let manifest = match fs::read_to_string(&manifest_path) {
        Ok(raw) => match serde_json::from_str::<PluginManifest>(&raw) {
            Ok(manifest) => match validate_manifest(folder, manifest) {
                Ok(manifest) => manifest,
                Err(error) => {
                    return manifest_error_descriptor(
                        &fallback_id,
                        &root_path,
                        source,
                        error.to_string(),
                    )
                }
            },
            Err(error) => {
                return manifest_error_descriptor(
                    &fallback_id,
                    &root_path,
                    source,
                    format!("invalid plugin.json: {error}"),
                )
            }
        },
        Err(error) => {
            return manifest_error_descriptor(
                &fallback_id,
                &root_path,
                source,
                format!("missing plugin.json: {error}"),
            )
        }
    };

    let main_relative = match safe_relative_path(&manifest.main) {
        Ok(path) => path,
        Err(error) => {
            return manifest_error_descriptor(&manifest.id, &root_path, source, error.to_string())
        }
    };
    let main_path = folder.join(&main_relative);
    if !contains_file(folder, &main_path) {
        return manifest_error_descriptor(
            &manifest.id,
            &root_path,
            source,
            format!(
                "main file missing or outside plugin directory: {}",
                manifest.main
            ),
        );
    }

    let style_relative = match &manifest.style {
        Some(style) => match safe_relative_path(style) {
            Ok(path) => Some(path),
            Err(error) => {
                return manifest_error_descriptor(
                    &manifest.id,
                    &root_path,
                    source,
                    error.to_string(),
                )
            }
        },
        None => None,
    };
    let style_path = style_relative.as_ref().map(|path| folder.join(path));
    if let Some(path) = &style_path {
        if !contains_file(folder, path) {
            return manifest_error_descriptor(
                &manifest.id,
                &root_path,
                source,
                format!(
                    "style file missing or outside plugin directory: {}",
                    manifest.style.clone().unwrap_or_default()
                ),
            );
        }
    }

    let mut descriptor = PluginDescriptor {
        id: manifest.id.clone(),
        name: manifest.name.clone(),
        version: manifest.version.clone(),
        root_path,
        main: manifest.main.clone(),
        main_path: normalize_path(&main_path),
        style: manifest.style.clone(),
        style_path: style_path.as_ref().map(|path| normalize_path(path)),
        source,
        editor_window: manifest.editor_window,
        permissions: if manifest.permissions.is_empty() {
            vec!["all".to_string()]
        } else {
            manifest.permissions.clone()
        },
        unsafe_enabled: manifest.unsafe_enabled,
        status: PluginRuntimeStatus::Matched,
        match_reason: None,
        disabled_reason: None,
        error: None,
    };

    if let Some(reason) = global_disabled_reason {
        descriptor.status = PluginRuntimeStatus::Disabled;
        descriptor.disabled_reason = Some(reason.to_string());
        return descriptor;
    }
    if disabled_plugin_ids.iter().any(|id| id == &descriptor.id) {
        descriptor.status = PluginRuntimeStatus::Disabled;
        descriptor.disabled_reason = Some("disabled in settings".to_string());
        return descriptor;
    }

    match evaluate_activation(manifest.activation.as_ref(), workspace, &descriptor.source) {
        ActivationResult::Matched(reason) => {
            descriptor.status = PluginRuntimeStatus::Matched;
            descriptor.match_reason = Some(reason);
        }
        ActivationResult::NotMatched(reason) => {
            descriptor.status = PluginRuntimeStatus::NotMatched;
            descriptor.match_reason = Some(reason);
        }
    }
    descriptor
}

fn manifest_error_descriptor(
    id: &str,
    root_path: &str,
    source: PluginSource,
    error: String,
) -> PluginDescriptor {
    PluginDescriptor {
        id: id.to_string(),
        name: id.to_string(),
        version: "0.0.0".to_string(),
        root_path: root_path.to_string(),
        main: String::new(),
        main_path: String::new(),
        style: None,
        style_path: None,
        source,
        editor_window: false,
        permissions: Vec::new(),
        unsafe_enabled: false,
        status: PluginRuntimeStatus::ManifestError,
        match_reason: None,
        disabled_reason: None,
        error: Some(error),
    }
}

fn validate_manifest(folder: &Path, manifest: PluginManifest) -> anyhow::Result<PluginManifest> {
    if manifest.id.trim().is_empty() {
        return Err(anyhow!("plugin id is required"));
    }
    validate_plugin_id(folder, &manifest.id)?;
    if manifest.name.trim().is_empty() {
        return Err(anyhow!("plugin name is required"));
    }
    if manifest.version.trim().is_empty() {
        return Err(anyhow!("plugin version is required"));
    }
    if manifest.main.trim().is_empty() {
        return Err(anyhow!("plugin main is required"));
    }
    Ok(manifest)
}

fn contains_file(folder: &Path, path: &Path) -> bool {
    folder.canonicalize().ok().is_some_and(|root| {
        path.canonicalize()
            .ok()
            .is_some_and(|path| path.starts_with(root) && path.is_file())
    })
}

fn plugin_id_segment(plugin_id: &str) -> anyhow::Result<&std::ffi::OsStr> {
    let plugin_id_path = Path::new(plugin_id);
    if plugin_id_path.is_absolute() {
        return Err(anyhow!("plugin id must not be an absolute path"));
    }
    let mut components = plugin_id_path.components();
    let Some(Component::Normal(component)) = components.next() else {
        return Err(anyhow!("plugin id must be a single path segment"));
    };
    if components.next().is_some() {
        return Err(anyhow!("plugin id must be a single path segment"));
    }
    Ok(component)
}

fn validate_plugin_id(folder: &Path, plugin_id: &str) -> anyhow::Result<()> {
    let component = plugin_id_segment(plugin_id)?;
    let folder_name = folder
        .file_name()
        .ok_or_else(|| anyhow!("plugin folder name is required"))?
        .to_string_lossy();
    if component != folder_name.as_ref() {
        return Err(anyhow!("plugin id must match plugin folder name"));
    }
    Ok(())
}

enum ActivationResult {
    Matched(String),
    NotMatched(String),
}

fn evaluate_activation(
    condition: Option<&PluginActivationCondition>,
    workspace: Option<&PluginWorkspaceContext>,
    source: &PluginSource,
) -> ActivationResult {
    // Project-local plugins default to active for the open workspace.
    if condition.is_none() {
        return match source {
            PluginSource::Project => {
                if workspace.is_some() {
                    ActivationResult::Matched("project plugin for current workspace".to_string())
                } else {
                    ActivationResult::NotMatched("no workspace is open".to_string())
                }
            }
            PluginSource::Global => {
                ActivationResult::Matched("no activation condition".to_string())
            }
        };
    }

    let Some(condition) = condition else {
        return ActivationResult::Matched("no activation condition".to_string());
    };
    let Some(workspace) = workspace else {
        return ActivationResult::NotMatched("no workspace is open".to_string());
    };
    if condition_matches(condition, workspace) {
        ActivationResult::Matched("activation matched current workspace".to_string())
    } else {
        ActivationResult::NotMatched("activation did not match current workspace".to_string())
    }
}

fn condition_matches(
    condition: &PluginActivationCondition,
    workspace: &PluginWorkspaceContext,
) -> bool {
    match condition {
        PluginActivationCondition::WorkspaceName { workspace_name } => {
            workspace.name.eq_ignore_ascii_case(workspace_name)
                || workspace.display_name.eq_ignore_ascii_case(workspace_name)
        }
        PluginActivationCondition::WorkspacePathIncludes {
            workspace_path_includes,
        } => workspace
            .root_path
            .to_lowercase()
            .contains(&workspace_path_includes.to_lowercase()),
        PluginActivationCondition::Exists { exists } => safe_relative_path(exists)
            .map(|relative| PathBuf::from(&workspace.root_path).join(relative).exists())
            .unwrap_or(false),
        PluginActivationCondition::All { all } => {
            all.iter().all(|item| condition_matches(item, workspace))
        }
        PluginActivationCondition::Any { any } => {
            any.iter().any(|item| condition_matches(item, workspace))
        }
    }
}

fn safe_relative_path(value: &str) -> anyhow::Result<PathBuf> {
    let path = PathBuf::from(value);
    if path.is_absolute() {
        return Err(anyhow!("plugin relative path must not be absolute"));
    }
    for component in path.components() {
        if matches!(
            component,
            Component::ParentDir | Component::RootDir | Component::Prefix(_)
        ) {
            return Err(anyhow!(
                "plugin relative path must stay inside plugin directory"
            ));
        }
    }
    Ok(path)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn write_plugin(root: &Path, id: &str, manifest: &str) {
        let dir = root.join(id);
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("plugin.json"), manifest).unwrap();
        fs::write(
            dir.join("main.js"),
            "export default function activate() {}\n",
        )
        .unwrap();
        fs::write(dir.join("style.css"), "body {}\n").unwrap();
    }

    fn workspace(root: &Path) -> PluginWorkspaceContext {
        PluginWorkspaceContext {
            name: "示例项目目录名服务端".to_string(),
            display_name: "示例项目目录名服务端".to_string(),
            root_path: root.to_string_lossy().replace('\\', "/"),
        }
    }

    #[test]
    fn discovery_preserves_missing_plugin_roots() {
        let temp = tempfile::tempdir().unwrap();
        let project = temp.path().join("project");
        fs::create_dir(&project).unwrap();
        let items = discover_plugins(temp.path(), Some(&workspace(&project)), &[], false).unwrap();
        assert!(items.plugins.is_empty());
        assert!(!temp.path().join("plugins").exists());
        assert!(!temp.path().join("logs").exists());
        assert!(!project.join(".superhigh").exists());
    }

    #[test]
    fn discovers_matching_plugin_by_workspace_name_and_exists() {
        let temp = tempfile::tempdir().unwrap();
        let project = temp.path().join("示例项目目录名服务端");
        fs::create_dir_all(project.join("SuperCore源码")).unwrap();
        fs::write(project.join("AGENTS.md"), "# rules\n").unwrap();
        write_plugin(
            &temp.path().join("plugins"),
            "horizon-tools",
            r#"{
              "id":"horizon-tools",
              "name":"示例项目目录名工具",
              "version":"0.1.0",
              "main":"main.js",
              "style":"style.css",
              "activation":{"all":[{"workspaceName":"示例项目目录名服务端"},{"exists":"SuperCore源码"}]},
              "permissions":["all"],
              "unsafe":true
            }"#,
        );
        let response =
            discover_plugins(temp.path(), Some(&workspace(&project)), &[], false).unwrap();
        assert_eq!(response.plugins.len(), 1);
        let plugin = &response.plugins[0];
        assert_eq!(plugin.status, PluginRuntimeStatus::Matched);
        assert_eq!(plugin.source, PluginSource::Global);
        assert_eq!(plugin.permissions, vec!["all"]);
        assert!(plugin.unsafe_enabled);
    }

    #[test]
    fn marks_unmatched_when_workspace_missing() {
        let temp = tempfile::tempdir().unwrap();
        write_plugin(
            &temp.path().join("plugins"),
            "horizon-tools",
            r#"{"id":"horizon-tools","name":"示例项目目录名工具","version":"0.1.0","main":"main.js","activation":{"exists":"AGENTS.md"}}"#,
        );
        let response = discover_plugins(temp.path(), None, &[], false).unwrap();
        assert_eq!(response.plugins[0].status, PluginRuntimeStatus::NotMatched);
    }

    #[test]
    fn disables_all_plugins_when_cli_flag_set() {
        let temp = tempfile::tempdir().unwrap();
        write_plugin(
            &temp.path().join("plugins"),
            "horizon-tools",
            r#"{"id":"horizon-tools","name":"示例项目目录名工具","version":"0.1.0","main":"main.js"}"#,
        );
        let response = discover_plugins(temp.path(), None, &[], true).unwrap();
        assert!(response.environment.all_disabled);
        assert_eq!(response.plugins[0].status, PluginRuntimeStatus::Disabled);
    }

    #[test]
    fn disables_all_plugins_when_flag_file_exists() {
        let temp = tempfile::tempdir().unwrap();
        write_plugin(
            &temp.path().join("plugins"),
            "horizon-tools",
            r#"{"id":"horizon-tools","name":"示例项目目录名工具","version":"0.1.0","main":"main.js"}"#,
        );
        fs::write(temp.path().join("disable-plugins.flag"), "1").unwrap();
        let response = discover_plugins(temp.path(), None, &[], false).unwrap();
        assert!(response.environment.all_disabled);
        assert_eq!(response.plugins[0].status, PluginRuntimeStatus::Disabled);
    }

    #[test]
    fn disables_selected_plugin_ids() {
        let temp = tempfile::tempdir().unwrap();
        write_plugin(
            &temp.path().join("plugins"),
            "horizon-tools",
            r#"{"id":"horizon-tools","name":"示例项目目录名工具","version":"0.1.0","main":"main.js"}"#,
        );
        let response =
            discover_plugins(temp.path(), None, &["horizon-tools".to_string()], false).unwrap();
        assert_eq!(response.plugins[0].status, PluginRuntimeStatus::Disabled);
    }

    #[test]
    fn reports_manifest_errors_without_stopping_other_plugins() {
        let temp = tempfile::tempdir().unwrap();
        write_plugin(
            &temp.path().join("plugins"),
            "good",
            r#"{"id":"good","name":"Good","version":"1.0.0","main":"main.js"}"#,
        );
        let bad = temp.path().join("plugins").join("bad");
        fs::create_dir_all(&bad).unwrap();
        fs::write(bad.join("plugin.json"), "{not-json").unwrap();
        let response = discover_plugins(temp.path(), None, &[], false).unwrap();
        assert!(response
            .plugins
            .iter()
            .any(|item| item.status == PluginRuntimeStatus::ManifestError));
        assert!(response
            .plugins
            .iter()
            .any(|item| item.id == "good" && item.status == PluginRuntimeStatus::Matched));
    }

    #[test]
    fn loads_project_local_plugins_and_prefers_them_over_global() {
        let temp = tempfile::tempdir().unwrap();
        let project = temp.path().join("示例项目服务端");
        let project_plugins = project.join(".superhigh").join("plugins");
        fs::create_dir_all(&project_plugins).unwrap();
        write_plugin(
            &temp.path().join("plugins"),
            "shared-tools",
            r#"{"id":"shared-tools","name":"Global Shared","version":"1.0.0","main":"main.js"}"#,
        );
        write_plugin(
            &project_plugins,
            "shared-tools",
            r#"{"id":"shared-tools","name":"Project Shared","version":"2.0.0","main":"main.js"}"#,
        );
        write_plugin(
            &project_plugins,
            "tide-tools",
            r#"{"id":"tide-tools","name":"示例项目工具","version":"0.1.0","main":"main.js"}"#,
        );

        let response =
            discover_plugins(temp.path(), Some(&workspace(&project)), &[], false).unwrap();
        assert_eq!(response.plugins.len(), 2);
        let shared = response
            .plugins
            .iter()
            .find(|item| item.id == "shared-tools")
            .unwrap();
        assert_eq!(shared.source, PluginSource::Project);
        assert_eq!(shared.name, "Project Shared");
        assert_eq!(shared.version, "2.0.0");
        let tide = response
            .plugins
            .iter()
            .find(|item| item.id == "tide-tools")
            .unwrap();
        assert_eq!(tide.source, PluginSource::Project);
        assert_eq!(tide.status, PluginRuntimeStatus::Matched);
        assert!(response
            .environment
            .project_plugin_root
            .as_ref()
            .unwrap()
            .contains(".superhigh"));
    }

    #[test]
    fn rejects_plugin_id_mismatch() {
        let temp = tempfile::tempdir().unwrap();
        let dir = temp.path().join("plugins").join("folder-id");
        fs::create_dir_all(&dir).unwrap();
        fs::write(
            dir.join("plugin.json"),
            r#"{"id":"other-id","name":"X","version":"1.0.0","main":"main.js"}"#,
        )
        .unwrap();
        fs::write(
            dir.join("main.js"),
            "export default function activate() {}\n",
        )
        .unwrap();
        let response = discover_plugins(temp.path(), None, &[], false).unwrap();
        assert_eq!(
            response.plugins[0].status,
            PluginRuntimeStatus::ManifestError
        );
    }

    #[test]
    fn reads_project_plugin_assets() {
        let temp = tempfile::tempdir().unwrap();
        let project = temp.path().join("project");
        let plugins = project.join(".superhigh").join("plugins");
        write_plugin(
            &plugins,
            "tide-tools",
            r#"{"id":"tide-tools","name":"潮汐","version":"0.1.0","main":"main.js"}"#,
        );
        let content = read_plugin_asset(
            temp.path(),
            Some(&workspace(&project)),
            "tide-tools",
            "main.js",
        )
        .unwrap();
        assert!(content.contains("activate"));
    }
}
