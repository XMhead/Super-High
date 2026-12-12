import { createApp, h, nextTick, reactive, ref } from 'vue'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import CliChatView from './CliChatView.vue'
import { useSideChats } from '@/stores/sideChats'
import { forgetCliDelivery, pendingCliMessages, queueCliMessage, removePendingCliMessage } from '@/lib/cliChatDelivery'
vi.mock('./GitDiffViewer.vue', () => ({ default: { props: ['path', 'oldText', 'newText'], template: '<div class="diff-stub" />' } }))
import * as markdownRenderer from '@/lib/markdown'
const markdownRender = vi.spyOn(markdownRenderer, 'renderMarkdown')

const mocks = vi.hoisted(() => ({ historyModels: vi.fn(), controlsAvailable: false, controls: vi.fn(), selectFiles: vi.fn(), ui: vi.fn(), questions: vi.fn(), reply: vi.fn(), historyRead: vi.fn(), read: vi.fn(), readSubagent: vi.fn(), write: vi.fn(), send: vi.fn(), append: vi.fn(), openSide: vi.fn(), sendSide: vi.fn(), resolve: vi.fn(async (_path: string): Promise<{ path: string; isFile: boolean } | null> => null), openFile: vi.fn(), openFolder: vi.fn(), error: vi.fn() }))
vi.mock('@/lib/tauri', () => ({ isTauri: () => true, backend: { readTerminalChatPage: async (id: string, revision: string | null, limit: number, known: Record<string, string>) => {
  const transcript = await mocks.read(id, limit)
  const turns = transcript?.turns.slice(-limit) ?? []
  const versions = Object.fromEntries(turns.map((turn: { id: string }) => [turn.id, JSON.stringify(turn)]))
  const current = JSON.stringify({ ...transcript, turns })
  return { revision: current, hasMore: (transcript?.turns.length ?? 0) > limit, versions, order: turns.map((turn: { id: string }) => turn.id),
    transcript: revision === current ? null : { ...transcript, turns: turns.filter((turn: { id: string }) => known[turn.id] !== versions[turn.id]) } }
}, get readTerminalChatControls() { return mocks.controlsAvailable ? mocks.controls : undefined }, listCliHistoryModels: mocks.historyModels, readCliChatUi: mocks.ui, listCliPlanRequests: mocks.questions, replyCliPlan: mocks.reply, readCliConversationChat: mocks.historyRead, resolveTerminalPath: mocks.resolve, openUrl: vi.fn(), getAppStorageInfo: async () => ({ dataDir: 'D:/data' }),
  selectFiles: mocks.selectFiles, fileSizes: async (paths: string[]) => paths.map(() => 828), readImageAsDataUrl: async () => '',
  openCodexSideChat: mocks.openSide, sendCodexSideMessage: mocks.sendSide,
  readCodexSubagentChat: mocks.readSubagent,
  readCodexSideChat: async () => ({ turns: [], running: true, error: '' }),
  savePastedImage: async (cwd: string, _data: string, name: string) => `${cwd}/.superhigh/pasted-images/${name}`,
  readCliHistoryControls: async () => ({ provider: 'codex', model: 'configured-model', effort: 'high', models: await mocks.historyModels() ?? [], context: null, canSelectModel: true }),
  readFile: async () => { throw new Error('No such file or directory (os error 2)') } } }))
vi.mock('@/stores/workspace', () => ({ useWorkspaceStore: () => ({
  get settingsOpen() { return visibility.settingsOpen },
  settings,
  get terminalConversationReplyPending() { return { s1: !!recovery.message } },
  get terminalConversation() { return { s1: recovery.message ? [recovery.message] : [] } },
  writeTerminalInput: mocks.write, sendTerminalConversationMessage: async (id: string, text: string, options?: unknown) => {
    const message = queueCliMessage(id, text)
    try {
      const sent = await (options ? mocks.send(id, text, options) : mocks.send(id, text))
      if (!sent) removePendingCliMessage(id, message.id)
      return sent
    } catch (error) { removePendingCliMessage(id, message.id); throw error }
  },
  appendTerminalConversationMessage: mocks.append, openTerminalFileLink: mocks.openFile, openPath: mocks.openFolder, showErrorMessage: mocks.error,
  bindTerminalChatSource: vi.fn(),
}) }))

const visibility = reactive({ settingsOpen: false })
const settings = reactive({ cliChatDetail: 'all' })
const recovery = reactive({ message: null as null | { id: string; role: string; content: string; timestamp: string } })
const session = { id: 's1', providerKind: 'codex', cwd: 'D:/demo', title: 'Codex' }
let app: ReturnType<typeof createApp>
let host: HTMLDivElement
let screen: string[] = []

beforeEach(() => {
  setActivePinia(createPinia())
  vi.clearAllMocks()
  forgetCliDelivery('s1')
  mocks.send.mockReset().mockResolvedValue(true)
  localStorage.clear()
  mocks.write.mockReset()
  mocks.controlsAvailable = false
  visibility.settingsOpen = false
  settings.cliChatDetail = 'all'
  recovery.message = null
  screen = []
  mocks.questions.mockResolvedValue([])
  mocks.ui.mockResolvedValue({ revision: 0, lines: [] })
  mocks.controls.mockResolvedValue({ provider: 'codex', model: null, effort: null, models: [], context: null, canSelectModel: false, serviceTier: 'default', settingsRevision: 0 })
  mocks.read.mockResolvedValue({ model: 'gpt-6.1-sol high', turns: [{
    id: 't1', prompt: 'say hi', startedAt: 0, completedAt: 72_000, durationMs: 72_000, interrupted: false, answer: '**hi**',
    steps: [{ kind: 'tool', title: '运行命令', detail: 'ls' }],
  }] })
  host = document.createElement('div')
  document.body.append(host)
  app = createApp(CliChatView, { session, screenRevision: 0, screenLines: () => screen.map(text => ({ text, highlighted: false })) })
  app.mount(host)
})
afterEach(() => { app.unmount(); host.remove(); vi.useRealTimers() })

it('routes inline /side to a selected preview conversation without submitting to the main CLI', async () => {
  mocks.openSide.mockResolvedValue({ state: 'accepted', threadId: 'side-1' })
  mocks.sendSide.mockResolvedValue({ state: 'accepted' })
  const input = host.querySelector<HTMLTextAreaElement>('.cli-chat-input')!
  input.value = '/side separate question'
  input.dispatchEvent(new Event('input', { bubbles: true }))
  await nextTick()
  host.querySelector<HTMLButtonElement>('.cli-chat-send')!.click()
  await vi.waitFor(() => expect(useSideChats().selected.s1).toBe('side-1'))
  await vi.waitFor(() => expect(input.value).toBe(''))
  expect(mocks.sendSide).toHaveBeenCalledWith('s1', 'side-1', 'separate question')
  expect(mocks.send).not.toHaveBeenCalled()
  expect(mocks.write).not.toHaveBeenCalled()
})

it('reads native menus from the backend without a terminal renderer and waits for command receipt before Enter', async () => {
  app.unmount()
  vi.useFakeTimers()
  const nativeInteraction = vi.fn()
  mocks.write.mockImplementation(async (text: string) => {
    if (text.endsWith('/model')) setTimeout(() => { mocks.ui.mockResolvedValue({ revision: 1, lines: [{ text: '› /model', highlighted: false }] }) }, 350)
    if (text === '\r') mocks.ui.mockResolvedValue({ revision: 2, lines: [
      { text: '› 1. GPT-6.1-Sol (current)', highlighted: false }, { text: '  2. GPT-6-Astra', highlighted: false }, { text: 'Enter to select · Esc to cancel', highlighted: false },
    ] })
  })
  app = createApp(CliChatView, { session, onNativeInteraction: nativeInteraction })
  app.mount(host)
  host.querySelector<HTMLButtonElement>('.cli-chat-model')!.click()
  await vi.advanceTimersByTimeAsync(250)
  expect(mocks.write.mock.calls.map(call => call[0])).toEqual(['\u001b[F\u0015/model'])
  await vi.advanceTimersByTimeAsync(350)
  expect(mocks.write.mock.calls.map(call => call[0])).toContain('\r')
  expect(host.querySelector('[role=listbox]')?.textContent).toContain('GPT-6-Astra')
  expect(host.querySelector('.terminal-host, .xterm')).toBeNull()
  expect(nativeInteraction).not.toHaveBeenCalled()
})

it('renders shared Markdown and ANSI in answers and tool output', async () => {
  const original = await mocks.read()
  mocks.read.mockResolvedValue({ ...original, turns: [{ ...original.turns[0], answer: '# 标题\n\n```ansi\n\x1b[31m红色\x1b[0m\n```',
    steps: [{ kind: 'tool', title: '运行命令', detail: 'test', output: '\x1b[32m绿色\x1b[0m' }] }] })
  remountWithClock()
  await vi.advanceTimersByTimeAsync(0)
  expect(host.querySelector('.cli-chat-answer-body h1')?.textContent).toBe('标题')
  expect(host.querySelector('.cli-chat-answer-body .sh-ansi-preview span')?.getAttribute('style')).toContain('terminal-ansi-red')
  host.querySelector<HTMLButtonElement>('.cli-chat-thinking-toggle')!.click()
  await nextTick()
  expect(host.querySelector('.cli-chat-step-output')).toBeNull()
  const tool = host.querySelector<HTMLDetailsElement>('.cli-chat-step-disclosure')!
  tool.open = true
  tool.dispatchEvent(new Event('toggle'))
  await nextTick()
  expect(host.querySelector('.cli-chat-step-output span')?.getAttribute('style')).toContain('terminal-ansi-green')
})

it('keeps the timeline readable when an optional native menu snapshot is unavailable', async () => {
  app.unmount()
  vi.useFakeTimers()
  mocks.ui.mockResolvedValue(null)
  app = createApp(CliChatView, { session })
  app.mount(host)
  await vi.advanceTimersByTimeAsync(1500)
  expect(host.querySelector('.cli-chat-answer-body')?.textContent).toContain('hi')
  expect(host.querySelector('textarea')).not.toBeNull()
})

it('keeps a compact outline available at narrow widths with direct jumps and no search, toggle or statistics', async () => {
  let paneWidth = 1200
  const callbacks: Array<() => void> = []
  const width = vi.spyOn(Element.prototype, 'clientWidth', 'get').mockImplementation(function (this: Element) { return this.classList.contains('cli-chat') ? paneWidth : 0 })
  vi.stubGlobal('ResizeObserver', class { constructor(callback: () => void) { callbacks.push(callback) } observe() {} disconnect() {} })
  try {
    remountWithClock()
    await vi.advanceTimersByTimeAsync(1)
    expect(host.querySelector('.cli-chat-outline')).not.toBeNull()
    expect(host.querySelector('.cli-chat-outline header, .cli-chat-outline small')).toBeNull()
    expect(host.querySelector('.cli-chat-reader-toolbar input, [title="对话目录"]')).toBeNull()
    expect(host.querySelector('.cli-chat-outline')?.textContent?.trim()).toBe('say hi')
    const target = host.querySelector<HTMLElement>('[data-turn-id="t1"]')!
    const jump = vi.fn()
    target.scrollIntoView = jump
    host.querySelector<HTMLButtonElement>('.cli-chat-outline button')!.click()
    expect(jump).toHaveBeenCalledWith({ block: 'start', behavior: 'auto' })
    paneWidth = 400
    callbacks.forEach(callback => callback())
    await nextTick()
    expect(host.querySelector('.cli-chat-outline')).not.toBeNull()
  } finally { width.mockRestore(); vi.unstubAllGlobals() }
})

it('does not repeat commentary as an answer when an incomplete log settles', async () => {
  screen = ['❯ ']
  mocks.read.mockResolvedValue({ turns: [{ id: 'progress', prompt: 'inspect', startedAt: Date.now(), completedAt: null,
    answer: '', steps: [{ kind: 'text', title: '说明', detail: '正在检查同步链路。' }] }] })
  remountWithClock()
  await vi.advanceTimersByTimeAsync(3000)
  expect(host.querySelectorAll('.cli-chat-interim')).toHaveLength(1)
  expect(host.querySelector('.cli-chat-answer')).toBeNull()
})

