//! Shared worktree search with cancellation and bounded in-memory indexing.

use std::{
    collections::HashMap,
    fs,
    io::{BufRead, BufReader, Read},
    path::{Path, PathBuf},
    sync::{Arc, Mutex, OnceLock},
    time::{Duration, Instant},
};

use superhigh_workspace_fs::{is_binary_control, normalize_path, MAX_TEXT_FILE_BYTES, TEXT_PROBE_BYTES};

mod compact_search_index;
mod models;

use compact_search_index::{IndexBuilder, SearchFileEntries, SearchSnapshot};
pub use models::{ProjectFileMatch, ProjectSearchBuffer, ProjectSearchOptions, ProjectSearchResult, TextSearchMatch};

const IGNORED_DIRS: &[&str] = &[
    ".git",
    "node_modules",
    "target",
    "target-script-tools-staging",
    "dist",
    "build",
    "logs",
    "coverage",
    ".vite",
    ".turbo",
    ".next",
    "out",
    "skills-backup",
];
const MAX_SEARCH_TEXT_FILE_BYTES: u64 = MAX_TEXT_FILE_BYTES;

#[cfg(test)]
struct IndexedSearchFile {
    result: ProjectFileMatch,
    name: String,
    relative: String,
}

struct FileSearchIndex {
    files: Arc<Mutex<SearchFileEntries>>,
    pending_paths: std::collections::BTreeSet<PathBuf>,
    pending_modified: std::collections::BTreeSet<PathBuf>,
    checked_at: Instant,
    built_at: Instant,
    refreshing: bool,
    accessed_at: Instant,
    error: Option<String>,
}

const SEARCH_INDEX_CHECK_INTERVAL: Duration = Duration::from_secs(1);
const SEARCH_INDEX_REBUILD_INTERVAL: Duration = Duration::from_secs(300);

// Watchers may report Windows extended prefixes, separators or casing differently
// from the workspace root. Keys share one lexical form; display paths stay intact.
fn search_path_key(path: &Path) -> PathBuf {
    let value = normalize_path(path);
    #[cfg(windows)]
    let value = value.to_lowercase();
    PathBuf::from(value)
}

fn changed_search_path(path: &Path, changes: &std::collections::BTreeSet<PathBuf>) -> bool {
    path.ancestors().any(|ancestor| changes.contains(ancestor))
}

fn search_branch_intersects(path: &Path, changes: &std::collections::BTreeSet<PathBuf>) -> bool {
    changed_search_path(path, changes) || changes.range(path.to_path_buf()..).next().is_some_and(|changed| changed.starts_with(path))
}

fn search_indexes() -> &'static Mutex<HashMap<PathBuf, FileSearchIndex>> {
    static INDEXES: OnceLock<Mutex<HashMap<PathBuf, FileSearchIndex>>> = OnceLock::new();
    INDEXES.get_or_init(|| Mutex::new(HashMap::new()))
}

// One build per root at a time, so concurrent cold searches wait for a single walk.
fn search_index_build_gate(root: &Path) -> Arc<Mutex<()>> {
    static GATES: OnceLock<Mutex<HashMap<PathBuf, Arc<Mutex<()>>>>> = OnceLock::new();
    let mut gates = GATES.get_or_init(|| Mutex::new(HashMap::new()))
        .lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    Arc::clone(gates.entry(search_path_key(root)).or_default())
}

// Keep typing searches in memory. Only the first search of a root waits for the walk;
// later searches return the current index at once and refresh it in the background
// Native watcher changes refresh only affected branches; a low-frequency full
// rebuild recovers dropped events and changes to inherited ignore configuration.
fn indexed_search_entries(root: &Path) -> anyhow::Result<Arc<Mutex<SearchFileEntries>>> {
    {
        let mut indexes = search_indexes().lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        if let Some(index) = indexes.get_mut(&search_path_key(root)) {
            index.accessed_at = Instant::now();
            if !index.refreshing && index.checked_at.elapsed() >= SEARCH_INDEX_CHECK_INTERVAL
                && (!index.pending_paths.is_empty() || !index.pending_modified.is_empty() || index.built_at.elapsed() >= SEARCH_INDEX_REBUILD_INTERVAL) {
                index.refreshing = true;
                index.checked_at = Instant::now();
                let rebuild = index.built_at.elapsed() >= SEARCH_INDEX_REBUILD_INTERVAL;
                let paths = std::mem::take(&mut index.pending_paths);
                let modified = std::mem::take(&mut index.pending_modified);
                let root = root.to_path_buf();
                std::thread::spawn(move || {
                    refresh_search_index_changes(&root, &paths, &modified, rebuild);
                    update_search_index_paths(&root, &[]);
                });
            }
            return Ok(Arc::clone(&index.files));
        }
    }
    let gate = search_index_build_gate(root);
    let _guard = gate.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    if let Some(index) = search_indexes().lock().unwrap_or_else(|poisoned| poisoned.into_inner()).get(&search_path_key(root)) {
        return Ok(Arc::clone(&index.files));
    }
    make_search_index_room(root);
    build_search_index(root)
}

