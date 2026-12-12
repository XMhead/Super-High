<script setup lang="ts">
import { onBeforeUnmount, onMounted, watch } from 'vue'
import { backend, isTauri, onTerminalOutput } from '@/lib/tauri'
import { useSideChats } from '@/stores/sideChats'
import { useWorkspaceStore } from '@/stores/workspace'

const store = useWorkspaceStore()
const sides = useSideChats()
let timer: ReturnType<typeof setTimeout> | undefined
let mounted = false
let reading = false
let queued = false
let due = 0
const unsubscribe: Array<() => void> = []

function schedule(delay = 60) {
  if (!mounted) return
  if (reading) { queued = true; return }
  const next = Date.now() + delay
  if (timer !== undefined && due <= next) return
  clearTimeout(timer)
  due = next
  timer = setTimeout(() => { timer = undefined; void sync() }, delay)
}

async function sync() {
  const session = store.activeCliTerminalSession
  if (!session || !['codex', 'claude'].includes(session.providerKind) || store.activeWorkspaceSurface !== 'project') return
  const isCurrent = () => mounted && store.activeCliSessionId === session.id && store.activeWorkspaceSurface === 'project'
  const canUseTerminal = () => isCurrent() && store.settings.cliViewMode === 'chat' && !store.settingsOpen
  reading = true
  try {
    if (session.providerKind === 'codex') await sides.syncCodex(session.id, isCurrent)
    else await sides.syncClaude(session.id, isCurrent, canUseTerminal)
  } catch {
    // A reconnecting or older host can miss snapshots. Keep existing tabs and drafts.
  } finally {
    reading = false
    if (queued) { queued = false; schedule(); return }
    schedule(sides.blocksClaudeInput(session.id) ? 350 : 1400)
  }
}

watch(() => [store.activeCliSessionId, store.activeWorkspaceSurface, store.settings.cliViewMode,
  sides.selected[store.activeCliSessionId ?? '']], () => schedule())
onMounted(() => {
  if (!isTauri()) return
  mounted = true
  const register = (task: Promise<() => void>) => {
    void task.then(unlisten => { if (mounted) unsubscribe.push(unlisten); else unlisten() }).catch(() => undefined)
  }
  register(backend.onCliChatChanged(id => { if (id === store.activeCliSessionId) schedule() }))
  register(onTerminalOutput(event => {
    if (event.sessionId === store.activeCliSessionId && store.activeCliTerminalSession?.providerKind === 'claude') schedule()
  }))
  schedule()
})
onBeforeUnmount(() => { mounted = false; clearTimeout(timer); unsubscribe.forEach(unlisten => unlisten()) })
</script>

<template></template>
