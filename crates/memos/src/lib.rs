use anyhow::Context as _;
use rusqlite::{params, Connection, OptionalExtension as _, Row, TransactionBehavior};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct MemoRecord {
    pub id: String,
    pub title: String,
    pub content: String,
    #[serde(default)]
    pub attachments: Vec<String>,
    #[serde(default)]
    pub category: String,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MemoOrder {
    #[serde(default)]
    pub pinned_ids: Vec<String>,
    #[serde(default)]
    pub by_updated: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MemoCursor {
    #[serde(default)]
    pub updated_at: Option<String>,
    pub created_at: String,
    pub id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MemoSummary {
    pub id: String,
    pub title: String,
    pub content_preview: String,
    pub match_preview: Option<String>,
    pub category: String,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MemoPage {
    pub items: Vec<MemoSummary>,
    pub previous_cursor: Option<MemoCursor>,
    pub next_cursor: Option<MemoCursor>,
}

pub const DATABASE_FILE: &str = "super-high.db";

pub fn migrate(connection: &Connection) -> anyhow::Result<()> {
    connection.execute_batch(
        r#"
      CREATE TABLE IF NOT EXISTS memos (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL DEFAULT '',
        content TEXT NOT NULL DEFAULT '',
        attachments TEXT NOT NULL DEFAULT '[]',
        category TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS memo_categories (
        name TEXT PRIMARY KEY
      );

      CREATE INDEX IF NOT EXISTS idx_memos_created_at ON memos(created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_memos_created_id ON memos(created_at DESC, id DESC);
    "#,
    )?;
    let has_category: bool = connection.query_row(
        "SELECT COUNT(*) > 0 FROM pragma_table_info('memos') WHERE name = 'category'",
        [],
        |row| row.get(0),
    )?;
    if !has_category {
        connection.execute(
            "ALTER TABLE memos ADD COLUMN category TEXT NOT NULL DEFAULT ''",
            [],
        )?;
    }
    let has_attachments: bool = connection.query_row(
        "SELECT COUNT(*) > 0 FROM pragma_table_info('memos') WHERE name = 'attachments'",
        [],
        |row| row.get(0),
    )?;
    if !has_attachments {
        connection.execute(
            "ALTER TABLE memos ADD COLUMN attachments TEXT NOT NULL DEFAULT '[]'",
            [],
        )?;
    }
    let legacy_image = regex::Regex::new(r"(?m)^!\[粘贴的图片\]\(([^)]+)\)\r?\n?")?;
    let mut statement = connection
        .prepare("SELECT id, content FROM memos WHERE content LIKE '%![粘贴的图片](%'")?;
    let rows = statement.query_map([], |row| {
        Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
    })?;
    let mut updates = Vec::new();
    for row in rows {
        let (id, content) = row?;
        let paths: Vec<String> = legacy_image
            .captures_iter(&content)
            .map(|capture| capture[1].trim().trim_matches(&['<', '>'][..]).to_string())
            .collect();
        if paths.is_empty() {
            continue;
        }
        let cleaned = legacy_image
            .replace_all(&content, "")
            .trim_end_matches(['\r', '\n'])
            .to_string();
        updates.push((id, cleaned, serde_json::to_string(&paths)?));
    }
    drop(statement);
    for (id, content, attachments) in updates {
        connection
            .execute(
                "UPDATE memos SET content = ?2, attachments = ?3 WHERE id = ?1",
                params![id, content, attachments],
            )
            .context("failed to migrate memo attachments")?;
    }
    // Retire old generated date titles without changing content or timestamps.
    let timestamp_title = regex::Regex::new(
        r"^\d{4}[-/]\d{2}[-/]\d{2}[ T]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?$",
    )?;
    let mut statement = connection.prepare("SELECT id, title FROM memos WHERE title <> ''")?;
    let rows = statement.query_map([], |row| {
        Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
    })?;
    let mut legacy_titles = Vec::new();
    for row in rows {
        let (id, title) = row?;
        if timestamp_title.is_match(title.trim()) {
            legacy_titles.push(id);
        }
    }
    drop(statement);
    for id in legacy_titles {
        connection
            .execute("UPDATE memos SET title = '' WHERE id = ?1", params![id])
            .context("failed to migrate memo titles")?;
    }
    Ok(())
}

pub fn open(directory: &std::path::Path) -> anyhow::Result<Connection> {
    std::fs::create_dir_all(directory)?;
    let mut connection = Connection::open(directory.join(DATABASE_FILE))?;
    connection.busy_timeout(std::time::Duration::from_millis(200))?;
    let ready: bool = connection.query_row(
        "SELECT EXISTS (SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'memo_categories')
         AND (SELECT count(*) FROM pragma_table_info('memos') WHERE name IN ('category','attachments')) = 2",
        [], |row| row.get(0),
    )?;
    if !ready {
        let tx = connection.transaction_with_behavior(TransactionBehavior::Immediate)?;
        migrate(&tx)?;
        tx.commit()?;
    }
    Ok(connection)
}

pub fn list_memos(
    connection: &Connection,
    query: Option<&str>,
    created_from: Option<&str>,
    created_before: Option<&str>,
    category: Option<&str>,
) -> anyhow::Result<Vec<MemoRecord>> {
    let mut statement = connection.prepare(
        r#"
        SELECT id, title, content, category, created_at, updated_at, attachments
        FROM memos
        WHERE (
            ?1 IS NULL
            OR instr(title, ?1) > 0
            OR instr(content, ?1) > 0
            OR instr(created_at, ?1) > 0
        )
        AND (?2 IS NULL OR created_at >= ?2)
        AND (?3 IS NULL OR created_at < ?3)
        AND (?4 IS NULL OR category = ?4)
        ORDER BY created_at DESC, id DESC
        "#,
    )?;
    let rows = statement.query_map(
        params![query, created_from, created_before, category],
        memo_from_row,
    )?;
    let mut items = Vec::new();
    for row in rows {
        items.push(row?);
    }
    Ok(items)
}

pub fn list_memo_page(
    connection: &Connection,
    query: Option<&str>,
    created_from: Option<&str>,
    created_before: Option<&str>,
    category: Option<&str>,
    cursor: Option<&MemoCursor>,
    backwards: bool,
    anchor_id: Option<&str>,
    order: Option<&MemoOrder>,
) -> anyhow::Result<MemoPage> {
    const PAGE_SIZE: i64 = 80;
    const FILTER: &str = "(?1 IS NULL OR instr(title, ?1) > 0 OR instr(content, ?1) > 0 OR instr(created_at, ?1) > 0)
        AND (?2 IS NULL OR created_at >= ?2) AND (?3 IS NULL OR created_at < ?3)
        AND (?4 IS NULL OR category = ?4)";
    // Keep the same order for the anchor, page boundaries and both directions.
    let pinned = order.map_or(&[][..], |o| o.pinned_ids.as_slice());
    let pins = serde_json::to_string(pinned)?;
    let by_updated = order.is_some_and(|o| o.by_updated);
    let time = if by_updated { "updated_at" } else { "created_at" };
    let pin = if pinned.is_empty() { "0 + 0" } else { "id IN (SELECT value FROM json_each(?7))" };
    let boundary = format!("({pin}, {time}, id)");
    let key = "(?8, ?5, ?6)";
    let is_pinned = |id: &str| pinned.iter().any(|p| p == id);
    let anchor = if let Some(id) = anchor_id {
        connection
            .query_row(
                &format!("SELECT created_at, id, updated_at FROM memos WHERE {FILTER} AND id = ?5"),
                params![query, created_from, created_before, category, id],
                |row| {
                    Ok(MemoCursor {
                        created_at: row.get(0)?,
                        id: row.get(1)?,
                        updated_at: row.get(2)?,
                    })
                },
            )
            .optional()?
    } else {
        None
    };
    let offset = if let Some(anchor) = &anchor {
        let newer_count: i64 = connection.query_row(
            &format!("SELECT COUNT(*) FROM memos WHERE {FILTER} AND {boundary} > {key}"),
            params![
                query,
                created_from,
                created_before,
                category,
                if by_updated { anchor.updated_at.as_ref().unwrap_or(&anchor.created_at) } else { &anchor.created_at },
                anchor.id, pins, is_pinned(&anchor.id)
            ],
            |row| row.get(0),
        )?;
        newer_count / PAGE_SIZE * PAGE_SIZE
    } else {
        0
    };
    let cursor = if anchor.is_some() { None } else { cursor };
    let backwards = backwards && anchor.is_none();
    let comparison = if backwards { ">" } else { "<" };
    let direction = if backwards { "ASC" } else { "DESC" };
    let sql = format!("SELECT id, substr(title, 1, 1024), substr(content, 1, 1024), category, created_at, updated_at,
        CASE WHEN ?1 IS NOT NULL AND instr(content, ?1) > 0
          THEN substr(content, max(1, instr(content, ?1) - 12), length(?1) + 128) END
        FROM memos WHERE {FILTER}
        AND (?5 IS NULL OR {boundary} {comparison} {key})
        ORDER BY ({pin}) {direction}, {time} {direction}, id {direction} LIMIT {PAGE_SIZE} OFFSET ?9");
    let mut statement = connection.prepare(&sql)?;
    let rows = statement.query_map(
        params![
            query,
            created_from,
            created_before,
            category,
            cursor.map(|value| if by_updated { value.updated_at.as_ref().unwrap_or(&value.created_at) } else { &value.created_at }),
            cursor.map(|value| value.id.as_str()),
            pins, cursor.is_some_and(|c| is_pinned(&c.id)), offset
        ],
        |row| {
            Ok(MemoSummary {
                id: row.get(0)?,
                title: row.get(1)?,
                content_preview: row.get(2)?,
                match_preview: row.get(6)?,
                category: row.get(3)?,
                created_at: row.get(4)?,
                updated_at: row.get(5)?,
            })
        },
    )?;
    let mut items = rows.collect::<rusqlite::Result<Vec<_>>>()?;
    if backwards {
        items.reverse();
    }
    let edge = |item: Option<&MemoSummary>,
                comparison: &str|
     -> anyhow::Result<Option<MemoCursor>> {
        let Some(item) = item else { return Ok(None) };
        let exists: bool = connection.query_row(
            &format!("SELECT EXISTS(SELECT 1 FROM memos WHERE {FILTER} AND {boundary} {comparison} {key})"),
            params![query, created_from, created_before, category,
                if by_updated { &item.updated_at } else { &item.created_at }, item.id, pins, is_pinned(&item.id)], |row| row.get(0))?;
        Ok(exists.then(|| MemoCursor {
            created_at: item.created_at.clone(),
            updated_at: Some(item.updated_at.clone()),
            id: item.id.clone(),
        }))
    };
    Ok(MemoPage {
        previous_cursor: edge(items.first(), ">")?,
        next_cursor: edge(items.last(), "<")?,
        items,
    })
}

pub fn list_memo_categories(connection: &Connection) -> anyhow::Result<Vec<String>> {
    let mut statement = connection.prepare(
        "SELECT name FROM memo_categories WHERE trim(name) <> '' ORDER BY name COLLATE NOCASE",
    )?;
    let rows = statement.query_map([], |row| row.get(0))?;
    rows.collect::<Result<Vec<String>, _>>().map_err(Into::into)
}

pub fn create_memo_category(connection: &Connection, name: &str) -> anyhow::Result<Vec<String>> {
    let value = name.trim();
    if value.is_empty() {
        anyhow::bail!("分类名称不能为空");
    }
    connection.execute(
        "INSERT OR IGNORE INTO memo_categories (name) VALUES (?1)",
        params![value],
    )?;
    let mut statement = connection.prepare(
        "SELECT name FROM memo_categories WHERE trim(name) <> '' ORDER BY name COLLATE NOCASE",
    )?;
    let rows = statement.query_map([], |row| row.get(0))?;
    rows.collect::<Result<Vec<String>, _>>().map_err(Into::into)
}

pub fn create_memo(connection: &Connection, category: &str) -> anyhow::Result<MemoRecord> {
    let now = memo_now();
    let memo = MemoRecord {
        id: Uuid::new_v4().to_string(),
        title: String::new(),
        content: String::new(),
        attachments: Vec::new(),
        category: category.trim().to_string(),
        created_at: now.clone(),
        updated_at: now,
    };
    connection.execute(
        r#"
        INSERT INTO memos (id, title, content, category, created_at, updated_at, attachments)
        VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
        "#,
        params![
            memo.id,
            memo.title,
            memo.content,
            memo.category,
            memo.created_at,
            memo.updated_at,
            "[]",
        ],
    )?;
    Ok(memo)
}

pub fn get_memo(connection: &Connection, id: &str) -> anyhow::Result<MemoRecord> {
    connection.query_row(
        "SELECT id, title, content, category, created_at, updated_at, attachments FROM memos WHERE id = ?1",
        params![id], memo_from_row,
    ).with_context(|| format!("memo not found: {id}"))
}

pub fn rename_memo_category(
    connection: &mut Connection,
    name: &str,
    new_name: &str,
) -> anyhow::Result<()> {
    let new_name = new_name.trim();
    anyhow::ensure!(!new_name.is_empty(), "category name cannot be empty");
    let tx = connection.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let changed = tx.execute(
        "UPDATE memo_categories SET name = ?2 WHERE name = ?1",
        params![name, new_name],
    )?;
    anyhow::ensure!(changed > 0, "category not found: {name}");
    tx.execute(
        "UPDATE memos SET category = ?2, updated_at = ?3 WHERE category = ?1",
        params![name, new_name, memo_now()],
    )?;
    tx.commit()?;
    Ok(())
}

pub fn delete_memo_category(connection: &mut Connection, name: &str) -> anyhow::Result<()> {
    let tx = connection.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let changed = tx.execute("DELETE FROM memo_categories WHERE name = ?1", params![name])?;
    anyhow::ensure!(changed > 0, "category not found: {name}");
    tx.execute(
        "UPDATE memos SET category = '', updated_at = ?2 WHERE category = ?1",
        params![name, memo_now()],
    )?;
    tx.commit()?;
    Ok(())
}

pub fn update_memo(
    connection: &Connection,
    id: &str,
    title: &str,
    content: &str,
    category: &str,
    attachments: &[String],
) -> anyhow::Result<MemoRecord> {
    let updated_at = memo_now();
    let changed = connection.execute(
        "UPDATE memos SET title = ?2, content = ?3, category = ?4, updated_at = ?5, attachments = ?6 WHERE id = ?1",
        params![id, title, content, category, updated_at, serde_json::to_string(attachments)?],
    )?;
    if changed == 0 {
        anyhow::bail!("memo not found: {id}");
    }
    Ok(connection.query_row(
        "SELECT id, title, content, category, created_at, updated_at, attachments FROM memos WHERE id = ?1",
        params![id],
        memo_from_row,
    )?)
}

pub fn delete_memo(connection: &Connection, id: &str) -> anyhow::Result<()> {
    connection.execute("DELETE FROM memos WHERE id = ?1", params![id])?;
    Ok(())
}

pub fn update_current(
    connection: &mut Connection,
    original: &MemoRecord,
    title: &str,
    content: &str,
    category: &str,
) -> anyhow::Result<MemoRecord> {
    update_current_with_attachments(connection, original, title, content, category, &original.attachments)
}

pub fn update_current_with_attachments(
    connection: &mut Connection,
    original: &MemoRecord,
    title: &str,
    content: &str,
    category: &str,
    attachments: &[String],
) -> anyhow::Result<MemoRecord> {
    let transaction = connection.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let saved = get_memo(&transaction, &original.id)?;
    anyhow::ensure!(
        saved == *original,
        "备忘录已在其他窗口修改，当前编辑内容仍保留。"
    );
    let updated = update_memo(
        &transaction,
        &original.id,
        title,
        content,
        category,
        attachments,
    )?;
    transaction.commit()?;
    Ok(updated)
}

pub fn delete_current(connection: &mut Connection, original: &MemoRecord) -> anyhow::Result<()> {
    let transaction = connection.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let saved = get_memo(&transaction, &original.id)?;
    anyhow::ensure!(
        saved == *original,
        "备忘录已在其他窗口修改，请重新打开后再删除。"
    );
    delete_memo(&transaction, &original.id)?;
    transaction.commit()?;
    Ok(())
}

fn memo_from_row(row: &Row<'_>) -> rusqlite::Result<MemoRecord> {
    Ok(MemoRecord {
        id: row.get(0)?,
        title: row.get(1)?,
        content: row.get(2)?,
        category: row.get(3)?,
        created_at: row.get(4)?,
        updated_at: row.get(5)?,
        attachments: serde_json::from_str(&row.get::<_, String>(6)?).unwrap_or_default(),
    })
}

fn memo_now() -> String {
    time::OffsetDateTime::now_utc()
        .format(&time::format_description::well_known::Rfc3339)
        .unwrap_or_else(|_| "1970-01-01T00:00:00Z".to_string())
}
