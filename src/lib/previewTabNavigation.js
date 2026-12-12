// Kept as a plain script so the native HTML host and bundled previews share it.
globalThis.superhighPreviewTabDirection = event => {
  if (event.defaultPrevented || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey || event.isComposing) return 0
  const key = event.key.toLowerCase()
  const direction = key === 'arrowleft' || key === 'a' ? -1 : key === 'arrowright' || key === 'd' ? 1 : 0
  if (!direction) return 0
  const controls = 'input, textarea, select, button, a, audio, video, [role="button"], [role="textbox"], [role="slider"], [role="combobox"], .monaco-editor, .cm-editor, [data-preview-tab-navigation="off"]'
  if (event.composedPath().some(node => node instanceof Element && (node.matches(controls) || node.isContentEditable))) return 0
  const selection = globalThis.getSelection?.()
  if (selection && !selection.isCollapsed) return 0
  return direction
}
