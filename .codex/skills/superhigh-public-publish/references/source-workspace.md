# 系统 Skill 与源码工作区

Super High 随应用提供 `.codex/skills` 中的维护技能；它们在 Skill 管理中属于系统来源。安装目录中的 Skill 副本不是 Super High 源码，用户普通项目里的 `.codex/skills` 仍属于该项目。

查询应用和用户工作区时使用内置 `superhigh-workspace`；修改 Super High 本身、预览开发页面、源码构建和 GitHub 发布需要另行定位源码工作区。

1. 先检查当前目录，必要时用 `superhigh-cli workspace list --json` 查询历史工作区；读取 CLI 支持的分页参数并遍历完整结果。按实际路径检查 `package.json`、`src-tauri/Cargo.toml` 和 `scripts/`，确认是 Super High 源码。
2. 读取该源码工作区的 `AGENTS.md`，从其 Git 根目录执行仓库命令。文中的 `src/`、`scripts/`、`README.md` 和指向仓库源码的相对链接均以这个根目录为准。
3. 需要脚本时，优先运行源码工作区 `.codex/skills/<技能>/scripts/` 中的对应脚本。部分脚本通过自身位置定位源码根；不要直接运行应用数据目录或 Agent 链接下的这些脚本，不能把 `system-skills/../../` 当作源码。

没有源码时，已内置的说明和应用 CLI 查询仍可使用；开发、构建和发布步骤说明缺少源码条件即可。公开仓库地址用于定位项目，不代表向该仓库写入或发布的授权；以现场 Git remote、当前账号权限与用户请求为准。可选的浏览器自动化、skill engine 等工具缺席时使用现有能力，不要求安装维护者的私人全局 Skill。
