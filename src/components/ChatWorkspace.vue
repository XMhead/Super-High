<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { ChevronDown, ChevronRight, Folder, FolderOpen, LoaderCircle, Plus, RefreshCw, Search, X } from 'lucide-vue-next'
import { useWorkspaceStore } from '@/stores/workspace'
import { useSideChats } from '@/stores/sideChats'
import { sideChatCommand } from '@/lib/cliSideChat'
import { backend, type CliChatPendingSettings } from '@/lib/tauri'
import { cliProviderLabel } from '@/lib/cliProviders'
import { chatHistoryDays, chatWorkspaceKey, filterChatHistory, matchesChatSession, workspaceChatHistory } from '@/lib/chatHistory'
import { terminalSessionTitle } from '@/lib/terminalTitle'
import { memoTitleColor } from '@/lib/theme'
import { readTerminalDraft, saveTerminalDraft } from '@/lib/terminalDraftStorage'
import { historyChatSettings } from '@/lib/cliChatSettings'
import type { CliNativeConversationSummary, TerminalSession } from '@/types'
import CliChatView from './CliChatView.vue'
import CliProviderIcon from './icons/CliProviderIcon.vue'
import TerminalPane from './TerminalPane.vue'
import EditorPane from './EditorPane.vue'
import ExplorerPane from './ExplorerPane.vue'

const store = useWorkspaceStore()
const sides = useSideChats()
const previewVisible = defineModel<boolean>('previewVisible', { default: false })
const emit = defineEmits<{ layout: [layout: { gridTemplateColumns: string; previewColumns: string; cliColumns: string; previewOnRight: boolean } | undefined] }>()
const root = ref<HTMLElement | null>(null)
const mainPanel = ref<HTMLElement | null>(null)
const previewPanel = ref<HTMLElement | null>(null)
const historyWidth = ref(288)
const panelStyle = computed(() => ({
  '--chat-history-width': `${historyWidth.value}px`,
  '--chat-preview-width': `${store.settings.panelLayout.previewWidth}px`,
  '--chat-explorer-width': `${store.settings.panelLayout.explorerWidth}px`,
}))
type ResizeTarget = 'history' | 'preview' | 'explorer'
let activeResize: { target: ResizeTarget; element: HTMLElement; pointerId: number; startX: number; width: number; max: number } | null = null

function startResize(target: ResizeTarget, event: PointerEvent) {
  if (event.button !== 0 || !root.value || !mainPanel.value) return
  stopResize()
  event.preventDefault()
  const element = event.currentTarget as HTMLElement
  const total = root.value.getBoundingClientRect().width
  const sidebar = root.value.querySelector<HTMLElement>('.chat-history-sidebar')
  const sidebarWidth = sidebar?.getBoundingClientRect().width ?? 0
  const previewWidth = previewPanel.value?.getBoundingClientRect().width ?? 0
  const explorerWidth = previewPanel.value?.querySelector<HTMLElement>('.explorer-panel')?.getBoundingClientRect().width ?? 0
  const width = target === 'history' ? sidebarWidth : target === 'preview' ? previewWidth : explorerWidth
  const max = target === 'history' ? Math.min(520, total * (previewVisible.value ? .25 : .4), total - previewWidth - 282)
    : target === 'preview' ? Math.min(1040, total * .6, total - sidebarWidth - 282)
    : Math.min(520, previewWidth * .5, previewWidth - 181)
  activeResize = { target, element, pointerId: event.pointerId, startX: event.clientX, width, max }
  document.documentElement.classList.add('is-resizing-panels')
  element.addEventListener('lostpointercapture', endResize)
  try { element.setPointerCapture?.(event.pointerId) } catch { /* Window listeners cover unavailable capture. */ }
  window.addEventListener('pointermove', moveResize, true)
  window.addEventListener('pointerup', endResize, true)
  window.addEventListener('pointercancel', endResize, true)
  window.addEventListener('blur', stopResize)
  document.addEventListener('visibilitychange', resizeVisibilityChanged)
}

