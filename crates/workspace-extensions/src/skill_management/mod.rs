mod config;
mod copy;

use std::{
    collections::{BTreeMap, HashSet},
    env, fs,
    path::{Path, PathBuf},
    sync::Mutex,
};

use anyhow::{bail, ensure, Context, Result};
use ignore::gitignore::GitignoreBuilder;
use serde::Serialize;
use superhigh_workspace_fs::normalize_path;

use crate::{skill_agent_paths::skill_agent_paths, skills};
use config::{read_optional, Config};

static WRITE_LOCK: Mutex<()> = Mutex::new(());

#[derive(Serialize)]
pub struct ManagedSkill {
    pub name: String,
    pub description: String,
    pub scope: &'static str,
    pub folder: String,
    pub path: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub enabled: Option<bool>,
    #[serde(skip)]
    relative: String,
}

#[derive(Default, PartialEq)]
struct Rules {
    mode: String,
    naming: String,
    include: Vec<glob::Pattern>,
    exclude: Vec<glob::Pattern>,
}

#[derive(Serialize)]
pub struct Target {
    pub id: String,
    pub label: String,
    pub scope: &'static str,
    pub path: String,
    pub configured: bool,
    pub available: bool,
    #[serde(skip)]
    rules: Rules,
}

impl Target {
    fn new(scope: &'static str, id: &str, label: &str, path: &Path) -> Self {
        Self {
            id: format!("{scope}:{id}"),
            label: label.into(),
            scope,
            path: normalize_path(path),
            configured: false,
            available: path.is_dir() || path.parent().is_some_and(Path::is_dir),
            rules: Rules {
                mode: "merge".into(),
                naming: "flat".into(),
                ..Default::default()
            },
        }
    }