it('renders growing replies before completion and keeps one answer after the native log catches up', async () => {
  const turn = { id: 'stream', prompt: 'write an explanation', startedAt: Date.now(), completedAt: null as number | null,
    answer: '第一段', steps: [{ kind: 'text', title: '说明', detail: '我先检查。' }] }
  mocks.read.mockResolvedValue({ turns: [turn] })
  remountWithClock()
  await vi.advanceTimersByTimeAsync(0)
  expect(host.querySelector('.cli-chat-answer-body')?.textContent?.trim()).toBe('第一段')
  mocks.read.mockResolvedValue({ turns: [{ ...turn, answer: '第一段\n\n第二段' }] })
  await vi.advanceTimersByTimeAsync(300)
  expect(host.querySelectorAll('.cli-chat-answer-body')).toHaveLength(1)
  expect(host.querySelector('.cli-chat-answer-body')?.textContent).toContain('第二段')
  expect(host.querySelector('.cli-chat-answer-meta')).toBeNull()
  mocks.read.mockResolvedValue({ turns: [{ ...turn, answer: '第一段\n\n第二段\n\n结束。', completedAt: Date.now() }] })
  await vi.advanceTimersByTimeAsync(300)
  expect(host.querySelectorAll('.cli-chat-answer-body')).toHaveLength(1)
  expect(host.querySelector('.cli-chat-answer-body')?.textContent).toContain('结束。')
  expect(host.querySelector('.cli-chat-usage time')).not.toBeNull()
})

it('lets authoritative native status revoke a prior idle-screen guess and waits for native completion', async () => {
  screen = ['›', '? for shortcuts']
  const turn = { id: 'native-status', prompt: 'work', startedAt: Date.now(), completedAt: null as number | null,
    answer: 'live answer', steps: [], durationMs: null, interrupted: false }
  mocks.read.mockResolvedValue({ turns: [turn] })
  remountWithClock()
  await vi.advanceTimersByTimeAsync(1200)
  expect(host.querySelector('.cli-chat-answer-meta')).not.toBeNull()
  mocks.read.mockResolvedValue({ nativeTurnId: turn.id, turns: [turn] })
  await vi.advanceTimersByTimeAsync(1200)
  expect(host.querySelector('.cli-chat-answer-meta')).toBeNull()
  await vi.advanceTimersByTimeAsync(3000)
  expect(host.querySelector('.cli-chat-answer-meta')).toBeNull()
  mocks.read.mockResolvedValue({ nativeTurnId: turn.id, turns: [{ ...turn, completedAt: Date.now() }] })
  await vi.advanceTimersByTimeAsync(300)
  expect(host.querySelector('.cli-chat-answer-meta')).not.toBeNull()
})

it('keeps an independent model picker usable while an async question is pending', async () => {
  mocks.questions.mockResolvedValue([{ connection: 2, requestId: 'pending-menu-test', threadId: 'native', asyncQuestion: true,
    questions: [{ id: 'q', header: '', question: '继续？', options: [] }] }])
  screen = ['Select model', '› 1. GPT-6.1-Sol (current)', '  2. GPT-6-Astra', 'Enter to confirm · Esc to cancel']
  remountWithClock()
  await vi.advanceTimersByTimeAsync(0)
  expect(host.querySelector('.cli-session-questions')?.textContent).toContain('继续？')
  expect(host.querySelector('[role=listbox]')?.textContent).toContain('GPT-6-Astra')
})

it.each(['unfinished message', '/unfinished'])('preserves a %s draft while discovering the native model menu', async text => {
  remountWithClock()
  const input = host.querySelector<HTMLTextAreaElement>('textarea')!
  input.value = text
  input.dispatchEvent(new Event('input'))
  await nextTick()
  host.querySelector<HTMLButtonElement>('.cli-chat-model')!.click()
  await vi.advanceTimersByTimeAsync(350)
  expect(input.value).toBe(text)
  expect(mocks.write.mock.calls.map(call => call[0])).toContain('\u001b[F\u0015/model')
})

it('reports a native model rejection instead of leaving an unconfirmed selection displayed', async () => {
  remountWithClock()
  host.querySelector<HTMLButtonElement>('.cli-chat-model')!.click()
  await vi.advanceTimersByTimeAsync(300)
  mocks.read.mockResolvedValue({ model: 'gpt-current high', turns: [{ id: 'rejected-model', prompt: '/model custom',
    answer: 'API error: 503 Service temporarily unavailable · model not changed', startedAt: Date.now(), completedAt: Date.now(), durationMs: 1, steps: [] }] })
  await vi.advanceTimersByTimeAsync(1200)
  expect(host.querySelector('.cli-chat-error')?.textContent).toContain('模型未切换')
  expect(host.querySelector('.cli-chat-model')?.textContent).toContain('GPT-current high')
})

function remountWithClock() {
  app.unmount()
  vi.useFakeTimers()
  app = createApp(CliChatView, { session, screenRevision: 0, screenLines: () => screen.map(text => ({ text, highlighted: false })) })
  app.mount(host)
}

it.each(['all', 'dialog'])('keeps async pairs distinct from ordinary user text in folded history (%s)', async mode => {
  const wrap = (items: unknown) => `<send_user_message_question_reply>${JSON.stringify(items)}</send_user_message_question_reply>`
  const replies = wrap([{ questionItemId: 'private-id', question: '**保留**哪个？', answer: '终端\n<em>原样</em>' },
    { question: '底部输入框？', answer: '去掉重复项' }])
  settings.cliChatDetail = mode
  const original = await mocks.read()
  mocks.historyRead.mockResolvedValue({ turns: [{ ...original.turns[0], prompt: '原文？\n回答：普通消息', steps: [
    { kind: 'text', title: '进度', detail: '已读取' }, { kind: 'user', title: '补充', detail: replies },
  ] }, { ...original.turns[0], id: 'legacy', prompt: wrap({ questionItemId: 'legacy-id', answer: '旧回复' }), steps: [] }] })
  app.unmount()
  app = createApp(CliChatView, { session, history: { cwd: session.cwd, sourcePath: 'native.jsonl' } })
  app.mount(host)
  await vi.waitFor(() => expect(host.querySelectorAll('.cli-async-reply')).toHaveLength(2))
  expect(host.querySelector('.cli-chat-user-bubble')?.textContent).toBe('原文？\n回答：普通消息')
  expect(host.textContent).not.toMatch(/questionItemId|private-id|send_user_message_question_reply/)
  expect(host.querySelector('.reply-question strong')?.textContent).toBe('保留')
  expect(host.querySelector('.reply-answer em')).toBeNull()
  expect([...host.querySelectorAll('.reply-answer')].map(answer => answer.textContent)).toEqual(['终端\n<em>原样</em>', '去掉重复项', '旧回复'])
  const button = host.querySelector<HTMLButtonElement>('button.reply-toggle')!
  expect(button.closest('.cli-chat-user')).not.toBeNull()
  expect(button.getAttribute('aria-expanded')).toBe('true')
  expect([...host.querySelectorAll<HTMLElement>('.reply-question')].map(question => question.style.display)).toEqual(['', ''])
  expect(host.querySelector('.cli-chat-work-toggle')?.getAttribute('aria-expanded')).toBe('false')
  button.click()
  await nextTick()
  expect(button.getAttribute('aria-expanded')).toBe('false')
  expect(host.querySelector<HTMLElement>('.reply-question')?.style.display).toBe('none')
  expect(host.querySelector<HTMLElement>('.reply-answer')?.style.display).not.toBe('none')
  settings.cliChatDetail = 'changes'
  await nextTick()
  expect(host.querySelector('.cli-async-reply')).toBeNull()
})

it('keeps the latest operation and async follow-up visible beyond the step limit', async () => {
  const reply = '<send_user_message_question_reply>[{"question":"范围？","answer":"仅界面"}]</send_user_message_question_reply>'
  mocks.read.mockResolvedValue({ turns: [{ id: 'working', prompt: 'start', startedAt: Date.now(), completedAt: null, answer: '', steps: [
    ...Array.from({ length: 110 }, (_, index) => ({ kind: 'tool', title: '工具', detail: String(index), status: 'completed' })),
    { kind: 'user', title: '补充', detail: reply },
    { kind: 'text', title: '进展', detail: '核对界面' },
    { kind: 'tool', title: '测试', detail: 'vitest', status: 'running' },
  ] }] })
  remountWithClock()
  await vi.advanceTimersByTimeAsync(1)
  expect(host.querySelectorAll('.cli-chat-step-disclosure')).toHaveLength(1)
  expect(host.querySelector('.cli-chat-step-disclosure')?.textContent).toContain('vitest')
  expect(host.querySelector('.reply-answer')?.textContent).toBe('仅界面')
  expect(host.querySelector('.reply-toggle')?.getAttribute('aria-expanded')).toBe('true')
  host.querySelector<HTMLButtonElement>('.cli-chat-work-toggle')!.click()
  await nextTick()
  expect(host.querySelectorAll('.reply-answer')).toHaveLength(1)
  expect(host.querySelector('.reply-toggle')?.getAttribute('aria-expanded')).toBe('true')
  expect(host.querySelector('.cli-chat-steps')?.textContent).toContain('vitest')
  const user = host.querySelector('.cli-chat-step--user')!
  user.querySelector<HTMLButtonElement>('[aria-label="编辑消息"]')!.click()
  await nextTick()
  expect(user.querySelector('textarea')?.value).toBe('范围？\n回答：仅界面')
})

it('keeps failed calls visible when completed steps are folded and preserves follow-up messages in dialogue mode', async () => {
  const original = await mocks.read()
  mocks.read.mockResolvedValue({ ...original, turns: [{ ...original.turns[0], steps: [
    { kind: 'tool', title: '运行命令', detail: 'success', status: 'completed', output: 'ok' },
    { kind: 'user', title: '补充消息', detail: 'keep this supplement' },
    { kind: 'tool', title: '修改文件', toolKind: 'edit', detail: 'file.ts', status: 'failed', exitCode: 1, output: 'patch rejected' },
  ] }] })
  remountWithClock()
  await vi.advanceTimersByTimeAsync(0)
  expect(host.querySelectorAll('.cli-chat-step-disclosure')).toHaveLength(1)
  expect(host.querySelector('.cli-chat-step-failed')?.textContent).toContain('patch rejected')
  settings.cliChatDetail = 'dialog'
  await nextTick()
  expect(host.querySelector('.cli-chat-step-disclosure')).toBeNull()
  expect(host.textContent).toContain('keep this supplement')
  expect(host.querySelector('.cli-chat-answer-body')?.textContent).toContain('hi')
  settings.cliChatDetail = 'changes'
  await nextTick()
  expect(host.querySelectorAll('.cli-chat-step-disclosure')).toHaveLength(0)
  expect(host.querySelector('.cli-chat-answer')).toBeNull()
})

it('renders long native step lists in batches while keeping later failures visible', async () => {
  const original = await mocks.read()
  mocks.read.mockResolvedValue({ ...original, turns: [{ ...original.turns[0], answer: '', steps: Array.from({ length: 130 }, (_, index) => ({
    kind: 'tool', callId: `tool-${index}`, title: '运行命令', detail: `command ${index}`, status: index === 129 ? 'failed' : 'completed', output: `output ${index}`,
  })) }] })
  remountWithClock()
  await vi.advanceTimersByTimeAsync(0)
  expect(host.querySelectorAll('.cli-chat-step-disclosure')).toHaveLength(101)
  expect(host.querySelector('.cli-chat-step-failed')?.textContent).toContain('output 129')
  ;[...host.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent?.startsWith('显示后续步骤'))!.click()
  await nextTick()
  expect(host.querySelectorAll('.cli-chat-step-disclosure')).toHaveLength(130)
})

it.each([true, false])('uses the native speed command, waits for confirmation, and keeps the draft (Fast %s)', async enabled => {
  mocks.controlsAvailable = true
  remountWithClock()
  await vi.advanceTimersByTimeAsync(0)
  const input = host.querySelector<HTMLTextAreaElement>('textarea')!
  input.value = '保留这条草稿'
  input.dispatchEvent(new Event('input'))
  const beforeTier = enabled ? 'default' : 'priority'
  const afterTier = enabled ? 'priority' : 'default'
  const snapshot = { provider: 'codex', model: 'gpt-6.1-sol', effort: 'high', models: [], context: null, canSelectModel: false }
  mocks.controls.mockResolvedValue({ ...snapshot, serviceTier: beforeTier, settingsRevision: 10 })
  await vi.advanceTimersByTimeAsync(5000)
  mocks.write.mockImplementation(async (text: string) => {
    if (text === '\r') {
      // A stale snapshot must not count as server acceptance.
      setTimeout(() => mocks.controls.mockResolvedValue({ ...snapshot, serviceTier: afterTier, settingsRevision: 11 }), 300)
    }
  })
  host.querySelector<HTMLButtonElement>('.chat-fast-button')!.click()
  await vi.advanceTimersByTimeAsync(250)
  expect(mocks.write.mock.calls.map(call => call[0])).toContain(`\u001b[F\u0015/model --speed=${enabled ? 'fast' : 'standard'}`)
  expect(host.querySelector<HTMLButtonElement>('.chat-fast-button')!.disabled).toBe(true)
  await vi.advanceTimersByTimeAsync(500)
  expect(host.querySelector<HTMLButtonElement>('.chat-fast-button')!.getAttribute('aria-pressed')).toBe(String(enabled))
  expect(input.value).toBe('保留这条草稿')
  expect(mocks.send).not.toHaveBeenCalled()
})

