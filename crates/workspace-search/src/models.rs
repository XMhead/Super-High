use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectFileMatch {
    pub path: String,
    pub relative_path: String,
    pub name: String,
    pub modified: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TextSearchMatch {
    pub path: String,
    pub relative_path: String,
    pub line_number: usize,
    pub column: usize,
    pub preview: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectSearchResult {
    pub files: Vec<ProjectFileMatch>,
    pub text_matches: Vec<TextSearchMatch>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectSearchBuffer {
    pub path: String,
    pub content: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectSearchOptions {
    #[serde(default)]
    pub sort_mode: String,
    #[serde(default)]
    pub open_counts: std::collections::HashMap<String, u64>,
    #[serde(default = "default_project_search_include_text")]
    pub include_text: bool,
    #[serde(default = "default_project_search_include_text")]
    pub include_files: bool,
    #[serde(default)]
    pub buffers: Vec<ProjectSearchBuffer>,
    #[serde(default)]
    pub file_name_only: bool,
    /// Preserve the complete matching line for consumers that validate JS regexes.
    #[serde(default)]
    pub full_content_lines: bool,
    #[serde(default)]
    pub content_regex: bool,
    #[serde(default)]
    pub preserve_whitespace: bool,
    #[serde(default)]
    pub case_sensitive: bool,
    #[serde(default)]
    pub whole_word: bool,
    #[serde(default)]
    pub include_filter: String,
    #[serde(default = "default_project_search_limit")]
    pub limit: usize,
}

impl Default for ProjectSearchOptions {
    fn default() -> Self {
        Self {
            sort_mode: String::new(),
            open_counts: std::collections::HashMap::new(),
            include_text: default_project_search_include_text(),
            include_files: true,
            buffers: Vec::new(),
            file_name_only: false,
            full_content_lines: false,
            content_regex: false,
            preserve_whitespace: false,
            case_sensitive: false,
            whole_word: false,
            include_filter: String::new(),
            limit: default_project_search_limit(),
        }
    }
}

fn default_project_search_include_text() -> bool {
    true
}

fn default_project_search_limit() -> usize {
    80
}
