<script setup lang="ts">
import { inject, onBeforeUnmount, reactive, ref, watch } from 'vue'
import { markdownBlocks, renderApplyPatchCode, renderCodeBlock } from '@/lib/markdown'
import { linkWorkspacePaths, renderWorkspaceMarkdown } from '@/lib/workspacePathLinks'
import { backend } from '@/lib/tauri'
import { normalizePath } from '@/lib/path'
import { vStreamHtml } from '@/lib/streamHtml'
import { mobileTableActionKey, vMobileTables } from '@/mobile/mobileTables'
import type { TerminalPathTarget } from '@/lib/terminalFileLinks'

const props = withDefaults(defineProps<{ text: string; cwd?: string; format?: 'plain' | 'markdown' | 'code'; streaming?: boolean; escapeRawHtml?: boolean; linkPaths?: boolean; resolvePath?: (path: string) => TerminalPathTarget | null }>(), { cwd: '', format: 'plain', linkPaths: true })
const tableAction = inject(mobileTableActionKey, undefined)
type Block = { source: string; headingOffset: number; html: string }
const blocks = ref<Block[]>([])
const paths = new Map<string, ReturnType<typeof backend.resolveTerminalPath>>()
let timer: ReturnType<typeof setTimeout> | undefined
let disposed = false
let context = ''
let renderedAt = 0
function render() {
  renderedAt = Date.now()
  clearTimeout(timer); timer = undefined
  const { text, cwd, format } = props
  const nextContext = renderContext()
  if (context !== nextContext) { blocks.value = []; paths.clear(); context = nextContext }
  const sources = format === 'markdown' ? markdownBlocks(text) : [{ source: text, headingOffset: 0 }]
  blocks.value = sources.map(({ source, headingOffset }, index) => {
    const cached = blocks.value[index]
    if (cached?.source === source && cached.headingOffset === headingOffset) return cached
    const html = format === 'markdown' ? renderWorkspaceMarkdown(source, cwd, { headingOffset, escapeRawHtml: props.escapeRawHtml })
      : format === 'code' ? (renderApplyPatchCode(source) ?? renderCodeBlock(source)) : escapePlainText(source)
    const block = reactive({ source, headingOffset, html })
    if (!props.linkPaths) return block
    void linkWorkspacePaths(html, cwd, path => {
      const key = normalizePath(path)
      let result = paths.get(key)
      if (!result) {
        result = props.resolvePath ? Promise.resolve(props.resolvePath(path)) : backend.resolveTerminalPath(path).catch(() => null)
        paths.set(key, result)
        void result.then(target => { if (!target && paths.get(key) === result) paths.delete(key) })
        if (paths.size > 256) paths.delete(paths.keys().next().value!)
      }
      return result
    }, { fileIcons: true }).then(linked => {
      if (!disposed && context === nextContext && blocks.value.includes(block)) block.html = linked
    }).catch(() => { /* Keep readable text if path resolution is unavailable. */ })
    return block
  })
}
function escapePlainText(source: string) {
  const escaped = document.createElement('span')
  escaped.textContent = source
  return escaped.innerHTML
}
function renderContext() { return `${props.cwd}\0${props.format}\0${props.linkPaths}\0${props.escapeRawHtml}` }
watch(() => [props.text, props.streaming, renderContext()] as const, () => {
  const delay = renderedAt + 32 - Date.now()
  if (props.streaming && blocks.value.length && delay > 0 && context === renderContext()) {
    if (timer === undefined) timer = setTimeout(render, delay)
  } else render()
}, { immediate: true })
onBeforeUnmount(() => { disposed = true; clearTimeout(timer); paths.clear() })
</script>

<template>
  <div :class="{ 'cli-chat-markdown': format === 'markdown', 'is-streaming': streaming }">
    <div v-for="(block, index) in blocks" :key="index" class="cli-chat-content-block"
      v-stream-html="{ html: block.html, streaming: !!streaming && format === 'markdown' }"
      v-mobile-tables="{ html: block.html, action: tableAction }" />
  </div>
</template>

<style scoped>
.cli-chat-markdown.markdown-body {
  font-family: var(--font-chat-content, var(--font-content));
  font-weight: var(--font-content-weight);
}
.cli-chat-markdown :deep(:is(strong, b)) { font-weight: var(--sh-weight-strong); }
:deep(a) { color: var(--color-accent-blue); cursor: pointer; }
.cli-chat-content-block { display: contents; }
.cli-chat-content-block:first-child :deep(> :first-child) { margin-top: 0; }
.cli-chat-content-block:last-child :deep(> :last-child) { margin-bottom: 0; }
@media (prefers-reduced-motion: no-preference) {
  .cli-chat-markdown.is-streaming { transition: opacity 160ms ease-out; }
  @starting-style { .cli-chat-markdown.is-streaming { opacity: .3; } }
}
</style>