function moveResize(event: PointerEvent) {
  const drag = activeResize
  if (!drag || event.pointerId !== drag.pointerId) return
  if (!(event.buttons & 1)) { stopResize(); return }
  const delta = (event.clientX - drag.startX) * (drag.target === 'history' ? 1 : -1)
  const min = drag.target === 'history' ? 180 : drag.target === 'preview' ? 340 : 160
  const width = Math.round(Math.min(Math.max(min, drag.max), Math.max(min, drag.width + delta)))
  if (drag.target === 'history') historyWidth.value = width
  else store.setPanelLayoutSize(drag.target === 'preview' ? 'previewWidth' : 'explorerWidth', width)
}

function endResize(event: PointerEvent) { if (event.pointerId === activeResize?.pointerId) stopResize() }
function resizeVisibilityChanged() { if (document.hidden) stopResize() }
function resetPreviewSplit() {
  if (!mainPanel.value || !previewPanel.value) return
  const available = mainPanel.value.getBoundingClientRect().width + previewPanel.value.getBoundingClientRect().width
  if (available <= 0) return
  store.setPanelLayoutSize('previewWidth', Math.round(available / 2))
  void store.saveSettings()
}
function stopResize() {
  const drag = activeResize
  if (!drag) return
  activeResize = null
  document.documentElement.classList.remove('is-resizing-panels')
  window.removeEventListener('pointermove', moveResize, true)
  window.removeEventListener('pointerup', endResize, true)
  window.removeEventListener('pointercancel', endResize, true)
  window.removeEventListener('blur', stopResize)
  document.removeEventListener('visibilitychange', resizeVisibilityChanged)
  drag.element.removeEventListener('lostpointercapture', endResize)
  if (drag.element.hasPointerCapture?.(drag.pointerId)) drag.element.releasePointerCapture(drag.pointerId)
  if (drag.target !== 'history') void store.saveSettings()
}
const livePane = ref<InstanceType<typeof TerminalPane> | null>(null)
let layoutObserver: ResizeObserver | undefined
const history = ref<CliNativeConversationSummary[]>([])
const selected = ref<CliNativeConversationSummary | null>(null)
const historyDrafts = ref<Record<string, string>>({})
const historySettings = ref<Record<string, CliChatPendingSettings>>({})
const selectedHistorySettings = computed({
  get: () => selected.value ? historySettings.value[selected.value.id] ?? {} : {},
  set: value => { if (selected.value) historySettings.value[selected.value.id] = value },
})
const readHistoryDraft = (id: string) => historyDrafts.value[id] ?? readTerminalDraft(`history:${id}`).text
function writeHistoryDraft(id: string, text: string) {
  historyDrafts.value[id] = text
  try { saveTerminalDraft(`history:${id}`, { text }) }
  catch (caught) { store.showErrorMessage(`草稿保存失败：${String(caught)}`) }
}
function addSelectionToHistoryDraft(event: Event) {
  const item = selected.value
  if (!item?.resumeSupported) return
  const detail = (event as CustomEvent<{ insertMode?: 'plain'; source?: string; text?: string }>).detail
  const text = detail?.text?.trim()
  if (!text) return
  const content = detail.insertMode === 'plain' ? text : `${detail.source || '外部选中内容'}:\n\`\`\`\n${text}\n\`\`\``
  const draft = readHistoryDraft(item.id)
  historyDraft.value = draft.trim() ? `${draft.trimEnd()}\n\n${content}` : content
  void nextTick(() => {
    if (selected.value?.id === item.id) mainPanel.value?.querySelector<HTMLTextAreaElement>('.cli-chat-composer textarea')?.focus()
  })
}
const historyDraft = computed({
  get: () => selected.value ? readHistoryDraft(selected.value.id) : '',
  set: value => {
    if (selected.value) {
      store.invalidateTerminalSelection()
      writeHistoryDraft(selected.value.id, value)
    }
  },
})
const search = ref('')
const expanded = ref(true)
const pageSize = 40
const rowLimit = ref(pageSize)
const sidebarVisible = computed(() => store.settings.conversationSidebarVisible)
const loading = ref(false)
const error = ref('')
const connecting = ref(false)
const now = ref(Date.now())
let refreshRequest = 0
let selectionRequest = 0
let disposed = false
let clockTimer: number | undefined
const pendingReadySessions = new Set<string>()
const rootPath = computed(() => store.workspace?.rootPath ?? '')
const workspaceKey = computed(() => chatWorkspaceKey(rootPath.value))
const unread = ref(new Set<string>())
const workspaceHistory = computed(() => workspaceChatHistory(history.value, store.cliTerminalSessions, rootPath.value))
const closing = new Set<string>()
const topSessions = ref<TerminalSession[]>([])
const liveIds = computed(() => new Set(workspaceHistory.value.sessions.map(session => session.id)))
const exited = computed(() => {
  const result = new Map<string, CliNativeConversationSummary>()
  for (const session of topSessions.value) {
    if (liveIds.value.has(session.id)) continue
    const item = workspaceHistory.value.conversations.find(item => matchesChatSession(session, item))
    if (item) result.set(session.id, item)
  }
  return result
})
const filtered = computed(() => {
  const retained = new Set(exited.value.values())
  return filterChatHistory({
    sessions: topSessions.value,
    conversations: workspaceHistory.value.conversations.filter(item => !retained.has(item)),
  }, search.value, store.settings.hiddenCliProviderIds, exited.value)
})
const days = computed(() => chatHistoryDays(filtered.value.conversations, rowLimit.value, now.value))
const historySession = computed(() => selected.value ? { id: selected.value.id, title: selected.value.title, cwd: selected.value.cwd, providerKind: selected.value.providerKind } : null)

