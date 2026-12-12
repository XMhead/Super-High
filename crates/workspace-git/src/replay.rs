//! Local and cached GitHub repository preparation for gitlogue playback.

use std::{
    fs,
    path::{Path, PathBuf},
    process::Command,
};

use anyhow::{Context, Result, bail, ensure};
use serde::{Deserialize, Serialize};

pub const INSTALL_COMMAND: &str = "cargo install gitlogue --locked";
const IGNORED_PATTERNS: &[&str] = &[
    "*.lock",
    "package-lock.json",
    "pnpm-lock.yaml",
    "npm-shrinkwrap.json",
];

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitReplayStatus {
    pub installed: bool,
    pub program_path: Option<String>,
    pub install_command: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitReplayTarget {
    pub repo_path: String,
    /// `workspace` reuses the open project; `cache` is SuperHigh's own clone.
    pub source: String,
    pub name_with_owner: Option<String>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitReplayOptions {
    pub order: Option<String>,
    pub speed: Option<u32>,
    pub author: Option<String>,
}

pub fn resolve_gitlogue() -> Option<PathBuf> {
    let name = if cfg!(windows) {
        "gitlogue.exe"
    } else {
        "gitlogue"
    };
    let cargo = std::env::var_os("CARGO_HOME")
        .map(PathBuf::from)
        .or_else(|| {
            std::env::var_os("USERPROFILE")
                .or_else(|| std::env::var_os("HOME"))
                .map(|home| PathBuf::from(home).join(".cargo"))
        });
    std::env::var_os("PATH")
        .into_iter()
        .flat_map(|path| std::env::split_paths(&path).collect::<Vec<_>>())
        .chain(cargo.map(|path| path.join("bin")))
        .filter(|path| path.is_absolute())
        .map(|path| path.join(name))
        .find(|path| path.is_file())
}

pub fn replay_status(program: Option<&Path>) -> GitReplayStatus {
    GitReplayStatus {
        installed: program.is_some(),
        program_path: program.map(display_path),
        install_command: INSTALL_COMMAND.to_owned(),
    }
}

fn validate_name_with_owner(value: &str) -> Result<(String, String)> {
    let value = value.trim();
    let (owner, name) = value
        .split_once('/')
        .context("仓库名需要 owner/name 格式")?;
    let valid = |part: &str| {
        !part.is_empty()
            && part != "."
            && part != ".."
            && !part.starts_with('-')
            && part
                .chars()
                .all(|ch| ch.is_ascii_alphanumeric() || matches!(ch, '-' | '_' | '.'))
    };
    ensure!(valid(owner) && valid(name), "无效的仓库名：{value}");
    Ok((owner.to_string(), name.to_string()))
}

/// Returns lowercase `owner/name` for a github.com remote URL.
fn parse_github_remote(url: &str) -> Option<String> {
    let url = url.trim();
    let path = if let Some(rest) = url.strip_prefix("git@github.com:") {
        rest
    } else {
        let without_scheme = ["https://", "http://", "ssh://", "git://"]
            .iter()
            .find_map(|scheme| url.strip_prefix(scheme))?;
        let (authority, path) = without_scheme.split_once('/')?;
        let host = authority
            .rsplit_once('@')
            .map_or(authority, |(_, host)| host);
        let host = host.split(':').next()?;
        if !host.eq_ignore_ascii_case("github.com") {
            return None;
        }
        path
    };
    let path = path.trim_end_matches('/');
    let path = path.strip_suffix(".git").unwrap_or(path);
    let (owner, name) = path.split_once('/')?;
    if owner.is_empty() || name.is_empty() || name.contains('/') {
        return None;
    }
    Some(format!("{owner}/{name}").to_ascii_lowercase())
}

fn git(cwd: &Path, args: &[&str]) -> Result<String> {
    let mut command = Command::new("git");
    command
        .current_dir(cwd)
        .args(args)
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GCM_INTERACTIVE", "never");
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000); // CREATE_NO_WINDOW
    }
    let output = command
        .output()
        .with_context(|| format!("无法启动 git（参数：{}）", args.join(" ")))?;
    if !output.status.success() {
        let stderr: String = String::from_utf8_lossy(&output.stderr)
            .trim()
            .chars()
            .take(400)
            .collect();
        bail!(
            "git {} 失败：{}",
            args.first().copied().unwrap_or(""),
            if stderr.is_empty() {
                "未知错误"
            } else {
                &stderr
            }
        );
    }
    Ok(String::from_utf8_lossy(&output.stdout).trim().to_string())
}

