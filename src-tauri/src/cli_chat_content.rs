//! Native log block references: short previews travel with the timeline; full
//! content is read from its JSONL byte span only when the reader expands it.
//! This follows cc-switch v4.0.44's ContentRef approach (MIT), adapted to our CLI readers.
use std::{fs::File, io::{Read, Seek, SeekFrom}, path::Path};
use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ContentRef {
    pub offset: u64,
    pub length: u64,
    pub pointer: String,
    #[serde(default)]
    pub command: bool,
    #[serde(default)]
    pub json: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ContentPage {
    pub text: String,
    pub next_offset: Option<usize>,
}

pub fn reference(record: &Value, pointer: impl Into<String>, command: bool, json: bool) -> Option<ContentRef> {
    Some(ContentRef { offset: record["_sh_offset"].as_u64()?, length: record["_sh_length"].as_u64()?, pointer: pointer.into(), command, json })
}

pub fn text(value: &Value) -> String {
    match value {
        Value::Null => String::new(),
        Value::String(text) => text.clone(),
        Value::Array(items) => items.iter().map(text).filter(|text| !text.is_empty()).collect::<Vec<_>>().join("\n"),
        Value::Object(object) => {
            if object.get("type").and_then(Value::as_str) == Some("FileChange") {
                return ["stdout", "stderr"].iter().filter_map(|key| object.get(*key).and_then(Value::as_str)).filter(|text| !text.is_empty()).collect::<Vec<_>>().join("\n");
            }
            for key in ["text", "output_text", "input_text", "content"] {
                if let Some(value) = object.get(key) { return text(value); }
            }
            if object.get("type").and_then(Value::as_str).is_some_and(|kind| kind.contains("image")) {
                return "（图片内容）".into();
            }
            serde_json::to_string_pretty(value).unwrap_or_default()
        }
        _ => value.to_string(),
    }
}

pub fn preview(text: &str) -> (String, bool, usize) {
    let count = text.lines().count();
    let head = text.lines().take(12).collect::<Vec<_>>().join("\n");
    let mut chars = head.chars();
    let result: String = chars.by_ref().take(1200).collect();
    let truncated = count > 12 || chars.next().is_some();
    (if truncated { result } else { text.to_owned() }, truncated, count)
}

pub fn read(path: &Path, reference: ContentRef, start: usize) -> anyhow::Result<ContentPage> {
    // References describe one native JSONL record, never a path or arbitrary read.
    anyhow::ensure!(reference.length <= 128 * 1024 * 1024, "该原生日志块过大，请打开源记录查看");
    anyhow::ensure!(reference.pointer.starts_with("/payload/") || reference.pointer.starts_with("/message/"), "无效的日志内容引用");
    let mut file = File::open(path)?;
    anyhow::ensure!(reference.offset.saturating_add(reference.length) <= file.metadata()?.len(), "原生日志已变化，请刷新会话");
    file.seek(SeekFrom::Start(reference.offset))?;
    let mut bytes = vec![0; reference.length as usize];
    file.read_exact(&mut bytes)?;
    let record: Value = serde_json::from_slice(&bytes)?;
    let value = record.pointer(&reference.pointer).ok_or_else(|| anyhow::anyhow!("原生日志内容已变化，请刷新会话"))?;
    let content = if reference.command { crate::cli_chat::command_line(value) }
        else if reference.json && !value.is_string() { serde_json::to_string_pretty(value)? }
        else { text(value) };
    let mut chars = content.chars().skip(start);
    let page: String = chars.by_ref().take(512 * 1024).collect();
    let next_offset = chars.next().map(|_| start + page.chars().count());
    Ok(ContentPage { text: page, next_offset })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    #[test]
    fn pages_native_unicode_content_and_keeps_image_bytes_out_of_previews() {
        let mut file = tempfile::NamedTempFile::new().unwrap();
        let content = "界".repeat(512 * 1024 + 20);
        let record = serde_json::json!({"payload":{"output":content}}).to_string();
        file.write_all(record.as_bytes()).unwrap();
        let reference = ContentRef { offset: 0, length: record.len() as u64, pointer: "/payload/output".into(), command: false, json: false };
        let first = read(file.path(), reference.clone(), 0).unwrap();
        assert_eq!(first.text.chars().count(), 512 * 1024);
        let last = read(file.path(), reference, first.next_offset.unwrap()).unwrap();
        assert_eq!(last.text, "界".repeat(20));
        assert!(last.next_offset.is_none());
        assert!(!text(&serde_json::json!({"content":[{"type":"image","data":"private-base64"},{"type":"text","text":"visible"}]})).contains("private-base64"));
    }

    #[test]
    fn full_json_parameters_preserve_keys_named_text_content_and_data() {
        let mut file = tempfile::NamedTempFile::new().unwrap();
        let arguments = serde_json::json!({"path":"demo.txt","text":"body".repeat(1000),"content":"contents","data":"value"});
        let record = serde_json::json!({"payload":{"arguments":arguments}}).to_string();
        file.write_all(record.as_bytes()).unwrap();
        let reference = ContentRef { offset: 0, length: record.len() as u64, pointer: "/payload/arguments".into(), command: false, json: true };
        let page = read(file.path(), reference, 0).unwrap();
        assert_eq!(serde_json::from_str::<Value>(&page.text).unwrap(), arguments);
    }
}