#[cfg(test)]
fn indexed_search_files(root: &Path) -> Arc<Vec<Arc<IndexedSearchFile>>> {
    let snapshot = indexed_search_entries(root).unwrap().lock().unwrap_or_else(|p| p.into_inner()).snapshot();
    test_search_files(&snapshot)
}

#[cfg(test)]
fn test_search_files(snapshot: &SearchSnapshot) -> Arc<Vec<Arc<IndexedSearchFile>>> {
    Arc::new(snapshot.iter().unwrap().map(|file| {
        let result = file.unwrap().result();
        Arc::new(IndexedSearchFile { name: result.name.to_lowercase(), relative: result.relative_path.to_lowercase(), result })
    }).collect())
}

// A known watcher change must be applied before answering even a single query.
// Wait only on the blocking search worker, checking cancellation while the
// debounced refresh owns the root's build gate.
fn search_index_snapshot(root: &Path, cancelled: &std::sync::atomic::AtomicBool) -> anyhow::Result<Arc<SearchSnapshot>> {
    loop {
        check_search_cancelled(cancelled)?;
        let _ = indexed_search_entries(root)?;
        let ready = {
            let indexes = search_indexes().lock().unwrap_or_else(|p| p.into_inner());
            let index = indexes.get(&search_path_key(root));
            if let Some(error) = index.and_then(|index| index.error.as_ref()) { anyhow::bail!("文件搜索索引更新失败：{error}"); }
            index
                .filter(|index| !index.refreshing && index.pending_paths.is_empty() && index.pending_modified.is_empty())
                .map(|index| Arc::clone(&index.files))
        };
        if let Some(files) = ready {
            return Ok(files.lock().unwrap_or_else(|p| p.into_inner()).snapshot());
        }
        std::thread::sleep(Duration::from_millis(5));
    }
}

/// Builds the search index for `root` ahead of the first search.
pub fn prewarm_search_index(root: &Path) {
    if let Err(error) = indexed_search_entries(root) { eprintln!("[Super High] File search index: {error:#}"); }
}

fn search_ignore_configuration(path: &Path) -> bool {
    matches!(path.file_name().and_then(|name| name.to_str()), Some(".ignore" | ".gitignore" | ".git"))
        || path.ends_with(Path::new(".git/info/exclude"))
}

fn searchable_event_path(root: &Path, path: &Path) -> bool {
    let Ok(relative) = path.strip_prefix(root) else { return false; };
    search_ignore_configuration(path) || relative.ancestors().all(should_visit)
}

pub fn update_search_index_paths(root: &Path, paths: &[PathBuf]) {
    queue_search_index_paths(root, paths, false);
}

pub fn update_search_index_event(root: &Path, event: &notify::Event) {
    if event.need_rescan() {
        update_search_index_paths(root, &[root.to_path_buf()]);
        return;
    }
    let modified = matches!(event.kind, notify::EventKind::Modify(
        notify::event::ModifyKind::Any | notify::event::ModifyKind::Data(_) | notify::event::ModifyKind::Metadata(_)
    ));
    if !matches!(event.kind, notify::EventKind::Access(_)) {
        queue_search_index_paths(root, &event.paths, modified);
    }
}

fn queue_search_index_paths(root: &Path, paths: &[PathBuf], modified: bool) {
    let root_key = search_path_key(root);
    let schedule = {
        let mut indexes = search_indexes().lock().unwrap_or_else(|p| p.into_inner());
        let Some(index) = indexes.get_mut(&search_path_key(root)) else { return; };
        let files = index.files.lock().unwrap_or_else(|p| p.into_inner());
        for path in paths.iter().map(|path| search_path_key(path)).filter(|path| searchable_event_path(&root_key, path)) {
            if !modified || search_ignore_configuration(&path) {
                index.pending_modified.remove(&path);
                index.pending_paths.insert(path);
            } else if !index.pending_paths.contains(&path) && path.strip_prefix(&root_key).ok()
                .is_some_and(|relative| files.get(&normalize_path(relative)).ok().flatten().is_some()) {
                index.pending_modified.insert(path);
            }
        }
        drop(files);
        if index.pending_paths.len() + index.pending_modified.len() > 1024 { index.pending_paths.clear(); index.pending_modified.clear(); index.pending_paths.insert(search_path_key(root)); }
        index.checked_at = Instant::now() - SEARCH_INDEX_CHECK_INTERVAL;
        if !index.refreshing && (!index.pending_paths.is_empty() || !index.pending_modified.is_empty()) { index.refreshing = true; true } else { false }
    };
    if schedule {
        let root = root.to_path_buf();
        std::thread::spawn(move || {
            // Coalesce native bursts before scanning branches; never block the watcher callback.
            std::thread::sleep(Duration::from_millis(200));
            let (paths, modified) = {
                let mut indexes = search_indexes().lock().unwrap_or_else(|p| p.into_inner());
                let Some(index) = indexes.get_mut(&search_path_key(&root)) else { return; };
                (std::mem::take(&mut index.pending_paths), std::mem::take(&mut index.pending_modified))
            };
            refresh_search_index_changes(&root, &paths, &modified, false);
            // Events arriving during a scan belong to the following refresh.
            update_search_index_paths(&root, &[]);
        });
    }
}

