import { createApp, nextTick, reactive } from 'vue'
import { saveTerminalDraft, readTerminalDraft } from '@/lib/terminalDraftStorage'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import ChatWorkspace from './ChatWorkspace.vue'
import type { CliNativeConversationSummary, TerminalSession } from '@/types'

const mocks = vi.hoisted(() => ({ defaults: vi.fn(), settings: vi.fn(), model: vi.fn(), fast: vi.fn(), list: vi.fn(), switch: vi.fn(), resume: vi.fn(), send: vi.fn(), active: vi.fn(), save: vi.fn(), ready: vi.fn() }))
let complete: (id: string, nativeId: string) => void
vi.mock('@/lib/tauri', () => ({ backend: {
  listCliConversations: mocks.list, readCliHistoryControls: mocks.defaults,
  onCliTurnCompleted: async (handler: typeof complete) => { complete = handler; return () => {} },
} }))
vi.mock('@/components/CliChatView.vue', () => ({ default: {
  setup: () => ({ attachmentPrefix }),
  props: ['session', 'history', 'draft', 'submitHistory', 'historySettings'], emits: ['update:draft', 'draft-paste', 'update:historySettings'],
  template: '<div data-testid="history-view">{{ history.title }}<template v-if="history.resumeSupported"><textarea :value="draft" @input="$emit(\'update:draft\', $event.target.value)" @paste="$emit(\'draft-paste\', $event)" /><button data-testid="send-history" @click="submitHistory(attachmentPrefix.text + draft)">发送</button><button data-testid="history-model" @click="$emit(\'update:historySettings\', { ...historySettings, model: { id: \'model-b\', label: \'Model B\', efforts: [], defaultEffort: null, description: \'\' }, effort: \'high\' })">选择模型</button><button data-testid="history-fast" @click="$emit(\'update:historySettings\', { ...historySettings, fast: true })">Fast</button></template><slot name="history-actions" /></div>',
} }))
const closeSession = vi.fn()
vi.mock('@/components/TerminalPane.vue', () => ({ default: {
  data: () => ({ closingSessionIds: {} }),
  methods: { waitForSessionReady: mocks.ready, applyChatSettings: mocks.settings, closeSession: (id: string) => closeSession(id) },
  template: '<div data-testid="live-terminal" />',
} }))
vi.mock('@/components/EditorPane.vue', () => ({ default: { template: '<div data-testid="editor" />' } }))
vi.mock('@/components/ExplorerPane.vue', () => ({ default: { template: '<div class="explorer-panel" />' } }))
vi.mock('@/stores/workspace', () => ({ useWorkspaceStore: () => state }))
const state = reactive({
  cliTerminalSessions: [] as TerminalSession[], activeCliSessionId: '', activeCliSelectionRevision: 0,
  activeCliTerminalSession: null, activeTab: null, settings: { hiddenCliProviderIds: [] as string[], explorerVisible: true, conversationSidebarVisible: true, panelLayout: { previewWidth: 520, explorerWidth: 180 } },
  setPanelLayoutSize: vi.fn((key: 'previewWidth' | 'explorerWidth', width: number) => { state.settings.panelLayout[key] = width }),
  saveSettings: vi.fn().mockResolvedValue(undefined),
  workspace: { rootPath: 'D:/Current', name: 'Current' }, switchWorkspace: mocks.switch, resumeNativeCliConversation: mocks.resume,
  sendTerminalConversationMessage: mocks.send, showErrorMessage: vi.fn(),
  setTerminalDraft: vi.fn(),
  setActiveTerminalSession: mocks.active, invalidateTerminalSelection: vi.fn(), setNewConversationDialogOpen: vi.fn(), openProject: vi.fn(),
})
const attachmentPrefix = reactive({ text: '' })
const record = (id: string, providerKind = 'codex'): CliNativeConversationSummary => ({
  id, providerKind, nativeSessionId: id, title: id, summary: '', cwd: 'D:/Current', createdAt: '', updatedAt: '2026-10-30T08:00:00Z', messageCount: 2, sourcePath: id, resumeSupported: providerKind !== 'dsh',
})
let app: ReturnType<typeof createApp>
let host: HTMLDivElement
beforeEach(async () => {
  setActivePinia(createPinia())
  vi.clearAllMocks()
  localStorage.clear()
  attachmentPrefix.text = ''
  state.cliTerminalSessions = []
  state.settings.hiddenCliProviderIds = []
  state.activeCliSessionId = ''
  state.activeCliSelectionRevision = 0
  state.workspace.rootPath = 'D:/Current'
  state.settings.panelLayout = { previewWidth: 520, explorerWidth: 180 }
  mocks.list.mockResolvedValue([record('Codex history'), record('DSH history', 'dsh'), { ...record('Other history', 'kimi'), cwd: 'D:/Other' }])
  mocks.switch.mockResolvedValue(true)
  mocks.resume.mockResolvedValue({ id: 'resumed' })
  mocks.send.mockResolvedValue(true)
  mocks.ready.mockResolvedValue(true)
  mocks.settings.mockResolvedValue(true)
  mocks.defaults.mockResolvedValue({ provider: 'codex', model: null, effort: null, models: [], context: null, canSelectModel: false })
  host = document.createElement('div')
  document.body.append(host)
  app = createApp(ChatWorkspace)
  app.mount(host)
  await vi.waitFor(() => expect(host.querySelectorAll('.chat-history-row')).toHaveLength(2))
})
afterEach(() => { app.unmount(); host.remove() })

