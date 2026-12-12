---
name: superhigh-wiki
description: 查询和维护 Super High 最新功能 Wiki；为使用教程、功能说明和宣传内容提供操作入口、功能边界与源码证据。
---

# Super High Wiki

维护当前源码的用户功能知识。按问题加载对应页，避免重复扫描整个仓库。
每页记录用户入口、可完成的操作、限制和直接源码。
源码证明功能存在；实际操作证明当前运行实例可用。

内置参考页可用于阅读功能说明；需要核对源码或维护 Wiki 时先按[源码工作区边界](../superhigh-public-publish/references/source-workspace.md)定位 Super High 源码，不能从应用内置 Skill 目录推导源码位置。

## 按需入口

| 需求 | 参考页 |
| --- | --- |
| 定位、版本口径、首次使用 | [产品与入门](references/product-and-start.md) |
| 文件、搜索、编辑、文档和媒体预览 | [工作区与编辑器](references/workspace-and-editor.md) |
| Agent CLI、会话、Skill 管理与调用、终端 | [CLI 与会话](references/cli-and-sessions.md) |
| 脚本工具、HTML、插件 | [项目扩展](references/project-extensions.md) |
| CC Switch 安装与识别、渠道与用量、主题、备忘录、管家、手机 | [个性化与日常功能](references/personalization-and-mobile.md) |
| 更新 Wiki、选择宣传证据、处理模拟边界 | [维护与宣传证据](references/maintenance-and-promotion.md) |

## 维护边界

用户功能说明按上表归入对应参考页。
CLI 参数以实际 `--help`、CLI.md 和 Rust 分发器为准。
版本以应用版本文件为准；CHANGELOG 的待发布段不表示已发布。
遇到冲突，读取该页的直接源码并原位修正说明。
说明功能时标出证据来源；验证本机后端行为时使用实际桌面入口。

项目 `.superhigh` schema 与脚本桥以目标工作区的注册表、README 协议和源码 loader 为准；普通工作区查询使用内置 `superhigh-workspace`。业务专属配置留在对应工作区，不依赖维护者的全局 Skill；本 Wiki 不另建协议副本。
浏览器演示、预览空白及依赖加载失败时，读取 [superhigh-html](../superhigh-html/SKILL.md) 的能力边界与验收方法。
界面修改使用 [UI 约束](../super-high-ui-constraints/SKILL.md)。
源码同步与发布使用 [superhigh-github](../superhigh-github/SKILL.md) 和 [公开同步](../superhigh-public-publish/SKILL.md)。
本 Wiki 不改变重启、会话保护或发布授权。

技能引擎是可选入口；未安装时直接阅读参考页和源码。

## 方法

方法与流程由本 skill 的 `assets/skill-engine.yml` 声明；按以下入口查询和调用：

- 查找：`find --skill superhigh-wiki --workspace . --query "<关键词>" --limit 5`；浏览用 `catalog --skill superhigh-wiki --workspace . --limit 10`，按 `next_offset` 翻页。
- 契约：`describe --skill superhigh-wiki --workspace . --name <名>` 读取选中 method/workflow 的参数；完整定义加 `--detail`。
- 执行：`call|run --skill superhigh-wiki --workspace . --name <名> --args-json <JSON>`；方法用 `call`，流程用 `run` 并默认加 `--state-inline`，导入名称保留命名空间。
- 判断点：内存模式在 `status: waiting` 时保留返回的 `state` 对象，按 `judge` 审查后经标准输入传给 `resume --state-stdin --answer-json <JSON>`；需要跨会话恢复时显式指定 `--state <文件>`。

## 参考

- Super High 功能百科：[product-and-start](references/product-and-start.md)、[workspace-and-editor](references/workspace-and-editor.md)