fn ensure_has_commits(repo: &Path) -> Result<()> {
    git(repo, &["rev-parse", "--verify", "--quiet", "HEAD^{commit}"])
        .map(|_| ())
        .context("仓库还没有提交，无法回放")
}

fn workspace_repo_root(path: &Path) -> Result<PathBuf> {
    ensure!(
        path.is_absolute() && path.is_dir(),
        "项目目录不存在：{}",
        path.display()
    );
    let top = git(path, &["rev-parse", "--show-toplevel"]).context("当前项目不是 Git 仓库")?;
    let root = PathBuf::from(top);
    // gitlogue locates the repository by walking up to a `.git` entry.
    ensure!(
        root.join(".git").exists(),
        "gitlogue 需要带 .git 的仓库目录：{}",
        root.display()
    );
    ensure_has_commits(&root)?;
    Ok(root)
}

fn workspace_remote_matches(root: &Path, key: &str) -> bool {
    git(root, &["remote", "-v"])
        .map(|remotes| {
            remotes.lines().any(|line| {
                line.split_whitespace()
                    .nth(1)
                    .and_then(parse_github_remote)
                    .as_deref()
                    == Some(key)
            })
        })
        .unwrap_or(false)
}

fn sync_cached_clone(cache_root: &Path, owner: &str, name: &str) -> Result<PathBuf> {
    let cache_root = std::path::absolute(cache_root)?;
    fs::create_dir_all(&cache_root)?;
    let owner_dir = cache_root.join(owner);
    fs::create_dir_all(&owner_dir)
        .with_context(|| format!("无法创建回放缓存目录：{}", owner_dir.display()))?;
    let resolved_cache = fs::canonicalize(&cache_root)?;
    let resolved_owner = fs::canonicalize(&owner_dir)?;
    ensure!(
        resolved_owner.parent() == Some(resolved_cache.as_path()),
        "回放缓存目录超出了保存位置"
    );
    let target = owner_dir.join(name);
    if target.try_exists()? {
        let resolved = fs::canonicalize(&target)?;
        ensure!(
            resolved.parent() == Some(resolved_owner.as_path()) && resolved.join(".git").is_dir(),
            "回放缓存已经存在，无法在该位置创建仓库：{}",
            target.display()
        );
        // No working tree is checked out, so moving the current branch is safe.
        git(
            &target,
            &[
                "fetch",
                "--prune",
                "--update-head-ok",
                "origin",
                "+refs/heads/*:refs/heads/*",
            ],
        )
        .with_context(|| format!("更新 {owner}/{name} 失败"))?;
        return Ok(target);
    }
    let staging = tempfile::Builder::new()
        .prefix(".cloning-")
        .tempdir_in(&owner_dir)?;
    let url = format!("https://github.com/{owner}/{name}.git");
    let staging_arg = staging.path().to_string_lossy().into_owned();
    git(
        &owner_dir,
        &["clone", "--no-checkout", "--quiet", &url, &staging_arg],
    )
    .with_context(|| format!("克隆 {owner}/{name} 失败"))?;
    fs::rename(staging.path(), &target)
        .with_context(|| format!("无法写入回放缓存：{}", target.display()))?;
    Ok(target)
}

fn display_path(path: &Path) -> String {
    path.to_string_lossy().replace('\\', "/")
}

pub fn prepare_replay(
    cache_root: &Path,
    name_with_owner: Option<&str>,
    workspace_path: Option<&str>,
) -> Result<GitReplayTarget> {
    let workspace = workspace_path
        .map(str::trim)
        .filter(|path| !path.is_empty())
        .map(PathBuf::from);
    let Some(name_with_owner) = name_with_owner
        .map(str::trim)
        .filter(|value| !value.is_empty())
    else {
        let root = workspace_repo_root(&workspace.context("缺少要回放的仓库")?)?;
        return Ok(GitReplayTarget {
            repo_path: display_path(&root),
            source: "workspace".into(),
            name_with_owner: None,
        });
    };
    let (owner, name) = validate_name_with_owner(name_with_owner)?;
    let full_name = format!("{owner}/{name}");
    // The open project may hold local-only commits, so prefer it over a fresh clone.
    if let Some(root) = workspace.and_then(|path| workspace_repo_root(&path).ok()) {
        if workspace_remote_matches(&root, &full_name.to_ascii_lowercase()) {
            return Ok(GitReplayTarget {
                repo_path: display_path(&root),
                source: "workspace".into(),
                name_with_owner: Some(full_name),
            });
        }
    }
    let path = sync_cached_clone(cache_root, &owner, &name)?;
    ensure_has_commits(&path)?;
    Ok(GitReplayTarget {
        repo_path: display_path(&path),
        source: "cache".into(),
        name_with_owner: Some(full_name),
    })
}