function pointer(target: EventTarget, type: string, values: Record<string, number> = {}) {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, buttons: 1, ...values })
  Object.defineProperty(event, 'pointerId', { value: values.pointerId ?? 7 })
  target.dispatchEvent(event)
}

it('resizes all chat boundaries from their rendered widths and stops on blur or pointer cancellation', async () => {
  window.dispatchEvent(new Event('superhigh:chat-preview'))
  await nextTick()
  const bounds = (selector: string, width: number) => {
    const element = host.querySelector<HTMLElement>(selector)!
    vi.spyOn(element, 'getBoundingClientRect').mockReturnValue({ width } as DOMRect)
    return element
  }
  const root = bounds('.chat-workspace', 2000)
  bounds('.chat-history-sidebar', 258)
  bounds('.chat-workspace-preview', 700)
  bounds('.explorer-panel', 180)
  const separators = host.querySelectorAll('[role="separator"]')
  expect(separators).toHaveLength(3)
  pointer(separators[0], 'pointerdown', { clientX: 258 })
  pointer(window, 'pointermove', { clientX: 310, pointerId: 8 })
  expect(root.style.getPropertyValue('--chat-history-width')).toBe('288px')
  pointer(window, 'pointermove', { clientX: 310 })
  await nextTick()
  expect(root.style.getPropertyValue('--chat-history-width')).toBe('310px')
  window.dispatchEvent(new Event('blur'))
  pointer(window, 'pointermove', { clientX: 350 })
  await nextTick()
  expect(root.style.getPropertyValue('--chat-history-width')).toBe('310px')
  pointer(separators[1], 'pointerdown', { clientX: 1300 })
  pointer(window, 'pointermove', { clientX: 1250 })
  expect(state.settings.panelLayout.previewWidth).toBe(750)
  pointer(window, 'pointerup')
  pointer(separators[2], 'pointerdown', { clientX: 1820 })
  pointer(window, 'pointermove', { clientX: 1780 })
  expect(state.settings.panelLayout.explorerWidth).toBe(220)
  pointer(window, 'pointercancel')
  pointer(window, 'pointermove', { clientX: 1600 })
  expect(state.settings.panelLayout.explorerWidth).toBe(220)
  expect(state.saveSettings).toHaveBeenCalledTimes(2)
  expect(document.documentElement.classList.contains('is-resizing-panels')).toBe(false)
})

it('balances the chat and preview panels on double click', async () => {
  window.dispatchEvent(new Event('superhigh:chat-preview'))
  await nextTick()
  vi.spyOn(host.querySelector<HTMLElement>('.chat-workspace-main')!, 'getBoundingClientRect').mockReturnValue({ width: 1000 } as DOMRect)
  vi.spyOn(host.querySelector<HTMLElement>('.chat-workspace-preview')!, 'getBoundingClientRect').mockReturnValue({ width: 400 } as DOMRect)
  host.querySelector<HTMLElement>('.chat-preview-resizer')!.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
  expect(state.setPanelLayoutSize).toHaveBeenCalledWith('previewWidth', 700)
  expect(state.saveSettings).toHaveBeenCalledTimes(1)
})

