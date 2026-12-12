<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import CliChatContent from './CliChatContent.vue'
import { cleanCliChatText } from '@/lib/cliChatText'
import type { CliChatContentRef, CliChatContentLoader } from '@/lib/tauri'

const props = withDefaults(defineProps<{ text: string; cwd?: string; reference?: CliChatContentRef; truncated?: boolean; lines?: number; markdown?: boolean; loadContent?: CliChatContentLoader; previewLines?: number }>(), { previewLines: 12 })
const all = ref(false)
const full = ref('')
const nextOffset = ref<number | null>(null)
const loading = ref(false)
const error = ref('')
let generation = 0
let disposed = false
const rows = computed(() => props.text.split('\n'))
const hidden = computed(() => Math.max(0, (props.lines ?? rows.value.length) - props.previewLines))
const more = computed(() => props.truncated || hidden.value > 0)
const shown = computed(() => all.value ? full.value || props.text : rows.value.slice(0, props.previewLines).join('\n'))
const capped = computed(() => full.value.length >= 2 * 1024 * 1024 && nextOffset.value !== null)
async function expand(append = false) {
  all.value = true
  if (!props.reference || !props.loadContent || loading.value || capped.value) return
  if (!append && full.value) return
  const epoch = ++generation
  loading.value = true
  error.value = ''
  try {
    const page = await props.loadContent(props.reference, append ? nextOffset.value ?? 0 : 0)
    if (disposed || epoch !== generation) return
    full.value = append ? full.value + page.text : page.text
    nextOffset.value = page.nextOffset
  } catch (caught) { if (!disposed && epoch === generation) error.value = `读取失败：${String(caught)}` }
  finally { if (epoch === generation) loading.value = false }
}
watch(() => [props.text, JSON.stringify(props.reference)], () => {
  generation++; all.value = false; full.value = ''; nextOffset.value = null; error.value = ''; loading.value = false
})
onBeforeUnmount(() => { disposed = true; generation++ })
</script>

<template>
  <div class="cli-chat-block">
    <CliChatContent class="cli-chat-step-output markdown-body" :class="{ 'cli-chat-step-reasoning': markdown }" :text="cleanCliChatText(shown, true)" :cwd="cwd" :format="markdown ? 'markdown' : 'code'" />
    <div v-if="more || all || error" class="cli-chat-block-actions">
      <span v-if="!all && hidden">还有 {{ hidden }} 行</span>
      <button v-if="!all || error" type="button" :disabled="loading" @click="expand()">{{ error ? '重试' : '显示全文' }}</button>
      <span v-if="loading" role="status">正在读取…</span>
      <span v-if="error" class="cli-chat-block-error" role="alert">{{ error }}</span>
      <button v-if="all && nextOffset !== null && !capped" type="button" :disabled="loading" @click="expand(true)">加载更多</button>
      <span v-if="capped">内容较大，请在源日志中查看剩余部分。</span>
      <span v-if="all && truncated && !reference">当前日志只提供了截取内容。</span>
      <button v-if="all" type="button" @click="all = false">收起</button>
    </div>
  </div>
</template>

<style scoped>
.cli-chat-block { min-width: 0; }
.cli-chat-step-output { max-height: 440px; margin: 0; padding: 9px 12px; overflow: auto; border: 1px solid var(--color-border); border-radius: 4px; background: var(--color-bg-primary); color: var(--color-text-secondary); font-family: var(--font-mono); font-size: 12px; line-height: 1.6; overflow-wrap: anywhere; }
.cli-chat-step-output :deep(pre) { margin: 0; padding: 0; border: 0; background: transparent; white-space: pre; }
.cli-chat-step-output :deep(.sh-apply-patch) { min-width: max-content; }
.cli-chat-step-output :deep(:is(.sh-patch-added, .sh-patch-removed)) { display: inline-block; min-width: 100%; }
.cli-chat-step-output :deep(.sh-patch-added) { color: var(--color-accent-green); background: var(--surface-success-soft); }
.cli-chat-step-output :deep(.sh-patch-removed) { color: var(--color-accent-red); background: var(--surface-danger-soft); }
.cli-chat-step-reasoning { font-family: var(--font-content); }
.cli-chat-step-reasoning :deep(> :first-child) { margin-top: 0; }
.cli-chat-step-reasoning :deep(> :last-child) { margin-bottom: 0; }
.cli-chat-block-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 6px 10px; padding: 4px 0; color: var(--color-text-muted); font: inherit; font-size: 11px; }
.cli-chat-block-actions button { padding: 2px 3px; border: 0; border-radius: 3px; background: transparent; color: var(--color-accent-blue); font: inherit; cursor: pointer; }
.cli-chat-block-actions button:hover { background: var(--color-bg-hover); }
.cli-chat-block-error { color: var(--color-accent-red); }
</style>