fn replay_args(repo: &Path, options: &GitReplayOptions) -> Result<Vec<String>> {
    let order = options.order.as_deref().unwrap_or("asc");
    ensure!(
        matches!(order, "asc" | "desc" | "random"),
        "不支持的回放顺序：{order}"
    );
    let speed = options.speed.unwrap_or(30).clamp(1, 500);
    let mut args = vec![
        "--path".to_string(),
        repo.to_string_lossy().into_owned(),
        "--order".to_string(),
        order.to_string(),
        "--speed".to_string(),
        speed.to_string(),
    ];
    if let Some(author) = options
        .author
        .as_deref()
        .map(str::trim)
        .filter(|author| !author.is_empty())
    {
        ensure!(
            author.chars().count() <= 100 && !author.chars().any(char::is_control),
            "作者筛选无效"
        );
        // `=` keeps a value that starts with `-` from being parsed as a flag.
        args.push(format!("--author={author}"));
    }
    for pattern in IGNORED_PATTERNS {
        args.push("--ignore".to_string());
        args.push((*pattern).to_string());
    }
    Ok(args)
}

pub fn launch_args(repo: &Path, options: &GitReplayOptions) -> Result<Vec<String>> {
    ensure!(
        repo.is_absolute() && repo.join(".git").exists(),
        "不是可回放的 Git 仓库：{}",
        repo.display()
    );
    replay_args(repo, options)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn validates_name_with_owner() {
        assert_eq!(
            validate_name_with_owner("XMhead/Super-High").unwrap(),
            ("XMhead".to_string(), "Super-High".to_string())
        );
        assert!(validate_name_with_owner("XMhead").is_err());
        assert!(validate_name_with_owner("XMhead/..").is_err());
        assert!(validate_name_with_owner("a/b/c").is_err());
        assert!(validate_name_with_owner("-x/repo").is_err());
        assert!(validate_name_with_owner("me/re po").is_err());
    }

    #[test]
    fn parses_github_remote_forms() {
        let key = Some("xmhead/super-high".to_string());
        assert_eq!(
            parse_github_remote("https://github.com/XMhead/Super-High.git"),
            key
        );
        assert_eq!(
            parse_github_remote("https://user@github.com/XMhead/Super-High"),
            key
        );
        assert_eq!(
            parse_github_remote("git@github.com:XMhead/Super-High.git"),
            key
        );
        assert_eq!(
            parse_github_remote("ssh://git@github.com:22/XMhead/Super-High.git"),
            key
        );
        assert_eq!(
            parse_github_remote("https://gitlab.com/XMhead/Super-High.git"),
            None
        );
        assert_eq!(parse_github_remote("https://github.com/XMhead"), None);
    }

    #[test]
    fn builds_replay_args() {
        let options = GitReplayOptions {
            order: Some("desc".into()),
            speed: Some(9999),
            author: Some(" -me ".into()),
        };
        let args = replay_args(Path::new("D:/repo"), &options).unwrap();
        assert_eq!(
            &args[..6],
            ["--path", "D:/repo", "--order", "desc", "--speed", "500"]
        );
        assert!(args.contains(&"--author=-me".to_string()));
        assert!(args.windows(2).any(|pair| pair == ["--ignore", "*.lock"]));
        let defaults = replay_args(Path::new("D:/repo"), &GitReplayOptions::default()).unwrap();
        assert!(defaults.iter().all(|arg| !arg.starts_with("--author")));
        assert_eq!(defaults[3], "asc");
    }

    #[test]
    fn rejects_unknown_order_and_control_chars() {
        let bad_order = GitReplayOptions {
            order: Some("sideways".into()),
            ..Default::default()
        };
        assert!(replay_args(Path::new("D:/repo"), &bad_order).is_err());
        let bad_author = GitReplayOptions {
            author: Some("a\nb".into()),
            ..Default::default()
        };
        assert!(replay_args(Path::new("D:/repo"), &bad_author).is_err());
    }
}