async function draftMessage(text = '继续分析') {
  const input = host.querySelector('textarea')!
  input.value = text
  input.dispatchEvent(new Event('input'))
  await nextTick()
}

it('keeps the selected history and draft during passive restoration of a live session', async () => {
  host.querySelector<HTMLButtonElement>('.chat-history-row')!.click()
  await nextTick()
  await draftMessage('别跳走')
  state.activeCliSessionId = 'restored-in-background'
  await nextTick()
  expect(host.querySelector('[data-testid="history-view"]')?.textContent).toContain('Codex history')
  expect(host.querySelector('textarea')?.value).toBe('别跳走')
})

it('restores a history draft after leaving and remounting chat mode', async () => {
  host.querySelector<HTMLButtonElement>('.chat-history-row')!.click()
  await nextTick()
  await draftMessage('模式往返保留')
  app.unmount()
  app = createApp(ChatWorkspace)
  app.mount(host)
  await vi.waitFor(() => expect(host.querySelectorAll('.chat-history-row')).toHaveLength(2))
  host.querySelector<HTMLButtonElement>('.chat-history-row')!.click()
  await nextTick()
  expect(host.querySelector('textarea')?.value).toBe('模式往返保留')
})

it('reads and drafts without launching a CLI, then resumes and sends only on message submission', async () => {
  host.querySelector<HTMLButtonElement>('.chat-history-row')!.click()
  await nextTick()
  expect(host.querySelector('[data-testid="history-view"]')?.textContent).toContain('Codex history')
  expect(mocks.switch).not.toHaveBeenCalled()
  expect(mocks.resume).not.toHaveBeenCalled()
  await draftMessage()
  expect(mocks.switch).not.toHaveBeenCalled()
  expect(mocks.resume).not.toHaveBeenCalled()
  expect(mocks.send).not.toHaveBeenCalled()
  expect(host.querySelector('.chat-resume-button')).toBeNull()
  host.querySelector<HTMLButtonElement>('[data-testid="send-history"]')!.click()
  await vi.waitFor(() => expect(mocks.resume).toHaveBeenCalledWith(expect.objectContaining({ id: 'Codex history' })))
  expect(mocks.switch).not.toHaveBeenCalled()
  expect(mocks.send).toHaveBeenCalledTimes(1)
  expect(mocks.send).toHaveBeenCalledWith('resumed', '继续分析')
  expect(host.querySelector('[data-testid="history-view"]')).toBeNull()
})

it.each(['model', 'fast'])('defers a history %s selection until submission, preserving its draft', async action => {
  host.querySelector<HTMLButtonElement>('.chat-history-row')!.click()
  await nextTick()
  await draftMessage()
  expect(mocks.resume).not.toHaveBeenCalled()
  host.querySelector<HTMLButtonElement>(`[data-testid="history-${action}"]`)!.click()
  await nextTick()
  expect(mocks.resume).not.toHaveBeenCalled()
  expect(mocks.switch).not.toHaveBeenCalled()
  expect(mocks.settings).not.toHaveBeenCalled()
  expect(mocks.send).not.toHaveBeenCalled()
  expect(host.querySelector('textarea')?.value).toBe('继续分析')
  host.querySelector<HTMLButtonElement>('[data-testid="send-history"]')!.click()
  await vi.waitFor(() => expect(mocks.send).toHaveBeenCalledOnce())
  expect(mocks.settings).toHaveBeenCalledWith('resumed', action === 'model'
    ? expect.objectContaining({ model: expect.objectContaining({ id: 'model-b' }), effort: 'high' }) : { fast: true })
  expect(mocks.settings.mock.invocationCallOrder[0]).toBeLessThan(mocks.send.mock.invocationCallOrder[0])
})

