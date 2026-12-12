# GPUI Base local patch

`gpui-base/` is the unmodified source distribution of gpui-base 0.11.0 from
Cargo's locked registry, with the following application-required addition:

- `text/style.rs` and `text/node.rs`: per-heading foreground colors keyed by
  UTF-8 source offset. This preserves the existing heading renderer, selection,
  link handling, typography, source mapping and scrolling.

The registry cache is never edited. `src-gpui/Cargo.toml` selects this copy with
`[patch.crates-io]`. Upstream license: `gpui-base/LICENSE-APACHE`.
When updating gpui-base, port this small patch and rerun the focused Markdown
reader acceptance batch.
