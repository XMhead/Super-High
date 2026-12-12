<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { Plus, Mic, MicOff, MessageCirclePlus, Search, Menu, Camera, ImageIcon, File, X, RefreshCw, Slash, Keyboard, ChevronDown, ArrowDown } from 'lucide-vue-next'
import CliProviderIcon from '@/components/icons/CliProviderIcon.vue'
import CliChatComposer from '@/components/CliChatComposer.vue'
import SkillInvocationList from '@/components/SkillInvocationList.vue'
import MobileCompletions from './MobileCompletions.vue'
import { formatSkillMessage, skillQueryFromDraft, type SkillInvocationState } from '@/lib/skillsCompletion'
import CliChatControlsView from '@/components/CliChatControls.vue'
import { appendVoiceText } from '@/lib/voiceInput'
import CliChatContent from '@/components/CliChatContent.vue'
import CliChatAsyncReply from '@/components/CliChatAsyncReply.vue'
import type { PresentedChatStep } from '@/lib/cliChatPresentation'
import CliChatStepView from '@/components/CliChatStep.vue'
import type { CliChatTranscript, CliChatContentRef, CliChatModelOption } from '@/lib/tauri'
import '@/markdown.css'
import { useMobileVoiceInput } from '@/lib/mobileVoiceInput'
import { Terminal, type FontWeight } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import '@xterm/xterm/css/xterm.css'
import { MobileHostApi, MobileHostError } from '@/lib/hostApi'
import { buildTerminalTheme } from '@/lib/theme'
import { TerminalColorAdapter } from '@/lib/terminalColors'
import { fittedTerminalFontSize } from './terminalLayout'
import { MobileTerminalRenderer, writeMobileTerminalProjection, MOBILE_TERMINAL_FRAME_TIMEOUT_MS, MOBILE_TERMINAL_CLEAR } from './mobileTerminalRenderer'
import { detectTerminalMenu, type TerminalMenu } from '@/lib/terminalMenu'
import { CLI_PROVIDER_OPTIONS, cliLaunchOptions, isTerminalOnlyCli, cliProviderLabel, cliProviderShortLabel, cliProviderVisible } from '@/lib/cliProviders'
import { concreteModelOption, formatModelLabel, modelFromScreen, parseCliQuestionReply, reasoningOption } from '@/lib/cliChatText'
import { chatHistoryDays, filterChatHistory, workspaceChatHistory } from '@/lib/chatHistory'
import { formatAttachmentSize } from '@/lib/cliAttachments'
import { buildCliMessageWithImages } from '@/lib/cliImagePaste'
import { buildCliMessageWithTextFiles } from '@/lib/cliTextPaste'
import { CLI_MESSAGE_RECEIPT_TIMEOUT_MS, confirmCliMessages, createCliMessageId, noteCodexSubmission, pendingCliMessages, queueCliMessage, removePendingCliMessage } from '@/lib/cliChatDelivery'
import { fileIconComponents, fileIconTone } from '@/lib/fileIcons'
import { isMediaImage } from '@/lib/path'
import { TerminalTitleParser, terminalSessionTitle } from '@/lib/terminalTitle'
import { mobilePreviewLink, resolveMobileChatPath, type MobileFileTarget } from './mobilePreviewLinks'
import type { CliNativeConversationDetail, CliNativeConversationSummary, CliProviderEnvironment, CliViewMode, TerminalProviderKind, TerminalSession } from '@/types'

const props = withDefaults(defineProps<{ api: MobileHostApi; root: string; mode: 'terminal' | 'ai'; viewMode: CliViewMode; connected?: boolean; fontSize?: number; theme?: string; themeRevision?: number; fontStyleId?: string; fontCatalogRevision?: string; hiddenCliProviderIds?: string[]; initialDraft?: string; launcherTarget?: boolean; drawerOpen?: boolean }>(), { connected: true, fontSize: 14, theme: 'dark', fontStyleId: 'anthropic', hiddenCliProviderIds: () => [], initialDraft: '', launcherTarget: false })
const emit = defineEmits<{ openSessions: []; returnChat: []; connect: []; draftChange: [value: string]; openFile: [target: MobileFileTarget]; chooseWorkspace: [trigger: HTMLElement] }>()
const sessions = ref<TerminalSession[]>([])
const providers = ref<CliProviderEnvironment[]>([])
const provider = ref<TerminalProviderKind>('codex')
const selectedId = ref('')
const chat = ref<CliChatTranscript | null>(null)
const chatScroller = ref<HTMLDivElement | null>(null)
const awayFromBottom = ref(false)
function trackScroll() {
  const el = chatScroller.value
  awayFromBottom.value = !!el && el.scrollHeight - el.scrollTop - el.clientHeight >= 80
}
function jumpToLatest() {
  if (chatScroller.value) chatScroller.value.scrollTop = chatScroller.value.scrollHeight
  awayFromBottom.value = false
}
const chatError = ref('')
const pendingChat = computed(() => pendingCliMessages(selectedId.value))
const controlsRevision = ref(0)
function resolveChatPath(path: string) {
  return resolveMobileChatPath(path, props.root)
}
function openChatLink(event: MouseEvent) {
  const target = mobilePreviewLink(event, activeSession.value?.cwd || props.root)
  if (target) emit('openFile', target)
}
function loadChatContent(reference: CliChatContentRef, offset: number) {
  if (!chat.value?.source) return Promise.reject(new Error('原生日志路径不可用'))
  return props.api.chatContent(props.root, chat.value.source, reference, offset)
}
let chatTimer: ReturnType<typeof setTimeout> | undefined
let chatGeneration = 0
async function pollChat(id: string, epoch: number) {
  try {
    const result = await props.api.terminalChat(id)
    if (disposed || epoch !== chatGeneration) return
    const scroller = chatScroller.value
    const follow = !chat.value || !scroller || scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 80
    chat.value = result
    if (result?.source && activeSession.value?.id === id) activeSession.value.nativeConversationId = result.source
    confirmCliMessages(id, result?.turns ?? [])
    for (const message of pendingCliMessages(id)) {
      if (Date.now() - message.at >= CLI_MESSAGE_RECEIPT_TIMEOUT_MS) message.uncertain = true
    }
    chatError.value = ''
    if (follow) {
      await nextTick()
      if (epoch === chatGeneration) jumpToLatest()
    }
  } catch (cause) {
    if (disposed || epoch !== chatGeneration) return
    chatError.value = cause instanceof MobileHostError && cause.status === 404
      ? '电脑端需要更新才能使用聊天模式。可在「设置 → 外观」切换到工作模式。'
      : `读取对话失败：${formatError(cause)}`
  }
  if (!disposed && epoch === chatGeneration) chatTimer = setTimeout(() => void pollChat(id, epoch), 1500)
}
const busy = ref(false)
const sending = ref(false)
const openingModels = ref(false)
const providerPickerOpen = ref(false)
const providerPicker = ref<HTMLDialogElement | null>(null)
watch(providerPickerOpen, async open => {
  await nextTick()
  if (open) providerPicker.value?.showModal()
  else providerPicker.value?.close()
})
const selectingMenuOption = ref(false)
const observedModel = ref('')
const commandControlsOpen = ref(false)
const keysPinned = ref(false)
const menu = ref<TerminalMenu | null>(null)
const error = ref('')
const streamError = ref('')
const running = ref(false)
const attachmentPanelOpen = ref(false)
const cameraInput = ref<HTMLInputElement | null>(null)
const albumInput = ref<HTMLInputElement | null>(null)
const fileInput = ref<HTMLInputElement | null>(null)
type Attachment = { id: number; file: File; image: boolean; preview?: string; state: 'uploading' | 'ready' | 'error'; path?: string; error?: string }
function newDraft(text = '') { return { text, attachments: [] as Attachment[], skills: [] as SkillInvocationState[] } }
const currentDraft = ref(newDraft(props.initialDraft))
const savedDrafts = new Map<string, ReturnType<typeof newDraft>>()
const draft = computed({ get: () => currentDraft.value.text, set: value => { currentDraft.value.text = value } })
const attachments = computed(() => currentDraft.value.attachments)
watch(draft, value => emit('draftChange', value))
watch(selectedId, (id, previous) => {
  // The first session inherits the unassigned draft, including a first message that started it.
  if (!previous) return
  if (sessions.value.some(session => session.id === previous)) {
    savedDrafts.set(previous, currentDraft.value)
  } else {
    attachments.value.forEach(releaseAttachment)
  }
  currentDraft.value = savedDrafts.get(id) ?? newDraft()
  savedDrafts.delete(id)
  attachmentPanelOpen.value = false
})
function discardSavedDraft(id: string) {
  savedDrafts.get(id)?.attachments.forEach(releaseAttachment)
  savedDrafts.delete(id)
}
const awaitingPrompt = new Set<string>()
let attachmentId = 0
let uploadQueue: Promise<void> = Promise.resolve()
const attachmentsReady = computed(() => attachments.value.every(item => item.state === 'ready'))
const visibleCliProviders = computed(() => cliLaunchOptions(props.hiddenCliProviderIds)
  .filter(entry => !entry.terminalOnly || providers.value.some(env => env.providerKind === entry.id && env.available)))