it('limits the entire sidebar to this workspace and clears the old history view on switch', async () => {
  state.cliTerminalSessions = [
    { id: 'one', cwd: 'D:/Current', providerKind: 'codex', title: '', name: 'Current live' },
    { id: 'two', cwd: 'D:/Other', providerKind: 'grok', title: '', name: 'Other live' },
  ]
  await nextTick()
  const sidebar = host.querySelector('.chat-history-sidebar')!
  expect(sidebar.querySelectorAll('.chat-project-toggle')).toHaveLength(1)
  expect(sidebar.textContent).toContain('3 条会话')
  expect(sidebar.textContent).toContain('Current live')
  expect(sidebar.textContent).not.toContain('Other')
  expect(sidebar.querySelector('select')).toBeNull()
  expect(sidebar.querySelectorAll('.chat-history-date')).toHaveLength(1)
  expect(sidebar.querySelector('.chat-history-date')?.textContent).toContain('10月')
  expect(sidebar.querySelector('time')?.textContent).toMatch(/^\d{2}:\d{2}$/)
  sidebar.querySelector<HTMLButtonElement>('.chat-history-day button')!.click()
  await nextTick()
  await draftMessage('留在本项目')
  const input = sidebar.querySelector('input')!
  input.value = 'Other'
  input.dispatchEvent(new Event('input'))
  await nextTick()
  expect(sidebar.textContent).toContain('没有匹配的会话')
  state.workspace.rootPath = 'D:/Other'
  await nextTick()
  expect(input.value).toBe('')
  expect(host.querySelector('[data-testid="history-view"]')).toBeNull()
  expect(sidebar.textContent).toContain('Other history')
  expect(sidebar.textContent).toContain('Other live')
  expect(sidebar.textContent).not.toContain('Codex history')
  expect(sidebar.textContent).toContain('2 条会话')
  expect(readTerminalDraft('history:Codex history').text).toBe('留在本项目')
})

it('keeps date sections together across pages, with counts based on matching records', async () => {
  mocks.list.mockResolvedValue(Array.from({ length: 41 }, (_, i) => record('row-' + i)))
  host.querySelector<HTMLButtonElement>('[title="刷新会话"]')!.click()
  await vi.waitFor(() => expect(host.querySelectorAll('.chat-history-row')).toHaveLength(40))
  expect(host.querySelector('.chat-project-toggle')?.textContent).toContain('41 条会话')
  host.querySelector<HTMLButtonElement>('.chat-history-more')!.click()
  await nextTick()
  expect(host.querySelectorAll('.chat-history-row')).toHaveLength(41)
  expect(host.querySelectorAll('.chat-history-date')).toHaveLength(1)
  expect(host.querySelector('.chat-history-more')).toBeNull()
})

it('retains pending settings and the draft when native settings are not confirmed', async () => {
  mocks.settings.mockResolvedValue(false)
  host.querySelector<HTMLButtonElement>('.chat-history-row')!.click()
  await nextTick()
  await draftMessage()
  host.querySelector<HTMLButtonElement>('[data-testid="history-fast"]')!.click()
  await nextTick()
  host.querySelector<HTMLButtonElement>('[data-testid="send-history"]')!.click()
  await vi.waitFor(() => expect(mocks.settings).toHaveBeenCalledOnce())
  expect(mocks.send).not.toHaveBeenCalled()
  expect(host.querySelector('textarea')?.value).toBe('继续分析')
  mocks.settings.mockResolvedValue(true)
  host.querySelector<HTMLButtonElement>('[data-testid="send-history"]')!.click()
  await vi.waitFor(() => expect(mocks.send).toHaveBeenCalledOnce())
  expect(mocks.settings).toHaveBeenLastCalledWith('resumed', { fast: true })
})

it('cancels a pending history send when the workspace changes during defaults lookup', async () => {
  let finish!: (value: object) => void
  mocks.defaults.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
  host.querySelector<HTMLButtonElement>('.chat-history-row')!.click()
  await nextTick()
  await draftMessage()
  host.querySelector<HTMLButtonElement>('[data-testid="send-history"]')!.click()
  await nextTick()
  state.workspace.rootPath = 'D:/Other'
  await nextTick()
  finish({})
  await nextTick()
  expect(host.querySelector('[data-testid="history-view"]')).toBeNull()
  expect(mocks.switch).not.toHaveBeenCalled()
  expect(mocks.resume).not.toHaveBeenCalled()
  expect(mocks.send).not.toHaveBeenCalled()
})

