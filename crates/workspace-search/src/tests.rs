use super::{search_project_files, ProjectSearchOptions, MAX_SEARCH_TEXT_FILE_BYTES};

#[test]
fn search_extension_queries_filter_before_name_ranking_and_text_io() {
    let directory = tempfile::tempdir().unwrap();
    for name in ["角色.YAML", "角色.yml", "角色.json", "角色.yaml.bak", "角色.txt"] {
        std::fs::write(directory.path().join(name), "needle .yaml").unwrap();
    }
    let roots = [directory.path().to_string_lossy().into_owned()];
    let only_types = search_project_files(".yaml .YML", &roots, Default::default()).unwrap();
    assert_eq!(only_types.files.len(), 2);
    assert!(only_types.text_matches.is_empty());
    let named = search_project_files("角色 .yaml .yml", &roots, Default::default()).unwrap();
    assert_eq!(named.files.len(), 2);
    assert!(named.files.iter().all(|file| file.name == "角色.YAML" || file.name == "角色.yml"));
    let json = search_project_files(".JSON needle", &roots, ProjectSearchOptions {
        include_filter: "*.json".into(), limit: 1, ..Default::default()
    }).unwrap();
    assert_eq!(json.text_matches.len(), 1);
    assert!(json.text_matches[0].path.ends_with("角色.json"));
    let buffer = search_project_files("needle .YML", &roots, ProjectSearchOptions {
        buffers: vec![crate::models::ProjectSearchBuffer {
            path: directory.path().join("unsaved.YmL").to_string_lossy().into_owned(),
            content: "needle unsaved".into(),
        }], limit: 1, ..Default::default()
    }).unwrap();
    assert_eq!(buffer.text_matches.len(), 1);
    assert!(buffer.text_matches[0].path.ends_with("unsaved.YmL"));
    assert_eq!(super::split_search_extensions("file.json").0, "file.json");
    assert!(super::split_search_extensions(". ../dir .json/config").1.is_empty());
    assert_eq!(super::split_search_extensions(".tar.gz .env").1, vec![".tar.gz", ".env"]);
    for options in [ProjectSearchOptions { preserve_whitespace: true, ..Default::default() },
        ProjectSearchOptions { content_regex: true, ..Default::default() }] {
        assert_eq!(search_project_files(".yaml", &roots, options).unwrap().text_matches.len(), 5);
    }
    let custom_root = tempfile::tempdir().unwrap();
    std::fs::write(custom_root.path().join("custom.Foo@BAR"), "body").unwrap();
    std::fs::write(custom_root.path().join("other.json"), "body").unwrap();
    let custom = search_project_files(".foo@bar .JSON", &[custom_root.path().to_string_lossy().into_owned()], Default::default()).unwrap();
    assert_eq!(custom.files.len(), 2);
}

#[test]
fn search_skips_oversized_text_content_but_keeps_file_name_match() {
    let directory = tempfile::tempdir().unwrap();
    let large_file_path = directory.path().join("needle-large-log.txt");
    let oversized_content = vec![b'x'; (MAX_SEARCH_TEXT_FILE_BYTES + 1) as usize];
    std::fs::write(&large_file_path, oversized_content).unwrap();

    let result = search_project_files(
        "needle",
        &[directory.path().to_string_lossy().to_string()],
        ProjectSearchOptions::default(),
    )
    .unwrap();

    assert_eq!(result.files.len(), 1);
    assert!(result.files[0]
        .relative_path
        .ends_with("needle-large-log.txt"));
    assert!(result.text_matches.is_empty());
}

#[test]
fn content_search_filters_before_limit_and_supports_regex_alternation() {
    let directory = tempfile::tempdir().unwrap();
    std::fs::write(directory.path().join("first.txt"), "alpha\n".repeat(600)).unwrap();
    std::fs::write(directory.path().join("wanted.rs"), "alphabet\nBETA\n😀 beta\n").unwrap();
    let roots = [directory.path().to_string_lossy().into_owned()];
    let result = search_project_files("alpha|beta", &roots, ProjectSearchOptions {
        content_regex: true, include_filter: "*.rs".into(), whole_word: true, limit: 2,
        ..Default::default()
    }).unwrap();
    assert_eq!(result.text_matches.len(), 2);
    assert_eq!(result.text_matches[0].line_number, 2);
    assert_eq!(result.text_matches[1].column, 4);
    let chars = search_project_files("[ab]", &roots, ProjectSearchOptions {
        content_regex: true, include_filter: "*.rs".into(), case_sensitive: true,
        ..Default::default()
    }).unwrap();
    assert_eq!(chars.text_matches.len(), 2);
    for unsupported in ["(?=alpha)", "(alpha)\\1", "alpha\\nbeta"] {
        assert!(search_project_files(unsupported, &roots, ProjectSearchOptions {
            content_regex: true, ..Default::default()
        }).is_err());
    }
}

