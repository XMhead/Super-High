<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowReactive, shallowRef, useId, watch } from 'vue'
import { ArrowDown, Check, ChevronRight, Folder, Mic, MicOff, Trash2, X } from 'lucide-vue-next'

import CliProviderIcon from './icons/CliProviderIcon.vue'
import CliChatAgents from './CliChatAgents.vue'
import CliSubagentPane from './CliSubagentPane.vue'
import CliChatChanges from './CliChatChanges.vue'
import CliChatTurnView from './CliChatTurn.vue'
import CliChatUserMessage from './CliChatUserMessage.vue'
import CliChatComposer from './CliChatComposer.vue'
import CliChatControls from './CliChatControls.vue'
import CliAttachmentPicker from './CliAttachmentPicker.vue'
import CliDraftAttachments from './CliDraftAttachments.vue'
import CliSessionQuestions from './CliSessionQuestions.vue'
import CliPlanProposal from './CliPlanProposal.vue'
import { cliProviderLabel } from '@/lib/cliProviders'
import { conversationColor } from '@/lib/cliCompletion'
import { fileLinkArguments, targetFromAnchor } from '@/lib/linkTargets'
import { cleanCliChatText, concreteModelOption, modelFromCommandOutput, modelFromMenuOption, modelFromScreen, modelOptionLabel, modelWithReasoning, reasoningOption } from '@/lib/cliChatText'
import { backend, isTauri, type CliChatAgent, type CliChatModelOption, type CliChatPendingSettings, type CliChatTranscript, type CliChatTurn } from '@/lib/tauri'
import { detectTerminalMenu, hasNativeTerminalPanel, hasTerminalQuestionForm, terminalChatActivity, terminalQuestionQueue, type TerminalScreenLine } from '@/lib/terminalMenu'
import { useWorkspaceStore } from '@/stores/workspace'
import { useSideChats } from '@/stores/sideChats'
import { sideChatCommand } from '@/lib/cliSideChat'
import type { CliChatDetail, CliNativeConversationSummary, TerminalSession } from '@/types'
import { claudeContextFromOutput } from '@/lib/cliChatUsage'
import { cachedChatModels, rememberChatModels } from '@/lib/cliChatModelCache'
import { buildCliMessageWithTextFiles, pastedTextStamp, shouldExportPastedText, type CliTextAttachment } from '@/lib/cliTextPaste'
import { buildCliMessageWithImages, clipboardEventHasImages, extractPastedImagesFromClipboardEvent, type CliImageAttachment } from '@/lib/cliImagePaste'
import { appendCliAttachments } from '@/lib/cliAttachments'
import { readTerminalDraft, saveTerminalDraft } from '@/lib/terminalDraftStorage'
import { chatAgentsByTurn, chatDetailOptions, chatOutlineLabel, chatTurnHasChanges, cleanChatTurn } from '@/lib/cliChatPresentation'
import ConversationOutline from './ConversationOutline.vue'
import { appendVoiceText, useVoiceInput } from '@/lib/voiceInput'
import type { CliChatContentRef } from '@/lib/tauri'
import { CLI_MESSAGE_RECEIPT_TIMEOUT_MS, confirmCliMessages, pendingCliMessages } from '@/lib/cliChatDelivery'
import { useChatVirtualList } from '@/lib/chatVirtualList'

const props = withDefaults(defineProps<{
  session: TerminalSession
  screenLines?: () => TerminalScreenLine[]
  /** Bumped after every xterm write so menu detection follows the real CLI screen. */
  screenRevision?: number
  visible?: boolean
  sharedComposer?: boolean
  submitDraft?: () => Promise<string | undefined>
  canSend?: boolean
  confirmCompletion?: () => boolean
  /** Reading and drafting never resume a native session; only submission does. */
  history?: CliNativeConversationSummary
  submitHistory?: (text: string, options?: { preserveDraft?: boolean }) => Promise<boolean>
}>(), { visible: true })
const emit = defineEmits<{ 'draft-keydown': [event: KeyboardEvent]; 'draft-paste': [event: ClipboardEvent] }>()
const draft = defineModel<string>('draft', { default: '' })
const historySettings = defineModel<CliChatPendingSettings>('historySettings', { default: () => ({}) })
const sides = useSideChats()

const attachmentKey = computed(() => props.sharedComposer ? null : props.history ? `history:${props.history.id}` : props.session.id)
const images = ref<CliImageAttachment[]>([])
const files = ref<CliTextAttachment[]>([])
const savingAttachments = ref(false)
const hasLocalDraft = computed(() => !!draft.value.trim() || !!images.value.length || !!files.value.length)
watch(attachmentKey, key => {
  const saved = key ? readTerminalDraft(key) : null
  images.value = saved?.images.map(item => ({ ...item, previewUrl: '' })) ?? []
  files.value = saved?.files ?? []
}, { immediate: true })
function saveAttachments(key: string, nextImages: CliImageAttachment[], nextFiles: CliTextAttachment[]) {
  saveTerminalDraft(key, { images: nextImages.map(({ id, path, fileName }) => ({ id, path, fileName })), files: nextFiles })
  if (!disposed && attachmentKey.value === key) { images.value = nextImages; files.value = nextFiles }
}
function attachFiles(paths: string[]) {
  const key = attachmentKey.value
  if (!key) return
  const next = appendCliAttachments(paths, images.value, files.value)
  try { saveAttachments(key, next.images, next.files) }
  catch (error) { store.showErrorMessage(`附件草稿保存失败：${String(error)}`) }
  void nextTick(() => input.value?.focus())
}
function removeAttachment(id: string, image: boolean) {
  const key = attachmentKey.value
  if (!key) return
  try { saveAttachments(key, images.value.filter(item => !image || item.id !== id), files.value.filter(item => image || item.id !== id)) }
  catch (error) { store.showErrorMessage(`附件草稿保存失败：${String(error)}`) }
}
async function pasteAttachments(event: ClipboardEvent) {
  if (props.sharedComposer) { emit('draft-paste', event); return }
  const key = attachmentKey.value
  if (!key || savingAttachments.value || submitting.value) return
  const data = event.clipboardData
  const hasImages = clipboardEventHasImages(event)
  const hasFiles = !!data && ((data.files?.length ?? 0) > 0 || Array.from(data.types ?? []).some(type => type.toLowerCase() === 'files'))
  const text = data?.getData?.('text/plain') ?? ''
  if (!hasImages && !hasFiles && !shouldExportPastedText(text)) return
  event.preventDefault()
  const cwd = props.history?.cwd || props.session.cwd
  savingAttachments.value = true
  try {
    const paths: string[] = []
    const errors: string[] = []
    if (hasImages) {
      for (const candidate of await extractPastedImagesFromClipboardEvent(event)) {
        try { paths.push(await backend.savePastedImage(cwd, candidate.dataUrl, candidate.preferredName)) }
        catch (error) { errors.push(String(error)) }
      }
    } else if (hasFiles) paths.push(...await backend.readFilesFromClipboard())
    else paths.push((await backend.savePastedText(cwd, pastedTextStamp(), text)).path)
    const saved = readTerminalDraft(key)
    const next = appendCliAttachments(paths, saved.images.map(item => ({ ...item, previewUrl: '' })), saved.files)
    saveAttachments(key, next.images, next.files)
    if (errors.length) store.showErrorMessage(`有 ${errors.length} 个附件保存失败：${errors[0]}`)
  } catch (error) { store.showErrorMessage(`添加附件失败：${String(error)}`) }
  finally { savingAttachments.value = false }
}

const store = useWorkspaceStore()
const isHidden = () => props.visible === false
// End + Ctrl+U clears the CLI's single-line editor before chat mode writes into it.
const CLEAR_LINE = '\u001b[F\u0015'
// Poll quickly only while a turn can still change; idle sessions keep the slower rate.
const POLL_MS = 1000
const ACTIVE_POLL_MS = 300

const transcript = ref<CliChatTranscript | null>(null)
const loadError = ref('')
const sendError = ref('')
const submitting = ref(false)
const openingQuestions = ref(false)
const hasInlineQuestions = ref(false)
const composer = ref<InstanceType<typeof CliChatComposer> | null>(null)
const input = computed(() => composer.value?.input ?? null)
const controls = ref<{ openPicker: () => Promise<void> } | null>(null)
async function openModelPicker() { await controls.value?.openPicker() }
defineExpose({ input, openModelPicker, setFast, applySettings })
const root = ref<HTMLElement | null>(null)
const scroller = ref<HTMLElement | null>(null)
const documentHidden = ref(document.hidden)
// The parent owns which session is visible. IntersectionObserver can report this
// absolute overlay as hidden during layout/mode changes and leave a visible chat
// with its polling and clock paused; it must not be a second visibility owner.
const uiVisible = computed(() => props.visible !== false && !documentHidden.value && !store.settingsOpen)
const pending = computed(() => pendingCliMessages(props.session.id))
const readerMode = computed(() => store.settings.cliChatDetail)
const atBottom = ref(true)
const modelRequested = ref(false)
const selectingModel = ref(false)
const refreshingContext = ref(false)
const switchingFast = ref(false)
const controlsRevision = ref(0)
const learnedModels = ref<CliChatModelOption[]>(cachedChatModels(props.session.id))
const now = ref(Date.now())
let pollTimer: number | undefined
let clockTimer: number | undefined
let modelTimer: number | undefined
let modelAttemptAt = 0
let disposed = false
let menuTask: Promise<unknown> | undefined
const settled = ref(new Map<string, { at: number; interrupted: boolean }>())
let idleTurn = ''
let idlePolls = 0
let revision: string | null = null
let versions: Record<string, string> = {}
const historyLimit = ref(40)
const hasMoreHistory = ref(false)
let loadingHistory = false
let generation = 0
let request = 0
let readingPages = 0
let refreshRequested = false
let unlistenChat: (() => void) | undefined
let chatFrame: number | undefined
let stickToBottom = true
let resizeObserver: ResizeObserver | undefined
const loaded = ref(false)
// xterm can repaint many times per frame; menu detection only needs the latest frame.
const screenTick = ref(props.screenRevision ?? 0)
const nativeUi = ref<{ revision: number; lines: TerminalScreenLine[] }>({ revision: 0, lines: [] })
let uiTimer: ReturnType<typeof setTimeout> | undefined
let uiRequest = 0
let uiReading = false
let screenFrame: number | undefined
watch(() => props.screenRevision, () => {
  if (screenFrame !== undefined) return
  screenFrame = window.requestAnimationFrame(() => { screenFrame = undefined; screenTick.value = props.screenRevision ?? 0 })
})

