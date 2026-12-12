use std::{
    fs,
    path::{Path, PathBuf},
    sync::Mutex,
};

use anyhow::Context;
use rusqlite::{params, Connection, OptionalExtension};
use tauri::Manager;

use crate::models::{AppSettings, MemoCursor, MemoPage, MemoRecord, RecentProject};

pub struct AppDb {
    connection: Mutex<Connection>,
}

#[derive(Debug, Clone)]
pub struct MobileHostInstance {
    pub instance_id: String,
    pub process_id: u32,
    pub port: u16,
    pub active_project_path: Option<String>,
}

impl AppDb {
    pub fn new(base_dir: &Path) -> anyhow::Result<Self> {
        fs::create_dir_all(base_dir).context("failed to create app data directory")?;
        let db_path = base_dir.join(superhigh_memos::DATABASE_FILE);
        let connection = Connection::open(db_path).context("failed to open sqlite database")?;
        let db = Self {
            connection: Mutex::new(connection),
        };
        db.migrate().map_err(|error| anyhow::anyhow!("failed to migrate app database in {}: {error:#}", base_dir.display()))?;
        Ok(db)
    }

    fn migrate(&self) -> anyhow::Result<()> {
        let connection = self.connection.lock().unwrap();
        connection.execute_batch(
            r#"
      CREATE TABLE IF NOT EXISTS recent_projects (
        path TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        last_opened_at TEXT NOT NULL
      );

      -- Keep legacy second-only timestamps sortable with new fixed-precision UTC timestamps.
      UPDATE recent_projects
      SET last_opened_at = substr(last_opened_at, 1, 19) || '.000000000Z'
      WHERE last_opened_at GLOB '????-??-??T??:??:??Z';

      CREATE TABLE IF NOT EXISTS project_data_registry (
        path TEXT PRIMARY KEY
      );
      INSERT OR IGNORE INTO project_data_registry (path) SELECT path FROM recent_projects;

      CREATE TABLE IF NOT EXISTS app_settings (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS mobile_host_state (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        enabled INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS mobile_host_instances (
        instance_id TEXT PRIMARY KEY,
        process_id INTEGER NOT NULL,
        port INTEGER NOT NULL,
        active_project_path TEXT,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS mobile_pairing_identity (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        private_key BLOB NOT NULL
      );

      CREATE TABLE IF NOT EXISTS mobile_paired_devices (
        device_id TEXT PRIMARY KEY,
        label TEXT NOT NULL,
        token_hash BLOB NOT NULL UNIQUE
      );

      CREATE TABLE IF NOT EXISTS cli_history_files (
        path TEXT PRIMARY KEY,
        mtime_ms INTEGER NOT NULL,
        size INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS cli_history_file_cursors (
        path TEXT PRIMARY KEY,
        cursor INTEGER NOT NULL,
        line_count INTEGER NOT NULL,
        cwd TEXT NOT NULL DEFAULT ''
      );

      CREATE TABLE IF NOT EXISTS cli_history_messages (
        id TEXT PRIMARY KEY,
        source TEXT NOT NULL,
        file_path TEXT NOT NULL,
        content TEXT NOT NULL,
        timestamp TEXT NOT NULL,
        cwd TEXT NOT NULL DEFAULT ''
      );

      CREATE INDEX IF NOT EXISTS idx_cli_history_messages_ts ON cli_history_messages(timestamp DESC);
      CREATE INDEX IF NOT EXISTS idx_cli_history_messages_file ON cli_history_messages(file_path);

      CREATE TABLE IF NOT EXISTS cli_history_meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
      "#,
        ).context("failed to create app tables")?;
        superhigh_memos::migrate(&connection).context("failed to migrate memos")?;
        Ok(())
    }

    pub fn with_connection<T>(
        &self,
        f: impl FnOnce(&Connection) -> anyhow::Result<T>,
    ) -> anyhow::Result<T> {
        let connection = self.connection.lock().unwrap();
        f(&connection)
    }

    pub fn list_recent_projects(&self) -> anyhow::Result<Vec<RecentProject>> {
        let connection = self.connection.lock().unwrap();
        let mut statement = connection.prepare(
      "SELECT path, name, last_opened_at FROM recent_projects ORDER BY last_opened_at DESC LIMIT 12",
    )?;
        let rows = statement.query_map([], |row| {
            Ok(RecentProject {
                path: row.get(0)?,
                name: row.get(1)?,
                last_opened_at: row.get(2)?,
            })
        })?;
        let mut items = Vec::new();
        for row in rows {
            items.push(row?);
        }
        Ok(items)
    }

    pub fn upsert_recent_project(&self, project: &RecentProject) -> anyhow::Result<()> {
        let connection = self.connection.lock().unwrap();
        connection.execute(
            "INSERT OR IGNORE INTO project_data_registry (path) VALUES (?1)",
            params![project.path],
        )?;
        connection.execute(
            r#"
      INSERT INTO recent_projects (path, name, last_opened_at)
      VALUES (?1, ?2, ?3)
      ON CONFLICT(path) DO UPDATE SET
        name = excluded.name,
        last_opened_at = excluded.last_opened_at
      "#,
            params![project.path, project.name, project.last_opened_at],
        )?;
        Ok(())
    }

    pub fn remove_recent_project(&self, path: &str) -> anyhow::Result<()> {
        let connection = self.connection.lock().unwrap();
        connection.execute("DELETE FROM recent_projects WHERE path = ?1", params![path])?;
        Ok(())
    }

    pub fn touch_recent_project(&self, path: &str, last_opened_at: &str) -> anyhow::Result<()> {
        let connection = self.connection.lock().unwrap();
        connection.execute(
            "UPDATE recent_projects SET last_opened_at = ?2 WHERE path = ?1",
            params![path, last_opened_at],
        )?;
        Ok(())
    }

    pub fn mobile_host_enabled(&self) -> anyhow::Result<bool> {
        self.with_connection(|connection| {
            Ok(connection
                .query_row("SELECT enabled FROM mobile_host_state WHERE id = 1", [], |row| {
                    row.get(0)
                })
                .optional()?
                .unwrap_or(false))
        })
    }

    pub fn set_mobile_host_enabled(&self, enabled: bool) -> anyhow::Result<()> {
        self.with_connection(|connection| {
            connection.execute(
                "INSERT INTO mobile_host_state (id, enabled) VALUES (1, ?1) ON CONFLICT(id) DO UPDATE SET enabled = excluded.enabled",
                params![enabled],
            )?;
            Ok(())
        })
    }

    pub fn upsert_mobile_host_instance(
        &self,
        instance_id: &str,
        process_id: u32,
        port: u16,
        active_project_path: Option<&str>,
    ) -> anyhow::Result<()> {
        self.with_connection(|connection| {
            connection.execute(
                "DELETE FROM mobile_host_instances WHERE process_id = ?1 AND instance_id <> ?2",
                params![i64::from(process_id), instance_id],
            )?;
            connection.execute(
                r#"
                INSERT INTO mobile_host_instances (instance_id, process_id, port, active_project_path, updated_at)
                VALUES (?1, ?2, ?3, ?4, CAST(unixepoch('subsec') * 1000 AS INTEGER))
                ON CONFLICT(instance_id) DO UPDATE SET
                  process_id = excluded.process_id,
                  port = excluded.port,
                  active_project_path = excluded.active_project_path,
                  updated_at = excluded.updated_at
                "#,
                params![instance_id, i64::from(process_id), i64::from(port), active_project_path],
            )?;
            Ok(())
        })
    }

    pub fn remove_mobile_host_instance(&self, instance_id: &str) -> anyhow::Result<()> {
        self.with_connection(|connection| {
            connection.execute(
                "DELETE FROM mobile_host_instances WHERE instance_id = ?1",
                params![instance_id],
            )?;
            Ok(())
        })
    }

    pub fn list_mobile_host_instances(&self) -> anyhow::Result<Vec<MobileHostInstance>> {
        self.with_connection(|connection| {
            let mut statement = connection.prepare(
                "SELECT instance_id, process_id, port, active_project_path FROM mobile_host_instances ORDER BY updated_at DESC",
            )?;
            let rows = statement.query_map([], |row| {
                Ok(MobileHostInstance {
                    instance_id: row.get(0)?,
                    process_id: u32::try_from(row.get::<_, i64>(1)?).map_err(|error| {
                        rusqlite::Error::FromSqlConversionFailure(1, rusqlite::types::Type::Integer, Box::new(error))
                    })?,
                    port: u16::try_from(row.get::<_, i64>(2)?).map_err(|error| {
                        rusqlite::Error::FromSqlConversionFailure(2, rusqlite::types::Type::Integer, Box::new(error))
                    })?,
                    active_project_path: row.get(3)?,
                })
            })?;
            let mut instances = Vec::new();
            for row in rows {
                instances.push(row?);
            }
            Ok(instances)
        })
    }

    pub fn load_settings(&self) -> anyhow::Result<AppSettings> {
        let connection = self.connection.lock().unwrap();
        let json: Option<String> = connection
            .query_row("SELECT json FROM app_settings WHERE id = 1", [], |row| {
                row.get(0)
            })
            .ok();
        if let Some(value) = json {
            Ok(serde_json::from_str(&value).context("failed to deserialize settings")?)
        } else {
            Ok(AppSettings::default())
        }
    }

    pub fn patch_mobile_preferences(&self, theme_id: Option<String>, hidden_cli_provider_ids: Option<Vec<String>>) -> anyhow::Result<AppSettings> {
        let connection = self.connection.lock().unwrap();
        let json: Option<String> = connection.query_row("SELECT json FROM app_settings WHERE id = 1", [], |row| row.get(0)).optional()?;
        let mut value = match json {
            Some(json) => serde_json::from_str::<serde_json::Value>(&json)?,
            None => serde_json::to_value(AppSettings::default())?,
        };
        let object = value.as_object_mut().context("settings must be an object")?;
        if let Some(theme_id) = theme_id { object.insert("themeId".into(), serde_json::json!(theme_id)); }
        if let Some(ids) = hidden_cli_provider_ids { object.insert("hiddenCliProviderIds".into(), serde_json::json!(ids)); }
        let settings: AppSettings = serde_json::from_value(value.clone())?;
        connection.execute("INSERT INTO app_settings (id, json) VALUES (1, ?1) ON CONFLICT(id) DO UPDATE SET json = excluded.json", params![serde_json::to_string(&value)?])?;
        Ok(settings)
    }

    pub fn save_settings(&self, settings: &AppSettings) -> anyhow::Result<AppSettings> {
        let connection = self.connection.lock().unwrap();
        let json = serde_json::to_string(settings)?;
        connection.execute(
            r#"
      INSERT INTO app_settings (id, json) VALUES (1, ?1)
      ON CONFLICT(id) DO UPDATE SET json = excluded.json
      "#,
            params![json],
        )?;
        Ok(settings.clone())
    }

    pub fn list_memos(
        &self,
        query: Option<&str>,
        created_from: Option<&str>,
        created_before: Option<&str>,
        category: Option<&str>,
    ) -> anyhow::Result<Vec<MemoRecord>> {
        let connection = self.connection.lock().unwrap();
        superhigh_memos::list_memos(&connection, query, created_from, created_before, category)
    }

    pub fn list_memo_page(
        &self, query: Option<&str>, created_from: Option<&str>,
        created_before: Option<&str>, category: Option<&str>,
        cursor: Option<&MemoCursor>, backwards: bool, anchor_id: Option<&str>,
        order: Option<&superhigh_memos::MemoOrder>,
    ) -> anyhow::Result<MemoPage> {
        let connection = self.connection.lock().unwrap();
        superhigh_memos::list_memo_page(&connection, query, created_from, created_before, category, cursor, backwards, anchor_id, order)
    }

    pub fn list_memo_categories(&self) -> anyhow::Result<Vec<String>> {
        let connection = self.connection.lock().unwrap();
        superhigh_memos::list_memo_categories(&connection)
    }

    pub fn create_memo_category(&self, name: &str) -> anyhow::Result<Vec<String>> {
        let connection = self.connection.lock().unwrap();
        superhigh_memos::create_memo_category(&connection, name)
    }

    pub fn create_memo(&self, category: &str) -> anyhow::Result<MemoRecord> {
        let connection = self.connection.lock().unwrap();
        superhigh_memos::create_memo(&connection, category)
    }

    pub fn get_memo(&self, id: &str) -> anyhow::Result<MemoRecord> {
        let connection = self.connection.lock().unwrap();
        superhigh_memos::get_memo(&connection, id)
    }

    pub fn rename_memo_category(&self, name: &str, new_name: &str) -> anyhow::Result<()> {
        let mut connection = self.connection.lock().unwrap();
        superhigh_memos::rename_memo_category(&mut connection, name, new_name)
    }

    pub fn delete_memo_category(&self, name: &str) -> anyhow::Result<()> {
        let mut connection = self.connection.lock().unwrap();
        superhigh_memos::delete_memo_category(&mut connection, name)
    }

    pub fn update_memo(&self, id: &str, title: &str, content: &str, category: &str, attachments: &[String]) -> anyhow::Result<MemoRecord> {
        let connection = self.connection.lock().unwrap();
        superhigh_memos::update_memo(&connection, id, title, content, category, attachments)
    }

    pub fn delete_memo(&self, id: &str) -> anyhow::Result<()> {
        let connection = self.connection.lock().unwrap();
        superhigh_memos::delete_memo(&connection, id)
    }
}

pub fn app_data_dir(app_handle: &tauri::AppHandle) -> anyhow::Result<PathBuf> {
    let base = app_handle
        .path()
        .app_data_dir()
        .context("failed to resolve app data directory")?;
    Ok(base)
}

#[cfg(test)]
mod tests {
    use super::AppDb;
    use rusqlite::params;

    #[test]
    fn registration_survives_removal_from_recents_and_imports_legacy_history() {
        use crate::models::RecentProject;
        use std::path::PathBuf;

        let temp = tempfile::tempdir().unwrap();
        let database = temp.path().join("super-high.db");
        let old = rusqlite::Connection::open(&database).unwrap();
        old.execute_batch("CREATE TABLE recent_projects(path TEXT PRIMARY KEY, name TEXT NOT NULL, last_opened_at TEXT NOT NULL);
            INSERT INTO recent_projects VALUES ('D:/legacy', 'legacy', 'now');").unwrap();
        drop(old);
        let db = AppDb::new(temp.path()).unwrap();
        db.remove_recent_project("D:/legacy").unwrap();
        db.upsert_recent_project(&RecentProject {
            path: "D:/new".into(),
            name: "new".into(),
            last_opened_at: "now".into(),
        }).unwrap();
        db.remove_recent_project("D:/new").unwrap();
        assert_eq!(
            crate::project_data_cleanup::registered_projects(&database).unwrap(),
            vec![PathBuf::from("D:/legacy"), PathBuf::from("D:/new")]
        );
    }

    #[test]
    fn recent_workspace_activation_survives_restart_and_orders_subsecond_switches() {
        let directory = tempfile::tempdir().unwrap();
        let db = AppDb::new(directory.path()).unwrap();
        for path in ["D:/One", "D:/Two"] {
            db.upsert_recent_project(&crate::models::RecentProject {
                path: path.into(),
                name: path.rsplit('/').next().unwrap().into(),
                last_opened_at: "2026-11-13T00:00:00Z".into(),
            }).unwrap();
        }
        drop(db);

        // Opening an existing database must normalize legacy timestamps before a cached switch.
        let db = AppDb::new(directory.path()).unwrap();
        db.touch_recent_project("D:/Two", "2026-11-13T00:00:00.000000001Z").unwrap();
        assert_eq!(db.list_recent_projects().unwrap()[0].path, "D:/Two");
        db.touch_recent_project("D:/One", "2026-11-13T00:00:00.000000002Z").unwrap();
        db.touch_recent_project("D:/Two", "2026-11-13T00:00:00.000000003Z").unwrap();
        db.touch_recent_project("D:/One", "2026-11-13T00:00:00.000000004Z").unwrap();
        db.touch_recent_project("D:/Unknown", "2026-11-13T00:00:01.000000000Z").unwrap();
        drop(db);

        let db = AppDb::new(directory.path()).unwrap();
        let projects = db.list_recent_projects().unwrap();
        assert_eq!(projects.len(), 2);
        assert_eq!(projects[0].path, "D:/One");
        assert_eq!(projects[0].name, "One");
        assert_eq!(projects[0].last_opened_at, "2026-11-13T00:00:00.000000004Z");
        assert_eq!(projects[1].path, "D:/Two");
        assert_eq!(projects[1].last_opened_at, "2026-11-13T00:00:00.000000003Z");
    }

    #[test]
    fn mobile_host_enabled_survives_restart_and_settings_save() {
        let directory = tempfile::tempdir().unwrap();
        let db = AppDb::new(directory.path()).unwrap();
        assert!(!db.mobile_host_enabled().unwrap());
        let mut settings = db.load_settings().unwrap();
        settings.mobile_host.port = 10321;
        settings.mobile_host.token = "paired-token".into();
        db.save_settings(&settings).unwrap();
        db.set_mobile_host_enabled(true).unwrap();
        db.save_settings(&settings).unwrap();
        drop(db);

        let db = AppDb::new(directory.path()).unwrap();
        assert!(db.mobile_host_enabled().unwrap());
        assert_eq!(db.load_settings().unwrap().mobile_host, settings.mobile_host);
        db.set_mobile_host_enabled(false).unwrap();
        drop(db);

        let db = AppDb::new(directory.path()).unwrap();
        assert!(!db.mobile_host_enabled().unwrap());
        assert_eq!(db.load_settings().unwrap().mobile_host, settings.mobile_host);
    }

    #[test]
    fn mobile_host_migration_keeps_old_installations_disabled() {
        let directory = tempfile::tempdir().unwrap();
        let connection = rusqlite::Connection::open(directory.path().join("super-high.db")).unwrap();
        connection.execute_batch("CREATE TABLE app_settings (id INTEGER PRIMARY KEY CHECK (id = 1), json TEXT NOT NULL); INSERT INTO app_settings (id, json) VALUES (1, '{}');").unwrap();
        drop(connection);

        let db = AppDb::new(directory.path()).unwrap();
        assert!(!db.mobile_host_enabled().unwrap());
        assert!(db.load_settings().is_ok());
    }

    #[test]
    fn mobile_host_instances_track_each_workspace_and_replace_reused_process_ids() {
        let directory = tempfile::tempdir().unwrap();
        let db = AppDb::new(directory.path()).unwrap();
        db.upsert_mobile_host_instance("first", 41, 10320, Some("D:/工作区甲")).unwrap();
        db.upsert_mobile_host_instance("second", 42, 43125, Some("D:/工作区乙")).unwrap();
        let instances = db.list_mobile_host_instances().unwrap();
        assert_eq!(instances.len(), 2);
        assert!(instances.iter().any(|instance| instance.port == 43125
            && instance.active_project_path.as_deref() == Some("D:/工作区乙")));

        db.upsert_mobile_host_instance("replacement", 42, 44000, Some("D:/new")).unwrap();
        let instances = db.list_mobile_host_instances().unwrap();
        assert_eq!(instances.len(), 2);
        assert!(!instances.iter().any(|instance| instance.instance_id == "second"));
        db.remove_mobile_host_instance("replacement").unwrap();
        assert_eq!(db.list_mobile_host_instances().unwrap().len(), 1);
    }

    fn insert_memo(db: &AppDb, id: &str, title: &str, content: &str, created_at: &str) {
        let connection = db.connection.lock().unwrap();
        connection
            .execute(
                "INSERT INTO memos (id, title, content, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?4)",
                params![id, title, content, created_at],
            )
            .unwrap();
    }

    #[test]
    fn memo_pages_bound_previews_and_use_stable_cursors_with_full_body_search() {
        let directory = tempfile::tempdir().unwrap();
        let db = AppDb::new(directory.path()).unwrap();
        let content = format!("{}needle", "字".repeat(5000));
        for index in 0..181 {
            insert_memo(&db, &format!("memo-{index:03}"), "", &content, "2026-07-10T00:00:00Z");
        }
        let first = db.list_memo_page(None, None, None, None, None, false, None, None).unwrap();
        assert_eq!(first.items.len(), 80);
        assert_eq!(first.items[0].id, "memo-180");
        assert_eq!(first.items[0].content_preview.chars().count(), 1024);
        assert!(first.previous_cursor.is_none());
        // An insertion before the cursor and deletion of its record cannot shift the next page.
        insert_memo(&db, "new", "", "new", "2026-07-11T00:00:00Z");
        db.delete_memo(&first.items.last().unwrap().id).unwrap();
        let second = db.list_memo_page(None, None, None, None, first.next_cursor.as_ref(), false, None, None).unwrap();
        assert_eq!(second.items.len(), 80);
        assert_eq!(second.items[0].id, "memo-100");
        assert_eq!(second.items.last().unwrap().id, "memo-021");
        let previous = db.list_memo_page(None, None, None, None, second.previous_cursor.as_ref(), true, None, None).unwrap();
        assert_eq!(previous.items[0].id, "new");
        assert_eq!(previous.items.last().unwrap().id, "memo-102");
        let middle = db.list_memo_page(Some("needle"), None, None, None, None, false, Some("memo-042"), None).unwrap();
        assert!(middle.items[0].match_preview.as_deref().unwrap().ends_with("needle"));
        let order = superhigh_memos::MemoOrder { pinned_ids: vec!["memo-005".into()], by_updated: true };
        let pinned = db.list_memo_page(None, None, None, None, None, false, Some("memo-005"), Some(&order)).unwrap();
        assert_eq!(pinned.items[0].id, "memo-005");
        assert!(pinned.previous_cursor.is_none());
        let later = db.list_memo_page(None, None, None, None, pinned.next_cursor.as_ref(), false, None, Some(&order)).unwrap();
        assert!(!later.items.iter().any(|m| m.id == "memo-005"));
        let back = db.list_memo_page(None, None, None, None, later.previous_cursor.as_ref(), true, None, Some(&order)).unwrap();
        assert_eq!(back.items[0].id, "memo-005");
        assert_eq!(middle.items.len(), 80);
        assert_eq!(middle.items[0].id, "memo-099");
        assert_eq!(middle.items.last().unwrap().id, "memo-020");
        assert!(middle.previous_cursor.is_some());
        assert!(middle.next_cursor.is_some());
        let anchored = db.list_memo_page(Some("needle"), None, None, None, None, false, Some("memo-005"), None).unwrap();
        assert_eq!(anchored.items[0].id, "memo-019");
        assert_eq!(anchored.items.len(), 20);
        assert!(anchored.previous_cursor.is_some());
        assert!(anchored.next_cursor.is_none());
        assert_eq!(db.get_memo("memo-005").unwrap().content, content);
        let filtered_out = db.list_memo_page(Some("needle"), None, None, None, None, false, Some("new"), None).unwrap();
        assert_eq!(filtered_out.items[0].id, "memo-180");
        assert!(filtered_out.previous_cursor.is_none());
    }

    #[test]
    fn memo_crud_preserves_created_at_when_updating_title() {
        let directory = tempfile::tempdir().unwrap();
        let db = AppDb::new(directory.path()).unwrap();

        let created = db.create_memo("").unwrap();
        assert!(created.title.is_empty());
        assert!(created.content.is_empty());
        assert_eq!(created.updated_at, created.created_at);

        let updated = db
            .update_memo(&created.id, "整理后的标题", "备忘正文", "", &[])
            .unwrap();
        assert_eq!(updated.title, "整理后的标题");
        assert_eq!(updated.content, "备忘正文");
        assert_eq!(updated.created_at, created.created_at);

        let matches = db.list_memos(Some("整理后的标题"), None, None, None).unwrap();
        assert_eq!(matches, vec![updated]);

        db.delete_memo(&created.id).unwrap();
        assert!(db.list_memos(None, None, None, None).unwrap().is_empty());
    }

    #[test]
    fn memo_edit_from_a_stale_window_preserves_external_changes() {
        let directory = tempfile::tempdir().unwrap();
        let legacy = AppDb::new(directory.path()).unwrap();
        let mut native = superhigh_memos::open(directory.path()).unwrap();
        let original = legacy.create_memo("").unwrap();
        legacy
            .update_memo(&original.id, "legacy title", "legacy update", "", &["image.png".into()])
            .unwrap();
        assert!(superhigh_memos::update_current(&mut native, &original, "new title", "GPUI edit", "").is_err());
        assert!(superhigh_memos::delete_current(&mut native, &original).is_err());
        let current = legacy.get_memo(&original.id).unwrap();
        assert_eq!(current.content, "legacy update");
        let updated = superhigh_memos::update_current(&mut native, &current, "new title", "GPUI edit", "").unwrap();
        assert_eq!(updated.attachments, ["image.png"]);
        assert_eq!(legacy.get_memo(&original.id).unwrap(), updated);
    }

    #[test]
    fn timestamp_memo_titles_return_to_automatic_titles() {
        let directory = tempfile::tempdir().unwrap();
        let db = AppDb::new(directory.path()).unwrap();
        let created_at = "2026-07-10T00:00:00Z";
        insert_memo(&db, "legacy", "2026/07/10 08:00", "首行标题\n正文", created_at);
        insert_memo(&db, "custom", "2026/07/10 工作计划", "内容", created_at);
        db.migrate().unwrap();
        let note = db.get_memo("legacy").unwrap();
        assert_eq!(note.title, "");
        assert_eq!(note.content, "首行标题\n正文");
        assert_eq!(note.created_at, created_at);
        assert_eq!(note.updated_at, created_at);
        assert_eq!(db.get_memo("custom").unwrap().title, "2026/07/10 工作计划");
        db.migrate().unwrap();
        assert_eq!(db.get_memo("legacy").unwrap(), note);
    }

    #[test]
    fn old_pasted_image_links_become_attachments() {
        let directory = tempfile::tempdir().unwrap();
        let db = AppDb::new(directory.path()).unwrap();
        insert_memo(&db, "legacy", "", "正文\n![粘贴的图片](D:/memo/photo.png)", "2026-07-10T00:00:00Z");
        db.migrate().unwrap();
        let note = db.list_memos(None, None, None, None).unwrap().remove(0);
        assert_eq!(note.content, "正文");
        assert_eq!(note.attachments, vec!["D:/memo/photo.png"]);
        db.migrate().unwrap();
        assert_eq!(db.list_memos(None, None, None, None).unwrap()[0], note);
    }

    #[test]
    fn memo_filters_use_literal_query_and_half_open_time_range() {
        let directory = tempfile::tempdir().unwrap();
        let db = AppDb::new(directory.path()).unwrap();
        insert_memo(&db, "before", "旧记录", "", "2026-07-09T23:59:59Z");
        insert_memo(
            &db,
            "start",
            "含百分号 100%",
            "起始日",
            "2026-07-10T00:00:00Z",
        );
        insert_memo(&db, "inside", "已改标题", "范围内", "2026-07-20T23:59:59Z");
        insert_memo(&db, "boundary", "下一日", "", "2026-07-21T00:00:00Z");

        let range = db
            .list_memos(
                None,
                Some("2026-07-10T00:00:00Z"),
                Some("2026-07-21T00:00:00Z"),
                None,
            )
            .unwrap();
        assert_eq!(
            range
                .iter()
                .map(|memo| memo.id.as_str())
                .collect::<Vec<_>>(),
            vec!["inside", "start"]
        );

        let literal_percent = db.list_memos(Some("%"), None, None, None).unwrap();
        assert_eq!(literal_percent.len(), 1);
        assert_eq!(literal_percent[0].id, "start");

        let created_at_match = db.list_memos(Some("2026-07-20"), None, None, None).unwrap();
        assert_eq!(created_at_match.len(), 1);
        assert_eq!(created_at_match[0].id, "inside");
    }

    #[test]
    fn mobile_preferences_patch_preserves_other_and_unknown_fields() {
        let directory = tempfile::tempdir().unwrap();
        let db = AppDb::new(directory.path()).unwrap();
        db.connection.lock().unwrap().execute("INSERT INTO app_settings (id, json) VALUES (1, ?1)", params![r#"{"themeId":"old","hiddenCliProviderIds":["gemini"],"futureSetting":{"keep":true}}"#]).unwrap();
        let settings = db.patch_mobile_preferences(Some("new".into()), None).unwrap();
        assert_eq!(settings.theme_id, "new");
        assert_eq!(settings.hidden_cli_provider_ids, vec!["gemini"]);
        let settings = db.patch_mobile_preferences(None, Some(vec![])).unwrap();
        assert_eq!(settings.theme_id, "new");
        assert!(settings.hidden_cli_provider_ids.is_empty());
        let json: String = db.connection.lock().unwrap().query_row("SELECT json FROM app_settings WHERE id = 1", [], |row| row.get(0)).unwrap();
        assert_eq!(serde_json::from_str::<serde_json::Value>(&json).unwrap()["futureSetting"]["keep"], true);
    }

    #[test]
    fn old_settings_without_memo_frame_use_default_geometry() {
        let directory = tempfile::tempdir().unwrap();
        let db = AppDb::new(directory.path()).unwrap();
        {
            let connection = db.connection.lock().unwrap();
            connection
                .execute("INSERT INTO app_settings (id, json) VALUES (1, '{}')", [])
                .unwrap();
        }

        let settings = db.load_settings().unwrap();
        assert_eq!(settings.memo_window_frame.left, None);
        assert_eq!(settings.memo_window_frame.top, None);
        assert_eq!(settings.memo_window_frame.width, 960.0);
        assert_eq!(settings.memo_window_frame.height, 680.0);
    }
}
