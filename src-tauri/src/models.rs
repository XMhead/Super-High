use serde::{Deserialize, Serialize};
use superhigh_desktop_status::channel::{ChannelConfig, ChannelProviderKind};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecentProject {
    pub path: String,
    pub name: String,
    pub last_opened_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Workspace {
    pub id: String,
    pub name: String,
    pub display_name: String,
    pub root_path: String,
    pub opened_at: String,
}

pub use superhigh_workspace_fs::{DirectoryListing, FileEntryType};

pub use superhigh_workspace_fs::FileOperationResult;

pub use superhigh_workspace_search::{ProjectSearchOptions, ProjectSearchResult, TextSearchMatch};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceFilesChangedEvent {
    pub root_path: String,
    pub changed_paths: Vec<String>,
    pub affected_directories: Vec<String>,
    pub kind: String,
    pub sequence: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceWatchTarget {
    pub root_path: String,
    pub directories: Vec<String>,
    #[serde(default)]
    pub file_watch: Vec<WorkspaceFileWatch>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceFileWatch {
    pub path: String,
    pub kind: String,
    #[serde(default)]
    pub recursive: bool,
    #[serde(default)]
    pub extensions: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ProjectInstructionFileKind {
    Agents,
    Claude,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectInstructionFileStatus {
    pub kind: ProjectInstructionFileKind,
    pub file_name: String,
    pub file_path: String,
    pub exists: bool,
    pub size_bytes: u64,
    pub line_count: usize,
    pub modified: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectInstructionFiles {
    pub project_path: String,
    pub files: Vec<ProjectInstructionFileStatus>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectInstructionMigrationResult {
    pub source_kind: ProjectInstructionFileKind,
    pub target_kind: ProjectInstructionFileKind,
    pub source_path: String,
    pub target_path: String,
    pub copied: bool,
    pub skipped: bool,
    pub overwritten: bool,
    pub backup_path: Option<String>,
    pub bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QuickPhrase {
    pub id: String,
    pub title: String,
    pub text: String,
    pub created_at: String,
}

pub use superhigh_memos::{MemoCursor, MemoPage, MemoRecord};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PanelLayout {
    #[serde(default = "default_conversation_width")]
    pub conversation_width: f64,
    #[serde(default = "default_explorer_width")]
    pub explorer_width: f64,
    #[serde(default = "default_preview_width")]
    pub preview_width: f64,
    #[serde(default = "default_terminal_height")]
    pub terminal_height: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MemoWindowFrame {
    #[serde(default)]
    pub left: Option<f64>,
    #[serde(default)]
    pub top: Option<f64>,
    #[serde(default = "default_memo_window_width")]
    pub width: f64,
    #[serde(default = "default_memo_window_height")]
    pub height: f64,
}

impl Default for MemoWindowFrame {
    fn default() -> Self {
        Self {
            left: None,
            top: None,
            width: default_memo_window_width(),
            height: default_memo_window_height(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    #[serde(default)]
    pub search_sort_mode: String,
    #[serde(default)]
    pub file_open_counts_by_workspace: std::collections::HashMap<String, std::collections::HashMap<String, u64>>,
    #[serde(default = "default_theme_id")]
    pub theme_id: String,
    #[serde(default = "default_font_style_id")]
    pub font_style_id: String,
    #[serde(default)]
    pub custom_fonts: Vec<serde_json::Value>,
    #[serde(default)]
    pub custom_font_styles: Vec<serde_json::Value>,
    #[serde(default)]
    pub custom_themes: Vec<serde_json::Value>,
    #[serde(default = "default_hidden_cli_provider_ids")]
    pub hidden_cli_provider_ids: Vec<String>,
    #[serde(default)]
    pub disabled_plugin_ids: Vec<String>,
    #[serde(default)]
    pub hidden_project_paths: Vec<String>,
    #[serde(default)]
    pub project_nicknames: std::collections::HashMap<String, String>,
    #[serde(default)]
    pub project_categories: std::collections::HashMap<String, String>,
    #[serde(default)]
    pub quick_phrases: Vec<QuickPhrase>,
    #[serde(default)]
    pub multi_terminal_mode: bool,
    /// `chat` renders CLI sessions as a conversation; anything else keeps the terminal.
    #[serde(default)]
    pub cli_view_mode: String,
    #[serde(default = "default_cli_chat_detail")]
    pub cli_chat_detail: String,
    #[serde(default = "default_project_layout_mode")]
    pub project_layout_mode: String,
    #[serde(default = "default_panel_visible")]
    pub conversation_sidebar_visible: bool,
    #[serde(default = "default_panel_visible")]
    pub activity_bar_visible: bool,
    #[serde(default = "default_panel_visible")]
    pub explorer_visible: bool,
    #[serde(default)]
    pub external_cmd_maximized: bool,
    #[serde(default = "default_scroll_speed_percent")]
    pub scroll_speed_percent: u16,
    #[serde(default)]
    pub render_color_codes: bool,
    #[serde(default)]
    pub markdown_heading_colors: MarkdownHeadingColors,
    #[serde(default = "default_panel_visible")]
    pub markdown_heading_colors_enabled: bool,
    #[serde(default = "default_panel_visible")]
    pub markdown_preview_enabled: bool,
    #[serde(default = "default_panel_visible")]
    pub delimited_preview_enabled: bool,
    #[serde(default)]
    pub yaml_preview_enabled: bool,
    #[serde(default)]
    pub yaml_key_value_panel_enabled: bool,
    #[serde(default)]
    pub yaml_key_value_codex_colors: bool,
    #[serde(default)]
    pub pet_auto_expand: bool,
    #[serde(default = "default_html_preview_enabled")]
    pub html_preview_enabled: bool,
    #[serde(default = "default_auto_save")]
    pub auto_save: String,
    #[serde(default = "default_auto_save_delay")]
    pub auto_save_delay: u64,
    #[serde(default = "default_skill_scope_order")]
    pub skill_scope_order: String,
    #[serde(default)]
    pub panel_layout: PanelLayout,
    #[serde(default)]
    pub mobile_host: MobileHostConfig,
    #[serde(default)]
    pub memo_window_frame: MemoWindowFrame,
    #[serde(default)]
    pub memo_last_category: String,
    #[serde(default)]
    pub memo_last_selected_id: String,
    #[serde(default)]
    pub script_tool_selections: std::collections::HashMap<String, ScriptToolSelection>,
    #[serde(default, deserialize_with = "deserialize_supported_channels")]
    pub channels: Vec<ChannelConfig>,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            search_sort_mode: "default".into(),
            file_open_counts_by_workspace: std::collections::HashMap::new(),
            theme_id: default_theme_id(),
            font_style_id: default_font_style_id(),
            custom_fonts: Vec::new(),
            custom_font_styles: Vec::new(),
            custom_themes: Vec::new(),
            hidden_cli_provider_ids: default_hidden_cli_provider_ids(),
            disabled_plugin_ids: Vec::new(),
            hidden_project_paths: Vec::new(),
            project_nicknames: std::collections::HashMap::new(),
            project_categories: std::collections::HashMap::new(),
            quick_phrases: Vec::new(),
            multi_terminal_mode: false,
            cli_view_mode: String::new(),
            cli_chat_detail: default_cli_chat_detail(),
            project_layout_mode: default_project_layout_mode(),
            conversation_sidebar_visible: true,
            activity_bar_visible: true,
            explorer_visible: true,
            external_cmd_maximized: false,
            scroll_speed_percent: default_scroll_speed_percent(),
            render_color_codes: false,
            markdown_heading_colors: MarkdownHeadingColors::default(),
            markdown_heading_colors_enabled: true,
            markdown_preview_enabled: true,
            delimited_preview_enabled: true,
            yaml_preview_enabled: false,
            yaml_key_value_panel_enabled: false,
            yaml_key_value_codex_colors: false,
            pet_auto_expand: false,
            html_preview_enabled: default_html_preview_enabled(),
            auto_save: default_auto_save(),
            auto_save_delay: default_auto_save_delay(),
            skill_scope_order: default_skill_scope_order(),
            panel_layout: PanelLayout {
                conversation_width: default_conversation_width(),
                explorer_width: default_explorer_width(),
                preview_width: default_preview_width(),
                terminal_height: default_terminal_height(),
            },
            mobile_host: MobileHostConfig::default(),
            memo_window_frame: MemoWindowFrame::default(),
            memo_last_category: String::new(),
            memo_last_selected_id: String::new(),
            script_tool_selections: std::collections::HashMap::new(),
            channels: Vec::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScriptToolSelection {
    pub filter: String,
    pub tool_id: String,
}

/// Markdown 渲染标题色，统一为 #RRGGBBAA；缺失级别回退默认。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct MarkdownHeadingColors {
    pub h1: String,
    pub h2: String,
    pub h3: String,
    pub h4: String,
    pub h5: String,
    pub h6: String,
}

impl Default for MarkdownHeadingColors {
    fn default() -> Self {
        let [h1, h2, h3, h4, h5, h6] = crate::cli_appearance::DEFAULT_HEADING_COLORS.map(|(_, color)| color.to_string());
        Self { h1, h2, h3, h4, h5, h6 }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MobileHostConfig {
    #[serde(default = "default_mobile_host_port")]
    pub port: u16,
    #[serde(default)]
    pub token: String,
}

impl Default for MobileHostConfig {
    fn default() -> Self {
        Self {
            port: default_mobile_host_port(),
            token: String::new(),
        }
    }
}

fn default_mobile_host_port() -> u16 {
    10320
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MobileHostStatus {
    pub running: bool,
    pub bind: String,
    pub port: u16,
    pub token: String,
    pub urls: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MobileHostApiStatus {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub apk_update: Option<crate::mobile_apk::ApkInfo>,
    pub theme_id: String,
    pub font_style_id: String,
    pub hidden_cli_provider_ids: Vec<String>,
    pub markdown_heading_colors: MarkdownHeadingColors,
    pub markdown_heading_colors_enabled: bool,
    pub status: String,
    pub app_name: String,
    pub server_time: u64,
    pub recent_project_count: usize,
    pub active_project_path: Option<String>,
    pub view_state: MobileViewState,
    pub workspace_hosts: Vec<MobileWorkspaceHost>,
    pub version: String,
}

#[derive(Debug, Default, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MobileViewState {
    pub file_path: Option<String>,
    pub html_preview_enabled: bool,
    pub revision: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MobileWorkspaceHost {
    pub path: String,
    pub port: u16,
}

impl Default for PanelLayout {
    fn default() -> Self {
        Self {
            conversation_width: default_conversation_width(),
            explorer_width: default_explorer_width(),
            preview_width: default_preview_width(),
            terminal_height: default_terminal_height(),
        }
    }
}

fn default_hidden_cli_provider_ids() -> Vec<String> {
    Vec::new()
}

fn default_theme_id() -> String {
    "dark".to_string()
}

fn default_font_style_id() -> String {
    "anthropic".to_string()
}

fn default_cli_chat_detail() -> String {
    "all".into()
}

fn default_project_layout_mode() -> String {
    "default".to_string()
}

fn default_panel_visible() -> bool {
    true
}

fn default_scroll_speed_percent() -> u16 {
    100
}

fn default_html_preview_enabled() -> bool {
    true
}

fn default_auto_save() -> String {
    "off".to_string()
}

fn default_auto_save_delay() -> u64 {
    1000
}

fn default_skill_scope_order() -> String {
    "globalLast".to_string()
}

fn default_conversation_width() -> f64 {
    520.0
}

fn default_explorer_width() -> f64 {
    240.0
}

fn default_preview_width() -> f64 {
    520.0
}

fn default_terminal_height() -> f64 {
    250.0
}

fn default_memo_window_width() -> f64 {
    960.0
}

fn default_memo_window_height() -> f64 {
    680.0
}

pub use superhigh_agent_host_client::CliProviderEnvironment;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppStorageInfo {
    pub data_dir: String,
    pub database_path: String,
    pub database_size_bytes: u64,
    pub super_high_root: String,
    pub global_library_root: String,
    pub global_plugins_dir: String,
    pub plugin_log_path: String,
    pub plugin_disable_flag_path: String,
}

pub use superhigh_agent_host_client::{TerminalBufferSnapshot, TerminalSessionDto, TerminalSizeMark};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TerminalOutputEvent {
    pub session_id: String,
    pub chunk: String,
    pub start_byte: u64,
    pub end_byte: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeCliTranscript {
    pub provider: String,
    /// Codex SessionMeta.id: the conversation/thread identity also encoded in normal rollout filenames.
    pub native_thread_id: String,
    pub source_path: String,
    /// A bounded, selected evidence view; never a raw copy of the entire rollout.
    pub transcript: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CliNativeConversationSummary {
    pub id: String,
    pub provider_kind: String,
    pub native_session_id: Option<String>,
    pub title: String,
    pub summary: String,
    pub cwd: String,
    pub created_at: String,
    pub updated_at: String,
    pub message_count: u32,
    pub source_path: String,
    pub resume_supported: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CliNativeConversationMessage {
    pub id: String,
    pub role: String,
    pub content: String,
    pub timestamp: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CliNativeConversationDetail {
    #[serde(flatten)]
    pub summary: CliNativeConversationSummary,
    pub messages: Vec<CliNativeConversationMessage>,
}

pub use superhigh_agent_host_client::prompt_history::Entry as CliHistoryMessage;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CliHistoryPath {
    pub path: String,
    pub count: u32,
    pub last_index: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CliHistorySnapshot {
    pub messages: Vec<CliHistoryMessage>,
    pub paths: Vec<CliHistoryPath>,
    pub scanned_files: u32,
    pub indexed_files: u32,
    pub indexed_messages: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TerminalExitEvent {
    pub session_id: String,
    pub exit_code: Option<i32>,
}

pub use superhigh_workspace_extensions::plugins::{PluginListResponse, PluginWorkspaceContext};

pub use superhigh_workspace_extensions::plugin_shell::{PluginShellExecRequest, PluginShellExecResult};

fn deserialize_supported_channels<'de, D>(deserializer: D) -> Result<Vec<ChannelConfig>, D::Error>
where
    D: serde::Deserializer<'de>,
{
    let values = Vec::<serde_json::Value>::deserialize(deserializer)?;
    values
        .into_iter()
        .filter(|value| {
            value.get("provider").is_none_or(|provider| {
                serde_json::from_value::<ChannelProviderKind>(provider.clone()).is_ok()
            })
        })
        .map(|value| serde_json::from_value(value).map_err(serde::de::Error::custom))
        .collect()
}

#[cfg(test)]
mod settings_tests {
    use super::AppSettings;

    #[test]
    fn script_tool_selection_defaults_empty_and_preserves_other_settings() {
        let mut value = serde_json::to_value(AppSettings::default()).unwrap();
        value.as_object_mut().unwrap().remove("scriptToolSelections");
        value["themeId"] = serde_json::json!("custom-theme");
        let initial: AppSettings = serde_json::from_value(value).unwrap();
        assert!(initial.script_tool_selections.is_empty());
        let mut value = serde_json::to_value(initial).unwrap();
        value["scriptToolSelections"] = serde_json::json!({"d:/project":{"filter":"global","toolId":"tool-a"}});
        let settings: AppSettings = serde_json::from_value(value).unwrap();
        let restored: AppSettings = serde_json::from_str(&serde_json::to_string(&settings).unwrap()).unwrap();
        assert_eq!(restored.script_tool_selections["d:/project"].tool_id, "tool-a");
        assert_eq!(restored.script_tool_selections["d:/project"].filter, "global");
        assert_eq!(restored.theme_id, "custom-theme");
    }

    #[test]
    fn scroll_speed_defaults_for_old_settings_and_preserves_other_preferences() {
        let mut value = serde_json::to_value(AppSettings::default()).unwrap();
        value.as_object_mut().unwrap().remove("scrollSpeedPercent");
        value["themeId"] = serde_json::json!("custom-theme");
        let mut settings: AppSettings = serde_json::from_value(value).unwrap();
        assert_eq!(settings.scroll_speed_percent, 100);
        for percent in [100, 125, 150, 175, 200, 225, 250] {
            settings.scroll_speed_percent = percent;
            settings = serde_json::from_str(&serde_json::to_string(&settings).unwrap()).unwrap();
            assert_eq!(settings.scroll_speed_percent, percent);
            assert_eq!(settings.theme_id, "custom-theme");
        }
    }

    #[test]
    fn external_cmd_maximized_defaults_off_and_survives_settings_round_trip() {
        let mut value = serde_json::to_value(AppSettings::default()).unwrap();
        value.as_object_mut().unwrap().remove("externalCmdMaximized");
        let mut settings: AppSettings = serde_json::from_value(value).unwrap();
        assert!(!settings.external_cmd_maximized);
        for maximized in [true, false] {
            settings.external_cmd_maximized = maximized;
            settings = serde_json::from_str(&serde_json::to_string(&settings).unwrap()).unwrap();
            assert_eq!(settings.external_cmd_maximized, maximized);
        }
    }

    #[test]
    fn obsolete_channel_does_not_discard_supported_channels_or_settings() {
        let mut value = serde_json::to_value(AppSettings::default()).unwrap();
        value["themeId"] = serde_json::json!("custom-theme");
        value["channels"] = serde_json::json!([
            { "provider": "removed-provider" },
            {
                "id": "valid", "name": "Codex", "provider": "codex",
                "websiteUrl": "", "baseUrl": "https://example.com/v1", "apiKey": "", "model": ""
            }
        ]);
        let settings: AppSettings = serde_json::from_value(value).unwrap();
        assert_eq!(settings.theme_id, "custom-theme");
        assert_eq!(settings.channels.len(), 1);
        assert_eq!(settings.channels[0].id, "valid");
    }
}