const providerName = computed(() => cliProviderLabel(props.session.providerKind))
const composerDirectory = computed(() => props.history?.cwd || props.session.cwd || store.workspace?.rootPath || '')
const conversationSource = computed(() => props.history?.sourcePath ?? transcript.value?.source)
const composerDirectoryName = computed(() => composerDirectory.value.replace(/[\\/]+$/, '').split(/[\\/]/).at(-1) || composerDirectory.value)
const directoryCopied = ref(false)
let directoryCopyTimer: number | undefined
async function copyComposerDirectory() {
  try {
    await navigator.clipboard.writeText(composerDirectory.value)
    directoryCopied.value = true
    window.clearTimeout(directoryCopyTimer)
    directoryCopyTimer = window.setTimeout(() => { directoryCopied.value = false }, 1200)
  } catch (error) { store.showErrorMessage(`复制工作区路径失败：${String(error)}`) }
}
function clearLocalDraft() {
  const key = attachmentKey.value
  if (!key) return
  try { saveAttachments(key, [], []); draft.value = '' }
  catch (error) { store.showErrorMessage(`清空输入失败：${String(error)}`) }
  void nextTick(() => input.value?.focus())
}
const { isVoiceListening, voiceButtonTitle, voiceInputAvailable, voiceInputState, voiceStatusMessage, toggleVoiceInput } = useVoiceInput({
  focusInput: () => { input.value?.focus() },
  appendText: text => { draft.value = appendVoiceText(draft.value, text) },
})
const accent = computed(() => conversationColor(props.session.nativeConversationId || props.session.id))
const cleanTurns = new WeakMap<CliChatTurn, { settled: unknown; codex: boolean; turn: CliChatTurn | null }>()
const nativeContext = computed(() => {
  const last = transcript.value?.turns.at(-1)
  return props.session.providerKind === 'claude' && last?.prompt.trim() === '/context' ? claudeContextFromOutput(last.answer) : null
})
const turns = computed(() => (transcript.value?.turns ?? []).filter(turn => !(turn.prompt.trim() === '/context' && claudeContextFromOutput(turn.answer))).flatMap(turn => {
  const state = settled.value.get(turn.id)
  const codex = props.session.providerKind === 'codex'
  const cached = cleanTurns.get(turn)
  if (cached && cached.settled === state && cached.codex === codex) return cached.turn ?? []
  const cleaned = cleanChatTurn(state && turn.completedAt === null
    ? { ...turn, completedAt: state.at, interrupted: state.interrupted }
    : turn, codex)
  cleanTurns.set(turn, { settled: state, codex, turn: cleaned })
  return cleaned ?? []
}))
const lastTurn = computed(() => turns.value.at(-1))
const visibleTurns = computed(() => readerMode.value === 'changes' ? turns.value.filter(chatTurnHasChanges) : turns.value)
const outlineEntries = computed(() => visibleTurns.value.map(turn => ({ id: turn.id, label: chatOutlineLabel(turn) })))
const virtual = useChatVirtualList(visibleTurns, scroller, () => stickToBottom)
const turnList = virtual.list
const virtualRows = virtual.rows
watch(() => `${props.session.id}\0${readerMode.value}`, virtual.reset)
async function jumpToTurn(id: string) {
  stickToBottom = false
  atBottom.value = false
  if (![...(scroller.value?.querySelectorAll<HTMLElement>('[data-turn-id]') ?? [])].some(element => element.dataset.turnId === id)) await virtual.ensureVisible(id)
  const element = [...(scroller.value?.querySelectorAll<HTMLElement>('[data-turn-id]') ?? [])].find(element => element.dataset.turnId === id)
  element?.scrollIntoView({ block: 'start', behavior: 'auto' })
}
async function loadStepContent(reference: CliChatContentRef, offset: number) {
  const source = conversationSource.value
  if (!source) throw new Error('原生日志路径不可用，请刷新会话')
  return backend.readCliChatContent(props.session.cwd, source, reference, offset, props.history ? undefined : props.session.id)
}
const running = computed(() => {
  if (props.history) return false
  if (submitting.value || pending.value.some(message => !message.uncertain)) return true
  const runtime = transcript.value?.codexRuntime
  return runtime && runtime.status !== 'unknown' ? runtime.status === 'running' : lastTurn.value?.completedAt === null
})
const canResend = computed(() => !props.history || !!(props.history.resumeSupported && props.submitHistory))
const resendDisabled = computed(() => submitting.value || savingAttachments.value || switchingFast.value || nativePanel.value || !uiVisible.value)
const selectedModel = ref('')
const selectedEffort = ref('')
const observedModel = ref('')
const modelLabel = computed(() => {
  const model = selectedModel.value || observedModel.value || concreteModelOption(transcript.value?.model ?? '')
  return model ? modelWithReasoning(model, selectedEffort.value) : '选择模型'
})
const screen = computed(() => {
  void screenTick.value
  return props.screenLines ? props.screenLines() : nativeUi.value.lines
})
const screenVersion = computed(() => props.screenLines ? props.screenRevision ?? 0 : nativeUi.value.revision)
async function refreshNativeUi() {
  clearTimeout(uiTimer)
  if (props.history || props.screenLines || !uiVisible.value || disposed || uiReading || typeof backend.readCliChatUi !== 'function') return
  const ticket = ++uiRequest
  const sessionId = props.session.id
  uiReading = true
  try {
    const snapshot = await backend.readCliChatUi(sessionId)
    if (snapshot && !disposed && ticket === uiRequest && props.session.id === sessionId) nativeUi.value = snapshot
  } catch { /* Native chat/log queries report session failures independently. */ }
  finally {
    uiReading = false
    if (!disposed && uiVisible.value) uiTimer = setTimeout(() => { void refreshNativeUi() }, modelRequested.value || selectingModel.value || liveMenu.value ? 80 : 500)
  }
}
const inlineQuestionPanel = computed(() => hasInlineQuestions.value && hasTerminalQuestionForm(screen.value))
const nativePanel = computed(() => !props.history && !inlineQuestionPanel.value && hasNativeTerminalPanel(screen.value))
const slashMode = computed(() => !props.history && !images.value.length && !files.value.length && !nativePanel.value && !modelRequested.value && /^\/\S*$/.test(draft.value))
const questionQueue = computed(() => !props.history && !hasInlineQuestions.value ? terminalQuestionQueue(screen.value) : null)
const liveMenu = computed(() => slashMode.value || nativePanel.value || inlineQuestionPanel.value ? null : detectTerminalMenu(screen.value))
let lastScreenModel = ''
watch(() => modelFromScreen(screen.value), model => {
  // Menus and blank repaint frames can hide and then reveal the same old header.
  if (model && model !== lastScreenModel) {
    lastScreenModel = model
    observedModel.value = model
    const normalize = (value: string) => value.toLowerCase().replace(/\b(?:with|effort)\b/g, '').replace(/[^a-z0-9]/g, '')
    if (!selectedModel.value || normalize(model) !== normalize(modelWithReasoning(selectedModel.value, selectedEffort.value))) {
      selectedModel.value = ''
      selectedEffort.value = ''
    }
  }
}, { immediate: true })
watch(() => cleanCliChatText(transcript.value?.model ?? ''), (model, previous) => {
  // Logs can replace historical screen text, but never the CLI's current status.
  if (model && model !== previous && !modelFromScreen(screen.value, true)
    && (previous || (!selectedModel.value && !observedModel.value))) {
    observedModel.value = model
    selectedModel.value = ''
    selectedEffort.value = ''
  }
})
watch(() => {
  const latest = turns.value.at(-1)
  return latest?.prompt === '/model' ? modelFromCommandOutput(latest.answer) : undefined
}, model => {
  if (model && !modelFromScreen(screen.value, true) && (modelRequested.value || !observedModel.value)) { selectedModel.value = model; selectedEffort.value = '' }
})
watch(() => transcript.value?.turns.at(-1), turn => {
  if (props.history || !modelAttemptAt || !turn || turn.startedAt < modelAttemptAt - 1000 || !/^\/model(?:\s|$)/.test(turn.prompt.trim())) return
  const answer = cleanCliChatText(turn.answer)
  if (!/\bmodel not changed\b/i.test(answer)) return
  selectedModel.value = ''
  selectedEffort.value = ''
  modelRequested.value = false
  learnedModels.value = []
  rememberChatModels(props.session.id, [])
  sendError.value = `模型未切换：${answer.trim()}`
  modelAttemptAt = 0
})
const agents = computed(() => transcript.value?.agents ?? [])
const agentsById = computed(() => new Map(agents.value.map(agent => [agent.id, agent])))
const agentsByTurn = computed(() => chatAgentsByTurn(agents.value, turns.value))
const subagentPanelId = useId()
const selectedSubagent = ref<string>()
const subagentTabs = ref<InstanceType<typeof CliChatAgents>>()
const subagentPanel = ref<HTMLElement>()
const knownSubagents = shallowRef(new Map<string, CliChatAgent>())
const subagentParents = shallowReactive(new Map<string, { cwd: string; source: string }>())
const allSubagents = computed(() => {
  const result = new Map(agentsById.value)
  for (const agent of knownSubagents.value.values()) if (!result.has(agent.id)) result.set(agent.id, agent)
  return result
})
const subagentEntries = computed(() => [...allSubagents.value.values()])
const selectedSubagentInfo = computed(() => selectedSubagent.value ? allSubagents.value.get(selectedSubagent.value) : undefined)
const selectedSubagentParent = computed(() => {
  const agent = selectedSubagentInfo.value
  if (agent && subagentParents.has(agent.parentId)) return subagentParents.get(agent.parentId)!
  return { cwd: composerDirectory.value, source: conversationSource.value ?? null }
})
const subagentMode = ref<CliChatDetail>()
const subagentWidth = ref<number>()
const chatWidth = ref(0)
const minimumSubagentWidth = 260
const maximumSubagentWidth = computed(() => Math.max(minimumSubagentWidth, chatWidth.value - 320))
const shownSubagentWidth = computed(() => Math.max(minimumSubagentWidth, Math.min(maximumSubagentWidth.value,
  subagentWidth.value ?? Math.min(Math.round(chatWidth.value * .38), 420))))