    fn accepts(&self, name: &str) -> bool {
        (self.rules.include.is_empty() || self.rules.include.iter().any(|p| p.matches(name)))
            && !self.rules.exclude.iter().any(|p| p.matches(name))
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillManagement {
    pub skills: Vec<ManagedSkill>,
    pub targets: Vec<Target>,
    pub states: BTreeMap<String, BTreeMap<String, &'static str>>,
    pub configured_scopes: Vec<&'static str>,
}

#[derive(Default, Serialize)]
pub struct SyncResult {
    pub linked: usize,
    pub copied: usize,
    pub removed: usize,
    pub issues: Vec<String>,
}

fn home() -> Result<PathBuf> {
    skills::user_home().context("无法定位个人目录")
}

pub fn source_root(project: Option<&Path>, scope: &str) -> Result<PathBuf> {
    Ok(Config::load(&home()?, project, scope)?.source)
}

fn targets_and_configs(project: Option<&Path>) -> Result<(Vec<Target>, Vec<Config>)> {
    let home = home()?;
    let mut targets: Vec<_> = skill_agent_paths(&home, project)
        .into_iter()
        .map(|t| Target::new(t.scope, t.id, t.label, &t.path))
        .collect();
    let mut configs = vec![Config::load(&home, project, "global")?];
    if project.is_some() {
        configs.push(Config::load(&home, project, "project")?);
    }
    for config in &configs {
        config.targets(&home, &mut targets)?;
    }
    Ok((targets, configs))
}

fn from_dir(
    scope: &'static str,
    dir: &Path,
    relative: &str,
    enabled: Option<bool>,
) -> Result<ManagedSkill> {
    let dir = fs::canonicalize(dir)?;
    let path = dir.join("SKILL.md");
    let text = fs::read_to_string(&path).with_context(|| path.display().to_string())?;
    let meta = skills::parse_frontmatter(&text).unwrap_or_default();
    Ok(ManagedSkill {
        name: meta
            .get("name")
            .and_then(|v| v.as_str())
            .filter(|v| !v.trim().is_empty())
            .unwrap_or_else(|| dir.file_name().and_then(|v| v.to_str()).unwrap_or(relative))
            .into(),
        description: meta
            .get("description")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .into(),
        path: normalize_path(&path),
        folder: relative.replace('/', "__"),
        relative: relative.to_owned(),
        scope,
        enabled,
    })
}

fn discover(
    root: &Path,
    scope: &'static str,
    recurse: bool,
    managed: bool,
) -> Result<Vec<ManagedSkill>> {
    if !root.try_exists()? {
        return Ok(Vec::new());
    }
    let mut builder = GitignoreBuilder::new(root);
    let ignore = root.join(".skillignore");
    if managed && ignore.is_file() {
        if let Some(error) = builder.add(&ignore) {
            return Err(error.into());
        }
    }
    let ignore = builder.build()?;
    let mut result = Vec::new();
    let mut dirs = vec![root.to_owned()];
    while let Some(parent) = dirs.pop() {
        for entry in fs::read_dir(&parent).with_context(|| parent.display().to_string())? {
            let entry = entry?;
            let dir = entry.path();
            let name = entry.file_name();
            if name.to_string_lossy().starts_with('.') || name == "node_modules" || !dir.is_dir() {
                continue;
            }
            let rel = dir.strip_prefix(root)?;
            if dir.join("SKILL.md").is_file() {
                let enabled =
                    managed.then(|| !ignore.matched_path_or_any_parents(rel, true).is_ignore());
                result.push(from_dir(scope, &dir, &normalize_path(rel), enabled)?);
            } else if recurse && !is_link(&dir) {
                dirs.push(dir);
            }
        }
    }
    Ok(result)
}

fn is_link(path: &Path) -> bool {
    fs::read_link(path).is_ok()
}

fn target_folder<'a>(target: &Target, skill: &'a ManagedSkill) -> Result<&'a str> {
    if target.rules.naming == "flat" || skill.enabled.is_none() {
        return Ok(&skill.folder);
    }
    let name = &skill.name;
    ensure!(
        target.rules.naming == "standard"
            && name == skill.relative.rsplit('/').next().unwrap_or("")
            && name.len() <= 64
            && !name.is_empty()
            && name
                .chars()
                .all(|c| c.is_lowercase() || c.is_numeric() || c == '-')
            && !name.starts_with('-')
            && !name.ends_with('-')
            && !name.contains("--"),
        "命名规则不适用于 {}",
        skill.name
    );
    Ok(name)
}

fn state(target: &Target, skill: &ManagedSkill) -> &'static str {
    let Ok(folder) = target_folder(target, skill) else {
        return "readonly";
    };
    let root = Path::new(&target.path);
    let path = root.join(folder);
    // A whole-root link exposes the original tree; individual entries must not be changed there.
    let readonly = is_link(root) || target.rules.mode != "merge";
    match fs::symlink_metadata(&path) {
        Ok(_) => {
            let source = Path::new(&skill.path).parent().unwrap();
            if fs::canonicalize(&path).is_ok_and(|p| normalize_path(&p) == normalize_path(source)) {
                if !is_link(&path) {
                    "local"
                } else if readonly {
                    "readonly"
                } else {
                    "linked"
                }
            } else {
                "conflict"
            }
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound && !readonly => "missing",
        _ => "readonly",
    }
}

