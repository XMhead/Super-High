# CLI 与会话

## Agent CLI

运行 `superhigh-cli env cli --json` 查看当前版本支持的提供方。按 `available` 和 `resolvedPath` 确认这台机器能启动的命令。
“设置 → 终端”检测工具，并可隐藏不使用的入口。
每个 CLI 使用自己的安装、账户、认证和模型配置。
多个会话可分别指定工作目录。
新建对话支持初始提示词及常用语；会话名称可修改。
历史恢复取决于对应 CLI 是否提供有效会话标识。

## 会话视图

侧边列表切换活动会话。
管家的“多终端对话”开启网格视图。
网格默认 3×3；超过九个会话后增加可滚动行。
聊天模式加载本机 CLI 历史，支持查看正文和恢复会话；原独立对话图已移除。
当前源码支持鼠标侧键循环切换 Agent CLI 会话。
左右方向键交给终端，不切换会话。

## 输入辅助

代码选择和 HTML 长按可把来源放入活动 CLI 草稿。
CLI 输入支持常用语、提示词历史及图片附件。
图片能否进入模型上下文取决于对应 CLI 支持。
桌面会话输入 `/` 可选择系统、全局和项目技能，右键可预览文件。例如输入 `/cc-switch` 可选中内置的 CC Switch 技能。
`/prompt` 打开提示词历史。
选中技能后，发送时会附上实际技能文件路径。
当前源码关闭输入框 Tab 补全；Skills 菜单仍有自己的入口。
输出中的可识别路径、行号和 diff 行号可打开代码预览。
“移到外部继续”使用外部 CLI 窗口；外观设置控制最大化偏好。

## Skill 管理

“设置 → 个人 → Skill 管理”按系统、全局和项目展示技能，并提供 Agent 加载目录、启用数量和链接状态。
Super High 源码 `.codex/skills` 的技能随应用内置，脚本和参考资料一并携带；维护源码时先定位源码工作区。
点击“分享”后，在弹窗选择文件夹、ZIP 或 RAR，确认后选择导出位置。ZIP 无需外部程序，RAR 使用本机安装的 RAR/WinRAR。
接收方解压后，可在全局或项目范围导入含 `SKILL.md` 的文件夹，再链接到所需 Agent。

内置 [skillshare](../../skillshare/SKILL.md) 提供历史工作区归属查询和显式接入入口。
归属依据是配置、指向已知技能源的链接或受管副本清单；历史工作区身份和普通 `.codex/skills` 目录本身不作为依据。
用户指定工作区接入后，初始化空技能源并保留原有本地技能；同步沿用实际配置。

## Agent 与原生 CLI

Agent CLI 由独立会话宿主持有 PTY、Codex 后端及提供方连接。关闭 Super High 后自动显示可交互的原生终端；重新打开对应工作区隐藏外部终端并接回同一会话和进程，不另建 Agent 副本。
明确关闭 Agent 会话或外部终端窗口会结束该会话及宿主；CLI 自己退出后宿主和外部终端自动回收。普通隐藏和切换标签不会关闭会话。
由桌面直接持有的 PTY 随应用关闭，并受更新和重启保护约束。
`superhigh-cli` 提供文件、搜索、记忆关系、提示词、备忘录、工具、工作区、终端入口。
参数使用命令组 `--help` 查询。
历史工作区查询不要求桌面运行；终端和备忘录桥接要求桌面运行。界面关闭时独立 Agent 继续执行，Super High 专属桥接暂不可用。
PTY 写入成功只表示输入交付；读取日志后才能确认内部命令结果。

## 直接来源

| 功能 | 来源 |
| --- | --- |
| 提供方 | [cliProviders.ts](../../../../src/lib/cliProviders.ts)、[cli_env.rs](../../../../src-tauri/src/cli_env.rs) |
| 输入及 Skills | [TerminalPane.vue](../../../../src/components/TerminalPane.vue)、[skills.rs](../../../../crates/workspace-extensions/src/skills.rs) |
| 内置技能与管理 | [build.rs](../../../../src-tauri/build.rs)、[system_skills.rs](../../../../src-tauri/src/system_skills.rs)、[SkillManagementPanel.vue](../../../../src/components/SkillManagementPanel.vue)、[skill_management](../../../../crates/workspace-extensions/src/skill_management/mod.rs) |
| 技能导入与导出 | [skill_export.rs](../../../../src-tauri/src/skill_export.rs) |
| 会话视图 | [CliTerminalGrid.vue](../../../../src/components/CliTerminalGrid.vue)、[ChatWorkspace.vue](../../../../src/components/ChatWorkspace.vue) |
| PTY 与命令组 | [terminal.rs](../../../../src-tauri/src/terminal.rs)、[cli.rs](../../../../src-tauri/src/cli.rs)、[CLI.md](../../../../CLI.md) |
| 独立 Agent 与外部窗口 | [agent_host.rs](../../../../src-tauri/src/agent_host.rs)、[agent_console.rs](../../../../src-tauri/src/agent_console.rs) |