it('does not claim Fast succeeded on a stale snapshot and retains the draft on timeout', async () => {
  mocks.controlsAvailable = true
  remountWithClock()
  await vi.advanceTimersByTimeAsync(0)
  const input = host.querySelector<HTMLTextAreaElement>('textarea')!
  input.value = '失败也保留'
  input.dispatchEvent(new Event('input'))
  host.querySelector<HTMLButtonElement>('.chat-fast-button')!.click()
  await vi.advanceTimersByTimeAsync(250)
  expect(host.querySelector<HTMLButtonElement>('.cli-chat-send')!.disabled).toBe(true)
  await vi.advanceTimersByTimeAsync(5100)
  expect(host.querySelector('.chat-fast-button')!.getAttribute('aria-pressed')).toBe('false')
  expect(input.value).toBe('失败也保留')
  expect(host.textContent).toContain('尚未确认速度切换')
  expect(mocks.send).not.toHaveBeenCalled()
})

it('selects a current Codex model and reasoning with explicit native arguments instead of menu keystrokes', async () => {
  mocks.controlsAvailable = true
  const model = { id: 'gpt-6.2-sol', label: 'GPT-6.2-Sol', description: '', defaultEffort: 'low',
    efforts: [{ id: 'low', label: 'Low', description: '' }, { id: 'high', label: 'High', description: '' }] }
  const snapshot = { provider: 'codex', model: 'gpt-6.1-sol', effort: 'high', serviceTier: 'priority', settingsRevision: 3,
    models: [model], context: null, canSelectModel: true }
  mocks.controls.mockResolvedValue(snapshot)
  remountWithClock()
  await vi.advanceTimersByTimeAsync(0)
  const input = host.querySelector<HTMLTextAreaElement>('textarea')!
  input.value = '换模型后再发送'
  input.dispatchEvent(new Event('input'))
  mocks.write.mockImplementation(async (text: string) => {
    if (text === '\r') mocks.controls.mockResolvedValue({ ...snapshot, model: model.id, effort: 'high', settingsRevision: 4 })
  })
  host.querySelector<HTMLButtonElement>('.cli-chat-model')!.click()
  await nextTick()
  document.querySelector<HTMLButtonElement>('.chat-model-menu .chat-model-row')!.dispatchEvent(new MouseEvent('pointermove', { bubbles: true }))
  await nextTick()
  const high = [...document.querySelectorAll<HTMLButtonElement>('.chat-model-submenu button')].find(button => button.textContent === 'High')!
  high.click()
  await vi.advanceTimersByTimeAsync(300)
  expect(mocks.write.mock.calls.map(call => call[0])).toEqual(['\u001b[F\u0015/model gpt-6.2-sol --reasoning=high', '\r'])
  expect(host.querySelector('.cli-chat-model')?.textContent).toContain('GPT-6.2-Sol high')
  expect(input.value).toBe('换模型后再发送')
  expect(mocks.send).not.toHaveBeenCalled()
})

it('offers history model and Fast actions while keeping the old model out of the composer', async () => {
  app.unmount()
  const history = { id: 'old-history', providerKind: 'codex', nativeSessionId: 'old', title: 'old', summary: '', cwd: 'D:/Other', createdAt: '', updatedAt: '', messageCount: 0, sourcePath: 'old.jsonl', resumeSupported: true }
  mocks.historyRead.mockResolvedValue({ model: 'gpt-6.1-sol high', turns: [] })
  mocks.historyModels.mockResolvedValue([{ id: 'model-b', label: 'Model B', description: '', efforts: [], defaultEffort: null }])
  const settings = vi.fn()
  app = createApp(CliChatView, { session, history, submitHistory: vi.fn(), 'onUpdate:historySettings': settings })
  app.mount(host)
  await nextTick(); await nextTick()
  expect(host.querySelector('.cli-chat-model')?.textContent).toBe('configured-model high')
  host.querySelector<HTMLButtonElement>('.cli-chat-model')!.click()
  const model = await vi.waitFor(() => {
    const row = [...document.querySelectorAll<HTMLButtonElement>('.chat-model-menu .chat-model-row')]
      .find(button => button.textContent?.trim() === 'Model B')
    expect(row).toBeDefined()
    return row!
  })
  model.click()
  expect(settings).toHaveBeenCalledWith(expect.objectContaining({ model: expect.objectContaining({ id: 'model-b' }) }))
  host.querySelector<HTMLButtonElement>('.chat-fast-button')!.click()
  expect(settings).toHaveBeenLastCalledWith(expect.objectContaining({ fast: true }))
  expect(mocks.controls).not.toHaveBeenCalled()
  expect(mocks.write).not.toHaveBeenCalled()
  expect(mocks.send).not.toHaveBeenCalled()
})

async function typeAndSend(text: string) {
  const input = host.querySelector('textarea')!
  input.value = text
  input.dispatchEvent(new Event('input'))
  await nextTick()
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', cancelable: true }))
  await vi.advanceTimersByTimeAsync(0)
}

it.each([true, false])('confirms a configured Claude model ID from its new native command receipt (success: %s)', async success => {
  app.unmount()
  vi.useFakeTimers()
  const command = '/model claude-sonnet-4-6'
  const old = { id: 'old-model', prompt: command, answer: 'Set model to Sonnet 4.6 and saved as your default for new sessions', startedAt: Date.now() - 5000, completedAt: Date.now() - 4000, durationMs: 1, steps: [] }
  mocks.read.mockResolvedValue({ model: 'claude-opus-4-6', turns: [old] })
  mocks.write.mockImplementation(async (text: string) => {
    if (text.endsWith(command)) mocks.ui.mockResolvedValue({ revision: 1, lines: [{ text: `❯ ${command}`, highlighted: false }] })
    if (text === '\r') setTimeout(() => {
      mocks.read.mockResolvedValue({ model: 'claude-opus-4-6', turns: [old, { ...old, id: 'new-model', startedAt: Date.now(), completedAt: Date.now(), answer: success ? 'Set model to Sonnet 4.6 for this session only' : 'Failed to validate model: model not changed' }] })
    }, 600)
  })
  app = createApp(CliChatView, { session: { ...session, providerKind: 'claude' }, draft: '保留草稿' })
  const view = app.mount(host) as unknown as { applySettings: (settings: unknown) => Promise<boolean> }
  await vi.advanceTimersByTimeAsync(0)
  let finished = false
  const result = view.applySettings({ model: { id: 'claude-sonnet-4-6', label: 'Sonnet 4.6', defaultEffort: null, efforts: [], description: '' } }).then(value => { finished = true; return value })
  await vi.advanceTimersByTimeAsync(400)
  expect(finished).toBe(false)
  await vi.advanceTimersByTimeAsync(1000)
  expect(await result).toBe(success)
  expect(mocks.write).toHaveBeenCalledWith(`\u001b[F\u0015${command}`, session.id)
  expect(host.querySelector('textarea')?.value).toBe('保留草稿')
  expect(mocks.send).not.toHaveBeenCalled()
  if (!success) expect(host.textContent).toContain('Failed to validate model')
})

it('opens native subagent activity and follows the child transcript without sending or losing the parent draft', async () => {
  const child = {
    id: 'child', parentId: 'root', parentTurnId: 't1', name: 'inspect', role: 'explorer', model: 'gpt-6.1-sol',
    task: '检查源码', status: 'running', startedAt: Date.now(), completedAt: null, answer: '', error: '', historyError: '',
    steps: [{ id: 'cmd', kind: 'tool', title: '运行命令', detail: 'Get-Date', output: 'first output', status: 'running' }],
  }
  const original = await mocks.read()
  const parent = { ...original, source: 'parent.jsonl', agents: [child], turns: [{ ...original.turns[0], steps: [
    ...original.turns[0].steps, { kind: 'tool', title: '启动子 Agent', detail: '/root/inspect', agentThreadId: child.id },
  ] }] }
  const childTurn = { ...original.turns[0], id: 'child-turn', prompt: child.task, steps: child.steps, answer: 'child progress', completedAt: null }
  mocks.read.mockResolvedValue(parent)
  mocks.readSubagent.mockResolvedValue({ turns: [childTurn], running: true })
  remountWithClock()
  await vi.advanceTimersByTimeAsync(1)
  const button = host.querySelector<HTMLButtonElement>('.chat-agent-toggle')!
  expect(button.closest('.cli-chat-turn')).not.toBeNull()
  expect(button.textContent).toContain('工作中')
  expect(mocks.readSubagent).not.toHaveBeenCalled()
  const input = host.querySelector<HTMLTextAreaElement>('.cli-chat-input')!
  input.value = 'parent draft'
  input.dispatchEvent(new Event('input', { bubbles: true }))
  host.querySelector<HTMLButtonElement>('.cli-chat-thinking-toggle')!.click()
  await nextTick()
  const activity = host.querySelector<HTMLButtonElement>('.cli-chat-agent-activity')!
  activity.click()
  await vi.advanceTimersByTimeAsync(10)
  expect(mocks.readSubagent).toHaveBeenCalledWith(session.cwd, 'parent.jsonl', child.id, 40, session.id)
  expect(host.querySelector('.cli-subagent-pane')?.textContent).toContain('child progress')
  expect(host.querySelector('.cli-subagent-pane textarea')).toBeNull()
  expect(host.querySelector('.cli-chat-answer-body')?.textContent?.trim()).toBe('hi')
  mocks.read.mockResolvedValue({ ...parent, agents: [{ ...child, status: 'completed', completedAt: Date.now() }] })
  mocks.readSubagent.mockResolvedValue({ turns: [{ ...childTurn, answer: 'child finished', completedAt: Date.now() }], running: false })
  await vi.advanceTimersByTimeAsync(1300)
  expect(host.querySelector('.chat-agent-toggle')?.textContent).toContain('已完成')
  expect(host.querySelector('.cli-subagent-pane')?.textContent).toContain('child finished')
  host.querySelector<HTMLButtonElement>('button[aria-label="关闭子代理会话"]')!.click()
  await nextTick()
  await nextTick()
  expect(host.querySelector('.cli-subagent-pane')).toBeNull()
  expect(button.getAttribute('aria-expanded')).toBe('false')
  expect(document.activeElement).toBe(activity)
  expect(input.value).toBe('parent draft')
  expect(mocks.send).not.toHaveBeenCalled()
})

it('switches between summoned agents and filters their shared chat view without changing the parent view', async () => {
  const original = await mocks.read()
  const parentTurn = original.turns[0]
  const agents = ['inspect', 'edit'].map(name => ({
    id: name, name, parentId: 'root', parentTurnId: parentTurn.id, status: 'completed',
    startedAt: 1, completedAt: 2, task: name, steps: [], answer: '', error: '',
  }))
  const change = { path: 'updated.ts', kind: 'update', hunks: [{ before: 'old', after: 'new' }], added: 1, removed: 1, supported: true }
  mocks.read.mockResolvedValue({ ...original, agents, source: 'parent.jsonl' })
  mocks.readSubagent.mockImplementation(async (_cwd, _source, id) => ({ running: false, turns: [{
    ...parentTurn, id, prompt: `${id} request`, answer: `**${id} answer**`,
    steps: [{ kind: 'tool', title: '读取文件', detail: 'read.ts' }, { kind: 'tool', toolKind: 'edit', title: '修改文件', detail: change.path, changes: [change] }],
  }] }))
  remountWithClock()
  await vi.advanceTimersByTimeAsync(1)
  host.querySelector<HTMLButtonElement>('.chat-agent-toggle')!.click()
  await vi.advanceTimersByTimeAsync(10)
  const pane = host.querySelector<HTMLElement>('.cli-subagent-pane')!
  const tabs = [...pane.querySelectorAll<HTMLButtonElement>('[role="tab"]')]
  expect(tabs).toHaveLength(2)
  expect(pane.querySelector('.chat-agent-count')?.textContent).toContain('2 个子 Agent')
  expect(pane.querySelector('.cli-chat-answer-body strong')?.textContent).toBe('inspect answer')
  expect(tabs[0]!.getAttribute('aria-selected')).toBe('true')
  tabs[0]!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
  await vi.advanceTimersByTimeAsync(10)
  expect(tabs[1]!.getAttribute('aria-selected')).toBe('true')
  expect(pane.querySelector('.cli-chat-answer-body strong')?.textContent).toBe('edit answer')
  const filter = (name: string) => [...pane.querySelectorAll('button[aria-pressed]')].find(button => button.textContent === name) as HTMLButtonElement
  filter('聊天').click()
  await nextTick()
  expect(pane.querySelector('.cli-chat-step-disclosure')).toBeNull()
  expect(pane.querySelector('.cli-chat-answer-body strong')?.textContent).toBe('edit answer')
  filter('改动').click()
  await nextTick()
  expect(pane.querySelector('.cli-chat-answer-body')).toBeNull()
  expect(pane.querySelector('.cli-chat-step-disclosure')?.textContent).toContain('updated.ts')
  expect(pane.textContent).not.toContain('read.ts')
  expect(host.querySelector('.cli-chat-reader .cli-chat-answer-body strong')?.textContent).toBe('hi')
  filter('全部').click()
  await nextTick()
  tabs[0]!.click()
  await nextTick()
  expect(pane.querySelector('.cli-chat-answer-body strong')?.textContent).toBe('inspect answer')
  expect(host.querySelector('.cli-subagent-pane')).toBe(pane)

  const chat = host.querySelector<HTMLElement>('.cli-chat')!
  Object.defineProperty(chat, 'clientWidth', { value: 1200 })
  vi.spyOn(pane, 'getBoundingClientRect').mockReturnValue({ width: 420 } as DOMRect)
  const splitter = pane.querySelector<HTMLElement>('[role="separator"]')!
  const pointer = (type: string, clientX: number) => {
    const event = new MouseEvent(type, { clientX, bubbles: true })
    Object.defineProperty(event, 'pointerId', { value: 1 })
    splitter.dispatchEvent(event)
  }
  pointer('pointerdown', 780)
  pointer('pointermove', 650)
  await nextTick()
  expect(pane.style.getPropertyValue('--subagent-width')).toBe('550px')
  pointer('pointermove', 930)
  await nextTick()
  expect(pane.style.getPropertyValue('--subagent-width')).toBe('270px')
  pointer('lostpointercapture', 930)
  pointer('pointermove', 650)
  await nextTick()
  expect(pane.style.getPropertyValue('--subagent-width')).toBe('270px')
})