// Leave a finished row in its slot until the reader visits it and navigates away.
let followExit: { id: string; request: number } | undefined
watch([workspaceKey, () => workspaceHistory.value.sessions, () => store.activeCliSessionId], ([key, live], [previousKey, previous, active]) => {
  if (key !== previousKey) {
    unread.value.clear()
    followExit = undefined
    topSessions.value = live
    return
  }
  const next = [...live]
  let removed = false
  let skipped = 0
  topSessions.value.forEach((session, index) => {
    if (liveIds.value.has(session.id)) return
    const wasLive = previous?.some(row => row.id === session.id)
    if (wasLive) {
      pendingReadySessions.delete(session.id)
      unread.value.delete(session.id)
      removed = true
    }
    if (closing.has(session.id) || !session.nativeConversationId ||
      live.some(current => current.providerKind === session.providerKind && current.nativeConversationId === session.nativeConversationId)) {
      skipped++
      return
    }
    if (wasLive && active === session.id && !selected.value && !followExit) followExit = { id: session.id, request: selectionRequest }
    next.splice(index - skipped, 0, session)
  })
  topSessions.value = next
  if (removed) void refresh(true)
}, { immediate: true })

watch(selected, (item, previous) => {
  if (previous && previous.id !== item?.id) {
    topSessions.value = topSessions.value.filter(row => liveIds.value.has(row.id) || !matchesChatSession(row, previous))
  }
})

async function refresh(force = false) {
  const request = ++refreshRequest
  loading.value = true
  error.value = ''
  try {
    const result = await backend.listCliConversations(force)
    if (disposed || request !== refreshRequest) return
    history.value = result
    const records = exited.value
    topSessions.value = topSessions.value.filter(session => liveIds.value.has(session.id) || records.has(session.id))
    if (followExit?.request === selectionRequest) {
      const item = records.get(followExit.id)
      if (item) selectHistory(item)
    }
    followExit = undefined
  } catch (caught) {
    if (!disposed && request === refreshRequest) error.value = `读取会话失败：${String(caught)}`
  } finally {
    if (!disposed && request === refreshRequest) loading.value = false
  }
}

function selectHistory(item: CliNativeConversationSummary) {
  selectionRequest++
  store.invalidateTerminalSelection()
  selected.value = item
}

function selectLive(id: string) {
  selectionRequest++
  unread.value.delete(id)
  selected.value = null
  store.setActiveTerminalSession(id)
}

async function closeLive(id: string) {
  closing.add(id)
  try { await livePane.value?.closeSession(id) }
  finally { closing.delete(id) }
}