#[test]
fn content_search_preserves_legacy_trim_and_supports_exact_whitespace() {
    let directory = tempfile::tempdir().unwrap();
    std::fs::write(directory.path().join("body.txt"), "needle\n needle \n\\n\n").unwrap();
    let roots = [directory.path().to_string_lossy().into_owned()];
    assert_eq!(search_project_files(" needle ", &roots, Default::default()).unwrap().text_matches.len(), 2);
    let exact = search_project_files(" needle ", &roots, ProjectSearchOptions {
        preserve_whitespace: true, include_filter: "*.rs *".into(), ..Default::default()
    }).unwrap();
    assert_eq!(exact.text_matches.len(), 1);
    assert_eq!(exact.text_matches[0].line_number, 2);
    assert_eq!(search_project_files("\\n", &roots, Default::default()).unwrap().text_matches.len(), 1);
}

#[test]
fn content_search_buffers_override_disk_and_include_unsaved_paths_before_limit() {
    let directory = tempfile::tempdir().unwrap();
    let path = directory.path().join("saved.txt");
    std::fs::write(&path, "needle stale disk").unwrap();
    let new_path = directory.path().join("not-saved.txt");
    let outside = tempfile::tempdir().unwrap();
    let roots = [directory.path().to_string_lossy().into_owned()];
    let options = || ProjectSearchOptions {
        include_files: false, include_filter: "*.txt".into(),
        buffers: vec![
            crate::models::ProjectSearchBuffer { path: path.to_string_lossy().into_owned(), content: "edited without match".into() },
            crate::models::ProjectSearchBuffer { path: new_path.to_string_lossy().into_owned(), content: "😀 needle new buffer".into() },
            crate::models::ProjectSearchBuffer { path: outside.path().join("outside.txt").to_string_lossy().into_owned(), content: "needle outside scope".into() },
            crate::models::ProjectSearchBuffer { path: directory.path().join("filtered.rs").to_string_lossy().into_owned(), content: "needle wrong glob".into() },
        ], ..Default::default()
    };
    let result = search_project_files("needle", &roots, options()).unwrap();
    assert!(result.files.is_empty());
    assert_eq!(result.text_matches.len(), 1);
    assert_eq!(result.text_matches[0].path, super::normalize_path(&new_path));
    assert_eq!(result.text_matches[0].column, 4);
    let mut limited = options();
    limited.limit = 1;
    limited.buffers[0].content = "needle edited buffer".into();
    let result = search_project_files("needle", &roots, limited).unwrap();
    assert_eq!(result.text_matches.len(), 1);
    assert_eq!(result.text_matches[0].preview, "needle edited buffer");
    assert_eq!(std::fs::read_to_string(path).unwrap(), "needle stale disk");
    assert!(!new_path.exists());
}

#[test]
fn content_search_whole_word_matches_existing_javascript_ascii_boundaries() {
    let directory = tempfile::tempdir().unwrap();
    std::fs::write(directory.path().join("body.txt"), "中文\n中文文本\na中文\n中文_\n").unwrap();
    let result = search_project_files("中文", &[directory.path().to_string_lossy().into_owned()], ProjectSearchOptions {
        whole_word: true, include_files: false, ..Default::default()
    }).unwrap();
    // Chinese neighbours are non-word characters in the existing JS whole-word mode.
    assert_eq!(result.text_matches.iter().map(|row| row.line_number).collect::<Vec<_>>(), vec![1, 2]);
    assert!(result.files.is_empty());
}