#[cfg(test)]
fn refresh_search_index(root: &Path, paths: &std::collections::BTreeSet<PathBuf>, rebuild: bool) {
    refresh_search_index_changes(root, paths, &Default::default(), rebuild);
}

fn refresh_search_index_changes(root: &Path, paths: &std::collections::BTreeSet<PathBuf>, modified: &std::collections::BTreeSet<PathBuf>, rebuild: bool) {
    let gate = search_index_build_gate(root);
    let _guard = gate.lock().unwrap_or_else(|p| p.into_inner());
    let result = (|| -> anyhow::Result<()> {
        if rebuild || paths.contains(&search_path_key(root)) || paths.iter().any(|path| search_ignore_configuration(path)) {
            build_search_index(root)?;
        } else if !paths.is_empty() || !modified.is_empty() {
            let previous = search_indexes().lock().unwrap_or_else(|p| p.into_inner()).get(&search_path_key(root)).map(|index| Arc::clone(&index.files));
            if let Some(previous) = previous { refresh_search_files(root, &previous, paths, modified)?; }
        }
        Ok(())
    })();
    if let Some(index) = search_indexes().lock().unwrap_or_else(|p| p.into_inner()).get_mut(&search_path_key(root)) {
        index.refreshing = false;
        index.error = result.err().map(|error| format!("{error:#}"));
    }
}

fn refresh_search_files(root: &Path, entries: &Mutex<SearchFileEntries>, paths: &std::collections::BTreeSet<PathBuf>, modified: &std::collections::BTreeSet<PathBuf>) -> anyhow::Result<()> {
    let mut files = Vec::new();
    let root_key = search_path_key(root);
    let updates = {
        let entries = entries.lock().unwrap_or_else(|p| p.into_inner());
        modified.iter().filter(|path| !changed_search_path(path, paths))
            .filter_map(|path| path.strip_prefix(&root_key).ok())
            .map(|path| entries.get(&normalize_path(path))).collect::<anyhow::Result<Vec<_>>>()?
    };
    let updates: Vec<_> = updates.into_iter().flatten().map(|file| {
        let key = compact_search_index::relative_key(&file.relative_path);
        let updated = std::fs::metadata(&file.path).ok().filter(|metadata| metadata.is_file()).map(|metadata| {
            let mut result = file;
            result.modified = metadata.modified().ok().and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok()).map(|time| time.as_secs());
            result
        });
        (key, updated)
    }).collect();
    if !paths.is_empty() {
        let branches = paths.clone();
        let mut walker = ignore::WalkBuilder::new(root);
        walker.hidden(false).parents(false).filter_entry(move |entry| {
            (entry.depth() == 0 || should_visit(entry.path())) && search_branch_intersects(&search_path_key(entry.path()), &branches)
        });
        for entry in walker.build().filter_map(Result::ok) {
            let path = entry.path();
            if entry.file_type().is_some_and(|kind| kind.is_file()) && changed_search_path(&search_path_key(path), paths) {
                let relative = normalize_path(path.strip_prefix(root).unwrap_or(path));
                let name = entry.file_name().to_string_lossy().into_owned();
                files.push(ProjectFileMatch {
                    path: normalize_path(path), relative_path: relative, name,
                    modified: entry.metadata().ok().and_then(|m| m.modified().ok()).and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|t| t.as_secs()),
                });
                if files.len() >= 4096 { break; }
            }
        }
    }
    if files.len() >= 4096 {
        *entries.lock().unwrap_or_else(|p| p.into_inner()) = collect_search_entries(root)?;
        return Ok(());
    }
    let mut entries = entries.lock().unwrap_or_else(|p| p.into_inner());
    let branches = paths.iter().filter_map(|path| path.strip_prefix(&root_key).ok()).map(normalize_path).collect::<Vec<_>>();
    entries.remove_branches(&branches)?;
    for file in files { entries.update(compact_search_index::relative_key(&file.relative_path), Some(file))?; }
    for (path, file) in updates { entries.update(path, file)?; }
    entries.compact(root)?;
    Ok(())
}