it('preserves the draft across selection changes and a failed send', async () => {
  host.querySelector<HTMLButtonElement>('.chat-history-row')!.click()
  await nextTick()
  await draftMessage('保留这条消息')
  host.querySelectorAll<HTMLButtonElement>('.chat-history-row')[1].click()
  await nextTick()
  expect(host.querySelector('textarea')).toBeNull()
  host.querySelector<HTMLButtonElement>('.chat-history-row')!.click()
  await nextTick()
  expect(host.querySelector('textarea')?.value).toBe('保留这条消息')
  mocks.send.mockResolvedValue(false)
  host.querySelector<HTMLButtonElement>('[data-testid="send-history"]')!.click()
  await vi.waitFor(() => expect(mocks.send).toHaveBeenCalledTimes(1))
  expect(host.querySelector('textarea')?.value).toBe('保留这条消息')
  expect(host.querySelector('[data-testid="history-view"]')).not.toBeNull()
})

it('does not send to a stale selection when resume finishes late', async () => {
  let finish!: (value: { id: string }) => void
  mocks.resume.mockImplementation(() => new Promise(resolve => { finish = resolve }))
  host.querySelector<HTMLButtonElement>('.chat-history-row')!.click()
  await nextTick()
  await draftMessage()
  host.querySelector<HTMLButtonElement>('[data-testid="send-history"]')!.click()
  await vi.waitFor(() => expect(mocks.resume).toHaveBeenCalledTimes(1))
  host.querySelectorAll<HTMLButtonElement>('.chat-history-row')[1].click()
  await nextTick()
  finish({ id: 'resumed' })
  await nextTick()
  expect(mocks.send).not.toHaveBeenCalled()
  expect(host.querySelector('[data-testid="history-view"]')?.textContent).toContain('DSH history')
})

const liveRow = (id: string) => ({ id, cwd: 'D:/Current', providerKind: 'codex', title: id, name: id })
const topRows = () => [...host.querySelectorAll<HTMLButtonElement>('.chat-live-row .chat-history-row')]
const topLabels = () => topRows().map(row => row.textContent?.trim())

it('keeps background replies in place across consecutive exits until visited and left', async () => {
  state.cliTerminalSessions = [liveRow('A'), liveRow('B'), liveRow('C')]
  state.activeCliSessionId = 'C'
  await nextTick()
  complete('B', 'two')
  complete('A', 'one')
  await nextTick()
  expect(topLabels()).toEqual(['A新回复', 'B新回复', 'C已打开'])
  mocks.list.mockResolvedValue([record('codex:two'), record('codex:one'), record('other')])
  state.cliTerminalSessions.splice(1, 1)
  await vi.waitFor(() => expect(topLabels()).toEqual(['A新回复', 'B已结束', 'C已打开']))
  state.cliTerminalSessions.shift()
  await vi.waitFor(() => expect(topLabels()).toEqual(['A已结束', 'B已结束', 'C已打开']))
  expect(host.querySelectorAll('.chat-history-row')).toHaveLength(4)
  expect(host.querySelectorAll('.chat-live-close')).toHaveLength(1)
  topRows()[1].click()
  await nextTick()
  expect(host.querySelector('[data-testid="history-view"]')?.textContent).toContain('codex:two')
  expect(topRows()[1].classList.contains('active')).toBe(true)
  topRows()[2].click()
  await nextTick()
  expect(topLabels()).toEqual(['A已结束', 'C已打开'])
  expect(host.querySelector('.chat-history-day')?.textContent).toContain('codex:two')
})

