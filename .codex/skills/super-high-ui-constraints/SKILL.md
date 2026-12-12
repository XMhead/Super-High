---
name: super-high-ui-constraints
description: 约束本仓库 Vue/Tauri 前端改动。在修改任意前端组件、CSS、项目 Skills 界面、导航、按钮、卡片、开关、对话框、主题样式、可见文案，或复用 Codex 标题配色时使用。
---

# Super High 界面约束

这些约束用于维护 Super High 本身。先按[源码工作区边界](../superhigh-public-publish/references/source-workspace.md)定位源码并读取该工作区指令；源码引用以仓库根为准，不将本技能的项目设计偏好应用到无关用户项目。

## 规则

- 技术栈固定：Vue 3、Vite、Tauri 2、Rust。
- 做真实应用界面，不要营销页或占位 UI。
- IUI 与聊天流优先展示对话、当前进度和失败信息。标题、状态与正文重复时只显示一次，工具细节可展开。追加文字时只让新增部分渐显，用户上滚回看时保持阅读位置。
- 用户偏好清晰的面板分割。顶部工具栏与正文分栏共用布局基准，各控件明确归属对应面板，边缘精确对齐。
- 顶部搜索框贴合代码预览的分割线边缘，排序框贴合 CLI 一侧起点；保留实际分割线宽度，左右布局交换时镜像处理。
- 设置页标题只显示名称，不附加讲解小字；适用于已有页面和新增分类。需要说明的选项放在对应设置行，不另写标题副说明。
- 设置页采用“个人 / 集成”侧栏分组与紧凑设置行：名称在左、控件在右，插件放“集成”，主题用下拉选择，不铺满主题卡片。设置开关按已确认参考使用小型滑动开关。
- 浏览器实时预览与交互模拟使用 [superhigh-html](../superhigh-html/SKILL.md)，直接复用应用组件；显式模拟场景可使用标明来源的模拟数据，不能把模拟结果当作桌面后端验收。
- 使用 `src/lib/theme.ts` 与 `src/styles.css` 中的全局主题变量；若已有主题 token，不要硬编码一次性颜色。内嵌页面主题验收按 [主题取证](../superhigh-html/SKILL.md#主题取证) 检查实际背景、覆盖和合成。
- 字体功能必须同时接入 `@font-face`、全局字体变量和真实消费者；分别核对界面、正文、Monaco 编辑器与 xterm 终端，切换后确认实际字体选项刷新。DOM 文字按 [字体实测](../superhigh-html/SKILL.md#验收与排错) 核对字形来源；画布终端仍需核对渲染配置及实际显示。
- 所有可见文字、编辑器和终端字体必须消费 `--font-ui`、`--font-content`、`--font-mono` 或 `font: inherit`；组件、共享 CSS、移动端 CSS、内嵌预览和第三方编辑器配置中禁止硬编码系统字体族或 `monospace`、`sans-serif` 等通用族。Fallback 只允许集中在 `src/lib/fontStyles.ts` 和根变量初始化中，新增消费者必须同步接入当前字体变量和对应字重。
- 字重参数以 `src/lib/typography.ts` 为唯一运行时来源；默认档位保持 `500/600/700`，调整时不得降低已有 `500` 及以上文字。需要比较或回滚时切换现有 profile，不在组件内新增数字字重。Serif 正文可做局部视觉补偿，但代码块和终端仍保持等宽字重。
- Markdown 内容复用 `src/lib/markdown.ts` 的 `renderMarkdown` 与 `src/markdown.css` 的 `markdown-body` 样式；文件阅读复用 `EditorPane.vue` 的标签和预览，不把 Markdown 源码作为最终阅读界面另造纯文本区。
- 文件同时支持渲染和源码定位时，路径链接沿用当前模式。视图在 `EditorPane.vue` 核对，持久偏好在 `src/stores/workspace.ts` 核对。验收从受影响的入口点击带位置的链接，分别检查渲染块、源码行列及返回原标签后的模式。改动持久化时，重启核对手动选择。
- 文本编辑按文件编码读取，每个标签保存自己的编码；普通保存沿用原编码。
- 混合编码或目标编码无法无损表示内容时，阻止默认写回；提供显式选择目标编码的转换入口。
- 日志文本可含 ANSI `ESC`；探测器不能仅凭 `ESC` 判为二进制。
- 去掉占位或虚假内容，例如 `plugins`、演示项目名、假数量、假计时器、写死的状态文案等。
- 控件偏**密**、偏**矩形**：按钮应为方形或矩形，圆角仅允许较小值。
- 普通控件不要用药丸形、正圆、球体、气泡、胶囊等样式。
- 卡片圆角不超过 8px。**项目 Skills**：以信息密度为先——可用**多列紧凑卡片网格**或横向长条行，避免单行一项却占大块空白；与产品当前布局保持一致。
- 操作状态要一眼能看懂。Skills 需在明显的方形/矩形状态区展示启用数量，例如 `3/4 已启用`。
- 功能按钮组在放得下时尽量**单行横排**；不要把少量按钮拆成多行稀疏散布。
- 确认对话框固定左确认、右取消；删除确认和输入确认复用 [AppDialog.vue](../../../src/components/AppDialog.vue) 的默认顺序。
- 工具栏可能溢出时，保持单行：标签紧凑 + **横向滚动**，而不是自动换行堆多行。
- 项目编辑器只能保留一份同一资源的导航、搜索和文件列表：接入 SuperHigh 原生资源管理器时，必须删除项目 HTML 中对应的旧侧栏/列表，搜索应放进原生资源管理器标题栏。用户已主动选择打开的编辑器、文件或页面，不要再用无操作价值的重复标题占空间。
- 文件图标统一使用 `src/lib/fileIcons.ts` 的映射和全局 `tree-kind-icon` 样式；编辑器标签、打开文件列表、面包屑、文件管理网格和手机文件列表不得各自维护扩展名映射或绘制另一套文件图标。
- 设置中的 Skill、编辑器和脚本工具按类别复用同一图标。同类条目使用相同图形和主题色，原型与正式界面沿用。
- 来源标识统一使用 [SourceBadge.vue](../../../src/components/SourceBadge.vue)。唤起指令与脚本工具共用其文字、颜色和边框；后续来源入口直接复用，禁止复制样式。
- 脚本工具来源固定“全部 / 全局 / 项目”。三个按钮等宽，并与卡片左右边缘对齐；卡片点击选中并展开，路径按钮阻止冒泡。选择通过 AppSettings 按工作区保存。
- 编辑器的打开文件列表按钮放在 MD/YAML 控件右侧。浮层纵向对齐按钮顶部，横向贴合代码预览与 CLI 分割线外沿；布局交换时镜像，不留额外间距。
- 顶部文件标签与展开列表统一复用 [EditorFileTab.vue](../../../src/components/EditorFileTab.vue) 和全局 `.editor-tab` 样式。图标、字体、字号、字重、颜色、间距及分割边框只有一份维护源；列表仅增加纵向布局、溢出和方向规则。
- 展开列表悬停时复用当前代码预览渲染器，只改变面板内临时预览。移出或取消恢复原文件；点击才提交工作区选择。悬停不得改写内容、打开历史或持久选中项。
- 面包屑、菜单、下拉框、右键菜单等浮层必须锚定实际触发控件；不要固定到整条工具栏或容器左上角。
- 深色界面里的浮层和按钮状态禁止白色光晕、默认亮色 halo、发白描边或发光阴影；优先用主题边框、纯色 hover/active 和 `box-shadow: none`。
- 普通控件的键盘焦点复用全局 `:focus-visible` 主题色细线，不使用浏览器原生黑色轮廓。焦点线向内绘制，避免在密集布局中被挤压或裁切；组件自定义焦点也必须使用主题变量。
- 窄侧栏的行内编辑必须保留名称输入宽度；放不下输入与操作时，保存和取消在下一行并排。备忘录分类输入保持静态名称的居中位置、字号和行高，并保留右侧操作列。验收编辑、焦点、保存及取消状态。
- 浮层列表字号、行高和触发区域保持一致，除非同一界面已有明确层级规范。
- 在桌面宽与窄宽下都要核对文案是否放得下；命令标签不要重叠或被裁切。

## Codex 标题配色

- 用户提到“Codex 标题配色”时，使用 Codex CLI `/resume` 的 14 色标题方案。
- 统一复用 [theme.ts](../../../src/lib/theme.ts) 的 `memoTitleColor(stableId)`；色板以同文件的 `MEMO_TITLE_RGB` 为权威源。
- 深色主题使用 Catppuccin Mocha 亮色，浅色主题使用 Catppuccin Latte；RGBA 的 Alpha 固定为 `1`。
- 原版输入为完整会话 ID 的 UTF-8 字节；复用时传稳定对象 ID，名称、时间和列表位置不参与分配。
- 分配采用 FNV-1a 64 位哈希。初值为 `0xcbf29ce484222325`，逐字节异或后乘 `0x100000001b3`，每步保留低 64 位。
- 最终哈希对色板长度取模，得到从 `0` 开始的色板索引；精确实现统一由 `memoTitleColor` 承载。
- 同一色板下，改名、排序、增删其它对象和重开保持同色；不同对象允许同色，相邻对象无需异色。
- 原版从当前语法主题按 scope 顺序提取前景色，末尾追加主题 accent，再按首次出现顺序去重。
- 原版排除基础文字色、背景色、注释色、标点色，以及配有特殊背景的前景色；默认 Mocha、Latte 各得到 14 色。
- 本项目复用默认色板的原始顺序；色板内容、顺序或长度改变会影响既有分配结果。
- 新消费者通过 `buildSurfaceVars` 注入的 `--memo-title-0` 至 `--memo-title-13` 使用配色；核对改名及重开后颜色不变。

## 桌面 UI 定位与验收

- 修改前从现有同类界面反查组件、状态和样式，再用导入与调用关系找消费者。复用是调用共同实现；仅复制外观、补一个开关或注册入口不能证明接入完成。
- 公共 UI 改动按实际消费者核对桌面、手机、聊天与工作模式、HTML 与 IUI；只覆盖存在的调用链。容器可以不同，共享行为、主题与字体仍消费原权威源；设备限制按原契约保留。交付指出调用位置和实际覆盖的场景。
- 精简 Vue 条件分支时，同步解包失去指令的 `<template>`；普通 `<template>` 会隐藏子控件。共享组件中保留的入口按实际可见性和点击结果验收，覆盖工具栏与空状态；DOM 文字断言不能证明按钮可见。
- 文件树与分栏定位 `src/components/WorkspaceShell.vue`（布局）、`ExplorerPane.vue`（资源管理器）、`FileTreeNode.vue`（树行）；文件管理区在 `FileManagerPanel.vue`，文件代码编辑在 `EditorPane.vue`，共享样式在 `src/styles.css`。用 `rg -n` 定位声明、模板和样式块，再按段读取。
- `.superhigh/editor` 的 HTML 编辑器定位 `src/lib/editorCatalog.ts`（清单）与 `SuperhighHtmlPreview.vue`（页面宿主）；独立窗口定位 `EditorWindowApp.vue`、`src-tauri/src/editor_windows.rs`，顶部入口在 `AppTopBar.vue`。
- 新建原生窗口时核对窗口标签对应的 capabilities 与实际 Tauri 调用；关闭验收须确认目标已从窗口表移除，主窗口和原会话仍在。
- 文件资源管理器复用 `ExplorerPane`、`FileTreeNode` 及工作区的展开状态和宽度设置；接入后删除旧组件、独立状态和专用样式。移除标题或路径行时，同步调整相邻区域的布局行定义。
- 新增占满工作区的面板（与 `FileManagerPanel`、`GitPanel` 同级）时，把根类名加入 `src/styles.css` 中 `.workspace-main.activity-bar-hidden :is(...)` 列表，否则隐藏活动栏后面板仍从第 2 列开始、左侧空出一列。组件 scoped 样式不要写 `:global(.a) .b`：Vue 只编译出 `.a`，后代选择器被丢弃，规则会落到父级网格上。
- 分栏对齐按实际控件与面板的边缘坐标验收；拖动分割线、窄窗口、左右布局交换和相关侧栏显隐后，坐标仍须一致。分栏内有嵌套尺寸容器时，用命名 `@container` 指定负责分栏的祖先，核对分割线在宽、窄布局下的可见性及拖动结果。
- 同一分栏内可并存的浮层，在宽、窄布局都同时打开。实点各浮层靠近相邻边缘的控件，核对动作结果。排查遮挡用[界面取证](../superhigh-html/SKILL.md#验收与排错)的 `--view element` 查看 `elements[].clickPoint`。
- 桌面自动化用 `scripts/integrate.ps1 -Restart -Automation`（已部署时 `-RestartOnly -Automation`）在会话保护下启动，端口见 `src-tauri/src/lib.rs` 的 `WEBVIEW2_AUTOMATION_PORT`。从该端口的 `/json/version` 取完整 browser WebSocket URL，用全局 Agent Browser 的 `session_control.py connect` 建立专属会话并保存返回对象，按该 skill 的借用 CDP 流程断开。先用 `tab <targetId>` 选中目标，后续命令加无参数开关 `--pin-tab` 固定目标，目标消失即停止。只关闭本次创建的编辑器窗口，保留主窗口及原会话。只对目标区域取 snapshot，`errors --json` 按首行去重，定位时再取堆栈。验收结束运行 `-RestartOnly` 恢复普通启动并关闭调试端口。
- 应用重启后，使用新的 `--session <验收名>` 连接当前 CDP，并重新选择目标。复用会话可能保留旧目标错误；只将新会话中复现的错误归因于当前版本。
- 自动化操作 CLI 输入框时，派发 Enter 前先断言目标浮层（Skills、历史补全）存在；浮层未打开时 Enter 会把草稿发送给真实 CLI 并消耗用量。
- PowerShell 中的 Agent Browser 引用参数用引号传入，如 `click '@e1'`；截图按当前 CLI 帮助指定项目临时目录，并以返回路径核对实际落点。
- 宽、窄窗口验收使用 Tauri 原生窗口尺寸，在允许范围内调整并恢复原尺寸；不要对桌面 WebView 使用 `set viewport` 或设备模拟。若已有覆盖，解除持有覆盖的自动化连接并清除设备尺寸覆盖，不用关闭应用恢复。核对页面视口、原生窗口客户区与系统缩放匹配后再交付；仅新建 CDP 连接执行清除不代表原连接的覆盖已解除。
- 白边、整体偏移或裁切先比对真实窗口与页面视口，再查目标元素的 `getBoundingClientRect()` 和滚动范围；页面内部截图或根元素位于原点不能证明窗口显示正常。视口匹配后仍裁切才修布局，并验证原问题场景。
- 启动页定位 `WelcomeScreen.vue` 与 `src/styles.css` 的 `.welcome-screen`、`.welcome-panel`；最近项目较多或路径较长时，核对顶部入口可见、末条可滚动到达且无横向溢出。超高内容不能因居中落到负坐标。

## 手机 UI 实时预览

- 手机聊天与桌面聊天共用 [CliChatComposer.vue](../../../src/components/CliChatComposer.vue)，保留它的圆角输入框和发送按钮。手机附件、语音和回车换行由 [MobileSessions.vue](../../../src/mobile/MobileSessions.vue) 接入。
- 用户要求在电脑实时修改、预览手机 UI 时，按 [superhigh-html 入口](../superhigh-html/SKILL.md#入口)启动热更新；指定 IUI 或电脑代码预览时直接在该容器打开。`mobile:build` 生成的静态页面不能替代热更新预览。
- 预览使用真实 `MobileApp`，分别核对页面可见、连接真实 Host、保存源码后热更新。HTTP 成功或构建通过不等于用户已看到界面；已有可用预览和确认直接复用。
- 浏览器控制不可用或打开操作被拒绝时，直接给链接让用户打开；只有工具观察或用户确认后，才表述为“已显示”。
- 用户继续使用的预览服务保持运行。预览迭代先确认 UI，正式交付再按发布流程打包，不为每次预览修改反复构建安装包。

## 验收

按本次 diff 核对上面的相关约束；只在修改相应文案、圆角、光晕或浮层定位时检查该项。构建与实际入口验收沿用发布技能的收口流程，正式构建包含前端检查。

改动 IUI 渲染器、组件库或共享样式后，先运行 `npx vue-tsc --noEmit` 和相关 Vitest，再在真实 IUI 预览核对布局与交互；`shui_check` 只覆盖 `.shui` 语法与组件参数。

## 方法

方法与流程由本 skill 的 `assets/skill-engine.yml` 声明；按以下入口查询和调用：

- 查找：`find --skill super-high-ui-constraints --workspace . --query "<关键词>" --limit 5`；浏览用 `catalog --skill super-high-ui-constraints --workspace . --limit 10`，按 `next_offset` 翻页。
- 契约：`describe --skill super-high-ui-constraints --workspace . --name <名>` 读取选中 method/workflow 的参数；完整定义加 `--detail`。
- 执行：`call|run --skill super-high-ui-constraints --workspace . --name <名> --args-json <JSON>`；方法用 `call`，流程用 `run` 并默认加 `--state-inline`，导入名称保留命名空间。
- 判断点：内存模式在 `status: waiting` 时保留返回的 `state` 对象，按 `judge` 审查后经标准输入传给 `resume --state-stdin --answer-json <JSON>`；需要跨会话恢复时显式指定 `--state <文件>`。