fn make_search_index_room(root: &Path) {
    if compact_search_index::resident_bytes() < compact_search_index::CACHE_BUDGET / 2 { return; }
    let mut candidates: Vec<_> = search_indexes().lock().unwrap_or_else(|p| p.into_inner()).iter()
        .filter(|(key, index)| **key != search_path_key(root) && index.files.lock().unwrap_or_else(|p| p.into_inner()).memory_bytes() > 0)
        .map(|(key, index)| (index.accessed_at, key.clone(), Arc::clone(&index.files))).collect();
    candidates.sort_by_key(|(accessed, _, _)| *accessed);
    for (_, root, files) in candidates {
        if compact_search_index::resident_bytes() < compact_search_index::CACHE_BUDGET / 2 { break; }
        if let Err(error) = files.lock().unwrap_or_else(|p| p.into_inner()).spill(&root) { eprintln!("[Super High] File search cache: {error:#}"); }
    }
}

fn collect_search_entries(root: &Path) -> anyhow::Result<SearchFileEntries> {
    let (sender, receiver) = std::sync::mpsc::sync_channel::<ProjectFileMatch>(256);
    let collector_root = root.to_path_buf();
    let collector = std::thread::spawn(move || -> anyhow::Result<_> {
        let mut builder = IndexBuilder::new(&collector_root);
        for file in receiver { builder.push(&file)?; }
        builder.finish()
    });
    ignore::WalkBuilder::new(root)
        .hidden(false)
        .parents(false)
        .filter_entry(|entry| entry.depth() == 0 || should_visit(entry.path()))
        .build_parallel()
        .run(|| {
            let sender = sender.clone();
            Box::new(move |entry| {
                let Ok(entry) = entry else { return ignore::WalkState::Continue };
                let path = entry.path();
                let item = match entry.file_type() {
                    Some(kind) if kind.is_dir() => return ignore::WalkState::Continue,
                    Some(kind) if kind.is_file() => {
                        let relative = normalize_path(path.strip_prefix(root).unwrap_or(path));
                        let name = entry.file_name().to_string_lossy().into_owned();
                        ProjectFileMatch { path: normalize_path(path), relative_path: relative, name,
                                modified: entry.metadata().ok().and_then(|metadata| metadata.modified().ok())
                                    .and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok()).map(|time| time.as_secs()) }
                    }
                    _ => return ignore::WalkState::Continue,
                };
                if sender.send(item).is_ok() { ignore::WalkState::Continue } else { ignore::WalkState::Quit }
            })
        });
    drop(sender);
    collector.join().map_err(|_| anyhow::anyhow!("文件索引构建线程意外退出"))?
}

fn build_search_index(root: &Path) -> anyhow::Result<Arc<Mutex<SearchFileEntries>>> {
    let files = Arc::new(Mutex::new(collect_search_entries(root)?));
    let mut indexes = search_indexes().lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    let (pending_paths, pending_modified) = indexes.remove(&search_path_key(root)).map(|index| (index.pending_paths, index.pending_modified)).unwrap_or_default();
    indexes.insert(search_path_key(root), FileSearchIndex {
        files: Arc::clone(&files), pending_paths, pending_modified,
        checked_at: Instant::now(), built_at: Instant::now(), refreshing: false, accessed_at: Instant::now(), error: None,
    });
    Ok(files)
}

struct FileSearchQuery<'a> {
    text: &'a str,
    tokens: Vec<&'a str>,
    abbreviation: Vec<char>,
    allow_path: bool,
}

impl<'a> FileSearchQuery<'a> {
    fn new(text: &'a str, name_only: bool) -> Self {
        let tokens: Vec<_> = text.split_whitespace().collect();
        let allow_path = !name_only || text.contains('/') || tokens.len() > 1;
        let mut abbreviation: Vec<_> = text.chars().collect();
        if abbreviation.len() < 3 || abbreviation.iter().any(|character| character.is_whitespace()) {
            abbreviation.clear();
        }
        Self { text, tokens, abbreviation, allow_path }
    }

    fn score(&self, name: &str, relative: &str) -> Option<usize> {
        let query = self.text;
        if name == query { return Some(0); }
        if name.rsplit_once('.').map(|(stem, _)| stem == query).unwrap_or(false) {
            return Some(1);
        }
        if name.starts_with(query) { return Some(2); }
        if name.contains(query) { return Some(3); }
        if self.allow_path && relative.contains(query) { return Some(4); }
        let haystack = if self.allow_path { relative } else { name };
        if self.tokens.len() > 1 && self.tokens.iter().all(|token| haystack.contains(token)) { return Some(5); }
        // Ordered abbreviation matching (e.g. PEP -> ProjectEditorPanel.vue).
        // Short queries stay literal to avoid flooding results with unrelated files.
        if !self.abbreviation.is_empty() {
            let mut chars = haystack.chars();
            if self.abbreviation.iter().all(|needle| chars.by_ref().any(|value| value == *needle)) {
                return Some(6);
            }
        }
        None
    }
}

