<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Brain, ChevronRight, FilePenLine, FileSearch, Image, LoaderCircle, Network, SquareTerminal, Wrench } from 'lucide-vue-next'
import type { CliChatStep, CliChatContentLoader } from '@/lib/tauri'
import { chatStepDuration, chatStepTarget, failedChatStep } from '@/lib/cliChatPresentation'
import { cleanCliChatText } from '@/lib/cliChatText'
import { parseLinkTarget } from '@/lib/linkTargets'
import CliChatBlock from './CliChatBlock.vue'
import CliChatContent from './CliChatContent.vue'
import './cliChatCollapse.css'

const props = defineProps<{ step: CliChatStep; cwd?: string; loadContent?: CliChatContentLoader }>()
const emit = defineEmits<{ 'answer-click': [event: MouseEvent] }>()
const failed = computed(() => failedChatStep(props.step))
const open = ref(failed.value)
const closing = ref(false)
const target = computed(() => chatStepTarget(props.step, props.cwd))
const icon = computed(() => props.step.kind === 'think' ? Brain : ({ shell: SquareTerminal, edit: FilePenLine, read: FileSearch, search: FileSearch, agent: Network, image: Image }[props.step.toolKind ?? ''] || Wrench))
const duration = computed(() => chatStepDuration(props.step.durationMs))
const workingDirectory = computed(() => {
  const path = props.step.cwd || ''
  if (/^file:\/\//i.test(path)) {
    try { const target = parseLinkTarget(path, props.cwd || ''); if (target?.kind === 'file') return target.path } catch { /* Preserve malformed native paths. */ }
  }
  return path
})
const input = computed(() => {
  const text = cleanCliChatText(props.step.input || props.step.detail)
  try { return JSON.stringify(JSON.parse(text), null, 2) } catch { return text }
})
watch(failed, (value, previous) => { if (value && !previous) open.value = true })

function toggleSummary(event: MouseEvent) {
  if (event.defaultPrevented || (event.target as Element).closest('a[href]')) return
  event.preventDefault()
  closing.value = open.value
  open.value = !open.value
}

function syncNativeToggle(event: Event) {
  if (!closing.value) open.value = (event.currentTarget as HTMLDetailsElement).open
}
</script>

<template>
  <details class="cli-chat-step-disclosure" :class="{ 'cli-chat-step-failed': failed }" :open="open || closing" @toggle="syncNativeToggle" @click="emit('answer-click', $event)">
    <summary class="cli-chat-step" :title="`${step.title} ${target}`" :aria-expanded="open" @click="toggleSummary">
      <LoaderCircle v-if="step.status === 'running'" :size="13" class="cli-chat-step-spin" />
      <component :is="icon" v-else :size="13" />
      <span class="cli-chat-step-title">{{ step.title }}</span>
      <CliChatContent class="cli-chat-step-detail" :text="target" :cwd="cwd" />
      <span v-if="failed" class="cli-chat-step-state">{{ step.status === 'interrupted' ? '中断' : '失败' }}<template v-if="step.exitCode != null && step.exitCode !== 0"> exit {{ step.exitCode }}</template></span>
      <span v-if="duration || step.outputLines" class="cli-chat-step-meta"><template v-if="duration">{{ duration }}</template><template v-if="duration && step.outputLines"> · </template><template v-if="step.outputLines">{{ step.outputLines }} 行</template></span>
      <ChevronRight :size="11" class="cli-chat-step-chevron cli-chat-collapse-chevron" aria-hidden="true" />
    </summary>
    <Transition name="cli-chat-collapse" @after-leave="closing = false" @leave-cancelled="closing = false">
      <div v-show="open" class="cli-chat-collapse" :inert="!open">
        <div class="cli-chat-collapse-inner">
          <div v-if="open || closing" class="cli-chat-step-body">
      <CliChatBlock v-if="step.kind === 'think'" :cwd="cwd" :text="step.output || step.detail" :reference="step.outputRef" :truncated="step.outputTruncated" :lines="step.outputLines" :load-content="loadContent" markdown />
      <template v-else>
        <CliChatContent v-if="workingDirectory" class="cli-chat-step-cwd" :title="workingDirectory" :text="`工作目录：${workingDirectory}`" :cwd="cwd" />
        <details v-if="input" class="cli-chat-step-params" :open="failed || !step.output">
          <summary>参数</summary>
          <CliChatBlock :cwd="cwd" :text="input" :reference="step.inputRef" :truncated="step.inputTruncated" :load-content="loadContent" />
        </details>
        <div v-if="step.changes?.length && !failed" class="cli-chat-step-files">
          <details v-for="(file, index) in step.changes" :key="`${file.path}:${index}`">
            <summary><CliChatContent class="cli-chat-step-file-path" :text="file.path" :cwd="cwd" /> <span class="cli-chat-step-added">+{{ file.added }}</span> <span class="cli-chat-step-removed">−{{ file.removed }}</span></summary>
            <CliChatBlock :cwd="cwd" :text="file.hunks.map(hunk => `${hunk.before.split('\n').map(line => `− ${line}`).join('\n')}\n${hunk.after.split('\n').map(line => `+ ${line}`).join('\n')}`).join('\n')" />
          </details>
        </div>
        <div v-if="step.output || step.outputRef" class="cli-chat-step-result">
          <span class="cli-chat-step-section-label">输出</span>
          <CliChatBlock :cwd="cwd" :text="step.output || ''" :reference="step.outputRef" :truncated="step.outputTruncated" :lines="step.outputLines" :load-content="loadContent" :preview-lines="failed ? 6 : 12" />
        </div>
        <p v-else-if="!step.changes?.length" class="cli-chat-step-empty">{{ step.status === 'running' ? '等待工具返回结果…' : '原生日志没有记录输出。' }}</p>
      </template>
          </div>
        </div>
      </div>
    </Transition>
  </details>
