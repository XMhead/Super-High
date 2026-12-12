# ADB 真机验收

需要独立显示、专属 CDP 或后台更新时使用本文。主屏操作、现有配对恢复及主屏 APK 安装见 [README 手机界面更新](../../../../README.md#手机界面更新)。ADB 独立显示保留用户当前主屏应用，自动配置使用现有认证。

ADB 验收用 PhoneMCP `{"action":"list_devices","transport":"adb"}` 发现已授权设备，再用 `superhigh-cli mobile status --json` 核对传输与独立显示。USB 与无线并存时显式指定 ADB 设备。

出现「等待电脑连接恢复」时，先核对桌面 Host 的监听端口和手机到已保存局域网地址 `/mobile/` 的可达性。仅当手机使用 ADB 转发的回环地址时，检查 ADB reverse 映射是否指向实际 Host 端口。日常连接以真机 WebView 的 `connected` 和当前工作区为准。

配置下发见 [mobile_device_core.rs](../../../../src-tauri/src/mobile_device_core.rs) 的 `connect`，原生交接见 [MainActivity.java](../../../../android/app/src/main/java/com/superhigh/mobile/MainActivity.java)。保存的 Host `/mobile/` 主页面加载失败时，安卓壳交给本地 MobileApp 重试。验收主界面和调试界面使用的地址及清除后的 URL 片段，保留手机主屏当前应用。

## 操作与取证

`superhigh-cli mobile debug-start --json` 返回本次显示 ID 和 `cdpUrl`；仅对该专属 CDP 操作 WebView。PhoneMCP 普通点击、返回、输入和截图作用于主屏，留给用户明确授权的主屏操作。

- 真机 UI 用 `phone_ui_check_check` 传专属 `cdp`。设置操作用 `smoke`，仅配置 ADB 转发时用 `recovery`，初始已连局域网且配置 ADB 备用时用 `lan_fallback`。以脚本退出状态和对应的 `smoke`、`recovery` 或 `lanFallback` 为验收证据。界面定位用 `viewport`、`controls` 和 `crop`。
- 会话模式与消息输入验收用同一方法的 `session_mode`（`--session-mode`），要求首个会话支持聊天、草稿为空。查看 `sessionMode` 的切换与刷新结果，以及 `keyboard`、`multiline` 的视口和输入区尺寸。
- 有声播放取证：`python -B .codex/skills/superhigh-html/scripts/check-phone-continuity.py --device <ADB序列号> --duration 90 --require-audio --output <任务目录/evidence.json>`。默认绑定当前主屏应用，指定目标时加 `--package <包名>`；看到 `started` 后执行待测操作。QQ、静音或暂停场景省略 `--require-audio`，只验收主屏保持。
- MCP 取证：`python .codex/skills/superhigh-html/scripts/check-agent-mcp.py --cli <superhigh-cli.exe绝对路径> --mobile`。`adbDeviceCount` 和 `mobileTools` 证明设备及工具发现，实际更新另行验收。

MCP 报告按 `scope` 限定验收范围，`ok` 为真后才接受握手与只读桥接；失败依据 `error` 定位。`protocol`、`toolCount` 用于核对部署协议与工具，`sessionCount`、`taskCount` 证明对应只读桥接能返回。结束核对 `clientExitCode` 为 0 且 `processExited` 为真；未退出时按 `processId` 核对并回收本次探针，保留桌面应用。

系统通知验收使用真实手机通知栏和真实 CLI 会话，检查后台接收、Agent 图标、快捷回复及详情浮层。按改动覆盖 Plan 与异步问题、多题和完整内容，并核对答案进入原会话；feed 已记录只证明 Host 已产生事件。收不到时依次检查通知权限、后台连接、系统通知及 `SuperHighNotice` 日志；主屏操作遵守用户授权。

系统通知详情从 APK 加载 [NoticeDetail.vue](../../../../src/mobile/NoticeDetail.vue)，应用内弹窗从 Host 加载。打开、关闭详情都保留原会话。点「跳转到会话」才按工作区路径和会话 ID 定位。用另一工作区的非首条会话核对冷启动、热启动各跳一次，目标失效时提示并保留原选择。

依据 `package`、`duration`、`sampleCount` 确认采样对象和时间覆盖待测操作。`mainActivities` 定位应用切换或安装拦截；`mainStayedInTarget` 为真且 `errors` 为空，才能接受主屏保持。有声播放还需 `audioInactiveSamples` 为 0 并核对 `audioActiveSamples`。用 `samples` 的相对时间定位中断，输出帧计数仅辅助判断音频输出是否前进。

`audioFocusInspection` 只表示焦点诊断是否可取，并未持续采样焦点。厂商 `dumpsys audio` 异常时保留 unavailable。`limits` 明确采样间隔与音频证据的边界：主屏未切换不证明播放持续，音频持续也不证明视频逐帧连续；实际观看仍由用户确认。

### 文件预览

在独立显示打开支持聊天的会话，调用 `phone_ui_check_check`，传专属 `cdp` 和手机所选工作区内带表格的 `preview_markdown`、`preview_html`，按需选一个或两个。窄屏复测用 `preview_width`。脚本在调试 WebView 注入聊天夹具，从链接打开真实文件，并实际写手机剪贴板。

通过 `filePreview` 核对实际视口宽度、表格全屏、标题一致、行数、复制及宽表横向滚动。HTML 同时核对源码切换。`hostOperations` 限于独立 HTML 渲染请求。`desktopViewStable` 为假时，结合请求记录核对并发桌面操作，再在桌面标签稳定时复测。

## 更新与退出边界

按 [README 手机界面更新](../../../../README.md#手机界面更新) 选择 ADB 后台更新或已配对手机的主屏安装。首次引导和厂商要求确认时取得用户授权，ADB 后台更新进入待确认时保留手机当前界面。

旧版首次下载用手机「复制局域网下载链接」。报错时核对浏览器实际提取的路径，尤其是聊天链接末尾的右括号。用同一有效短链验 `HEAD` 长度和 `GET` 摘要，失效后重新获取。短链与配对令牌分开排查。

同版本覆盖核对已安装 APK 的 SHA-256。用 `superhigh-cli mobile lan-status --json` 对照当前更新包和 `installed`。USB 已安装但回执未更新时，重新打开主应用并核对配对连接。此时回执只证明安装包匹配，局域网下载安装仍需单独验证。原生调试还要核对调试进程重建、CDP 就绪和实际 UI 行为。

涉及 WebView 初始化或独立调试进程时，覆盖主界面与调试界面同时存活，以及调试先启动后再打开主界面；分别读取两个真实 WebView 验收。`SuperHighApplication.attachBaseContext` 在创建 WebView 前为 `:debug` 设置独立数据目录。出现 “This app requires a WebView to work” 时核对实际 WebView 包与数据目录锁归属。主界面验收遵守主屏保护，可在任务独立显示临时启动主界面，结束只移除该任务，不停止整个应用包。

结束用 `mobile debug-stop`，核对本次显示、本地 scrcpy 与对应远端 server 均退出；按启动前显示集合保留系统或其它应用的显示。涉及桌面生命周期修改时，额外验证受会话保护的桌面重启也能释放子进程。保留用户持续使用的 ADB 服务和自动连接配置。

## 已证实的实现限制

以下约束已由源码入口承载，维护时原位修正，调用方复用现有命令。

| 现象与根因 | 维护入口与做法 |
| --- | --- |
| scrcpy 的 `--no-window` 会禁用视频，单用它无法创建独立显示 | [mobile_device_core.rs](../../../../src-tauri/src/mobile_device_core.rs) 的 `debug_start` 保留 `--record-format=mkv` 与系统空设备录像输出作为视频 sink，并关闭音频、主屏唤醒和系统装饰。 |
| Windows ADB shell 标准输入可能在二进制 `0x1A` 截断 | 同文件 `write_provider` 使用 `adb push` 二进制同步、shell 私有临时目录和 SHA256 校验，再从设备端写入 provider；成功与失败均清理。 |
| 厂商系统可能拒绝访问缓存 UID 的 provider | 同文件 `connect` 区分显式连接与被动同步；显式操作只唤起独立显示，监控同步不重建用户已停止的调试界面。 |
| 应用替换自身时可能丢失安装回调，安装成功也可能仍运行旧进程 | [UsbApkInstaller.java](../../../../android/app/src/main/java/com/superhigh/mobile/UsbApkInstaller.java) 对照安装时间与 APK 摘要恢复状态；桌面还核对已提交安装路径和完整摘要，再重建独立调试进程。等待无错误本身不构成成功。 |
| 桌面被强制结束时，普通析构无法回收 scrcpy 子进程 | `mobile_device.rs` 复用 Windows `ProcessJob` 的 kill-on-close；正常停止另核对远端 server 身份。两条退出路径都需验收。 |