it('follows the active session into history by exact path and respects subsequent navigation', async () => {
  const sourcePath = 'D:/logs/one.jsonl'
  state.cliTerminalSessions = [{ ...liveRow('A'), nativeConversationId: sourcePath }, liveRow('B')]
  state.activeCliSessionId = 'A'
  await nextTick()
  mocks.list.mockResolvedValue([{ ...record('matching'), sourcePath }, record('other')])
  state.cliTerminalSessions.shift()
  state.activeCliSessionId = 'B'
  await vi.waitFor(() => expect(host.querySelector('[data-testid="history-view"]')?.textContent).toContain('matching'))
  expect(topLabels()).toEqual(['A已结束', 'B已打开'])
  topRows()[1].click()
  await nextTick()
  expect(topLabels()).toEqual(['B已打开'])
  complete('B', 'two')
  await nextTick()
  topRows()[0].click()
  await nextTick()
  expect(topLabels()).toEqual(['B已打开'])
  state.workspace.rootPath = 'D:/Other'
  await nextTick()
  expect(topRows()).toHaveLength(0)
})

it('closes only the clicked live CLI and refreshes history after it exits', async () => {
  state.cliTerminalSessions = [
    { ...liveRow('A'), id: 'a', nativeConversationId: 'Codex history' },
    { id: 'b', cwd: 'D:/Current', providerKind: 'codex', title: '', name: 'B' },
  ]
  state.activeCliSessionId = 'a'
  await nextTick()
  const buttons = host.querySelectorAll<HTMLButtonElement>('.chat-live-close')
  expect(buttons).toHaveLength(2)
  expect(host.querySelector('.chat-history-day .chat-live-close')).toBeNull()
  buttons[1].click()
  await nextTick()
  expect(closeSession).toHaveBeenCalledTimes(1)
  expect(closeSession).toHaveBeenCalledWith('b')
  expect(mocks.list).toHaveBeenCalledTimes(1)
  expect(mocks.active).not.toHaveBeenCalled()
  closeSession.mockImplementationOnce(() => { state.cliTerminalSessions.splice(0, 1) })
  buttons[0].click()
  await vi.waitFor(() => expect(mocks.list).toHaveBeenLastCalledWith(true))
  expect(closeSession).toHaveBeenLastCalledWith('a')
  expect(topLabels()).toEqual(['B已打开'])
  expect(host.querySelector('.chat-live-close')?.getAttribute('aria-label')).toContain('B')
})

it('applies the terminal visibility settings to live sessions, history, counts and search', async () => {
  state.cliTerminalSessions = [{ id: 'a', cwd: 'D:/Current', providerKind: 'codex', title: 'Codex' }]
  state.settings.hiddenCliProviderIds = ['codex']
  await nextTick()
  expect(host.querySelector('.chat-project-toggle')?.textContent).toContain('1 条会话')
  expect(host.querySelectorAll('.chat-history-row')).toHaveLength(1)
  expect(host.querySelector('.chat-history-row')?.textContent).toContain('DSH history')
  const input = host.querySelector<HTMLInputElement>('input')!
  input.value = 'Codex history'
  input.dispatchEvent(new Event('input'))
  await nextTick()
  expect(host.querySelectorAll('.chat-history-row')).toHaveLength(0)
  expect(state.cliTerminalSessions).toHaveLength(1)
  state.settings.hiddenCliProviderIds = []
  await nextTick()
  expect(host.querySelectorAll('.chat-history-row')).toHaveLength(1)
  expect(host.querySelector('.chat-history-row')?.textContent).toContain('Codex history')
})

it('clears the original history text when the child submits text with attachment paths', async () => {
  saveTerminalDraft('history:Codex history', { text: '现有草稿' })
  host.querySelector<HTMLButtonElement>('.chat-history-row')!.click()
  await nextTick()
  // Simulate the child serializing its attachments at submission.
  attachmentPrefix.text = '图片路径：D:/Other/.superhigh/pasted-images/image.png\n'
  host.querySelector<HTMLButtonElement>('[data-testid="send-history"]')!.click()
  await vi.waitFor(() => expect(mocks.send).toHaveBeenCalledOnce())
  expect(mocks.send).toHaveBeenCalledWith('resumed', '图片路径：D:/Other/.superhigh/pasted-images/image.png\n现有草稿')
  expect(readTerminalDraft('history:Codex history').text).toBe('')
})

