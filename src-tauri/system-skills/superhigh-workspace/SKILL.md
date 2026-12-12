---
name: superhigh-workspace
description: 使用 Super High 桌面和 superhigh-cli 查询当前及历史工作区、扩展工具、Skills、Agent CLI 与终端状态；区分系统、全局和项目来源。
---

# 查询 Super High 工作区

先用 `superhigh-cli workspace list --json` 找到工作区，再将它的绝对路径传给 `superhigh-cli workspace inspect --project "<工作区>" --json`。从结果中读取这个工作区实际注册的编辑器、脚本工具和配置。

历史列表可能分页，先读 `superhigh-cli workspace list --help`，遍历完整分页后再判断某工作区是否存在。按本次任务投影路径、存在性和所需状态，不输出凭据、完整配置或无关历史。

- 查看本机可用的 CLI：`superhigh-cli env cli --json`。
- 查询桌面终端：`superhigh-cli terminal list --json`。需要限定工作区时传入 `--project "<工作区>"`。
- 查看工作区技能脚本用量：`superhigh-cli skills usage --project "<工作区>" --json`。
- 要执行已注册工具，先用 `superhigh-cli tools --help` 核对参数，再用 `tools list` 查询当前工作区的名称和输入契约。

桌面终端查询需要正在运行的 Super High。命令返回非零退出码时，读取错误信息再决定是否重试。

## 工作区与来源

用户实际打开的目录就是精确工作区根。项目注册表和配置从该目录的 `.superhigh` 读取；不要用父目录或另一个历史工作区的配置代替。缺少可选注册表表示没有登记该类扩展，不能据此创建模板或启用功能。

来源按提供方式判断：随应用分发的是系统，用户注册并跨工作区使用的是全局，仅在某工作区注册的是项目。系统 Skill 落到用户数据目录后仍属系统；普通工作区 `.codex/skills` 等 Agent 目录里的本地 Skill 属于项目。

Super High 源码工作区 `.codex/skills` 的维护技能随应用作为系统 Skill 分发。它们用于维护 Super High 本身；涉及源码、预览或构建时先定位源码工作区并读取其 `AGENTS.md`，不要把安装后的 Skill 目录当作源码。

## 技能与工具

「设置 → 个人 → Skill 管理」查看系统、全局和当前项目 Skill，启用到所选 Agent 的加载目录。同步、导入和导出使用该界面的实际目标与格式。

使用内置 `skillshare` 管理同步时，先确认工作区存在 Skillshare 配置或可验证的受管链接。历史工作区身份或普通 `.codex/skills` 目录本身不代表 Skillshare 归属；用户明确指定某个历史工作区接入后，再按对应配置操作。

已注册工具优先通过 `superhigh-cli tools list --project "<工作区>" --all --json` 查询描述、参数和返回契约，运行前核对 `tools run --help`。项目工具与全局工具按实际注册表合并，同 ID 时项目覆盖全局；需要限定时查看 `--scope` 支持的范围。

本技能不要求私人全局 Skill、固定 Agent、个人渠道或业务插件。设备、凭据、工具安装和工作区配置均以当前用户的现场结果为准。