it('renders only the typed Codex skill invocation while leaving other user text visible', async () => {
  const original = await mocks.read()
  const seed = original.turns[0]
  const body = '<skill>\n<name>Agent-Updater</name>\n<path>C:/skills/agent-updater/SKILL.md</path>\nexpanded skill body\n</skill>'
  mocks.read.mockResolvedValue({ ...original, turns: [
    { ...seed, prompt: '$Agent-Updater', steps: [{ kind: 'user', title: '', detail: body }, { kind: 'user', title: '', detail: '继续检查' }] },
    { ...seed, id: 'skill-only', prompt: body, answer: '', steps: [] },
    { ...seed, id: 'example', prompt: '关于 <skill> 标签的用法', steps: [] },
  ] })
  remountWithClock()
  await vi.advanceTimersByTimeAsync(1)
  const messages = [...host.querySelectorAll('.cli-chat-user-bubble')].map(node => node.textContent)
  expect(messages).toEqual(['$Agent-Updater', '继续检查', '关于 <skill> 标签的用法'])
  expect(host.querySelector('[data-turn-id="skill-only"]')).toBeNull()
  expect(host.querySelector('.cli-chat-answer-body strong')?.textContent).toBe('hi')
})

it('preserves the draft and reports a rejected PTY write without pending work', async () => {
  remountWithClock()
  mocks.send.mockRejectedValueOnce(new Error('PTY closed'))
  await typeAndSend('hello')
  expect(host.querySelector('textarea')!.value).toBe('hello')
  expect(host.querySelector('[role=alert]')?.textContent).toContain('PTY closed')
  expect(mocks.send).toHaveBeenCalledOnce()
  expect(host.textContent).not.toContain('等待 CLI 接收消息')
})

it('copies only the loaded native source and never falls back to the workspace or session id', async () => {
  const writeText = vi.fn().mockResolvedValue(undefined)
  const originalClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
  try {
    const info = () => host.querySelector<HTMLButtonElement>('.cli-chat-usage time + button')!
    const original = await mocks.read()
    remountWithClock()
    await vi.advanceTimersByTimeAsync(0)
    expect(info().disabled).toBe(true)
    info().click()
    expect(writeText).not.toHaveBeenCalled()
    const source = 'D:/My Logs/当前会话.jsonl'
    mocks.read.mockResolvedValue({ ...original, source })
    await vi.advanceTimersByTimeAsync(5000)
    info().click()
    await vi.advanceTimersByTimeAsync(0)
    expect(writeText).toHaveBeenLastCalledWith(source)
    expect(info().title).toContain('已复制')
    host.querySelector<HTMLButtonElement>('button[title="复制回答"]')!.click()
    expect(writeText).toHaveBeenLastCalledWith('**hi**')
    app.unmount()
    mocks.historyRead.mockResolvedValue({ ...original, source })
    const sourcePath = 'C:/archive/old.jsonl'
    app = createApp(CliChatView, { session, history: { cwd: session.cwd, sourcePath } })
    app.mount(host)
    await vi.advanceTimersByTimeAsync(0)
    writeText.mockRejectedValueOnce(new Error('denied'))
    info().click()
    await vi.advanceTimersByTimeAsync(0)
    expect(writeText).toHaveBeenLastCalledWith(sourcePath)
    expect(mocks.error).toHaveBeenCalledWith(expect.stringContaining('denied'))
    expect(info().title).not.toContain('已复制')
  } finally {
    if (originalClipboard) Object.defineProperty(navigator, 'clipboard', originalClipboard)
    else Reflect.deleteProperty(navigator, 'clipboard')
  }
})

it('shows available per-turn usage with an approximate rate and unknown cost', async () => {
  const original = await mocks.read()
  mocks.read.mockResolvedValue({ ...original, turns: original.turns.map((turn: object) => ({ ...turn,
    usage: { inputTokens: 1000, outputTokens: 720, cacheReadTokens: 600, cacheWriteTokens: null, costUsd: null, costEstimated: false },
  })) })
  remountWithClock()
  await vi.advanceTimersByTimeAsync(1)
  const footer = host.querySelector('.cli-chat-usage')!
  expect([...footer.querySelectorAll('.cli-chat-usage-label')].map(label => label.textContent)).toEqual(['耗时', '速度', '用量', '费用'])
  expect(footer.querySelector('button[title="复制回答"]')).not.toBeNull()
  expect(footer.querySelector('time[datetime]')).not.toBeNull()
  expect(footer.textContent).toContain('1,720 tokens')
  expect(footer.textContent).toContain('约 10.0 tok/s')
  expect(footer.textContent).toContain('费用 —')
  expect(footer.querySelector('[title*="输入"]')?.getAttribute('title')).toContain('缓存读取 600')
})

it('keeps an outgoing history message visible while the resumed log is not ready', async () => {
  recovery.message = { id: 'outgoing', role: 'user', content: 'resume this task', timestamp: new Date().toISOString() }
  queueCliMessage('s1', recovery.message.content, recovery.message.id)
  mocks.read.mockResolvedValue(null)
  remountWithClock()
  await vi.advanceTimersByTimeAsync(1)
  expect(host.querySelector('.cli-chat-pending .cli-chat-user-bubble')?.textContent).toBe('resume this task')
  expect(host.querySelector('.cli-chat-welcome')).toBeNull()
  expect(mocks.send).not.toHaveBeenCalled()
})

it('does not resurrect a confirmed send when the output idle flag is still set during a mode switch', async () => {
  remountWithClock()
  mocks.read.mockResolvedValue(null)
  await typeAndSend('already received')
  const message = pendingCliMessages('s1')[0]
  recovery.message = { id: message.id, role: 'user', content: message.text, timestamp: new Date(message.at).toISOString() }
  mocks.read.mockResolvedValue({ turns: [{ id: 'received-before-switch', prompt: message.text, startedAt: message.at,
    completedAt: null, answer: '', steps: [] }] })
  await vi.advanceTimersByTimeAsync(300)
  expect(pendingCliMessages('s1')).toHaveLength(0)
  remountWithClock()
  await vi.advanceTimersByTimeAsync(1500)
  expect(host.querySelector('.cli-chat-pending')).toBeNull()
  expect(host.querySelectorAll('.cli-chat-user-bubble')).toHaveLength(1)
})

it('does not mirror slash drafts or send messages from a hidden chat reader', async () => {
  app.unmount(); vi.useFakeTimers()
  app = createApp(CliChatView, { session, visible: false, draft: '/model', screenRevision: 0, screenLines: () => [] })
  app.mount(host)
  host.querySelector<HTMLButtonElement>('.cli-chat-send')!.click()
  await vi.advanceTimersByTimeAsync(1000)
  expect(mocks.write).not.toHaveBeenCalled()
  expect(mocks.send).not.toHaveBeenCalled()
  expect(host.querySelector<HTMLTextAreaElement>('textarea')!.value).toBe('/model')
})

it('keeps an unconfirmed message and reconciles a late receipt without restoring or resending', async () => {
  remountWithClock()
  mocks.read.mockResolvedValue(null)
  mocks.send.mockResolvedValue(true)
  await typeAndSend('hello')
  expect(host.textContent).toContain('等待 CLI 接收消息')
  await vi.advanceTimersByTimeAsync(16000)
  expect(host.querySelector('[role=alert]')).toBeNull()
  expect(host.textContent).toContain('暂未确认 CLI 接收')
  expect(host.querySelector('.cli-chat-pending .cli-chat-user-bubble')?.textContent).toBe('hello')
  expect(host.querySelector('textarea')!.value).toBe('')
  expect(mocks.send).toHaveBeenCalledTimes(1)
  expect(host.textContent).not.toContain('等待 CLI 接收消息')
  mocks.read.mockResolvedValue({ turns: [{ id: 'late', prompt: 'hello', startedAt: Date.now() - 16000, completedAt: Date.now(), answer: 'received', steps: [] }] })
  await vi.advanceTimersByTimeAsync(1000)
  expect(host.querySelector('.cli-chat-pending')).toBeNull()
  expect(host.querySelectorAll('.cli-chat-user-bubble')).toHaveLength(1)
  expect(host.textContent).not.toContain('暂未确认')
  expect(mocks.send).toHaveBeenCalledTimes(1)
})

it('keeps every unconfirmed message across work/chat remounts after the reply idle timer expires', async () => {
  remountWithClock()
  mocks.read.mockResolvedValue(null)
  await typeAndSend('first unsent message')
  await typeAndSend('second unsent message')
  await vi.advanceTimersByTimeAsync(16000)
  expect(pendingCliMessages('s1')).toHaveLength(2)
  // No reply-pending flag or transcript is available after switching modes.
  recovery.message = null
  remountWithClock()
  await vi.advanceTimersByTimeAsync(1)
  expect([...host.querySelectorAll('.cli-chat-pending .cli-chat-user-bubble')].map(node => node.textContent))
    .toEqual(['first unsent message', 'second unsent message'])
  expect(host.textContent).toContain('暂未确认 CLI 接收')
  expect(mocks.send).toHaveBeenCalledTimes(2)
  const at = pendingCliMessages('s1')[0].at
  mocks.read.mockResolvedValue({ turns: [{ id: 'late-after-remount', prompt: 'first unsent message', startedAt: at,
    completedAt: Date.now(), answer: 'received', steps: [] }] })
  await vi.advanceTimersByTimeAsync(1000)
  expect(host.querySelectorAll('.cli-chat-pending')).toHaveLength(1)
  expect(host.querySelector('.cli-chat-pending')?.textContent).toContain('second unsent message')
  expect(mocks.send).toHaveBeenCalledTimes(2)
})

it('confirms and preserves a mid-turn message without requiring a new turn', async () => {
  const startedAt = Date.now() - 30000
  const turn = { id: 'active', prompt: 'first request', startedAt, completedAt: null, answer: '',
    steps: [{ kind: 'text', title: '说明', detail: 'working' }], userMessages: [{ id: 'u1', text: 'first request', at: startedAt }] }
  mocks.read.mockResolvedValue({ turns: [turn] })
  mocks.send.mockResolvedValue(true)
  screen = ['esc to interrupt']
  remountWithClock()
  await vi.advanceTimersByTimeAsync(1)
  await typeAndSend('I can see it')
  mocks.read.mockResolvedValue({ turns: [{ ...turn,
    userMessages: [...turn.userMessages, { id: 'u2', text: 'I can see it', at: Date.now() }],
    steps: [...turn.steps, { kind: 'user', title: '补充消息', detail: 'I can see it' }],
  }] })
  await vi.advanceTimersByTimeAsync(300)
  expect(host.querySelector('.cli-chat-pending')).toBeNull()
  expect(host.querySelectorAll('.cli-chat-user-bubble')).toHaveLength(2)
  host.querySelector<HTMLButtonElement>('.cli-chat-thinking-toggle')!.click()
  await nextTick()
  expect(host.querySelector('.cli-chat-step--user')?.textContent).toContain('I can see it')
  await vi.advanceTimersByTimeAsync(16000)
  expect(host.querySelector('[role=alert]')).toBeNull()
  expect(host.querySelector('textarea')!.value).toBe('')
})