const draggingSubagent = ref<{ id: number; x: number; width: number }>()
let subagentOpener: HTMLElement | null = null

function openSubagent(agent: CliChatAgent, event: MouseEvent | KeyboardEvent) {
  if (!selectedSubagent.value) subagentOpener = event.currentTarget instanceof HTMLElement ? event.currentTarget : null
  if (!knownSubagents.value.has(agent.id)) knownSubagents.value = new Map(knownSubagents.value).set(agent.id, agent)
  selectedSubagent.value = agent.id
  void nextTick(() => subagentTabs.value?.focusSelected())
}
function discoverSubagents(parentId: string, children: CliChatAgent[], cwd: string, source: string | null) {
  if (source) subagentParents.set(parentId, { cwd, source })
  knownSubagents.value = new Map([...knownSubagents.value, ...children.map(agent => [agent.id, agent] as const)])
}
function closeSubagent(focus = true) {
  selectedSubagent.value = undefined
  draggingSubagent.value = undefined
  const opener = subagentOpener
  subagentOpener = null
  if (focus) void nextTick(() => opener?.focus({ preventScroll: true }))
}
function resetSubagents() {
  closeSubagent(false)
  knownSubagents.value = new Map()
  subagentParents.clear()
  subagentMode.value = undefined
}
function setSubagentWidth(width: number) {
  if (root.value) chatWidth.value = root.value.clientWidth
  subagentWidth.value = Math.max(minimumSubagentWidth, Math.min(maximumSubagentWidth.value, width))
}
function beginSubagentResize(event: PointerEvent) {
  if (event.button !== 0 || !subagentPanel.value) return
  const handle = event.currentTarget as HTMLElement
  draggingSubagent.value = { id: event.pointerId, x: event.clientX, width: subagentPanel.value.getBoundingClientRect().width }
  handle.setPointerCapture?.(event.pointerId)
}
function resizeSubagent(event: PointerEvent) {
  const drag = draggingSubagent.value
  if (drag?.id === event.pointerId) setSubagentWidth(drag.width + drag.x - event.clientX)
}
function endSubagentResize(event: PointerEvent) {
  if (draggingSubagent.value?.id === event.pointerId) draggingSubagent.value = undefined
}
function resizeSubagentByKey(event: KeyboardEvent) {
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
  event.preventDefault()
  const delta = event.key === 'ArrowLeft' ? 24 : -24
  setSubagentWidth(event.key === 'Home' ? minimumSubagentWidth
    : event.key === 'End' ? maximumSubagentWidth.value : shownSubagentWidth.value + delta)
}

const empty = computed(() => loaded.value && !turns.value.length && !pending.value.length && !agents.value.length)

function turnKey(turn: CliChatTurn | undefined) { return turn ? `${turn.id}:${turn.prompt}` : '' }

async function poll(expandHistory = false) {
  if (disposed || (loadingHistory && !expandHistory)) return
  if (!uiVisible.value && !pending.value.length && !submitting.value) return
  if (props.history) {
    const epoch = generation
    const currentRequest = ++request
    try {
      const result = await backend.readCliConversationChat(props.history.cwd, props.history.sourcePath, historyLimit.value)
      if (disposed || epoch !== generation || currentRequest !== request) return
      hasMoreHistory.value = result.turns.length > historyLimit.value
      transcript.value = { ...result, turns: result.turns.slice(-historyLimit.value) }
      loaded.value = true
      loadError.value = ''
      if (!expandHistory) void scrollToBottom()
    } catch (error) {
      if (!disposed && epoch === generation && currentRequest === request) { loaded.value = true; loadError.value = `读取历史失败：${String(error)}` }
    }
    return
  }
  if (!isTauri()) { loaded.value = true; return }
  if (readingPages && !expandHistory) { refreshRequested = true; return }
  readingPages++
  const sessionId = props.session.id
  const epoch = generation
  const currentRequest = ++request
  try {
    const known = expandHistory ? versions : Object.fromEntries((transcript.value?.turns.slice(-40) ?? []).map(turn => [turn.id, versions[turn.id] ?? '']))
    const page = await backend.readTerminalChatPage(sessionId, expandHistory ? null : revision, expandHistory ? historyLimit.value : 40, known)
    if (disposed || epoch !== generation || currentRequest !== request || props.session.id !== sessionId) return
    if (!expandHistory) revision = page?.revision ?? null
    versions = { ...versions, ...page?.versions }
    if (expandHistory || !loaded.value) hasMoreHistory.value = page?.hasMore ?? false
    let next = transcript.value
    if (!page) { next = null; versions = {}; hasMoreHistory.value = false }
    if (page?.transcript) {
      const previous = new Map(transcript.value?.turns.map(turn => [turn.id, turn]) ?? [])
      for (const turn of page.transcript.turns) previous.set(turn.id, turn)
      const first = transcript.value?.turns.findIndex(turn => turn.id === page.order[0]) ?? -1
      if (!expandHistory && first < 0) hasMoreHistory.value = page.hasMore
      const prefix = !expandHistory && first > 0 ? transcript.value!.turns.slice(0, first) : []
      next = { ...page.transcript, turns: [...prefix, ...page.order.map(id => previous.get(id)!).filter(Boolean)] }
      historyLimit.value = Math.max(historyLimit.value, next.turns.length)
      const retained = new Set(next.turns.map(turn => turn.id))
      for (const id of Object.keys(versions)) if (!retained.has(id)) delete versions[id]
    }
    if (disposed || props.session.id !== sessionId) return
    loadError.value = ''
    loaded.value = true
    // An unchanged log must not rebuild every turn and its rendered Markdown.
    if (!page || page.transcript) transcript.value = next
    if (page?.transcript?.source) store.bindTerminalChatSource(sessionId, page.transcript.source)
    const latest = next?.turns.at(-1)
    if (latest && (latest.id === next?.nativeTurnId || latest.completedAt !== null || terminalChatActivity(screen.value) === 'busy')) settled.value.delete(latest.id)
    confirmCliMessages(sessionId, next?.turns ?? [])
    // Logs can end with a user/error record and no completion record. Require
    // several idle observations, so a repaint between submission and startup
    // cannot finish an active task.
    if (!next?.codexRuntime && latest?.id !== next?.nativeTurnId && ['claude', 'codex'].includes(props.session.providerKind)
      && latest?.completedAt === null && terminalChatActivity(screen.value) === 'idle') {
      const key = versions[latest.id] ?? turnKey(latest)
      idlePolls = idleTurn === key ? idlePolls + 1 : 1
      idleTurn = key
      if (idlePolls === 3) settled.value.set(latest.id, { at: Date.now(), interrupted: !latest.answer && !latest.steps.some(step => step.kind === 'text') })
    } else { idleTurn = ''; idlePolls = 0 }
  } catch (error) {
    if (epoch === generation && props.session.id === sessionId) loadError.value = `读取会话日志失败：${error instanceof Error ? error.message : String(error)}`
  } finally {
    readingPages--
    if (!disposed && epoch === generation && props.session.id === sessionId) {
      for (const message of pending.value) if (Date.now() - message.at >= CLI_MESSAGE_RECEIPT_TIMEOUT_MS) message.uncertain = true
    }
    if (refreshRequested && !disposed && !readingPages) {
      refreshRequested = false
      schedulePoll(0)
      return
    }
    if (epoch !== generation || currentRequest !== request) return
    if (!disposed && (uiVisible.value || pending.value.length || submitting.value)) schedulePoll(running.value ? ACTIVE_POLL_MS : POLL_MS)
  }
}

function schedulePoll(delay: number) {
  window.clearTimeout(pollTimer)
  pollTimer = window.setTimeout(() => { void poll() }, delay)
}

function isNearBottom() {
  const el = scroller.value
  return !el || el.scrollHeight - el.scrollTop - el.clientHeight < 80
}

/** Follow new output only while the reader is already at the bottom. */
function onScroll() {
  virtual.updateViewport()
  stickToBottom = isNearBottom()
  atBottom.value = stickToBottom
  if ((scroller.value?.scrollTop ?? 1) < 80) void loadHistory()
}

async function loadHistory() {
  if (loadingHistory || !hasMoreHistory.value) return
  loadingHistory = true
  window.clearTimeout(pollTimer)
  const epoch = generation
  const el = scroller.value
  const height = el?.scrollHeight ?? 0
  const top = el?.scrollTop ?? 0
  const anchor = virtual.captureAnchor()
  historyLimit.value += 40
  try {
    await poll(true)
    await nextTick()
    if (el && epoch === generation) {
      if (anchor) virtual.restoreAnchor(anchor)
      else el.scrollTop = top + el.scrollHeight - height
    }
  } finally { if (epoch === generation) loadingHistory = false }
}

async function scrollToBottom(force = false) {
  if (force) stickToBottom = true
  await nextTick()
  const el = scroller.value
  if (el && stickToBottom) { el.scrollTop = el.scrollHeight; atBottom.value = true; virtual.updateViewport() }
}


function write(data: string, sessionId = props.session.id) {
  if (props.history || props.visible === false || disposed || props.session.id !== sessionId) return Promise.resolve()
  return store.writeTerminalInput(data, sessionId)
}

/** Continue as soon as xterm reflects the input; the timeout only bounds a missing repaint. */
function waitForScreen(ready: () => boolean, timeout: number): Promise<boolean> {
  if (ready()) return Promise.resolve(true)
  return new Promise(resolve => {
    const stop = watch(screen, () => { if (ready()) finish(true) }, { flush: 'sync' })
    const poll = props.screenLines ? undefined : window.setInterval(() => { void refreshNativeUi() }, 50)
    if (!props.screenLines) void refreshNativeUi()
    const timer = window.setTimeout(() => finish(ready()), timeout)
    function finish(value: boolean) { stop(); window.clearTimeout(timer); window.clearInterval(poll); resolve(value) }
  })
}

const menuIdentity = (menu: ReturnType<typeof detectTerminalMenu>) => menu?.options.map(option => `${option.number}:${option.label}`).join('\n')

