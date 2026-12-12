import { createApp, h, nextTick, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MobileHostApi, MobileHostError } from '@/lib/hostApi'
import type { CliViewMode } from '@/types'
import MobileSessions from './MobileSessions.vue'

const output = vi.hoisted(() => ({ write: vi.fn(), reset: vi.fn(), resize: vi.fn(), sourceResize: vi.fn(), input: (_input: string) => {}, focus: vi.fn(), line: '', screen: [] as Array<{ text: string; highlighted: boolean }> }))
vi.mock('./mobileTerminalRenderer', () => ({
  MOBILE_TERMINAL_CLEAR: '',
  MOBILE_TERMINAL_FRAME_TIMEOUT_MS: 250,
  MobileTerminalRenderer: class {
    hasPendingOutput = false
    resizeSource(cols: number, rows: number) { output.sourceResize(cols, rows) }
    resizeViewport() {}
    reset() {}
    dispose() {}
    render(data: string) { return data }
    flushPending() { return '' }
    takeHistoryCorrections() { return [] }
    screenLines() { return output.screen }
  },
  writeMobileTerminalProjection: async (terminal: { write: (text: string, done: () => void) => void }, text: string) => {
    if (text) await new Promise<void>(resolve => terminal.write(text, resolve))
  },
}))
vi.mock('@xterm/xterm', () => ({ Terminal: class {
  cols = 60
  rows = 20
  options = { fontSize: 14, theme: {} }
  resize(cols: number, rows: number) { this.cols = cols; this.rows = rows; output.resize(cols, rows) }
  loadAddon() {}
  open() {}
  onData(callback: (input: string) => void) { output.input = callback }
  focus() { output.focus() }
  hasSelection() { return false }
  buffer = { active: { viewportY: 0, getLine: () => ({ translateToString: () => output.line }) } }
  dispose() {}
  reset() { output.reset() }
  write(text: string, done: () => void) { output.write(text); done() }
} }))
vi.mock('@xterm/addon-fit', () => ({ FitAddon: class { proposeDimensions() { return { cols: 60, rows: 20 } } } }))

const session = { id: 'terminal-1', title: 'Codex', cwd: 'C:/work', providerKind: 'codex' }
let dispose: (() => void) | undefined
let root: HTMLDivElement
const flush = async () => { for (let i = 0; i < 12; i++) await nextTick() }

function mount(api: object, connected = true, viewMode = ref<CliViewMode>('chat'), onOpenFile?: (target: unknown) => void) {
  root = document.createElement('div')
  document.body.append(root)
  const app = createApp({ render: () => h(MobileSessions, { api: api as MobileHostApi, root: 'C:/work', mode: 'ai', viewMode: viewMode.value, connected, onOpenFile }) })
  app.mount(root)
  dispose = () => { app.unmount(); root.remove() }
}