function openRow(session: TerminalSession) {
  const item = exited.value.get(session.id)
  if (item) selectHistory(item)
  else if (liveIds.value.has(session.id)) selectLive(session.id)
  else {
    followExit = { id: session.id, request: ++selectionRequest }
    if (!loading.value) void refresh(true)
  }
}

async function connectHistory(item: CliNativeConversationSummary, request: number) {
  if (disposed || request !== selectionRequest || workspaceKey.value !== chatWorkspaceKey(item.cwd)) return null
  const previousIds = new Set(store.cliTerminalSessions.map(session => session.id))
  const session = await store.resumeNativeCliConversation(item)
  if (!session || disposed || request !== selectionRequest) return null
  if (!previousIds.has(session.id)) pendingReadySessions.add(session.id)
  if (pendingReadySessions.has(session.id) && !await livePane.value?.waitForSessionReady(session.id)) {
    if (!disposed && request === selectionRequest) store.showErrorMessage('CLI 尚未准备好，请确认终端状态后重试。')
    return null
  }
  pendingReadySessions.delete(session.id)
  return !disposed && request === selectionRequest ? session : null
}

async function sendHistory(text: string, options: { preserveDraft?: boolean } = {}): Promise<boolean> {
  const item = selected.value
  if (!item?.resumeSupported || connecting.value || !text.trim()) return false
  const request = ++selectionRequest
  const draftBeforeSend = readHistoryDraft(item.id)
  connecting.value = true
  try {
    const explicit = { ...selectedHistorySettings.value }
    const defaults = historyChatSettings(await backend.readCliHistoryControls(item.providerKind, item.cwd))
    if (disposed || request !== selectionRequest) return false
    const settings = { ...defaults, ...explicit }
    const session = await connectHistory(item, request)
    if (!session) return false
    if ((settings.model || settings.fast !== undefined) && !await livePane.value?.applyChatSettings(session.id, settings)) {
      if (!disposed && request === selectionRequest) store.showErrorMessage('会话设置尚未应用，已保留草稿，请重试。')
      return false
    }
    if (disposed || request !== selectionRequest) return false
    const question = sideChatCommand(session.providerKind, text)
    const sent = question === undefined
      ? await store.sendTerminalConversationMessage(session.id, text)
      : await sides.open(session, question, () => !disposed && request === selectionRequest && store.activeCliSessionId === session.id)
    if (!sent) return false
    delete historySettings.value[item.id]
    if (!options.preserveDraft && readHistoryDraft(item.id) === draftBeforeSend) writeHistoryDraft(item.id, '')
    if (!disposed && request === selectionRequest) selected.value = null
    return true
  } finally { connecting.value = false }
}