function queueMenuInput(action: (sessionId: string) => Promise<void>) {
  const sessionId = props.session.id
  const run = async () => {
    if (!disposed && props.visible !== false && props.session.id === sessionId) await action(sessionId)
  }
  const task = (menuTask ? menuTask.then(run) : run())
    .catch(error => { if (!disposed && props.session.id === sessionId) sendError.value = `输入 CLI 失败：${String(error)}` })
  menuTask = task
  void task.then(() => { if (menuTask === task) menuTask = undefined })
  return task
}

watch(liveMenu, (menu, previous) => {
  if (menu) window.clearTimeout(modelTimer)
  else if (previous && modelRequested.value) {
    // Codex may briefly clear its screen between the model and effort pages.
    modelTimer = window.setTimeout(() => { if (!liveMenu.value) modelRequested.value = false }, 1000)
  }
  if (['claude', 'codex'].includes(props.session.providerKind) && menu && modelRequested.value && !menu.options.some(option => reasoningOption(option.label))) {
    const options = menu.options.filter(option => !/^(?:back|show all|more models|other models|custom\b)/i.test(modelOptionLabel(option.label)))
    if (options.length) learnedModels.value = options.map(option => ({ id: `native:${option.number}`, nativeNumber: option.number,
      nativeSelected: /[✓✔]|\(current\)/i.test(option.label), label: modelOptionLabel(option.label), description: option.detail,
      efforts: learnedModels.value.find(model => model.nativeNumber === option.number && model.description === option.detail)?.efforts ?? [], defaultEffort: null }))
    rememberChatModels(props.session.id, learnedModels.value)
  }
  if (menu && modelRequested.value && menu.options.some(option => reasoningOption(option.label))) {
    learnedModels.value = learnedModels.value.map(model => model.nativeSelected ? { ...model,
      efforts: [...new Map([...model.efforts, ...menu.options.flatMap(option => {
        const id = reasoningOption(option.label)
        return id ? [{ id, label: id, description: option.detail }] : []
      })].map(effort => [effort.id, effort])).values()] } : model)
    rememberChatModels(props.session.id, learnedModels.value)
  }
})

async function runSlash(command: string): Promise<boolean> {
  const question = sideChatCommand(props.session.providerKind, command)
  if (question !== undefined) return openSide(question)
  if (props.history || isHidden() || submitting.value || nativePanel.value) return false
  if (sides.blocksClaudeInput(props.session.id)) { sendError.value = '请先完成或关闭 Claude 临时提问。'; return false }
  const sessionId = props.session.id
  submitting.value = true
  sendError.value = ''
  try {
    if (/^\/model(?:\s|$)/.test(command.trim())) modelAttemptAt = Date.now()
    if (disposed || isHidden() || props.session.id !== sessionId) return false
    modelRequested.value = command.trim() === '/model'
    draft.value = ''
    const revision = screenVersion.value
    await write(`${CLEAR_LINE}${command}`, sessionId)
    // Ink needs a separate Enter. A visible draft confirms it consumed the command.
    const ready = await waitForScreen(() => screenVersion.value !== revision && screen.value.some(line => line.text.includes(command)), props.screenLines ? 200 : 2000)
    if (!ready && !props.screenLines) throw new Error('CLI 尚未接收命令，请重试')
    if (disposed || isHidden() || props.session.id !== sessionId) return false
    await write('\r', sessionId)
    store.appendTerminalConversationMessage({ id: crypto.randomUUID(), sessionId, role: 'user', content: command, timestamp: new Date().toISOString() })
    return true
  } catch (error) {
    if (disposed || props.session.id !== sessionId) return false
    modelRequested.value = false
    sendError.value = `执行 CLI 命令失败：${String(error)}`
    draft.value = command
    return false
  } finally { submitting.value = false }
}

async function openSide(question: string) {
  if (props.history || isHidden() || submitting.value || nativePanel.value && !sides.blocksClaudeInput(props.session.id)) return false
  const session = props.session
  const original = draft.value
  const isCurrent = () => !disposed && !isHidden() && props.session.id === session.id
  submitting.value = true
  sendError.value = ''
  try {
    if (!isCurrent()) return false
    if (!await sides.open(session, question, isCurrent)) return false
    if (isCurrent() && draft.value === original) draft.value = ''
    return true
  } catch (error) {
    if (isCurrent()) sendError.value = error instanceof Error ? error.message : String(error)
    return false
  } finally {
    submitting.value = false
  }
}

async function send() {
  if (switchingFast.value) return
  if (submitting.value || savingAttachments.value || isHidden()) return
  if (nativePanel.value && !sides.blocksClaudeInput(props.session.id)) { sendError.value = '请先完成或取消当前 CLI 菜单。'; return }
  const rawDraft = draft.value
  const key = attachmentKey.value
  const text = props.sharedComposer ? rawDraft.trim() : buildCliMessageWithImages(
    buildCliMessageWithTextFiles(rawDraft, files.value.map(item => item.path), '文件'), images.value.map(item => item.path))
  if (!text && !(props.sharedComposer && props.canSend)) return
  if (props.history) {
    if (!props.history.resumeSupported || !props.submitHistory) return
    submitting.value = true
    sendError.value = ''
    try {
      const sent = await props.submitHistory(text)
      if (sent && key) saveAttachments(key, [], [])
      if (!disposed) {
        if (sent) draft.value = ''
        else sendError.value = '消息未发送，草稿已保留，请重试。'
      }
    } catch (error) {
      if (!disposed) sendError.value = `发送失败：${String(error)}`
    } finally { submitting.value = false }
    return
  }
  if (props.confirmCompletion?.()) return
  const question = sideChatCommand(props.session.providerKind, rawDraft)
  if (question !== undefined && !images.value.length && !files.value.length) {
    await openSide(question)
    return
  }
  if (sides.blocksClaudeInput(props.session.id)) { sendError.value = '请先完成或关闭 Claude 临时提问。'; return }
  if (slashMode.value) {
    await runSlash(text)
    return
  }
  const epoch = generation
  modelRequested.value = false
  submitting.value = true
  sendError.value = ''
  try {
    if (disposed || isHidden() || epoch !== generation) return
    // Show the message immediately; the CLI write and its separate Enter take a few hundred ms.
    if (props.submitDraft) {
      const sent = await props.submitDraft()
      if (disposed || epoch !== generation) return
      if (sent) {
        void scrollToBottom(true); schedulePoll(ACTIVE_POLL_MS)
      }
      else sendError.value = '消息未发送，请检查终端状态后重试。'
      return
    }
    if (await store.sendTerminalConversationMessage(props.session.id, text)) {
      if (key) saveAttachments(key, [], [])
      if (!disposed && epoch === generation && draft.value === rawDraft) draft.value = ''
      schedulePoll(ACTIVE_POLL_MS)
    }
    else sendError.value = '消息未发送，请检查终端状态后重试。'
  } catch (error) {
    if (disposed || epoch !== generation) return
    sendError.value = `发送失败：${String(error)}`
  } finally { submitting.value = false }
}

async function resend(text: string): Promise<boolean> {
  if (!text.trim() || resendDisabled.value || !canResend.value) return false
  if (!props.history && props.confirmCompletion?.()) return false
  const epoch = generation
  const sessionId = props.session.id
  submitting.value = true
  sendError.value = ''
  try {
    if (props.history) {
      const sent = await props.submitHistory!(text, { preserveDraft: true })
      if (!sent && !disposed && epoch === generation) sendError.value = '消息未发送，编辑内容已保留，请重试。'
      return sent
    }
    if (disposed || isHidden() || epoch !== generation) return false
    const sent = await store.sendTerminalConversationMessage(sessionId, text, { preserveDraft: true })
    void scrollToBottom(true)
    if (disposed || epoch !== generation) return sent
    if (sent) { schedulePoll(ACTIVE_POLL_MS); return true }
    sendError.value = '消息未发送，编辑内容已保留，请重试。'
    return false
  } catch (error) {
    if (!disposed && epoch === generation) sendError.value = `发送失败：${String(error)}`
    return false
  } finally {
    if (!disposed && epoch === generation) {
      submitting.value = false
    }
  }
}

async function stop() {
  const id = props.session.id
  try {
    if (props.session.providerKind === 'codex' && typeof backend.codexChatAction === 'function') {
      const result = await backend.codexChatAction(id, { kind: 'interrupt' })
      if (result) {
        if (result.state !== 'accepted') throw new Error(result.state === 'rejected' ? result.error : 'Codex 尚未确认中断')
        return
      }
    }
    if (props.session.id !== id) return
    for (const message of pending.value) message.uncertain = true
    await write('\u001b', id)
  } catch (error) {
    if (props.session.id === id) sendError.value = `中断失败：${String(error)}`
  }
}

async function openQuestions() {
  if (openingQuestions.value) return
  openingQuestions.value = true
  try { await queueMenuInput(async sessionId => {
    const queue = questionQueue.value
    if (!queue || nativePanel.value || props.history) return
    await write(queue.key, sessionId)
    const opened = await waitForScreen(() => nativePanel.value || !questionQueue.value, 1200)
    if (!disposed && props.session.id === sessionId && !opened) sendError.value = 'CLI 问题尚未展开，请重试。'
  }) } finally { openingQuestions.value = false }
}

async function openModelMenu() {
  if (props.history) return
  if (liveMenu.value) { await queueMenuInput(async sessionId => { await write('\u001b', sessionId) }); return }
  const id = props.session.id
  const savedDraft = draft.value
  modelRequested.value = true
  window.clearTimeout(modelTimer)
  await runSlash('/model')
  if (savedDraft && !disposed && props.session.id === id) draft.value = savedDraft
}

async function setFast(enabled: boolean): Promise<boolean> {
  if (props.history) {
    if (submitting.value) return false
    historySettings.value = { ...historySettings.value, fast: enabled }
    return true
  }
  if (switchingFast.value || selectingModel.value || running.value || liveMenu.value || nativePanel.value) {
    sendError.value = '请在本轮处理结束并关闭原生菜单后切换速度。'
    return false
  }
  switchingFast.value = true
  try {
    return await changeCodexSettings({ fast: enabled }, `/model --speed=${enabled ? 'fast' : 'standard'}`,
      state => ['priority', 'fast'].includes(state.serviceTier ?? '') === enabled, '切换速度')
  } finally { switchingFast.value = false }
}