pub fn list(system_root: &Path, project: Option<&Path>) -> Result<SkillManagement> {
    let (targets, configs) = targets_and_configs(project)?;
    let mut rows = discover(system_root, "system", false, false)?;
    for c in &configs {
        rows.extend(discover(&c.source, c.scope, true, c.exists())?);
    }
    // A project link to a local global skill keeps its source scope.
    for target in &targets {
        let root = Path::new(&target.path);
        if !root.is_dir() || is_link(root) {
            continue;
        }
        for entry in fs::read_dir(root)? {
            let entry = entry?;
            let dir = entry.path();
            let name = entry.file_name();
            if name.to_string_lossy().starts_with('.')
                || !dir.join("SKILL.md").is_file()
                || is_link(&dir)
            {
                continue;
            }
            rows.push(from_dir(target.scope, &dir, &name.to_string_lossy(), None)?);
        }
    }
    // Legacy aliases and Codex's own .system directory still participate.
    for dir in skills::list_skill_directories(project) {
        let scope = match dir.scope {
            skills::SkillScope::Global => "global",
            skills::SkillScope::System => "system",
            skills::SkillScope::Project => "project",
        };
        let folder = dir.dir.file_name().unwrap_or_default().to_string_lossy();
        rows.push(from_dir(scope, &dir.dir, &folder, None)?);
    }
    for target in targets.iter().filter(|t| t.configured) {
        rows.extend(discover(
            Path::new(&target.path),
            target.scope,
            false,
            false,
        )?);
    }
    let copies: BTreeMap<_, _> = targets
        .iter()
        .map(|t| (&t.id, copy::owned_paths(t, &rows)))
        .collect();
    let copied_paths: HashSet<_> = copies.values().flat_map(|m| m.values()).cloned().collect();
    rows.retain(|s| !copied_paths.contains(&s.path));
    let mut seen = HashSet::new();
    rows.retain(|s| seen.insert(s.path.clone()));
    rows.sort_by_cached_key(|s| (s.name.to_lowercase(), s.path.clone()));
    let states = rows
        .iter()
        .map(|s| {
            (
                s.path.clone(),
                targets
                    .iter()
                    .map(|t| {
                        (
                            t.id.clone(),
                            if copies[&t.id].contains_key(&s.path) {
                                "copied"
                            } else {
                                state(t, s)
                            },
                        )
                    })
                    .collect(),
            )
        })
        .collect();
    Ok(SkillManagement {
        skills: rows,
        targets,
        states,
        configured_scopes: configs
            .iter()
            .filter(|c| c.exists())
            .map(|c| c.scope)
            .collect(),
    })
}

#[cfg(windows)]
fn make_link(source: &Path, dest: &Path) -> std::io::Result<()> {
    match std::os::windows::fs::symlink_dir(source, dest) {
        Err(error) if error.raw_os_error() == Some(1314) => junction::create(source, dest),
        result => result,
    }
}
#[cfg(unix)]
fn make_link(source: &Path, dest: &Path) -> std::io::Result<()> {
    std::os::unix::fs::symlink(source, dest)
}

fn apply_link(target: &Target, skill: &ManagedSkill, enabled: bool) -> Result<bool> {
    let status = state(target, skill);
    let dest = Path::new(&target.path).join(target_folder(target, skill)?);
    match (status, enabled) {
        ("missing", true) => {
            let source = Path::new(&skill.path).parent().context("缺少技能源")?;
            ensure!(source.join("SKILL.md").is_file(), "技能源已移动");
            fs::create_dir_all(&target.path)?;
            make_link(source, &dest)
                .with_context(|| format!("创建链接失败：{}", dest.display()))?;
        }
        ("linked", false) => {
            unlink_directory(&dest)?;
        }
        ("missing", false) | ("linked" | "local", true) => return Ok(false),
        _ => bail!("受保护的目标 {} ({status})", dest.display()),
    }
    Ok(true)
}

pub fn set_link(
    system: &Path,
    project: Option<&Path>,
    skill_path: &str,
    target_id: &str,
    enabled: bool,
) -> Result<()> {
    let _guard = WRITE_LOCK
        .lock()
        .map_err(|_| anyhow::anyhow!("技能管理状态异常"))?;
    let model = list(system, project)?;
    let target = model
        .targets
        .iter()
        .find(|t| t.id == target_id)
        .context("目标已变更")?;
    let skill = model
        .skills
        .iter()
        .find(|s| s.path == skill_path)
        .context("技能源已变更")?;
    apply_link(target, skill, enabled)?;
    Ok(())
}