function openPreview() { previewVisible.value = true }
function updateCommandLayout() {
  const workspace = root.value?.closest('.workspace-main')
  if (!previewVisible.value || !workspace || !mainPanel.value) { emit('layout', undefined); return }
  const boundary = mainPanel.value.getBoundingClientRect().right - workspace.getBoundingClientRect().left
  emit('layout', { gridTemplateColumns: `${boundary}px 1px minmax(0, 1fr)`, previewColumns: '3 / -1', cliColumns: '1 / 2', previewOnRight: true })
}
// Passive host restoration can update active IDs without a navigation request.
watch(() => store.activeCliSelectionRevision, () => { if (!connecting.value) { selectionRequest++; selected.value = null } })
watch([search, () => store.settings.hiddenCliProviderIds], () => { rowLimit.value = pageSize; expanded.value = true })
watch(workspaceKey, () => {
  selectionRequest++
  selected.value = null
  search.value = ''
  expanded.value = true
  rowLimit.value = pageSize
  if (workspaceKey.value) void refresh()
}, { immediate: true })
// Native file links continue to use the shared editor and file tree.
watch(() => store.activeTab?.id, () => { if (store.activeTab) previewVisible.value = true })
const sideSessionId = computed(() => selected.value ? null : store.activeCliSessionId)
function readVisibleReply() {
  const id = sideSessionId.value
  if (id && !document.hidden && document.hasFocus()) unread.value.delete(id)
}
watch(sideSessionId, readVisibleReply)
watch(() => [sideSessionId.value, sides.selectionVersion[sideSessionId.value ?? '']] as const, ([id]) => {
  if (id && sides.selected[id]) openPreview()
}, { immediate: true })
watch(() => store.settings.explorerVisible, visible => { if (visible) previewVisible.value = true })
watch([previewVisible, sidebarVisible, () => store.settings.explorerVisible], () => { stopResize(); void nextTick(updateCommandLayout) })
let stopCompletionListener: (() => void) | undefined
onMounted(() => {
  window.addEventListener('focus', readVisibleReply)
  backend.onCliTurnCompleted((id, nativeId) => {
    const session = workspaceHistory.value.sessions.find(row => row.id === id)
    if (!session) return
    // A background tab may never have mounted its reader to bind the log path.
    if (!session.nativeConversationId && nativeId && nativeId !== id) session.nativeConversationId = `${session.providerKind}:${nativeId}`
    if (selected.value || id !== store.activeCliSessionId || document.hidden || !document.hasFocus()) unread.value.add(id)
  }).then(stop => { if (disposed) stop?.(); else stopCompletionListener = stop })
    .catch(() => { /* Browser previews have no native notifications. */ })
  window.addEventListener('superhigh:chat-preview', openPreview)
  window.addEventListener('superhigh:add-selection-to-chat', addSelectionToHistoryDraft)
  if (typeof ResizeObserver !== 'undefined') {
    layoutObserver = new ResizeObserver(updateCommandLayout)
    if (root.value) layoutObserver.observe(root.value)
    if (mainPanel.value) layoutObserver.observe(mainPanel.value)
  }
  clockTimer = window.setInterval(() => { now.value = Date.now() }, 60_000)
})
onBeforeUnmount(() => {
  disposed = true
  refreshRequest++
  selectionRequest++
  stopCompletionListener?.()
  stopResize()
  window.clearInterval(clockTimer)
  layoutObserver?.disconnect()
  window.removeEventListener('focus', readVisibleReply)
  window.removeEventListener('superhigh:chat-preview', openPreview)
  window.removeEventListener('superhigh:add-selection-to-chat', addSelectionToHistoryDraft)
  emit('layout', undefined)
})
</script>