#[test]
fn content_search_streams_ordered_bounded_rows_and_observes_cancellation() {
    let directory = tempfile::tempdir().unwrap();
    std::fs::write(directory.path().join("body.txt"), format!("needle{}\n", "x".repeat(20_000)).repeat(40)).unwrap();
    let roots = [directory.path().to_string_lossy().into_owned()];
    let cancelled = std::sync::atomic::AtomicBool::new(false);
    let batches = std::sync::Mutex::new(Vec::new());
    let send = |rows: Vec<crate::models::TextSearchMatch>| {
        assert!(rows.len() <= 16);
        assert!(rows.iter().all(|row| row.preview.len() <= 2000));
        batches.lock().unwrap().extend(rows);
    };
    let result = super::search_project_files_streaming("needle", &roots, Default::default(), &cancelled, Some(&send)).unwrap();
    assert_eq!(result.text_matches.len(), 40);
    assert_eq!(batches.lock().unwrap().iter().map(|row| row.line_number).collect::<Vec<_>>(), (1..=40).collect::<Vec<_>>());
    let cancel = |_rows| { cancelled.store(true, std::sync::atomic::Ordering::Relaxed); };
    assert!(super::search_project_files_streaming("needle", &roots, Default::default(), &cancelled, Some(&cancel)).is_err());
}

#[test]
fn file_name_search_can_skip_text_content() {
    let directory = tempfile::tempdir().unwrap();
    std::fs::write(directory.path().join("plain.txt"), "needle only in body").unwrap();
    std::fs::write(directory.path().join("needle-name.txt"), "body").unwrap();

    let result = search_project_files(
        "needle",
        &[directory.path().to_string_lossy().to_string()],
        ProjectSearchOptions {
            include_text: false,
            file_name_only: false,
            limit: 80, ..ProjectSearchOptions::default()
        },
    )
    .unwrap();

    assert_eq!(result.files.len(), 1);
    assert!(result.files[0].relative_path.ends_with("needle-name.txt"));
    assert!(result.text_matches.is_empty());
}

#[test]
fn file_search_sorts_all_candidates_before_limit() {
    let directory = tempfile::tempdir().unwrap();
    for (name, seconds) in [("file-old.txt", 100), ("file-new.txt", 200)] {
        let path = directory.path().join(name);
        std::fs::write(&path, "content").unwrap();
        std::fs::File::options().write(true).open(path).unwrap().set_times(
            std::fs::FileTimes::new().set_modified(std::time::UNIX_EPOCH + std::time::Duration::from_secs(seconds))
        ).unwrap();
    }
    let roots = vec![directory.path().to_string_lossy().to_string()];
    for (mode, expected) in [("newest", "file-new.txt"), ("oldest", "file-old.txt"), ("mostOpened", "file-old.txt")] {
        let counts = [(super::normalize_path(&directory.path().join("file-old.txt")).to_lowercase(), 5)].into_iter().collect();
        let result = search_project_files("file", &roots, ProjectSearchOptions {
            include_text: false, file_name_only: true, limit: 1, sort_mode: mode.into(), open_counts: counts, ..Default::default()
        }).unwrap();
        assert_eq!(result.files[0].name, expected);
        assert!(result.files[0].modified.is_some());
    }
}

#[test]
fn disk_backed_search_preserves_rankings_content_filters_and_unsaved_buffers() {
    let directory = tempfile::tempdir().unwrap();
    let root = directory.path();
    for index in 0..75 {
        let path = root.join(format!("Body-{index:03}.TXT"));
        std::fs::write(&path, format!("needle {index}\nsecond line")).unwrap();
        std::fs::File::options().write(true).open(&path).unwrap().set_times(
            std::fs::FileTimes::new().set_modified(std::time::UNIX_EPOCH + std::time::Duration::from_secs(index))).unwrap();
    }
    let roots = [root.to_string_lossy().into_owned()];
    let cases: Vec<_> = ["name", "newest", "oldest", "mostOpened"].into_iter().map(|mode| ("body .txt", ProjectSearchOptions {
        sort_mode: mode.into(), include_text: false, limit: 17,
        open_counts: [(super::normalize_path(&root.join("Body-054.TXT")).to_lowercase(), 50)].into_iter().collect(), ..Default::default()
    })).chain(std::iter::once(("needle", ProjectSearchOptions {
        include_filter: "Body-0*.TXT".into(), limit: 25,
        buffers: vec![crate::models::ProjectSearchBuffer { path: super::normalize_path(&root.join("Body-000.TXT")), content: "unsaved needle".into() }], ..Default::default()
    }))).collect();
    let before: Vec<_> = cases.iter().map(|(query, options)| serde_json::to_value(search_project_files(query, &roots, options.clone()).unwrap()).unwrap()).collect();
    super::indexed_search_entries(root).unwrap().lock().unwrap().spill(root).unwrap();
    for ((query, options), expected) in cases.into_iter().zip(before) {
        assert_eq!(serde_json::to_value(search_project_files(query, &roots, options).unwrap()).unwrap(), expected);
    }
}