function toggleAttachments() {
  if (!props.connected) { emit('connect'); return }
  if (!props.root) { error.value = '请先选择工作区'; return }
  attachmentPanelOpen.value = !attachmentPanelOpen.value
  void nextTick(scheduleFit)
}
async function uploadAttachment(item: Attachment, list: Attachment[]) {
  const client = props.api
  const root = props.root
  item.state = 'uploading'; item.error = ''
  try {
    const result = await client.uploadAttachment(root, item.file)
    if (disposed || client !== props.api || root !== props.root || !list.includes(item)) return
    item.path = result.path; item.state = 'ready'
  } catch (cause) {
    if (disposed || client !== props.api || root !== props.root || !list.includes(item)) return
    item.state = 'error'; item.error = formatError(cause)
  }
}
function selectAttachments(event: Event) {
  const input = event.target as HTMLInputElement
  const files = Array.from(input.files ?? [])
  input.value = ''
  if (!props.connected || !props.root || disposed) return
  attachmentPanelOpen.value = false
  for (const file of files) {
    const image = file.type.startsWith('image/') || isMediaImage(file.name)
    const preview = image ? URL.createObjectURL?.(file) : undefined
    attachments.value.push({ id: ++attachmentId, file, image, preview, state: 'uploading' })
    queueUpload(attachments.value[attachments.value.length - 1])
  }
}
function queueUpload(item: Attachment) {
  item.state = 'uploading'; item.error = ''
  const list = attachments.value
  uploadQueue = uploadQueue.then(async () => { if (!disposed && list.includes(item)) await uploadAttachment(item, list) })
}
function releaseAttachment(item: Attachment) { if (item.preview) URL.revokeObjectURL(item.preview) }
function removeAttachment(item: Attachment, list = attachments.value) {
  const index = list.indexOf(item)
  if (index < 0) return
  releaseAttachment(item)
  list.splice(index, 1)
}

const showHistory = ref(false)
const history = ref<CliNativeConversationSummary[]>([])
const historyLoading = ref(false)
const historySearch = ref('')
const historyError = ref('')
const historyNow = ref(Date.now())
const matches = computed(() => {
  const { conversations } = workspaceChatHistory(history.value, visibleSessions.value, props.root)
  const query = historySearch.value
  return {
    sessions: filterChatHistory({ sessions: visibleSessions.value, conversations: [] }, query, []).sessions,
    conversations: filterChatHistory({ sessions: [], conversations }, query, props.hiddenCliProviderIds).conversations,
  }
})
const historyGroups = computed(() => {
  const groups = new Map<string, CliNativeConversationSummary[]>()
  const today = new Date(historyNow.value)
  today.setHours(0, 0, 0, 0)
  for (const day of chatHistoryDays(matches.value.conversations, Infinity, historyNow.value)) {
    const age = Math.round((today.getTime() - Date.parse(day.key + 'T00:00:00')) / 86400000)
    const label = age <= 0 ? '今天' : age === 1 ? '昨天' : age < 7 ? '7 天内' : age < 30 ? '30 天内' : '更早'
    const rows = groups.get(label) ?? []
    rows.push(...day.rows.map(row => row.item))
    groups.set(label, rows)
  }
  return [...groups].map(([label, rows]) => ({ label, rows }))
})
const conversation = ref<CliNativeConversationDetail | null>(null)
const historyMessages = computed(() => conversation.value?.messages.map(message => ({
  ...message, replies: message.role === 'user' ? parseCliQuestionReply(message.content) : undefined,
})))
const terminalHost = ref<HTMLDivElement | null>(null)
const composer = ref<InstanceType<typeof CliChatComposer> | null>(null)
const completionDismissed = ref(false)
const completionQuery = computed(() => props.connected && props.root && !showHistory.value && !menu.value
  && props.mode === 'ai' && activeSession.value?.providerKind !== 'local' && !completionDismissed.value
  ? skillQueryFromDraft(draft.value) : null)
watch([draft, selectedId], () => { completionDismissed.value = false }, { flush: 'sync' })
function applyCompletion(text: string, skills: SkillInvocationState[]) {
  draft.value = text
  currentDraft.value.skills = skills
  completionDismissed.value = true
  void nextTick(() => composer.value?.input?.focus())
}
function composerKeydown(event: KeyboardEvent) {
  if (event.isComposing) return
  if (event.key === 'Escape' && completionQuery.value !== null) {
    event.preventDefault()
    completionDismissed.value = true
  } else if (event.key === 'Backspace' && !draft.value && currentDraft.value.skills.length) {
    event.preventDefault()
    currentDraft.value.skills.pop()
  }
}
const hasMessage = computed(() => !!draft.value.trim() || !!attachments.value.length || !!currentDraft.value.skills.length)
const { voiceInputAvailable, isVoiceListening, voiceButtonTitle, voiceStatusMessage, toggleVoiceInput } = useMobileVoiceInput({
  focusInput: async () => { await nextTick(); composer.value?.input?.focus() },
  appendText: (text) => { draft.value = appendVoiceText(draft.value, text) },
})
function startChat(event: MouseEvent) {
  if (!props.connected) { emit('connect'); return }
  if (!props.root) { emit('chooseWorkspace', event.currentTarget as HTMLElement); return }
  providerPickerOpen.value = true
}
async function launch(kind: TerminalProviderKind) {
  if (!cliProviderVisible(kind, props.hiddenCliProviderIds)) return
  if (!props.connected) { emit('connect'); return }
  if (!props.root) { error.value = '请先选择工作区'; return }
  provider.value = kind
  if (await create(kind)) emit('returnChat')
}
function chooseProvider(kind: TerminalProviderKind) {
  providerPickerOpen.value = false
  void launch(kind)
}

const isAiProvider = (kind: string) => CLI_PROVIDER_OPTIONS.some((entry) => entry.id === kind)
const availableProviders = computed(() => providers.value.filter((entry) => entry.available && isAiProvider(entry.providerKind)))
const chatMode = computed(() => props.mode === 'ai' && props.viewMode === 'chat')
const chatProviders = computed(() => visibleCliProviders.value.filter(entry => !entry.terminalOnly && availableProviders.value.some(env => env.providerKind === entry.id)))
const defaultChatProvider = computed(() => chatProviders.value.find(entry => entry.id === provider.value) ?? chatProviders.value[0])
const visibleSessions = computed(() => workspaceChatHistory([], sessions.value, props.root).sessions
  .filter(session => props.mode !== 'terminal' || session.providerKind === 'local'))
