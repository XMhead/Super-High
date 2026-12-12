<script setup lang="ts">
import { computed, nextTick, onActivated, onBeforeUnmount, onDeactivated, ref, shallowRef, watch } from 'vue'
import { LoaderCircle } from 'lucide-vue-next'
import { backend, type CliChatAgent, type CliChatContentLoader, type CliChatTurn, type CodexSubagentTranscript } from '@/lib/tauri'
import { chatAgentsByTurn, chatTurnHasChanges, cleanChatTurn } from '@/lib/cliChatPresentation'
import { cleanCliChatText } from '@/lib/cliChatText'
import type { CliChatDetail } from '@/types'
import CliChatAgents from './CliChatAgents.vue'
import CliChatTurnView from './CliChatTurn.vue'
import CliChatUserMessage from './CliChatUserMessage.vue'

const props = defineProps<{
  agent: CliChatAgent
  cwd: string
  parentSource: string | null
  sessionId?: string
  visible: boolean
  mode: CliChatDetail
  now: number
  panelId: string
}>()
const emit = defineEmits<{
  'open-agent': [agent: CliChatAgent, event: MouseEvent | KeyboardEvent]
  'discover-agents': [parentId: string, agents: CliChatAgent[], cwd: string, parentSource: string | null]
  'answer-click': [event: MouseEvent, cwd: string]
}>()

const PAGE_SIZE = 40
const MAX_TURNS = 159
const transcript = shallowRef<CodexSubagentTranscript>()
const scroller = ref<HTMLElement>()
const active = ref(true)
const loading = ref(false)
const loadError = ref('')
const limit = ref(PAGE_SIZE)
const cwd = computed(() => transcript.value?.cwd || props.cwd)
const running = computed(() => transcript.value?.running || props.agent.status === 'running')
const agents = computed(() => transcript.value?.agents ?? [])
const agentsById = computed(() => new Map(agents.value.map(agent => [agent.id, agent])))
const turns = computed(() => {
  const rows = transcript.value?.turns ?? []
  const { agent } = props
  if (rows.length) return rows.flatMap(turn => cleanChatTurn(turn, true) ?? [])
  if (!agent.steps.length && !agent.answer) return []
  const fallback: CliChatTurn = {
    id: agent.id, prompt: agent.task, answer: agent.answer, startedAt: agent.startedAt ?? 0,
    completedAt: running.value ? null : agent.completedAt ?? 0,
    durationMs: null, interrupted: agent.status === 'interrupted',
    steps: agent.steps.map(step => ({ ...step, callId: step.id, outputTruncated: step.truncated })),
  }
  const turn = cleanChatTurn(fallback, true)
  return turn ? [turn] : []
})
const agentsByTurn = computed(() => chatAgentsByTurn(agents.value, turns.value))
const visibleTurns = computed(() => props.mode === 'changes' ? turns.value.filter(chatTurnHasChanges) : turns.value)
const task = computed(() => turns.value.some(turn => turn.prompt) ? '' : cleanCliChatText(props.agent.task))
const loadContent = computed<CliChatContentLoader | undefined>(() => {
  const source = transcript.value?.source
  const directory = cwd.value
  if (source) return (reference, offset) => backend.readCliChatContent(directory, source, reference, offset)
})
const canRead = computed(() => active.value && props.visible)
let disposed = false
let refreshQueued = false
let timer: number | undefined
let scrollTop: number | undefined

function scheduleRefresh(delay: number) {
  window.clearTimeout(timer)
  if (canRead.value) timer = window.setTimeout(() => { void refresh() }, delay)
}