#[test]
#[ignore]
fn benchmark_workspace_search_index() {
    let root = std::env::var("SUPERHIGH_INDEX_BENCH_ROOT").expect("SUPERHIGH_INDEX_BENCH_ROOT");
    let started = std::time::Instant::now();
    let entries = super::indexed_search_entries(std::path::Path::new(&root)).unwrap();
    let build_ms = started.elapsed().as_millis();
    let (snapshot, memory_bytes) = { let mut entries = entries.lock().unwrap(); (entries.snapshot(), entries.memory_bytes()) };
    let files = snapshot.iter().unwrap().map(|file| file.unwrap()).count();
    let mut queries = Vec::new();
    for query in ["完整配置.yml", "body .png", ".bbmodel", "SuperModel/怪物", "不存在的搜索标记-20261113"] {
        let started = std::time::Instant::now();
        let result = search_project_files(query, &[root.clone()], ProjectSearchOptions { include_text: false, limit: 25, ..Default::default() }).unwrap();
        queries.push(serde_json::json!({"query":query,"elapsedMs":started.elapsed().as_millis(),"files":result.files}));
    }
    println!("SEARCH_INDEX_BENCH {}", serde_json::json!({"root":root,"files":files,"indexBytes":memory_bytes,"buildMs":build_ms,"residentIndexBytes":super::compact_search_index::resident_bytes(),"queries":queries}));
}

#[test]
fn file_name_only_search_ignores_parent_directories() {
    let directory = tempfile::tempdir().unwrap();
    let parent = directory.path().join("needle-parent");
    std::fs::create_dir_all(&parent).unwrap();
    std::fs::write(parent.join("plain.txt"), "body").unwrap();
    std::fs::write(directory.path().join("needle-name.txt"), "body").unwrap();

    let result = search_project_files(
        "needle",
        &[directory.path().to_string_lossy().to_string()],
        ProjectSearchOptions {
            include_text: false,
            file_name_only: true,
            limit: 80, ..ProjectSearchOptions::default()
        },
    )
    .unwrap();

    assert_eq!(result.files.len(), 1);
    assert!(result.files[0].relative_path.ends_with("needle-name.txt"));
}

#[test]
fn file_search_includes_project_config_and_skips_build_staging() {
    let directory = tempfile::tempdir().unwrap();
    for folder in [".superhigh/editor", ".vscode", "target-script-tools-staging"] {
        std::fs::create_dir_all(directory.path().join(folder)).unwrap();
        std::fs::write(directory.path().join(folder).join("settings.json"), "{}").unwrap();
    }
    let result = search_project_files("settings", &[directory.path().to_string_lossy().to_string()],
        ProjectSearchOptions { include_text: false, file_name_only: true, limit: 80, ..ProjectSearchOptions::default()}).unwrap();
    assert_eq!(result.files.len(), 2);
    assert!(result.files.iter().all(|file| !file.relative_path.contains("staging")));
}

#[test]
fn file_search_excludes_workspace_cache_but_keeps_other_cache_directories() {
    let directory = tempfile::tempdir().unwrap();
    for folder in [".superhigh/cache/nested", ".superhigh/log/agents-updater", ".superhigh/editor", "src/cache", "child/.superhigh/cache"] {
        std::fs::create_dir_all(directory.path().join(folder)).unwrap();
        std::fs::write(directory.path().join(folder).join("needle.json"), "needle").unwrap();
    }
    let result = search_project_files("needle", &[directory.path().to_string_lossy().to_string()],
        ProjectSearchOptions { include_text: true, file_name_only: true, limit: 80, ..ProjectSearchOptions::default() }).unwrap();
    assert_eq!(result.files.len(), 2);
    assert_eq!(result.text_matches.len(), 2);
    assert!(result.files.iter().all(|file| !file.relative_path.contains(".superhigh/cache") && !file.relative_path.contains(".superhigh/log")));
}

