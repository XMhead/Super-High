<script setup lang="ts">
import { nextTick, ref } from 'vue'
import { LoaderCircle, Users } from 'lucide-vue-next'
import type { CliChatAgent } from '@/lib/tauri'
import { cleanCliChatText } from '@/lib/cliChatText'
import { chatAgentStatusLabels } from '@/lib/cliChatPresentation'
import { conversationColor, formatWorkDuration } from '@/lib/cliCompletion'

const props = defineProps<{ agents: CliChatAgent[]; now: number; selected?: string; panelId?: string }>()
const emit = defineEmits<{ 'open-agent': [agent: CliChatAgent, event: MouseEvent | KeyboardEvent] }>()
const list = ref<HTMLElement>()

function focusSelected() {
  const tab = list.value?.querySelector<HTMLButtonElement>('[aria-selected="true"]')
  tab?.focus({ preventScroll: true })
  tab?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
}
defineExpose({ focusSelected })

async function onTabKeydown(event: KeyboardEvent) {
  if (!props.panelId || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
  const count = props.agents.length
  const current = props.agents.findIndex(agent => agent.id === props.selected)
  const moved = (current + (event.key === 'ArrowLeft' ? -1 : 1) + count) % count
  const index = event.key === 'Home' ? 0 : event.key === 'End' ? count - 1 : moved
  const agent = props.agents[index]
  if (!agent) return
  event.preventDefault()
  emit('open-agent', agent, event)
  await nextTick()
  focusSelected()
}

function elapsed(agent: CliChatAgent) {
  const end = agent.completedAt ?? (agent.status === 'running' ? props.now : null)
  if (agent.startedAt === null || end === null) return ''
  return formatWorkDuration(Math.max(0, end - agent.startedAt))
}
</script>

<template>
  <div v-if="agents.length" class="chat-agents" :class="{ 'chat-agents--tabs': panelId }">
    <span class="chat-agent-count" :title="`已召唤 ${agents.length} 个子 Agent`"><Users :size="13" aria-hidden="true" />{{ agents.length }} 个子 Agent</span>
    <div ref="list" class="chat-agent-list" :role="panelId ? 'tablist' : 'group'" aria-label="子 Agent 会话" @keydown="onTabKeydown">
      <button v-for="agent in agents" :key="agent.id" class="chat-agent-toggle" type="button"
        :id="panelId ? `${panelId}-tab-${agent.id}` : undefined" :role="panelId ? 'tab' : undefined"
        :aria-controls="panelId" :aria-selected="panelId ? selected === agent.id : undefined"
        :aria-expanded="panelId ? undefined : selected === agent.id" :tabindex="panelId && selected !== agent.id ? -1 : undefined"
        :style="{ '--agent-accent': conversationColor(agent.id) }"
        :title="`${cleanCliChatText(agent.name)} · ${chatAgentStatusLabels[agent.status]}`" @click="emit('open-agent', agent, $event)">
        <span class="chat-agent-name">{{ cleanCliChatText(agent.name) }}</span>
        <span v-if="agent.status !== 'unknown'" class="chat-agent-status" :class="{ 'chat-agent-error': agent.status === 'failed' }">
          <LoaderCircle v-if="agent.status === 'running'" :size="12" class="chat-agent-spin" aria-hidden="true" />
          <span :class="{ 'chat-agent-status--compact': panelId && agent.status === 'running' }">{{ chatAgentStatusLabels[agent.status] }}</span>
        </span>
        <span v-if="!panelId && elapsed(agent)" class="chat-agent-time">{{ elapsed(agent) }}</span>
      </button>
    </div>
  </div>
</template>

<style scoped>
.chat-agents { display: flex; align-items: center; gap: 6px; min-width: 0; }
.chat-agent-count { display: inline-flex; align-items: center; flex: none; gap: 4px; color: var(--color-text-secondary); font-size: 12px; white-space: nowrap; }
.chat-agent-list { display: flex; gap: 4px; min-width: 0; overflow-x: auto; scrollbar-width: thin; }
.chat-agent-toggle { display: flex; align-items: center; flex: none; gap: 5px; max-width: 230px; min-height: 28px; padding: 3px 7px; border: 1px solid var(--color-border); border-bottom: 2px solid var(--agent-accent); border-radius: 4px; background: var(--color-bg-secondary); color: var(--color-text-primary); font: inherit; font-size: 12px; text-align: left; cursor: pointer; }
.chat-agent-toggle:hover, .chat-agent-toggle[aria-expanded="true"], .chat-agent-toggle[aria-selected="true"] { background: var(--color-bg-hover); }
.chat-agents--tabs .chat-agent-toggle:not([aria-selected="true"]) { border-bottom-color: var(--color-border); }
.chat-agent-name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: var(--sh-weight-emphasis); }
.chat-agent-status { display: inline-flex; align-items: center; gap: 4px; flex: none; color: var(--color-text-secondary); }
.chat-agent-status--compact { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
.chat-agent-time { flex: none; color: var(--color-text-muted); font-variant-numeric: tabular-nums; }
.chat-agent-error { color: var(--color-accent-red); }
.chat-agent-spin { animation: agent-spin 1s linear infinite; }
@keyframes agent-spin { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) { .chat-agent-spin { animation: none; } }
</style>
