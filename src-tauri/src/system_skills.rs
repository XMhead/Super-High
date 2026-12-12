use std::{fs, io::Write, path::PathBuf};

use anyhow::Result;

include!(concat!(env!("OUT_DIR"), "/system_skills.rs"));

/// Materialize the bundled source at a stable path so existing Agent links survive upgrades.
pub(crate) fn root(app: &tauri::AppHandle) -> Result<PathBuf> {
    let root = crate::db::app_data_dir(app)?.join("system-skills");
    materialize(&root)?;
    Ok(root)
}

fn materialize(root: &std::path::Path) -> Result<()> {
    for &(relative, content) in FILES {
        let guide = root.join(relative);
        let directory = guide.parent().unwrap();
        fs::create_dir_all(directory)?;
        if fs::read(&guide).ok().as_deref() != Some(content) {
            let mut file = tempfile::NamedTempFile::new_in(directory)?;
            file.write_all(content)?;
            file.persist(guide)?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn installed_skills_include_repository_dependencies_and_restore_bundled_files() {
        let temp = tempfile::tempdir().unwrap();
        materialize(temp.path()).unwrap();
        for name in [
            "superhigh-workspace",
            "cc-switch",
            "superhigh-github",
            "superhigh-public-publish",
            "skillshare",
        ] {
            assert!(temp.path().join(name).join("SKILL.md").is_file(), "{name}");
        }
        let script = temp
            .path()
            .join("superhigh-public-publish/scripts/verify-public.ps1");
        assert!(script.is_file());
        fs::write(&script, "outdated").unwrap();
        materialize(temp.path()).unwrap();
        assert_ne!(fs::read_to_string(script).unwrap(), "outdated");
        for &(relative, content) in FILES {
            assert_eq!(fs::read(temp.path().join(relative)).unwrap(), content);
        }
    }
}