#[test]
fn file_search_ranks_exact_before_limit_and_supports_paths_tokens_abbreviations() {
    let directory = tempfile::tempdir().unwrap();
    std::fs::create_dir_all(directory.path().join("src/components")).unwrap();
    for name in ["ProjectEditorPanel.vue", "ProjectEditorPanelExtra.vue", "Other.vue"] {
        std::fs::write(directory.path().join("src/components").join(name), "body").unwrap();
    }
    let roots = vec![directory.path().to_string_lossy().to_string()];
    let search = |query| search_project_files(query, &roots, ProjectSearchOptions {
        include_text: false, file_name_only: true, limit: 1, ..ProjectSearchOptions::default()
    }).unwrap();
    assert_eq!(search("ProjectEditorPanel").files[0].name, "ProjectEditorPanel.vue");
    for (query, expected_name) in [
        ("src/components/Other", "Other.vue"),
        ("components Other", "Other.vue"),
        ("PEP", "ProjectEditorPanel.vue"),
    ] {
        let result = search(query);
        assert_eq!(result.files.len(), 1, "{query}");
        assert_eq!(result.files[0].name, expected_name, "{query}");
    }
    let index = super::indexed_search_entries(directory.path()).unwrap().lock().unwrap().snapshot();
    assert!(std::sync::Arc::ptr_eq(&index, &super::indexed_search_entries(directory.path()).unwrap().lock().unwrap().snapshot()));
    std::fs::write(directory.path().join("new-file.txt"), "body").unwrap();
    super::update_search_index_paths(directory.path(), &[directory.path().join("new-file.txt")]);
    std::thread::sleep(std::time::Duration::from_millis(1100));
    // The first search after the check interval returns the current index and refreshes in the background.
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(5);
    while search("new-file").files.first().map(|file| file.name.as_str()) != Some("new-file.txt") {
        assert!(std::time::Instant::now() < deadline, "background refresh did not pick up new-file.txt");
        std::thread::sleep(std::time::Duration::from_millis(50));
    }
}

#[test]
fn top_k_matches_full_sort_for_all_modes_and_overlapping_roots() {
    let directory = tempfile::tempdir().unwrap();
    let nested = directory.path().join("nested");
    std::fs::create_dir(&nested).unwrap();
    let mut counts = std::collections::HashMap::new();
    for i in 0..700 {
        let path = nested.join(format!("file-{i:04}.txt"));
        std::fs::write(&path, "").unwrap();
        std::fs::File::options().write(true).open(&path).unwrap().set_times(
            std::fs::FileTimes::new().set_modified(std::time::UNIX_EPOCH + std::time::Duration::from_secs((i % 17 + 100) as u64))).unwrap();
        counts.insert(super::normalize_path(&path).to_lowercase(), (i % 13) as u64);
    }
    let roots = vec![directory.path().to_string_lossy().into_owned(), nested.to_string_lossy().into_owned()];
    for mode in ["name", "newest", "oldest", "mostOpened"] {
        let options = ProjectSearchOptions { include_text: false, limit: 17, sort_mode: mode.into(), open_counts: counts.clone(), ..Default::default() };
        let mut all: Vec<_> = roots.iter().flat_map(|root| super::indexed_search_files(std::path::Path::new(root)).as_ref().clone()).collect();
        all.sort_by(|left, right| {
            let order = match mode {
                "newest" => right.result.modified.cmp(&left.result.modified),
                "oldest" => left.result.modified.cmp(&right.result.modified),
                "mostOpened" => counts.get(&right.result.path.to_lowercase()).cmp(&counts.get(&left.result.path.to_lowercase())),
                _ => std::cmp::Ordering::Equal,
            };
            order.then_with(|| super::file_search_score(left, "file", false).cmp(&super::file_search_score(right, "file", false)))
                .then_with(|| left.result.relative_path.len().cmp(&right.result.relative_path.len()))
                .then_with(|| left.result.path.cmp(&right.result.path))
        });
        let mut seen = std::collections::HashSet::new();
        let expected: Vec<_> = all.into_iter().filter(|file| seen.insert(file.result.path.clone())).take(17).map(|file| file.result.path.clone()).collect();
        let actual = search_project_files("file", &roots, options).unwrap();
        assert_eq!(actual.files.into_iter().map(|file| file.path).collect::<Vec<_>>(), expected, "{mode}");
    }
}

