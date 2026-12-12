pub use superhigh_native_video::Action;

#[derive(Clone, Default)]
pub struct NativeVideos(superhigh_native_video::NativeVideos);

impl NativeVideos {
    pub fn close_owner(&self, owner: &str) {
        self.0.close_owner(owner);
    }

    pub fn execute(
        &self,
        window: tauri::WebviewWindow,
        id: String,
        action: Action,
    ) -> anyhow::Result<serde_json::Value> {
        #[cfg(windows)]
        {
            use anyhow::{Context as _, ensure};
            use superhigh_native_video::{WindowTarget, adjacent_library};
            use tauri::Manager;
            let owner = window.label().to_owned();
            ensure!(
                window.app_handle().get_webview_window(&owner).is_some(),
                "查看器已关闭"
            );
            let library = window
                .app_handle()
                .path()
                .resource_dir()
                .ok()
                .map(|root| root.join("native-media/libmpv-2.dll"))
                .filter(|path| path.is_file())
                .or_else(adjacent_library)
                .or_else(|| {
                    let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
                        .join("../.superhigh/cache/native-media/libmpv-2.dll");
                    path.is_file().then_some(path)
                })
                .context("原生视频引擎缺失，请运行桌面构建以准备应用资源")?;
            let target = WindowTarget {
                parent: window.hwnd()?.0 as usize,
                library,
                dispatch: std::sync::Arc::new(move |job| Ok(window.run_on_main_thread(job)?)),
            };
            self.0.execute(&owner, target, id, action)
        }
        #[cfg(not(windows))]
        {
            let _ = (window, id, action);
            anyhow::bail!("当前平台未启用原生视频引擎")
        }
    }
}