const tabList = ref<HTMLElement | null>(null)
watch([selectedId, tabList], () => {
  tabList.value?.querySelector('.active')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
}, { flush: 'post' })
const activeSession = computed(() => visibleSessions.value.find((session) => session.id === selectedId.value))
// Keep replies at their original position even when the surrounding tools are folded.
const chatTurns = computed(() => (chat.value?.turns ?? []).map(turn => {
  const groups: PresentedChatStep[][] = []
  for (const raw of turn.steps) {
    const step: PresentedChatStep = raw.kind === 'user' ? { ...raw, replies: parseCliQuestionReply(raw.detail) } : raw
    const last = groups.at(-1)
    if (last && !step.replies && !last[0]?.replies) last.push(step)
    else groups.push([step])
  }
  return { ...turn, groups, replies: turn.prompt ? parseCliQuestionReply(turn.prompt) : undefined }
}))
const effectiveDisplayMode = computed(() => {
  const kind = activeSession.value?.providerKind
  return kind === 'local' || isTerminalOnlyCli(kind) ? 'work' : props.viewMode
})
const composerProvider = computed(() => activeSession.value?.providerKind ?? defaultChatProvider.value?.id)
const modelLabel = computed(() => formatModelLabel(observedModel.value || concreteModelOption(chat.value?.model ?? '') || '模型'))
const modelPickerSupported = computed(() => composerProvider.value === 'claude' || composerProvider.value === 'codex')
const canSend = computed(() => activeSession.value ? running.value : chatMode.value && !!props.root && !!defaultChatProvider.value)
watch([selectedId, effectiveDisplayMode], ([id, mode]) => {
  chatGeneration++
  awayFromBottom.value = false
  clearTimeout(chatTimer)
  chat.value = null
  chatError.value = ''
  if (id && mode === 'chat') void pollChat(id, chatGeneration)
  if (mode === 'work') nextTick(() => scheduleFit())
})
let terminal: Terminal | undefined
let renderer: MobileTerminalRenderer | undefined
let frameTimer: ReturnType<typeof setTimeout> | undefined
const terminalColors = new TerminalColorAdapter()
let fit: FitAddon | undefined
let observer: ResizeObserver | undefined
let pollTimer: ReturnType<typeof setTimeout> | undefined
let sessionSyncTimer: ReturnType<typeof setTimeout> | undefined
let sessionRevision = 0
let resizeTimer: ReturnType<typeof setTimeout> | undefined
let generation = 0
let cursor = 0
let receivedSnapshot = false
let disposed = false
let outputRequest: AbortController | undefined
let sourceCols = 120
let sourceRows = 32
let inputQueue: Promise<unknown> = Promise.resolve()
let pendingInputs = 0
const titles = new Map<string, { parser: TerminalTitleParser; cursor: number }>()
const titleRequests = new Map<string, AbortController>()

function updateTitle(id: string, state: { parser: TerminalTitleParser; cursor: number }, snapshot: { buffer: string; endByte: number; reset: boolean }) {
  if (snapshot.reset) {
    const previousTitle = state.parser.title
    state.parser = new TerminalTitleParser()
    state.parser.title = previousTitle
  }
  const title = state.parser.push(snapshot.buffer)
  state.cursor = snapshot.endByte
  const session = sessions.value.find(item => item.id === id)
  if (session && title !== undefined) session.terminalTitle = title
}

async function syncBackgroundTitles(client: MobileHostApi, root: string) {
  await Promise.all(visibleSessions.value.filter(session => session.id !== selectedId.value).map(async session => {
    if (titleRequests.has(session.id)) return
    const state = titles.get(session.id) ?? { parser: new TerminalTitleParser(), cursor: 0 }
    titles.set(session.id, state)
    const controller = new AbortController()
    titleRequests.set(session.id, controller)
    const timeout = setTimeout(() => controller.abort(), 3000)
    try {
      const snapshot = await client.terminalBuffer(session.id, state.cursor, { signal: controller.signal })
      if (!disposed && client === props.api && root === props.root && titles.get(session.id) === state && session.id !== selectedId.value) updateTitle(session.id, state, snapshot)
    } catch {
      // A closed session or temporary connection failure is handled by session polling.
    } finally { clearTimeout(timeout); if (titleRequests.get(session.id) === controller) titleRequests.delete(session.id) }
  }))
}

function startTitleScroll(event: MouseEvent) {
  const label = (event.currentTarget as HTMLElement).querySelector<HTMLElement>('.mobile-session-tab-label')
  const text = label?.firstElementChild as HTMLElement | null
  if (!label || !text) return
  const distance = Math.max(0, text.scrollWidth - label.clientWidth)
  label.style.setProperty('--title-scroll-distance', `${distance}px`)
  label.style.setProperty('--title-scroll-duration', `${Math.max(2, distance / 30)}s`)
  label.classList.toggle('is-overflowing', distance > 0)
}

function stopTitleScroll(event: MouseEvent) {
  (event.currentTarget as HTMLElement).querySelector('.mobile-session-tab-label')?.classList.remove('is-overflowing')
}

function currentMonoFontFamily() {
  return getComputedStyle(document.documentElement).getPropertyValue('--font-mono').trim()
}

function currentMonoFontWeight(): FontWeight {
  const weight = Number(getComputedStyle(document.documentElement).getPropertyValue('--font-mono-weight'))
  return weight > 0 ? weight : 'normal'
}

async function act<T>(action: () => Promise<T>): Promise<T | undefined> {
  busy.value = true
  error.value = ''
  try { return await action() } catch (cause) { error.value = formatError(cause) }
  finally { busy.value = false }
}

function formatError(cause: unknown) {
  return cause instanceof Error ? cause.message : String(cause)
}

async function refresh() {
  if (!props.connected || !props.root) return
  await act(syncSessions)
}

async function syncSessions() {
  const client = props.api
  const root = props.root
  const revision = sessionRevision
  const result = await client.listTerminals()
  if (disposed || client !== props.api || root !== props.root || revision !== sessionRevision) return
  const sources = new Map(sessions.value.map(session => [session.id, session.nativeConversationId]))
  sessions.value = result.map(session => ({
    ...session,
    nativeConversationId: session.nativeConversationId ?? sources.get(session.id),
    terminalTitle: titles.get(session.id)?.parser.title ?? session.terminalTitle,
  }))
  const liveIds = new Set(result.map(session => session.id))
  for (const id of savedDrafts.keys()) if (!liveIds.has(id)) discardSavedDraft(id)
  for (const id of awaitingPrompt) if (!liveIds.has(id)) awaitingPrompt.delete(id)
  for (const id of titles.keys()) if (!liveIds.has(id)) titles.delete(id)
  if (!activeSession.value) selectedId.value = visibleSessions.value[0]?.id ?? ''
  void syncBackgroundTitles(client, root)
}

async function pollSessions() {
  if (disposed) return
  try {
    if (props.connected && props.root && !busy.value) await syncSessions()
  } catch {
    // Output polling owns connection errors; a transient list failure must not erase tabs.
  } finally {
    if (!disposed) sessionSyncTimer = setTimeout(() => void pollSessions(), 1000)
  }
}

function removeSession(id: string) {
  sessionRevision++
  titles.delete(id)
  discardSavedDraft(id)
  awaitingPrompt.delete(id)
  sessions.value = sessions.value.filter(session => session.id !== id)
  if (selectedId.value === id) selectedId.value = visibleSessions.value[0]?.id ?? ''
}

async function create(kind: TerminalProviderKind) {
  if (busy.value || !props.connected || !props.root || !cliProviderVisible(kind, props.hiddenCliProviderIds)) return
  return act(async () => {
    sessionRevision++
    const session = await props.api.createTerminal(props.root, props.mode === 'terminal' ? 'local' : kind)
    if (disposed) return
    sessionRevision++
    sessions.value = [...sessions.value.filter((entry) => entry.id !== session.id), session]
    if (chatMode.value && !isTerminalOnlyCli(kind)) awaitingPrompt.add(session.id)
    selectedId.value = session.id
    showHistory.value = false
    conversation.value = null
    return session
  })
}

async function write(input: string, submit = false) {
  if (!activeSession.value || !running.value || disposed) return false
  const id = selectedId.value
  const epoch = generation
  const client = props.api
  pendingInputs++
  sending.value = true
  const task = inputQueue.then(async () => {
    if (disposed || epoch !== generation || client !== props.api) return false
    error.value = ''
    try {
      await client.writeTerminal(id, input)
      if (submit) {
        // Interactive CLIs debounce fast paste; a separate Enter commits the prompt.
        await new Promise((resolve) => setTimeout(resolve, 250))
        if (disposed || epoch !== generation || client !== props.api) return false
        await client.writeTerminal(id, '\r')
      }
      return true
    } catch (cause) {
      if (!disposed && epoch === generation) error.value = `输入发送失败：${formatError(cause)}`
      return false
    }
  })
  inputQueue = task
  try { return await task }
  finally { pendingInputs--; sending.value = pendingInputs > 0 }
}