function mockApi() {
  return {
    listTerminals: vi.fn().mockResolvedValue([session]),
    listProviders: vi.fn().mockResolvedValue([{ providerKind: 'codex', name: 'Codex', available: true }]),
    terminalChat: vi.fn().mockResolvedValue(null),
    sendTerminalChat: vi.fn().mockResolvedValue({ ok: true }),
    openTerminalModelMenu: vi.fn().mockResolvedValue({ ok: true }),
    terminalBuffer: vi.fn().mockResolvedValue({ buffer: 'ready', startByte: 0, endByte: 5, running: true, reset: false }),
    writeTerminal: vi.fn().mockResolvedValue({ ok: true }),
    resizeTerminal: vi.fn().mockResolvedValue({ ok: true }),
    closeTerminal: vi.fn().mockResolvedValue({ ok: true }),
  }
}

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', '') }
  HTMLDialogElement.prototype.close = function () { this.removeAttribute('open') }
  vi.useFakeTimers()
  vi.clearAllMocks()
  output.screen = []
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
})
afterEach(() => {
  dispose?.()
  document.querySelectorAll('.chat-control-panel').forEach(panel => panel.remove())
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('mobile CLI sessions', () => {
  it('filters desktop slash completions and sends the selected skill with the expanded command', async () => {
    const api = {
      ...mockApi(),
      completions: vi.fn().mockResolvedValue({
        skills: [{ name: 'audit', description: '检查', scope: 'project', path: 'C:/work/audit/SKILL.md' }],
        commands: [{ name: 'check', description: '检查修改', commandId: 'check', scope: 'project', path: 'C:/work/commands.json', content: '检查本次修改' }],
        order: 'globalLast', status: '',
      }),
    }
    mount(api)
    await flush()
    const input = root.querySelector<HTMLTextAreaElement>('.cli-chat-input')!
    const type = async (text: string) => {
      input.value = text
      input.dispatchEvent(new Event('input'))
      await flush()
    }
    await type('a/b')
    expect(api.completions).not.toHaveBeenCalled()
    await type('/')
    expect(api.completions).toHaveBeenCalledWith('C:/work')
    expect(root.querySelectorAll('.skill-completion-item')).toHaveLength(3)
    await type('/aud')
    expect(api.completions).toHaveBeenCalledOnce()
    root.querySelector<HTMLElement>('.skill-completion-item')!.click()
    await flush()
    expect(root.querySelector('.skill-invocation-chip')?.textContent).toContain('/audit')
    expect(input.value).toBe('')
    await type('/check')
    root.querySelector<HTMLElement>('.skill-completion-item')!.click()
    await flush()
    expect(input.value).toBe('检查本次修改')
    expect(api.sendTerminalChat).not.toHaveBeenCalled()
    root.querySelector<HTMLButtonElement>('.cli-chat-send')!.click()
    await flush()
    expect(api.sendTerminalChat).toHaveBeenCalledWith(session.id, expect.stringContaining('Skill 文件：C:/work/audit/SKILL.md'), false)
    expect(api.sendTerminalChat.mock.calls[0][1]).toMatch(/检查本次修改$/)
    expect(root.querySelector('.skill-invocation-chip')).toBeNull()
  })

  it('opens prompt history on demand in work mode without writing slash to the terminal', async () => {
    const api = {
      ...mockApi(),
      completions: vi.fn().mockResolvedValue({ skills: [], commands: [], order: 'globalFirst', status: '' }),
      promptHistory: vi.fn().mockResolvedValue([{ id: 'a', content: '提示词正文', timestamp: '2026-12-11' }]),
    }
    mount(api, true, ref('work'))
    await flush()
    const input = root.querySelector<HTMLTextAreaElement>('.cli-chat-input')!
    input.value = '/prompt'
    input.dispatchEvent(new Event('input'))
    await flush()
    expect(api.promptHistory).not.toHaveBeenCalled()
    root.querySelector<HTMLElement>('.skill-completion-item')!.click()
    await flush()
    expect(api.promptHistory).toHaveBeenCalledWith('C:/work')
    root.querySelector<HTMLElement>('.prompt-history-item')!.click()
    await flush()
    expect(input.value).toBe('提示词正文')
    expect(api.writeTerminal).not.toHaveBeenCalled()
  })

  it('opens encoded workspace links from chat in the mobile viewer', async () => {
    const api = mockApi()
    const openFile = vi.fn()
    api.terminalChat.mockResolvedValue({ model: 'codex', turns: [{
      id: 'link', steps: [], completedAt: 2, answer: '[真机验收说明](/C:/work/docs/%E9%AA%8C%E6%94%B6%20%E8%AF%B4%E6%98%8E.md#L12C3)',
    }] })
    mount(api, true, ref('chat'), openFile)
    await flush()
    const link = root.querySelector<HTMLAnchorElement>('.mobile-chat-answer a')!
    expect(link.textContent).toBe('真机验收说明')
    expect(link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))).toBe(false)
    expect(openFile).toHaveBeenCalledWith(expect.objectContaining({ kind: 'file', path: 'C:/work/docs/验收 说明.md', lineNumber: 12, column: 3 }))
  })

  it('switches the selected session between chat and work while preserving the message draft', async () => {
    const api = mockApi()
    const viewMode = ref<CliViewMode>('chat')
    mount(api, true, viewMode)
    await flush()
    expect(root.querySelector('.mobile-chat-mode')).toBeNull()
    expect(root.querySelector('.mobile-chat-scroll')).not.toBeNull()
    expect(api.terminalChat).toHaveBeenCalledWith(session.id)
    const input = root.querySelector<HTMLTextAreaElement>('textarea[aria-label="消息"]')!
    input.value = '待发送的草稿'
    input.dispatchEvent(new Event('input'))

    viewMode.value = 'work'
    await flush()
    const workArea = root.querySelector<HTMLElement>('.mobile-terminal-area')!
    expect(workArea.style.display).not.toBe('none')
    expect(root.querySelector('.mobile-chat-scroll')).toBeNull()
    api.terminalChat.mockClear()
    await vi.advanceTimersByTimeAsync(1500)
    expect(api.terminalChat).not.toHaveBeenCalled()

    viewMode.value = 'chat'
    await flush()
    expect(workArea.style.display).toBe('none')
    expect(root.querySelector('.mobile-chat-scroll')).not.toBeNull()
    expect(api.terminalChat).toHaveBeenCalledWith(session.id)
    expect(root.querySelector('[role="tab"][aria-selected="true"]')?.getAttribute('aria-label')).toBe('Codex')
    expect(root.querySelector('textarea[aria-label="消息"]')).toBe(input)
    expect(input.value).toBe('待发送的草稿')
  })

  it('keeps async replies outside folded mobile tool groups in chronological order', async () => {
    const api = mockApi()
    const reply = '<send_user_message_question_reply>[{"question":"保留？","answer":"保留"}]</send_user_message_question_reply>'
    api.terminalChat.mockResolvedValue({ model: 'codex', turns: [{
      id: 'turn-1', prompt: reply, startedAt: 1, completedAt: 2, durationMs: 1, interrupted: false,
      steps: [{ kind: 'tool', title: '检查', detail: 'a' }, { kind: 'user', title: '补充', detail: reply },
        { kind: 'text', title: '完成', detail: 'b' }], answer: '完成',
    }] })
    mount(api); await flush()
    expect([...root.querySelectorAll('.mobile-chat-turn > *')].map(node => node.className)).toEqual([
      'cli-async-reply', 'mobile-chat-steps', 'cli-async-reply', 'mobile-chat-steps', 'mobile-chat-answer',
    ])
    expect(root.textContent).not.toContain('send_user_message_question_reply')
  })

  it('renders tool logs with shared ANSI styles and preserves literal output and Markdown text', async () => {
    const api = mockApi()
    api.terminalChat.mockResolvedValue({ model: 'codex', turns: [{
      id: 'turn-1', prompt: '运行工具', startedAt: 1, completedAt: 2, durationMs: 1, interrupted: false,
      steps: [
        { kind: 'tool', title: '原始 ANSI', detail: '命令', output: '\u001b[31m红色\u001b[0m 普通' },
        { kind: 'tool', title: '转义 ANSI', detail: '命令', output: '\\x1b[32m绿色\\x1b[0m' },
        { kind: 'tool', title: '普通日志', detail: '命令', output: '<div>原始日志</div>' },
        { kind: 'tool', title: '详情回退', detail: '只有详情' },
        { kind: 'text', title: '正文', detail: '**加粗正文**' },
      ], answer: '**最终回答**',
    }] })
    mount(api); await flush()
    const steps = root.querySelectorAll('.mobile-chat-step')
    for (const step of steps) {
      const tool = step.querySelector<HTMLDetailsElement>('.cli-chat-step-disclosure')
      if (tool) { tool.open = true; tool.dispatchEvent(new Event('toggle')) }
    }
    await nextTick()
    expect(steps[0].querySelector('.cli-chat-step-result code span')?.getAttribute('style')).toContain('var(--terminal-ansi-red)')
    expect(steps[0].querySelector('.cli-chat-step-result code')?.textContent?.trimEnd()).toBe('红色 普通')
    expect(steps[0].querySelector('.cli-chat-step-result code span')?.textContent).toBe('红色')
    expect(steps[1].querySelector('.cli-chat-step-result code span')?.getAttribute('style')).toContain('var(--terminal-ansi-green)')
    expect(steps[1].querySelector('.cli-chat-step-result code')?.textContent?.trimEnd()).toBe('绿色')
    expect(steps[2].querySelector('.cli-chat-step-result code')?.textContent).toContain('<div>原始日志</div>')
    expect(steps[2].querySelector('.cli-chat-step-result code div')).toBeNull()
    expect(steps[3].querySelector('code')?.textContent).toContain('只有详情')
    expect(steps[4].querySelector('.markdown-body strong')?.textContent).toBe('加粗正文')
    expect(root.querySelector('.mobile-chat-answer .markdown-body strong')?.textContent).toBe('最终回答')
  })

  it('shows live titles for selected and background sessions and scrolls overflowing labels on hover', async () => {
    const api = mockApi()
    const second = { id: 'terminal-2', title: 'Claude', cwd: 'C:/work', providerKind: 'claude' }
    api.listTerminals.mockResolvedValue([session, second])
    api.terminalBuffer.mockImplementation((id: string, after: number) => {
      const buffer = id === session.id ? '\u001b]0;正在处理任务\u0007' : '\u001b]2;后台会话标题\u0007'
      return after ? new Promise(() => {}) : Promise.resolve({ buffer, startByte: 0, endByte: 30, running: true, reset: false, cols: 120, rows: 32 })
    })
    mount(api); await flush()
    const tabs = root.querySelectorAll<HTMLElement>('[role="tab"]')
    expect([...tabs].map(tab => tab.getAttribute('aria-label'))).toEqual(['正在处理任务', '后台会话标题'])
    expect(tabs[0].querySelector('svg')?.getAttribute('aria-label')).toBe('Codex')
    expect(tabs[1].querySelector('svg')?.getAttribute('aria-label')).toBe('Claude')
    const label = tabs[0].querySelector<HTMLElement>('.mobile-session-tab-label')!
    Object.defineProperty(label, 'clientWidth', { value: 50 })
    Object.defineProperty(label.firstElementChild, 'scrollWidth', { value: 150 })
    tabs[0].dispatchEvent(new MouseEvent('mouseenter'))
    expect(label.classList.contains('is-overflowing')).toBe(true)
    expect(label.style.getPropertyValue('--title-scroll-distance')).toBe('100px')
    tabs[0].dispatchEvent(new MouseEvent('mouseleave'))
    expect(label.classList.contains('is-overflowing')).toBe(false)
  })

  it('uses the shared PTY grid before parsing output and never resizes it for the phone', async () => {
    const api = mockApi()
    api.terminalBuffer.mockResolvedValueOnce({ buffer: 'wide frame', startByte: 0, endByte: 10, running: true, reset: false, cols: 132, rows: 40 })
      .mockImplementation(() => new Promise(() => {}))
    mount(api); await flush()
    expect(output.sourceResize).toHaveBeenCalledWith(132, 40)
    expect(output.sourceResize.mock.invocationCallOrder.at(-1)).toBeLessThan(output.write.mock.invocationCallOrder[0])
    const host = root.querySelector<HTMLElement>('.mobile-terminal')!
    Object.defineProperty(host, 'clientHeight', { configurable: true, value: 240 })
    root.querySelector('textarea')!.dispatchEvent(new FocusEvent('focus'))
    await vi.advanceTimersByTimeAsync(150)
    expect(output.resize).toHaveBeenLastCalledWith(60, 20)
    expect(api.resizeTerminal).not.toHaveBeenCalled()
    dispose?.(); dispose = undefined
    expect(api.resizeTerminal).not.toHaveBeenCalled()
  })

  it('waits for output even at cursor zero and cancels the pending read when leaving', async () => {
    const api = mockApi()
    api.terminalBuffer.mockResolvedValueOnce({ buffer: '', startByte: 0, endByte: 0, running: true, reset: false, cols: 120, rows: 32 })
      .mockImplementation(() => new Promise(() => {}))
    mount(api); await flush()
    await vi.advanceTimersByTimeAsync(1)
    expect(api.terminalBuffer).toHaveBeenCalledTimes(2)
    const options = api.terminalBuffer.mock.calls[1][2] as { waitMs: number; signal: AbortSignal }
    expect(options.waitMs).toBe(1000)
    expect(options.signal.aborted).toBe(false)
    dispose?.(); dispose = undefined
    expect(options.signal.aborted).toBe(true)
  })

  it('starts the next incremental read after drawing without a 350 ms pause', async () => {
    const api = mockApi()
    api.terminalBuffer.mockResolvedValueOnce({ buffer: 'first', startByte: 0, endByte: 5, running: true, reset: false, cols: 120, rows: 32 })
      .mockResolvedValueOnce({ buffer: 'second', startByte: 0, endByte: 11, running: true, reset: false, cols: 120, rows: 32 })
      .mockImplementation(() => new Promise(() => {}))
    mount(api); await flush()
    await vi.advanceTimersByTimeAsync(2)
    expect(output.write.mock.calls.map(call => call[0])).toEqual(['first', 'second'])
    expect(api.terminalBuffer.mock.calls.map(call => call[1])).toEqual([0, 5, 11])
  })

  it('closes the clicked session immediately and leaves the chat controls ready for a new conversation', async () => {
    const api = mockApi()
    mount(api); await flush()
    root.querySelector<HTMLButtonElement>('[aria-label="关闭 Codex"]')!.click()
    await flush()
    expect(api.closeTerminal.mock.calls).toEqual([['terminal-1']])
    expect(root.querySelector('[role="tab"]')).toBeNull()
    expect(root.querySelector('.terminal-empty-card')).toBeNull()
    expect(root.querySelector('button[aria-label="选择供应商"]')).not.toBeNull()
  })
  it('keeps the session available when closing fails', async () => {
    const api = mockApi()
    api.closeTerminal.mockRejectedValue(new Error('close failed'))
    mount(api); await flush()
    root.querySelector<HTMLButtonElement>('[aria-label="关闭 Codex"]')!.click()
    await flush()
    expect(root.querySelector('[role="tab"]')).not.toBeNull()
    expect(root.textContent).toContain('close failed')
  })
  it('starts a CLI from the chat provider selector', async () => {
    const api = { ...mockApi(), createTerminal: vi.fn().mockResolvedValue(session) }
    api.listTerminals.mockResolvedValue([])
    mount(api); await flush()
    root.querySelector<HTMLButtonElement>('button[aria-label="选择供应商"]')!.click()
    await flush()
    const dialog = root.querySelector<HTMLElement>('[aria-label="选择供应商"].mobile-provider-dialog')!
    expect(dialog).not.toBeNull()
    expect(dialog.querySelector('select')).toBeNull()
    dialog.querySelector<HTMLButtonElement>('.mobile-project-row')!.click()
    await flush()
    expect(api.createTerminal.mock.calls).toEqual([['C:/work', 'codex']])
    expect(root.querySelector('.terminal-empty-card')).toBeNull()
    expect(root.querySelector('[role="tab"]')).not.toBeNull()
  })
  it('creates another chat of the same provider, waits for its first prompt and keeps drafts separate', async () => {
    const next = { ...session, id: 'second', title: 'Second' }
    const api = { ...mockApi(), createTerminal: vi.fn().mockResolvedValue(next),
      uploadAttachment: vi.fn().mockResolvedValue({ path: 'C:/work/test.txt' }) }
    mount(api); await flush()
    const input = root.querySelector<HTMLTextAreaElement>('.cli-chat-composer .cli-chat-input')!
    input.value = '保留在原会话'
    input.dispatchEvent(new Event('input'))
    const picker = root.querySelector<HTMLInputElement>('[aria-label="选择文件"]')!
    Object.defineProperty(picker, 'files', { value: [new File(['data'], 'test.txt')] })
    picker.dispatchEvent(new Event('change'))
    await flush()
    expect(root.querySelector('.mobile-compose-row [aria-label="选择工作目录"]')).toBeNull()
    root.querySelector<HTMLButtonElement>('.mobile-chat-header [aria-label="新建聊天"]')!.click()
    await flush()
    expect(api.createTerminal).not.toHaveBeenCalled()
    root.querySelector<HTMLButtonElement>('.mobile-provider-dialog[open] .mobile-project-row')!.click()
    await flush()
    expect(api.createTerminal.mock.calls).toEqual([['C:/work', 'codex']])
    expect(root.querySelectorAll('[role=tab]')).toHaveLength(2)
    expect(input.value).toBe('')
    expect(root.querySelector('.mobile-attachment-list')).toBeNull()
    input.value = '新会话首条'
    input.dispatchEvent(new Event('input'))
    await flush()
    root.querySelector<HTMLButtonElement>('.cli-chat-send')!.click()
    await flush()
    expect(api.sendTerminalChat.mock.calls).toEqual([['second', '新会话首条', true]])
    root.querySelector<HTMLButtonElement>('[role=tab]')!.click()
    await flush()
    expect(input.value).toBe('保留在原会话')
    expect(root.querySelector('.mobile-attachment-list')?.textContent).toContain('test.txt')
  })

  it('keeps the existing session and draft when new chat creation fails', async () => {
    const api = { ...mockApi(), createTerminal: vi.fn().mockRejectedValue(new Error('创建失败')) }
    mount(api); await flush()
    const input = root.querySelector('textarea')!
    input.value = '原草稿'
    input.dispatchEvent(new Event('input'))
    root.querySelector<HTMLButtonElement>('.mobile-new-chat')!.click()
    await flush()
    root.querySelector<HTMLButtonElement>('.mobile-provider-dialog .mobile-project-row')!.click()
    await flush()
    expect(root.querySelector('[role=alert]')?.textContent).toContain('创建失败')
    expect(input.value).toBe('原草稿')
    expect(root.querySelector('[role=tab][aria-selected=true]')).not.toBeNull()
  })

  it('only offers interrupt for an active turn with an empty draft', async () => {
    const api = { ...mockApi(), codexChatAction: vi.fn().mockResolvedValue({ state: 'accepted' }) }
    api.terminalChat.mockResolvedValue({ turns: [], codexRuntime: { status: 'running' } } as never)
    mount(api); await flush()
    const input = root.querySelector('textarea')!
    input.value = '草稿'
    input.dispatchEvent(new Event('input'))
    await flush()
    expect(root.querySelector('[aria-label="中断"]')).toBeNull()
    input.value = ''
    input.dispatchEvent(new Event('input'))
    await flush()
    root.querySelector<HTMLButtonElement>('[aria-label="中断"]')!.click()
    await flush()
    expect(api.codexChatAction.mock.calls).toEqual([[session.id, { kind: 'interrupt' }]])
    expect(api.writeTerminal).not.toHaveBeenCalled()
    expect(api.sendTerminalChat).not.toHaveBeenCalled()
  })

  it('provides usage, Fast and tap-through model reasoning controls without hovering', async () => {
    const api = { ...mockApi(), codexChatAction: vi.fn().mockResolvedValue({ state: 'accepted' }),
      terminalControls: vi.fn().mockResolvedValue({ provider: 'codex', model: 'test',
        context: { usedTokens: 500, windowTokens: 1000, segments: [] },
        models: [{ id: 'test', label: 'Test', efforts: [{ id: 'high', label: 'High' }] }] }) }
    mount(api); await flush()
    expect(root.querySelector('[aria-label="中断"]')).toBeNull()
    root.querySelector<HTMLButtonElement>('.chat-context-button')!.click()
    await flush()
    expect(document.querySelector('.chat-context-panel')?.textContent).toContain('50%')
    root.querySelector<HTMLButtonElement>('.chat-fast-button')!.click()
    await flush()
    expect(api.codexChatAction).toHaveBeenCalledWith(session.id, { kind: 'settings', fast: true })
    root.querySelector<HTMLButtonElement>('.cli-chat-model')!.click()
    await flush()
    const row = document.querySelector<HTMLButtonElement>('.chat-model-menu [role=option]')!
    row.click()
    await flush()
    expect(api.codexChatAction).toHaveBeenCalledTimes(1)
    document.querySelector<HTMLButtonElement>('[aria-label="返回模型列表"]')!.click()
    await flush()
    row.click()
    await flush()
    document.querySelector<HTMLButtonElement>('.chat-model-submenu button:last-child')!.click()
    await flush()
    expect(api.codexChatAction).toHaveBeenCalledWith(session.id, { kind: 'settings', model: 'test', effort: 'high' })
  })

  it('can create from history while the list is loading and search completed results', async () => {
    const api = { ...mockApi(), listConversations: vi.fn().mockResolvedValue([
      { id: 'a', cwd: 'C:/work', updatedAt: new Date().toISOString(), title: '文档', providerKind: 'codex', summary: '说明书', sourcePath: 'doc' },
      { id: 'b', cwd: 'C:/work', updatedAt: new Date(Date.now() - 86400000).toISOString(), title: '会话', providerKind: 'codex', summary: '更新', sourcePath: 'chat' },
    ]), createTerminal: vi.fn().mockResolvedValue({ ...session, id: 'new' }) }
    const view = ref<InstanceType<typeof MobileSessions>>()
    root = document.createElement('div')
    document.body.append(root)
    const app = createApp({ render: () => h(MobileSessions, { ref: view, api: api as unknown as MobileHostApi, root: 'C:/work', mode: 'ai', viewMode: 'chat' }) })
    app.mount(root)
    dispose = () => { app.unmount(); root.remove() }
    await flush()
    await view.value!.loadHistory()
    await flush()
    expect([...root.querySelectorAll('.mobile-session-group')].map(el => el.textContent)).toEqual(['当前会话', '今天', '昨天'])
    const search = root.querySelector<HTMLInputElement>('[aria-label="搜索历史对话"]')!
    search.value = '说明书'
    search.dispatchEvent(new Event('input'))
    await flush()
    expect(root.querySelectorAll('.mobile-history-row')).toHaveLength(1)
    expect(root.querySelector('.mobile-history-row')?.textContent).toContain('文档')
    await view.value!.loadHistory()
    let resolve!: (value: unknown[]) => void
    api.listConversations.mockImplementationOnce(() => new Promise(done => { resolve = done }))
    const pending = view.value!.loadHistory()
    await flush()
    root.querySelector<HTMLButtonElement>('.mobile-new-chat')!.click()
    await flush()
    root.querySelector<HTMLButtonElement>('.mobile-provider-dialog[open] .mobile-project-row')!.click()
    await flush()
    expect(api.createTerminal).toHaveBeenCalledOnce()
    resolve([])
    await pending
    await flush()
    expect(root.querySelector('.mobile-history')).toBeNull()
    expect(root.querySelector('.cli-chat-input')).not.toBeNull()
  })

  it('keeps only icons above chat and places session lists and work launchers in the drawer', async () => {
    const api = mockApi()
    root = document.createElement('div')
    document.body.append(root)
    const viewMode = ref<CliViewMode>('chat')
    const app = createApp({ render: () => h('main', [
      h('aside', { id: 'mobile-cli-launchers' }),
      h(MobileSessions, { api: api as unknown as MobileHostApi, root: 'C:/work', mode: 'ai', viewMode: viewMode.value, launcherTarget: true }),
    ]) })
    app.mount(root)
    dispose = () => { app.unmount(); root.remove() }
    await flush()
    expect(root.querySelector('.mobile-chat-header')?.textContent?.trim()).toBe('')
    expect(root.querySelector('.mobile-chat-header .mobile-new-chat svg')).not.toBeNull()
    expect(root.querySelector('#mobile-cli-launchers [role="tab"]')?.getAttribute('aria-label')).toBe('Codex')
    expect(root.querySelector('#mobile-cli-launchers .mobile-cli-launchers')).toBeNull()
    expect(root.querySelector('[aria-label="唤起指令"]')).toBeNull()
    expect(root.querySelector('[aria-label="按键栏"]')).toBeNull()
    viewMode.value = 'work'
    await flush()
    const launcher = root.querySelector<HTMLButtonElement>('#mobile-cli-launchers button[title="Codex"]')!
    expect(launcher).not.toBeNull()
    expect(launcher.disabled).toBe(false)
    expect(launcher.querySelector('svg')?.getAttribute('aria-label')).toBe('Codex')
    expect(root.querySelector('.mobile-sessions .mobile-cli-launchers')).toBeNull()
  })
  it('discards queued keystrokes after the view is disposed', async () => {
    const api = mockApi()
    let finish!: () => void
    api.writeTerminal.mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve({ ok: true }) }))
    mount(api); await flush()
    output.input('a'); output.input('b'); await flush()
    dispose?.(); dispose = undefined
    finish(); await flush()
    expect(api.writeTerminal.mock.calls.map(call => call[1])).toEqual(['a'])
  })
  it('forwards typed input and deletion in order while an earlier write is pending', async () => {
    const api = mockApi()
    let finish!: () => void
    api.writeTerminal.mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve({ ok: true }) }))
    mount(api); await flush()
    output.input('/model'); output.input('\u007f'); output.input('\u001b[3~')
    await flush()
    expect(api.writeTerminal).toHaveBeenCalledTimes(1)
    finish(); await flush()
    expect(api.writeTerminal.mock.calls.map(call => call[1])).toEqual(['/model', '\u007f', '\u001b[3~'])
  })

  it('completes a tapped terminal command and focuses its editor without executing it', async () => {
    const api = mockApi()
    mount(api, true, ref('work')); await flush()
    root.querySelector<HTMLButtonElement>('[aria-label="唤起指令"]')!.click(); await flush()
    const host = root.querySelector<HTMLElement>('.mobile-terminal')!
    const screen = document.createElement('div'); screen.className = 'xterm-screen'; host.append(screen)
    screen.getBoundingClientRect = () => ({ top: 0, height: 400 }) as DOMRect
    output.line = '  /model   choose a model'
    host.dispatchEvent(new MouseEvent('click', { clientY: 30, bubbles: true })); await flush()
    expect(api.writeTerminal).toHaveBeenLastCalledWith('terminal-1', '\u001b[F\u0015/model ')
    expect(output.focus).toHaveBeenCalled()
    expect(api.writeTerminal).not.toHaveBeenCalledWith('terminal-1', '\r')
  })
  it('shows the session title and opens and navigates CLI commands without submitting a message', async () => {
    const api = mockApi()
    mount(api, true, ref('work')); await flush()
    const tab = root.querySelector('[role="tab"]')!
    expect(tab.textContent?.trim()).toBe('Codex')
    expect(tab.querySelector('small')).toBeNull()
    expect(tab.querySelector('button')).toBeNull()
    root.querySelector<HTMLButtonElement>('[aria-label="唤起指令"]')!.click(); await flush()
    expect(api.writeTerminal).toHaveBeenLastCalledWith('terminal-1', '/')
    expect(root.querySelector('.mobile-command-controls')).not.toBeNull()
    root.querySelector<HTMLButtonElement>('[aria-label="下移"]')!.click(); await flush()
    expect(api.writeTerminal).toHaveBeenLastCalledWith('terminal-1', '\u001b[B')
    expect(output.focus).toHaveBeenCalledTimes(1)
    const exit = [...root.querySelectorAll<HTMLButtonElement>('.mobile-command-controls button')].find(button => button.textContent === '退出')!
    exit.click(); await flush()
    expect(api.writeTerminal).toHaveBeenLastCalledWith('terminal-1', '\u001b')
    expect(root.querySelector('.mobile-command-controls')).toBeNull()
    expect(api.writeTerminal).not.toHaveBeenCalledWith('terminal-1', '\r')
  })
  it('reads the native catalog while a turn is running without sending a model command', async () => {
    const api = { ...mockApi(), terminalControls: vi.fn().mockResolvedValue({
      provider: 'codex', model: 'gpt-6.1-sol', models: [{ id: 'gpt-6.1-sol', label: 'GPT-6.1-Sol', description: 'Native catalog', efforts: [], defaultEffort: null }],
      canSelectModel: true, context: null,
    }) }
    api.terminalChat.mockResolvedValue({ model: 'gpt-6.1-sol', turns: [{ id: 'busy-turn', steps: [], answer: 'Working', completedAt: null }] } as never)
    mount(api); await flush()
    root.querySelector<HTMLButtonElement>('.cli-chat-model')!.click()
    await flush()
    expect(api.terminalControls).toHaveBeenCalledWith('terminal-1')
    expect(document.querySelector('[role="listbox"][aria-label="选择模型"]')?.textContent).toContain('GPT-6.1')
    expect(api.openTerminalModelMenu).not.toHaveBeenCalled()
    expect(api.writeTerminal).not.toHaveBeenCalled()
    expect(root.querySelector('.mobile-chat-provider svg')).not.toBeNull()
  })

  it('selects a catalog model through the native menu after the turn completes', async () => {
    const api = { ...mockApi(), terminalControls: vi.fn().mockResolvedValue({
      provider: 'codex', model: 'gpt-6.1-sol', models: [{ id: 'gpt-6.1-sol', label: 'GPT-6.1-Sol', description: '', efforts: [], defaultEffort: null }],
      canSelectModel: true, context: null,
    }) }
    api.openTerminalModelMenu.mockImplementation(async () => {
      output.screen = [
        { text: 'Select Model and Effort', highlighted: false },
        { text: '› 1. GPT-6.1-Sol (current)  Latest workhorse model', highlighted: true },
        { text: '  2. GPT-6-Astra             Frontier intelligence', highlighted: false },
        { text: 'enter select · esc back', highlighted: false },
      ]
      return { ok: true }
    })
    mount(api); await flush()
    root.querySelector<HTMLButtonElement>('.cli-chat-model')!.click()
    await flush()
    document.querySelector<HTMLButtonElement>('[role="listbox"][aria-label="选择模型"] [role="option"]')!.click()
    await vi.advanceTimersByTimeAsync(64)
    expect(api.openTerminalModelMenu).toHaveBeenCalledWith('terminal-1')
    expect(api.writeTerminal).toHaveBeenCalledWith('terminal-1', '\r')
    expect(root.textContent).not.toContain('没有该模型')
  })

  it('turns a detected CLI menu into tappable options without focusing the terminal', async () => {
    const api = mockApi()
    const screen = [
      { text: 'Select Model and Effort', highlighted: false },
      { text: '› 1. GPT-6.1-Sol (current)  Latest workhorse model', highlighted: true },
      { text: '  2. GPT-6-Astra             Frontier intelligence', highlighted: false },
      { text: '  3. GPT-6-Sol               Previous generation', highlighted: false },
      { text: 'enter select · esc back', highlighted: false },
    ]
    mount(api); await flush()
    api.openTerminalModelMenu.mockImplementation(async () => { output.screen = screen; return { ok: true } })
    root.querySelector<HTMLButtonElement>('[aria-label="选择模型"]')!.click()
    await vi.advanceTimersByTimeAsync(16)
    expect(api.openTerminalModelMenu).toHaveBeenCalledWith('terminal-1')
    const options = [...root.querySelectorAll<HTMLButtonElement>('.mobile-menu-option')]
    expect(options.map(option => option.querySelector('strong')?.textContent)).toEqual(['GPT-6.1-Sol (current)', 'GPT-6-Astra', 'GPT-6-Sol'])
    expect(root.querySelector('.mobile-command-controls')).not.toBeNull()
    let active = 1
    api.writeTerminal.mockImplementation(async (_id, input) => {
      if (input === '\u001b[B') {
        active++
        output.screen = screen.map(({ text }, index) => ({ text: index === active ? `› ${text.trim()}` : text.replace(/^› /, '  '), highlighted: index === active }))
      }
      return { ok: true }
    })
    options[2]!.click()
    await vi.advanceTimersByTimeAsync(64)
    expect(api.writeTerminal.mock.calls.map(call => call[1])).toEqual(['\u001b[B', '\u001b[B', '\r'])
    expect(output.focus).not.toHaveBeenCalled()
    output.screen = []
  })
  it('removes a remotely closed session without an ended-session warning', async () => {
    const api = mockApi()
    api.terminalBuffer.mockResolvedValueOnce({ buffer: 'ready', startByte: 0, endByte: 5, running: true, reset: false })
      .mockRejectedValueOnce(new MobileHostError('gone', 404))
    mount(api)
    await flush()
    api.listTerminals.mockResolvedValue([])
    expect(output.write).toHaveBeenCalledWith('ready')
    await vi.advanceTimersByTimeAsync(350)
    expect(api.terminalBuffer).toHaveBeenLastCalledWith('terminal-1', 5, expect.objectContaining({ waitMs: 1000 }))
    expect(root.textContent).not.toContain('会话已结束')
    expect(root.querySelector('[role="tab"]')).toBeNull()
    const count = api.terminalBuffer.mock.calls.length
    await vi.advanceTimersByTimeAsync(5000)
    expect(api.terminalBuffer).toHaveBeenCalledTimes(count)
    expect(output.write).toHaveBeenCalledTimes(1)
  })

  it('keeps the selected conversation when the host temporarily cannot read terminal output', async () => {
    const api = mockApi()
    api.terminalBuffer
      .mockResolvedValueOnce({ buffer: 'ready', startByte: 0, endByte: 5, running: true, reset: false })
      .mockRejectedValueOnce(new MobileHostError('host busy', 503))
    mount(api)
    await flush()
    await vi.advanceTimersByTimeAsync(16)
    expect(root.querySelector('[role="tab"][aria-selected="true"]')?.getAttribute('aria-label')).toBe('Codex')
    expect(root.querySelector('.mobile-error')?.textContent).toContain('正在重试')
    await vi.advanceTimersByTimeAsync(2500)
    expect(root.querySelector('[role="tab"][aria-selected="true"]')?.getAttribute('aria-label')).toBe('Codex')
    expect(root.querySelector('.mobile-error')).toBeNull()
  })

  it('synchronizes inactive tab closures and selects a remaining session when the active one closes', async () => {
    const api = mockApi()
    const second = { ...session, id: 'terminal-2' }
    const third = { ...session, id: 'terminal-3' }
    api.listTerminals.mockResolvedValue([session, second, third])
    api.terminalBuffer.mockImplementation(() => new Promise(() => {}))
    mount(api); await flush()
    api.listTerminals.mockResolvedValue([session, second])
    await vi.advanceTimersByTimeAsync(1000)
    expect(root.querySelectorAll('[role="tab"]')).toHaveLength(2)
    expect(root.querySelector('[role="tab"][aria-selected="true"]')?.getAttribute('aria-label')).toBe('Codex')
    api.listTerminals.mockResolvedValue([second])
    await vi.advanceTimersByTimeAsync(1000)
    expect(root.querySelectorAll('[role="tab"]')).toHaveLength(1)
    expect(api.terminalBuffer).toHaveBeenLastCalledWith('terminal-2', 0, expect.any(Object))
    expect(root.querySelector('.mobile-error')).toBeNull()
  })

  it('keeps the draft when desktop chat submission fails and retries through the shared sender', async () => {
    const api = mockApi()
    api.sendTerminalChat.mockRejectedValueOnce(new Error('offline'))
    mount(api)
    await flush()
    const input = root.querySelector('textarea')!
    input.value = '第一行\n第二行'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await flush()
    root.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    await flush()
    expect(api.sendTerminalChat).toHaveBeenCalledWith('terminal-1', '第一行\n第二行', false)
    expect(api.writeTerminal).not.toHaveBeenCalled()
    expect(input.value).toBe('第一行\n第二行')
    expect(root.textContent).toContain('发送失败')
    root.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    await flush()
    expect(api.sendTerminalChat).toHaveBeenCalledTimes(2)
    expect(api.writeTerminal).not.toHaveBeenCalled()
    expect(input.value).toBe('')
  })

  it('starts the selected default CLI and waits for the native prompt before sending the first chat', async () => {
    const api = { ...mockApi(), createTerminal: vi.fn().mockResolvedValue(session) }
    api.listTerminals.mockResolvedValue([])
    mount(api)
    await flush()
    const input = root.querySelector('textarea')!
    input.value = '新对话的第一条消息'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    root.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }))
    await flush()
    expect(api.createTerminal).toHaveBeenCalledWith('C:/work', 'codex')
    expect(api.sendTerminalChat).toHaveBeenCalledWith('terminal-1', '新对话的第一条消息', true)
    expect(input.value).toBe('')
  })

  it('sends from LAN HTTP without randomUUID and keeps the draft after a definite Host rejection', async () => {
    vi.stubGlobal('crypto', { getRandomValues: crypto.getRandomValues.bind(crypto) })
    const api = { ...mockApi(), codexChatAction: vi.fn() }
    api.sendTerminalChat.mockRejectedValueOnce(new MobileHostError('会话不可访问', 404)).mockResolvedValue({ ok: true })
    mount(api); await flush()
    const input = root.querySelector('textarea')!
    input.value = '局域网发送'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await flush()
    const submit = root.querySelector<HTMLButtonElement>('[aria-label="发送"]')!
    submit.click(); await flush()
    expect(api.sendTerminalChat.mock.calls[0]).toEqual(['terminal-1', '局域网发送', false, expect.stringMatching(/^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/)])
    expect(input.value).toBe('局域网发送')
    expect(submit.disabled).toBe(false)
    submit.click(); await flush()
    expect(api.sendTerminalChat.mock.calls[1]![3]).not.toBe(api.sendTerminalChat.mock.calls[0]![3])
    expect(input.value).toBe('')
  })

  it('disconnects the view without closing the computer session', async () => {
    const api = mockApi()
    mount(api)
    await flush()
    dispose?.()
    dispose = undefined
    await vi.advanceTimersByTimeAsync(3000)
    expect(api.closeTerminal).not.toHaveBeenCalled()
    expect(api.terminalBuffer).toHaveBeenCalledTimes(1)
  })
  it('shows the available CLI launchers without connecting', async () => {
    const api = mockApi()
    mount(api, false, ref('work'))
    await flush()
    const launchers = [...root.querySelectorAll<HTMLButtonElement>('.mobile-cli-launchers button')]
    expect(launchers.map(button => button.textContent?.trim())).toEqual(['Claude', 'Codex', 'Kimi', 'Grok', 'Gemini', 'OpenCode', 'CodeBuddy'])
    expect(api.listTerminals).not.toHaveBeenCalled()
    expect(root.querySelector('textarea')).not.toBeNull()
  })

  it('opens camera, album and file choices without writing to the CLI', async () => {
    const api = mockApi()
    mount(api)
    await flush()
    root.querySelector<HTMLButtonElement>('[aria-label="添加附件"]')!.click()
    await flush()
    const controls = root.querySelector('.mobile-attachment-actions')!
    expect([...controls.querySelectorAll('button')].map(button => button.getAttribute('aria-label'))).toEqual(['拍照', '相册', '文件'])
    expect(controls.compareDocumentPosition(root.querySelector('textarea')!)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    expect(root.querySelector('input[capture="environment"]')?.getAttribute('accept')).toBe('image/*')
    expect(api.writeTerminal).not.toHaveBeenCalled()
    root.querySelector<HTMLButtonElement>('[aria-label="添加附件"]')!.click()
    await flush()
    expect(root.querySelector('.mobile-attachment-actions')).toBeNull()
  })

  it('waits for uploads, retries failures, and keeps attachment-only drafts after send failure', async () => {
    const api = { ...mockApi(), uploadAttachment: vi.fn().mockRejectedValueOnce(new Error('上传断开')).mockResolvedValue({ path: 'C:/work/.superhigh/pasted-images/photo.png' }) }
    mount(api)
    await flush()
    const picker = root.querySelector<HTMLInputElement>('[aria-label="选择相册照片"]')!
    Object.defineProperty(picker, 'files', { configurable: true, value: [new File(['image'], 'photo.png', { type: 'image/png' })] })
    picker.dispatchEvent(new Event('change'))
    await flush()
    expect(root.textContent).toContain('上传断开')
    expect(root.querySelector<HTMLButtonElement>('[aria-label="发送"]')!.disabled).toBe(true)
    expect(api.writeTerminal).not.toHaveBeenCalled()
    root.querySelector<HTMLButtonElement>('[aria-label="重试上传"]')!.click()
    await flush()
    expect(root.querySelector('.cli-attachment-meta')?.textContent).toContain('PNG · 5 B')
    expect(root.querySelector<HTMLButtonElement>('[aria-label="发送"]')!.disabled).toBe(false)
    api.sendTerminalChat.mockRejectedValueOnce(new Error('offline'))
    root.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }))
    await flush()
    expect(root.textContent).toContain('photo.png')
    expect(api.sendTerminalChat).toHaveBeenCalledWith('terminal-1', '图片路径：C:/work/.superhigh/pasted-images/photo.png', false)
    root.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }))
    await flush()
    expect(root.querySelector('.mobile-attachment-list')).toBeNull()
  })

  it('ignores uploads removed from the draft and uploads selections sequentially', async () => {
    let finish!: (value: { path: string }) => void
    const api = { ...mockApi(), uploadAttachment: vi.fn().mockImplementationOnce(() => new Promise(resolve => { finish = resolve })).mockResolvedValue({ path: 'C:/second.txt' }) }
    mount(api); await flush()
    const picker = root.querySelector<HTMLInputElement>('[aria-label="选择文件"]')!
    Object.defineProperty(picker, 'files', { value: [new File(['1'], 'first.txt'), new File(['2'], 'second.txt')] })
    picker.dispatchEvent(new Event('change')); await flush()
    expect(api.uploadAttachment).toHaveBeenCalledTimes(1)
    root.querySelector<HTMLButtonElement>('[aria-label="移除附件"]')!.click(); await flush()
    finish({ path: 'C:/first.txt' }); await flush()
    expect(api.uploadAttachment).toHaveBeenCalledTimes(2)
    expect(root.textContent).not.toContain('first.txt')
    expect(root.textContent).toContain('second.txt')
    expect(api.writeTerminal).not.toHaveBeenCalled()
  })
})