<template>
  <section ref="root" class="chat-workspace" :style="panelStyle" :class="{ 'chat-workspace--sidebar-hidden': !sidebarVisible, 'chat-workspace--preview': previewVisible }" aria-label="聊天工作区">
    <aside v-show="sidebarVisible" class="chat-history-sidebar" aria-label="当前工作区会话">
      <div class="chat-history-actions">
        <button type="button" class="chat-new-button" @click="store.setNewConversationDialogOpen(true)"><Plus :size="15" />新对话</button>
        <button type="button" class="chat-icon" title="打开项目" @click="store.openProject()"><FolderOpen :size="15" /></button>
        <button type="button" class="chat-icon" :disabled="loading" title="刷新会话" @click="refresh(true)"><LoaderCircle v-if="loading" :size="13" class="chat-spin" /><RefreshCw v-else :size="13" /></button>
      </div>
      <label class="chat-history-search"><Search :size="14" /><input v-model="search" placeholder="搜索当前工作区会话" aria-label="搜索当前工作区会话" /><button v-if="search" type="button" class="chat-icon" title="清空搜索" @click="search = ''"><X :size="12" /></button></label>
      <p v-if="error" class="chat-history-error" role="alert">{{ error }}</p>
      <section class="chat-history-group">
        <div class="chat-project-row current">
          <button type="button" class="chat-project-toggle" :title="rootPath" :aria-expanded="expanded" @click="expanded = !expanded">
            <component :is="expanded ? ChevronDown : ChevronRight" :size="12" /><Folder :size="14" />
            <strong>{{ store.workspace?.name }}</strong><span>{{ filtered.count }} 条会话</span>
          </button>
        </div>
        <div v-if="expanded" :key="workspaceKey" class="chat-history-list">
          <div v-for="session in filtered.sessions" :key="session.id" class="chat-live-row">
            <button type="button" class="chat-history-row"
              :class="{ active: selected ? exited.get(session.id)?.id === selected.id : store.activeCliSessionId === session.id,
                finished: unread.has(session.id) || !liveIds.has(session.id) }"
              :title="`${cliProviderLabel(session.providerKind)} · ${terminalSessionTitle(session)}\n${session.cwd}`" @click="openRow(session)">
              <CliProviderIcon :provider="session.providerKind" :size="14" />
              <span :style="{ color: memoTitleColor(session.nativeConversationId || session.id) }">{{ terminalSessionTitle(session) }}</span>
              <small>{{ unread.has(session.id) ? '新回复' : liveIds.has(session.id) ? '已打开' : '已结束' }}</small>
            </button>
            <button v-if="liveIds.has(session.id)" type="button" class="chat-icon chat-live-close" title="关闭会话并结束进程"
              :aria-label="`结束 ${terminalSessionTitle(session)} 的 CLI 进程`"
              :disabled="livePane?.closingSessionIds[session.id]" @click="closeLive(session.id)">
              <X :size="14" />
            </button>
          </div>
          <section v-for="day in days" :key="day.key" class="chat-history-day" :aria-label="day.label">
            <div class="chat-history-date">{{ day.label }}</div>
            <button v-for="{ item, time } in day.rows" :key="item.id" type="button" class="chat-history-row"
              :class="{ active: selected?.id === item.id }"
              :title="`${cliProviderLabel(item.providerKind)} · ${item.title}\n${day.label} ${time}\n${item.summary}`" @click="selectHistory(item)">
              <CliProviderIcon :provider="item.providerKind" :size="14" />
              <span :style="{ color: memoTitleColor(item.id) }">{{ item.title }}</span>
              <time v-if="time" :datetime="item.updatedAt">{{ time }}</time>
            </button>
          </section>
          <button v-if="filtered.conversations.length > rowLimit" type="button" class="chat-history-more" @click="rowLimit += pageSize">显示更多会话（剩余 {{ filtered.conversations.length - rowLimit }} 条）</button>
          <p v-if="!filtered.count && !error" class="chat-history-empty">{{ loading ? '正在读取会话…' : search ? '没有匹配的会话' : '当前工作区还没有可显示的会话' }}</p>
        </div>
      </section>
    </aside>
    <div v-if="sidebarVisible" class="workspace-resizer chat-history-resizer" role="separator" aria-orientation="vertical" aria-label="调整会话侧栏和聊天区域宽度" @pointerdown="startResize('history', $event)" />
    <main ref="mainPanel" class="chat-workspace-main">
      <div v-if="connecting" class="chat-connection-status" role="status">正在连接 CLI，保留当前对话…</div>
      <div class="chat-workspace-content">
        <TerminalPane ref="livePane" v-show="!selected" :visible="!selected || connecting" />
        <CliChatView v-if="selected && historySession" :key="selected.id" v-model:draft="historyDraft" v-model:history-settings="selectedHistorySettings" :session="historySession" :history="selected" :submit-history="sendHistory" :screen-lines="() => []" :screen-revision="0">
          <template #history-actions>
            <span>{{ cliProviderLabel(selected.providerKind) }} · 原生会话</span>
            <span v-if="!selected.resumeSupported">请在 {{ cliProviderLabel(selected.providerKind) }} 中继续</span>
          </template>
        </CliChatView>
      </div>
    </main>
    <div v-if="previewVisible" class="workspace-resizer chat-preview-resizer" role="separator" aria-orientation="vertical" aria-label="调整聊天区域和代码预览宽度" title="拖动调整宽度，双击均分" @pointerdown="startResize('preview', $event)" @dblclick="resetPreviewSplit" />
    <aside v-if="previewVisible" ref="previewPanel" class="chat-workspace-preview" :class="{ 'chat-workspace-preview--explorer': store.settings.explorerVisible }" aria-label="代码与文件">
      <EditorPane :side-session-id="sideSessionId" side-composer />
      <div v-if="store.settings.explorerVisible" class="workspace-resizer chat-explorer-resizer" role="separator" aria-orientation="vertical" aria-label="调整代码预览和文件资源管理器宽度" @pointerdown="startResize('explorer', $event)" />
      <ExplorerPane v-if="store.settings.explorerVisible" />
    </aside>
  </section>