async function sendDraft() {
  if (busy.value || sending.value || openingModels.value || menu.value || !canSend.value
    || !hasMessage.value || !attachmentsReady.value) return
  const source = currentDraft.value
  const original = draft.value
  const skills = [...source.skills]
  const text = skills.length ? formatSkillMessage(skills, original) : original
  const sentAttachments = [...attachments.value]
  function clearSentDraft() {
    if (source.text === original) source.text = ''
    source.skills = source.skills.filter(skill => !skills.includes(skill))
    for (const item of sentAttachments) removeAttachment(item, source.attachments)
  }
  if (effectiveDisplayMode.value === 'chat') {
    const prior = activeSession.value
    const kind = defaultChatProvider.value?.id
    const session = prior ?? (kind && await create(kind))
    if (!session || disposed || selectedId.value !== session.id) return
    const paths = (image: boolean) => sentAttachments.flatMap(item => item.image === image && item.path ? [item.path] : [])
    const message = buildCliMessageWithImages(buildCliMessageWithTextFiles(text, paths(false), '文件'), paths(true))
    sending.value = true
    error.value = ''
    let clientId: string | undefined
    try {
      if (session.providerKind === 'codex' && typeof props.api.codexChatAction === 'function') {
        clientId = createCliMessageId()
        queueCliMessage(session.id, message, clientId, Date.now(), true)
      }
      const waitForPrompt = !prior || awaitingPrompt.has(session.id)
      const result = clientId
        ? await props.api.sendTerminalChat(session.id, message, waitForPrompt, clientId)
        : await props.api.sendTerminalChat(session.id, message, waitForPrompt)
      if (clientId && result.delivery) {
        if (result.delivery.state === 'rejected') {
          removePendingCliMessage(session.id, clientId)
          throw new Error(result.delivery.error)
        }
        noteCodexSubmission(session.id, clientId, result.delivery.state === 'accepted' ? result.delivery.turnId : null)
      } else {
        if (clientId) removePendingCliMessage(session.id, clientId)
        if (!result.ok) throw new Error('CLI 未确认提交，请重试。')
      }
      awaitingPrompt.delete(session.id)
      if (!disposed) clearSentDraft()
    } catch (cause) {
      if (clientId && cause instanceof MobileHostError && [400, 401, 403, 404, 413, 415].includes(cause.status)) {
        removePendingCliMessage(session.id, clientId)
      }
      if (clientId && pendingCliMessages(session.id).some(message => message.id === clientId)) {
        noteCodexSubmission(session.id, clientId)
        if (!disposed) clearSentDraft()
        return
      }
      if (!disposed) error.value = `发送失败：${formatError(cause)}`
    } finally { sending.value = false }
    return
  }
  const value = [text, ...sentAttachments.map(item => `附件：${item.path}`)].filter(Boolean).join('\n')
  const ai = activeSession.value?.providerKind !== 'local'
  const input = ai && /[\r\n]/.test(value)
    ? `\u001b[200~${value.replace(/\r\n/g, '\n')}\u001b[201~`
    : ai ? value : `${value.replace(/\r?\n/g, '\r')}\r`
  if (await write(input, ai)) clearSentDraft()
}

async function openModelPicker() {
  if (openingModels.value || sending.value || !modelPickerSupported.value) return
  openingModels.value = true
  error.value = ''
  try {
    const kind = defaultChatProvider.value?.id
    const session = activeSession.value ?? (kind && await create(kind))
    if (!session || disposed || selectedId.value !== session.id) return
    const epoch = generation
    await props.api.openTerminalModelMenu(session.id)
    if (selectedId.value === session.id && !disposed && !await waitForMenu(() => selectedId.value !== session.id || !!menu.value, 4000)
      && !disposed && epoch === generation) error.value = 'CLI 未显示模型列表，请检查当前会话。'
  } catch (cause) {
    if (!disposed) error.value = `打开模型列表失败：${formatError(cause)}`
  } finally { openingModels.value = false }
}

const turnRunning = computed(() => {
  const runtime = chat.value?.codexRuntime
  const latest = chat.value?.turns.at(-1)
  return runtime && runtime.status !== 'unknown' ? runtime.status === 'running' : latest?.completedAt === null && !latest.interrupted
})
const controlsBusy = computed(() => busy.value || sending.value || openingModels.value)
async function setFast(fast: boolean) {
  if (controlsBusy.value || composerProvider.value !== 'codex') return
  if (turnRunning.value) { error.value = '请在本轮处理结束后切换速度。'; return }
  const id = selectedId.value
  await act(async () => {
    const result = await props.api.codexChatAction(id, { kind: 'settings', fast })
    if (disposed || selectedId.value !== id) return
    if (result?.state !== 'accepted') throw new Error(result?.state === 'rejected' ? result.error : 'Codex 尚未确认速度切换')
    controlsRevision.value++
  })
}
async function interrupt() {
  if (controlsBusy.value || !turnRunning.value || menu.value) return
  const id = selectedId.value
  await act(async () => {
    if (composerProvider.value === 'codex' && props.api.codexChatAction) {
      const result = await props.api.codexChatAction(id, { kind: 'interrupt' })
      if (disposed || id !== selectedId.value) return
      if (result?.state === 'accepted') return
      if (result) throw new Error(result.state === 'rejected' ? result.error : 'Codex 尚未确认中断')
    }
    await write('\u001b')
  })
}
async function selectModel(model: CliChatModelOption, effort?: string) {
  if (turnRunning.value) {
    error.value = '请在本轮处理结束后切换模型。'
    return
  }
  const id = selectedId.value
  if (composerProvider.value === 'codex' && model.nativeNumber === undefined && typeof props.api.codexChatAction === 'function') {
    openingModels.value = true
    try {
      const result = await props.api.codexChatAction(id, { kind: 'settings', model: model.id, effort: effort || model.defaultEffort || undefined })
      if (disposed || id !== selectedId.value) return
      if (result?.state === 'accepted') {
        observedModel.value = model.id
        controlsRevision.value++
        return
      }
      if (result && !(result.state === 'rejected' && result.unsupported)) {
        throw new Error(result.state === 'rejected' ? result.error : 'Codex 尚未确认模型切换')
      }
    } catch (cause) {
      if (!(cause instanceof MobileHostError && cause.status === 404)) {
        if (!disposed && id === selectedId.value) error.value = `切换模型失败：${formatError(cause)}`
        return
      }
    } finally { openingModels.value = false }
  }
  await openModelPicker()
  if (disposed || id !== selectedId.value || !menu.value) return
  const normalize = (value: string) => value.toLowerCase().replace(/[^a-z0-9.]/g, '')
  const index = menu.value.options.findIndex(option => model.nativeNumber !== undefined
    ? option.number === model.nativeNumber
    : [model.id, model.label].some(value => normalize(option.label).replace(/current$/, '') === normalize(value)))
  if (index < 0) { error.value = 'CLI 当前列表中没有该模型，请重试。'; return }
  await selectOption(index)
  if (disposed || id !== selectedId.value || composerProvider.value !== 'codex') return
  const desired = effort || model.defaultEffort
  if (!desired) return
  await waitForMenu(() => selectedId.value !== id || !!menu.value?.options.some(option => reasoningOption(option.label) === desired), 4000)
  if (disposed || id !== selectedId.value) return
  const reasoning = menu.value?.options.findIndex(option => reasoningOption(option.label) === desired) ?? -1
  if (reasoning >= 0) await selectOption(reasoning)
  else error.value = 'CLI 尚未显示所选推理强度，请在原生选项中确认。'
}

const cancelMenuWaits = new Set<() => void>()
function waitForMenu(ready: () => boolean, timeout: number) {
  if (ready()) return Promise.resolve(true)
  return new Promise<boolean>(resolve => {
    const stop = watch([menu, selectedId], () => { if (ready()) finish(true) })
    const timer = setTimeout(() => finish(false), timeout)
    const cancel = () => finish(false)
    cancelMenuWaits.add(cancel)
    function finish(value: boolean) {
      clearTimeout(timer)
      stop()
      cancelMenuWaits.delete(cancel)
      resolve(value)
    }
  })
}

