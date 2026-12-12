---
name: cc-switch
description: 在 Super High 中识别 CC Switch 安装与数据库、读取渠道供应商和分组、查看用量，或按上游 GitHub 最新稳定版核对 Agent CLI 与技能路径兼容性时使用。
---

# Super High 的 CC Switch 集成

## 读取本机状态

在 Super High 桌面打开「设置 → 集成 → CC Switch」，或运行以下只读命令。先查状态，再按任务选择所需数据。

| 命令 | 返回内容 |
| --- | --- |
| `superhigh-cli env cc-switch status --json` | 识别到的可执行文件、实际数据库路径和可读状态 |
| `superhigh-cli env cc-switch providers --json` | 渠道检测支持的供应商名称、ID、应用、模型和当前选中状态 |
| `superhigh-cli env cc-switch profiles --json` | 项目分组、Claude Code / Codex 的供应商槽位和当前分组 |
| `superhigh-cli env cc-switch usage --json` | 本地用量汇总、请求数、输入输出及缓存 Token |
| `superhigh-cli env cli --json` | Super High 支持的各个 Agent CLI 命令及其本机安装路径 |

「设置 → 集成 → 渠道检测」使用 CC Switch 的供应商与分组。修改供应商或凭据请在 CC Switch 完成，随后刷新 Super High。「设置 → 个人 → 使用统计」聚合数据库内的请求明细与历史日汇总。查询返回空数据时，先检查实际数据库路径、可读状态与对应应用是否已产生记录。Super High 的数据库连接只读。

Agent CLI 的启动取决于本机可执行文件。「设置 → 个人 → Skill 管理」可查看全局和当前项目的加载路径、同步目标与分享入口。两者参考 CC Switch 的兼容规则，分别以本机安装和目标 CLI 的目录约定为准。

## 安装与核对上游版本

安装时从设置中的 CC Switch 安装指令或[官方最新发布页](https://github.com/farion1231/cc-switch/releases/latest)选择对应系统与架构。首次打开 CC Switch 并配置供应商后，回到 Super High 刷新识别。

更新兼容规则前，先读取 [GitHub 最新稳定发布](https://api.github.com/repos/farion1231/cc-switch/releases/latest)的 `tag_name`，按这个标签打开上游源码。记录核对的标签，再对照实际变化检查以下入口：

- Agent 应用清单对照上游 `src-tauri/src/app_config.rs`。在 Super High 的 `src-tauri/src/terminal.rs` 核对可执行文件与启动参数。
- 技能目录对照上游 `src-tauri/src/services/skill.rs` 及目标 CLI 官方文档。在 Super High 的 `crates/workspace-extensions/src/skill_agent_paths.rs` 核对全局目录、项目目录、环境变量与共享路径。
- 数据库位置、供应商字段、分组槽位和用量聚合分别对照 Super High 的 `crates/desktop-status/src/{cc_switch,providers,usage}.rs` 及对应标签的上游实现。可用旧版数据库夹具检查兼容性。

本技能加入时核对的版本为 [v4.0.44](https://github.com/farion1231/cc-switch/releases/tag/v4.0.44)。日后查询最新版时重新解析发布页；离线时注明最后核对的标签。
