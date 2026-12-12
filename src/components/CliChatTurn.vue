<script lang="ts">
const completionDateTime = new Intl.DateTimeFormat('zh-CN', {
  month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
})
</script>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref } from 'vue'
import { Check, ChevronRight, Copy, Info, LoaderCircle, Users } from 'lucide-vue-next'
import { useWorkspaceStore } from '@/stores/workspace'
import type { CliChatDetail } from '@/types'
import type { CliChatAgent, CliChatContentLoader } from '@/lib/tauri'
import { chatTurnChanges, chatTurnChangeSummary, chatTurnCounts, confirmedChange, failedChatStep, type PresentedChatStep, type PresentedChatTurn } from '@/lib/cliChatPresentation'
import { formatWorkDuration } from '@/lib/cliCompletion'
import { chatUsageLabels } from '@/lib/cliChatUsage'
import { cleanCliChatText } from '@/lib/cliChatText'
import CliChatAgents from './CliChatAgents.vue'
import CliChatContent from './CliChatContent.vue'
import CliChatStepView from './CliChatStep.vue'
import CliChatUserMessage from './CliChatUserMessage.vue'
import './cliChatCollapse.css'

const props = defineProps<{
  turn: PresentedChatTurn
  cwd: string
  mode: CliChatDetail
  now: number
  history?: boolean
  source?: string | null
  agents?: CliChatAgent[]
  agentsById: ReadonlyMap<string, CliChatAgent>
  selectedAgent?: string
  loadContent?: CliChatContentLoader
  resend?: (text: string) => Promise<boolean>
  resendDisabled?: boolean
}>()
const emit = defineEmits<{
  'answer-click': [event: MouseEvent]
  'open-agent': [agent: CliChatAgent, event: MouseEvent | KeyboardEvent]
}>()