#[cfg(test)]
fn file_search_score(file: &IndexedSearchFile, query: &str, name_only: bool) -> Option<usize> {
    FileSearchQuery::new(query, name_only).score(&file.name, &file.relative)
}

pub fn begin_project_search(consumer: Option<&str>) -> Arc<std::sync::atomic::AtomicBool> {
    static QUERIES: OnceLock<Mutex<HashMap<String, std::sync::Weak<std::sync::atomic::AtomicBool>>>> = OnceLock::new();
    let token = Arc::new(std::sync::atomic::AtomicBool::new(false));
    if let Some(consumer) = consumer {
        let mut queries = QUERIES.get_or_init(Default::default).lock().unwrap_or_else(|p| p.into_inner());
        queries.retain(|_, token| token.strong_count() > 0);
        if let Some(previous) = queries.insert(consumer.to_owned(), Arc::downgrade(&token)).and_then(|token| token.upgrade()) {
            previous.store(true, std::sync::atomic::Ordering::Relaxed);
        }
    }
    token
}

fn check_search_cancelled(token: &std::sync::atomic::AtomicBool) -> anyhow::Result<()> {
    anyhow::ensure!(!token.load(std::sync::atomic::Ordering::Relaxed), "search cancelled");
    Ok(())
}

pub fn search_project_files(query: &str, roots: &[String], options: ProjectSearchOptions) -> anyhow::Result<ProjectSearchResult> {
    search_project_files_cancellable(query, roots, options, &std::sync::atomic::AtomicBool::new(false))
}

pub fn search_project_files_cancellable(
    query: &str,
    roots: &[String],
    options: ProjectSearchOptions,
    cancelled: &std::sync::atomic::AtomicBool,
) -> anyhow::Result<ProjectSearchResult> {
    search_project_files_streaming(query, roots, options, cancelled, None)
}

