use super::*;
use ignore::gitignore::Gitignore;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{io, path::Component};
use walkdir::WalkDir;

const MANIFEST: &str = ".skillshare-manifest.json";

struct Manifest {
    path: PathBuf,
    original: Option<Vec<u8>>,
    data: Value,
}

impl Manifest {
    fn read(root: &Path) -> Result<Self> {
        let path = root.join(MANIFEST);
        ensure!(!is_link(&path), "清单为链接：{}", path.display());
        let original = read_optional(&path)?;
        let data = match &original {
            None => json!({"managed": {}}),
            Some(bytes) => serde_json::from_slice(bytes).context("复制清单损坏")?,
        };
        ensure!(data["managed"].is_object(), "复制清单缺少 managed");
        for key in ["naming", "origins", "sources", "mtimes"] {
            ensure!(
                data[key].is_null() || data[key].is_object(),
                "复制清单字段 {key} 无效"
            );
        }
        Ok(Self {
            path,
            original,
            data,
        })
    }

    fn record(
        &mut self,
        name: &str,
        entry: Option<(&ManagedSkill, &str)>,
        naming: &str,
    ) -> Result<()> {
        let mut data = self.data.clone();
        for field in ["managed", "origins", "naming", "sources", "mtimes"] {
            if let Some(entries) = data[field].as_object_mut() {
                entries.remove(name);
            }
        }
        if let Some((skill, hash)) = entry {
            data["managed"][name] = hash.into();
            data["origins"][name] = skill.relative.clone().into();
            data["naming"][name] = naming.into();
        }
        data["updated_at"] = time::OffsetDateTime::now_utc()
            .format(&time::format_description::well_known::Rfc3339)?
            .into();
        let raw = serde_json::to_vec_pretty(&data)?;
        config::replace(&self.path, self.original.as_deref(), &raw)?;
        self.original = Some(raw);
        self.data = data;
        Ok(())
    }
}

fn is_digest(value: &Value) -> bool {
    value
        .as_str()
        .is_some_and(|s| s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit()))
}

fn safe_name(name: &str) -> bool {
    !name.starts_with('.')
        && !name.contains(['\\', '/', ':'])
        && matches!(Path::new(name).components().next(), Some(Component::Normal(n)) if n == name)
}

pub(super) fn owned_paths(target: &Target, skills: &[ManagedSkill]) -> BTreeMap<String, String> {
    let mut result = BTreeMap::new();
    if !(target.configured && target.rules.mode == "copy") {
        return result;
    }
    let root = Path::new(&target.path);
    let Ok(manifest) = Manifest::read(root) else {
        return result;
    };
    for skill in skills
        .iter()
        .filter(|s| s.enabled.is_some() && s.scope == target.scope)
    {
        let Ok(name) = target_folder(target, skill) else {
            continue;
        };
        let dir = root.join(name);
        if !is_digest(&manifest.data["managed"][name])
            || is_link(&dir)
            || !dir.join("SKILL.md").is_file()
        {
            continue;
        }
        if manifest.data["origins"][name]
            .as_str()
            .is_some_and(|r| r != skill.relative)
        {
            continue;
        }
        if let Ok(dir) = dir.canonicalize() {
            let copy_path = normalize_path(&dir.join("SKILL.md"));
            if copy_path != skill.path {
                result.insert(skill.path.clone(), copy_path);
            }
        }
    }
    result
}

fn file_rules(config: &Config) -> Result<Gitignore> {
    let mut builder = GitignoreBuilder::new(&config.source);
    for rule in [".DS_Store", ".git/", "__pycache__/"] {
        builder.add_line(None, rule)?;
    }
    for rule in config.file_ignores()? {
        builder.add_line(None, rule)?;
    }
    Ok(builder.build()?)
}