#[test]
fn search_cancellation_is_scoped_and_stops_text_io() {
    let first = super::begin_project_search(Some("cancel-test-a"));
    let other = super::begin_project_search(Some("cancel-test-b"));
    let _latest = super::begin_project_search(Some("cancel-test-a"));
    assert!(super::check_search_cancelled(&first).is_err());
    assert!(super::check_search_cancelled(&other).is_ok());
    let directory = tempfile::tempdir().unwrap();
    let path = directory.path().join("body.txt");
    std::fs::write(&path, "needle").unwrap();
    let mut matches = Vec::new();
    super::collect_text_matches(&path, "body.txt", "body.txt", &regex::Regex::new("needle").unwrap(), &mut matches, 20, false, false, &first);
    assert!(matches.is_empty());
    assert!(super::search_project_files_cancellable("needle", &[], Default::default(), &first).is_err());
}

#[test]
fn content_search_matches_after_preview_cutoff() {
    let directory = tempfile::tempdir().unwrap();
    std::fs::write(directory.path().join("body.txt"), format!("{}needle{}", "x".repeat(9000), "y".repeat(9000))).unwrap();
    let result = search_project_files("needle", &[directory.path().to_string_lossy().into_owned()], Default::default()).unwrap();
    assert_eq!(result.text_matches.len(), 1);
    assert!(result.text_matches[0].preview.contains("needle"));
    assert!(result.text_matches[0].preview.chars().count() <= 500);
    assert_eq!(result.text_matches[0].column, 9001);
}

#[test]
fn full_content_lines_preserve_far_context_for_js_validation() {
    let directory = tempfile::tempdir().unwrap();
    let line = format!("BEGIN needle {} END", "x".repeat(9000));
    std::fs::write(directory.path().join("body.txt"), &line).unwrap();
    let result = search_project_files("needle", &[directory.path().to_string_lossy().into_owned()], ProjectSearchOptions {
        full_content_lines: true, ..Default::default()
    }).unwrap();
    assert_eq!(result.text_matches[0].preview, line);
}

#[test]
fn incremental_refresh_reuses_unchanged_file_allocations() {
    let directory = tempfile::tempdir().unwrap();
    let root = directory.path();
    let changed = root.join("changed.txt");
    std::fs::write(&changed, "old").unwrap();
    std::fs::write(root.join("keep.txt"), "untouched").unwrap();
    let entries = super::indexed_search_entries(root).unwrap();
    let before = entries.lock().unwrap().snapshot();
    std::fs::write(&changed, "new").unwrap();
    super::search_indexes().lock().unwrap().remove(&super::search_path_key(root));
    let paths = [super::search_path_key(&changed)].into_iter().collect();
    super::refresh_search_files(root, &entries, &paths, &Default::default()).unwrap();
    let after = entries.lock().unwrap().snapshot();
    assert!(entries.lock().unwrap().shares_storage(&before));
    let before = super::test_search_files(&before);
    let after = super::test_search_files(&after);
    assert_eq!(before.iter().find(|file| file.name == "keep.txt").unwrap().result.path, after.iter().find(|file| file.name == "keep.txt").unwrap().result.path);
}

#[test]
fn content_events_skip_ignored_files_and_only_update_indexed_metadata() {
    let directory = tempfile::tempdir().unwrap();
    let root = directory.path();
    let keep = root.join("keep.txt");
    let ignored = root.join("ignored.log");
    std::fs::write(root.join(".ignore"), "*.log\n").unwrap();
    std::fs::write(&keep, "body").unwrap();
    std::fs::write(&ignored, "log").unwrap();
    let entries = super::indexed_search_entries(root).unwrap();
    let before = entries.lock().unwrap().snapshot();
    for _ in 0..40 {
        super::update_search_index_event(root, &notify::Event::new(notify::EventKind::Modify(notify::event::ModifyKind::Any)).add_path(ignored.clone()));
    }
    assert!(std::sync::Arc::ptr_eq(&before, &entries.lock().unwrap().snapshot()));
    {
        let indexes = super::search_indexes().lock().unwrap();
        let index = indexes.get(&super::search_path_key(root)).unwrap();
        assert!(!index.refreshing);
        assert!(index.pending_paths.is_empty() && index.pending_modified.is_empty());
    }
    std::fs::File::options().write(true).open(&keep).unwrap().set_times(
        std::fs::FileTimes::new().set_modified(std::time::UNIX_EPOCH + std::time::Duration::from_secs(123))).unwrap();
    super::refresh_search_files(root, &entries, &Default::default(), &[super::search_path_key(&keep)].into_iter().collect()).unwrap();
    assert!(entries.lock().unwrap().snapshot.is_none());
    assert_eq!(entries.lock().unwrap().get("keep.txt").unwrap().unwrap().modified, Some(123));
    assert_ne!(super::test_search_files(&before).iter().find(|file| file.name == "keep.txt").unwrap().result.modified, Some(123));
}