pub fn set_target(project: Option<&Path>, id: &str, enabled: bool) -> Result<()> {
    let _guard = WRITE_LOCK
        .lock()
        .map_err(|_| anyhow::anyhow!("技能管理状态异常"))?;
    let (targets, mut configs) = targets_and_configs(project)?;
    let t = targets.iter().find(|t| t.id == id).context("目标已变更")?;
    configs
        .iter_mut()
        .find(|c| c.scope == t.scope)
        .context("范围不存在")?
        .set_target(t, enabled)
}

fn unlink_directory(path: &Path) -> std::io::Result<()> {
    #[cfg(windows)]
    {
        fs::remove_dir(path)
    }
    #[cfg(unix)]
    {
        fs::remove_file(path)
    }
}

fn ensure_root_link(source: &Path, destination: &Path) -> Result<bool> {
    let source = source.canonicalize()?;
    match fs::symlink_metadata(destination) {
        Ok(_) => {
            ensure!(
                destination.canonicalize().ok().as_ref() == Some(&source),
                "目标目录已被占用：{}",
                destination.display()
            );
            Ok(false)
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            let parent = destination.parent().context("无效的技能目标")?;
            fs::create_dir_all(parent)?;
            let parent = parent.canonicalize()?;
            ensure!(!parent.starts_with(&source), "目标在技能源目录内");
            make_link(&source, destination)?;
            Ok(true)
        }
        Err(e) => Err(e.into()),
    }
}

// A dangling link is eligible only if both its former location and its name match
// this source's naming convention. Unrelated or live links belong to their owners.
fn prune_dangling(config: &Config, target: &Target) -> Result<usize> {
    let root = Path::new(&target.path);
    if !root.try_exists()? {
        return Ok(0);
    }
    let canonical = PathBuf::from(normalize_path(&config.source.canonicalize()?));
    if root.canonicalize()? == config.source.canonicalize()? {
        return Ok(0);
    }
    let source = PathBuf::from(normalize_path(&config.source));
    let mut removed = 0;
    for entry in fs::read_dir(root)? {
        let entry = entry?;
        let path = entry.path();
        let Ok(link) = fs::read_link(&path) else {
            continue;
        };
        if path.try_exists()? {
            continue;
        }
        let former = PathBuf::from(normalize_path(&root.join(link)));
        let Ok(relative) = former
            .strip_prefix(&canonical)
            .or_else(|_| former.strip_prefix(&source))
        else {
            continue;
        };
        if relative.components().count() == 0
            || !relative
                .components()
                .all(|c| matches!(c, std::path::Component::Normal(_)))
        {
            continue;
        }
        let expected = match target.rules.naming.as_str() {
            "flat" => normalize_path(relative).replace('/', "__"),
            "standard" => relative
                .file_name()
                .unwrap_or_default()
                .to_string_lossy()
                .into_owned(),
            _ => continue,
        };
        if entry.file_name().to_str() == Some(&expected) {
            unlink_directory(&path)?;
            removed += 1;
        }
    }
    Ok(removed)
}