it('confirms each send once and ignores unrelated or old matching messages', async () => {
  const startedAt = Date.now() - 30000
  const turn = { id: 'active', prompt: 'same', startedAt, completedAt: null, answer: '', steps: [],
    userMessages: [{ id: 'old', text: 'same', at: startedAt }] }
  mocks.read.mockResolvedValue({ turns: [turn] })
  mocks.send.mockResolvedValue(true)
  screen = ['esc to interrupt']
  remountWithClock()
  await vi.advanceTimersByTimeAsync(1)
  await typeAndSend('same')
  await typeAndSend('same')
  expect(host.querySelectorAll('.cli-chat-pending')).toHaveLength(2)
  const receipts = [...turn.userMessages, { id: 'other', text: 'unrelated', at: Date.now() }]
  mocks.read.mockResolvedValue({ turns: [{ ...turn, userMessages: receipts }] })
  await vi.advanceTimersByTimeAsync(300)
  expect(host.querySelectorAll('.cli-chat-pending')).toHaveLength(2)
  receipts.push({ id: 'new1', text: 'same', at: Date.now() })
  mocks.read.mockResolvedValue({ turns: [{ ...turn, userMessages: [...receipts] }] })
  await vi.advanceTimersByTimeAsync(600)
  expect(host.querySelectorAll('.cli-chat-pending')).toHaveLength(1)
  await vi.advanceTimersByTimeAsync(600)
  expect(host.querySelectorAll('.cli-chat-pending')).toHaveLength(1)
  receipts.push({ id: 'new2', text: 'same', at: Date.now() })
  mocks.read.mockResolvedValue({ turns: [{ ...turn, userMessages: receipts }] })
  await vi.advanceTimersByTimeAsync(300)
  expect(host.querySelectorAll('.cli-chat-pending')).toHaveLength(0)
})

it('settles an incomplete log only after repeated idle CLI observations', async () => {
  screen = ['❯ ']
  mocks.read.mockResolvedValue({ model: '', turns: [{ id: 'failed', prompt: 'hello', startedAt: Date.now(), completedAt: null, answer: '', steps: [] }] })
  remountWithClock()
  await vi.advanceTimersByTimeAsync(0)
  expect(host.textContent).toContain('等待 CLI 响应')
  expect(host.textContent).not.toContain('正在思考')
  await vi.advanceTimersByTimeAsync(3000)
  expect(host.textContent).not.toContain('等待 CLI 响应')
  expect(host.querySelector('button[title="中断（Esc）"]')).toBeNull()
})

it('does not end a long task while the real CLI remains busy', async () => {
  screen = ['❯ ', 'esc to interrupt']
  mocks.read.mockResolvedValue({ model: '', turns: [{ id: 'busy', prompt: 'hello', startedAt: Date.now(), completedAt: null, answer: '', steps: [{ kind: 'think', title: '思考', detail: 'working' }] }] })
  remountWithClock()
  await vi.advanceTimersByTimeAsync(20000)
  expect(host.textContent).toContain('正在思考')
  expect(host.querySelector('button[title="中断（Esc）"]')).not.toBeNull()
})

it('writes only the submitted slash command after rapid edits', async () => {
  remountWithClock()
  const input = host.querySelector('textarea')!
  for (const text of ['/', '/mo', '/model']) {
    input.value = text
    input.dispatchEvent(new Event('input'))
  }
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', cancelable: true }))
  await vi.advanceTimersByTimeAsync(250)
  const writes = mocks.write.mock.calls.map(call => call[0])
  expect(writes).toEqual(['\u001b[F\u0015/model', '\r'])
  expect(mocks.send).not.toHaveBeenCalled()
})

it('renders the work duration above the final answer and the completion date below it', async () => {
  const transcript = await mocks.read()
  const completedAt = new Date(2026, 10, 28, 13, 45)
  mocks.read.mockResolvedValue({ ...transcript, turns: [{ ...transcript.turns[0], completedAt: completedAt.getTime() }] })
  remountWithClock()
  await vi.advanceTimersByTimeAsync(0)
  expect(host.querySelector('.cli-chat-answer-body strong')?.textContent).toBe('hi')
  expect(host.querySelector('.cli-chat-work-toggle')?.textContent?.trim()).toBe('工作了 1m 12s')
  const time = host.querySelector<HTMLTimeElement>('.cli-chat-usage time')
  expect(time?.textContent).toBe('11月28日 13:45')
  expect(time?.dateTime).toBe(completedAt.toISOString())
  expect(host.querySelector('.cli-chat-model')?.textContent).toContain('GPT-6.1-Sol high')
})

it.each([
  { history: false, mode: 'all' },
  { history: true, mode: 'all' },
  { history: true, mode: 'dialog' },
])('toggles completed progress while keeping the final answer visible ($mode, history: $history)', async ({ history, mode }) => {
  vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame'] })
  settings.cliChatDetail = mode
  const transcript = await mocks.read()
  transcript.turns[0].steps = [
    { kind: 'text', title: '说明', detail: '先检查 **刷新链路**。' },
    { kind: 'tool', title: '运行命令', detail: 'inspect', output: 'inspection output' },
    { kind: 'text', title: '说明', detail: '找到问题，开始修复。' },
    { kind: 'think', title: '思考', detail: 'check layout' },
  ]
  mocks.read.mockResolvedValue(transcript)
  mocks.historyRead.mockResolvedValue(transcript)
  app.unmount()
  app = createApp(CliChatView, { session, screenRevision: 0, screenLines: () => [],
    ...(history ? { history: { cwd: session.cwd, sourcePath: 'native-session.jsonl' } } : {}),
  })
  app.mount(host)
  await vi.waitFor(() => expect(host.querySelector('.cli-chat-answer-body')?.textContent?.trim()).toBe('hi'))
  expect(host.querySelectorAll('.cli-chat-interim')).toHaveLength(0)
  expect(host.querySelectorAll('.cli-chat-step-disclosure')).toHaveLength(0)
  expect(host.querySelector('.cli-chat-answer-body')?.textContent?.trim()).toBe('hi')
  const toggle = host.querySelector<HTMLButtonElement>('.cli-chat-thinking-toggle')!
  toggle.click()
  await nextTick()
  expect([...host.querySelectorAll('.cli-chat-steps > li')].map(li => [...li.classList].find(name => name.startsWith('cli-chat-step--')))).toEqual(mode === 'dialog'
    ? ['cli-chat-step--text', 'cli-chat-step--text']
    : [
    'cli-chat-step--text', 'cli-chat-step--tool', 'cli-chat-step--text', 'cli-chat-step--think',
    ])
  expect(host.querySelectorAll('.cli-chat-interim')).toHaveLength(2)
  expect(host.querySelector('.cli-chat-interim strong')?.textContent).toBe('刷新链路')
  toggle.click()
  await nextTick()
  expect(toggle.getAttribute('aria-expanded')).toBe('false')
  expect([...host.querySelectorAll('.cli-chat-steps > li')].every(row => (row as HTMLElement).inert)).toBe(true)
  await vi.advanceTimersByTimeAsync(240)
  await vi.waitFor(() => expect(host.querySelectorAll('.cli-chat-interim')).toHaveLength(0))
  expect(host.querySelectorAll('.cli-chat-step-disclosure')).toHaveLength(0)
  expect(host.querySelector('.cli-chat-answer-body')?.textContent?.trim()).toBe('hi')
  expect(mocks.write).not.toHaveBeenCalled()
  expect(mocks.send).not.toHaveBeenCalled()
})

it('shows a running progress message once when execution details are collapsed', async () => {
  mocks.read.mockResolvedValue({ model: '', turns: [{ id: 'active', prompt: 'work', startedAt: Date.now(),
    completedAt: null, answer: '', steps: [{ kind: 'text', title: '说明', detail: '正在检查刷新链路。' }] }] })
  remountWithClock()
  await vi.advanceTimersByTimeAsync(0)
  host.querySelector<HTMLButtonElement>('.cli-chat-thinking-toggle')!.click()
  await nextTick()
  expect(host.querySelectorAll('.cli-chat-interim')).toHaveLength(1)
  expect(host.querySelector('.cli-chat-interim')?.textContent).toContain('正在检查刷新链路。')
  expect(host.querySelector('.cli-chat-step--latest')).toBeNull()
})

it('keeps slash draft editing and cancellation local to the chat composer', async () => {
  const input = host.querySelector('textarea')!
  input.value = '/mo'
  input.dispatchEvent(new Event('input'))
  await nextTick()
  expect(mocks.write).not.toHaveBeenCalled()
  input.value = 'hello'
  input.dispatchEvent(new Event('input'))
  await nextTick()
  expect(mocks.write).not.toHaveBeenCalled()
})

