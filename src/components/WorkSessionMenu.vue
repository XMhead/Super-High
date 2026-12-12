<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { ChevronDown } from 'lucide-vue-next'
import { useWorkspaceStore } from '@/stores/workspace'
import TerminalSessionButton from './TerminalSessionButton.vue'

const store = useWorkspaceStore()
const emit = defineEmits<{ open: [] }>()
const root = ref<HTMLElement>()
const trigger = ref<HTMLButtonElement>()
const open = ref(false)

let hoverTimer: number | undefined
function endPreview() {
  window.clearTimeout(hoverTimer)
  store.previewCliSessionId = null
}

function preview(id: string) {
  window.clearTimeout(hoverTimer)
  hoverTimer = window.setTimeout(() => {
    if (open.value && store.cliTerminalSessions.some(session => session.id === id)) store.previewCliSessionId = id
  }, 100)
}
onBeforeUnmount(endPreview)

function close() {
  open.value = false
  endPreview()
}

function toggle() {
  if (open.value) return close()
  emit('open')
  open.value = true
  void nextTick(() => root.value?.querySelector('[aria-current="true"]')?.scrollIntoView?.({ block: 'nearest' }))
}

function select(id: string) {
  close()
  store.setActiveTerminalSession(id)
}

function outside(event: Event) {
  if (!root.value?.contains(event.target as Node)) close()
}

watch(open, (visible, _, cleanup) => {
  if (!visible) return
  window.addEventListener('pointerdown', outside, true)
  window.addEventListener('focusin', outside)
  window.addEventListener('blur', close)
  cleanup(() => {
    window.removeEventListener('pointerdown', outside, true)
    window.removeEventListener('focusin', outside)
    window.removeEventListener('blur', close)
  })
})
watch(() => store.workspace?.id, close)
watch(() => store.cliTerminalSessions, sessions => {
  if (store.previewCliSessionId && !sessions.some(session => session.id === store.previewCliSessionId)) endPreview()
})
</script>

<template>
  <div ref="root" class="work-session-menu" @keydown.esc.stop.prevent="close(); trigger?.focus()">
    <button ref="trigger" type="button" class="work-session-trigger" :aria-expanded="open" @click="toggle">
      会话管理<ChevronDown :size="13" />
    </button>
    <div v-if="open" class="work-session-popup" @mouseleave="endPreview">
      <div class="work-session-list">
        <TerminalSessionButton
          v-for="session in store.cliTerminalSessions"
          :key="session.id"
          :session="session"
          :aria-current="session.id === store.activeCliSessionId"
          :class="{ previewing: store.previewCliSessionId === session.id }"
          @mouseenter="preview(session.id)"
          @focus="preview(session.id)"
          @click="select(session.id)"
        />
        <div v-if="!store.cliTerminalSessions.length" class="search-empty">暂无打开的会话</div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.work-session-trigger {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  width: 100%;
  height: 28px;
  border: 1px solid var(--color-border);
  border-radius: 3px;
  background: var(--color-input-bg);
  color: var(--color-text-primary);
  font: inherit;
  font-size: 12px;
  white-space: nowrap;
}
.work-session-trigger:hover,
.work-session-list .terminal-tab-main:hover,
.work-session-list .previewing { background: var(--color-bg-hover); }
.work-session-trigger[aria-expanded="true"],
.work-session-list [aria-current="true"] {
  border-color: var(--color-accent-blue);
  background: var(--surface-accent-blue-soft);
  color: var(--color-accent-blue);
}
.work-session-popup {
  position: absolute;
  top: calc(100% + 5px);
  right: 0;
  width: min(280px, 36vw);
  z-index: 100;
}
.preview-on-right .work-session-popup {
  left: 0;
  right: auto;
}
.work-session-list {
  max-height: min(560px, 100vh - 100px);
  overflow: auto;
  overscroll-behavior: contain;
  border: 1px solid var(--color-border);
  border-radius: 4px;
  background: var(--surface-panel-strong);
}
.work-session-list .terminal-tab-main {
  width: 100%;
  height: 34px;
  display: flex;
  padding: 0 8px;
  border-left: 2px solid transparent;
  text-align: left;
}
.work-session-list .terminal-tab-main[aria-current="true"] { border-left-color: var(--color-accent-blue); }
</style>
