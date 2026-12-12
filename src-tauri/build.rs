use std::{env, fs, path::Path};

// Keep the repository skills as the source of truth, including scripts and references.
// Generate include_bytes! entries so an installed build needs no source checkout.
fn collect(root: &Path, directory: &Path, entries: &mut Vec<(String, String)>) {
    println!("cargo:rerun-if-changed={}", directory.display());
    let mut children: Vec<_> = fs::read_dir(directory)
        .unwrap()
        .map(|e| e.unwrap())
        .collect();
    children.sort_by_key(|e| e.file_name());
    for entry in children {
        let path = entry.path();
        let name = entry.file_name();
        let name = name.to_string_lossy();
        if name.starts_with('.') || matches!(name.as_ref(), "__pycache__" | "node_modules") {
            continue;
        }
        assert!(
            !entry.file_type().unwrap().is_symlink(),
            "Bundled skills must contain real files: {}",
            path.display()
        );
        if path.is_dir() {
            collect(root, &path, entries);
        } else if !matches!(
            path.extension().and_then(|e| e.to_str()),
            Some("pyc" | "pyo")
        ) {
            entries.push((
                path.strip_prefix(root)
                    .unwrap()
                    .to_string_lossy()
                    .replace('\\', "/"),
                path.canonicalize().unwrap().to_string_lossy().into_owned(),
            ));
        }
    }
}

fn main() {
    let manifest = env::var_os("CARGO_MANIFEST_DIR").unwrap();
    let manifest = Path::new(&manifest);
    let mut entries = Vec::new();
    for root in [
        manifest.join("system-skills"),
        manifest.join("../.codex/skills"),
    ] {
        collect(&root, &root, &mut entries);
    }
    entries.sort_by(|a, b| a.0.cmp(&b.0));
    for pair in entries.windows(2) {
        assert_ne!(pair[0].0, pair[1].0, "Duplicate bundled skill path");
    }
    let mut generated = String::from("const FILES: &[(&str, &[u8])] = &[\n");
    for (relative, absolute) in entries {
        generated.push_str(&format!("({relative:?}, include_bytes!({absolute:?})),\n"));
    }
    generated.push_str("];\n");
    fs::write(
        Path::new(&env::var_os("OUT_DIR").unwrap()).join("system_skills.rs"),
        generated,
    )
    .unwrap();
    tauri_build::build()
}
