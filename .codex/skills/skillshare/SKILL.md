---
name: skillshare
description: 同步全局或项目 skills，严格识别 SuperHigh 历史工作区中的 Skillshare 归属，按用户指定初始化工作区并保留本地技能。
---

# Skillshare 技能链接

使用已安装的 `skillshare` CLI，仅同步 skills。

- 同步严格沿用当前配置，不因使用 SuperHigh 或本技能而自动注册 DSH 或其他目标。DSH 是可选目标，仅在用户指定时配置。
- 直接使用 CLI 时，先核对当前范围配置，再执行 `skillshare sync -g` 或在项目根执行 `skillshare sync -p`。
- 未指定范围：当前项目有配置时用 `-p`，否则用 `-g`。
- 探测项目配置时先检查 `.skillshare/config.yaml` 是否存在。缺失时，项目模式的读命令可能进入交互初始化。
- 技能源和目标以对应配置为准；修改技能源，再同步。
- 全局和项目的同步目标允许 Claude、Codex、OpenCode、DSH。DSH 全局使用 `$DSH_HOME/skills`（默认 `~/.dsh/skills`），项目使用 `.dsh/skills`。
- 目标默认使用 `merge`，逐个链接技能并保留目标中的本地技能。
- 仅在要求整目录链接时使用 `symlink`。
- 配置或新增目标时，按当前 `skillshare target --help` 设置；显式指定 `-g` 或 `-p`。
- Windows 上把已有技能目录接作 `.skillshare/skills` 时，使用目录符号链接并用 `skillshare list -p --json` 验证发现数量。Skillshare 0.19.12 会将 junction 源列为空。全局手动添加自定义目标前先创建对应目录。
- 缺失链接直接同步。只有本地副本阻挡链接时，才保留必要改动并用 `sync --force`。
- 清理旧工作区时，范围取 SuperHigh 历史记录中的现存精确工作区；历史分页须完整，查询结果只投影路径、存在性和待处理目标。
- SuperHigh 历史工作区不自动属于 Skillshare。只把 `.skillshare/config.yaml`（兼容 `skillshare/config.yaml`）登记的范围、指向已知 Skillshare 技能源的链接，以及 `.skillshare-manifest.json` 留有管理记录的副本视为受管内容。普通 `.codex/skills` 等本地技能不因出现在历史工作区而被接管。配置错误、归属探测失败或副本已修改时保留并报告，不能据此清理。
- `target remove` 会把共享技能链接转为本地副本，不能作为彻底清理的完成依据。彻底清理须移除配置目标并核验受管链接及其生成副本已退出，保留技能源和无关本地内容；仅删除链接本身，不遍历其目标。
- 完成条件：同步成功，目标技能链接指向对应技能源。
- 按技能管理启用状态和链接时，使用本技能的 [superhigh_skillshare.py](scripts/superhigh_skillshare.py) 或技能引擎 `manage` 方法；若当前用户已登记 SuperHigh“技能同步”工具，也可使用其入口。

## 历史工作区与显式接入

使用 `python -B scripts/superhigh_skillshare.py --operation history` 完整分页读取 SuperHigh 历史记录，返回每个精确工作区的 `exists`、`owned`、`configured`、`managed` 与 `issues`。`historyComplete` 表示历史分页完成；`complete` 为假时按问题补查，不把未识别内容视为可删除。仅有普通 `.codex/skills` 的 SuperHigh 源码工作区也返回 `owned: false`。该查询只读，不执行同步或初始化；通过 PATH 或 `SUPERHIGH_CLI` 定位 CLI，不依赖作者机器路径。

用户指定某工作区使用 Skillshare 后，先读取该精确路径适用的项目指令，再执行 `python -B scripts/superhigh_skillshare.py --operation init --workspace <绝对路径> [--targets codex,claude,opencode]`。可在 `--targets` 显式选择 `dsh`。初始化仅建立空 `.skillshare/skills` 与所选 `merge` 目标，不搬移、覆盖或同步现有本地技能；已有配置或技能源时拒绝自动接管。用户需要迁移已有技能时，先确认技能源与冲突范围，再单独导入和同步。

对指定工作区读取或同步用 `--operation state|set|sync --scope project --workspace <绝对路径>`；不传 `--workspace` 沿用当前目录。项目未配置时 `state` 返回未配置，`sync` 拒绝进入交互初始化。系统 Skill 是随 SuperHigh 分发的说明及工具，Skillshare 归属仍按配置、链接和副本证据判断。

回归入口：`python -B -m unittest discover -s scripts -p test_skillshare_workspaces.py -v`，覆盖本地技能排除、受管链接与副本、历史分页和初始化保留。

## 方法

以下是可选的 skill engine 集成；环境未提供引擎时直接使用上文脚本及其 `--help`。文中 `scripts/` 相对本技能目录，使用完整脚本路径并通过 `--workspace` 指定待管理项目。方法与流程由本 skill 的 `assets/skill-engine.yml` 声明：

- 查找：`find --skill skillshare --workspace . --query "<关键词>" --limit 5`；浏览用 `catalog --skill skillshare --workspace . --limit 10`，按 `next_offset` 翻页。
- 契约：`describe --skill skillshare --workspace . --name <名>` 读取选中 method/workflow 的参数；完整定义加 `--detail`。
- 执行：`call|run --skill skillshare --workspace . --name <名> --args-json <JSON>`；方法用 `call`，流程用 `run` 并默认加 `--state-inline`，导入名称保留命名空间。
- 判断点：内存模式在 `status: waiting` 时保留返回的 `state` 对象，按 `judge` 审查后经标准输入传给 `resume --state-stdin --answer-json <JSON>`；需要跨会话恢复时显式指定 `--state <文件>`。
