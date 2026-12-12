use std::{
    env,
    path::{Component, Path, PathBuf},
};

/// A native skill installation directory. Shared locations have a single entry.
#[derive(Debug, Clone)]
pub struct SkillAgentPath {
    pub id: &'static str,
    pub label: &'static str,
    pub scope: &'static str,
    pub path: PathBuf,
}

fn env_dir(key: &str) -> Option<PathBuf> {
    env::var_os(key)
        .filter(|value| !value.is_empty())
        .map(PathBuf::from)
}

fn config_dir(home: &Path, key: &str, default: &str) -> PathBuf {
    env_dir(key).unwrap_or_else(|| home.join(default))
}

// cc-switch v4.0.44: src-tauri/src/omp_config.rs. OMP can inherit a
// PI_PROFILE from its parent while explicitly requesting the default profile.
fn omp_agent_dir(home: &Path) -> Option<PathBuf> {
    let config = env_dir("PI_CONFIG_DIR").unwrap_or_else(|| ".omp".into());
    let root = home.join(config);
    let inherited = env::var("PI_PROFILE").ok();
    let selected = env::var("OMP_PROFILE").ok().or_else(|| inherited.clone());
    let profile_dir = |profile: &str| root.join("profiles").join(profile).join("agent");
    if let Some(name) = selected
        .as_deref()
        .map(str::trim)
        .filter(|n| !n.is_empty() && *n != "default")
    {
        return (Path::new(name).components().count() == 1
            && matches!(
                Path::new(name).components().next(),
                Some(Component::Normal(_))
            ))
        .then(|| profile_dir(name));
    }
    let inherited_dir = inherited.as_deref().map(profile_dir);
    Some(
        env_dir("PI_CODING_AGENT_DIR")
            .filter(|path| Some(path) != inherited_dir.as_ref())
            .unwrap_or_else(|| root.join("agent")),
    )
}

/// Native global roots track cc-switch v4.0.44/services/skill.rs and each
/// agent's environment. Only directory-based agents belong in this catalog.
fn global_paths(home: &Path) -> Vec<SkillAgentPath> {
    let mut entries = Vec::new();
    let mut add = |id, label, config: PathBuf| {
        entries.push(SkillAgentPath {
            id,
            label,
            scope: "global",
            path: config.join("skills"),
        });
    };
    add("agents", "Agent Skills（共享）", home.join(".agents"));
    add("codex", "Codex", config_dir(home, "CODEX_HOME", ".codex"));
    add(
        "claude",
        "Claude Code",
        config_dir(home, "CLAUDE_CONFIG_DIR", ".claude"),
    );
    add("cursor", "Cursor", home.join(".cursor"));
    add(
        "codebuddy",
        "CodeBuddy Code",
        config_dir(home, "CODEBUDDY_CONFIG_DIR", ".codebuddy"),
    );
    add("gemini", "Gemini CLI", home.join(".gemini"));
    add("grok", "Grok Build", home.join(".grok"));
    let xdg = config_dir(home, "XDG_CONFIG_HOME", ".config");
    add("opencode", "OpenCode", xdg.join("opencode"));
    if let Some(custom) = env_dir("OPENCODE_CONFIG_DIR").filter(|p| *p != xdg.join("opencode")) {
        add("opencode-custom", "OpenCode（自定义目录）", custom);
    }
    add(
        "dsh",
        "DeepSeek Harness",
        config_dir(home, "DSH_HOME", ".dsh"),
    );
    add(
        "kimi",
        "Kimi Code",
        config_dir(home, "KIMI_CODE_HOME", ".kimi-code"),
    );
    add(
        "copilot",
        "GitHub Copilot CLI",
        config_dir(home, "COPILOT_HOME", ".copilot"),
    );
    add(
        "pi",
        "Pi",
        config_dir(home, "PI_CODING_AGENT_DIR", ".pi/agent"),
    );
    if let Some(dir) = omp_agent_dir(home) {
        add("omp", "Oh My Pi", dir);
    }
    add("agy", "Antigravity CLI", home.join(".gemini/config"));
    add(
        "agy-cli",
        "Antigravity CLI（终端专用）",
        home.join(".gemini/antigravity-cli"),
    );
    add(
        "openclaw",
        "OpenClaw",
        config_dir(home, "OPENCLAW_STATE_DIR", ".openclaw"),
    );
    let hermes = env_dir("HERMES_HOME").unwrap_or_else(|| {
        if cfg!(windows) {
            config_dir(home, "LOCALAPPDATA", "AppData/Local").join("hermes")
        } else {
            home.join(".hermes")
        }
    });
    add("hermes", "Hermes Agent", hermes);
    add(
        "mcode",
        "MiniMax Code",
        env_dir("MINIMAX_DATA_DIR")
            .unwrap_or_else(|| config_dir(home, "MAVIS_DATA_DIR", ".minimax")),
    );
    add(
        "workbuddy",
        "WorkBuddy",
        config_dir(home, "WORKBUDDY_CONFIG_DIR", ".workbuddy"),
    );
    add("zcode", "ZCode", home.join(".zcode"));
    entries
}

