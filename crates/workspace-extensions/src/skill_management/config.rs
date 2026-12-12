use super::*;
use serde_yaml::{Mapping, Value};

pub(super) struct Config {
    pub scope: &'static str,
    pub file: PathBuf,
    pub source: PathBuf,
    pub base: PathBuf,
    doc: Value,
    original: Option<Vec<u8>>,
}

fn expand(base: &Path, home: &Path, value: &str) -> PathBuf {
    match Path::new(value).strip_prefix("~") {
        Ok(rest) => home.join(rest),
        Err(_) => base.join(value),
    }
}

pub(super) fn read_optional(path: &Path) -> Result<Option<Vec<u8>>> {
    match fs::read(path) {
        Ok(bytes) => Ok(Some(bytes)),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error).with_context(|| path.display().to_string()),
    }
}

pub(super) fn replace(path: &Path, original: Option<&[u8]>, new: &[u8]) -> Result<()> {
    let parent = path.parent().context("缺少父目录")?;
    fs::create_dir_all(parent)?;
    let mut temporary = tempfile::NamedTempFile::new_in(parent)?;
    std::io::Write::write_all(&mut temporary, new)?;
    ensure!(
        read_optional(path)?.as_deref() == original,
        "文件已更改，请刷新后重试：{}",
        path.display()
    );
    if original.is_some() {
        temporary.persist(path)?;
    } else {
        temporary.persist_noclobber(path)?;
    }
    Ok(())
}

impl Config {
    pub fn load(home: &Path, project: Option<&Path>, scope: &str) -> Result<Self> {
        let (scope, dir, base) = match scope {
            "project" => {
                let base = project
                    .filter(|p| p.is_absolute() && p.is_dir())
                    .context("请选择现有项目")?
                    .to_owned();
                let hidden = base.join(".skillshare");
                let visible = base.join("skillshare");
                let dir = if !hidden.exists() && visible.join("config.yaml").is_file() {
                    visible
                } else {
                    hidden
                };
                ("project", dir, base)
            }
            "global" => {
                let dir = env::var_os("SKILLSHARE_CONFIG")
                    .filter(|v| !v.is_empty())
                    .map(PathBuf::from)
                    .and_then(|p| p.parent().map(Path::to_owned))
                    .unwrap_or_else(|| {
                        env::var_os("XDG_CONFIG_HOME")
                            .filter(|p| !p.is_empty())
                            .map(PathBuf::from)
                            .or_else(|| {
                                if cfg!(windows) {
                                    env::var_os("APPDATA").map(PathBuf::from)
                                } else {
                                    None
                                }
                            })
                            .unwrap_or_else(|| home.join(".config"))
                            .join("skillshare")
                    });
                ("global", dir.clone(), dir)
            }
            _ => bail!("无效的技能范围"),
        };
        let file = if scope == "global" {
            env::var_os("SKILLSHARE_CONFIG")
                .filter(|v| !v.is_empty())
                .map(PathBuf::from)
        } else {
            None
        }
        .unwrap_or_else(|| dir.join("config.yaml"));
        let original = read_optional(&file)?;
        let doc = match &original {
            Some(raw) => serde_yaml::from_slice(raw)
                .with_context(|| format!("无法读取 {}", file.display()))?,
            None => Value::Mapping(Mapping::new()),
        };
        ensure!(doc.is_mapping(), "配置格式错误：{}", file.display());
        let source = doc["sources"]["skills"]
            .as_str()
            .or_else(|| doc["source"].as_str())
            .map(|p| expand(&base, home, p))
            .unwrap_or_else(|| dir.join("skills"));
        Ok(Self {
            scope,
            file,
            base,
            source,
            original,
            doc,
        })
    }

    pub fn file_ignores(&self) -> Result<Vec<&str>> {
        if self.doc["ignore"].is_null() {
            return Ok(Vec::new());
        }
        self.doc["ignore"]
            .as_sequence()
            .context("无效的文件忽略配置")?
            .iter()
            .map(|p| p.as_str().context("忽略规则应为字符串"))
            .collect()
    }

    pub fn exists(&self) -> bool {
        self.original.is_some()
    }