async function openCommands() {
  terminal?.focus()
  if (await write('/')) commandControlsOpen.value = true
}

const keysOpen = computed(() => running.value && (commandControlsOpen.value || keysPinned.value || Boolean(menu.value)))

function arrowKey(direction: 'A' | 'B' | 'C' | 'D') {
  return terminal?.modes?.applicationCursorKeysMode ? `\u001bO${direction}` : `\u001b[${direction}`
}

// Key buttons must not focus xterm: its hidden textarea raises the phone keyboard.
async function commandKey(input: string) {
  if (await write(input)) {
    if (input === '\u001b') commandControlsOpen.value = false
  }
}

let repeatTimer: ReturnType<typeof setTimeout> | undefined
let repeated = false
function startRepeat(input: string) {
  stopRepeat()
  repeated = false
  repeatTimer = setTimeout(function tick() {
    repeated = true
    if (pendingInputs < 2) void write(input)
    repeatTimer = setTimeout(tick, 80)
  }, 350)
}
function stopRepeat() { clearTimeout(repeatTimer); repeatTimer = undefined }
function tapKey(input: string) {
  if (repeated) { repeated = false; return }
  void commandKey(input)
}

function updateMenu() {
  const lines = running.value && renderer ? renderer.screenLines() : []
  const next = detectTerminalMenu(lines)
  if (next && !menu.value) terminal?.textarea?.blur()
  menu.value = next
  if (chatMode.value) observedModel.value = modelFromScreen(lines) ?? observedModel.value
}

async function selectOption(index: number) {
  const current = menu.value
  const option = current?.options[index]
  if (!current || !option || sending.value || selectingMenuOption.value) return
  const delta = index - current.selectedIndex
  const key = arrowKey(delta > 0 ? 'B' : 'A')
  const id = selectedId.value
  const identity = (value: TerminalMenu | null) => value?.options.map(entry => `${entry.number}:${entry.label}`).join('\n')
  const initial = identity(current)
  selectingMenuOption.value = true
  try {
    // One write per key: Ink-based CLIs read a batched chunk as a single keypress.
    for (let step = 0; step < Math.abs(delta); step += 1) {
      const selected = menu.value?.selectedIndex
      if (!await write(key)) return
      if (effectiveDisplayMode.value !== 'chat') continue
      const updated = await waitForMenu(() => selectedId.value !== id || identity(menu.value) !== initial || menu.value?.selectedIndex !== selected, 1200)
      if (disposed || selectedId.value !== id || identity(menu.value) !== initial) return
      if (!updated) { error.value = 'CLI 选项尚未更新，请重试。'; return }
    }
    // Checkbox lists toggle and submit with their own keys; only move there.
    if (!option.checkbox) await write('\r')
  } finally { selectingMenuOption.value = false }
}

function clickTerminal(event: MouseEvent) {
  if (!terminal || !running.value || terminal.hasSelection()) return
  const screen = terminalHost.value?.querySelector('.xterm-screen')?.getBoundingClientRect()
  if (!screen || screen.height <= 0) return
  const row = Math.floor((event.clientY - screen.top) * terminal.rows / screen.height)
  if (row < 0 || row >= terminal.rows) return
  const line = terminal.buffer.active.getLine(terminal.buffer.active.viewportY + row)?.translateToString(true) ?? ''
  const number = menu.value && Number(line.match(/^\s*[›❯>▶▸➤→]?\s*(\d{1,2})[.)]\s/)?.[1])
  const option = number ? menu.value!.options.findIndex(entry => entry.number === number) : -1
  if (option >= 0) {
    terminal.textarea?.blur()
    void selectOption(option)
    return
  }
  const command = line.match(/^\s*(\/[a-zA-Z][\w:-]*)(?:\s|$)/)?.[1]
  if (!command) return
  commandControlsOpen.value = true
  // Complete the tapped menu entry without executing it; keep the CLI editor focused.
  terminal.focus()
  void write(`\u001b[F\u0015${command} `)
}

async function closeSession(id: string) {
  if (busy.value || sending.value || openingModels.value) return
  await act(async () => {
    await props.api.closeTerminal(id)
    removeSession(id)
  })
}

async function loadHistory() {
  if (!props.connected || !props.root || historyLoading.value) return
  historyLoading.value = true
  historyError.value = ''
  historyNow.value = Date.now()
  try {
    const entries = await props.api.listConversations(props.root)
    if (!disposed) history.value = entries
  } catch (cause) {
    if (!disposed) historyError.value = formatError(cause)
  } finally {
    historyLoading.value = false
  }
}
watch(() => props.drawerOpen, open => {
  if (open) void loadHistory()
  else historySearch.value = ''
}, { immediate: true })

function openNoticeSession(session: TerminalSession) {
  // A refresh started during workspace mounting must not replace this selection.
  sessionRevision++
  if (!visibleSessions.value.some(item => item.id === session.id)) sessions.value.push(session)
  selectLive(session.id)
  void nextTick(jumpToLatest)
}
function selectLive(id: string) {
  selectedId.value = id
  showHistory.value = false
  conversation.value = null
  emit('returnChat')
}
async function readHistory(entry: CliNativeConversationSummary) {
  await act(async () => {
    const detail = await props.api.readConversation(props.root, entry.sourcePath)
    if (disposed || (props.launcherTarget && !props.drawerOpen)) return
    conversation.value = detail
    showHistory.value = true
    emit('returnChat')
  })
}

async function resume(entry: CliNativeConversationDetail) {
  if (!entry.nativeSessionId || !cliProviderVisible(entry.providerKind, props.hiddenCliProviderIds)) return
  await act(async () => {
    sessionRevision++
    const session = await props.api.resumeConversation(props.root, entry.providerKind, entry.nativeSessionId!)
    if (disposed) return
    session.nativeConversationId = entry.id
    sessionRevision++
    sessions.value = [...sessions.value.filter((item) => item.id !== session.id), session]
    selectedId.value = session.id
    showHistory.value = false
    conversation.value = null
  })
}

function scheduleFit() {
  clearTimeout(resizeTimer)
  resizeTimer = setTimeout(async () => {
    if (!terminalHost.value?.clientHeight || showHistory.value) return
    if (!terminal || !fit) return
    const view = terminal
    const epoch = generation
    await writeMobileTerminalProjection(view, '')
    if (disposed || epoch !== generation || terminal !== view) return
    const historyY = view.buffer.active.viewportY
    const browsingHistory = historyY < view.buffer.active.baseY
    terminal.options.fontSize = props.fontSize
    const available = fit.proposeDimensions()
    if (!available) return
    // Shrink only below 80 columns; wider screens (landscape, tablets) use every column.
    const displayCols = Math.min(sourceCols, Math.max(80, available.cols))
    terminal.options.fontSize = fittedTerminalFontSize(props.fontSize, available.cols, displayCols)
    // Account for the renderer rounding fractional cell widths to physical pixels.
    const fitted = fit.proposeDimensions()
    if (fitted && fitted.cols < displayCols && terminal.options.fontSize > 3) {
      terminal.options.fontSize = fittedTerminalFontSize(terminal.options.fontSize, fitted.cols, displayCols)
    }
    const viewport = fit.proposeDimensions()
    if (!viewport) return
    const cols = Math.min(displayCols, viewport.cols)
    terminal.resize(cols, viewport.rows)
    renderer?.resizeViewport(viewport.rows, cols)
    if (renderer) await writeMobileTerminalProjection(view, renderer.render(''), renderer.takeHistoryCorrections())
    if (browsingHistory && !disposed && epoch === generation && terminal === view) view.scrollToLine(historyY)
  }, 150)
}

function scheduleFrameFlush() {
  if (!renderer?.hasPendingOutput) {
    clearTimeout(frameTimer)
    frameTimer = undefined
    return
  }
  if (frameTimer !== undefined) return
  const epoch = generation
  frameTimer = setTimeout(() => {
    frameTimer = undefined
    if (disposed || epoch !== generation || !terminal || !renderer) return
    void writeMobileTerminalProjection(terminal, renderer.flushPending(), renderer.takeHistoryCorrections())
    updateMenu()
  }, MOBILE_TERMINAL_FRAME_TIMEOUT_MS)
}