async function refresh(requestedLimit = limit.value) {
  if (disposed || !canRead.value) return
  if (loading.value) { refreshQueued = true; return }
  window.clearTimeout(timer)
  loading.value = true
  const grew = requestedLimit > limit.value
  try {
    const result = await backend.readCodexSubagentChat(props.cwd, props.parentSource, props.agent.id, requestedLimit, props.sessionId)
    if (disposed) return
    const el = canRead.value ? scroller.value : undefined
    const distance = el ? el.scrollHeight - el.scrollTop : 0
    const follow = el ? distance - el.clientHeight <= 40 : true
    transcript.value = result
    limit.value = requestedLimit
    loadError.value = ''
    await nextTick()
    if (el && canRead.value && scroller.value === el) {
      if (grew && !follow) el.scrollTop = el.scrollHeight - distance
      else if (follow) el.scrollTop = el.scrollHeight
    }
  } catch (error) {
    if (!disposed) loadError.value = error instanceof Error ? error.message : String(error)
  } finally {
    if (!disposed) {
      loading.value = false
      if (refreshQueued) {
        refreshQueued = false
        scheduleRefresh(0)
      } else if (props.sessionId && running.value) scheduleRefresh(1200)
    }
  }
}

function loadEarlier() {
  void refresh(Math.min(limit.value + PAGE_SIZE, MAX_TURNS))
}

function rememberScroll() {
  if (scroller.value && canRead.value) scrollTop = scroller.value.scrollTop
}

onActivated(() => {
  active.value = true
  if (scroller.value && scrollTop !== undefined) scroller.value.scrollTop = scrollTop
})
onDeactivated(() => { active.value = false })
watch(() => [canRead.value, props.agent.status, props.parentSource], () => scheduleRefresh(0), { immediate: true })
watch(transcript, result => {
  if (result?.agents?.length) emit('discover-agents', props.agent.id, result.agents, cwd.value, result.source ?? null)
})
onBeforeUnmount(() => { disposed = true; window.clearTimeout(timer) })
</script>

<template>
  <div :id="panelId" ref="scroller" class="cli-subagent-scroll" role="tabpanel" :aria-labelledby="`${panelId}-tab-${agent.id}`"
    tabindex="0" @scroll.passive="rememberScroll">
    <button v-if="transcript?.hasMore && limit < MAX_TURNS" class="cli-chat-thinking-toggle" type="button" :disabled="loading" @click="loadEarlier">加载更早记录</button>
    <p v-else-if="transcript?.hasMore" class="cli-chat-note">显示最近 {{ limit }} 轮</p>
    <p v-if="!transcript && !loadError" class="cli-subagent-note cli-chat-note" role="status"><LoaderCircle :size="14" />正在读取子代理会话…</p>
    <CliChatUserMessage v-if="task && mode !== 'changes'" :text="task" :cwd="cwd" @answer-click="emit('answer-click', $event, cwd)" />
    <CliChatTurnView v-for="turn in visibleTurns" :key="turn.id" :turn="turn" :cwd="cwd" :mode="mode" :now="now"
      :history="!sessionId" :source="transcript?.source" :agents="agentsByTurn.get(turn.id)" :agents-by-id="agentsById" :load-content="loadContent"
      @open-agent="(child, event) => emit('open-agent', child, event)" @answer-click="emit('answer-click', $event, cwd)" />
    <CliChatAgents v-if="mode !== 'changes'" :agents="agentsByTurn.get('') ?? []" :now="now" @open-agent="(child, event) => emit('open-agent', child, event)" />
    <p v-if="transcript && mode === 'changes' && !visibleTurns.length" class="cli-chat-note">没有匹配的内容。</p>
    <p v-else-if="transcript && !turns.length && !loadError" class="cli-chat-note" role="status">{{ running ? '等待子代理消息…' : '暂无会话记录' }}</p>
    <p v-if="transcript?.agentError || agent.error" class="cli-subagent-note cli-chat-note cli-chat-error" role="alert">{{ transcript?.agentError || agent.error }}</p>
    <p v-if="loadError" class="cli-subagent-note cli-chat-note cli-chat-error" role="alert">{{ loadError }} <button class="ghost-button" type="button" :disabled="loading" @click="refresh()">重试</button></p>
  </div>
</template>

<style scoped>
.cli-subagent-scroll { display: flex; flex: 1; flex-direction: column; gap: 8px; min-height: 0; min-width: 0; overflow-y: auto; padding: 12px; scrollbar-gutter: stable; }
.cli-subagent-scroll > * { flex: none; }
.cli-subagent-note { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; overflow-wrap: anywhere; }
</style>