async function changeCodexSettings(settings: { model?: string; effort?: string; fast?: boolean }, command: string, matches: (state: Awaited<ReturnType<typeof backend.readTerminalChatControls>>) => boolean, action: string): Promise<boolean> {
  const id = props.session.id
  const savedDraft = draft.value
  const valid = () => !disposed && !isHidden() && props.session.id === id
  try {
    if (typeof backend.codexChatAction === 'function') {
      const result = await backend.codexChatAction(id, { kind: 'settings', ...settings })
      if (!valid()) return false
      if (result?.state === 'accepted') {
        if (settings.model) selectedModel.value = settings.model
        if (settings.effort) selectedEffort.value = settings.effort
        modelRequested.value = false
        controlsRevision.value++
        return true
      }
      if (result && !(result.state === 'rejected' && result.unsupported)) {
        throw new Error(result.state === 'rejected' ? result.error : 'Codex 尚未确认设置')
      }
    }
    const before = await backend.readTerminalChatControls(id)
    if (before.settingsRevision === undefined) throw new Error('当前会话宿主不支持设置状态，请新建会话后重试')
    if (!valid()) return false
    if (!await runSlash(command)) return false
    const deadline = Date.now() + 5000
    while (valid() && Date.now() < deadline) {
      const controls = await backend.readTerminalChatControls(id)
      // Missing fields identify older hosts; they cannot confirm a speed change.
      if ((controls.settingsRevision ?? 0) > before.settingsRevision && matches(controls)) {
        selectedModel.value = controls.model ?? ''
        selectedEffort.value = controls.effort ?? ''
        controlsRevision.value++
        return true
      }
      await new Promise(resolve => window.setTimeout(resolve, 100))
    }
    if (valid()) sendError.value = `Codex 尚未确认${action === '切换速度' ? '速度切换' : '模型切换'}，请检查原生终端状态后重试。`
  } catch (error) {
    if (valid()) sendError.value = `${action}失败：${String(error)}`
  } finally {
    if (props.session.id === id) {
      if (draft.value === '' || draft.value === command) draft.value = savedDraft
      input.value?.focus()
    }
  }
  return false
}

/** Keep the native CLI as owner of its selection, but display the cached list locally. */
async function changeClaudeModel(model: CliChatModelOption): Promise<boolean> {
  const id = props.session.id
  const savedDraft = draft.value
  const command = `/model ${model.id}`
  const baseline = new Set(transcript.value?.turns.map(turn => turn.id) ?? [])
  const started = Date.now()
  const valid = () => !disposed && !isHidden() && props.session.id === id
  try {
    if (!await runSlash(command)) return false
    const deadline = Date.now() + 5000
    while (valid() && Date.now() < deadline) {
      await poll()
      const receipt = transcript.value?.turns.find(turn => !baseline.has(turn.id) && turn.prompt.trim() === command && turn.startedAt >= started && turn.completedAt !== null)
      if (receipt) {
        const confirmed = modelFromCommandOutput(receipt.answer)
        if (!confirmed) throw new Error(cleanCliChatText(receipt.answer).trim() || 'CLI 未确认模型切换')
        selectedModel.value = confirmed
        modelRequested.value = false
        controlsRevision.value++
        return true
      }
      await new Promise(resolve => window.setTimeout(resolve, 100))
    }
    if (valid()) sendError.value = 'Claude 尚未确认模型切换，草稿已保留，请重试。'
  } catch (error) {
    if (valid()) sendError.value = `切换模型失败：${String(error instanceof Error ? error.message : error)}`
  } finally {
    if (props.session.id === id && (draft.value === '' || draft.value === command)) draft.value = savedDraft
  }
  return false
}

async function applyCachedModel(model: CliChatModelOption, effort?: string): Promise<boolean> {
  if (props.history) {
    if (submitting.value) return false
    historySettings.value = { ...historySettings.value, model, effort: effort || model.defaultEffort || undefined }
    return true
  }
  if (selectingModel.value || running.value || nativePanel.value) {
    sendError.value = '请在本轮处理结束后切换模型。'
    return false
  }
  const id = props.session.id
  const valid = () => !disposed && !isHidden() && props.session.id === id
  selectingModel.value = true
  modelAttemptAt = Date.now()
  modelRequested.value = true
  sendError.value = ''
  const normalize = (value: string) => modelOptionLabel(value).toLowerCase().replace(/[^a-z0-9.]/g, '')
  try {
    if (props.session.providerKind === 'claude' && model.nativeNumber === undefined) return await changeClaudeModel(model)
    if (props.session.providerKind === 'codex' && model.nativeNumber === undefined && typeof backend.readTerminalChatControls === 'function') {
      const state = await backend.readTerminalChatControls(id)
      if (!valid()) return false
      if (state.settingsRevision !== undefined) {
        const reasoning = effort || model.defaultEffort || undefined
        return await changeCodexSettings({ model: model.id, effort: reasoning }, `/model ${model.id}${reasoning ? ` --reasoning=${reasoning}` : ''}`,
          next => next.model === model.id && (!reasoning || next.effort === reasoning), '切换模型')
      }
    }
    if (!valid()) return false
    // Do not clear the chat draft or append a synthetic conversation message.
    await write(`${CLEAR_LINE}/model`, id)
    const ready = await waitForScreen(() => screen.value.some(line => line.text.includes('/model')), props.screenLines ? 200 : 2000)
    if (!ready && !props.screenLines) throw new Error('CLI 尚未接收模型命令，请重试')
    if (!valid()) return false
    await write('\r', id)
    if (!await waitForScreen(() => Boolean(liveMenu.value), 4000) || !valid()) throw new Error('CLI 模型菜单未就绪')
    const options = liveMenu.value!.options
    const index = options.findIndex(option => model.nativeNumber !== undefined
      ? option.number === model.nativeNumber && normalize(option.label) === normalize(model.label) && option.detail === model.description
      : [option.label, modelFromMenuOption(option.label, option.detail) ?? ''].some(value => [model.id, model.label].some(target => normalize(value) === normalize(target))))
    if (index < 0) throw new Error('CLI 当前列表中没有该模型，请重新打开原生模型菜单')
    await selectOption(index)
    if (!valid()) return false
    if (props.session.providerKind === 'codex') {
      if (!await waitForScreen(() => Boolean(liveMenu.value?.options.some(option => reasoningOption(option.label))), 4000)) throw new Error('CLI 推理强度菜单未就绪')
      const desired = effort || model.defaultEffort
      let at = desired ? liveMenu.value!.options.findIndex(option => reasoningOption(option.label) === desired) : liveMenu.value!.selectedIndex
      if (at < 0) {
        const more = liveMenu.value!.options.findIndex(option => /^more\s+reasoning/i.test(option.label))
        if (more >= 0) {
          await selectOption(more)
          at = liveMenu.value?.options.findIndex(option => reasoningOption(option.label) === desired) ?? -1
        }
      }
      if (at < 0) throw new Error('CLI 当前模型不提供该推理强度')
      await selectOption(at)
    }
    if (valid() && liveMenu.value) throw new Error('CLI 尚未确认模型选择，请检查原生选项')
    if (valid()) { modelRequested.value = false; input.value?.focus() }
    return valid()
  } catch (error) {
    if (valid()) sendError.value = `切换模型失败：${String(error instanceof Error ? error.message : error)}`
  } finally {
    if (props.session.id === id) selectingModel.value = false
  }
  return false
}

async function applySettings(settings: CliChatPendingSettings): Promise<boolean> {
  if (props.history || isHidden() || disposed) return false
  const id = props.session.id
  if (settings.model && !await applyCachedModel(settings.model, settings.effort)) return false
  if (disposed || isHidden() || props.session.id !== id) return false
  return settings.fast === undefined || await setFast(settings.fast)
}

async function refreshNativeContext() {
  if (props.session.providerKind !== 'claude' || running.value || refreshingContext.value || selectingModel.value || liveMenu.value || props.history) return
  const id = props.session.id
  const before = transcript.value?.turns.at(-1)?.id
  const valid = () => !disposed && !isHidden() && props.session.id === id
  refreshingContext.value = true
  submitting.value = true
  try {
    if (!valid()) return
    await write(`${CLEAR_LINE}/context`, id)
    await waitForScreen(() => screen.value.some(line => line.text.includes('/context')), 200)
    if (!valid()) return
    await write('\r', id)
    schedulePoll(0)
    const ready = await waitForScreen(() => Boolean(nativeContext.value) && transcript.value?.turns.at(-1)?.id !== before, 20000)
    if (!ready && valid()) sendError.value = 'CLI 暂未返回上下文分类，可稍后重新打开面板刷新。'
  } catch (error) {
    if (valid()) sendError.value = `读取上下文失败：${String(error)}`
  } finally {
    if (props.session.id === id) { refreshingContext.value = false; submitting.value = false }
  }
}

async function selectOption(index: number) {
  input.value?.focus()
  const identity = menuIdentity(liveMenu.value)
  await queueMenuInput(async sessionId => {
    const menu = liveMenu.value
    const option = menu?.options[index]
    if (!menu || !option || menuIdentity(menu) !== identity) return
    const delta = index - menu.selectedIndex
    const key = delta > 0 ? '\u001b[B' : '\u001b[A'
    // Separate writes and observed selection changes preserve Ink key boundaries.
    for (let step = 0; step < Math.abs(delta); step += 1) {
      const selected = liveMenu.value?.selectedIndex
      await write(key, sessionId)
      const updated = await waitForScreen(() => menuIdentity(liveMenu.value) !== identity || liveMenu.value?.selectedIndex !== selected, 1200)
      if (disposed || props.session.id !== sessionId || menuIdentity(liveMenu.value) !== identity) return
      if (!updated) { sendError.value = 'CLI 选项尚未更新，请重试。'; return }
    }
    if (!option.checkbox) {
      await write('\r', sessionId)
      if (!disposed && props.session.id === sessionId) rememberModelOption(option.label, option.detail, menu.options.some(option => reasoningOption(option.label)), option.number)
      await waitForScreen(() => menuIdentity(liveMenu.value) !== identity, 1200)
    }
  })
}

