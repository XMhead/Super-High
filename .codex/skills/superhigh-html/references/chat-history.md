# 聊天历史验收

## 定位

SuperHigh 用户使用 cc-switch。CLI 存储兼容优先复用或参考 cc-switch 的读取逻辑，cc-switch 数据库只读；会话正文仍从 CLI 原生数据读取。

聊天阅读器参考 cc-switch v4.0.44 的原生记录配对与按需全文读取，在 SuperHigh 内部独立实现，不依赖其安装或数据库。工具参数与输出的预览、JSONL 字节引用和 512K 字符续页位于 `cli_chat.rs`、`cli_chat_content.rs`；桌面与手机共用 `CliChatStep.vue`、`CliChatBlock.vue`。桌面目录、已加载内容搜索、筛选与每轮步骤分批展示由 `CliChatView.vue` 管理。展开失败项、展开普通工具、点击全文及续页分别验收，确认未提前请求全文，失败可重试且仍保留预览。

Codex 主列表依据 `session_meta.source.subagent` 排除子会话，手动 fork 的主会话仍保留；`\\?\` 扩展路径与普通 Windows 路径归一。轻量扫描从日志头取身份与标题，从尾部取原生活动时间；复制文件的修改时间不得覆盖日志时间。

原生 `final_answer` 后继续出现新执行活动时，较早的回复保留为过程正文，不能作为整轮最终回复；迟到的已有调用结果与元信息不使真正的最终回复降级。验收包含恢复后继续执行、没有结束记录的长会话，以及输出或元信息晚于最终回复到达的记录。

| 范围 | 权威实现 |
| --- | --- |
| 全局会话、工作区归属、配置目录、索引缓存 | `src-tauri/src/cli_conversations.rs`：`list_all_conversations`、`historical_chat` |
| 原生标题 | Codex `session_index.jsonl`、只读 `state_N.sqlite`，按会话 ID 关联；缺失时才回退首条用户内容 |
| 正文、思考与工具输出 | `src-tauri/src/cli_chat.rs`；OpenCode 实时完成信号经 `read_opencode_live_chat` 处理 |
| 当前工作区筛选、日期分组、分页与恢复入口 | `src/components/ChatWorkspace.vue`、`src/lib/chatHistory.ts` |
| 模型、推理强度与速度控件 | `src/components/CliChatControls.vue`；原生命令与确认在 `src/components/CliChatView.vue` 的 `changeCodexSettings` |
| 历史页 CLI 默认配置与模型目录 | `src-tauri/src/cli_chat_ui.rs` 的 `history_controls`；`CliChatControls.vue` 只读配置，`ChatWorkspace.vue` 合并默认值与手动选择 |
| 用量与费用 | `crates/desktop-status/src/pricing.rs` 只读复用 cc-switch 模型价格表；`src-tauri/src/cli_chat.rs` 按请求模型计价并汇总；`src/lib/cliChatUsage.ts` 格式化 |
| Codex 设置确认与线程隔离 | `src-tauri/src/codex_agents.rs` 的 `thread/settings/updated` 观察；`src-tauri/src/lib.rs` 的 `local_chat_controls` |

回答时间旁的复制按钮取当前阅读器加载的来源。历史用 `history.sourcePath`，实时和子代理各用自己的 `transcript.source`。恢复初期 `nativeConversationId` 可能仍是编号，来源未确认时按钮禁用。切换同名会话后核对剪贴板写入值与对应原生记录，OpenCode 保留完整来源 URI。

## 取证

沿用技能的桌面 CDP 连接，运行 `node .codex/skills/superhigh-html/scripts/inspect-preview.mjs --cdp <调试HTTP地址> --page-url <主窗口精确URL> --view chat --expect-chat-mode history`；实时聊天改用 `live`。模式不符时脚本失败，先切到目标视图再取证。

结果位于 `frames[].chat`，返回当前过滤器、历史/实时模式、已渲染行和回合数、已展开工具的正文长度、输入及恢复入口可见性、错误和分栏坐标。正文与搜索词只返回长度，会话行不返回标题和路径。折叠和分页会限制 DOM 行数。侧栏计数按当前项目去重、筛选后的全部结果核对，`list_all_conversations` 返回全机索引。`remainingErrors` 非零时缩小目标范围后再取证。

阅读器验收使用 `chat.reader`：`filter`、`searchCharacters` 和目录状态核对筛选与跳转；`steps` 核对已渲染步骤、失败项和后续批次入口，`content.expandedSteps` 只数已展开详情。`blocks` 按 `--limit` 返回可见文本块的长度、全文/续页入口、展开、读取与失败状态；`remaining` 非零时收起无关工具或提高上限。点击全文前后比较长度，并用原生记录核对完整内容。

调整聊天列或目录布局时，在取证命令加 `--expect-chat-alignment`；目录展开、收起及代码预览窄分栏分别运行。`chat.layout.columnAlignment` 保留正文、变更条和输入框的原始边缘、宽度差。正文以像素声明 `--chat-transcript-inset` 时，`inset` 和正文列内容区确定 `expectedContent`，按 `expectedDelta` 核对内缩，按 `centerDelta` 核对列与输入框居中；变更条仍贴合输入框。未声明内缩时逐边核对。缺少参考列或输入框、偏差超过 1 CSS 像素时退出失败。空白会话使用正文列的内容区测量；不带输入框的只读历史不启用此检查。

步骤与工具栏仍用 `chat.layout.reader` 的 `minimumStepWidth`、`minimumOutputWidth` 和 `toolbarOverflow` 核对。打开代码预览并缩窄实际桌面窗口，核对目录自动收起、步骤与输出宽度和工具栏溢出。

桌面聊天差异预览从变更条点开文件。`--expect-chat-alignment` 只检查外部布局，宽窄分栏还要用 `--view element` 在 `.editor-change-preview .editor.modified` 内比较 `rect`。横向滚动归零时，行号、增删标记和代码互不重叠，删除行与新增行的代码左边缘对齐。用空文件新增验证没有红色删除行，用多处改动验证跳到下一处后切换源码再返回差异仍停在该处。

聊天侧栏只保留当前工作区。`chat.sidebar` 中 `renderedGroups` 应为 1，`renderedOtherGroups` 应为 0，覆盖仅残留其他项目标题的情况。`expandedOtherGroups` 只计已展开项。折叠当前项目后，`expandedGroups` 和 `renderedCollapsedRows` 均应为 0。日期分段不计为工作区。

后台回合完成（`cli-turn-completed`）时原行显示“新回复”，`chat.sidebar.renderedUnreadRows` 计入 `renderedLiveRows`。进程自动退出且能匹配原生记录时，原行显示“已结束”，单计入 `renderedExitedRows`。连续退出两条时核对位置和去重，查看其中一条再切走，仅该条归入日期分组。手动关闭直接归入历史。

输入区按可见性判断；可恢复的历史应显示输入区且没有独立恢复按钮。工具输出在展开后取证；零长度只说明当前渲染范围没有内容。`complete` 标记取证覆盖；读取结果核对正文，恢复核对目标原生会话，任务结束核对 CLI 完成信号。

`chat.receipts` 只返回当前视图的计数：`nativeMessages` 为原生日志消息，`supplementalMessages` 为同轮补充，`pendingMessages` 为待确认发送，`unconfirmedMessages` 为已提示暂未确认的发送，`draftCharacters` 为草稿长度。待确认发送不计入 `content.renderedTurns`；接收确认仍须核对原生日志，处理结果须核对实际回答。

`chat.runtime` 统计整个聊天工作区，包括隐藏节点：`terminalHosts` 为终端容器数，`mountedTerminals` 为 xterm 实例节点数，`loadedTerminalResources` 为本页已加载的 xterm、addon 和 Wraith WASM 资源数。资源计数自页面启动累积，进入工作模式后不会归零；API 不可用时为 `null`，不能当成零。`chat.questions` 只统计当前视图可见的 `forms` 和 `disabledSubmits`，不读取问题或答案内容。

费用验收用同一入口的 `chat.usage`：`items` 返回当前会话最近 `--limit` 个可见用量栏的时间、速度、token 文案、缓存明细、费用和来源提示；`total` 与 `remaining` 标明渲染范围及省略数。按来源提示区分原始费用和估算费用，价格未匹配时核对未知状态；计费口径与价格变化后的缓存刷新用 `cli_chat` 和 `pricing` 的 Rust 测试验证。

## 附件

聊天与工作模式共用 `CliAttachmentPicker.vue`，目录参数由组件传给 `tauri.ts` 的 `selectFiles`，原生目录转换在 `src-tauri/src/lib.rs` 的 `file_dialog_directory`。输入区消费者是 `TerminalPane.vue` 与 `CliChatView.vue`；原生对话框操作使用 [验收入口](../SKILL.md#验收与排错)。

附件标签与大小复用 `CliDraftAttachments.vue`，发送组装在输入区消费者。验收覆盖工作、实时聊天和历史草稿：选择后核对文件名、类型、真实大小及正文未插入路径，点击后读取代码预览内容；切换模式或历史再返回，核对附件保留，发送失败后重试。打开预览压窄输入区时，检查模型与操作按钮的实际宽度、相邻边界及工具栏滚动范围。

## 模型与速度

模型名称显示定位 `CliChatControls.vue` 的 `displayLabel` 与 `cliChatText.ts` 的 `formatModelLabel`；核对按钮、选中项与推理强度，原生命令继续使用模型 ID。

模型与速度变更先核对本机 CLI 版本及对应原生命令实现；支持显式参数时复用 `changeCodexSettings`，由原生 CLI 校验模型目录和服务档位。设置状态以同一线程的新确认更新，超时保留草稿；旧宿主缺字段时按能力处理，不能把缺失状态当作标准速度。

Claude 的配置 ID、别名与菜单展示名分开处理：显式 ID 走 `changeClaudeModel`，由原生 `/model <id>` 解析。确认按新回合 ID、精确命令和本次时间定位，复用 `modelFromCommandOutput` 解析成功回执；回归覆盖旧成功记录与新拒绝记录。

取证复用 `inspect-preview.mjs --view chat --session-id <终端会话ID>`：`chat.controls` 返回可见模型标签、Fast 的 `pressed`／禁用状态及浮层可见性；`chat.nativeControls` 返回指定会话的模型、推理强度、`serviceTier`、`settingsRevision` 和目录数量。会话 ID 从 `superhigh-cli terminal list --json` 取得，不能按相同标题推断。`speedStateAvailable=false` 表示宿主未报告速度；读取失败返回不完整结果。原生字段只对应显式指定的会话，须与实际操作目标核对。

历史页验收按[读取与恢复](#验收边界)检查模型与推理入口、草稿及 Fast 开关。原生若报告无法恢复未加载的 multi-agent v2 子会话，改选其父会话验收；子会话读取与恢复分别定位，不能归因为模型锁定。CLI 成功提示中的速度与 session-only 后缀由 `cliChatText.ts` 清洗，模型标签保留模型与推理强度。

定向回归：`npx vitest run src/components/CliChatControls.test.ts src/components/CliChatView.test.ts src/components/ChatWorkspace.test.ts src/lib/cliChatText.test.ts`；原生确认与线程隔离用 `codex_agents` 的 Rust 测试。取证入口回归用 `node --test .codex/skills/superhigh-html/scripts/inspect-preview.test.mjs`。

## 渲染与问答

长聊天已虚拟化，DOM 回合数只代表挂载窗口及用户交互过的保留轮次。验收加载更早记录、目录跳转至离屏轮次、展开工具后滚出再返回、流式变高时底部跟随与向上阅读锚点。原生轮次未完成时，即使 PTY 显示输入提示符也不得自行补成完成；连续两轮尚未落盘、日志追上和部分 UTF-8/JSON 尾行由 `cli_chat`、`codex_agents`、`CliChatContent`、`chatVirtualList` 定向回归覆盖。

架构边界见 [聊天与工作模式](../../superhigh-cli-tui/SKILL.md#聊天与工作模式)。沿用上面的 `inspect-preview.mjs --view chat` 入口：

- **生命周期**：聊天首启时 `terminalHosts`、`mountedTerminals` 和 `loadedTerminalResources` 均为零；进入工作模式后允许加载，返回聊天后前两项归零。随后在原生 CLI 完成模型与推理切换、上下文查询、发送和中断，逐项核对操作结果。
- **共享渲染**：桌面与手机用同一原消息分别检查正文、思考和工具输出；正文复用 Markdown，原始工具输出复用 `renderCodeBlock`。对每类输出分别核对真实 ESC、转义 ANSI、样式重置、主题色与字重。
- **原生问答**：用 SuperHigh 新建的真实 CC／CX 会话，记录终端会话与原生会话标识。覆盖 CC 单／多选和计划确认、CX 阻塞式 Plan 与异步首题；提交选项、自由回答及补充说明，核对同一原生会话的回答记录。当前外部 Agent 对话和通知出现均不能替代。
- **状态与竞态**：填写中切换模式，检查内容保留；提交中切换、原生终端先回答、查询失败及迟到快照，检查已答题不会重现、失败不会丢稿或误投其它会话。异步题仍待答时，独立模型菜单应可用。
- **并发通知**：两个原生会话同时提问，交错回答并分别核对原生接收、Agent 处理及待答状态；通知关闭或输入框出现文字均不算送达。未提交的问题保留到明确回答、取消或原请求结束，按会话身份隔离答案与清理。
- **旧宿主**：更新前启动的宿主可能没有待答枚举接口。按能力提示保留通知／工作模式回答路径；有上限的通知队列不能作为完整待答列表。

定向回归：`npx vitest run src/components/CliChatView.test.ts src/components/CliSessionQuestions.test.ts src/components/CliCompletionNotice.test.ts src/components/TerminalPane.test.ts src/lib/cliChatText.test.ts src/lib/markdown.test.ts src/lib/terminalMenu.test.ts`；后端按 `cli_chat_ui`、`codex_plan` 和 `claude_plan` 选择 Rust 测试。

## 验收边界

- **读取与恢复**：先覆盖本机存在的 Claude Code、Codex、DSH 和 OpenCode。打开历史、编辑草稿、展开模型目录及选择模型／推理／Fast 均不切换工作区、不启动 CLI。默认值只读当前 CLI 配置，手动选择优先；目录缺失时保留配置模型，未配置模型时显示 CLI 默认。历史设置按记录暂存，发送消息时才通过 `ChatWorkspace.vue` 的 `connectHistory` 恢复，并等待原生设置确认后提交。发送前逐步比较 `superhigh-cli terminal list --json` 中的会话 ID 与 `processId`，确认没有新增或恢复原生会话。核对设置或发送失败保留草稿、重复发送拦截，以及连接期间切换记录不会向旧目标误发。DSH 历史不提供恢复，继续使用原生界面。仅清理本轮创建的验收会话。
- **工作区隔离**：历史和已打开会话先按规范化根路径精确匹配，再去重、搜索和筛选智能体。用同名项目和子目录验证隔离。切换后旧选中项与待发送请求失效，原草稿保留。历史按本地更新日期分组，核对跨年、午夜、日期吸顶和分页接续。
- **[斜杠补全](../../superhigh-cli-tui/SKILL.md#输入转发)**：聊天模式用长列表在宽栏和代码预览窄栏分别验收。确认滚轮事件命中 `.chat-completion .skill-completion-list` 内部、`scrollTop` 改变，再用方向键选到末项，核对选中行完整落在列表可视区。外框裁切时仍能查到全部 DOM 行。
- **身份与缓存**：跨工作区、重复会话、改名后刷新、损坏记录、环境变量覆盖和旧存储格式分别核对。索引数量、默认标题或列表出现不能代替正文验收。
- **跨目录 `/resume`**：在独立工作模式终端恢复原始目录不同的 Codex 对话，再切回聊天。核对宿主确认的原生会话 ID、历史正文和工具全文都对应所选对话。
- **时间线与分页**：思考、工具输入/输出和最终回答分别检查；实时完成以提供方完成信号为准，历史快照不跑活动时钟。加载更早记录须保留续页标记和滚动锚点，覆盖超过 1000 轮的边界。
- **发送确认**：在本轮新建的真实 CLI 对话工作期间连续补发，覆盖相同内容；逐条核对原生消息回执、同轮时间线和最终回答，再重开历史确认保留。消息写入终端、原生接收和 Agent 处理分别取证；新回合不是同轮补发的接收凭据。暂未确认时保留消息继续核对，迟到回执应消除等待状态，草稿不自动回填。确定写入失败才恢复草稿。
- **布局**：侧栏显隐、代码区开关和原生窄窗口下核对 `chat.layout`；代码区开启时搜索框左边缘应贴合预览边框内沿，排序框右边缘贴合分栏。截图只辅助判断。

单元回归用 `npx vitest run src/components/ChatWorkspace.test.ts src/components/CliChatView.test.ts src/lib/chatHistory.test.ts`；原生读取使用 `cli_conversations` 和 `cli_chat` 的定向 Rust 测试。浏览器模拟只验证界面，真实读取和恢复仍需桌面验收。