// Match skillshare DirChecksum: lexicographically sorted slash paths and file bytes,
// separated by NUL. The target check includes all files, even user-created artifacts.
fn contents(dir: &Path, rules: Option<&Gitignore>, output: Option<&Path>) -> Result<String> {
    ensure!(
        dir.is_dir() && !is_link(dir),
        "副本不是独立目录：{}",
        dir.display()
    );
    let mut files = BTreeMap::new();
    let scan = WalkDir::new(dir)
        .min_depth(1)
        .follow_links(rules.is_some())
        .into_iter();
    for entry in scan
        .filter_entry(|e| !(rules.is_some() && e.file_type().is_dir() && e.file_name() == ".git"))
    {
        let entry = entry?;
        let rel = entry.path().strip_prefix(dir)?;
        if rules.is_some_and(|m| {
            m.matched_path_or_any_parents(rel, entry.file_type().is_dir())
                .is_ignore()
        }) {
            continue;
        }
        if entry.path_is_symlink() || is_link(entry.path()) {
            ensure!(
                rules.is_some()
                    && entry
                        .path()
                        .canonicalize()?
                        .starts_with(dir.canonicalize()?),
                "目录包含外部链接或修改过的链接：{}",
                entry.path().display()
            );
        }
        if entry.file_type().is_dir() {
            if let Some(out) = output {
                fs::create_dir_all(out.join(rel))?;
            }
            continue;
        }
        ensure!(entry.file_type().is_file(), "目录包含特殊文件");
        files.insert(normalize_path(rel), entry.into_path());
    }
    let mut hash = Sha256::new();
    for (rel, path) in files {
        hash.update(rel.as_bytes());
        hash.update([0]);
        if let Some(out) = output {
            let dest = out.join(&rel);
            fs::create_dir_all(dest.parent().context("无效输出路径")?)?;
            fs::copy(&path, &dest)?;
            io::copy(&mut fs::File::open(dest)?, &mut hash)?;
        } else {
            io::copy(&mut fs::File::open(path)?, &mut hash)?;
        }
        hash.update([0]);
    }
    Ok(format!("{:x}", hash.finalize()))
}

fn update_entry(
    root: &Path,
    name: &str,
    skill: Option<&ManagedSkill>,
    target: &Target,
    rules: &Gitignore,
    manifest: &mut Manifest,
) -> Result<bool> {
    ensure!(safe_name(name), "无效的副本目录名");
    let dest = root.join(name);
    let recorded = manifest.data["managed"][name].as_str().map(str::to_owned);
    let expected = recorded.as_deref();
    let exists = match fs::symlink_metadata(&dest) {
        Ok(_) => true,
        Err(e) if e.kind() == io::ErrorKind::NotFound => false,
        Err(e) => return Err(e.into()),
    };
    if !exists && skill.is_none() {
        manifest.record(name, None, &target.rules.naming)?;
        return Ok(false);
    }
    let source_dir = skill.map(|s| Path::new(&s.path).parent().unwrap());
    let owned_link = is_link(&dest)
        && source_dir.is_some_and(|s| dest.canonicalize().ok() == s.canonicalize().ok());
    if exists && !owned_link {
        ensure!(
            is_digest(&manifest.data["managed"][name]),
            "同名本地目录，已保留"
        );
        let current = contents(&dest, None, None)?;
        ensure!(
            Some(current.as_str()) == expected,
            "副本已在目标修改，已保留"
        );
    }

    let stage = tempfile::Builder::new()
        .prefix(".superhigh-copy-")
        .tempdir_in(root)?;
    let old = stage.path().join("old");
    let new = stage.path().join("new");
    let hash = if let Some(src) = source_dir {
        ensure!(src.join("SKILL.md").is_file(), "技能源已移动");
        ensure!(
            !root.canonicalize()?.starts_with(src.canonicalize()?),
            "复制目标位于技能源内"
        );
        if exists && !owned_link && Some(contents(src, Some(rules), None)?.as_str()) == expected {
            return Ok(false);
        }
        fs::create_dir(&new)?;
        let digest = contents(src, Some(rules), Some(&new))?;
        ensure!(new.join("SKILL.md").is_file(), "复制筛选排除了 SKILL.md");
        Some(digest)
    } else {
        None
    };
    if exists {
        fs::rename(&dest, &old)?;
    }
    let mut placed = false;
    let result = (|| -> Result<()> {
        if exists && !owned_link {
            ensure!(
                Some(contents(&old, None, None)?.as_str()) == expected,
                "副本在同步期间被修改"
            );
        }
        if hash.is_some() {
            fs::rename(&new, &dest)?;
            placed = true;
        }
        manifest.record(name, skill.zip(hash.as_deref()), &target.rules.naming)
    })();
    if let Err(error) = result {
        // Roll back both moves; preserve the recovery directory if another process occupies the name.
        if (placed && fs::rename(&dest, &new).is_err())
            || (exists && fs::rename(&old, &dest).is_err())
        {
            bail!("{error:#}；恢复目录：{}", stage.keep().display());
        }
        return Err(error);
    }
    Ok(true)
}

