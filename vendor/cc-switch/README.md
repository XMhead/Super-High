# cc-switch 会话阅读逻辑参考

SuperHigh 的原生日志阅读器参考了 [cc-switch v4.0.44](https://github.com/farion1231/cc-switch/tree/v4.0.44)（commit `ff0a51a3713eb13f9b63f9ad2034858c85d9cf61`）的会话解析与渲染方式：

- `src-tauri/src/session_manager/providers/codex.rs`、`codex_items.rs`：配对原生调用、内层事件和迟到结果。
- `src-tauri/src/session_manager/providers/blocks.rs`：参数与输出预览、按 JSONL 字节位置引用全文。
- `src/components/sessions/reader/turns.ts`、`SessionStepDetails.tsx`：回合时间线、失败项常显、参数及输出分层展开。

实现使用 SuperHigh 现有 Rust/Vue 链路；不打包或启动 cc-switch，不读取其数据库来加载会话。保留上游 MIT 许可证与署名见 [LICENSE](LICENSE)。