fn reconcile(config: &Config, targets: &[Target], skills: &[ManagedSkill]) -> Result<SyncResult> {
    ensure!(
        config.exists() && config.source.is_dir(),
        "请先配置同步目标及技能源目录"
    );
    let mut report = SyncResult::default();
    let location = |t: &Target| {
        Path::new(&t.path)
            .canonicalize()
            .unwrap_or_else(|_| PathBuf::from(&t.path))
    };
    for target in targets
        .iter()
        .filter(|t| t.configured && t.scope == config.scope)
    {
        if targets.iter().any(|other| {
            other.configured
                && other.id != target.id
                && (other.scope != target.scope || other.rules != target.rules)
                && location(other) == location(target)
        }) {
            report.issues.push(format!(
                "{} 与其它同步目标共用目录且配置不同，已保留现状",
                target.label
            ));
            continue;
        }
        if target.rules.mode == "copy" {
            if let Err(e) = copy::reconcile(config, target, skills, &mut report) {
                report.issues.push(format!("{}：{e:#}", target.label));
            }
            continue;
        }
        if target.rules.mode == "symlink" {
            match ensure_root_link(&config.source, Path::new(&target.path)) {
                Ok(true) => report.linked += 1,
                Ok(false) => (),
                Err(error) => report.issues.push(format!("{}：{error:#}", target.label)),
            }
            continue;
        }
        if target.rules.mode != "merge" || is_link(Path::new(&target.path)) {
            report.issues.push(format!(
                "{} 使用整目录链接或 {} 模式，已跳过逐项同步",
                target.label, target.rules.mode
            ));
            continue;
        }
        match prune_dangling(config, target) {
            Ok(count) => report.removed += count,
            Err(error) => {
                report.issues.push(format!("{}：{error:#}", target.label));
                continue;
            }
        }
        for skill in skills {
            let on = skill.enabled == Some(true) && target.accepts(&skill.folder);
            if !on && state(target, skill) != "linked" {
                continue;
            }
            match apply_link(target, skill, on) {
                Ok(true) if on => report.linked += 1,
                Ok(true) => report.removed += 1,
                Ok(false) => (),
                Err(error) => report.issues.push(format!("{error:#}")),
            }
        }
    }
    Ok(report)
}

