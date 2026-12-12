---
name: superhigh-cli-tui
description: 维护 SuperHigh CLI、外部 Agent 终端及会话桥接。
---

# SuperHigh CLI 和终端

维护实现和运行开发脚本前，按[源码工作区边界](../superhigh-public-publish/references/source-workspace.md)定位 Super High 源码，并使用源码中的脚本副本。普通用户查询终端与 Agent CLI 使用内置 `superhigh-workspace`。

- 系统、文件、终端与进程能力由 Rust 后端实现；保留 `superhigh-cli` 现有命令、退出码、JSON 和 MCP 协议，入口与参数以 `CLI.md` 和 `--help` 为准。
- SuperHigh 自带 TUI、其自研 Agent 和 CLI JavaScript 插件宿主已移除；不要重新引入。桌面聊天模式、工作模式、外部 Agent 接入及会话调度独立保留。
- 已移除的本地服务终端仅指项目服务端日志、服务启停和 Minecraft 客户端托管。Agent CLI 的启动按钮、PTY、聊天与工作模式属于外部会话链路，继续由现有会话入口承载。
- CLI 入口是 `src-tauri/src/bin/superhigh_cli.rs`，命令分发是 `src-tauri/src/cli.rs` 及对应 `cli_*.rs`；桌面 JavaScript 插件与 CLI 插件宿主无关。
- 外部 Agent 会话以 `terminal list --json` 的实际登记为准；保留现有会话和草稿，重启桌面前遵守根项目的会话保护。
- 会话进程清理由 `src-tauri/src/process_tree.rs` 承载，以 PID 和创建时间确认身份；独立会话宿主 `agent_host.rs` 不因删除自研 TUI Agent 而移除。
- 修改后验证受影响的 CLI 命令及外部会话调用链；修改 Rust 或桌面功能时按项目集成入口构建和验收。

## 聊天与工作模式