// Only standalone dot-prefixed terms are filters; filenames and paths remain literal queries.
fn split_search_extensions(query: &str) -> (String, Vec<String>) {
    let mut terms = Vec::new();
    let mut extensions = Vec::new();
    for term in query.split_whitespace() {
        let extension = term.strip_prefix('.').filter(|value| !value.is_empty()
            && value.split('.').all(|part| !part.is_empty()
                && part.chars().all(|ch| !ch.is_control() && !matches!(ch, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*'))));
        if extension.is_some() {
            let suffix = term.to_lowercase();
            if !extensions.contains(&suffix) { extensions.push(suffix); }
        } else {
            terms.push(term);
        }
    }
    let text = if extensions.is_empty() { query.trim().to_owned() } else { terms.join(" ") };
    (text, extensions)
}

fn search_extension_matches(extensions: &[String], name: &str) -> bool {
    extensions.is_empty() || {
        let name = name.to_lowercase();
        extensions.iter().any(|suffix| name.ends_with(suffix))
    }
}

pub fn search_project_files_streaming(
    query: &str, roots: &[String], options: ProjectSearchOptions,
    cancelled: &std::sync::atomic::AtomicBool,
    on_batch: Option<&(dyn Fn(Vec<TextSearchMatch>) + Sync)>,
) -> anyhow::Result<ProjectSearchResult> {
    // Dedicated find dialogs preserve literal whitespace/regex semantics.
    let (search_query, extensions) = if options.content_regex || options.preserve_whitespace {
        (query.to_owned(), Vec::new())
    } else {
        split_search_extensions(query)
    };
    let normalized_query = search_query.trim().to_lowercase();
    // Content search is deliberately line based. Rust regex rejects lookaround and backreferences.
    let content_query = search_query.as_str();
    let content_pattern = if options.content_regex { content_query.to_owned() } else { regex::escape(content_query) };
    if options.include_text {
        anyhow::ensure!(!query.contains(['\n', '\r']) && (!options.content_regex || !search_has_newline_escape(query)), "文件搜索仅支持单行表达式；跨行搜索请使用当前文件查找");
    }
    let content_regex = regex::RegexBuilder::new(&content_pattern)
        .case_insensitive(!options.case_sensitive).multi_line(false).build()?;
    let filters = search_include_filters(&options.include_filter)?;
    if query.is_empty() || (!options.preserve_whitespace && normalized_query.is_empty() && extensions.is_empty()) {
        return Ok(ProjectSearchResult {
            files: Vec::new(),
            text_matches: Vec::new(),
        });
    }

    check_search_cancelled(cancelled)?;
    let limit = options.limit.clamp(1, 500);
    let mut files = Vec::new();
    let mut text_matches = Vec::new();

    let file_query = normalized_query.replace('\\', "/");
    let file_matcher = FileSearchQuery::new(&file_query, options.file_name_only);
    let compare = |(left_score, left): &(usize, ProjectFileMatch), (right_score, right): &(usize, ProjectFileMatch)| {
        let order = match options.sort_mode.as_str() {
            "newest" => right.modified.cmp(&left.modified),
            "oldest" => match (left.modified, right.modified) {
                (Some(a), Some(b)) => a.cmp(&b),
                (Some(_), None) => std::cmp::Ordering::Less,
                (None, Some(_)) => std::cmp::Ordering::Greater,
                _ => std::cmp::Ordering::Equal,
            },
            "mostOpened" => options.open_counts.get(&right.path.to_lowercase()).unwrap_or(&0)
                .cmp(options.open_counts.get(&left.path.to_lowercase()).unwrap_or(&0)),
            _ => std::cmp::Ordering::Equal,
        };
        order.then_with(|| left_score.cmp(right_score))
            .then_with(|| left.relative_path.len().cmp(&right.relative_path.len()))
            .then_with(|| left.path.cmp(&right.path))
    };
    let mut ranked = Vec::with_capacity(limit);
    let mut selected_paths = std::collections::HashSet::new();
    let mut snapshots = Vec::with_capacity(roots.len());
    for root in roots {
        check_search_cancelled(cancelled)?;
        snapshots.push(search_index_snapshot(Path::new(root), cancelled)?);
    }
    for index in snapshots.iter().filter(|_| options.include_files) {
        for file in index.iter()? {
            check_search_cancelled(cancelled)?;
            let file = file?;
            let name = file.folded_name();
            if !extensions.is_empty() && !extensions.iter().any(|suffix| name.ends_with(suffix)) { continue; }
            let score = file_matcher.score(&name, "").or_else(|| file_matcher.allow_path.then(|| file.folded_relative()).and_then(|relative| file_matcher.score(&name, &relative)));
            if let Some(score) = score {
                let candidate = (score, file.result());
                let mut eligible = true;
                if selected_paths.contains(candidate.1.path.as_str()) {
                    let existing = ranked.iter().position(|(_, existing): &(usize, ProjectFileMatch)| existing.path == candidate.1.path).expect("selected search path");
                    if compare(&ranked[existing], &candidate) != std::cmp::Ordering::Greater { eligible = false; }
                    else { ranked.remove(existing); }
                }
                let position = ranked.binary_search_by(|entry| compare(entry, &candidate)).unwrap_or_else(|position| position);
                if eligible && position < limit {
                    selected_paths.insert(candidate.1.path.clone());
                    ranked.insert(position, candidate);
                    if ranked.len() > limit {
                        if let Some((_, removed)) = ranked.pop() { selected_paths.remove(removed.path.as_str()); }
                    }
                }
            }
        }
    }
    if options.include_text && !content_query.is_empty() {
        let mut buffer_paths = std::collections::HashSet::new();
        let mut buffer_candidates = Vec::new();
        for buffer in &options.buffers {
            check_search_cancelled(cancelled)?;
            let key = search_path_key(Path::new(&buffer.path));
            let Some(root) = roots.iter().map(|root| search_path_key(Path::new(root)))
                .find(|root| key.starts_with(root)) else { continue; };
            if !buffer_paths.insert(key) { continue; }
            let path = normalize_path(Path::new(&buffer.path));
            let relative: PathBuf = Path::new(&path).components().skip(root.components().count()).collect();
            buffer_candidates.push((ProjectFileMatch {
                name: Path::new(&path).file_name().unwrap_or_default().to_string_lossy().into_owned(),
                path, relative_path: normalize_path(&relative), modified: None,
            }, buffer.content.as_str()));
        }
        let mut scanned = std::collections::HashSet::new();
        // Open text snapshots take precedence, including unsaved files absent from the index.
        // Pull candidates lazily: a limit or cancellation never walks the rest of a million-file index.
        let indexed = snapshots.iter().map(|index| index.iter()).collect::<anyhow::Result<Vec<_>>>()?;
        let mut candidate_error = None;
        let mut candidates = buffer_candidates.iter().map(|(file, text)| (file.clone(), Some(*text)))
            .chain(indexed.into_iter().flatten().map_while(|file| match file {
                Ok(file) => Some(file.result()), Err(error) => { candidate_error = Some(error); None }
            }).filter(|file| buffer_paths.is_empty() || !buffer_paths.contains(&search_path_key(Path::new(&file.path))))
                .map(|file| (file, None)))
            .take_while(|_| !cancelled.load(std::sync::atomic::Ordering::Relaxed))
            .filter(|(file, _)| search_extension_matches(&extensions, &file.name))
            .filter(|(file, _)| snapshots.len() == 1 || scanned.insert(file.path.clone()))
            .filter(|(file, _)| search_filter_matches(&filters, &file.relative_path));
        // Reuse four workers; only one four-file batch is in flight, preserving index order.
        let (jobs, receiver) = std::sync::mpsc::sync_channel::<(usize, ProjectFileMatch, Option<&str>)>(4);
        let receiver = std::sync::Mutex::new(receiver);
        let (completed, results) = std::sync::mpsc::sync_channel(4);
        std::thread::scope(|scope| {
            for _ in 0..4 {
                let receiver = &receiver;
                let completed = completed.clone();
                let pattern = &content_regex;
                let options = &options;
                scope.spawn(move || loop {
                    let job = receiver.lock().unwrap().recv();
                    let Ok((index, file, buffer)) = job else { break; };
                    let mut rows = Vec::new();
                    if !cancelled.load(std::sync::atomic::Ordering::Relaxed) {
                        let full_lines = options.full_content_lines && on_batch.is_none();
                        if let Some(text) = buffer {
                            collect_reader_matches(std::io::Cursor::new(text.as_bytes()), &file.path,
                                &file.relative_path, pattern, &mut rows, limit, full_lines, options.whole_word, cancelled);
                        } else {
                            let path = Path::new(&file.path);
                            if is_probably_text(path) && is_searchable_text(path) {
                                collect_text_matches(path, &file.path, &file.relative_path,
                                    pattern, &mut rows, limit, full_lines, options.whole_word, cancelled);
                            }
                        }
                    }
                    if completed.send((index, rows)).is_err() { break; }
                });
            }
            drop(completed);
            loop {
                if cancelled.load(std::sync::atomic::Ordering::Relaxed) { break; }
                let mut count = 0;
                for _ in 0..4 {
                    let Some((file, buffer)) = candidates.next() else { break; };
                    jobs.send((count, file, buffer)).expect("content search workers");
                    count += 1;
                }
                if count == 0 { break; }
                let mut batches: Vec<_> = (0..count).map(|_| results.recv().expect("content search result")).collect();
                batches.sort_by_key(|(index, _)| *index);
                for (_, rows) in batches {
                    let rows: Vec<_> = rows.into_iter().take(limit - text_matches.len()).collect();
                    if let Some(send) = on_batch {
                        // Previews are bounded to 2 KiB; at most 16 rows per IPC message.
                        for chunk in rows.chunks(16) { if !chunk.is_empty() { send(chunk.to_vec()); } }
                    }
                    text_matches.extend(rows);
                }
                if text_matches.len() >= limit { break; }
            }
            drop(jobs);
        });
        drop(candidates);
        if let Some(error) = candidate_error { return Err(error); }
    }
    check_search_cancelled(cancelled)?;
    let mut seen = std::collections::HashSet::new();
    files.extend(ranked.into_iter().map(|(_, file)| file)
        .filter(|file| seen.insert(file.path.clone())).take(limit));

    Ok(ProjectSearchResult {
        files,
        text_matches,
    })
}

fn should_visit(path: &Path) -> bool {
    let name = path
        .file_name()
        .map(|value| value.to_string_lossy().to_string())
        .unwrap_or_default();
    // Derived workspace data and run logs must never become input to its own search index.
    if (name.eq_ignore_ascii_case("cache") || name.eq_ignore_ascii_case("log"))
        && path.parent().and_then(Path::file_name)
            .is_some_and(|parent| parent.eq_ignore_ascii_case(".superhigh"))
    {
        return false;
    }
    !IGNORED_DIRS
        .iter()
        .any(|ignored| ignored.eq_ignore_ascii_case(&name))
}

fn is_searchable_text(path: &Path) -> bool {
    fs::metadata(path)
        .map(|metadata| metadata.is_file() && metadata.len() <= MAX_SEARCH_TEXT_FILE_BYTES)
        .unwrap_or(false)
}

fn search_has_newline_escape(query: &str) -> bool {
    let mut chars = query.chars();
    while let Some(character) = chars.next() {
        if character == '\\' && matches!(chars.next(), Some('n' | 'r')) { return true; }
    }
    false
}

fn search_include_filters(filter: &str) -> anyhow::Result<Vec<(bool, regex::Regex)>> {
    if matches!(filter.trim(), "" | "*" | "*.*") { return Ok(Vec::new()); }
    filter.split(|c: char| c.is_whitespace() || c == ',' || c == ';')
        .filter(|pattern| !pattern.is_empty())
        .map(|pattern| {
            let pattern = pattern.replace('\\', "/");
            let source = regex::escape(&pattern).replace("\\*", ".*").replace("\\?", ".");
            Ok((pattern.contains('/'), regex::RegexBuilder::new(&format!("^{source}$")).case_insensitive(true).build()?))
        }).collect()
}

fn search_filter_matches(filters: &[(bool, regex::Regex)], relative: &str) -> bool {
    filters.is_empty() || filters.iter().any(|(path, pattern)| {
        pattern.is_match(if *path { relative } else { relative.rsplit('/').next().unwrap_or(relative) })
    })
}

fn collect_text_matches(
    path: &Path,
    full_path: &str,
    relative_path: &str,
    pattern: &regex::Regex,
    text_matches: &mut Vec<TextSearchMatch>,
    max_matches: usize,
    full_content_lines: bool,
    whole_word: bool,
    cancelled: &std::sync::atomic::AtomicBool,
) {
    let Ok(file) = fs::File::open(path) else {
        return;
    };
    collect_reader_matches(BufReader::new(file), full_path, relative_path, pattern, text_matches,
        max_matches, full_content_lines, whole_word, cancelled);
}

fn collect_reader_matches(
    mut reader: impl BufRead,
    full_path: &str, relative_path: &str, pattern: &regex::Regex,
    text_matches: &mut Vec<TextSearchMatch>, max_matches: usize,
    full_content_lines: bool, whole_word: bool,
    cancelled: &std::sync::atomic::AtomicBool,
) {
    let mut index = 0;
    loop {
        if text_matches.len() >= max_matches || cancelled.load(std::sync::atomic::Ordering::Relaxed) {
            break;
        }
        let mut bytes = Vec::new();
        loop {
            if cancelled.load(std::sync::atomic::Ordering::Relaxed) { return; }
            let Ok(buffer) = reader.fill_buf() else { return; };
            if buffer.is_empty() { break; }
            let length = buffer.iter().position(|byte| *byte == b'\n').map(|position| position + 1).unwrap_or(buffer.len());
            let newline = buffer[length - 1] == b'\n';
            bytes.extend_from_slice(&buffer[..length]);
            reader.consume(length);
            if newline { break; }
        }
        if bytes.is_empty() { break; }
        let Ok(line) = String::from_utf8(bytes) else { return; };
        let line = line.trim_end_matches(['\r', '\n']);
        if let Some(found) = pattern.find_iter(line).find(|found| !whole_word || {
            // Match the current-file JavaScript \w boundaries: ASCII letters, digits and underscore.
            let word = |c: char| c.is_ascii_alphanumeric() || c == '_';
            !line[..found.start()].chars().next_back().is_some_and(word)
                && !line[found.end()..].chars().next().is_some_and(word)
        }) {
            let column = found.start();
            text_matches.push(TextSearchMatch {
                path: full_path.to_string(),
                relative_path: relative_path.to_string(),
                line_number: index + 1,
                column: line[..column].encode_utf16().count() + 1,
                preview: if full_content_lines { line.trim().to_owned() } else {
                    line.chars().skip(line[..column].chars().count().saturating_sub(100)).take(500).collect::<String>().trim().to_owned()
                },
            });
        }
        index += 1;
    }
}

fn is_probably_text(path: &Path) -> bool {
    let extension = path
        .extension()
        .and_then(|value| value.to_str())
        .unwrap_or("")
        .to_lowercase();
    if matches!(
        extension.as_str(),
        "png"
            | "jpg"
            | "jpeg"
            | "gif"
            | "webp"
            | "ico"
            | "dll"
            | "exe"
            | "zip"
            | "7z"
            | "rar"
            | "tar"
            | "gz"
            | "pdf"
            | "doc"
            | "docx"
            | "xls"
            | "xlsx"
            | "ppt"
            | "pptx"
            | "jar"
            | "class"
            | "dat"
            | "db"
            | "sqlite"
            | "mca"
            | "mcr"
            | "nbt"
            | "so"
            | "dylib"
            | "pyd"
            | "bin"
            | "bmp" | "avif" | "tif" | "tiff"
            | "mp4" | "m4v" | "mov" | "webm" | "mkv" | "avi" | "wmv"
            | "mpg" | "mpeg" | "ogv" | "flv"
            | "mp3" | "wav" | "flac" | "ogg" | "oga" | "m4a" | "aac" | "wma" | "opus"
    ) {
        return false;
    }
    let Ok(file) = fs::File::open(path) else {
        return false;
    };
    let mut sample = Vec::with_capacity(TEXT_PROBE_BYTES as usize);
    if file.take(TEXT_PROBE_BYTES).read_to_end(&mut sample).is_err()
        || sample.iter().any(|byte| is_binary_control(*byte)) {
        return false;
    }
    match std::str::from_utf8(&sample) {
        Ok(_) => true,
        // The bounded sample can end in the middle of a valid UTF-8 character.
        Err(error) => error.error_len().is_none() && sample.len() == TEXT_PROBE_BYTES as usize,
    }
}

#[cfg(test)]
mod tests;