function rememberModelOption(label: string, detail: string, effortMenu: boolean, number?: number) {
  if (!modelRequested.value) return
  const effort = reasoningOption(label)
  if (effort) selectedEffort.value = effort
  else if (!effortMenu) {
    if (number !== undefined) {
      learnedModels.value = learnedModels.value.map(model => ({ ...model, nativeSelected: model.nativeNumber === number }))
      rememberChatModels(props.session.id, learnedModels.value)
    }
    const model = modelFromMenuOption(label, detail)
    if (model) { selectedModel.value = model; selectedEffort.value = '' }
  }
}

function onKeydown(event: KeyboardEvent) {
  if (event.isComposing) return
  const menuKeys: Record<string, string> = { ArrowDown: '\u001b[B', ArrowUp: '\u001b[A', ArrowLeft: '\u001b[D', ArrowRight: '\u001b[C', Enter: '\r' }
  if (liveMenu.value && menuKeys[event.key] && !event.shiftKey && !event.ctrlKey && !event.altKey && !event.metaKey) {
    event.preventDefault()
    void queueMenuInput(async sessionId => {
      const menu = liveMenu.value
      if (!menu) return
      const identity = menuIdentity(menu)
      await write(menuKeys[event.key]!, sessionId)
      if (event.key === 'Enter' && !disposed && props.session.id === sessionId) {
        const option = menu.options[menu.selectedIndex]!
        rememberModelOption(option.label, option.detail, menu.options.some(option => reasoningOption(option.label)), option.number)
      }
      // A clamped edge and horizontal keys may legitimately produce no repaint.
      const canMove = event.key === 'ArrowDown' ? menu.selectedIndex < menu.options.length - 1
        : event.key === 'ArrowUp' ? menu.selectedIndex > 0 : event.key === 'Enter'
      await waitForScreen(() => menuIdentity(liveMenu.value) !== identity || liveMenu.value?.selectedIndex !== menu.selectedIndex, canMove ? 1200 : 40)
    })
    return
  }
  emit('draft-keydown', event)
  if (event.defaultPrevented) return
  if (event.key === 'Escape') {
    if (liveMenu.value) { event.preventDefault(); void queueMenuInput(async sessionId => { await write('\u001b', sessionId) }); return }
    if (draft.value) { event.preventDefault(); draft.value = ''; return }
  }
  if (event.key === 'Enter' && !event.shiftKey) {
    event.preventDefault()
    void send()
  }
}

function onMenuKeydown(event: KeyboardEvent) {
  // Clicking an option or the model button moves focus away from the textarea.
  if (event.target !== input.value && liveMenu.value) onKeydown(event)
}

async function handleAnswerClick(event: MouseEvent, cwd = props.session.cwd) {
  const anchor = (event.target as Element | null)?.closest?.('a[href]')
  if (!anchor) return
  event.preventDefault()
  const target = targetFromAnchor(anchor, cwd)
  if (!target) return
  try {
    if (target.kind === 'url') await backend.openUrl(target.url)
    else {
      const resolved = await backend.resolveTerminalPath(target.path)
      if (!resolved) throw new Error(`未找到路径：${target.path}`)
      if (resolved.isFile) {
        await store.openTerminalFileLink(...fileLinkArguments({ ...target, path: resolved.path }))
        window.dispatchEvent(new CustomEvent('superhigh:chat-preview'))
      }
      else await store.openPath(resolved.path)
    }
  } catch (error) {
    store.showErrorMessage(error instanceof Error ? error.message : String(error))
  }
}

watch(() => props.session.id, () => {
  resetSubagents()
  modelAttemptAt = 0
  submitting.value = false
  transcript.value = null
  generation++
  revision = null
  versions = {}
  historyLimit.value = 40
  hasMoreHistory.value = false
  loadingHistory = false
  loaded.value = false
  stickToBottom = true
  sendError.value = ''
  settled.value.clear()
  selectedModel.value = ''
  selectedEffort.value = ''
  observedModel.value = ''
  lastScreenModel = ''
  modelRequested.value = false
  selectingModel.value = false
  refreshingContext.value = false
  learnedModels.value = cachedChatModels(props.session.id)
  schedulePoll(0)
})
watch(conversationSource, (source, previous) => {
  if (source && previous && source !== previous) resetSubagents()
})

function syncClock() {
  window.clearInterval(clockTimer)
  clockTimer = undefined
  if (uiVisible.value && !props.history) {
    now.value = Date.now()
    clockTimer = window.setInterval(() => { now.value = Date.now() }, 1000)
  }
}

function onVisibilityChange() { documentHidden.value = document.hidden }
watch(uiVisible, visible => {
  syncClock()
  if (visible) void refreshNativeUi()
  else { uiRequest++; clearTimeout(uiTimer) }
  if (visible) schedulePoll(0)
  else if (!pending.value.length && !submitting.value) window.clearTimeout(pollTimer)
})
watch(() => Boolean(pending.value.length) || submitting.value, confirming => {
  if (uiVisible.value) return
  if (confirming) schedulePoll(0)
  else window.clearTimeout(pollTimer)
})

onMounted(() => {
  document.addEventListener('visibilitychange', onVisibilityChange)
  void poll()
  void refreshNativeUi()
  if (typeof backend.onCliChatChanged === 'function') {
    void backend.onCliChatChanged(sessionId => {
      if (disposed || !uiVisible.value || props.history || sessionId !== props.session.id || chatFrame !== undefined) return
      chatFrame = requestAnimationFrame(() => { chatFrame = undefined; void poll() })
    }).then(unlisten => { if (disposed) unlisten(); else unlistenChat = unlisten }).catch(() => { /* Periodic reads support older hosts. */ })
  }
  syncClock()
  void nextTick(() => input.value?.focus())
  // Content can grow without a poll (agents, images, expanded steps); keep the bottom pinned.
  const column = scroller.value?.firstElementChild
  chatWidth.value = root.value?.clientWidth ?? 0
  if (column && typeof ResizeObserver !== 'undefined') {
    resizeObserver = new ResizeObserver(() => {
      chatWidth.value = root.value?.clientWidth ?? 0
      void scrollToBottom()
    })
    resizeObserver.observe(column)
    resizeObserver.observe(scroller.value!)
    if (root.value) resizeObserver.observe(root.value)
  }
})

onBeforeUnmount(() => {
  disposed = true
  unlistenChat?.()
  if (chatFrame !== undefined) cancelAnimationFrame(chatFrame)
  window.clearTimeout(pollTimer)
  window.clearTimeout(modelTimer)
  window.clearInterval(clockTimer)
  window.clearTimeout(directoryCopyTimer)
  uiRequest++
  clearTimeout(uiTimer)
  if (screenFrame !== undefined) window.cancelAnimationFrame(screenFrame)
  resizeObserver?.disconnect()
  document.removeEventListener('visibilitychange', onVisibilityChange)
})
</script>