pub(crate) fn project_paths(project: &Path) -> Vec<SkillAgentPath> {
    // https://moonshotai.github.io/kimi-code/en/customization/skills
    let git_root = project.ancestors().find(|dir| dir.join(".git").exists());
    // These are the project discovery roots; many differ from the global dot-directory.
    // https://docs.github.com/en/copilot/how-tos/copilot-cli/customize-copilot/add-skills
    // https://antigravity.google/docs/skills?app=cli
    // https://docs.openclaw.ai/skills
    [
        (
            "codex",
            "Codex / Antigravity / WorkBuddy（共享）",
            ".agents/skills",
        ),
        ("claude", "Claude Code", ".claude/skills"),
        ("cursor", "Cursor", ".cursor/skills"),
        ("codebuddy", "CodeBuddy Code", ".codebuddy/skills"),
        ("gemini", "Gemini CLI", ".gemini/skills"),
        ("grok", "Grok Build", ".grok/skills"),
        ("opencode", "OpenCode", ".opencode/skills"),
        ("dsh", "DeepSeek Harness", ".dsh/skills"),
        ("kimi", "Kimi Code", ".kimi-code/skills"),
        ("hermes", "Hermes Agent（受信任的仓库）", ".hermes/skills"),
        ("copilot", "GitHub Copilot CLI", ".github/skills"),
        ("pi", "Pi", ".pi/skills"),
        ("omp", "Oh My Pi", ".omp/skills"),
        ("openclaw", "OpenClaw（Agent 工作区）", "skills"),
        ("mcode", "MiniMax Code", ".minimax/skills"),
        ("zcode", "ZCode", ".zcode/skills"),
    ]
    .into_iter()
    .filter_map(|(id, label, relative)| {
        let root = match id {
            "kimi" | "copilot" => git_root.unwrap_or(project),
            "hermes" => git_root?,
            _ => project,
        };
        Some(SkillAgentPath {
            id,
            label,
            scope: "project",
            path: root.join(relative),
        })
    })
    .collect()
}

pub fn skill_agent_paths(home: &Path, project: Option<&Path>) -> Vec<SkillAgentPath> {
    let mut paths = project.map(project_paths).unwrap_or_default();
    paths.extend(global_paths(home));
    paths
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn repo_scoped_targets_resolve_from_subdirectories() {
        let temp = tempfile::tempdir().unwrap();
        assert!(project_paths(temp.path()).iter().all(|p| p.id != "hermes"));
        std::fs::create_dir(temp.path().join(".git")).unwrap();
        let nested = temp.path().join("nested");
        let targets = project_paths(&nested);
        let target = |id| &targets.iter().find(|entry| entry.id == id).unwrap().path;
        assert_eq!(target("hermes"), &temp.path().join(".hermes/skills"));
        assert_eq!(target("kimi"), &temp.path().join(".kimi-code/skills"));
        assert_eq!(target("copilot"), &temp.path().join(".github/skills"));
        assert!(skill_agent_paths(temp.path(), None)
            .iter()
            .all(|p| p.scope == "global"));
    }
}