    pub fn targets(&self, home: &Path, targets: &mut Vec<Target>) -> Result<()> {
        let mut entries = Vec::new();
        match &self.doc["targets"] {
            Value::Null => (),
            Value::Mapping(items) => {
                for (key, value) in items {
                    entries.push((key.as_str().context("无效的目标名")?, value));
                }
            }
            Value::Sequence(items) => {
                for entry in items {
                    entries.push((
                        entry
                            .as_str()
                            .or(entry["name"].as_str())
                            .context("缺少目标名称")?,
                        entry,
                    ));
                }
            }
            _ => bail!("targets 配置格式错误：{}", self.file.display()),
        }
        entries.sort_by_key(|(id, _)| {
            !targets
                .iter()
                .any(|t| t.id == format!("{}:{id}", self.scope))
        });
        let by_name: BTreeMap<_, _> = entries.iter().copied().collect();
        for (id, entry) in entries {
            let key = format!("{}:{id}", self.scope);
            let options = entry.get("skills").unwrap_or(entry);
            let existing = targets.iter().position(|t| t.id == key);
            let path = options["path"]
                .as_str()
                .map(|p| expand(&self.base, home, p))
                .or_else(|| {
                    entry["config_dir"]
                        .as_str()
                        .map(|p| expand(&self.base, home, p).join("skills"))
                })
                .or_else(|| existing.map(|index| PathBuf::from(&targets[index].path)));
            let Some(path) = path else { continue };
            let rules = Rules {
                mode: options["mode"]
                    .as_str()
                    .or(self.doc["mode"].as_str())
                    .unwrap_or("merge")
                    .into(),
                naming: options["target_naming"]
                    .as_str()
                    .or(self.doc["target_naming"].as_str())
                    .unwrap_or("flat")
                    .into(),
                include: patterns(&options["include"])?,
                exclude: patterns(&options["exclude"])?,
            };
            let mut t = Target::new(self.scope, id, id, &path);
            t.rules = rules;
            t.configured = options["enabled"].as_bool() != Some(false);
            if let Some(index) = existing {
                t.label = targets[index].label.clone();
                if Path::new(&t.path) != Path::new(&targets[index].path) {
                    // The external config uses this agent's key for a custom path. Keep the
                    // actual CLI location independently selectable under a free config key.
                    let mut key = format!("{id}-native");
                    while let Some(alias) = by_name.get(key.as_str()) {
                        let path = alias.get("skills").unwrap_or(alias)["path"].as_str();
                        if path.is_some_and(|p| {
                            expand(&self.base, home, p) == Path::new(&targets[index].path)
                        }) {
                            break;
                        }
                        key.push_str("-native");
                    }
                    targets[index].id = format!("{}:{key}", self.scope);
                    t.label.push_str("（配置目录）");
                    targets.push(t);
                } else {
                    targets[index] = t;
                }
            } else {
                targets.push(t);
            }
        }
        Ok(())
    }

    pub fn set_target(&mut self, target: &Target, enabled: bool) -> Result<()> {
        if target.configured == enabled {
            return Ok(());
        }
        let id = target.id.split_once(':').context("无效目标")?.1;
        let path = Path::new(&target.path);
        let path = if self.scope == "project" {
            path.strip_prefix(&self.base).unwrap_or(path)
        } else {
            path
        };
        let target_path = Value::String(normalize_path(path));
        let targets = &mut self.doc["targets"];
        let entry = if self.scope == "project" {
            if targets.is_null() {
                *targets = Value::Sequence(Vec::new());
            }
            let entries = targets.as_sequence_mut().context("项目 targets 应为数组")?;
            let index = entries
                .iter()
                .position(|e| e.as_str().or(e["name"].as_str()) == Some(id));
            let idx = index.unwrap_or_else(|| {
                entries.push(Value::Null);
                entries.len() - 1
            });
            let entry = &mut entries[idx];
            if !entry.is_mapping() {
                *entry = Value::Mapping(Mapping::new());
            }
            entry["name"] = id.into();
            entry
        } else {
            if targets.is_null() {
                *targets = Value::Mapping(Mapping::new());
            }
            targets
                .as_mapping_mut()
                .context("全局 targets 应为映射")?
                .entry(id.into())
                .or_insert(Value::Mapping(Mapping::new()))
        };
        // Migrate only this target's legacy fields before adding the resource-specific flag.
        let mapping = entry.as_mapping_mut().context("无效目标配置")?;
        for key in ["path", "mode", "include", "exclude", "target_naming"] {
            if let Some(value) = mapping.remove(key) {
                let skills = mapping
                    .entry("skills".into())
                    .or_insert(Value::Mapping(Mapping::new()));
                skills
                    .as_mapping_mut()
                    .context("无效技能配置")?
                    .entry(key.into())
                    .or_insert(value);
            }
        }
        entry["skills"]["path"] = target_path;
        entry["skills"]["enabled"] = enabled.into();
        fs::create_dir_all(&self.source)?;
        replace(
            &self.file,
            self.original.as_deref(),
            serde_yaml::to_string(&self.doc)?.as_bytes(),
        )
    }
}

fn patterns(value: &Value) -> Result<Vec<glob::Pattern>> {
    if value.is_null() {
        return Ok(Vec::new());
    }
    value
        .as_sequence()
        .context("目标筛选格式错误")?
        .iter()
        .map(|v| {
            Ok(glob::Pattern::new(
                v.as_str().context("目标筛选应为字符串")?,
            )?)
        })
        .collect()
}
