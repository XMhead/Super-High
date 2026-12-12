//! Commands travel over the phone's existing authenticated Host connection.
use anyhow::{Context, Result, bail, ensure};
use serde_json::{Value, json};
use std::{collections::HashMap, sync::{Mutex, mpsc}, time::{Duration, Instant}};

const ONLINE: Duration = Duration::from_secs(15);
const TIMEOUT: Duration = Duration::from_secs(12);
#[derive(Default)]
pub(crate) struct PhoneControl { state: Mutex<State> }
#[derive(Default)]
struct State { devices: HashMap<String, Device>, pending: HashMap<String, Pending> }
struct Device { info: Value, seen: Instant, owner: String }
struct Pending { device: String, owner: String, command: Value, sent: bool, deadline: Instant, reply: mpsc::Sender<Result<Value, String>> }

pub(crate) fn validate(command: &Value) -> Result<()> {
    ensure!(command.is_object(), "command 必须是对象");
    let action = command["action"].as_str().context("command.action 必须是字符串")?;
    ensure!(matches!(action, "status" | "get_ui_elements" | "tap_element" | "tap" | "double_tap" | "swipe" | "type_text" | "clear_text" | "back" | "home" | "key" | "launch_app" | "open_url" | "screenshot" | "screen_status" | "search_apps" | "app_status"), "不支持的手机操作: {action}");
    ensure!(command.to_string().len() <= 64 * 1024, "手机操作参数过长");
    Ok(())
}

impl PhoneControl {
    pub(crate) fn reset(&self) {
        let mut state = self.state.lock().unwrap();
        state.devices.clear();
        state.pending.clear();
    }

    pub(crate) fn request(&self, device: Option<&str>, command: Value) -> Result<Value> {
        validate(&command)?;
        self.request_with_timeout(device, command, TIMEOUT)
    }

    fn request_with_timeout(&self, device: Option<&str>, command: Value, timeout: Duration) -> Result<Value> {
        let (sender, receiver) = mpsc::channel();
        let id = uuid::Uuid::new_v4().to_string();
        {
            let mut state = self.state.lock().unwrap();
            state.devices.retain(|_, device| device.seen.elapsed() < ONLINE);
            if command["action"] == "status" {
                let mut devices = state.devices.values().map(|device| device.info.clone()).collect::<Vec<_>>();
                devices.sort_by(|a, b| a["device_id"].as_str().cmp(&b["device_id"].as_str()));
                return Ok(json!({"status":"success", "transport":"superhigh", "devices":devices, "count":devices.len()}));
            }
            let candidates = state.devices.iter().filter(|(id, _)| device.is_none_or(|target| target == id.as_str())).collect::<Vec<_>>();
            ensure!(!candidates.is_empty(), "没有在线的 SuperHigh 手机，请在手机打开已配对的 SuperHigh 应用");
            ensure!(candidates.len() == 1, "有多台手机在线，请指定 deviceId");
            let (device_id, phone) = candidates[0];
            ensure!(phone.info["enabled"] == true || command["action"] == "screen_status", "请在手机 SuperHigh 设置 → 手机控制中启用无障碍服务");
            let target = device_id.clone();
            let owner = phone.owner.clone();
            ensure!(!state.pending.values().any(|entry| entry.device == target), "手机已有操作进行中，请先读取状态再继续");
            state.pending.insert(id.clone(), Pending { device:target, owner, command, sent:false, deadline:Instant::now() + timeout, reply:sender });
        }
        let response = receiver.recv_timeout(timeout);
        self.state.lock().unwrap().pending.remove(&id);
        match response {
            Ok(Ok(value)) => Ok(value),
            Ok(Err(error)) => bail!("{error}"),
            Err(_) => bail!("手机操作超时，指令不会自动重放；请先读取当前界面确认结果"),
        }
    }

