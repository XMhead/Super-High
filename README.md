# Super High

Windows 11 桌面工作区，将代码编辑、AI CLI 终端、文件管理和项目工具集中在一个窗口。基于 Vue 3、Vite、Tauri 2 和 Rust。

[下载最新版](https://github.com/XMhead/Super-High/releases/latest) · [功能 Wiki](FEATURES.md) · [CLI 文档](CLI.md) · [Wiki Skill](.codex/skills/superhigh-wiki/SKILL.md)

## 赞助

感谢 **Aizzz 中转站** 对作者的赞助，欢迎通过作者的邀请链接注册。

<a href="https://api.aizzz.xyz/sign-up?aff=nDR2"><img src="https://api.aizzz.xyz/custom/huiling-newapi-logo.png" alt="Aizzz 中转站" width="48" height="48"></a>

[Aizzz 中转站 · 邀请注册](https://api.aizzz.xyz/sign-up?aff=nDR2)

## 主要功能

- **编辑与预览**：多标签代码编辑、项目搜索、Markdown、YAML、图片和媒体预览。
- **终端与 AI**：内嵌终端、AI CLI 会话、渠道连通性与模型检测。
- **项目工具**：服务启动、脚本工具、本地插件和项目专属 HTML 界面。
- **日常管理**：文件管理、备忘录、文档站点预览，以及局域网手机访问。

## 安装与更新

从 [Releases](https://github.com/XMhead/Super-High/releases/latest) 下载最新的 `*-setup.exe` 并安装。后续可在应用内检查和安装更新；内部终端仍有会话时会延后安装。

### CC Switch 集成

Super High 的渠道检测、供应商分组和使用统计建立在开源项目 CC Switch 的本地数据与解析规则之上。Super High 默认只读加载 CC Switch 数据库；Agent CLI 识别与全局、项目 Skill 路径也参考其兼容清单。CLI 启动仍以本机找到相应的可执行文件为准。[CC Switch 项目](https://github.com/farion1231/cc-switch)

1. 打开 **设置 → 集成 → CC Switch**，查看安装和数据库识别结果。首次使用可复制安装指令，或从[官方最新稳定版](https://github.com/farion1231/cc-switch/releases/latest)下载安装。
2. 在 CC Switch 中配置供应商，回到 Super High 刷新。**集成 → 渠道检测** 读取供应商与分组，**个人 → 使用统计** 显示请求与 Token 用量。设置会显示实际使用的数据库路径，默认位置为 `~/.cc-switch/cc-switch.db`。
3. 在 Super High 会话输入框输入 `/cc-switch` 选择内置技能，或在 **个人 → Skill 管理 → 系统** 查看和分享。Agent 可用 `superhigh-cli env cc-switch status --json` 查询本机状态。技能内还列出了供应商、分组、用量的查询方法，以及按 GitHub 最新发布标签核对兼容规则的步骤。

## 开发

需要 Windows 11、Node.js 22+、Rust stable 和 Tauri 的 Windows 前置依赖。

```powershell
npm install
npm run tauri:dev
```

仅预览前端使用 `npm run dev`。

设置页交互模拟使用 `npm run superhigh-html`，默认打开 `http://127.0.0.1:1422/superhigh-html.html`；可传 `-- --section mobile --scenario error --theme opencode-github-light --persist 0` 直接进入目标场景。默认使用模拟数据，体验设置保存、手机服务、插件、更新状态和教程重放；模拟动作不操作本机，设置保存在独立浏览器会话中，可重置。`--mode readonly` 切回只读预览，`--no-open` 仅返回链接并复用服务。

入口直接复用应用设置组件与主题样式，保存 Vue/CSS 后自动更新；桌面 store 变更会自动刷新以重新安装模拟适配器。完整参数和扩展规则见 [superhigh-html 技能](.codex/skills/superhigh-html/SKILL.md)。真实文件、进程、联网和安装行为仍在桌面应用验收，模拟通过不能替代实际后端验证。

## Build

构建桌面正式版（自动构建前端和手机页面）：

```powershell
npm run tauri:build -- --no-bundle
```

Windows 构建入口会准备固定版本并校验 SHA256 的 libmpv 原生视频组件，作为应用资源随程序部署；首次构建需要下载约 31 MB。查看器直接解码原片，不生成转码副本或播放进度文件。引擎来源与许可证随 `native-media` 资源保留；来源为 [mpv 官方安装页列出的 Windows 构建](https://mpv.io/installation/)。

本机签名安装包使用 `powershell -NoProfile -File scripts/build-update.ps1`。正式版构建和安装后的重启、实际入口验收遵循 [AGENTS.md](AGENTS.md#应用与会话保护)。

GPUI 试验已暂停并单独归档。当前 Windows 版本使用 Tauri 2。

正式发布默认在本机从已脱敏并同步的公开工作树构建 Windows 安装包与同版 APK：`node scripts/publish-local-release.mjs --source <公开工作树绝对路径> --tag v<版本>`。上传失败加 `--resume` 复用已校验产物；GitHub 提供下载，云端构建仅作明确请求时的备用。

### 手机界面更新

首次连接可在电脑「设置 → 手机端 → 局域网配对」生成一次性二维码，在手机 App「设置 → 账号管理」扫码。手机与电脑须处于可互访的局域网。电脑按设备保存授权，可在同一页撤销。电脑换地址后，安卓 App 可在局域网重新发现并验证已配对的电脑。手机的连接页显示正在使用或尝试的地址及失败原因。

在电脑「设置 → 手机端 → ADB 手机」通过已授权的 USB 调试或已配对的无线 ADB 连接一次，新版安卓 App 会自动保存令牌、ADB 转发地址和电脑提供的局域网地址。之后启动优先使用已保存的局域网地址，地址可达时可关闭无线调试。局域网连接失败时，App 会尝试可用的 ADB 转发。使用无线 ADB 时须开启无线调试，配对失效时需重新配对。

安卓 App 连接电脑后使用带 Agent 图标的系统通知提醒 CLI 回答或提问，并显示维持连接的常驻通知；单题可快捷回复，长内容或多题可通过通知详情浮层查看和答复。允许通知权限才能看到提醒。后台接收依赖电脑 Host 和网络连接，系统强行停止应用或连接中断时不能保证实时送达。

纯页面改动可在已配对的手机上重新打开或刷新 Super High。已授权 ADB 的设备可用 `superhigh-cli mobile reload --json` 后台刷新，启用 ADB 自动连接后也会随电脑提供的 `dist-mobile/index.mobile.html` 更新自动刷新。

操作手机主屏：在 Android App「设置 → 手机控制」启用系统无障碍服务，然后用 `superhigh-cli mobile phone --command '{"action":"status"}' --json` 或 MCP `mobile_phone`。指令通过手机现有的已配对 Host 连接传输，无需 ADB。支持结构化界面读取、点击、滑动、中文输入、系统返回/主页、打开应用与网页及截图（Android 11+）；截图返回本机文件路径。每次操作前读取 `get_ui_elements`，用其 `index` 和 `snapshot_id` 定位；超时后先读界面确认，不重放操作。手机锁屏或息屏时先在手机解锁、点亮；关闭无障碍服务或断开电脑连接即停止控制。

新版安卓壳加载已保存的 Host 页面失败时，会回到本地连接页并保留凭据，以原连接设置自动重试。Agent 的 `phone-mcp` 支持无线发现和操作前自动唤醒主屏，系统确认无密码时可解除滑动锁，密码锁提示用户解锁，不修改系统息屏时间。

无打扰调试需要 scrcpy（Windows 运行 `powershell -NoProfile -File scripts/setup-mobile-debug.ps1` 安装官方校验包，或配置 `SUPERHIGH_SCRCPY`）。`superhigh-cli mobile debug-start --json` 在真实手机上创建独立显示和独立进程的 SuperHigh 界面，电脑也不弹镜像窗口；返回专属 WebView CDP 地址供 DOM、输入和局部截图取证。不会采集声音、唤醒主屏或把退出后的界面移回主屏。`mobile debug-status` 核对主屏 Activity 与 CDP 通道，`mobile debug-stop` 销毁本次独立显示。厂商系统是否保持视频连续播放必须真机验收，不能仅凭 Activity 不变判定。

原生壳修改后，本机运行 `npm run mobile:apk`，核对 APK 包名与已安装版本的签名。APK 本机安装与 GitHub 发布分别进行。

- **已配对，局域网更新**。在电脑「设置 → 手机端 → 局域网配对 → 局域网更新」选择同签名 APK，或运行 `superhigh-cli mobile lan-update --apk "<APK绝对路径>" --json`。手机打开更新提醒，在「设置 → 检查更新」点「从电脑下载并安装」，按 Android 提示确认。旧版首次点「复制局域网下载链接」并粘贴到手机浏览器，链接 15 分钟内有效，只允许下载该安装包。若没有更新入口，重新打开应用以加载最新页面。全程无需 ADB 和无障碍权限。安装后重新打开应用，电脑刷新状态，核对安装包摘要。撤回更新或停止手机服务后，电脑停止提供该安装包。
- **已配对，允许在主屏安装**。先用 `superhigh-cli mobile phone --command '{"action":"status"}' --json` 核对已有配对和手机控制状态。运行 `node .codex/skills/superhigh-html/scripts/serve-mobile-apk.mjs --apk <APK绝对路径> --bind <电脑局域网IPv4>`，通过手机控制的 `open_url` 打开回执中的 `url`。下载完成后按 Android 安装提示操作。手机控制在覆盖安装时断开，可用系统的安装成功提示或重新打开应用后的功能验收确认结果。下载完成后停止服务。
- **需要后台更新**。通过已授权的 ADB 运行 `superhigh-cli mobile update --apk <同签名APK绝对路径> --json`，或在电脑手机设置中选择 APK。后台更新由应用自更新接口完成，需要 Android 12+、已初始化的手机壳及安装权限。覆盖保留应用数据，独立显示会恢复，当前 Super High 页面可能退出。系统要求确认时报告待确认，保留当时的手机界面。视频连续性用真机验收确认。

需要手动局域网连接时，在设置 → 手机端 → 高级中启动 Host，手机浏览器打开显示的 `/mobile/` 地址并输入令牌；安卓 App 也可在连接高级设置中填写地址和令牌。

修改 `src/mobile/` 后运行 `npm run mobile:build`，刷新手机页面即可更新，无需重启 Host。仓库运行读取根目录 `dist-mobile`，安装版读取 EXE 旁的同名目录，可完整替换该目录更新页面。本机页面调试可沿用现有外壳；每次 GitHub 正式 Release 都从本次公开源码重新构建并附带同版本 APK，手机可直接下载更新。

桌面正式构建分别检查桌面前端和手机页面的上次构建记录：各自依赖、公共资源、相关配置、Vite 环境或产物变化时才重建；记录缺失时构建一次建立基线。Rust 使用 Cargo 自身的增量依赖判断，桌面前端变化也可能触发内嵌资源的重新编译。显式运行 `npm run build` 或 `npm run mobile:build` 始终重新构建对应前端。

实时预览使用 `npm run mobile:dev`，电脑打开 `http://localhost:1421/`，手机打开 `http://电脑局域网IP:1421/mobile/`，新版 App 可将 Host 地址设为 `http://电脑局域网IP:1421`；均使用电脑 Host 的令牌。开发代理默认连接本机 `10320` 端口，可在启动前用 `SUPERHIGH_MOBILE_HOST` 指定其他地址，开发服务需保持运行。

## 工作区与来源分类

顶部“布局”左侧的“编辑器”可打开独立的多标签 HTML 与 IUI 编辑器窗口。当前工作区代码预览中已打开的 `.shui` 自动加入编辑器，源码、关联数据和字段状态随变化同步，确认结果回填发起会话的输入草稿。IUI 随实际窗口和代码预览宽高自适应。点击加号或按 F4 选择系统、全局或项目 HTML 编辑器；项目页面沿用 `.superhigh/editor/editor.json`。插件可调用 `ctx.editor.openWindow({ id: '编辑器ID', scope: 'project', parameters: { view: 'overview' } })` 打开页面；相同工作区复用窗口，相同页面复用标签并更新参数。

SuperHigh 打开的目录就是工作区。SuperHigh 源码目录也遵循相同规则，使用自身的 `.superhigh`。
“项目”在来源分类中指当前精确工作区，不限于 Minecraft 或其他业务项目。

设置 → 脚本与编辑器 → 项目引用，可为当前工作区添加多个来源项目，并分别启用项目指令、脚本工具、编辑器。配置保存在当前工作区 `.superhigh/project.json` 的 `extensionProjects` 数组中；每项为 `{ "path": "../shared-project", "commands": true, "scriptTools": true, "editors": true }`。路径可为绝对路径或相对当前工作区的目录。只读取直接引用，不继承来源项目的引用；未配置引用的工作区保持原行为。同 ID 内容优先使用当前项目，其次按引用列表顺序。指令同名也按此规则处理。

引用内容仍标为项目来源。脚本与编辑器 HTML 从来源项目读取，脚本当前目录和 `SUPERHIGH_WORKSPACE`、编辑器文件桥和 `codePreviewRoot` 均面向当前工作区；来源注册表中的相对脚本路径和页面资源仍相对来源项目。启动、插件、Skills、Agent 指令文件和其它业务配置不参与引用。

| 来源 | 含义 | 现有入口 |
| --- | --- | --- |
| 系统 | SuperHigh 源码自带，随应用提供 | `/prompt`、Skill 概览编辑器 |
| 全局 | 用户使用 SuperHigh 后自行注册，供各工作区使用 | 用户数据目录中的指令、脚本工具、编辑器和插件 |
| 项目 | 用户在当前工作区自行注册，仅属于该工作区 | 当前工作区 `.superhigh` 中的指令、脚本工具、编辑器和插件 |

分类按提供方式确定，不按功能名称或运行目录确定。系统编辑器在用户数据目录中的落地副本仍属于系统。
编辑器、唤起指令、脚本工具和插件共用这些含义；各入口仅显示实际支持的来源。
Agent CLI 原生命令单列为“Agent CLI”。在「设置 → 个人 → Skill 管理」可查看系统、全局和当前项目的技能。系统技能随 Super High 提供，包括用于查询工作区和终端状态的 `superhigh-workspace`、源码 `.codex/skills` 内的技能以及 `skillshare`，脚本与参考资料一并打包。源码维护类技能需要在 SuperHigh 源码工作区执行。选中技能可查看各 Agent 的加载目录与链接状态。
点击「分享」后，在弹出的对话框选择文件夹、`.zip` 或 `.rar`，确认后选择导出位置。ZIP 无需外部工具；RAR 需要本机安装 RAR/WinRAR。接收方可解压后，在全局或项目范围导入包含 `SKILL.md` 的文件夹，再链接到需要的 Agent。
当前工作区的 `.superhigh/skills` 属于项目，用户主目录中的 `.superhigh/skills` 属于全局。
系统技能按随应用提供的内容识别；其他工作区的普通 Skills 保持项目来源。历史工作区中的 `.codex/skills` 不会因此自动归属 skillshare；只有配置、指向已知技能源的链接或受管副本清单能证明归属。可通过内置 `skillshare` Skill 查询历史工作区并显式接入指定工作区，保留原有普通技能。
缓存、日志、附件和终端状态是运行产物。空注册表与未登记模板不表示已有扩展。

## 测试与 CLI

SuperHigh 可通过 `superhigh-cli agent sessions/tasks` 或 `superhigh-cli mcp serve` 对外提供 Codex / Claude Code 会话调度：新建或继续会话、提交任务、查询结果、有限等待及请求中断。外部和内部 Agent 共用桌面任务表，按原生回合确认完成。MCP 配置与完整示例见 [CLI 参考](CLI.md#agent-调度与-mcp)。

### 输入框指令

输入 `/` 打开指令菜单。顶部分类栏支持点击，以及左右方向键循环切换；上下方向键选择条目。系统自带 `/prompt` 归入“系统”。全局、项目指令与 Skills 分别筛选。右键预览文件后保留菜单。

打开项目时，当前工作区根目录的 `AGENTS.md`、`CLAUDE.md`、本地 Agent Skill 或 `.superhigh/plugins/<id>/plugin.json` 都会触发 `.superhigh` 默认注册表、模板及缓存目录的补建。空 Skill 或插件目录、父目录、子项目以及全局扩展不参与判断。插件目录可通过「设置 → 插件 → 项目目录」按需创建。全局指令从 Tauri `appDataDir()/commands.json` 读取，Windows 默认为 `%APPDATA%/com.superhigh.desktop/commands.json`。两处使用相同格式：

```json
{
  "version": 1,
  "commands": [
    { "id": "review", "name": "review", "description": "检查当前改动", "content": "检查当前改动，指出错误与遗漏。" }
  ]
}
```

`id` 在同一注册表内唯一且保持稳定。`name` 在同一注册表内唯一，不能含空白或 `/`；`prompt` 是系统保留名称。`description` 可省略，`content` 为非空草稿正文，支持 `\n`。选择注册指令只将正文填入输入框，发送仍由用户确认。全局与项目同 ID 指令分别显示。每次输入 `/` 重新读取注册表；无效配置会在菜单显示错误。指令与 Skills 颜色沿用 Codex 标题的稳定 ID 分配规则。

### 脚本扩展进度

脚本工具箱固定提供“全部 / 全局 / 项目”三个来源筛选。来源由注册表位置决定，工具顶层不声明分类字段；参数的 `type` 仍可指定字符串或布尔值。点击卡片即选中并展开扩展界面，路径操作不改变选择。工具箱按工作区保存最后选择，关闭重开与应用重启后恢复。工具消失时选择现有工具，空来源不会清除最后有效脚本。

全局脚本工具登记在 Tauri `appDataDir()/script-tools.json`，Windows 默认是 `%APPDATA%/com.superhigh.desktop/script-tools.json`。沿用项目注册表的 `version: 1`、`directories` 与 `tools` 格式。全局相对路径以 appData 为基准；`directories[].path` 和工具 `script` 也可使用绝对路径，脚本必须位于登记目录中。全局 `ui` 是 `script-tools/<id>/panel.html` 等 appData 内相对路径。用户脚本与 UI 不放入应用源码。

工作区工具与全局工具按 ID 合并，项目同 ID 覆盖全局。两者均以当前工作区为运行目录，并设置 `SUPERHIGH_WORKSPACE` 为工作区绝对路径。工具元数据保留 `sourcePath`、`uiPath`，并提供 `scope`、`registryPath`、`basePath`、`sourceAbsolutePath` 与 `uiAbsolutePath`。全局相对路径以注册表目录为基准，项目相对路径仍以工作区为基准。

CLI 默认使用合并后的工具；`tools list` 和 `tools run` 均支持 `--scope effective|project|global`。例如 `superhigh-cli tools list --scope global --all --json`，或 `superhigh-cli tools run <id> --scope global --project <workspace> --arg key=value --json`。注册表无效会明确报告错误；缺少全局或项目注册表表示该范围没有工具。

`.superhigh` 脚本工具 HTML 可调用 `window.superhighScriptTool.runStreaming(values, onProgress)`。回调参数为 `{ stream: 'stdout' | 'stderr', chunk: string }`，每次提供一行（保留换行），退出时也发送没有换行的尾部文本。两条输出流并行读取，各自保持顺序；不要假定 stdout 与 stderr 之间的顺序。Python 自动使用 UTF-8 和无缓冲输出，其他运行时应主动刷新进度行。

Promise 在进程退出并读取完输出后返回原有 `{ toolId, title, exitCode, stdout, stderr }`。非零退出码仍返回结果，启动或读取失败会 reject。原有 `run(values)` 继续可用。进度回调只更新页面状态；目录等独立操作无需随生成任务禁用。

```powershell
npm test
cargo test --manifest-path src-tauri/Cargo.toml
npm run cli -- --help
```

公开版本采用 [MIT 许可](https://github.com/XMhead/Super-High/blob/main/LICENSE)。
