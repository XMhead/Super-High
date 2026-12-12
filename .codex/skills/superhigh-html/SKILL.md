---
name: superhigh-html
description: 开发 Super High 浏览器预览，验证真实桌面与手机的界面、输入、文件操作、Agent 会话调度。
---

# SuperHigh HTML

用于边改源码边体验真实界面；本技能负责预览与交互验收。

开发预览需要先定位 Super High 源码，按[源码工作区边界](../superhigh-public-publish/references/source-workspace.md)从源码根运行命令和对应脚本；应用内置 Skill 的落地目录不是源码。

## 与 IUI 配合

布局或交互体验仍有需要用户判断的取舍时，用当前环境可用的提问或预览能力呈现区别，本技能提供真实预览与受影响链路的操作证据。使用 IUI 时先查源码中的组件、宿主接口及现有示例，反馈后复验同一场景；目标已明确时直接修改与验收。用户自行安装的方案比较或工作区配置 Skill 可辅助操作，但不是本技能的前置依赖。

桌面设置多版方案用设置预览取证。需要在 IUI 内直接操作时，用 `Editor(src, parameters)` 嵌入工作区内可独立运行的 HTML 原型，通过参数切换页面和版本。打开 IUI 后实点主要控件并核对状态变化。

## 入口

已有局域网配对的主屏操作用 `mobile_phone` 查状态、读界面后继续。需要连续实时画面时再打开 `.superhigh/editor/手机实时画面.html`；它调用 [phone-screen.py](../../../scripts/phone-screen.py) 启动本机视频流，依赖已授权 ADB、Python 和 FFmpeg。

需要手机界面、当前桌面工作区或真实资源时，运行 `npm run superhigh-html -- --page mobile --no-open`，复用 `http://127.0.0.1:1421/` 的手机尺寸容器；`/mobile/` 是同源真实 MobileApp。电脑本机预览自动只读获取桌面配置并连接，用无保存凭据的浏览器会话核对首次打开体验。局域网手机及 `SUPERHIGH_MOBILE_HOST` 指定的其他 Host 沿用正常认证；连接信息不进入源码、查询参数或日志。

手机实时预览需要嵌入 IUI 或 Super High 代码预览时，运行 `npm run superhigh-html -- --page mobile --embed --workspace <当前桌面工作区>`；入口复用预览、打开 IUI，不覆盖已有不同内容。核对嵌入页面的真实 Host 连接与热更新。

设置预览入口为 `http://127.0.0.1:1422/superhigh-html.html`。Skill 管理用 `npm run superhigh-html -- --section skills --no-open`，脚本与编辑器用 `--section editors`。更新日志用 `npm run superhigh-html -- --section updates --no-open`，直接加载真实日志。需要模拟设置交互时才选择对应场景，例如 `--section mobile --scenario ready`。

项目 HTML 和脚本扩展页面由 Super High 注入字体变量。界面文字使用 `--font-ui` 与 `--font-ui-weight`，正文使用 `--font-content` 与 `--font-content-weight`，代码和终端内容使用 `--font-mono` 与 `--font-mono-weight`。不要在项目 HTML、脚本扩展或生成模板中硬编码系统字体族；主题画廊模板及其生成文件也必须遵循这组变量。

桌面主工作区模拟使用 `npm run superhigh-html -- --page desktop --no-open`，入口为 `http://127.0.0.1:1423/desktop-preview.html`。该页面读取启动目录的真实源码树，并在浏览器内复用 `WorkspaceShell`；文件写入、新建、重命名和删除只进入当前页面的覆盖层，不落盘。终端会话、CLI 输出、设置保存和工作区状态均在浏览器内模拟。默认只读读取真实 Super High 的 `themeId` 和自定义主题，因此预览颜色跟随当前桌面应用；`--theme` 显式参数优先。读取不到本机设置时回退到共享的内置主题。可用 `--scenario ready|empty|error` 切换可用、空状态和失败场景，可用 `--mode readonly` 禁止覆盖层写入；默认 `--mode simulate`。完整参数与有效值以 `node scripts/superhigh-html.mjs --help` 和 [options.ts](../../../src/preview/options.ts) 为准。

## 直接来源