pub(super) fn reconcile(
    config: &Config,
    target: &Target,
    skills: &[ManagedSkill],
    result: &mut SyncResult,
) -> Result<()> {
    let root = Path::new(&target.path);
    ensure!(!is_link(root), "目标是整目录链接");
    fs::create_dir_all(root)?;
    let root = root.canonicalize()?;
    let source = config.source.canonicalize()?;
    ensure!(
        !source.starts_with(&root) && !root.starts_with(&source),
        "来源目录和复制目标重叠"
    );
    let rules = file_rules(config)?;
    let mut manifest = Manifest::read(&root)?;
    let mut wanted = BTreeMap::new();
    for s in skills
        .iter()
        .filter(|s| s.enabled == Some(true) && target.accepts(&s.folder))
    {
        let folder = target_folder(target, s)?;
        ensure!(
            safe_name(folder) && wanted.insert(folder.to_owned(), Some(s)).is_none(),
            "复制目录名冲突：{folder}"
        );
    }
    for (key, val) in manifest.data["managed"].as_object().unwrap() {
        if is_digest(val) && safe_name(key) {
            wanted.entry(key.clone()).or_insert(None);
        }
    }
    for (name, skill) in wanted {
        match update_entry(&root, &name, skill, target, &rules, &mut manifest) {
            Ok(true) if skill.is_some() => result.copied += 1,
            Ok(true) => result.removed += 1,
            Ok(false) => (),
            Err(e) => result
                .issues
                .push(format!("{} / {}：{e:#}", target.label, name)),
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn copy_mode_updates_clean_copies_and_preserves_unmanaged_and_edited_files() {
        let temp = tempfile::tempdir().unwrap();
        let project = temp.path();
        let source = project.join(".skillshare/skills");
        let root = project.join("target");
        for skill in ["clean", "edited", "local", "retire"] {
            let dir = source.join(skill);
            fs::create_dir_all(dir.join("scripts")).unwrap();
            fs::write(dir.join("SKILL.md"), b"one").unwrap();
            fs::write(dir.join("scripts/test"), b"nested").unwrap();
            fs::write(dir.join("draft.tmp"), b"ignore").unwrap();
        }
        fs::write(project.join(".skillshare/config.yaml"),
            "targets:\n  - name: test\n    skills:\n      mode: copy\n      path: target\nignore: ['*.tmp']\n").unwrap();
        fs::create_dir_all(root.join("local")).unwrap();
        fs::write(root.join("local/SKILL.md"), b"mine").unwrap();
        let run = || super::super::sync(Some(project), "project", None).unwrap();
        let first = run();
        assert_eq!((first.copied, first.issues.len()), (3, 1));
        assert!(!is_link(&root.join("clean")));
        assert!(!root.join("clean/draft.tmp").exists());
        let expected = Sha256::digest(b"SKILL.md\0one\0scripts/test\0nested\0");
        let manifest = Manifest::read(&root).unwrap();
        assert_eq!(manifest.data["managed"]["clean"], format!("{expected:x}"));
        assert_eq!(run().copied, 0);
        fs::write(source.join("clean/SKILL.md"), b"two").unwrap();
        fs::write(source.join("edited/SKILL.md"), b"updated").unwrap();
        fs::write(root.join("edited/draft.tmp"), b"local addition").unwrap();
        let update = run();
        assert_eq!((update.copied, update.issues.len()), (1, 2));
        assert_eq!(fs::read(root.join("clean/SKILL.md")).unwrap(), b"two");
        assert_eq!(fs::read(root.join("edited/SKILL.md")).unwrap(), b"one");

        fs::rename(source.join("retire"), project.join("retired")).unwrap();
        fs::write(source.join(".skillignore"), "clean\nedited\n").unwrap();
        let prune = run();
        assert_eq!(prune.removed, 2);
        assert!(!root.join("retire").exists());
        assert!(!root.join("clean").exists());
        assert!(root.join("edited/draft.tmp").is_file());
        assert!(root.join("local/SKILL.md").is_file());
        assert_eq!(
            Manifest::read(&root).unwrap().data["managed"]
                .as_object()
                .unwrap()
                .len(),
            1
        );
    }
}