async function poll(id: string, epoch: number) {
  if (disposed || epoch !== generation) return
  let nextDelay = 0
  try {
    const controller = new AbortController()
    outputRequest = controller
    const snapshot = await props.api.terminalBuffer(id, cursor, {
      waitMs: receivedSnapshot ? 1000 : 0, cols: sourceCols, rows: sourceRows, signal: controller.signal,
    })
    if (disposed || epoch !== generation) return
    receivedSnapshot = true
    const titleState = titles.get(id)
    if (titleState) updateTitle(id, titleState, snapshot)
    streamError.value = ''
    const wasRunning = running.value
    running.value = snapshot.running
    if (snapshot.cols && snapshot.rows) {
      if (sourceCols !== snapshot.cols || sourceRows !== snapshot.rows) {
        sourceCols = snapshot.cols
        sourceRows = snapshot.rows
        renderer?.resizeSource(sourceCols, sourceRows)
        scheduleFit()
      }
    } else {
      // Older Hosts do not wait for output; keep their idle polling bounded.
      nextDelay = snapshot.buffer ? 16 : 350
    }
    if (snapshot.reset) { renderer?.reset(); terminalColors.reset() }
    if (terminal && renderer) {
      const output = renderer.render(terminalColors.transform(snapshot.buffer, props.theme))
      await writeMobileTerminalProjection(terminal, output, renderer.takeHistoryCorrections())
      scheduleFrameFlush()
    }
    if (disposed || epoch !== generation) return
    updateMenu()
    cursor = snapshot.endByte
    if (!wasRunning && snapshot.running) scheduleFit()
    if (!snapshot.running) return
  } catch (cause) {
    if (disposed || epoch !== generation) return
    if (cause instanceof MobileHostError && cause.status === 404) {
      running.value = false
      streamError.value = ''
      removeSession(id)
      return
    }
    streamError.value = `连接中断，正在重试：${formatError(cause)}`
  }
  pollTimer = setTimeout(() => void poll(id, epoch), streamError.value ? 2500 : nextDelay)
}

watch([selectedId, () => props.theme, () => props.themeRevision], async () => {
  generation += 1
  outputRequest?.abort()
  const epoch = generation
  const id = selectedId.value
  if (id) {
    const parser = new TerminalTitleParser()
    parser.title = titles.get(id)?.parser.title
    titles.set(id, { parser, cursor: 0 })
  }
  clearTimeout(pollTimer)
  clearTimeout(frameTimer)
  frameTimer = undefined
  cursor = 0
  receivedSnapshot = false
  sourceCols = 120
  sourceRows = 32
  running.value = false
  observedModel.value = ''
  commandControlsOpen.value = false
  menu.value = null
  streamError.value = ''
  if (terminal) await writeMobileTerminalProjection(terminal, MOBILE_TERMINAL_CLEAR)
  if (epoch !== generation || disposed) return
  renderer?.dispose()
  renderer = new MobileTerminalRenderer(sourceCols, sourceRows, terminal?.rows ?? sourceRows, terminal?.cols ?? 80, true)
  terminalColors.reset()
  await nextTick()
  scheduleFit()
  if (id && epoch === generation && !disposed) void poll(id, epoch)
})

watch(() => props.mode, () => {
  selectedId.value = visibleSessions.value[0]?.id ?? ''
  showHistory.value = false
  conversation.value = null
})
watch(showHistory, () => { void nextTick(scheduleFit) })

watch([() => props.fontStyleId, () => props.fontCatalogRevision], () => {
  if (!terminal) return
  terminal.options.fontFamily = currentMonoFontFamily()
  terminal.options.fontWeight = currentMonoFontWeight()
  terminal.refresh(0, terminal.rows - 1)
})

onMounted(async () => {
  terminal = new Terminal({
    cols: 80, rows: sourceRows,
    fontSize: props.fontSize, fontFamily: currentMonoFontFamily(), fontWeight: currentMonoFontWeight(),
    theme: buildTerminalTheme(props.theme), scrollback: 4000, cursorBlink: false,
    minimumContrastRatio: 4.5,
    disableStdin: false, convertEol: false,
  })
  fit = new FitAddon()
  terminal.loadAddon(fit)
  terminal.open(terminalHost.value!)
  terminal.onData(input => {
    if (input === '/') commandControlsOpen.value = true
    void write(input)
  })
  observer = new ResizeObserver(scheduleFit)
  observer.observe(terminalHost.value!)
  scheduleFit()
  if (!props.connected || !props.root) return
  await refresh()
  if (!disposed) sessionSyncTimer = setTimeout(() => void pollSessions(), 1000)
  try {
    providers.value = await props.api.listProviders()
    if (!availableProviders.value.some((entry) => entry.providerKind === provider.value)) {
      provider.value = availableProviders.value[0]?.providerKind ?? 'codex'
    }
  } catch (cause) { error.value = formatError(cause) }
})

watch(() => [props.fontSize, props.theme, props.themeRevision], () => {
  if (terminal) { terminal.options.fontSize = props.fontSize; terminal.options.theme = buildTerminalTheme(props.theme); scheduleFit() }
})

onBeforeUnmount(() => {
  disposed = true
  outputRequest?.abort()
  for (const request of titleRequests.values()) request.abort()
  generation += 1
  clearTimeout(pollTimer)
  clearTimeout(resizeTimer)
  observer?.disconnect()
  clearTimeout(sessionSyncTimer)
  chatGeneration++
  clearTimeout(chatTimer)
  clearTimeout(frameTimer)
  cancelMenuWaits.forEach(cancel => cancel())
  attachments.value.forEach(releaseAttachment)
  for (const id of savedDrafts.keys()) discardSavedDraft(id)
  stopRepeat()
  renderer?.dispose()
  terminal?.dispose()
})
defineExpose({ refresh, loadHistory, openNoticeSession })
</script>