it('renders a styled local model response and updates the model button without an assistant record', async () => {
  app.unmount()
  mocks.read.mockResolvedValue({ model: '', turns: [{ id: 'model', prompt: '/model', startedAt: 0, completedAt: 1, durationMs: 1, steps: [], answer: 'Set model to \u001b[1mClaude Haiku 5.5\u001b[22m and saved as your default for new sessions\u001b[2m\nANTHROPIC_MODEL is set to Claude Opus 5.5[1M]\u001b[22m' }] })
  app = createApp(CliChatView, { session, screenRevision: 0, screenLines: () => [] })
  app.mount(host)
  await vi.waitFor(() => expect(host.querySelector('.cli-chat-model')?.textContent).toContain('Claude Haiku 5.5'))
  expect(host.querySelector('.cli-chat-answer-body')?.textContent).toContain('ANTHROPIC_MODEL is set to Claude Opus 5.5[1M]')
  expect(host.querySelector('.cli-chat-answer-body')?.textContent).not.toMatch(/\u001b|\[22m/)
})

it('forwards Enter to a live model menu without sending a chat message', async () => {
  screen = ['❯ 1. Default  Use the default model', '  2. Custom  Custom model', 'Enter to select · Esc to cancel']
  app.unmount()
  app = createApp(CliChatView, { session, screenRevision: 1, screenLines: () => screen.map(text => ({ text, highlighted: false })) })
  app.mount(host)
  const input = host.querySelector('textarea')!
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', cancelable: true }))
  await nextTick()
  expect(mocks.write).toHaveBeenCalledWith('\r', 's1')
  expect(mocks.send).not.toHaveBeenCalled()
})

it('keeps unhandled native panels in chat without revealing or loading a terminal', async () => {
  app.unmount()
  const nativeInteraction = vi.fn()
  app = createApp(CliChatView, {
    session, screenRevision: 1,
    screenLines: () => ['Settings  Status  Config', 'Esc to cancel'].map(text => ({ text, highlighted: false })),
    onNativeInteraction: nativeInteraction,
  })
  app.mount(host)
  await nextTick()
  expect(nativeInteraction).not.toHaveBeenCalled()
  expect(host.textContent).toContain('取消菜单')
  expect(mocks.send).not.toHaveBeenCalled()
})

it('opens async questions on the original session without touching the chat draft', async () => {
  app.unmount()
  const state = reactive({ revision: 1 })
  const nativeInteraction = vi.fn()
  screen = ['Queued follow-up inputs', '? 1 question', 'shift+← to answer']
  app = createApp({ render: () => h(CliChatView, { session, screenRevision: state.revision,
    screenLines: () => screen.map(text => ({ text, highlighted: false })), onNativeInteraction: nativeInteraction }) })
  app.mount(host)
  const input = host.querySelector('textarea')!
  input.value = 'keep my draft'
  input.dispatchEvent(new Event('input'))
  mocks.write.mockImplementationOnce(async () => {
    screen = ['Queued follow-up inputs', 'Choose a colour', '› 1. Blue', '  2. Green', '  3. Other', 'enter submit   ctrl+] skip   shift+→ main prompt']
    state.revision++
  })
  const button = [...host.querySelectorAll('button')].find(button => button.textContent?.includes('回答 CLI 问题'))!
  button.click()
  await vi.waitFor(() => expect(host.textContent).toContain('取消菜单'))
  expect(nativeInteraction).not.toHaveBeenCalled()
  expect(mocks.write).toHaveBeenCalledWith('\u001b[1;2D', 's1')
  expect(mocks.send).not.toHaveBeenCalled()
  expect(input.value).toBe('keep my draft')
  expect(host.querySelector('[role="listbox"]')).toBeNull()
})

it('keeps Plan notes and free text in the native form and blocks normal chat submission', async () => {
  app.unmount()
  vi.useFakeTimers()
  const nativeInteraction = vi.fn()
  screen = ['Question 1/2', 'Choose a colour', '› 1. Blue', '  2. Green', 'Tab to add notes · Enter to select · Esc to cancel']
  app = createApp(CliChatView, { session, screenRevision: 1, screenLines: () => screen.map(text => ({ text, highlighted: false })), onNativeInteraction: nativeInteraction })
  app.mount(host)
  await nextTick()
  expect(nativeInteraction).not.toHaveBeenCalled()
  await typeAndSend('keep my draft')
  expect(mocks.write).not.toHaveBeenCalled()
  expect(mocks.send).not.toHaveBeenCalled()
  expect(host.querySelector('textarea')!.value).toBe('keep my draft')
  expect(host.querySelector('[role="listbox"]')).toBeNull()
})

it('does not present a second native command catalog in an empty conversation', async () => {
  app.unmount()
  mocks.read.mockResolvedValue({ model: '', turns: [] })
  app = createApp(CliChatView, { session, screenRevision: 0, screenLines: () => [] })
  app.mount(host)
  await nextTick()
  // The empty layout waits for the first log read, so a loading session never flashes the welcome page.
  expect(host.querySelector('.cli-chat--empty')).toBeNull()
  await vi.waitFor(() => expect(host.querySelector('.cli-chat--empty')).not.toBeNull())
  const input = host.querySelector('textarea')!
  input.value = '/'
  input.dispatchEvent(new Event('input'))
  await nextTick()
  expect(host.querySelector('.cli-chat-dock [aria-label="CLI 命令"]')).toBeNull()
  expect(mocks.write).not.toHaveBeenCalled()
})

it('shows the live Codex model before the first conversation turn', async () => {
  app.unmount()
  mocks.read.mockResolvedValue({ model: 'gpt-6.1-sol high', turns: [] })
  app = createApp(CliChatView, { session, screenRevision: 0, screenLines: () => [] })
  app.mount(host)
  await vi.waitFor(() => expect(host.querySelector('.cli-chat-model')?.textContent).toBe('GPT-6.1-Sol high'))
  expect(mocks.write).not.toHaveBeenCalled()
})

it('keeps the live model and effort when delayed log records contain older models', async () => {
  app.unmount()
  vi.useFakeTimers()
  screen = ['▝▜██████▀  Claude Opus 5.5[1m] with xhigh effort · API Usage Billing']
  mocks.read.mockResolvedValue({ model: 'claude-haiku-5-5', turns: [{
    id: 'model', prompt: '/model', answer: 'Set model to Claude Haiku 5.5 and saved as your default for new sessions',
    startedAt: 0, completedAt: 1, steps: [],
  }] })
  app = createApp(CliChatView, { session: { ...session, providerKind: 'claude' }, screenRevision: 0, screenLines: () => screen.map(text => ({ text, highlighted: false })) })
  app.mount(host)
  await vi.advanceTimersByTimeAsync(0)
  expect(host.querySelector('.cli-chat-model')?.textContent).toBe('Claude Opus 5.5[1m] with xhigh effort')
  mocks.read.mockResolvedValue({ model: 'claude-sonnet-5-5', turns: [] })
  await vi.advanceTimersByTimeAsync(1000)
  expect(host.querySelector('.cli-chat-model')?.textContent).toBe('Claude Opus 5.5[1m] with xhigh effort')
})

it.each(['click', 'keyboard'])('refreshes the effective Default model before logs or the header update using %s', async method => {
  app.unmount()
  vi.useFakeTimers()
  mocks.read.mockResolvedValue({ model: '', turns: [] })
  const revision = ref(0)
  screen = ['Claude Haiku 5.5 · API Usage Billing']
  app = createApp({ setup: () => () => h(CliChatView, {
    session, screenRevision: revision.value, screenLines: () => screen.map(text => ({ text, highlighted: false })),
  }) })
  app.mount(host)
  host.querySelector<HTMLButtonElement>('.cli-chat-model')!.click()
  await vi.advanceTimersByTimeAsync(250)
  screen = ['❯ 1. Default (recommended)  Use the default model (currently Claude Opus 5.5[1m])',
    '  2. Claude Haiku 5.5 ✔  Custom Haiku model', 'Enter to set as default · Esc to cancel']
  revision.value++
  await vi.advanceTimersByTimeAsync(20)
  if (method === 'click') host.querySelector<HTMLButtonElement>('.cli-chat-option')!.click()
  else host.querySelector('textarea')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', cancelable: true }))
  await vi.advanceTimersByTimeAsync(0)
  expect(host.querySelector('.cli-chat-model')?.textContent).toBe('Claude Opus 5.5[1m]')
  // The menu closes before Claude repaints its header. That old header is not a new model change.
  screen = ['Claude Haiku 5.5 · API Usage Billing']
  revision.value++
  await vi.advanceTimersByTimeAsync(20)
  expect(host.querySelector('.cli-chat-model')?.textContent).toBe('Claude Opus 5.5[1m]')
  screen = ['Claude Opus 5.5[1m] with xhigh effort · API Usage Billing']
  revision.value++
  await vi.advanceTimersByTimeAsync(20)
  expect(host.querySelector('.cli-chat-model')?.textContent).toBe('Claude Opus 5.5[1m] with xhigh effort')
  expect(mocks.send).not.toHaveBeenCalled()
})

it('shows the initial footer model and replaces a local selection with a native model change', async () => {
  app.unmount()
  vi.useFakeTimers()
  mocks.read.mockResolvedValue({ model: '', turns: [] })
  const revision = ref(0)
  screen = ['GPT-6.1-Sol high · D:\\demo · Context 0% used · private']
  app = createApp({ setup: () => () => h(CliChatView, {
    session, screenRevision: revision.value, screenLines: () => screen.map(text => ({ text, highlighted: false })),
  }) })
  app.mount(host)
  await vi.advanceTimersByTimeAsync(0)
  expect(host.querySelector('.cli-chat-model')?.textContent).toBe('GPT-6.1-Sol high')
  host.querySelector<HTMLButtonElement>('.cli-chat-model')!.click()
  await vi.advanceTimersByTimeAsync(250)
  screen = ['› 1. GPT-6-Astra (current)  Frontier', '  2. GPT-6.1-Sol  Workhorse', 'Enter to select · Esc to cancel']
  revision.value++
  await nextTick()
  host.querySelector<HTMLButtonElement>('.cli-chat-option')!.click()
  await vi.advanceTimersByTimeAsync(0)
  expect(host.querySelector('.cli-chat-model')?.textContent).toBe('GPT-6-Astra')
  screen = ['• Model changed to gpt-6.1-sol high', 'GPT-6.1-Sol high · D:\\demo · Context 0% used · private']
  revision.value++
  await vi.advanceTimersByTimeAsync(0)
  expect(host.querySelector('.cli-chat-model')?.textContent).toBe('GPT-6.1-Sol high')
})

it('serializes rapid menu keys from the focused model button using each observed selection', async () => {
  app.unmount()
  vi.useFakeTimers()
  const revision = ref(0)
  let selected = 0
  const render = () => {
    screen = ['First', 'Second', 'Third'].map((label, index) => `${index === selected ? '›' : ' '} ${index + 1}. ${label}  Model`)
    screen.push('Enter to select · Esc to cancel')
    revision.value++
  }
  render()
  const writes: { data: string; at: number; selected: number }[] = []
  mocks.write.mockImplementation(async (data: string) => {
    writes.push({ data, at: Date.now(), selected })
    if (data === '\u001b[B') selected++
    if (data === '\u001b[A') selected--
    if (data === '\r') { screen = ['› Ask Codex']; revision.value++ }
    else render()
  })
  app = createApp({ setup: () => () => h(CliChatView, {
    session, screenRevision: revision.value, screenLines: () => screen.map(text => ({ text, highlighted: false })),
  }) })
  app.mount(host)
  const button = host.querySelector<HTMLButtonElement>('.cli-chat-model')!
  button.focus()
  for (const key of ['ArrowDown', 'ArrowDown', 'ArrowUp', 'Enter']) {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
    button.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
  }
  await vi.advanceTimersByTimeAsync(0)
  expect(writes.map(({ data, selected: index }) => [data, index])).toEqual([
    ['\u001b[B', 0], ['\u001b[B', 1], ['\u001b[A', 2], ['\r', 1],
  ])
  expect(new Set(writes.map(({ at }) => at)).size).toBe(1)
  expect(mocks.send).not.toHaveBeenCalled()
})

it('clicks a distant menu option as soon as each cursor repaint arrives', async () => {
  app.unmount()
  vi.useFakeTimers()
  const revision = ref(0)
  let selected = 0
  const render = () => {
    screen = ['First', 'Second', 'Third'].map((label, index) => `${index === selected ? '›' : ' '} ${index + 1}. ${label}  Model`)
    screen.push('Enter to select · Esc to cancel')
    revision.value++
  }
  render()
  mocks.write.mockImplementation(async (data: string) => {
    if (data === '\u001b[B') { selected++; render() }
    if (data === '\r') { screen = ['› Ask Codex']; revision.value++ }
  })
  app = createApp({ setup: () => () => h(CliChatView, {
    session, screenRevision: revision.value, screenLines: () => screen.map(text => ({ text, highlighted: false })),
  }) })
  app.mount(host)
  host.querySelectorAll<HTMLButtonElement>('.cli-chat-option')[2]!.click()
  await vi.advanceTimersByTimeAsync(0)
  expect(mocks.write.mock.calls.map(call => call[0])).toEqual(['\u001b[B', '\u001b[B', '\r'])
  expect(document.activeElement).toBe(host.querySelector('textarea'))
})

it('submits a slash command immediately after the CLI acknowledges its draft', async () => {
  app.unmount()
  vi.useFakeTimers()
  const revision = ref(0)
  mocks.write.mockImplementation(async (data: string) => {
    if (data.endsWith('/model')) { screen = ['› /model']; revision.value++ }
  })
  app = createApp({ setup: () => () => h(CliChatView, {
    session, screenRevision: revision.value, screenLines: () => screen.map(text => ({ text, highlighted: false })),
  }) })
  app.mount(host)
  host.querySelector<HTMLButtonElement>('.cli-chat-model')!.click()
  await vi.advanceTimersByTimeAsync(0)
  expect(mocks.write.mock.calls.map(call => call[0])).toEqual(['\u001b[F\u0015/model', '\r'])
})

it('stops an in-flight slash command when its session changes', async () => {
  app.unmount()
  vi.useFakeTimers()
  const current = ref(session)
  let written: (() => void) | undefined
  mocks.write.mockImplementationOnce(() => new Promise<void>(resolve => { written = resolve }))
  app = createApp({ setup: () => () => h(CliChatView, {
    session: current.value, screenRevision: 0, screenLines: () => [],
  }) })
  app.mount(host)
  host.querySelector<HTMLButtonElement>('.cli-chat-model')!.click()
  await vi.advanceTimersByTimeAsync(0)
  current.value = { ...session, id: 's2' }
  await nextTick()
  written!()
  await vi.advanceTimersByTimeAsync(500)
  expect(mocks.write.mock.calls).toEqual([['\u001b[F\u0015/model', 's1']])
  expect(mocks.append).not.toHaveBeenCalled()
})

it('does not submit the wrong option when a cursor movement is never confirmed', async () => {
  app.unmount()
  vi.useFakeTimers()
  mocks.write.mockResolvedValue(undefined)
  screen = ['› 1. First  Model', '  2. Second  Model', 'Enter to select · Esc to cancel']
  app = createApp(CliChatView, { session, screenRevision: 0, screenLines: () => screen.map(text => ({ text, highlighted: false })) })
  app.mount(host)
  host.querySelectorAll<HTMLButtonElement>('.cli-chat-option')[1]!.click()
  await vi.advanceTimersByTimeAsync(1200)
  expect(mocks.write.mock.calls.map(call => call[0])).toEqual(['\u001b[B'])
  expect(host.querySelector('[role=alert]')?.textContent).toBe('CLI 选项尚未更新，请重试。')
})

it.each(['click', 'keyboard'])('keeps the model name through both Codex picker pages using %s', async method => {
  app.unmount()
  vi.useFakeTimers()
  mocks.read.mockResolvedValue({ model: '', turns: [] })
  const revision = ref(0)
  app = createApp({ setup: () => () => h(CliChatView, {
    session, screenRevision: revision.value, screenLines: () => screen.map(text => ({ text, highlighted: false })),
  }) })
  app.mount(host)
  await vi.advanceTimersByTimeAsync(0)
  host.querySelector<HTMLButtonElement>('.cli-chat-model')!.click()
  await vi.advanceTimersByTimeAsync(6000)
  screen = ['› 1. GPT-6.1-Sol (current)  Workhorse', '  2. GPT-6-Astra  Frontier', 'Enter to select · Esc to cancel']
  revision.value++
  await nextTick()
  expect(host.querySelector('[role="listbox"]')?.getAttribute('aria-label')).toBe('选择模型')
  expect(host.querySelector('.cli-chat-model')?.textContent).toBe('GPT-6.1-Sol')
  const choose = async () => {
    if (method === 'click') host.querySelector<HTMLButtonElement>('.cli-chat-option')!.click()
    else host.querySelector('textarea')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', cancelable: true }))
    await vi.advanceTimersByTimeAsync(100)
  }
  await choose()
  screen = []
  revision.value++
  await nextTick()
  await vi.advanceTimersByTimeAsync(100)
  screen = ['› 1. Medium (default)  Balanced', '  2. High  More reasoning', 'Enter to select · Esc to cancel']
  revision.value++
  await nextTick()
  await choose()
  screen = ['› Ask Codex to do anything']
  revision.value++
  await nextTick()
  await vi.advanceTimersByTimeAsync(1200)
  expect(host.querySelector('.cli-chat-model')?.textContent).toBe('GPT-6.1-Sol medium')
  expect(mocks.send).not.toHaveBeenCalled()
  if (method === 'click') {
    host.querySelector<HTMLButtonElement>('.cli-chat-model')!.click()
    await vi.advanceTimersByTimeAsync(250)
    screen = ['  1. Medium (current)  Balanced', '› 2. More reasoning…  Max and Ultra', 'Enter to select · Esc to cancel']
    revision.value++
    await nextTick()
    host.querySelectorAll<HTMLButtonElement>('.cli-chat-option')[1]!.click()
    await vi.advanceTimersByTimeAsync(100)
    expect(host.querySelector('.cli-chat-model')?.textContent).toBe('GPT-6.1-Sol medium')
    screen = ['  1. Max  More reasoning', '› 2. Ultra  Most reasoning', 'Enter to select · Esc to cancel']
    revision.value++
    await nextTick()
    host.querySelectorAll<HTMLButtonElement>('.cli-chat-option')[1]!.click()
    await vi.advanceTimersByTimeAsync(100)
    expect(host.querySelector('.cli-chat-model')?.textContent).toBe('GPT-6.1-Sol ultra')
  }
})


it('keeps 240 answers cached across clock ticks and only renders a changed answer', async () => {
  const turns = Array.from({ length: 240 }, (_, index) => ({ id: `long-${index}`, prompt: `prompt ${index}`, answer: `**answer ${index}**`,
    startedAt: index, completedAt: index + 1, durationMs: 1, interrupted: false, steps: [] }))
  mocks.read.mockResolvedValue({ model: 'model', turns })
  remountWithClock()
  await vi.advanceTimersByTimeAsync(1)
  expect(host.querySelectorAll('.cli-chat-answer')).toHaveLength(40)
  for (let index = 0; index < 5; index++) {
    Array.from(host.querySelectorAll<HTMLButtonElement>('button')).find(button => button.textContent === '加载更早记录')!.click()
    await vi.advanceTimersByTimeAsync(1)
  }
  expect(host.querySelectorAll('.cli-chat-answer')).toHaveLength(240)
  const rendered = markdownRender.mock.calls.length
  await vi.advanceTimersByTimeAsync(3000)
  expect(markdownRender.mock.calls.length).toBe(rendered)
  expect(mocks.read.mock.calls.at(-1)?.[1]).toBe(40)
  mocks.read.mockResolvedValue({ model: 'model', turns: turns.map((turn, index) => index === 239 ? { ...turn, answer: 'updated answer' } : turn) })
  await vi.advanceTimersByTimeAsync(1000)
  expect(markdownRender.mock.calls.length).toBe(rendered + 1)
  expect(host.querySelectorAll('.cli-chat-answer-body')[239].textContent).toContain('updated answer')
})

it('preserves the visible scroll anchor when prepending an older page', async () => {
  const turns = Array.from({ length: 90 }, (_, index) => ({ id: `anchor-${index}`, prompt: `prompt ${index}`, answer: 'answer',
    startedAt: index, completedAt: index + 1, durationMs: 1, interrupted: false, steps: [] }))
  mocks.read.mockResolvedValue({ model: 'model', turns })
  remountWithClock()
  await vi.advanceTimersByTimeAsync(1)
  const scroller = host.querySelector<HTMLElement>('.cli-chat-scroll')!
  Object.defineProperty(scroller, 'scrollHeight', { get: () => host.querySelectorAll('.cli-chat-turn').length * 100 })
  scroller.scrollTop = 20
  scroller.dispatchEvent(new Event('scroll'))
  await vi.advanceTimersByTimeAsync(1)
  expect(host.querySelectorAll('.cli-chat-answer')).toHaveLength(80)
  expect(scroller.scrollTop).toBe(4020)
})


it('discards a late history page after switching sessions and polls the new session', async () => {
  app.unmount()
  vi.useFakeTimers()
  let finish!: (value: unknown) => void
  mocks.read.mockImplementation((id: string) => id === 's1' ? new Promise(resolve => { finish = resolve }) : Promise.resolve({ model: 'new model', turns: [] }))
  const current = ref(session)
  app = createApp({ setup: () => () => h(CliChatView, { session: current.value, screenRevision: 0, screenLines: () => [] }) })
  app.mount(host)
  current.value = { ...session, id: 's2' }
  await vi.advanceTimersByTimeAsync(1)
  finish({ model: 'old model', turns: [{ id: 'old', prompt: 'old prompt', answer: 'old answer', steps: [], completedAt: 1 }] })
  await vi.advanceTimersByTimeAsync(1)
  expect(host.textContent).not.toContain('old answer')
  expect(host.querySelector('.cli-chat-model')?.textContent ?? host.textContent).not.toContain('old model')
  expect(mocks.read).toHaveBeenCalledWith('s2', 40)
})


it('pauses hidden settings polling and the UI clock, then refreshes immediately', async () => {
  mocks.read.mockResolvedValue({ model: 'model', turns: [{ id: 'active', prompt: 'work', answer: 'in progress',
    startedAt: Date.now() - 1000, completedAt: null, steps: [], durationMs: null, interrupted: false }] })
  remountWithClock()
  await vi.advanceTimersByTimeAsync(1)
  visibility.settingsOpen = true
  await nextTick()
  const reads = mocks.read.mock.calls.length
  const label = host.querySelector('.cli-chat-thinking-toggle')!.textContent
  await vi.advanceTimersByTimeAsync(5000)
  expect(mocks.read.mock.calls.length).toBe(reads)
  expect(host.querySelector('.cli-chat-thinking-toggle')!.textContent).toBe(label)
  visibility.settingsOpen = false
  await vi.advanceTimersByTimeAsync(1)
  expect(mocks.read.mock.calls.length).toBe(reads + 1)
  expect(host.querySelector('.cli-chat-thinking-toggle')!.textContent).not.toBe(label)
})

it('keeps the active overlay refreshing through false intersection reports, and pauses a hidden document', async () => {
  let reportHidden = () => {}
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback: (entries: unknown[]) => void) {
      reportHidden = () => callback([{ target: host.querySelector('.cli-chat'), isIntersecting: false }])
    }
    observe() {}
    disconnect() {}
  })
  try {
    remountWithClock()
    await vi.advanceTimersByTimeAsync(1)
    reportHidden()
    await nextTick()
    mocks.read.mockResolvedValue({ turns: [{ id: 'finished', prompt: 'work', startedAt: Date.now() - 4000,
      completedAt: Date.now(), answer: 'finished while overlay changed', steps: [] }] })
    await vi.advanceTimersByTimeAsync(1100)
    expect(host.textContent).toContain('finished while overlay changed')
    Object.defineProperty(document, 'hidden', { configurable: true, value: true })
    document.dispatchEvent(new Event('visibilitychange'))
    await nextTick()
    const reads = mocks.read.mock.calls.length
    await vi.advanceTimersByTimeAsync(3000)
    expect(mocks.read.mock.calls.length).toBe(reads)
    Object.defineProperty(document, 'hidden', { configurable: true, value: false })
    document.dispatchEvent(new Event('visibilitychange'))
    await vi.advanceTimersByTimeAsync(1)
    expect(mocks.read.mock.calls.length).toBe(reads + 1)
  } finally {
    delete (document as unknown as Record<string, unknown>).hidden
    vi.unstubAllGlobals()
  }
})