pub fn sync(
    project: Option<&Path>,
    scope: &str,
    change: Option<(&str, bool)>,
) -> Result<SyncResult> {
    let _guard = WRITE_LOCK
        .lock()
        .map_err(|_| anyhow::anyhow!("技能管理状态异常"))?;
    let (targets, configs) = targets_and_configs(project)?;
    let config = configs
        .iter()
        .find(|c| c.scope == scope)
        .context("范围不存在")?;
    let mut skills = discover(&config.source, config.scope, true, true)?;
    if let Some((path, enabled)) = change {
        ensure!(config.exists(), "请先配置同步目标");
        ensure!(
            !targets
                .iter()
                .any(|t| t.scope == scope && t.configured && t.rules.mode == "symlink"),
            "此范围含整目录链接，无法单独启用或禁用技能"
        );
        let skill = skills
            .iter_mut()
            .find(|s| s.path == path)
            .context("此技能不在配置源内")?;
        if skill.enabled != Some(enabled) {
            ensure!(
                !skill
                    .relative
                    .contains(['*', '?', '[', ']', '\\', '\n', '\r', '!', '#'])
                    && !skill.relative.ends_with(' '),
                "技能路径不能用于精确匹配"
            );
            let ignore_file = config.source.join(".skillignore");
            let original = read_optional(&ignore_file)?;
            let mut raw = original.clone().unwrap_or_default();
            if !raw.is_empty() && !raw.ends_with(b"\n") {
                raw.push(b'\n');
            }
            raw.extend_from_slice(
                format!("{}/{}\n", if enabled { "!" } else { "" }, skill.relative).as_bytes(),
            );
            let mut matcher = GitignoreBuilder::new(&config.source);
            for line in std::str::from_utf8(&raw)?.lines() {
                matcher.add_line(None, line)?;
            }
            ensure!(
                matcher
                    .build()?
                    .matched_path_or_any_parents(&skill.relative, true)
                    .is_ignore()
                    != enabled,
                "现有忽略规则阻止单独切换此技能"
            );
            config::replace(&ignore_file, original.as_deref(), &raw)?;
            skill.enabled = Some(enabled);
        }
    }
    reconcile(config, &targets, &skills)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn skill(root: &Path, relative: &str) -> PathBuf {
        let dir = root.join(relative);
        fs::create_dir_all(&dir).unwrap();
        let file = dir.join("SKILL.md");
        fs::write(&file, "---\nname: demo\ndescription: fixture\n---\n").unwrap();
        file
    }

    #[test]
    fn native_sync_honors_project_config_and_preserves_local_directories() {
        let temp = tempfile::tempdir().unwrap();
        let project = temp.path();
        let config_dir = project.join(".skillshare");
        fs::create_dir(&config_dir).unwrap();
        fs::write(config_dir.join("config.yaml"), "sources:\n  skills: shared\ntargets:\n  - name: custom\n    skills:\n      path: target\n      include: ['group__*', conflict]\n").unwrap();
        let source = project.join("shared");
        let first = skill(&source, "group/first");
        skill(&source, "conflict");
        skill(&source, "filtered");
        skill(project, "target/conflict");

        let result = sync(Some(project), "project", None).unwrap();
        assert_eq!(result.linked, 1);
        assert_eq!(result.issues.len(), 1);
        assert!(project.join("target/group__first/SKILL.md").is_file());
        assert!(!project.join("target/filtered").exists());
        assert_eq!(sync(Some(project), "project", None).unwrap().linked, 0);
        let first = normalize_path(&first.canonicalize().unwrap());
        let result = sync(Some(project), "project", Some((&first, false))).unwrap();
        assert_eq!(result.removed, 1);
        assert!(Path::new(&first).is_file());
        assert!(!project.join("target/group__first").exists());
        assert_eq!(
            sync(Some(project), "project", Some((&first, true)))
                .unwrap()
                .linked,
            1
        );
        assert!(project.join("target/conflict/SKILL.md").is_file());
        fs::rename(source.join("group/first"), source.join("group/second")).unwrap();
        let unrelated = project.join("unrelated");
        fs::create_dir(&unrelated).unwrap();
        make_link(&unrelated, &project.join("target/unrelated")).unwrap();
        fs::remove_dir(unrelated).unwrap();
        let result = sync(Some(project), "project", None).unwrap();
        assert_eq!((result.linked, result.removed), (1, 1));
        assert!(fs::symlink_metadata(project.join("target/unrelated")).is_ok());
        assert!(fs::symlink_metadata(project.join("target/group__first")).is_err());
    }

    #[test]
    fn whole_directory_sync_creates_missing_link_and_preserves_conflicts() {
        let temp = tempfile::tempdir().unwrap();
        let project = temp.path();
        skill(project, ".skillshare/skills/demo");
        fs::write(
            project.join(".skillshare/config.yaml"),
            "targets:\n  - name: root\n    skills:\n      mode: symlink\n      path: target\n",
        )
        .unwrap();
        assert_eq!(sync(Some(project), "project", None).unwrap().linked, 1);
        assert!(project.join("target/demo/SKILL.md").is_file());
        assert_eq!(sync(Some(project), "project", None).unwrap().linked, 0);
        unlink_directory(&project.join("target")).unwrap();
        fs::create_dir(project.join("target")).unwrap();
        assert_eq!(
            sync(Some(project), "project", None).unwrap().issues.len(),
            1
        );
    }

    #[test]
    fn target_configuration_reopens_and_retains_other_settings() {
        let temp = tempfile::tempdir().unwrap();
        let project = temp.path();
        let path = project.join(".skillshare/config.yaml");
        let target = Target::new(
            "project",
            "claude",
            "Claude",
            &project.join(".claude/skills"),
        );
        let mut c = Config::load(project, Some(project), "project").unwrap();
        c.set_target(&target, true).unwrap();
        assert!(c.source.is_dir());
        let mut c = Config::load(project, Some(project), "project").unwrap();
        let mut targets = Vec::new();
        c.targets(project, &mut targets).unwrap();
        assert!(targets[0].configured);
        assert_eq!(targets[0].path, target.path);
        c.set_target(&targets[0], false).unwrap();
        let doc: serde_yaml::Value = serde_yaml::from_slice(&fs::read(path).unwrap()).unwrap();
        assert_eq!(
            doc["targets"][0]["skills"]["enabled"].as_bool(),
            Some(false)
        );
        assert_eq!(
            doc["targets"][0]["skills"]["path"].as_str(),
            Some(".claude/skills")
        );
    }
}