<template>
    <section ref="root" class="cli-chat" :class="{ 'cli-chat--empty': empty && !hasInlineQuestions, 'cli-chat--history': !!history, 'cli-chat--subagent-open': selectedSubagent }" :style="{ '--chat-accent': accent }" :data-chat-detail="readerMode" aria-label="聊天模式" @keydown="onMenuKeydown">
    <div class="cli-chat-reader">
    <div ref="scroller" class="cli-chat-scroll" @scroll.passive="onScroll">
      <div class="cli-chat-column">
        <button v-if="hasMoreHistory" class="cli-chat-thinking-toggle" type="button" @click="loadHistory">加载更早记录</button>
        <p v-if="!loaded" class="cli-chat-note" role="status">正在读取原生会话…</p>
        <p v-else-if="turns.length && !visibleTurns.length" class="cli-chat-note">没有匹配的内容。</p>
        <div v-if="empty" class="cli-chat-welcome">
          <CliProviderIcon :provider="session.providerKind" :size="36" />
          <h2>{{ history ? '这条会话没有可显示的消息' : `开始与 ${providerName} 聊天` }}</h2>
        </div>
        <div ref="turnList" class="cli-chat-turn-list" @click="virtual.pin" @focusin="virtual.pin">
        <template v-for="{ key, turn, space } in virtualRows" :key="key">
        <div v-if="space" :style="{ height: `${space}px` }" aria-hidden="true" />
        <CliChatTurnView v-else-if="turn" :key="`${session.id}:${turn.id}`" :turn="turn" :cwd="session.cwd" :mode="readerMode" :now="now"
          :history="!!history" :source="conversationSource" :agents="agentsByTurn.get(turn.id)" :agents-by-id="agentsById" :selected-agent="selectedSubagent"
          :load-content="loadStepContent" :resend="canResend ? resend : undefined" :resend-disabled="resendDisabled"
          @open-agent="openSubagent" @answer-click="handleAnswerClick" />
        </template>
        </div>
        <CliChatAgents v-if="readerMode !== 'changes'" :agents="agentsByTurn.get('') ?? []" :now="now" :selected="selectedSubagent" @open-agent="openSubagent" />
        <article v-for="message in pending" :key="message.id" class="cli-chat-turn cli-chat-pending">
          <CliChatUserMessage :text="message.text" :cwd="session.cwd" @answer-click="handleAnswerClick" />
          <p class="cli-chat-note">{{ message.endedBeforeReceipt ? '该轮已结束，尚无消息入轮记录。' : message.turnId ? 'Codex 已受理，等待消息入轮。' : message.uncertain ? '暂未确认 CLI 接收，仍在核对；可切到工作模式查看。' : '等待 CLI 接收消息' }}</p>
        </article>
        <p v-if="loadError" class="cli-chat-note cli-chat-error">{{ loadError }}</p>
        <button v-if="history && loadError" type="button" class="cli-chat-thinking-toggle" @click="poll()">重新读取</button>
        <p v-if="transcript?.agentError" class="cli-chat-note">子 Agent 记录查询失败：{{ transcript.agentError }}</p>
        <p v-if="sendError" class="cli-chat-note cli-chat-error" role="alert">{{ sendError }}</p>
        <CliSessionQuestions v-if="!history" :session-id="session.id" :visible="uiVisible" @answer-click="handleAnswerClick" @pending="hasInlineQuestions = $event; scrollToBottom()" />
        <CliPlanProposal v-if="!history" :session-id="session.id" />
      </div>
    </div>
    <button v-if="!atBottom && turns.length" type="button" class="cli-chat-latest" title="返回最新" aria-label="返回最新" @click="scrollToBottom(true)"><ArrowDown :size="16" aria-hidden="true" /></button>
    <ConversationOutline :entries="outlineEntries" class="cli-chat-outline" @jump="jumpToTurn" />
    </div>

    <aside v-if="selectedSubagentInfo" ref="subagentPanel" class="cli-subagent-pane"
      :class="{ 'cli-subagent-pane--dragging': draggingSubagent }" :style="{ '--subagent-width': subagentWidth === undefined ? undefined : `${subagentWidth}px` }"
      aria-label="子 Agent 会话" @keydown.esc.stop.prevent="closeSubagent()">
      <div class="cli-subagent-resizer" role="separator" tabindex="0" aria-label="调整子 Agent 面板宽度" aria-orientation="vertical"
        :aria-controls="subagentPanelId" :aria-valuemin="minimumSubagentWidth" :aria-valuemax="maximumSubagentWidth" :aria-valuenow="shownSubagentWidth"
        @pointerdown="beginSubagentResize" @pointermove="resizeSubagent" @lostpointercapture="endSubagentResize" @keydown="resizeSubagentByKey" />
      <div class="cli-subagent-header">
        <CliChatAgents ref="subagentTabs" :agents="subagentEntries" :now="now" :selected="selectedSubagent" :panel-id="subagentPanelId" @open-agent="openSubagent" />
        <button class="icon-button" type="button" aria-label="关闭子代理会话" title="关闭子代理会话（Esc）" @click="closeSubagent()"><X :size="15" /></button>
      </div>
      <div class="cli-subagent-filters" role="group" aria-label="子 Agent 会话筛选">
        <button v-for="option in chatDetailOptions" :key="option.value" type="button" :aria-pressed="(subagentMode ?? readerMode) === option.value"
          @click="subagentMode = option.value">{{ option.label }}</button>
      </div>
      <KeepAlive :max="8">
        <CliSubagentPane :key="selectedSubagentInfo.id" :agent="selectedSubagentInfo" :cwd="selectedSubagentParent.cwd"
          :session-id="history ? undefined : session.id" :parent-source="selectedSubagentParent.source" :panel-id="subagentPanelId"
          :visible="uiVisible" :now="now" :mode="subagentMode ?? readerMode"
          @open-agent="openSubagent" @discover-agents="discoverSubagents" @answer-click="handleAnswerClick" />
      </KeepAlive>
    </aside>

    <div v-if="history && (!history.resumeSupported || !submitHistory)" class="cli-chat-history-dock"><slot name="history-actions" /></div>
    <div v-else class="cli-chat-dock">
      <div class="cli-chat-column">
        <div v-if="nativePanel" class="cli-chat-note">当前 CLI 菜单需要在工作模式操作。<button class="cli-chat-thinking-toggle" type="button" @click="write('\u001b')">取消菜单</button></div>
        <button v-else-if="questionQueue" class="cli-chat-thinking-toggle" type="button" :disabled="openingQuestions" :title="`展开 CLI 待答问题（${questionQueue.shortcut}）`" @click="openQuestions">回答 CLI 问题（{{ questionQueue.shortcut }}）</button>
        <div v-if="liveMenu && !selectingModel" class="cli-chat-popover" role="listbox" :aria-label="modelRequested ? '选择模型' : 'CLI 选项'">
          <div class="cli-chat-popover-title">
            <span>{{ modelRequested ? '选择模型' : 'CLI 选项' }}</span>
            <button class="cli-chat-icon-button" type="button" title="取消（Esc）" @click="write('\u001b')"><X :size="13" /></button>
          </div>
          <button
            v-for="(option, index) in liveMenu.options"
            :key="option.number"
            class="cli-chat-option"
            :class="{ active: index === liveMenu.selectedIndex }"
            type="button"
            role="option"
            :aria-selected="index === liveMenu.selectedIndex"
            @click="selectOption(index)"
          >
            <span class="cli-chat-option-label">{{ option.label }}</span>
            <span v-if="option.detail" class="cli-chat-option-detail">{{ option.detail }}</span>
            <Check v-if="index === liveMenu.selectedIndex" :size="13" class="cli-chat-option-check" />
          </button>
        </div>
        <CliChatChanges :session="session" :turns="turns" />
        <CliChatComposer
          ref="composer"
          v-model="draft"
          :readonly="submitting || savingAttachments || selectingModel || switchingFast"
          :placeholder="history ? '向 ' + providerName + ' 发送消息' : running ? '正在处理，可继续输入…' : '向 ' + providerName + ' 发送消息，输入 / 查找指令和 Skills'"
          :interruptible="running && !hasLocalDraft && !canSend"
          :send-disabled="submitting || savingAttachments || switchingFast || (sharedComposer ? !canSend : !hasLocalDraft)"
          @keydown="onKeydown"
          @paste="pasteAttachments"
          @send="send"
          @interrupt="stop"
        >
          <template #before>
            <slot name="completion" v-if="!liveMenu" />
            <slot name="attachments" />
            <CliDraftAttachments v-if="!sharedComposer" :key="attachmentKey || session.id" :images="images" :files="files" :disabled="submitting || savingAttachments"
              @remove-image="removeAttachment($event, true)" @remove-file="removeAttachment($event, false)" />
          </template>
          <template #status>
            <slot name="composer-status"><p v-if="voiceStatusMessage" class="cli-chat-note" role="status">{{ voiceStatusMessage }}</p></slot>
          </template>
          <slot name="composer-leading" />
          <CliAttachmentPicker v-if="!sharedComposer" :key="session.id" :directory="history?.cwd || session.cwd" :disabled="submitting || savingAttachments" @select="attachFiles" />
          <CliChatControls v-if="!history || history.resumeSupported" ref="controls" class="cli-chat-model-controls" :session-id="session.id" :provider-kind="session.providerKind" :history="!!history" :directory="history?.cwd || session.cwd" :refresh-key="controlsRevision" :visible="uiVisible" :label="history ? 'CLI 默认' : modelLabel" :selection-label="history ? (historySettings.model ? modelWithReasoning(historySettings.model.label, historySettings.effort || '') : '') : selectedModel ? modelWithReasoning(selectedModel, selectedEffort) : ''" :pending-fast="history ? historySettings.fast : undefined" :selection-effort="history ? historySettings.effort : undefined" :busy="selectingModel || refreshingContext || switchingFast || (!!history && submitting)" :learned-models="history ? [] : learnedModels" :context-override="nativeContext" :refreshing-context="refreshingContext" :native-menu-open="!!liveMenu"
            @fallback="openModelMenu" @select="applyCachedModel" @fast="setFast" @focus-input="input?.focus()" @context="refreshNativeContext" />
          <slot name="composer-actions">
            <button class="cli-chat-voice" type="button" :class="{ listening: isVoiceListening }" :disabled="!voiceInputAvailable || voiceInputState === 'starting' || submitting || savingAttachments" :title="voiceButtonTitle" :aria-label="voiceButtonTitle" @click="toggleVoiceInput"><MicOff v-if="isVoiceListening" :size="15" /><Mic v-else :size="15" /></button>
          </slot>
        </CliChatComposer>
        <div class="cli-chat-composer-footer">
          <button v-if="composerDirectory" type="button" class="cli-chat-directory" :title="composerDirectory" :aria-label="`复制工作区完整路径：${composerDirectory}`" @click="copyComposerDirectory"><Check v-if="directoryCopied" :size="13" /><Folder v-else :size="13" /><span>{{ composerDirectoryName }}</span></button>
          <div class="cli-chat-footer-actions"><slot name="composer-footer"><button v-if="!sharedComposer" type="button" class="cli-chat-voice" title="清空当前输入" aria-label="清空当前输入" :disabled="submitting || savingAttachments" @click="clearLocalDraft"><Trash2 :size="14" /></button></slot></div>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.cli-chat {
  /* Orca v1.4.280 normal column, scoped to the Agent chat pane. */
  --chat-content-max-width: 736px;
  --chat-transcript-inset: 5px;
  position: absolute;
  inset: 0;
  z-index: 5;
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  grid-template-rows: minmax(0, 1fr) auto;
  min-height: 0;
  background: var(--color-bg-secondary-solid);
  color: var(--color-text-primary);
  font-family: var(--font-ui);
  font-size: 13px;
  line-height: 20px;
  container-name: cli-chat;
  container-type: inline-size;
}
.cli-chat-scroll { flex: 1; min-height: 0; overflow-y: auto; scrollbar-gutter: stable both-edges; }
.cli-chat-reader { position: relative; display: flex; grid-column: 1; grid-row: 1; min-width: 0; min-height: 0; container-type: inline-size; }
.cli-chat-reader > .cli-chat-scroll { min-width: 0; }
.cli-subagent-pane { position: relative; z-index: 1; display: flex; flex-direction: column; grid-column: 2; grid-row: 1 / -1; box-sizing: border-box; width: clamp(260px, var(--subagent-width, min(38cqw, 420px)), calc(100cqw - 320px)); min-width: 0; min-height: 0; border-left: 1px solid var(--color-border); background: var(--color-bg-secondary-solid); container-type: inline-size; }
.cli-subagent-resizer { position: absolute; z-index: 2; inset-block: 0; left: -4px; width: 7px; cursor: col-resize; touch-action: none; }
.cli-subagent-resizer::after { position: absolute; inset-block: 0; left: 3px; width: 2px; content: ""; }
.cli-subagent-resizer:hover::after, .cli-subagent-pane--dragging > .cli-subagent-resizer::after { background: var(--color-accent-blue); }
.cli-subagent-pane--dragging { user-select: none; }
.cli-subagent-header { display: flex; align-items: center; flex: none; gap: 6px; min-width: 0; padding: 4px 8px; border-bottom: 1px solid var(--color-border); }
.cli-subagent-header > .chat-agents { flex: 1; }
.cli-subagent-header > button { flex: none; }
.cli-subagent-filters { display: flex; flex: none; gap: 4px; padding: 4px 8px; border-bottom: 1px solid var(--color-border); }
.cli-subagent-filters > button { padding: 2px 9px; border: 1px solid transparent; border-radius: 4px; background: transparent; color: var(--color-text-secondary); font: inherit; font-size: 12px; cursor: pointer; }
.cli-subagent-filters > button:hover, .cli-subagent-filters > button[aria-pressed="true"] { background: var(--color-bg-hover); color: var(--color-text-primary); }
.cli-subagent-filters > button[aria-pressed="true"] { border-color: var(--color-border); }
@container cli-chat (max-width: 679px) {
  .cli-subagent-pane { grid-column: 1; width: auto; border-left: 0; }
  .cli-subagent-resizer { display: none; }
  .cli-chat--subagent-open > :is(.cli-chat-reader, .cli-chat-dock, .cli-chat-history-dock) { visibility: hidden; }
}
.cli-chat .cli-chat-outline { top: 50%; right: 10px; bottom: auto; z-index: 10; width: 24px; padding: 0; border: 0; border-radius: 0; background: transparent; transform: translateY(-50%); opacity: .4; transition: opacity 500ms 700ms; scrollbar-width: none; }
.cli-chat .cli-chat-outline:hover, .cli-chat .cli-chat-outline:focus-within { opacity: 1; transition: opacity 150ms; }
.cli-chat-outline :deep(button) { position: relative; display: flex; align-items: center; justify-content: flex-end; height: 11px; padding: 4px 0; border-radius: 0; background: transparent; }
.cli-chat-outline :deep(button::after) { content: ''; flex: none; width: 12px; height: 3px; border-radius: 2px; background: var(--color-text-primary); opacity: .5; }
.cli-chat-outline :deep(button:hover), .cli-chat-outline :deep(button:focus-visible) { background: transparent; }
.cli-chat-outline :deep(button:hover::after), .cli-chat-outline :deep(button:focus-visible::after) { width: 20px; opacity: 1; }
.cli-chat-outline :deep(span) { position: absolute; width: 1px; height: 1px; padding: 0; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
@container (max-width: 511px) { .cli-chat .cli-chat-outline { display: none; } }
@container (min-width: 512px) { .cli-chat-reader:has(.cli-chat-outline) .cli-chat-column { width: min(var(--chat-content-max-width), calc(100cqw - 72px)); } }
.cli-chat-latest { position: absolute; z-index: 1; left: 50%; bottom: 12px; transform: translateX(-50%); display: grid; place-items: center; width: 32px; height: 32px; padding: 0; border: 1px solid var(--color-border); border-radius: 8px; color: var(--color-text-primary); background: var(--color-bg-secondary-solid); cursor: pointer; }
.cli-chat-latest:hover { background: var(--color-bg-hover); }
.cli-chat-column { box-sizing: border-box; width: min(var(--chat-content-max-width), calc(100cqw - 32px)); margin: 0 auto; }
.cli-chat-scroll .cli-chat-column { padding-top: 40px; padding-bottom: 20px; }
.cli-chat--empty .cli-chat-scroll { display: flex; align-items: center; }
.cli-chat-welcome { display: flex; flex-direction: column; align-items: center; gap: 16px; padding: 20px 0; text-align: center; }
.cli-chat-welcome > svg { color: var(--color-text-secondary); }
.cli-chat-welcome h2 { margin: 0; font-size: 16px; font-weight: var(--sh-weight-emphasis); }
.cli-chat-turn-list { padding-inline: var(--chat-transcript-inset); overflow-anchor: none; }
.cli-chat-pending { display: flex; flex-direction: column; gap: 20px; margin-inline: var(--chat-transcript-inset); padding-bottom: 20px; }
.cli-chat :deep(.cli-chat-user) { gap: 2px; padding-bottom: 0; }
.cli-chat :deep(.cli-chat-user-bubble) { max-width: 80%; padding: 10px 14px; border-radius: 12px; background: var(--color-bg-primary); font-size: 13px; font-variation-settings: 'opsz' 13; line-height: 20px; }
.cli-chat :deep(.cli-chat-message-actions) { gap: 4px; padding-right: 0; }
.cli-chat :deep(.cli-chat-message-actions button) { width: 24px; height: 24px; }
.cli-chat :deep(.cli-chat-message-actions svg) { width: 14px; height: 14px; }
.cli-chat :deep(.cli-chat-message-editor textarea) { font-size: 13px; line-height: 20px; }
.cli-chat :deep(.cli-chat-icon-button) { display: grid; place-items: center; flex: 0 0 auto; width: 24px; height: 24px; padding: 0; border: 0; border-radius: 4px; background: transparent; color: var(--color-text-secondary); cursor: pointer; }
.cli-chat :deep(.cli-chat-icon-button:hover) { background: var(--color-bg-hover); color: var(--color-text-primary); }
.cli-chat :deep(.cli-chat-thinking-toggle) { display: inline-flex; align-items: center; gap: 4px; align-self: flex-start; padding: 2px 4px; border: 0; border-radius: 4px; background: transparent; color: var(--color-text-secondary); font: inherit; font-size: 13px; font-variant-numeric: tabular-nums; cursor: pointer; }
.cli-chat :deep(.cli-chat-thinking-toggle:hover) { color: var(--color-text-primary); background: var(--color-bg-hover); }
.cli-chat :deep(.markdown-body p) { margin: 0 0 10px; }
.cli-chat :deep(.markdown-body :is(ul, ol)) { margin: 0 0 10px; padding-left: 20px; }
.cli-chat :deep(.markdown-body li) { margin: 3px 0; }
.cli-chat :deep(.markdown-body li > p) { margin: 0; }
.cli-chat :deep(.markdown-body :is(pre, code)) { font-size: 12px; }
.cli-chat :deep(.markdown-body pre) { line-height: 20px; }
.cli-chat :deep(.markdown-body table) { margin: 12px 0; border-radius: 6px; font-size: 0.928571em; line-height: 20px; }
.cli-chat :deep(.markdown-body :is(th, td)) { min-width: 72px; padding: 6px 8px; }
.cli-chat :deep(.markdown-body tr:first-child > :first-child) { border-top-left-radius: 5px; }
.cli-chat :deep(.markdown-body tr:first-child > :last-child) { border-top-right-radius: 5px; }
.cli-chat :deep(.markdown-body tbody > tr:last-child > :first-child) { border-bottom-left-radius: 5px; }
.cli-chat :deep(.markdown-body tbody > tr:last-child > :last-child) { border-bottom-right-radius: 5px; }
.cli-chat :deep(.cli-chat-step-disclosure > .cli-chat-step) { gap: 4px; padding: 4px 0; font-size: 13px; line-height: 20px; }
.cli-chat :deep(.workspace-file-link) { display: inline; text-decoration: none; }
.cli-chat :deep(.workspace-file-link .tree-kind-icon) { display: inline-flex; width: 14px; height: 14px; margin-right: 4px; vertical-align: -2px; }
.cli-chat :deep(.workspace-file-link:hover) { text-decoration: underline; }
.cli-chat :deep(:not(pre) > code) { color: var(--color-accent-yellow); overflow-wrap: anywhere; }
.cli-chat :deep(.cli-chat-note) { margin: 0; color: var(--color-text-secondary); font-size: 12.5px; }
.cli-chat :deep(.cli-chat-error) { color: var(--color-accent-red); }
.cli-chat-dock, .cli-chat-history-dock { grid-column: 1; grid-row: 2; container-type: inline-size; }
.cli-chat-dock { padding-top: 8px; padding-bottom: 16px; }
.cli-chat-history-dock { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px; flex: none; min-height: 48px; padding: 8px 24px; border-top: 1px solid var(--color-border); color: var(--color-text-secondary); font-size: 12px; }
.cli-chat-popover { display: flex; flex-direction: column; max-height: 320px; margin-bottom: 6px; padding: 4px; overflow-y: auto; border: 1px solid var(--color-border); border-radius: 12px; background: var(--color-bg-secondary); box-shadow: none; }
.cli-chat-popover-title { display: flex; align-items: center; justify-content: space-between; padding: 2px 4px 4px 8px; color: var(--color-text-secondary); font-size: 12px; }
.cli-chat-option { display: flex; align-items: center; gap: 10px; min-height: 30px; padding: 4px 8px; border: 0; border-radius: 4px; background: transparent; color: var(--color-text-primary); font: inherit; font-size: 13px; text-align: left; cursor: pointer; }
.cli-chat-option:hover, .cli-chat-option.active { background: var(--color-bg-hover); }
.cli-chat-option-label { flex: 0 0 auto; }
.cli-chat-option-detail { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--color-text-secondary); font-size: 12px; }
.cli-chat-option-check { flex: 0 0 auto; margin-left: auto; }
.cli-chat-model-controls { margin-left: auto; }
.cli-chat-composer-footer { display: flex; align-items: center; gap: 6px; min-width: 0; min-height: 22px; margin-top: 4px; padding: 0 12px; }
.cli-chat-directory { display: inline-flex; align-items: center; gap: 6px; min-width: 0; padding: 0; border: 0; border-radius: 4px; background: transparent; color: var(--color-text-secondary); font: inherit; font-size: 11px; line-height: 20px; cursor: pointer; }
.cli-chat-directory svg { flex: none; }
.cli-chat-directory span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.cli-chat-footer-actions { display: flex; align-items: center; flex: none; gap: 4px; margin-left: auto; }
.cli-chat-footer-actions :deep(button) { width: 22px; height: 22px; min-height: 0; padding: 0; }
.cli-chat-voice { display: grid; place-items: center; flex: none; width: 28px; height: 28px; padding: 0; border: 0; border-radius: 4px; background: transparent; color: var(--color-text-secondary); cursor: pointer; }
.cli-chat-directory:hover, .cli-chat-voice:hover { background: var(--color-bg-hover); color: var(--color-text-primary); }
.cli-chat-voice.listening { color: var(--color-accent-red); }
.cli-chat-voice:disabled { opacity: .55; cursor: default; }
.cli-chat :deep(.cli-chat-spin) { animation: cli-chat-spin 1s linear infinite; }
@keyframes cli-chat-spin { to { transform: rotate(360deg); } }
@media (max-width: 639px) { .cli-chat-column { width: min(var(--chat-content-max-width), calc(100cqw - 24px)); } }
@media (max-width: 700px) { .cli-chat-history-dock { padding: 8px 14px; } }
@media (prefers-reduced-motion: reduce) { .cli-chat :deep(.cli-chat-spin) { animation: none; } }
</style>