it.each([false, true])('applies current CLI defaults before history send (explicit model: %s)', async explicit => {
  const model = { id: 'configured-model', label: 'Configured', efforts: [], defaultEffort: 'high', description: '' }
  mocks.defaults.mockResolvedValue({ provider: 'codex', model: model.id, effort: 'high', serviceTier: 'priority', models: [model], context: null, canSelectModel: true })
  host.querySelector<HTMLButtonElement>('.chat-history-row')!.click()
  await nextTick()
  expect(mocks.resume).not.toHaveBeenCalled()
  await draftMessage()
  if (explicit) {
    host.querySelector<HTMLButtonElement>('[data-testid="history-model"]')!.click()
    await nextTick()
  }
  host.querySelector<HTMLButtonElement>('[data-testid="send-history"]')!.click()
  await vi.waitFor(() => expect(mocks.send).toHaveBeenCalledOnce())
  expect(mocks.defaults).toHaveBeenCalledWith('codex', 'D:/Current')
  expect(mocks.settings).toHaveBeenCalledWith('resumed', { model: expect.objectContaining({ id: explicit ? 'model-b' : 'configured-model' }), effort: 'high', fast: true })
})

it('keeps the history view and draft visible while resume and send are pending', async () => {
  let finish!: (value: { id: string }) => void
  mocks.resume.mockImplementation(() => new Promise(resolve => { finish = resolve }))
  host.querySelector<HTMLButtonElement>('.chat-history-row')!.click()
  await nextTick()
  await draftMessage()
  host.querySelector<HTMLButtonElement>('[data-testid="send-history"]')!.click()
  await vi.waitFor(() => expect(mocks.resume).toHaveBeenCalledTimes(1))
  expect(host.querySelector('[data-testid="history-view"]')).not.toBeNull()
  expect(host.querySelector('[role="status"]')?.textContent).toContain('正在连接 CLI，保留当前对话')
  expect(host.querySelector('textarea')?.value).toBe('继续分析')
  finish({ id: 'resumed' })
  await vi.waitFor(() => expect(host.querySelector('[data-testid="history-view"]')).toBeNull())
})

it('keeps the history and draft when the resumed CLI is not ready', async () => {
  mocks.ready.mockResolvedValue(false)
  host.querySelector<HTMLButtonElement>('.chat-history-row')!.click()
  await nextTick()
  await draftMessage('等待发送')
  host.querySelector<HTMLButtonElement>('[data-testid="send-history"]')!.click()
  await vi.waitFor(() => expect(state.showErrorMessage).toHaveBeenCalledWith(expect.stringContaining('尚未准备好')))
  expect(mocks.send).not.toHaveBeenCalled()
  expect(host.querySelector('textarea')?.value).toBe('等待发送')
})

it('adds selected code and plain paths to the current history draft without starting a CLI', async () => {
  host.querySelector<HTMLButtonElement>('.chat-history-row')!.click()
  await nextTick()
  await draftMessage('现有草稿')
  window.dispatchEvent(new CustomEvent('superhigh:add-selection-to-chat', {
    detail: { source: '查看选取内容 D:/Other/test.ps1 第 2 行到第 4 行', text: '  const value = 1  ' },
  }))
  await nextTick()
  const expected = '现有草稿\n\n查看选取内容 D:/Other/test.ps1 第 2 行到第 4 行:\n```\nconst value = 1\n```'
  expect(host.querySelector('textarea')?.value).toBe(expected)
  window.dispatchEvent(new CustomEvent('superhigh:add-selection-to-chat', {
    detail: { insertMode: 'plain', text: 'src/test.ts' },
  }))
  await nextTick()
  expect(host.querySelector('textarea')?.value).toBe(expected + '\n\nsrc/test.ts')
  host.querySelectorAll<HTMLButtonElement>('.chat-history-row')[1]!.click()
  await nextTick()
  window.dispatchEvent(new CustomEvent('superhigh:add-selection-to-chat', { detail: { text: '不可恢复记录' } }))
  host.querySelector<HTMLButtonElement>('.chat-history-row')!.click()
  await nextTick()
  expect(host.querySelector('textarea')?.value).toBe(expected + '\n\nsrc/test.ts')
  expect(mocks.resume).not.toHaveBeenCalled()
  expect(mocks.send).not.toHaveBeenCalled()
  expect(mocks.switch).not.toHaveBeenCalled()
})