</template>

<style scoped>
.cli-chat-step-disclosure { min-width: 0; container-type: inline-size; }
.cli-chat-step { display: flex; align-items: center; gap: 7px; min-width: 0; padding: 6px 4px; border-radius: 3px; color: var(--color-text-secondary); font-size: 12px; line-height: 1.5; list-style: none; cursor: pointer; }
.cli-chat-step::-webkit-details-marker { display: none; }
.cli-chat-step:hover { background: var(--color-bg-hover); }
.cli-chat-step > svg { flex: none; }
.cli-chat-step-title { flex: none; max-width: 35%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--color-text-primary); font-weight: var(--sh-weight-emphasis); }
.cli-chat-step-detail { flex: 1; min-width: 24px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-family: var(--font-mono); }
.cli-chat-step-meta, .cli-chat-step-state { flex: none; font-size: 11px; font-variant-numeric: tabular-nums; white-space: nowrap; }
.cli-chat-step-meta { color: var(--color-text-muted); }
.cli-chat-step-state, .cli-chat-step-failed > summary > svg { color: var(--color-accent-red); }
.cli-chat-step-chevron { margin-left: auto; }
.cli-chat-step[aria-expanded="true"] .cli-chat-step-chevron { transform: rotate(90deg); }
.cli-chat-step-body { display: flex; flex-direction: column; gap: 7px; min-width: 0; margin: 2px 0 8px 24px; }
.cli-chat-step-params > summary, .cli-chat-step-files summary { padding: 3px 0; color: var(--color-text-secondary); font-size: 12px; overflow-wrap: anywhere; cursor: pointer; }
.cli-chat-step-cwd { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--color-text-muted); font-family: var(--font-mono); font-size: 11px; }
.cli-chat-step-section-label { display: block; margin-bottom: 4px; color: var(--color-text-muted); font-size: 11px; }
.cli-chat-step-file-path { display: inline; }
.cli-chat-step-empty { margin: 2px 0; color: var(--color-text-muted); font-size: 12px; }
.cli-chat-step-added { color: var(--color-accent-green); }
.cli-chat-step-removed { color: var(--color-accent-red); }
.cli-chat-step-spin { animation: chat-step-spin 1s linear infinite; }
@keyframes chat-step-spin { to { transform: rotate(360deg); } }
@container (max-width: 560px) { .cli-chat-step { flex-wrap: wrap; gap: 4px 6px; } .cli-chat-step-detail { flex-basis: calc(100% - 28px); order: 2; margin-left: 20px; } .cli-chat-step-meta { margin-left: auto; } }
@media (prefers-reduced-motion: reduce) { .cli-chat-step-spin { animation: none; } }
</style>