    pub(crate) fn poll(&self, payload: &Value, owner: &str) -> Result<Value> {
        let id = payload["device_id"].as_str().context("缺少 device_id")?;
        ensure!(!id.is_empty() && id.len() <= 128, "device_id 无效");
        let mut state = self.state.lock().unwrap();
        state.devices.retain(|_, device| device.seen.elapsed() < ONLINE);
        if let Some(previous) = state.devices.get(id) {
            ensure!(previous.owner == owner, "手机连接身份不匹配");
        }
        let info = json!({"device_id":id, "model":payload["model"].as_str().unwrap_or("Android"),
            "enabled":payload["enabled"] == true, "connection_type":"superhigh",
            "sdk":payload["sdk"], "screen":payload["screen"], "locked":payload["locked"]});
        state.devices.insert(id.into(), Device { info, seen:Instant::now(), owner:owner.into() });
        if let Some(result) = payload.get("result") {
            let result_id = result["id"].as_str().context("缺少操作结果 id")?;
            if let Some(pending) = state.pending.get(result_id) {
                ensure!(pending.device == id && pending.owner == owner && pending.sent, "手机操作结果身份不匹配");
                let pending = state.pending.remove(result_id).unwrap();
                let response = if result["ok"] == true { Ok(result["value"].clone()) }
                    else { Err(result["error"].as_str().unwrap_or("手机操作失败").into()) };
                let _ = pending.reply.send(response);
            }
        }
        state.pending.retain(|_, entry| entry.deadline > Instant::now());
        let next = state.pending.iter_mut().find(|(_, entry)| entry.device == id && entry.owner == owner && !entry.sent);
        let command = next.map(|(id, entry)| { entry.sent = true; json!({"id":id, "command":entry.command}) });
        Ok(json!({"command":command}))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;
    fn poll(id: &str) -> Value { json!({"device_id":id,"enabled":true,"model":"test"}) }
    #[test]
    fn status_and_missing_permission_are_explicit() {
        let control = PhoneControl::default();
        assert_eq!(control.request(None,json!({"action":"status"})).unwrap()["count"],0);
        assert!(control.request(None,json!({"action":"tap"})).unwrap_err().to_string().contains("在线"));
        let mut device=poll("phone"); device["enabled"]=json!(false);
        control.poll(&device,"paired").unwrap();
        assert!(control.request(None,json!({"action":"tap"})).unwrap_err().to_string().contains("无障碍"));
        assert!(control.poll(&device,"another-pairing").is_err());
    }
    #[test]
    fn delivered_commands_are_not_replayed_and_results_are_bound_to_device() {
        let control=Arc::new(PhoneControl::default());
        control.poll(&poll("phone"),"paired").unwrap();
        let worker=Arc::clone(&control);
        let thread=std::thread::spawn(move || worker.request_with_timeout(None,json!({"action":"type_text","text":"中文"}),Duration::from_secs(2)));
        let command=loop {
            let value=control.poll(&poll("phone"),"paired").unwrap();
            if !value["command"].is_null() { break value["command"].clone() }
            std::thread::yield_now();
        };
        assert!(control.poll(&poll("phone"),"paired").unwrap()["command"].is_null());
        let mut wrong=poll("wrong"); wrong["result"]=json!({"id":command["id"],"ok":true,"value":{}});
        assert!(control.poll(&wrong,"paired").is_err());
        let mut reply=poll("phone"); reply["result"]=json!({"id":command["id"],"ok":true,"value":{"text":"中文"}});
        control.poll(&reply,"paired").unwrap();
        assert_eq!(thread.join().unwrap().unwrap()["text"],"中文");
    }
    #[test]
    fn timed_out_commands_are_removed() {
        let control=PhoneControl::default();
        control.poll(&poll("phone"),"paired").unwrap();
        assert!(control.request_with_timeout(None,json!({"action":"tap"}),Duration::from_millis(1)).is_err());
        assert!(control.poll(&poll("phone"),"paired").unwrap()["command"].is_null());
        assert!(validate(&json!({"action":"shell"})).is_err());
    }
}