- Codex 实时轮次与接收记录直接来自原生事件，JSONL 只负责历史补齐；`cli-chat-changed` 通知按帧合并刷新，旧宿主保留轮询回退。原生 `nativeTurnId` 对应轮次不得用终端画面空闲猜测完成。日志缓存保留已解码记录、字节偏移和未完成末行，文件增长只读取并解码新增内容；窗口内语义仍重新归并，以保留迟到工具结果与跨轮用量。
- Codex 技能调用回显由 [cleanChatTurn](../../../src/lib/cliChatPresentation.ts) 处理。修改回显时，对照同轮 JSONL 的用户输入和独立的 `<skill>` 注入项。验收 `$技能名` 只显示一次，同轮普通消息与回复可见，技能正文仅保留在原生记录。
- 长聊天复用 `chatVirtualList.ts` 按实际高度挂载可见轮次，历史前插按轮次 ID 保持锚点；交互过的轮次保留工具展开与全文。正文与阶段消息共用 `CliChatContent.vue`，只重绘变化的 Markdown 块；手机正文复用同组件但不调用桌面路径解析。
- 排查工作模式文件跳转时，对照同轮 JSONL 的 Markdown 目标与终端显示。Codex CLI 会把绝对路径缩成相对会话 `cwd` 的路径。用终端显示的 `标签 (相对路径)` 在 [terminalFileLinks.test.ts](../../../src/lib/terminalFileLinks.test.ts) 回放，核对换行前后点击的文件和行号。筛选日志时留意 `originator=codex-tui` 的会话也可能标为 `source=vscode`。
- 终端渲染器按工作模式惰性加载，返回聊天时销毁实例和输出监听。聊天复用后台原生会话，通过 `read_cli_chat_ui_command` 获取菜单与忙闲状态；后端实现在 [cli_chat_ui.rs](../../../src-tauri/src/cli_chat_ui.rs)，前端生命周期在 [TerminalPane.vue](../../../src/components/TerminalPane.vue)。隐藏终端不等于释放渲染器。
- 聊天视图的正文、思考和工具输出复用 [markdown.ts](../../../src/lib/markdown.ts)；主工作区的工作模式由 Wraith 的 xterm 6 兼容路径渲染原生终端，WebGPU 不可用时由库回退 DOM，实例与工作视图同生命周期。[cliChatText.ts](../../../src/lib/cliChatText.ts) 的正文清洗保留 SGR，过滤 OSC 和其它终端控制序列；模型名和状态标签仍用纯文本清洗。渲染器启用、回退、WASM 和原生缩放按 [终端渲染验收](../superhigh-html/references/terminal-rendering.md) 的脚本入口检查。
- 原生问答复用 `CliQuestionForm.vue` 和 `CliSessionQuestions.vue`，按会话枚举待答请求；`CliPlanProposal.vue` 承载另一套标记块决策协议。所有 Agent CLI 仅在聊天模式和通知加载问答／Plan 表单；工作模式只显示原生终端，不额外挂载表单或轮询待答问题。请求身份、未提交答案和快照版本由会话共享状态管理，切换视图后的迟到查询不得恢复已答问题；异步回复走原生用户消息及 ACK，阻塞式 Plan 走原请求响应。通知查询成功但请求为空时关闭；查询失败须保留草稿并允许恢复，不得把连接错误当作问题结束。
- 异步回复属于用户消息。桌面和手机的实时聊天与历史回看都用 `parseCliQuestionReply` 识别原生记录，由 `CliChatAsyncReply.vue` 逐题区分提问和回答，默认全部展开。折叠执行过程或分批显示工具步骤时，轮中问答仍须完整可见。
- 操作验收见 [渲染与问答](../superhigh-html/references/chat-history.md#渲染与问答)。
- 模型、推理强度、Fast 与历史设置接入，按 [模型与速度](../superhigh-html/references/chat-history.md#模型与速度) 定位原生参数、确认信号和验收入口。

- 同一冻结历史的内嵌与直接 Codex 首 token 对照：`python .codex/skills/superhigh-cli-tui/scripts/compare-codex-latency.py --help`；使用独立工作目录，按原生 task_started 和 task_complete 指标验收并清理认证副本。
- Codex 录制、xterm WebGL／Wraith 本地压力与 IUI 报告生成，见 [终端渲染基准](references/renderer-benchmark.md)。
- 英文重影与 DPI 网格用 `node .codex/skills/superhigh-cli-tui/scripts/inspect-terminal-glyphs.mjs --help` 检查；Wraith 0.6.1 的物理像素网格补丁由 `scripts/patch-wraithterm.mjs` 在 npm 安装后应用，升级依赖时须复核。
- 同一补丁入口在正式桌面构建前应用 xterm 6.0.0 的模式查询修复，避免生产打包移除局部 enum 声明后使恢复写入中断；回归用 `node --test scripts/patch-wraithterm.test.mjs` 验证生产打包后的真实解析与写入回调。

## 输入转发

- Super High 的 `/` 补全只列提示词入口、注册指令和 Skills。聊天、工作与定时消息均不复制 Agent CLI 原生命令或维护中文翻译。编辑、取消、清空本地草稿均不写 PTY。终端原生 `/` 保持独立。完整命令命中 Skill 说明时，Esc 关闭候选并保留草稿，显式提交才发送。
- 排查发送先区分普通消息 [workspace.ts](../../../src/stores/workspace.ts) 的 `sendTerminalConversationMessage`、工作模式 [TerminalPane.vue](../../../src/components/TerminalPane.vue) 的 `runNativeSlash` 和聊天模式 [CliChatView.vue](../../../src/components/CliChatView.vue) 的 `runSlash`。沿 `write_terminal_input_command` 查 [terminal.rs](../../../src-tauri/src/terminal.rs) 和 [宿主客户端](../../../crates/agent-host-client/src/lib.rs)。普通消息提交时已确认空框跳过清理键，未知状态保留清理回退。Codex 顺序写入括号粘贴、End、Enter，End 先结算 Windows 逐键粘贴缓冲。其他 CLI 分开发送正文和提交键。
- 阻塞的宿主请求和 PTY 写入放在后台，释放会话表锁后再写入，宿主 JSON 按完整行发送。回归覆盖本地草稿零写入、空框、多行、同会话顺序和并发输入保护，复用 `workspace.test.ts`、`TerminalPane.test.ts`、`CliChatView.test.ts`、`terminal.rs` 与 `crates/agent-host-client/tests/protocol.rs`。
- 真实发送按 [发送确认](../superhigh-html/references/chat-history.md#验收边界) 核对原生消息与重复次数，并单独采样界面响应；发送函数返回耗时、界面计时器间隔和原生首 token 分别报告。
- Windows Codex 提交对照用 `python .codex/skills/superhigh-cli-tui/scripts/compare-codex-latency.py input --help`，或调用 `codex_input_probe`。隔离会话通过回环地址禁用推理，以原生用户消息事件核对正文和次数。

## 定时发送验收

- 从 [定时面板](../../../src/components/CliScheduledMessagePanel.vue) 入队，在 [会话调度](../../../src/stores/workspace.ts) 核对计时与发送条件。用独立真实 Codex 会话分别设置 1 分钟，普通组以保存时间起算，勾选组以原生任务完成时间起算。勾选组让当前任务运行超过设定时长，回复中包含 `esc to interrupt`，核对完成前仍在等待，完成后开始倒计时，下一轮在设定延时后启动。
- 修改终端快照或定时发送条件时，在 Codex 当前任务运行中缩窄原生桌面窗口并恢复，核对快照持续可读且消息实际送达。终端缩窄截断双宽字符的解析回归见 [cli_chat_ui.rs](../../../src-tauri/src/cli_chat_ui.rs) 的 `scheduled_prompt_survives_a_resize_through_a_wide_character`。

## 方法

方法与流程由本 skill 的 `assets/skill-engine.yml` 声明；按以下入口查询和调用：

- 查找：`find --skill superhigh-cli-tui --workspace . --query "<关键词>" --limit 5`；浏览用 `catalog --skill superhigh-cli-tui --workspace . --limit 10`，按 `next_offset` 翻页。
- 契约：`describe --skill superhigh-cli-tui --workspace . --name <名>` 读取选中 method/workflow 的参数；完整定义加 `--detail`。
- 执行：`call|run --skill superhigh-cli-tui --workspace . --name <名> --args-json <JSON>`；方法用 `call`，流程用 `run` 并默认加 `--state-inline`，导入名称保留命名空间。
- 判断点：内存模式在 `status: waiting` 时保留返回的 `state` 对象，按 `judge` 审查后经标准输入传给 `resume --state-stdin --answer-json <JSON>`；需要跨会话恢复时显式指定 `--state <文件>`。

## 参考

- 终端渲染基准、Codex 采集、GPU 完成吞吐：[renderer-benchmark](references/renderer-benchmark.md)