#[test]
fn incremental_paths_preserve_nested_ignore_and_same_prefix_siblings() {
    let directory = tempfile::tempdir().unwrap();
    let root = directory.path();
    for name in ["folder", "folder-other"] { std::fs::create_dir(root.join(name)).unwrap(); }
    std::fs::write(root.join(".ignore"), "*.log\n").unwrap();
    std::fs::write(root.join("folder/.ignore"), "!allowed.log\n").unwrap();
    std::fs::write(root.join("folder/old.txt"), "").unwrap();
    std::fs::write(root.join("folder-other/keep.txt"), "").unwrap();
    let entries = super::indexed_search_entries(root).unwrap();
    std::fs::write(root.join("folder/allowed.log"), "").unwrap();
    std::fs::write(root.join("folder/ignored.log"), "").unwrap();
    let paths = [super::search_path_key(&root.join("folder"))].into_iter().collect();
    super::refresh_search_files(root, &entries, &paths, &Default::default()).unwrap();
    let snapshot = super::test_search_files(&entries.lock().unwrap().snapshot());
    assert!(snapshot.iter().any(|file| file.name == "allowed.log"));
    assert!(!snapshot.iter().any(|file| file.name == "ignored.log"));
    assert!(snapshot.iter().any(|file| file.name == "keep.txt"));
    std::fs::remove_dir_all(root.join("folder")).unwrap();
    super::refresh_search_files(root, &entries, &paths, &Default::default()).unwrap();
    assert!(super::test_search_files(&entries.lock().unwrap().snapshot()).iter().any(|file| file.name == "keep.txt"));
    assert!(!super::test_search_files(&entries.lock().unwrap().snapshot()).iter().any(|file| file.name == "allowed.log"));
}

#[test]
fn search_events_skip_ignored_ancestors_but_keep_config_and_unexpanded_paths() {
    let root = super::search_path_key(std::path::Path::new("root"));
    for relative in ["node_modules/package/index.js", "target/debug/build.log", ".superhigh/cache/index.json", ".superhigh/log/run.txt"] {
        assert!(!super::searchable_event_path(&root, &root.join(relative)), "{relative}");
    }
    for relative in ["src/unexpanded/child.txt", ".vscode/settings.json", ".superhigh/editor/layout.json", ".ignore", "nested/.gitignore", ".git/info/exclude"] {
        assert!(super::searchable_event_path(&root, &root.join(relative)), "{relative}");
    }
    assert!(!super::searchable_event_path(&root, std::path::Path::new("other/file.txt")));
}

#[test]
fn changed_prefix_lookup_uses_component_ancestors() {
    let root = std::path::Path::new("root");
    let changes = [root.join("folder"), root.join("single.txt")].into_iter().collect();
    assert!(super::changed_search_path(&root.join("folder/child.txt"), &changes));
    assert!(super::changed_search_path(&root.join("single.txt"), &changes));
    assert!(!super::changed_search_path(&root.join("folder-other/child.txt"), &changes));
    assert!(super::search_branch_intersects(root, &changes));
    assert!(!super::search_branch_intersects(&root.join("unrelated"), &changes));
}