<template>
  <section class="mobile-sessions" :data-session-id="selectedId">
    <header class="mobile-chat-header">
      <button type="button" class="mobile-icon-button" aria-label="打开会话列表" :aria-expanded="drawerOpen" @click="emit('openSessions')"><Menu :size="21" /></button>
      <button v-if="showHistory" class="mobile-text-button" type="button" @click="selectLive(selectedId)">返回会话</button>
      <button v-if="chatMode" type="button" class="mobile-icon-button mobile-new-chat" aria-label="新建聊天" aria-haspopup="dialog" :disabled="controlsBusy" @click="startChat">
        <MessageCirclePlus :size="21" />
      </button>
    </header>
    <div v-if="error || streamError" class="mobile-error" role="alert">{{ error || streamError }}</div>
    <Teleport defer to="#mobile-cli-launchers" :disabled="!launcherTarget">
      <div class="mobile-conversation-tools">
        <label class="mobile-search">
          <Search :size="16" />
          <input v-model="historySearch" type="search" aria-label="搜索历史对话" placeholder="搜索对话…" />
        </label>
        <button class="mobile-icon-button" type="button" aria-label="刷新会话" :disabled="!connected || !root || controlsBusy || historyLoading" @click="refresh(); loadHistory()"><RefreshCw :size="16" /></button>
      </div>
      <div v-if="!chatMode" class="mobile-session-toolbar mobile-cli-launchers" aria-label="CLI 工具">
        <button v-for="entry in visibleCliProviders" :key="entry.id" class="mobile-text-button" type="button"
          :disabled="busy || !cliProviderVisible(entry.id, hiddenCliProviderIds) || (connected && (!root || !availableProviders.some(p => p.providerKind === entry.id)))"
          :title="entry.name" @click="launch(entry.id)">
          <CliProviderIcon :provider="entry.id" :size="15" />{{ entry.shortName }}
        </button>
      </div>
      <div class="mobile-conversation-list">
        <div v-if="error || historyError" class="mobile-error" role="alert">{{ error || historyError }}</div>
        <template v-if="matches.sessions.length">
          <div class="mobile-session-group">当前会话</div>
          <div ref="tabList" class="mobile-session-tabs" role="tablist" aria-orientation="vertical" aria-label="会话列表">
            <div
              v-for="session in matches.sessions"
              :key="session.id"
              class="mobile-session-tab"
              :class="{ active: !showHistory && session.id === selectedId }"
            >
              <button type="button" role="tab" class="mobile-session-tab-select" :aria-selected="!showHistory && session.id === selectedId" :aria-label="terminalSessionTitle(session)" :title="terminalSessionTitle(session)" @mouseenter="startTitleScroll" @mouseleave="stopTitleScroll" @click="selectLive(session.id)">
                <CliProviderIcon v-if="session.providerKind !== 'local'" :provider="session.providerKind" :size="14" class="mobile-session-tab-icon" />
                <span class="mobile-session-tab-label"><span>{{ terminalSessionTitle(session) }}</span></span>
              </button>
              <button
                type="button"
                class="mobile-session-tab-close"
                :aria-label="`关闭 ${terminalSessionTitle(session)}`"
                :disabled="busy || sending || openingModels"
                @click.stop="closeSession(session.id)"
              >
                <X :size="15" />
              </button>
            </div>
          </div>
        </template>
        <template v-for="group in historyGroups" :key="group.label">
          <div class="mobile-session-group">{{ group.label }}</div>
          <button v-for="entry in group.rows" :key="entry.sourcePath" class="mobile-history-row" :disabled="busy"
            :aria-current="conversation?.sourcePath === entry.sourcePath ? 'true' : undefined" @click="readHistory(entry)">
            {{ entry.title || entry.summary || cliProviderLabel(entry.providerKind) }}
          </button>
        </template>
        <p v-if="historyLoading" class="mobile-empty" role="status">正在读取历史对话…</p>
        <p v-else-if="connected && root && !historyError && !matches.sessions.length && !matches.conversations.length" class="mobile-empty">{{ historySearch.trim() ? '没有匹配的对话' : '暂无对话' }}</p>
      </div>
    </Teleport>
    <div v-if="showHistory" class="mobile-history">
      <template v-if="conversation">
        <div class="mobile-session-toolbar">
          <button class="mobile-text-button" :disabled="busy || !conversation.resumeSupported || !conversation.nativeSessionId || !cliProviderVisible(conversation.providerKind, hiddenCliProviderIds)" @click="resume(conversation)">继续对话</button>
        </div>
        <article v-for="message in historyMessages" :key="message.id" class="mobile-chat-message">
          <strong class="mobile-chat-provider"><CliProviderIcon v-if="message.role !== 'user'" :provider="conversation.providerKind" :size="14" />{{ message.role === 'user' ? '你' : cliProviderLabel(conversation.providerKind) }}</strong>
          <CliChatAsyncReply v-if="message.replies" :replies="message.replies" :cwd="root" :resolve-path="resolveChatPath" @click="openChatLink" />
          <pre v-else-if="message.role === 'user'" class="chat-user-bubble">{{ message.content }}</pre>
          <CliChatContent v-else class="markdown-body" :cwd="root" :text="message.content" format="markdown" :resolve-path="resolveChatPath" @click="openChatLink" />
        </article>
        <p v-if="!conversation.messages.length" class="mobile-empty">此记录没有可显示的消息。</p>
      </template>
    </div>
    <div v-if="!showHistory && effectiveDisplayMode === 'chat'" ref="chatScroller" class="mobile-chat-scroll" aria-label="聊天记录" @scroll="trackScroll" @click="openChatLink">
      <p v-if="chatError" class="mobile-error" role="alert">{{ chatError }}</p>
      <p v-else-if="activeSession && !chat?.turns.length" class="mobile-empty">等待对话内容</p>
      <article v-for="turn in chatTurns" :key="turn.id" class="mobile-chat-turn">
        <CliChatAsyncReply v-if="turn.replies" :replies="turn.replies" :cwd="activeSession?.cwd || root" :resolve-path="resolveChatPath" />
        <div v-else-if="turn.prompt" class="mobile-chat-prompt chat-user-bubble">{{ turn.prompt }}</div>
        <template v-for="(group, position) in turn.groups" :key="position">
          <CliChatAsyncReply v-if="group[0]?.replies" :replies="group[0].replies" :cwd="activeSession?.cwd || root" :resolve-path="resolveChatPath" />
          <details v-else class="mobile-chat-steps">
            <summary>执行详情（{{ group.length }}）</summary>
            <div v-for="(step, index) in group" :key="index" class="mobile-chat-step">
              <CliChatContent v-if="step.kind === 'text' || step.kind === 'user'" class="markdown-body" :cwd="activeSession?.cwd || root" :text="step.detail" format="markdown" :resolve-path="resolveChatPath" :streaming="turn.completedAt === null" />
              <CliChatStepView v-else :step="step" :cwd="root" :load-content="loadChatContent" />
            </div>
          </details>
        </template>
        <div v-if="turn.answer && activeSession" class="mobile-chat-answer">
          <strong class="mobile-chat-provider"><CliProviderIcon :provider="activeSession.providerKind" :size="14" />{{ cliProviderLabel(activeSession.providerKind) }}</strong>
          <CliChatContent class="markdown-body" :cwd="activeSession.cwd || root" :text="turn.answer" format="markdown" :resolve-path="resolveChatPath" :streaming="turn.completedAt === null" />
        </div>
        <p v-else-if="turn.interrupted" class="mobile-empty">本轮已中断</p>
        <p v-else-if="turn.completedAt === null" class="mobile-empty">正在处理…</p>
      </article>
      <article v-for="message in pendingChat" :key="message.id" class="mobile-chat-turn">
        <div class="mobile-chat-prompt chat-user-bubble">{{ message.text }}</div>
        <p class="mobile-empty">{{ message.endedBeforeReceipt ? '该轮已结束，尚无消息入轮记录。' : message.turnId ? 'Codex 已受理，等待消息入轮。' : message.uncertain ? '暂未确认 CLI 接收，仍在核对。' : '等待 CLI 接收消息' }}</p>
      </article>
    </div>
    <div v-if="!showHistory && effectiveDisplayMode === 'chat' && awayFromBottom" class="mobile-chat-jump">
      <button type="button" class="mobile-icon-button" aria-label="回到最新消息" @click="jumpToLatest"><ArrowDown :size="17" /></button>
    </div>
    <div v-show="!showHistory && effectiveDisplayMode === 'work'" class="mobile-terminal-area">
      <div v-if="!activeSession && effectiveDisplayMode === 'work'" class="mobile-terminal-empty">
        <div class="terminal-empty-card">
          <strong>暂无 CLI 会话</strong>
          <p>{{ !connected ? '连接电脑后开始 CLI 会话。' : !root ? '从资源管理器选择工作区后开始 CLI 会话。' : '创建 CLI 会话后即可发送消息。' }}</p>
          <div class="mobile-empty-launchers">
            <button v-for="entry in visibleCliProviders" :key="entry.id" class="mobile-text-button" type="button"
              :disabled="busy || (connected && (!root || !availableProviders.some(p => p.providerKind === entry.id)))"
              :title="entry.name" @click="launch(entry.id)"><CliProviderIcon :provider="entry.id" :size="15" />{{ entry.shortName }}</button>
          </div>
        </div>
      </div>
      <div ref="terminalHost" class="mobile-terminal" :class="{ 'is-empty': !activeSession }" aria-label="会话输出" @click="clickTerminal" />
    </div>
    <dialog ref="providerPicker" class="mobile-workspace-dialog mobile-provider-dialog" aria-label="选择供应商" @close="providerPickerOpen = false" @click="event => { if (event.target === providerPicker) providerPickerOpen = false }">
      <header class="mobile-topbar"><strong class="mobile-title">新建聊天</strong><button class="mobile-icon-button" type="button" aria-label="关闭供应商选择" @click="providerPickerOpen = false"><X :size="18" /></button></header>
      <div class="mobile-workspace-options">
        <p v-if="!chatProviders.length" class="mobile-empty">没有可用的聊天供应商，请检查电脑端 CLI 和供应商设置。</p>
        <button v-for="entry in chatProviders" :key="entry.id" class="mobile-project-row" type="button" :aria-current="composerProvider === entry.id ? 'true' : undefined" :disabled="!connected || !root || busy || sending" @click="chooseProvider(entry.id)"><CliProviderIcon :provider="entry.id" :size="18" /><span>{{ entry.name }}</span></button></div>
    </dialog>
    <MobileCompletions v-if="completionQuery !== null" :key="selectedId" :api="api" :root="root"
      :query="completionQuery" :skills="currentDraft.skills" @apply="applyCompletion" @close="completionDismissed = true" />
    <form v-if="!showHistory" class="mobile-session-input" :class="{ 'mobile-chat-composer': effectiveDisplayMode === 'chat' }" @submit.prevent="sendDraft">
      <CliChatComposer ref="composer" v-model="draft" class="mobile-compose-row"
        :placeholder="effectiveDisplayMode === 'chat' && composerProvider ? '向 ' + cliProviderShortLabel(composerProvider) + ' 发送消息' : '输入消息或使用语音输入'"
        :interruptible="effectiveDisplayMode === 'chat' && turnRunning && !hasMessage && !menu"
        :interrupt-disabled="controlsBusy || !running"
        :send-disabled="!canSend || controlsBusy || !!menu || !attachmentsReady || !hasMessage"
        send-title="发送" interrupt-title="中断" @keydown="composerKeydown" @send="sendDraft" @interrupt="interrupt">
        <template #before>
          <SkillInvocationList :skills="currentDraft.skills" @remove="currentDraft.skills.splice($event, 1)" />
          <div v-if="attachmentPanelOpen" class="mobile-attachment-actions" aria-label="附件来源">
            <button class="mobile-icon-button" type="button" aria-label="拍照" title="拍照" @click="cameraInput?.click()"><Camera :size="16" /></button>
            <button class="mobile-icon-button" type="button" aria-label="相册" title="相册" @click="albumInput?.click()"><ImageIcon :size="16" /></button>
            <button class="mobile-icon-button" type="button" aria-label="文件" title="文件" @click="fileInput?.click()"><File :size="16" /></button>
          </div>
          <div v-if="attachments.length" class="cli-image-attachments mobile-attachment-list" aria-label="待发送附件">
            <div v-for="item in attachments" :key="item.id" class="cli-image-chip" :title="item.file.name">
              <button class="cli-image-preview" type="button" :aria-label="`查看附件：${item.file.name}`" :disabled="!item.path" @click="item.path && emit('openFile', { kind: 'file', path: item.path })">
                <img v-if="item.preview" :src="item.preview" :alt="item.file.name" class="cli-image-thumb" />
                <component :is="fileIconComponents[fileIconTone(item.file.name)]" v-else :size="22" class="tree-kind-icon" :class="fileIconTone(item.file.name)" />
                <span class="cli-attachment-details">
                  <span class="cli-attachment-name">{{ item.file.name }}</span>
                  <span class="cli-attachment-meta">{{ item.file.name.match(/\.([^./]+)$/)?.[1]?.toUpperCase() || '文件' }} · {{ formatAttachmentSize(item.file.size) }}<template v-if="item.state !== 'ready'"> · {{ item.state === 'uploading' ? '上传中…' : item.error }}</template></span>
                </span>
              </button>
              <button v-if="item.state === 'error'" class="cli-image-remove" type="button" aria-label="重试上传" :disabled="sending" @click="queueUpload(item)"><RefreshCw :size="12" /></button>
              <button class="cli-image-remove" type="button" aria-label="移除附件" :disabled="sending" @click="removeAttachment(item)"><X :size="12" /></button>
            </div>
          </div>
        </template>
        <template #status><div v-if="voiceStatusMessage" class="mobile-voice-status" role="status">{{ voiceStatusMessage }}</div></template>
        <button class="mobile-icon-button" type="button" aria-label="添加附件" title="添加附件" :aria-expanded="attachmentPanelOpen" :disabled="sending" @click="toggleAttachments"><Plus :size="20" /></button>
        <template v-if="effectiveDisplayMode === 'chat'">
          <button v-if="!activeSession" type="button" class="mobile-compose-provider" aria-label="选择供应商" aria-haspopup="dialog" :aria-expanded="providerPickerOpen" :disabled="!connected || !root || !chatProviders.length || busy || sending || openingModels" @click="providerPickerOpen = true">
            <CliProviderIcon v-if="composerProvider" :provider="composerProvider" :size="14" />
            <span>{{ composerProvider ? cliProviderShortLabel(composerProvider) : '供应商' }}</span><ChevronDown :size="12" />
          </button>
          <CliChatControlsView v-if="activeSession && api.terminalControls" touch-menu class="mobile-compose-model" :session-id="activeSession.id" :refresh-key="controlsRevision" :visible="chatMode" :label="modelLabel" :busy="controlsBusy" :learned-models="[]" :provider-kind="composerProvider" :read-controls="id => api.terminalControls(id)" :model-only="!api.codexChatAction && composerProvider === 'codex'" @fast="setFast" @fallback="openModelPicker" @select="selectModel" />
          <button v-else class="mobile-text-button mobile-compose-model" type="button" aria-label="选择模型" :title="modelPickerSupported ? modelLabel : '当前 CLI 未提供手机模型列表'" :aria-expanded="!!menu && effectiveDisplayMode === 'chat'" :disabled="!root || !modelPickerSupported || busy || sending || openingModels || !!menu" @click="openModelPicker">
            <span>{{ openingModels ? '加载模型…' : modelLabel }}</span><ChevronDown :size="12" />
          </button>
        </template>
        <template v-else>
          <button class="mobile-icon-button" type="button" aria-label="唤起指令" title="打开 CLI 指令菜单" :aria-expanded="commandControlsOpen" :disabled="!running || sending || commandControlsOpen" @click="openCommands"><Slash :size="19" /></button>
          <button class="mobile-icon-button" type="button" aria-label="按键栏" title="显示方向键、Esc、Tab 等按键" :aria-expanded="keysOpen" :disabled="!running" @click="keysPinned = !keysPinned"><Keyboard :size="19" /></button>
        </template>
        <button class="mobile-icon-button" type="button" :aria-label="voiceButtonTitle" :title="voiceButtonTitle" :aria-pressed="isVoiceListening" :disabled="!voiceInputAvailable" @click="toggleVoiceInput"><MicOff v-if="isVoiceListening" :size="19" /><Mic v-else :size="19" /></button>
      </CliChatComposer>
      <div v-if="menu" class="mobile-menu-options" role="listbox" aria-label="CLI 选项">
        <button v-for="(option, index) in menu.options" :key="option.number" class="mobile-menu-option" type="button" role="option"
          :aria-selected="index === menu.selectedIndex" :disabled="sending || selectingMenuOption" @click="selectOption(index)">
          <span class="mobile-menu-option-number">{{ option.number }}</span>
          <span class="mobile-menu-option-text"><strong>{{ option.label }}</strong><small v-if="option.detail">{{ option.detail }}</small></span>
        </button>
      </div>
      <div v-if="keysOpen" class="mobile-command-controls" aria-label="CLI 按键">
        <button v-for="key in ([['↑', 'A', '上移'], ['↓', 'B', '下移'], ['←', 'D', '左移'], ['→', 'C', '右移']] as const)" :key="key[1]"
          class="mobile-text-button" type="button" :aria-label="key[2]"
          @pointerdown="startRepeat(arrowKey(key[1]))" @pointerup="stopRepeat" @pointerleave="stopRepeat" @pointercancel="stopRepeat"
          @contextmenu.prevent @click="tapKey(arrowKey(key[1]))">{{ key[0] }}</button>
        <button class="mobile-text-button" type="button" :disabled="sending" @click="commandKey('\r')">确认</button>
        <button class="mobile-text-button" type="button" :disabled="sending" @click="commandKey('\u001b')">退出</button>
        <button class="mobile-text-button" type="button" :disabled="sending" @click="commandKey(' ')">空格</button>
        <button class="mobile-text-button" type="button" :disabled="sending" @click="commandKey('\t')">Tab</button>
      </div>
      <input ref="cameraInput" type="file" accept="image/*" capture="environment" hidden aria-label="拍照上传" @change="selectAttachments" />
      <input ref="albumInput" type="file" accept="image/*" multiple hidden aria-label="选择相册照片" @change="selectAttachments" />
      <input ref="fileInput" type="file" multiple hidden aria-label="选择文件" @change="selectAttachments" />
    </form>
  </section>
</template>
