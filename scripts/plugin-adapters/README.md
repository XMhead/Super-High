# 旧插件适配

从安装版 1.1.0 的两个插件生成新的独立副本。工具先校验清单和补丁上下文，只输出到目标中不存在的插件目录，保留原目录作为上游副本。

```powershell
python scripts/plugin-adapters/stage.py (Join-Path $env:APPDATA 'com.superhigh.desktop/plugins') '<隔离目录>/plugins'
node scripts/plugin-adapters/check.mjs '<隔离目录>/plugins'
```

第二条命令在隔离 DOM 中加载实际适配入口，固定 shell 响应，核对额度结果和模型配置检测。它不连接额度服务或读取真实模型配置。

日常 GPUI 读取全局插件入口时，校验插件 ID、版本和上游入口 SHA-256，匹配后加载编译进宿主的适配入口。设置的插件状态会显示兼容入口已使用，版本或入口变更时显示错误。原插件的清单、样式、辅助脚本和其它资源仍来自全局目录。项目同 ID 插件照常优先。

隔离验收通过 `SUPERHIGH_GPUI_DATA_DIR` 加载脚本生成的副本。生成时核对补丁结果与编译进宿主的适配文件完全一致。Vue 可加载生成的副本使用同一结构化卡片接口。原来的 Vue 插件仍可保留原入口和界面。