</template>

<style scoped>
.chat-workspace { grid-column: 2 / -1; display: grid; grid-template-columns: minmax(0, min(var(--chat-history-width), 40%)) 1px minmax(0, 1fr); min-width: 0; min-height: 0; overflow: hidden; background: var(--color-bg-primary); color: var(--color-text-primary); font-family: var(--font-ui); }
.chat-workspace--sidebar-hidden { grid-template-columns: minmax(0, 1fr); }
.chat-workspace--preview { grid-template-columns: minmax(0, min(var(--chat-history-width), 25%)) 1px minmax(0, 1fr) 1px minmax(0, min(var(--chat-preview-width), 60%, max(0px, calc(100% - min(var(--chat-history-width), 25%) - 282px)))); }
.chat-workspace--preview.chat-workspace--sidebar-hidden { grid-template-columns: minmax(0, 1fr) 1px minmax(0, min(var(--chat-preview-width), 60%, max(0px, calc(100% - 281px)))); }
.chat-history-sidebar { display: flex; flex-direction: column; min-width: 0; min-height: 0; background: var(--color-bg-secondary); }
button, input, select { font: inherit; }
button { cursor: pointer; }
button:disabled { cursor: default; opacity: .55; }
.chat-history-actions { display: flex; align-items: center; gap: 4px; padding: 10px 10px 6px; }
.chat-new-button { display: flex; align-items: center; gap: 8px; flex: 1; height: 30px; padding: 0 8px; text-align: left; border: 1px solid var(--color-border); border-radius: 9px; background: var(--color-bg-tertiary); color: var(--color-text-primary); font-size: 12px; }
.chat-icon { display: inline-flex; align-items: center; justify-content: center; flex: none; width: 26px; height: 26px; padding: 0; border: 0; border-radius: 8px; color: var(--color-text-secondary); background: transparent; }
.chat-icon:hover, .chat-new-button:hover { color: var(--color-text-primary); background: var(--color-bg-hover); }
.chat-history-search { display: flex; align-items: center; gap: 7px; min-height: 28px; margin: 0 10px 6px; padding: 0 7px; border: 1px solid transparent; border-radius: 9px; color: var(--color-text-muted); background: var(--color-bg-tertiary); }
.chat-history-search input { width: 0; min-width: 0; flex: 1; padding: 4px 0; border: 0; background: transparent; color: var(--color-text-primary); font-size: 12px; }
.chat-history-group { display: flex; flex-direction: column; flex: 1; min-height: 0; }
.chat-project-row { padding: 0 6px 4px; border-bottom: 1px solid var(--color-border); }
.chat-project-toggle { width: 100%; height: 30px; display: flex; align-items: center; gap: 6px; padding: 0 5px; border: 0; border-radius: 4px; background: transparent; color: var(--color-text-primary); text-align: left; font-size: 12px; }
.chat-project-toggle svg { flex: none; }
.chat-project-toggle strong { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: var(--sh-weight-emphasis); }
.chat-project-toggle > span { flex: none; margin-left: auto; font-size: 11px; color: var(--color-text-secondary); }
.chat-history-list { min-height: 0; overflow: auto; padding: 4px 6px 12px; scroll-padding-top: 30px; }
.chat-history-date { position: sticky; top: 0; z-index: 1; display: flex; align-items: center; gap: 9px; padding: 0 6px; height: 30px; font-size: 12px; font-weight: var(--sh-weight-emphasis); color: var(--color-text-primary); background: var(--color-bg-secondary-solid); }
.chat-history-date::after { content: ''; flex: 1; height: 1px; background: var(--color-border); }
.chat-history-row { display: flex; align-items: flex-start; gap: 7px; width: 100%; padding: 7px 6px; border: 0; border-radius: 4px; text-align: left; color: var(--color-text-secondary); background: transparent; font-size: 13px; line-height: 19px; }
.chat-history-row > svg { flex: none; margin-top: 2px; }
.chat-history-row > span { flex: 1; min-width: 0; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; overflow-wrap: anywhere; }
.chat-history-row > time, .chat-history-row > small { flex: none; font-size: 12px; font-variant-numeric: tabular-nums; }
.chat-history-row > small { color: var(--color-accent-blue); }
.chat-history-row.finished > small { color: var(--color-accent-green); }
.chat-live-row { position: relative; container-type: inline-size; }
.chat-live-row .chat-history-row { padding-right: 31px; }
.chat-live-close { position: absolute; top: 5px; right: 4px; width: 23px; height: 23px; border-radius: 4px; }
.chat-live-close:hover:not(:disabled) { color: var(--color-accent-red); background: var(--surface-danger-soft); }
@container (max-width: 210px) { .chat-live-row :not(.finished) > small { display: none; } }
.chat-history-row:hover, .chat-project-toggle:hover { background: var(--color-bg-hover); color: var(--color-text-primary); }
.chat-history-row.active { background: var(--surface-accent-blue-soft); color: var(--color-text-primary); box-shadow: inset 3px 0 var(--color-accent-blue); }
.chat-history-empty, .chat-history-error { margin: 6px 12px; color: var(--color-text-secondary); font-size: 12px; line-height: 1.6; overflow-wrap: anywhere; }
.chat-history-error { color: var(--color-accent-red); }
.chat-history-more { padding: 8px 6px; border: 0; background: transparent; color: var(--color-text-secondary); font-size: 12px; text-align: left; }
.chat-history-more:hover { color: var(--color-accent-blue); }
.chat-workspace-main { min-width: 0; min-height: 0; display: flex; flex-direction: column; }
.chat-connection-status { padding: 4px 10px; color: var(--color-text-muted); font-size: 11px; }
.chat-workspace-content { flex: 1; min-height: 0; position: relative; display: flex; flex-direction: column; }
.chat-workspace-content > :deep(.terminal-panel) { flex: 1; border-right: 0; }
.chat-workspace-content :deep(.terminal-tabs-bar) { display: none; }
.chat-preview-resizer::after { content: '⋮'; position: absolute; left: 50%; top: 50%; transform: translate(-50%, -50%); display: grid; place-items: center; width: 18px; height: 18px; border: 1px solid var(--color-border); border-radius: 50%; background: var(--color-bg-secondary-solid); color: var(--color-text-secondary); opacity: 0; pointer-events: none; }
.chat-preview-resizer:hover::after, .chat-preview-resizer:active::after { opacity: 1; }
.chat-workspace-preview { display: grid; grid-template-columns: minmax(0, 1fr); min-width: 0; min-height: 0; }
.chat-workspace-preview--explorer { grid-template-columns: minmax(0, 1fr) 1px minmax(0, min(var(--chat-explorer-width), 50%)); }
.chat-workspace-preview > :deep(.editor-panel) { flex: 1; min-width: 0; }
.chat-workspace-preview > :deep(.terminal-panel) { flex: 1; min-width: 0; }
.chat-workspace-preview > :deep(.explorer-panel) { width: auto; min-width: 0; border-left: 0; }
.chat-spin { animation: chat-spin 1s linear infinite; }
@keyframes chat-spin { to { transform: rotate(360deg); } }
@media (max-width: 1100px) { .chat-workspace-preview--explorer { grid-template-columns: minmax(0, 1fr); } .chat-workspace-preview > :deep(.explorer-panel), .chat-explorer-resizer { display: none; } }
@media (max-width: 850px) { .chat-workspace--preview { grid-template-columns: minmax(0, 1fr) 1px minmax(0, min(var(--chat-preview-width), 60%, max(0px, calc(100% - 281px)))); } .chat-workspace--preview .chat-history-sidebar, .chat-workspace--preview .chat-history-resizer { display: none; } }
@media (prefers-reduced-motion: reduce) { .chat-spin { animation: none; } }
</style>