it('keeps checking hidden unconfirmed messages and stops after a late receipt', async () => {
  mocks.send.mockResolvedValue(true)
  remountWithClock()
  await vi.advanceTimersByTimeAsync(1)
  await typeAndSend('pending message')
  visibility.settingsOpen = true
  await nextTick()
  const reads = mocks.read.mock.calls.length
  await vi.advanceTimersByTimeAsync(1000)
  expect(mocks.read.mock.calls.length).toBeGreaterThan(reads)
  await vi.advanceTimersByTimeAsync(15000)
  expect(host.textContent).toContain('暂未确认 CLI 接收')
  mocks.read.mockResolvedValue({ turns: [{ id: 'late-hidden', prompt: 'pending message', startedAt: Date.now() - 16000, completedAt: Date.now(), answer: 'received', steps: [] }] })
  await vi.advanceTimersByTimeAsync(1000)
  expect(host.querySelector('.cli-chat-pending')).toBeNull()
  const stopped = mocks.read.mock.calls.length
  await vi.advanceTimersByTimeAsync(2000)
  expect(mocks.read.mock.calls.length).toBe(stopped)
})


it('keeps a loaded history page when an older hot poll resolves afterward', async () => {
  const transcript = { model: 'model', turns: Array.from({ length: 90 }, (_, index) => ({ id: `race-${index}`, prompt: `prompt ${index}`, answer: 'answer',
    startedAt: index, completedAt: index + 1, durationMs: 1, interrupted: false, steps: [] })) }
  mocks.read.mockResolvedValue(transcript)
  remountWithClock()
  await vi.advanceTimersByTimeAsync(1)
  let finish!: (value: unknown) => void
  mocks.read.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
  await vi.advanceTimersByTimeAsync(1000)
  Array.from(host.querySelectorAll<HTMLButtonElement>('button')).find(button => button.textContent === '加载更早记录')!.click()
  await vi.advanceTimersByTimeAsync(1)
  expect(host.querySelectorAll('.cli-chat-answer')).toHaveLength(80)
  finish({ ...transcript, turns: [] })
  await vi.advanceTimersByTimeAsync(1)
  expect(host.querySelectorAll('.cli-chat-answer')).toHaveLength(80)
})

it('links user paths with spaces and locations, supplemental messages and expanded tool output through the existing opener', async () => {
  mocks.resolve.mockImplementation(async path => ({ path, isFile: !path.endsWith('/') }))
  mocks.read.mockResolvedValue({ turns: [{ id: 'user-paths', prompt: '图片路径："D:/My Files/图像.png"\n查看 D:/demo/code.ts:12:3\n<script>alert(1)</script>', answer: 'ok',
    steps: [{ kind: 'user', title: '补充', detail: '目录：D:/demo/assets/' }, { kind: 'tool', title: '读取', detail: 'D:/demo/code.ts', output: 'D:/demo/code.ts:20:4', status: 'failed' }], startedAt: 0, completedAt: 1 }] })
  remountWithClock()
  await vi.advanceTimersByTimeAsync(1)
  await vi.waitFor(() => expect(host.querySelectorAll('.cli-chat-user-bubble a')).toHaveLength(3))
  expect(host.querySelector('.cli-chat-user-bubble script')).toBeNull()
  expect(host.querySelector('.cli-chat-user-bubble')?.textContent).toContain('<script>alert(1)</script>')
  const code = [...host.querySelectorAll<HTMLAnchorElement>('.cli-chat-user-bubble a')].find(link => link.textContent?.includes('code.ts'))!
  code.click()
  await vi.advanceTimersByTimeAsync(0)
  expect(mocks.openFile).toHaveBeenCalledWith('D:/demo/code.ts', 12, { column: 3 })
  await vi.waitFor(() => expect(host.querySelector('.cli-chat-step-result a')).not.toBeNull())
  host.querySelector<HTMLAnchorElement>('.cli-chat-step-result a')!.click()
  await vi.advanceTimersByTimeAsync(0)
  expect(mocks.openFile).toHaveBeenCalledWith('D:/demo/code.ts', 20, { column: 4 })
})