#[cfg(windows)]
#[test]
fn watcher_keys_accept_extended_prefix_and_different_windows_case() {
    let directory = tempfile::tempdir().unwrap();
    let root = directory.path();
    super::prewarm_search_index(root);
    let path = root.join("needle.txt");
    std::fs::write(&path, "").unwrap();
    let alternate_root = std::path::PathBuf::from(super::normalize_path(root).to_uppercase());
    let alternate_path = std::path::PathBuf::from(format!("\\\\?\\{}", super::normalize_path(&path).replace('/', "\\").to_uppercase()));
    super::update_search_index_paths(&alternate_root, &[alternate_path]);
    let result = search_project_files("needle", &[root.to_string_lossy().into_owned()], Default::default()).unwrap();
    assert_eq!(result.files.len(), 1);
}

#[test]
fn watcher_event_is_visible_to_the_immediate_single_query() {
    let directory = tempfile::tempdir().unwrap();
    let root = directory.path();
    super::prewarm_search_index(root);
    let path = root.join("needle.txt");
    std::fs::write(&path, "").unwrap();
    super::update_search_index_paths(root, &[path.clone()]);
    let roots = [root.to_string_lossy().into_owned()];
    let query = || search_project_files("needle", &roots, ProjectSearchOptions { include_text: false, ..Default::default() }).unwrap();
    assert_eq!(query().files.len(), 1);
    let renamed = root.join("needle-renamed.txt");
    std::fs::rename(&path, &renamed).unwrap();
    super::update_search_index_paths(root, &[path, renamed.clone()]);
    assert_eq!(query().files[0].name, "needle-renamed.txt");
    std::fs::remove_file(&renamed).unwrap();
    super::update_search_index_paths(root, &[renamed]);
    assert!(query().files.is_empty());
}

#[test]
fn watcher_updates_create_delete_directory_rename_and_ignore() {
    let directory = tempfile::tempdir().unwrap();
    let root = directory.path();
    super::prewarm_search_index(root);
    let old = root.join("old");
    let new = root.join("new");
    std::fs::create_dir(&old).unwrap();
    std::fs::write(old.join("needle.txt"), "body").unwrap();
    let refresh = |paths: Vec<std::path::PathBuf>| {
        super::update_search_index_paths(root, &paths);
        let pending = {
            let mut indexes = super::search_indexes().lock().unwrap();
            std::mem::take(&mut indexes.get_mut(&super::search_path_key(root)).unwrap().pending_paths)
        };
        super::refresh_search_index(root, &pending, false);
    };
    refresh(vec![old.clone()]);
    assert_eq!(super::indexed_search_files(root).len(), 1);
    std::fs::rename(&old, &new).unwrap();
    refresh(vec![old, new.clone()]);
    assert_eq!(super::indexed_search_files(root)[0].result.relative_path, "new/needle.txt");
    let ignore = root.join(".ignore");
    std::fs::write(&ignore, "new/\n").unwrap();
    refresh(vec![ignore.clone()]);
    assert!(!super::indexed_search_files(root).iter().any(|file| file.name == "needle.txt"));
    std::fs::write(&ignore, "").unwrap();
    refresh(vec![ignore]);
    assert!(super::indexed_search_files(root).iter().any(|file| file.name == "needle.txt"));
    std::fs::remove_file(new.join("needle.txt")).unwrap();
    refresh(vec![new.join("needle.txt")]);
    assert!(!super::indexed_search_files(root).iter().any(|file| file.name == "needle.txt"));
    // Recovery walk catches a dropped watcher event.
    std::fs::write(new.join("lost.txt"), "").unwrap();
    super::refresh_search_index(root, &Default::default(), true);
    assert!(super::indexed_search_files(root).iter().any(|file| file.name == "lost.txt"));
}

#[test]
fn file_search_honors_ignore_file() {
    let directory = tempfile::tempdir().unwrap();
    std::fs::create_dir_all(directory.path().join("反编译")).unwrap();
    std::fs::write(directory.path().join(".ignore"), "/反编译/\n**/*.jar\n").unwrap();
    std::fs::write(directory.path().join("反编译").join("完整配置.yml"), "a: 1").unwrap();
    std::fs::write(directory.path().join("完整配置.yml"), "a: 1").unwrap();
    std::fs::write(directory.path().join("完整配置.jar"), "").unwrap();
    let result = search_project_files("完整配置", &[directory.path().to_string_lossy().to_string()],
        ProjectSearchOptions { include_text: false, file_name_only: true, limit: 80, ..ProjectSearchOptions::default()}).unwrap();
    assert_eq!(result.files.len(), 1);
    assert_eq!(result.files[0].relative_path, "完整配置.yml");
}