const expanded = ref<boolean>()
const animateWork = ref(false)
const stepLimit = ref(100)
const store = useWorkspaceStore()
const copied = ref<'answer' | 'source'>()
const sourceLabel = computed(() => /^opencode(-legacy)?:\/\//.test(props.source ?? '') ? '复制会话标识' : '复制会话文件路径')
let copyTimer: number | undefined
const working = computed(() => props.turn.completedAt === null && !props.history)
const showMessages = computed(() => props.mode !== 'changes')
const isExpanded = computed(() => expanded.value ?? (!showMessages.value || (!working.value && !props.turn.answer)))
const steps = computed<PresentedChatStep[]>(() => {
  if (showMessages.value) return props.turn.steps
  const changes = chatTurnChanges(props.turn).filter(confirmedChange)
  if (!changes.length) return []
  return [{ kind: 'tool', toolKind: 'edit', title: '文件改动', detail: '', changes }]
})
const latestProgress = computed(() => [...steps.value].reverse().find(step => step.kind === 'text'))
function currentStep(step: PresentedChatStep) {
  return working.value && (step.status === 'running' || step === latestProgress.value || step === steps.value.at(-1))
}
const visibleSteps = computed(() => steps.value.map((step, index) => ({ step, index })).filter(({ step }) => {
  if (step.kind === 'user') return true
  if (props.mode === 'dialog' && step.kind !== 'text') return false
  if (isExpanded.value || failedChatStep(step)) return true
  // Keep the newest update and current operation in chronological order.
  return showMessages.value && !props.turn.answer && currentStep(step)
}))
const renderedSteps = computed(() => visibleSteps.value.filter(({ step }, index) =>
  index < stepLimit.value || step.kind === 'user' || failedChatStep(step) || currentStep(step)))
const hasWorkToggle = computed(() => {
  if (props.mode === 'dialog') return steps.value.some(step => step.kind === 'text' && (!working.value || !!props.turn.answer || step !== latestProgress.value))
  return steps.value.some(step => step.kind !== 'user') || working.value
})
const duration = computed(() => {
  const { startedAt, durationMs, completedAt } = props.turn
  if (completedAt === null) return working.value ? formatWorkDuration(props.now - startedAt) : ''
  return formatWorkDuration(durationMs ?? completedAt - startedAt)
})
const thinkingLabel = computed(() => {
  const { turn, history } = props
  if (working.value && !steps.value.length && !turn.answer) return '等待 CLI 响应'
  const counts = chatTurnCounts(turn)
  const tools = counts.tools ? ` · ${counts.tools} 次调用` : ''
  const failures = counts.failed ? ` · ${counts.failed} 个失败` : ''
  const time = duration.value ? ` ${duration.value}` : ''
  if (history && ((!turn.answer && !turn.interrupted) || turn.completedAt === null)) return `执行记录${time}${tools}${failures}`
  if (working.value) return `${turn.answer ? '正在回复' : '正在思考'}${time}${tools}${failures}`
  return `${turn.interrupted ? '已中断' : '工作了'}${time}${failures}`
})
const changeSummary = computed(() => chatTurnChangeSummary(props.turn, props.cwd))
const usage = computed(() => chatUsageLabels(props.turn))
const completionTime = computed(() => props.turn.completedAt ? new Date(props.turn.completedAt) : null)

function toggle() {
  if (!working.value) {
    animateWork.value = true
    void nextTick(() => { animateWork.value = false })
  }
  expanded.value = !isExpanded.value
}
function deactivateWorkRow(element: Element) {
  (element as HTMLElement).inert = true
}
function openActivity(id: string, event: MouseEvent) {
  const agent = props.agentsById.get(id)
  if (agent) emit('open-agent', agent, event)
}
async function copy(kind: 'answer' | 'source') {
  const text = kind === 'answer' ? props.turn.answer : props.source
  if (!text) return
  try {
    await navigator.clipboard.writeText(text)
    copied.value = kind
    window.clearTimeout(copyTimer)
    copyTimer = window.setTimeout(() => { copied.value = undefined }, 1200)
  } catch (error) {
    store.showErrorMessage(`${kind === 'answer' ? '复制回答' : sourceLabel.value}失败：${String(error)}`)
  }
}
onBeforeUnmount(() => window.clearTimeout(copyTimer))
</script>

<template>
  <article class="cli-chat-turn" :data-turn-id="turn.id">
    <CliChatUserMessage v-if="turn.prompt && showMessages" :text="turn.prompt" :replies="turn.replies" :cwd="cwd" :resend="resend" :disabled="resendDisabled" @answer-click="emit('answer-click', $event)" />
    <div v-if="hasWorkToggle || visibleSteps.length" class="cli-chat-thinking">
      <button v-if="hasWorkToggle" class="cli-chat-thinking-toggle cli-chat-work-toggle" type="button" :aria-expanded="isExpanded" @click="toggle">
        <LoaderCircle v-if="working" :size="13" class="cli-chat-spin" aria-hidden="true" />
        <span>{{ thinkingLabel }}</span>
        <ChevronRight :size="13" class="cli-chat-collapse-chevron" aria-hidden="true" />
        <span v-if="changeSummary.files" class="cli-chat-change-summary">· {{ changeSummary.files }} 个文件 <span class="cli-chat-added">+{{ changeSummary.added }}</span> <span class="cli-chat-removed">−{{ changeSummary.removed }}</span></span>
      </button>
      <TransitionGroup tag="ol" name="cli-chat-collapse" class="cli-chat-steps" :css="animateWork" @before-leave="deactivateWorkRow">
        <li v-for="{ step, index } in renderedSteps" :key="step.callId || index" class="cli-chat-collapse" :class="`cli-chat-step--${step.kind}`">
          <div class="cli-chat-collapse-inner cli-chat-work-step">
            <CliChatUserMessage v-if="step.kind === 'user'" :text="step.detail" :replies="step.replies" :cwd="cwd" :resend="resend" :disabled="resendDisabled" @answer-click="emit('answer-click', $event)" />
            <CliChatContent v-else-if="step.kind === 'text'" class="cli-chat-interim markdown-body" :text="step.detail || step.title" :cwd="cwd" format="markdown" :streaming="working && step === latestProgress" @click="emit('answer-click', $event)" />
            <button v-else-if="step.agentThreadId && agentsById.has(step.agentThreadId)" class="cli-chat-thinking-toggle cli-chat-agent-activity" type="button"
              :aria-expanded="selectedAgent === step.agentThreadId" @click="openActivity(step.agentThreadId, $event)">
              <Users :size="13" aria-hidden="true" /><span>{{ step.title }}</span><span>{{ cleanCliChatText(step.detail || agentsById.get(step.agentThreadId)?.name || '') }}</span>
            </button>
            <CliChatStepView v-else :step="step" :cwd="cwd" :load-content="loadContent" @answer-click="emit('answer-click', $event)" />
          </div>
        </li>
        <li v-if="visibleSteps.length > renderedSteps.length" key="more-steps" class="cli-chat-collapse">
          <div class="cli-chat-collapse-inner cli-chat-work-step">
            <button type="button" class="cli-chat-thinking-toggle" @click="stepLimit += 100">显示后续步骤（剩余 {{ visibleSteps.length - renderedSteps.length }} 项）</button>
          </div>
        </li>
      </TransitionGroup>
    </div>
    <CliChatAgents v-if="showMessages && agents?.length" :agents="agents" :now="now" :selected="selectedAgent" @open-agent="(agent, event) => emit('open-agent', agent, event)" />
    <section v-if="turn.answer && showMessages" class="cli-chat-answer">
      <CliChatContent class="cli-chat-answer-body markdown-body" :text="turn.answer" :cwd="cwd" format="markdown" :streaming="working" @click="emit('answer-click', $event)" />
    </section>
    <p v-else-if="turn.interrupted" class="cli-chat-note">本轮已中断</p>
    <p v-else-if="!turn.answer && history && showMessages" class="cli-chat-note">这一轮没有最终回复</p>
    <footer v-if="(turn.answer && showMessages) || (turn.completedAt !== null && (usage || (completionTime && showMessages)))" class="cli-chat-usage">
      <button v-if="turn.answer && showMessages" class="cli-chat-icon-button" type="button" title="复制回答" @click="copy('answer')">
        <Check v-if="copied === 'answer'" :size="14" /><Copy v-else :size="14" />
      </button>
      <span v-if="turn.completedAt !== null && (usage || (turn.answer && !hasWorkToggle && showMessages))" class="cli-chat-usage-metric cli-chat-answer-meta"
        :title="`本轮工作了 ${duration}，完成于 ${completionTime?.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }) ?? ''}`">
        <span class="cli-chat-usage-label">耗时</span> {{ duration }}
      </span>
      <template v-if="usage && turn.completedAt !== null">
        <span v-if="usage.speed" class="cli-chat-usage-metric" title="按本轮总耗时估算，包含工具执行与等待时间">
          <span class="cli-chat-usage-label">速度</span> {{ usage.speed }}
        </span>
        <span v-if="usage.tokens" class="cli-chat-usage-metric" :title="usage.detail">
          <span class="cli-chat-usage-label">用量</span> {{ usage.tokens }}
        </span>
        <span class="cli-chat-usage-metric" :title="turn.usage?.costEstimated ? '按 cc-switch 本地模型价格表估算，包含输入、输出和缓存费用' : '原生日志记录的费用；无费用且无法匹配 cc-switch 模型价格时显示 —'">
          <span class="cli-chat-usage-label">费用</span> {{ usage.cost }}
        </span>
      </template>
      <time v-if="completionTime && showMessages" :datetime="completionTime.toISOString()">{{ completionDateTime.format(completionTime) }}</time>
      <button v-if="showMessages" class="cli-chat-icon-button" type="button" :aria-label="sourceLabel"
        :disabled="!source" :title="source ? `${copied === 'source' ? '已复制' : sourceLabel}\n${source}` : '尚未获取会话文件路径'" @click="copy('source')">
        <Check v-if="copied === 'source'" :size="14" /><Info v-else :size="14" />
      </button>
    </footer>
  </article>
</template>

<style scoped>
.cli-chat-turn { display: flex; flex-direction: column; gap: 20px; min-width: 0; padding-bottom: 20px; }
.cli-chat-thinking { display: flex; flex-direction: column; min-width: 0; }
.cli-chat-thinking > .cli-chat-work-toggle { flex-wrap: wrap; min-height: 26px; padding: 2px 4px; margin-inline-start: -4px; text-align: left; }
.cli-chat-work-toggle > svg { flex: none; }
.cli-chat-work-toggle[aria-expanded="true"] > .cli-chat-collapse-chevron { transform: rotate(90deg); }
.cli-chat-change-summary { font-size: 11px; white-space: nowrap; }
.cli-chat-added { color: var(--color-accent-green); }
.cli-chat-removed { color: var(--color-accent-red); }
.cli-chat-steps { min-width: 0; margin: 0; padding: 0; list-style: none; }
.cli-chat-steps > li { min-width: 0; }
.cli-chat-work-step::before { content: ""; display: block; height: 8px; }
.cli-chat-steps:first-child > li:first-child > .cli-chat-work-step::before { height: 0; }
.cli-chat-work-toggle .cli-chat-spin { color: var(--color-accent-blue); }
.cli-chat-agent-activity { max-width: 100%; text-align: left; }
.cli-chat-agent-activity > :is(svg, span:first-of-type) { flex: none; }
.cli-chat-agent-activity > span:last-child { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--chat-accent); }
.cli-chat-interim, .cli-chat-answer-body { font-size: 13px; line-height: 20px; overflow-wrap: anywhere; }
.cli-chat-interim { color: var(--color-text-primary); }
:is(.cli-chat-interim, .cli-chat-answer-body) :deep(> :first-child) { margin-top: 0; }
:is(.cli-chat-interim, .cli-chat-answer-body) :deep(> :last-child) { margin-bottom: 0; }
.cli-chat-answer { min-width: 0; }
.cli-chat-usage { display: flex; align-items: center; gap: 10px; min-width: 0; min-height: 24px; overflow-x: auto; scrollbar-color: var(--color-border) transparent; color: var(--color-text-secondary); font-size: 12px; font-variant-numeric: tabular-nums; white-space: nowrap; }
.cli-chat-answer ~ .cli-chat-usage { margin-top: -16px; }
.cli-chat-usage > * { flex: none; }
.cli-chat-usage button:disabled { opacity: .5; cursor: default; }
.cli-chat-usage-metric { color: color-mix(in srgb, var(--color-text-primary) 45%, var(--color-text-secondary)); }
.cli-chat-usage-label { margin-inline-end: 2px; color: var(--color-text-secondary); }
.cli-chat-usage-metric + time { padding-inline-start: 10px; border-inline-start: 1px solid var(--color-border); }
</style>