it('edits and resends a historical user message without consuming the shared composer draft', async () => {
  app.unmount()
  mocks.send.mockResolvedValue(true)
  const draft = ref('keep the main draft')
  const submitDraft = vi.fn()
  app = createApp({ render: () => h(CliChatView, { session, sharedComposer: true, submitDraft, draft: draft.value, 'onUpdate:draft': value => { draft.value = value } }) })
  app.mount(host)
  await vi.waitFor(() => expect(host.querySelector('[aria-label="编辑消息"]')).not.toBeNull())
  host.querySelector<HTMLButtonElement>('[aria-label="编辑消息"]')!.click()
  await nextTick()
  const editor = host.querySelector<HTMLTextAreaElement>('[aria-label="编辑历史消息"]')!
  expect(editor.value).toBe('say hi')
  editor.value = 'edited message'
  editor.dispatchEvent(new Event('input'))
  await nextTick()
  editor.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
  await vi.waitFor(() => expect(mocks.send).toHaveBeenCalledWith('s1', 'edited message', { preserveDraft: true }))
  await vi.waitFor(() => expect(host.querySelector('[aria-label="编辑历史消息"]')).toBeNull())
  expect(draft.value).toBe('keep the main draft')
  expect(submitDraft).not.toHaveBeenCalled()
  expect(host.querySelector('.cli-chat-pending')?.textContent).toContain('edited message')
})

it('retains failed edits for retry and lets Escape cancel without sending', async () => {
  mocks.send.mockResolvedValue(false)
  remountWithClock()
  await vi.advanceTimersByTimeAsync(1)
  host.querySelector<HTMLButtonElement>('[aria-label="编辑消息"]')!.click()
  await nextTick()
  const editor = host.querySelector<HTMLTextAreaElement>('[aria-label="编辑历史消息"]')!
  editor.value = 'retry this edit'
  editor.dispatchEvent(new Event('input'))
  await nextTick()
  const newline = new KeyboardEvent('keydown', { key: 'Enter', shiftKey: true, bubbles: true, cancelable: true })
  editor.dispatchEvent(newline)
  expect(newline.defaultPrevented).toBe(false)
  expect(mocks.send).not.toHaveBeenCalled()
  host.querySelector<HTMLButtonElement>('.cli-chat-message-submit')!.click()
  await vi.advanceTimersByTimeAsync(0)
  expect(editor.value).toBe('retry this edit')
  expect(host.querySelector('[role="alert"]')?.textContent).toContain('编辑内容已保留')
  expect(host.querySelector('.cli-chat-pending')).toBeNull()
  editor.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  await nextTick()
  expect(host.querySelector('[aria-label="编辑历史消息"]')).toBeNull()
  expect(host.querySelector('.cli-chat-user-bubble')?.textContent).toBe('say hi')
  expect(mocks.send).toHaveBeenCalledTimes(1)
})

it('resumes readable native history only when an edited message is sent and requests draft preservation', async () => {
  app.unmount()
  const original = await mocks.read()
  mocks.historyRead.mockResolvedValue(original)
  const submitHistory = vi.fn().mockResolvedValue(false)
  const history = { id: 'edit-history', providerKind: 'codex', nativeSessionId: 'old', title: 'old', summary: '', cwd: 'D:/Other', createdAt: '', updatedAt: '', messageCount: 2, sourcePath: 'old.jsonl', resumeSupported: true }
  app = createApp(CliChatView, { session, history, submitHistory, draft: 'unsent history draft' })
  app.mount(host)
  await vi.waitFor(() => expect(host.querySelector('[aria-label="编辑消息"]')).not.toBeNull())
  host.querySelector<HTMLButtonElement>('[aria-label="编辑消息"]')!.click()
  await nextTick()
  expect(submitHistory).not.toHaveBeenCalled()
  host.querySelector<HTMLButtonElement>('.cli-chat-message-submit')!.click()
  await vi.waitFor(() => expect(submitHistory).toHaveBeenCalledWith('say hi', { preserveDraft: true }))
  expect(host.querySelector('[aria-label="编辑历史消息"]')).not.toBeNull()
  expect(mocks.send).not.toHaveBeenCalled()
})

it('opens resolved bare workspace directories and inline images from chat', async () => {
  mocks.resolve.mockImplementation(async (path: string) => ({ path, isFile: path.endsWith('.png') }))
  mocks.read.mockResolvedValue({ turns: [{ id: 'paths', prompt: 'files', answer: '目录：demo/preview/v1/，图片 `demo/preview/v1/image.png`', steps: [], startedAt: 0, completedAt: 1 }] })
  remountWithClock()
  await vi.advanceTimersByTimeAsync(1)
  await nextTick()
  await vi.waitFor(() => expect(host.querySelectorAll('.cli-chat-answer-body a')).toHaveLength(2))
  const links = host.querySelectorAll<HTMLAnchorElement>('.cli-chat-answer-body a')
  links[0]!.click()
  await vi.advanceTimersByTimeAsync(0)
  expect(mocks.openFolder).toHaveBeenCalledWith('D:/demo/preview/v1/')
  links[1]!.click()
  await vi.advanceTimersByTimeAsync(0)
  expect(mocks.openFile).toHaveBeenCalledWith('D:/demo/preview/v1/image.png', undefined)
})

it('reads native history with expandable tool output and never writes to a terminal or starts a polling clock', async () => {
  app.unmount()
  vi.useFakeTimers()
  mocks.historyRead.mockResolvedValue({ model: '', turns: [{ id: 'old', prompt: 'old question', answer: 'old answer', startedAt: 1, completedAt: 2,
    steps: [{ kind: 'tool', title: '运行命令', detail: 'ls', output: 'actual tool output' }] }] })
  const history = { id: 'old-history', providerKind: 'dsh', nativeSessionId: 'old', title: 'old', summary: '', cwd: 'D:/Other', createdAt: '', updatedAt: '', messageCount: 2, sourcePath: 'D:/native/old.jsonl', resumeSupported: false }
  app = createApp(CliChatView, { session: { ...session, id: history.id }, history, screenRevision: 0, screenLines: () => [] })
  app.mount(host)
  await vi.advanceTimersByTimeAsync(0)
  expect(mocks.historyRead).toHaveBeenCalledWith('D:/Other', history.sourcePath, 40)
  expect(host.querySelector('textarea')).toBeNull()
  expect(host.querySelector('.cli-chat-model')).toBeNull()
  host.querySelector<HTMLButtonElement>('.cli-chat-thinking-toggle')!.click()
  await nextTick()
  const tool = host.querySelector<HTMLDetailsElement>('.cli-chat-step-disclosure')!
  tool.open = true
  tool.dispatchEvent(new Event('toggle'))
  await nextTick()
  expect(host.querySelector('.cli-chat-step-result .cli-chat-step-output')?.textContent?.trimEnd()).toBe('actual tool output')
  await vi.advanceTimersByTimeAsync(10_000)
  expect(mocks.historyRead).toHaveBeenCalledTimes(1)
  expect(mocks.write).not.toHaveBeenCalled()
  expect(mocks.send).not.toHaveBeenCalled()
})

it('adds selected files to a history draft without resuming or sending it', async () => {
  app.unmount()
  const history = { id: 'file-history', providerKind: 'codex', nativeSessionId: 'old', title: 'old', summary: '', cwd: 'D:/Other', createdAt: '', updatedAt: '', messageCount: 0, sourcePath: 'D:/native/old.jsonl', resumeSupported: true }
  mocks.historyRead.mockResolvedValue({ model: '', turns: [] })
  mocks.selectFiles.mockResolvedValue(['D:/Other/report.pdf', 'D:/Other/report.pdf'])
  const submit = vi.fn()
  app = createApp(CliChatView, { session, history, draft: '请读取', submitHistory: submit })
  app.mount(host)
  expect(host.querySelector('.cli-chat-composer-bar')?.firstElementChild?.getAttribute('aria-label')).toBe('附加文件')
  host.querySelector<HTMLButtonElement>('[aria-label="附加文件"]')!.click()
  await vi.waitFor(() => expect(host.querySelectorAll('.cli-image-chip')).toHaveLength(1))
  expect(host.querySelector('textarea')?.value).toBe('请读取')
  expect(host.querySelector('.cli-image-chip')?.textContent).toContain('PDF · 828 B')
  expect(mocks.selectFiles).toHaveBeenCalledWith(history.cwd)
  expect(submit).not.toHaveBeenCalled()
  expect(mocks.write).not.toHaveBeenCalled()
  expect(mocks.send).not.toHaveBeenCalled()
  host.querySelector<HTMLButtonElement>('.cli-image-preview')!.click()
  expect(mocks.openFile).toHaveBeenCalledWith('D:/Other/report.pdf')
  submit.mockResolvedValue(false)
  host.querySelector<HTMLButtonElement>('.cli-chat-send')!.click()
  await vi.waitFor(() => expect(submit).toHaveBeenCalledWith('文件路径：D:/Other/report.pdf\n请读取'))
  expect(host.querySelectorAll('.cli-image-chip')).toHaveLength(1)
  expect(host.querySelector('textarea')?.value).toBe('请读取')
  await vi.waitFor(() => expect(host.querySelector<HTMLButtonElement>('.cli-chat-send')!.disabled).toBe(false))
  submit.mockResolvedValue(true)
  host.querySelector<HTMLButtonElement>('.cli-chat-send')!.click()
  await vi.waitFor(() => expect(host.querySelectorAll('.cli-image-chip')).toHaveLength(0))
  expect(localStorage.getItem('superhigh.terminal-draft.history:file-history')).toBeNull()
})

it('keeps pasted history images as persistent attachments and can send them without text', async () => {
  app.unmount()
  const history = { id: 'image-history', providerKind: 'codex', nativeSessionId: 'old', title: 'old', summary: '', cwd: 'D:/Other', createdAt: '', updatedAt: '', messageCount: 0, sourcePath: 'D:/native/old.jsonl', resumeSupported: true }
  mocks.historyRead.mockResolvedValue({ model: '', turns: [] })
  const submit = vi.fn().mockResolvedValue(true)
  app = createApp(CliChatView, { session, history, submitHistory: submit })
  app.mount(host)
  const event = new Event('paste', { bubbles: true, cancelable: true })
  Object.defineProperty(event, 'clipboardData', { value: { files: [new File(['image'], 'paste.png', { type: 'image/png' })], items: [] } })
  host.querySelector('textarea')!.dispatchEvent(event)
  expect(event.defaultPrevented).toBe(true)
  await vi.waitFor(() => expect(host.querySelectorAll('.cli-image-chip')).toHaveLength(1))
  expect(host.querySelector('textarea')?.value).toBe('')
  expect(mocks.write).not.toHaveBeenCalled()
  expect(submit).not.toHaveBeenCalled()
  app.unmount()
  app = createApp(CliChatView, { session, history, submitHistory: submit })
  app.mount(host)
  await nextTick()
  expect(host.querySelectorAll('.cli-image-chip')).toHaveLength(1)
  host.querySelector<HTMLButtonElement>('.cli-chat-send')!.click()
  await vi.waitFor(() => expect(submit).toHaveBeenCalledWith('图片路径：D:/Other/.superhigh/pasted-images/paste.png'))
  await vi.waitFor(() => expect(host.querySelectorAll('.cli-image-chip')).toHaveLength(0))
})

it('keeps native history drafts local, submits once, and retains text on failure', async () => {
  app.unmount()
  vi.useFakeTimers()
  mocks.historyRead.mockResolvedValue({ model: '', turns: [] })
  const history = { id: 'old-history', providerKind: 'codex', nativeSessionId: 'old', title: 'old', summary: '', cwd: 'D:/Other', createdAt: '', updatedAt: '', messageCount: 0, sourcePath: 'D:/native/old.jsonl', resumeSupported: true }
  let finish!: (value: boolean) => void
  const submit = vi.fn(() => new Promise<boolean>(resolve => { finish = resolve }))
  app = createApp(CliChatView, { session, history, submitHistory: submit, screenRevision: 0, screenLines: () => [] })
  app.mount(host)
  await vi.advanceTimersByTimeAsync(0)
  const input = host.querySelector('textarea')!
  input.value = '/model'
  input.dispatchEvent(new Event('input'))
  await vi.advanceTimersByTimeAsync(10_000)
  expect(submit).not.toHaveBeenCalled()
  expect(mocks.write).not.toHaveBeenCalled()
  expect(mocks.send).not.toHaveBeenCalled()
  expect(mocks.historyRead).toHaveBeenCalledTimes(1)
  expect(host.querySelector('.cli-chat-model')?.textContent).toBe('configured-model high')
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', cancelable: true }))
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', cancelable: true }))
  await nextTick()
  expect(submit).toHaveBeenCalledTimes(1)
  expect(submit).toHaveBeenCalledWith('/model')
  expect(host.querySelector<HTMLButtonElement>('.cli-chat-send')!.disabled).toBe(true)
  finish(false)
  await vi.advanceTimersByTimeAsync(0)
  expect(input.value).toBe('/model')
  expect(host.textContent).toContain('草稿已保留')
  host.querySelector<HTMLButtonElement>('.cli-chat-send')!.click()
  await nextTick()
  finish(true)
  await vi.advanceTimersByTimeAsync(0)
  expect(input.value).toBe('')
  expect(mocks.write).not.toHaveBeenCalled()
  expect(mocks.send).not.toHaveBeenCalled()
})