| 改动 | 来源 |
| --- | --- |
| 预览启动、路由、本机连接与热更新监听 | [superhigh-html.mjs](../../../scripts/superhigh-html.mjs)、[vite.mobile.config.ts](../../../vite.mobile.config.ts)、[mobile-preview-host.ts](../../../scripts/mobile-preview-host.ts) |
| 手机工作区、文件树、文件查看与偏好 | [MobileApp.vue](../../../src/mobile/MobileApp.vue) |
| 手机 IUI 渲染、数据与交互回填 | [MobileUiPreview.vue](../../../src/mobile/MobileUiPreview.vue) → [SuperhighUiNode.ts](../../../src/components/SuperhighUiNode.ts)；Host 回传在 [mobile_host.rs](../../../src-tauri/src/mobile_host.rs) 与 [workspace.ts](../../../src/stores/workspace.ts) |
| HTML 编辑器与 IUI 双向复用、Markdown/ANSI 输出 | [projectEditorBridge.ts](../../../src/lib/projectEditorBridge.ts)、[SuperhighHtmlPreview.vue](../../../src/components/SuperhighHtmlPreview.vue)、[SuperhighUiEditor.vue](../../../src/components/SuperhighUiEditor.vue)；API 与边界以这些消费者及 `README.md` 的扩展协议为准 |
| 独立 HTML 编辑器窗口与 plugin 调用 | [EditorWindowApp.vue](../../../src/components/EditorWindowApp.vue) → [editorWindows.ts](../../../src/lib/editorWindows.ts)、[editor_windows.rs](../../../src-tauri/src/editor_windows.rs)；页面清单复用 [editorCatalog.ts](../../../src/lib/editorCatalog.ts) |
| 手机终端输入、指令点击、焦点与会话 | [MobileSessions.vue](../../../src/mobile/MobileSessions.vue) |
| 安卓状态栏、应用返回与安全区 | [MainActivity.java](../../../android/app/src/main/java/com/superhigh/mobile/MainActivity.java)、[styles.css](../../../src/mobile/styles.css)、[capacitor.config.ts](../../../capacitor.config.ts)；Capacitor 实际边距由 `SystemBars` 提供 |
| 桌面与手机文件图标 | [fileIcons.ts](../../../src/lib/fileIcons.ts)；样式复用全局 `tree-kind-icon` |
| 设置模拟 | [SettingsPreview.vue](../../../src/preview/SettingsPreview.vue) → [SettingsDrawer.vue](../../../src/components/SettingsDrawer.vue)；状态转换在 [simulator.ts](../../../src/preview/simulator.ts) |
| 桌面主工作区模拟 | [DesktopPreview.vue](../../../src/preview/DesktopPreview.vue) → [WorkspaceShell.vue](../../../src/components/WorkspaceShell.vue)；真实源码读取与覆盖层在 [workspaceSource.ts](../../../src/preview/workspaceSource.ts)，浏览器后端替换在 [desktopSimulator.ts](../../../src/preview/desktopSimulator.ts)，目录接口在 [superhigh-desktop-preview.mjs](../../../scripts/superhigh-desktop-preview.mjs) |
| 文本编辑加载与后端命令 | [workspace.ts](../../../src/stores/workspace.ts) 的 `readEditorFile` → [tauri.ts](../../../src/lib/tauri.ts) 的 `backend.readEditorFile`；模拟适配范围见上述 `desktopSimulator.ts` |
| 搜索索引与文件监听 | [workspace_watcher.rs](../../../src-tauri/src/workspace_watcher.rs) 分派原生事件；[fs_ops.rs](../../../src-tauri/src/fs_ops.rs) 维护索引、忽略规则与查询快照 |
| YAML 检查与编辑响应 | [EditorPane.vue](../../../src/components/EditorPane.vue) 同步正文与标记；[yamlSyntaxAnalysis.ts](../../../src/lib/yamlSyntaxAnalysis.ts) 调度、取消与去重；[yamlSyntax.worker.ts](../../../src/lib/yamlSyntax.worker.ts) 执行解析 |
| 聊天模式的模型、推理强度与原生菜单 | [CliChatView.vue](../../../src/components/CliChatView.vue) 查询 `read_cli_chat_ui_command`；[cli_chat_ui.rs](../../../src-tauri/src/cli_chat_ui.rs) 解析后台会话增量；[terminalMenu.ts](../../../src/lib/terminalMenu.ts) 识别菜单与忙闲状态 |
| 聊天模式的工作区、原生历史与执行详情 | [ChatWorkspace.vue](../../../src/components/ChatWorkspace.vue) → [chatHistory.ts](../../../src/lib/chatHistory.ts) 分组与筛选；[cli_conversations.rs](../../../src-tauri/src/cli_conversations.rs) 读取原生索引；[cli_chat.rs](../../../src-tauri/src/cli_chat.rs) 解析正文与工具记录 |
| 真实主题继承 | [desktop.ts](../../../src/preview/desktop.ts) → `/__superhigh_workspace/theme`；本机设置只读查询在 [superhigh-desktop-preview.mjs](../../../scripts/superhigh-desktop-preview.mjs) |
| 当前及历史更新日志 | [releaseNotes.ts](../../../src/lib/releaseNotes.ts) → 根 `CHANGELOG.md`；更新后的桌面行为见 [应用更新日志](../superhigh-github/SKILL.md#应用更新日志) |
| Agent 调度与 MCP | [agent_control.rs](../../../src-tauri/src/agent_control.rs) 持有任务；[cli_agent.rs](../../../src-tauri/src/cli_agent.rs) 与 [cli_mcp.rs](../../../src-tauri/src/cli_mcp.rs) 提供入口；[workspace.ts](../../../src/stores/workspace.ts) 处理 `agent-terminal-created` 的桌面归属 |

## 行为边界

- 聊天与工作模式的架构边界见 [CLI 技能](../superhigh-cli-tui/SKILL.md#聊天与工作模式)，操作取证见 [渲染与问答](references/chat-history.md#渲染与问答)。
- 手机断线和更新先查现有局域网配对，主屏操作和主屏安装见 [手机界面更新](../../../README.md#手机界面更新)。需要独立显示、专属 CDP 或后台更新时走 [ADB 真机验收](references/mobile-usb.md)。
- 手机预览调用真实 Host。手机与电脑独立选择工作区。首次没有手机记录时可采用电脑当前目录，之后恢复手机选择。核对电脑切换或关闭项目时手机仍在原目录，手机切换时电脑保持原项目和文件。
- 手机创建或恢复 CLI 会话按手机选中的工作区登记。桌面后台按会话目录处理，手动打开该项目时接管对应会话。按 [useMobilePages.ts](../../../src/mobile/useMobilePages.ts) 验证右滑打开会话侧栏、底部切换工作区，左滑跟手展开代码预览，往返保留文件和滚动位置。
- 令牌刷新必须立即持久化并更新正在运行的 Host；界面只显示 Host 已接受的令牌与实际运行状态。旧令牌失效后，手机打开连接设置，等待重新验证。
- 手机 HTML 标签可切换源码与预览。文档、资源和项目编辑器消息复用电脑宿主的处理能力，文件选择和绑定留在手机预览。旧页面响应不得写入新页面。聊天、Markdown 和 HTML 的表格支持就地复制和全屏查看，优先采用表题或无障碍标签，其次采用邻近小节标题。
- 手机控件复用真实行为与共享资源。聊天模式用右上角气泡加号新建，核对左侧栏搜索和日期分组，顶部不放横排会话标签。文件类型标签大写，Markdown 标签直接切换原文/渲染并保留偏好。终端菜单实点后核对焦点、输入转发和实际输出。
- 桌面主工作区模拟只允许读取启动目录内的源码。目录接口拒绝目录外路径；原始源码保持只读，浏览器覆盖层提供可撤销的写入、新建、重命名和删除演示。该页面不调用真实 CLI、Tauri 命令或本机文件写入。
- 桌面模拟的 `backend.readFile` 与 `backend.readEditorFile` 均读取真实源码，编辑仅进入页面覆盖层。`searchProjectFiles` 固定返回空结果，因此该模拟不验证真实搜索；搜索验收使用桌面入口。适配器变更时按 [desktopSimulator.ts](../../../src/preview/desktopSimulator.ts) 的实际替换范围更新边界。
- 先判断数据与动作能否在浏览器直接复用；本地日志、Markdown 和已有真实读取能力直接加载，不因进入预览而替换为模拟数据。仅需模拟的设置动作才覆盖 store 并截断后端调用，明确标记并补状态转换及失败反馈；浏览器不具备的桌面更新操作禁用。
- 热更新仅监听源码，构建缓存、产物与临时公开树不触发页面重载。测试会话记录创建来源和 ID，只清理本轮创建的对象。

## 验收与排错

原生附件对话框使用 [inspect-file-dialog.ps1](scripts/inspect-file-dialog.ps1)，默认只读。取消示例：`pwsh -NoProfile -File .codex/skills/superhigh-html/scripts/inspect-file-dialog.ps1 -ProcessId <桌面PID> -ExpectedDirectory <工作区目录> -Cancel`。从实际附件按钮打开后调用；多对话框用 `-Hwnd` 定位。

选文件用方法 `native_file_dialog_inspect` 的 `select_paths` 传绝对路径数组，脚本参数为 `-SelectPathsJson`，与 `cancel` 互斥。核对 `ok`、`directoryMatches`、`closed` 和 `submittedCount`，再按[附件验收](references/chat-history.md#附件)检查应用草稿。回归：`python -B .codex/skills/superhigh-html/scripts/test_inspect_file_dialog.py --tmp-root <任务临时目录>`，使用隔离原生对话框；加 `--engine <skill_engine.py>` 验证清单调用。

### 主题取证

Markdown 表格边界不清晰时，使用 [inspect-preview.mjs](scripts/inspect-preview.mjs) 的 `--view element --selector '.markdown-body :is(table,th,td)'` 读取 `elements[].style` 的实际颜色、四边边框、折叠边框及裁切属性，结合 `scroll` 与 `rect` 判断溢出；主题继承按下述入口检查，修复后在原入口核对完整边界与深浅主题。

主题继承用 [inspect-preview.mjs](scripts/inspect-preview.mjs) 的 `--view theme --selector <目标CSS选择器> --theme-token color-bg-primary` 分别读取主窗口和内嵌页面；变量名参数不带开头的 `--`。独立 WebView 指定各自的 `--page-url`，iframe 指定主窗口地址和 `--frame-title`；只使用认证跳转后的无令牌地址。比较实际目标的 `background`、文字色、目标与根变量及祖先背景层；缺少目标或层数截断时不判通过。检查正文、侧栏和受影响控件，以及深浅主题切换；验收后恢复原主题。透明背景还须核对实际窗口合成效果，DOM 色值或根变量一致不能代替可见结果。

### 性能回归

- 在原问题工作区对比同一输入和操作频率，分开记录首次索引、热索引与空闲状态。CPU 同时记录进程累计秒数、采样时长和逻辑核心数，注明百分比按单核还是整机计算。
- 文件监听分别验证已索引文件和被忽略文件的连续写入；检查事件处理是否遍历或复制整份索引。性能下降到目标范围后，再核对新增、删除、重命名、修改时间和忽略规则变化，避免靠漏更新换取低占用。
- 大 YAML 同时看主线程长任务、交互响应和 Worker 完成时间。后台解析耗时不能写成界面阻塞，也不能用界面恢复响应证明解析变快；确认正文实际显示，并验证编辑后立即保存、错误定位、快速切换文件和过期结果丢弃。
- 调整忽略过滤时沿用正式遍历器的规则语义，区分内容事件与结构事件；覆盖嵌套规则、白名单和已删除的旧路径。调整后台解析时覆盖版本失效、任务终止与失败重试，保留即时正文同步。

### 运行与交互

排查 CLI 模型或会话身份与配置不符时，用 [inspect-cli-environment.py](scripts/inspect-cli-environment.py)：`python .codex/skills/superhigh-html/scripts/inspect-cli-environment.py --pid <宿主PID> --pid <CLI_PID> --json`。入口只读 Windows x64 进程，清理名单直接读取 [terminal.rs](../../../src-tauri/src/terminal.rs)；只返回模型值、会话标记名称，以及认证、代理和配置目录是否存在，错误时明确标记结果不完整。

区分启动参数、父进程环境与 CLI 自己加载的配置。修复时核对内嵌终端、外部 CMD、Codex bridge 和 Agent 任务的实际公共启动路径，保留认证、代理、配置目录及显式会话覆盖。模型 ID 生效只证明请求选择，号池归属仍需代理端请求证据。

修改 Agent 调度或 MCP 后，用 [check-agent-mcp.py](scripts/check-agent-mcp.py) 检查实际部署入口：`python .codex/skills/superhigh-html/scripts/check-agent-mcp.py --cli <superhigh-cli.exe绝对路径>`；手机工具加 `--mobile`。脚本只验证 stdio 握手、工具发现、参数拒绝和桌面只读访问，不创建任务、修改客户端配置或替代执行验收。

真机 UI 用 [check-phone-ui.mjs](scripts/check-phone-ui.mjs)，主屏与音频采样用 [check-phone-continuity.py](scripts/check-phone-continuity.py)；命令和证据判读统一见 [ADB 真机验收](references/mobile-usb.md)。

已配对手机优先按[手机界面更新](../../../README.md#手机界面更新)用 `superhigh-cli mobile lan-update --apk "<APK绝对路径>" --json`，手机确认安装。短链与安装回执见[更新验收](references/mobile-usb.md#更新与退出边界)。[serve-mobile-apk.mjs](scripts/serve-mobile-apk.mjs) 仅供独立下载服务备用，其回环自测不覆盖配对更新。

涉及任务执行时，核对唯一任务引用、原生回合与实际回答；覆盖本次改动涉及的续问、重复提交、断线和中断分支。创建成功还须确认桌面按项目登记会话，后台创建保持当前工作区与活动终端。验收结束只关闭本轮创建的会话，并核验对应子进程退出。

根据截图或视频调整布局前，先确认用户指向的区域。区分安卓系统栏、WebView 安全区、页面控件和终端内容。素材未覆盖目标时，先澄清该区域；仅推进已明确的独立改动。用户补充标注后，撤回依据错误定位产生的无关修改。

安卓系统栏和安全区问题分别核对原生窗口、Capacitor 实际边距及 DOM 坐标；安全区只消费一次。浏览器窄屏只能验证页面布局。原生代码编译成功不能证明白块已在真机消失；无真机证据时，说明原生效果待验，远程页面无法调用原生能力时说明新版 APK 需求。

字体继承或字形差异用 [inspect-rendered-fonts.mjs](../../../scripts/inspect-rendered-fonts.mjs) 实测：`node scripts/inspect-rendered-fonts.mjs --cdp <调试HTTP地址> --page-url <实际页面URL> --output <项目临时目录/font-evidence.json>`。按 `--help` 筛选 frame 和文字元素；检查目标路径、iframe 标题及采样范围，不能把父页面结果当作 iframe 结果。未取得目标 frame 或目标文字时，不能判定通过。

字形来源以 `CSS.getPlatformFontsForNode` 为准，分别查看中文和英文。核对字重时，用 `--selector` 选同一字体栈的正文、表头与粗体，加 `--weight-sample <同一段短文字>`。在 `weightComparison` 比较像素差异和墨迹量。可变字体的不同字重可能共用一个 PostScript 名称。


涉及手机终端适配、空白、卡顿或跨桌面实例切换时，先按 [手机终端排错](references/mobile-terminal.md) 定位数据、渲染与 Host 归属，并在正式构建前完成相应压力场景。

仅覆盖本轮受影响的完整操作链路，在 390 px、涉及窄屏布局时补 360 px：

- **终端**：从本轮涉及的入口（指令图标、直接点选、操作按钮）进入后，继续输入、Backspace/Delete、Enter 和退出；确认焦点回到终端。快速连续输入保持顺序，切换或关闭视图后迟到输入不会写入其他会话。
- **手机 IUI**：分别检查代码预览中嵌入手机页面和手机中打开 `.shui`；后者验证渲染／源码切换、选项、状态落盘、原会话回填及外部修改刷新，区分未绑定会话与回填成功。`Editor` 和本地音视频的手机限制以 `MobileUiPreview.vue`、`SuperhighUiNode.ts` 和 Host 的实际实现为准。
- **文件与工作区**：展开/收起目录、保留兄弟节点、打开子文件再返回，核对路径、展开状态及滚动位置；查看器开关双向切换，图标与桌面规则一致。真实 Host 的可空字段按实际返回值处理。
- 双端文件预览走[真机文件预览验收](references/mobile-usb.md#文件预览)检查聊天链接与表格。手机打开文件或切换预览模式时，桌面标签和模式保持不变。电脑切换文件时，手机保留原预览。按改动检查 HTML 资源和项目编辑器文件绑定。
- **设置模拟**：修改后刷新核对保存，按改动检查重置、空状态或失败场景。保存源码后观察已有页面热更新。
- **桌面主工作区模拟**：先验证源码树、文件打开和终端输入，再验证覆盖层写入、新建、重命名、删除及重置；分别检查 `ready`、`empty`、`error` 和 `readonly`。确认刷新后原始源码未被修改。

同一桌面实例的工作区切换、重启与交互取证串行执行。动作前核对当前工作区和 CDP target，以 DOM 或终端缓冲中的目标状态判断完成，再继续依赖操作。其它任务改变实例状态时，暂停依赖该实例的交互，继续静态检查；状态稳定后重新发现 CDP target 并核对工作区。交互无变化时先读目标状态和去重后的首条页面异常，再定向修复。截图只辅助布局判断，关键结果保留路径、状态、行数或焦点等结构化证据。

实时聊天模型刷新验收覆盖首次进入、具体模型切到 Default、模型与推理强度两级选择，以及聊天/工作模式往返。比较聊天按钮与 CLI 当前状态中的模型和推理强度；菜单关闭或日志返回后仍须一致。切换模型可能保存 CLI 默认配置；验收后恢复原模型与推理强度。

聊天侧栏、原生会话读取、恢复、发送确认、用量费用与工具时间线改动，先读 [聊天历史验收](references/chat-history.md)。

模型状态回归测试使用 `npx vitest run src/components/CliChatView.test.ts src/lib/cliChatText.test.ts`。覆盖点击与键盘选择、迟到旧日志，以及菜单关闭后旧画面短暂重现；回归测试不能替代真实 CLI 验收。

HTML、IUI、聊天、主题、通知与终端排错用 [inspect-preview.mjs](scripts/inspect-preview.mjs)：`node .codex/skills/superhigh-html/scripts/inspect-preview.mjs --cdp <调试HTTP地址> --page-url <页面精确URL> --view html|iui|chat|notices|theme|element|terminal`。同 URL 多窗口从 `/json/list` 选择 `--target-id`；iframe 加 `--frame-title`。表单状态用 `--view element --selector <CSS选择器>`，根据 `elements` 核对参数更新、输入保留及几何尺寸；`remainingElements` 非零时缩小选择器或提高上限。渲染器启用、回退、WASM 和缩放检查见 [终端渲染验收](references/terminal-rendering.md)。通知读取 Tauri `getAllWindows()` 标签与可见性；播放、恢复对话和通知回填在实际消费者中交互验收。脚本回归：`node --test .codex/skills/superhigh-html/scripts/inspect-preview.test.mjs`。

多行链接或局部裁切控件点击后无变化时，使用上述 `--view element --selector <目标选择器>` 的 `elements[].clickPoint`。脚本在可见片段内做命中测试，返回相对该文档视口的整数 CSS 像素坐标，可直接传给 Agent Browser 的 `mouse move`；iframe 点击先换算到宿主视口。为 `null` 时先滚动目标或处理遮挡，布局变化后重新取证。点击后核对目标文件内容或控件状态。

原生视频有进度而画面空白、局部遮挡或裁切时，用 [inspect-native-video.py](scripts/inspect-native-video.py)：`python -B .codex/skills/superhigh-html/scripts/inspect-native-video.py --pid <桌面PID> --output <任务临时目录/window.png>`。多个视频窗口用 `--hwnd` 精确选择。核对 `pid`、`window` 的实例与物理坐标，再用 `surfaces` 的 `visible`、`region` 区分隐藏和局部裁剪。`complete` 为假时，按 `errors` 重新选择或取证，按 `remainingSurfaces` 或区域的 `remaining` 调整上限。查看 `screenshot` 窗口位图中的原生视频像素。将 DOM 遮挡范围与原生区域对应后，再修改 [NativeVideoPlayer.vue](../../../src/components/NativeVideoPlayer.vue) 与 [native_video.rs](../../../src-tauri/src/native_video.rs)。验收覆盖角落、中间浮层、移开后恢复，以及播放、暂停、进度跳转。脚本回归：`python -B .codex/skills/superhigh-html/scripts/test_inspect_native_video.py`。

通知按“事件检测 → 窗口创建 → 前端就绪 → 可见性 → 原会话回答”定位；手机通知 feed 已记录只证明进入 `notify`。主窗口 CDP 列表缺少子窗口，不代表未弹出。窗口创建后消失时，核对 [cli_completion.rs](../../../src-tauri/src/cli_completion.rs) 的 `${label}-ready` 超时，以及 [CliCompletionNotice.vue](../../../src/components/CliCompletionNotice.vue) 挂载时的异步异常和 [通知权限](../../../src-tauri/capabilities/cli-completion.json)；新增 Tauri API 调用同步核对该窗口 capability。用户截图已显示通知时，继续核对对应会话。

Plan 与异步问答按 [聊天验收](references/chat-history.md#渲染与问答) 检查显示、模式切换、提交和原生回答记录。

打开文本后核对实际内容长度及当前面板：Monaco 模型或 Markdown 渲染正文必须对应目标文件。标签出现、命令返回或无控制台异常都不代表内容加载成功。空内容先区分数据读取与面板渲染，再检查适配器入口。

桌面正式版界面取证用 `PrintWindow`（`PW_RENDERFULLCONTENT`）抓目标窗口位图：`CopyFromScreen` 会抓到遮挡窗口，`AppActivate` 不保证窗口到前台，`PostMessage` 注入键盘对 WebView2 无效，不用消息注入代替真实输入。需要窗口内的多步交互（打开文件、拖拽分栏等）时走 [桌面 UI 定位与验收](../super-high-ui-constraints/SKILL.md#桌面-ui-定位与验收) 的 `agent-browser --cdp` 通道；`SetCursorPos`/`SendKeys` 注入只能做单步取证（取前台前先敲一次 ALT，组合键与部分字符会失败或被输入法改写），不要用它拼多步操作。浏览器内无法复现的渲染问题可只读同一份文件内容，用 `npm run dev`（1420）按改动前后的配置各建一个编辑器，再用 `msedge --headless=new --virtual-time-budget=<毫秒> --screenshot=<png>` 出图对比。代码预览只打开当前工作区内的文件，应用启动恢复上次活动工作区，原场景在别的工作区时先切到该工作区再验收。

单组件的临时验收页放 `.agent/tmp` 并由 dev server 提供时，[vite.config.ts](../../../vite.config.ts) 的 `watch.ignored` 含 `**/.agent/**`：改验收页自身的脚本后 Vite 仍返回旧模块，须重启本次启动的 dev server；`src` 下源码照常热更新。

测试按改动选择现有 `src/mobile/MobileApp.test.ts`、`src/mobile/MobileSessions.test.ts`、`src/preview/localHost.test.ts` 或 `src/preview/simulator.test.ts`；参数改动检查有效与无效输入。单元测试不代替真实 Host 操作，已通过且源码未变的检查直接复用。

完成受影响链路后，再按 [发布收口](../superhigh-github/SKILL.md#发布收口) 冻结交接。交付提供具体预览 URL 和实际验证范围，保留用户继续使用的服务；本机页面调试与正式安装包状态分别说明。

## 方法

方法与流程由本 skill 的 `assets/skill-engine.yml` 声明；按以下入口查询和调用：

- 查找：`find --skill superhigh-html --workspace . --query "<关键词>" --limit 5`；浏览用 `catalog --skill superhigh-html --workspace . --limit 10`，按 `next_offset` 翻页。
- 契约：`describe --skill superhigh-html --workspace . --name <名>` 读取选中 method/workflow 的参数；完整定义加 `--detail`。
- 执行：`call|run --skill superhigh-html --workspace . --name <名> --args-json <JSON>`；方法用 `call`，流程用 `run` 并默认加 `--state-inline`，导入名称保留命名空间。
- 判断点：内存模式在 `status: waiting` 时保留返回的 `state` 对象，按 `judge` 审查后经标准输入传给 `resume --state-stdin --answer-json <JSON>`；需要跨会话恢复时显式指定 `--state <文件>`。
