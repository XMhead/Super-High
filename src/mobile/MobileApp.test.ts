import { createApp, nextTick } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { registerCustomThemes, THEMES } from '@/lib/theme'
import { MobileHostApi, MobileHostError } from '@/lib/hostApi'
import MobileApp from './MobileApp.vue'

const native = vi.hoisted(() => ({ enabled: false, hide: vi.fn().mockResolvedValue(undefined) }))
const terminalRefresh = vi.hoisted(() => vi.fn())
const openSession = vi.hoisted(() => vi.fn())
vi.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => native.enabled }, SystemBars: { hide: native.hide }, SystemBarType: { StatusBar: 'StatusBar' } }))
vi.mock('./MobileSessions.vue', () => ({ default: { props: ['root', 'connected', 'api', 'viewMode'], methods: { refresh: terminalRefresh, openNoticeSession: openSession }, template: '<div class="test-terminal" :data-root="root" :data-connected="connected" :data-view-mode="viewMode"><button class="probe-active-host" @click="api.status()">Probe</button></div>' } }))
const key = 'super-high-mobile-connection'
let dispose: (() => void) | undefined
const flush = async () => { for (let i = 0; i < 16; i++) await nextTick() }
function mount(path = '/mobile/', hash = '', voiceBridge = false) {
  const location = { pathname: path, hash, search: '', origin: 'http://host.test:10320', assign: vi.fn(), replace: vi.fn(), reload: vi.fn() }
  const history = { replaceState: vi.fn() }
  const events = new EventTarget()
  vi.stubGlobal('window', { location, history, addEventListener: events.addEventListener.bind(events), removeEventListener: events.removeEventListener.bind(events), innerHeight: 844, innerWidth: 390, SuperHighVoice: voiceBridge ? {} : undefined, matchMedia: () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }) })
  const root = document.createElement('div')
  document.body.append(root)
  const app = createApp(MobileApp)
  app.mount(root)
  dispose = () => { app.unmount(); root.remove() }
  const systemBack = () => !events.dispatchEvent(new Event('superhigh:back', { cancelable: true }))
  return { root, location, history, systemBack, events, unmount: dispose }
}
function clickText(root: HTMLElement, text: string) {
  const button = Array.from(root.querySelectorAll('button')).find(button => button.textContent?.trim() === text)
  expect(button, text).toBeDefined()
  button!.click()
}
beforeEach(() => {
  native.enabled = false
  native.hide.mockReset().mockResolvedValue(undefined)
  terminalRefresh.mockClear()
  openSession.mockClear()
  localStorage.clear(); sessionStorage.clear()
  vi.spyOn(MobileHostApi.prototype, 'status').mockResolvedValue({ recentProjectCount: 0 } as never)
  vi.spyOn(MobileHostApi.prototype, 'listRecentProjects').mockResolvedValue([])
  vi.spyOn(MobileHostApi.prototype, 'checkMobilePage').mockResolvedValue()
  vi.spyOn(MobileHostApi.prototype, 'view').mockResolvedValue(true)
})
afterEach(() => { dispose?.(); registerCustomThemes([]); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals() })
describe('Host-delivered mobile workspace', () => {
  it('lets the user defer a LAN update and retrieve the first install link in settings', async () => {
    vi.useFakeTimers()
    const offer = { version: '0.1.42', size: 20971520, sha256: 'a'.repeat(64) }
    vi.mocked(MobileHostApi.prototype.status).mockResolvedValue({ apkUpdate: offer } as never)
    const url = 'http://host.test:10320/api/mobile/apk-browser/' + 'b'.repeat(32) + '/SuperHigh.apk'
    const link = vi.spyOn(MobileHostApi.prototype, 'apkBrowserLink').mockResolvedValue(url)
    const { root } = mount('/mobile/', '#token=saved-token')
    await flush()
    expect(link).not.toHaveBeenCalled()
    root.querySelector<HTMLButtonElement>('[aria-label="稍后更新"]')!.click()
    await flush()
    expect(root.querySelector('.mobile-apk-offer')).toBeNull()
    root.querySelector<HTMLButtonElement>('[aria-label="账号与设置"]')!.click()
    await flush()
    root.querySelectorAll<HTMLButtonElement>('.mobile-settings-row').forEach(button => {
      if (button.textContent?.includes('检查更新')) button.click()
    })
    await flush()
    clickText(root, '复制局域网下载链接')
    await flush()
    expect(link).toHaveBeenCalledWith(offer.sha256)
    expect(root.querySelector<HTMLInputElement>('[aria-label="安装包链接"]')?.value).toBe(url)
    vi.mocked(MobileHostApi.prototype.status).mockResolvedValue({} as never)
    await vi.advanceTimersByTimeAsync(3100)
    expect(root.querySelector('[aria-label="安装包链接"]')).toBeNull()
  })
  it('recovers the native shell after a failed forwarded page and retries without losing credentials', async () => {
    vi.useFakeTimers()
    native.enabled = true
    vi.mocked(MobileHostApi.prototype.status).mockRejectedValueOnce(new TypeError('Failed to fetch'))
    const hash = '#' + new URLSearchParams({ baseUrl: 'http://127.0.0.1:10320', token: 'recovery-secret', recovery: '1' })
    const { root, location, history } = mount('/', hash)
    await flush()
    expect(location.assign).not.toHaveBeenCalled()
    expect(root.textContent).toContain('正在等待电脑连接恢复')
    expect(root.textContent).not.toContain('recovery-secret')
    expect(history.replaceState).toHaveBeenCalledWith(null, '', '/')
    expect(JSON.parse(localStorage.getItem(key)!)).toEqual({ baseUrl: 'http://127.0.0.1:10320', token: 'recovery-secret' })
    await vi.advanceTimersByTimeAsync(3000)
    await flush()
    expect(location.assign).toHaveBeenCalledWith('http://127.0.0.1:10320/mobile/#token=recovery-secret')
  })

  it('does not treat an ordinary browser fragment as native recovery credentials', async () => {
    const { location } = mount('/', '#baseUrl=http%3A%2F%2F127.0.0.1%3A10320&token=secret&recovery=1')
    await flush()
    expect(MobileHostApi.prototype.status).not.toHaveBeenCalled()
    expect(location.assign).not.toHaveBeenCalled()
    expect(localStorage.getItem(key)).toBeNull()
  })

  it.each([
    { lanAvailable: true, expectedHost: '192.0.2.8', requests: 1 },
    { lanAvailable: false, expectedHost: '127.0.0.1', requests: 2 },
  ])('uses the saved LAN address before the ADB route ($lanAvailable)', async ({ lanAvailable, expectedHost, requests }) => {
    native.enabled = true
    if (!lanAvailable) vi.mocked(MobileHostApi.prototype.status).mockRejectedValueOnce(new TypeError('Failed to fetch'))
    const config = { baseUrl: 'http://192.0.2.8:10320', token: 'recovery-secret', fallbackUrl: 'http://127.0.0.1:10320' }
    const { location, history } = mount('/', '#' + new URLSearchParams({ ...config, recovery: '1' }))
    await flush()
    expect(MobileHostApi.prototype.status).toHaveBeenCalledTimes(requests)
    expect(location.assign).toHaveBeenCalledWith(`http://${expectedHost}:10320/mobile/#token=recovery-secret`)
    expect(history.replaceState).toHaveBeenCalledWith(null, '', '/')
    expect(JSON.parse(localStorage.getItem(key)!)).toEqual(config)
  })

  it('stops native recovery retries after invalid authentication', async () => {
    vi.useFakeTimers()
    native.enabled = true
    vi.mocked(MobileHostApi.prototype.status).mockRejectedValue(new MobileHostError('令牌无效', 401))
    mount('/', '#baseUrl=http%3A%2F%2F127.0.0.1%3A10320&token=secret&recovery=1')
    await flush()
    await vi.advanceTimersByTimeAsync(9000)
    expect(MobileHostApi.prototype.status).toHaveBeenCalledTimes(1)
  })

  it('applies custom themes and font changes made on the desktop under the same IDs', async () => {
    vi.useFakeTimers()
    const theme = { ...THEMES.dark, id: 'fixture-dark', name: '手机验收主题' }
    const style = { id: 'fixture-font-style', name: '手机验收字体', roles: { mono: 'fixture-mono-font' } }
    const font = { id: 'fixture-mono-font', name: 'Fixture Mono', family: 'Fixture Mono', source: 'data:font/woff2;base64,AAAA', format: 'woff2' }
    vi.mocked(MobileHostApi.prototype.status).mockResolvedValue({
      themeId: theme.id, customThemes: [theme], fontStyleId: style.id, fontCatalogRevision: 'one',
    } as never)
    const getFont = vi.spyOn(MobileHostApi.prototype, 'fontStyle').mockResolvedValue({
      fontStyleId: style.id, fontCatalogRevision: 'one', customFonts: [font], customFontStyles: [style],
    })
    mount('/mobile/', '#token=saved-token')
    await flush()
    const documentRoot = document.documentElement
    expect(documentRoot.dataset.themeId).toBe(theme.id)
    expect(documentRoot.dataset.fontStyleId).toBe(style.id)
    expect(documentRoot.style.getPropertyValue('--font-mono')).toContain('Fixture Mono')
    expect(getFont).toHaveBeenCalledOnce()

    const nextTheme = { ...theme, colors: { ...theme.colors, text: { ...theme.colors.text, primary: '#ABCDEF' } } }
    vi.mocked(MobileHostApi.prototype.status).mockResolvedValue({
      themeId: theme.id, customThemes: [nextTheme], fontStyleId: style.id, fontCatalogRevision: 'two',
    } as never)
    getFont.mockResolvedValue({
      fontStyleId: style.id, fontCatalogRevision: 'two', customFonts: [{ ...font, family: 'Updated Mono' }], customFontStyles: [style],
    })
    await vi.advanceTimersByTimeAsync(3000)
    await flush()
    expect(documentRoot.style.getPropertyValue('--color-text-primary')).toBe('#ABCDEF')
    expect(documentRoot.style.getPropertyValue('--font-mono')).toContain('Updated Mono')
    expect(getFont).toHaveBeenCalledTimes(2)
  })

  it.each(['cold', 'warm', 'missing', 'banner'])('selects only the exact notification session (%s)', async mode => {
    vi.useFakeTimers()
    const projects = ['one', 'two'].map(name => ({ name, path: 'D:/' + name, lastOpenedAt: '' }))
    vi.mocked(MobileHostApi.prototype.listRecentProjects).mockResolvedValue(projects)
    vi.spyOn(MobileHostApi.prototype, 'listDirectory').mockImplementation(async path => ({ path, entries: [] }) as never)
    const second = { id: 'second', cwd: mode === 'missing' ? 'D:/one' : 'D:/two' }
    vi.spyOn(MobileHostApi.prototype, 'listTerminals').mockResolvedValue([{ id: 'first', cwd: 'D:/two' }, second] as never)
    const notice = { noticeId: 'complete-1', provider: 'codex', title: '任务完成', workspace: 'd:\\two', body: '完成', plan: false }
    const detail = vi.spyOn(MobileHostApi.prototype, 'noticeDetail').mockResolvedValue({ ...notice, sessionId: 'second', planRequest: null })
    vi.spyOn(MobileHostApi.prototype, 'notices').mockResolvedValueOnce({ latest: 0, notices: [] })
      .mockResolvedValue({ latest: 1, notices: [{ ...notice, seq: 1 }] })
    const { root, events } = mount('/mobile/', '#token=saved-token')
    const take = vi.fn().mockReturnValue(null)
    if (mode !== 'banner') Object.assign(window, { SuperHighNotify: { takeSessionNotice: take, show: () => true } })
    if (mode === 'cold') take.mockReturnValueOnce(notice.noticeId)
    await flush()
    if (mode === 'banner') {
      const dialog = root.querySelector<HTMLDialogElement>('.mobile-notice-detail')!
      dialog.showModal = () => { dialog.open = true }
      dialog.close = () => { dialog.open = false }
      await vi.advanceTimersByTimeAsync(3000)
      root.querySelector<HTMLButtonElement>('.mobile-notice')!.click()
      await flush()
      expect(openSession).not.toHaveBeenCalled()
      expect(root.querySelector('.test-terminal')?.getAttribute('data-root')).toBe('D:/one')
      clickText(root, '跳转到会话')
    } else if (mode !== 'cold') {
      expect(openSession).not.toHaveBeenCalled()
      take.mockReturnValueOnce(notice.noticeId)
      events.dispatchEvent(new Event('superhigh:open-notice-session'))
    }
    await flush()
    events.dispatchEvent(new Event('superhigh:open-notice-session'))
    await flush()
    expect(detail).toHaveBeenCalledOnce()
    expect(detail).toHaveBeenCalledWith(notice.noticeId)
    if (mode === 'missing') {
      expect(openSession).not.toHaveBeenCalled()
      expect(root.textContent).toContain('会话已关闭或不可用')
      expect(root.querySelector('.test-terminal')?.getAttribute('data-root')).toBe('D:/one')
    } else {
      expect(openSession).toHaveBeenCalledOnce()
      expect(openSession).toHaveBeenCalledWith(second)
      expect(root.querySelector('.test-terminal')?.getAttribute('data-root')).toBe('D:/two')
    }
  })

  it('opens a new notification and replies from the browser detail dialog', async () => {
    vi.useFakeTimers()
    const notices = vi.spyOn(MobileHostApi.prototype, 'notices')
      .mockResolvedValue({ latest: 1, notices: [] })
      .mockResolvedValueOnce({ latest: 0, notices: [] })
      .mockResolvedValueOnce({ latest: 1, notices: [{
        seq: 1, noticeId: 'ask-1', provider: 'codex', title: '测试通知',
        workspace: 'D:/one', body: '请选择', plan: true,
      }] })
    const detail = vi.spyOn(MobileHostApi.prototype, 'noticeDetail').mockResolvedValue({
      title: '测试通知', provider: 'codex', body: '请选择', plan: true,
      planRequest: { connection: 1, requestId: 1, threadId: 'thread', questions: [
        { id: 'confirm', header: '确认', question: '现在继续？', options: [] },
      ] },
    })
    const reply = vi.spyOn(MobileHostApi.prototype, 'replyNotice').mockResolvedValue({ ok: true })
    const { root } = mount('/mobile/', '#token=saved-token')
    await flush()
    const dialog = root.querySelector<HTMLDialogElement>('.mobile-notice-detail')!
    Object.defineProperties(dialog, {
      showModal: { value: () => { dialog.open = true } },
      close: { value: () => { dialog.open = false } },
    })
    await vi.advanceTimersByTimeAsync(3000)
    expect(notices).toHaveBeenLastCalledWith(0)
    root.querySelector<HTMLButtonElement>('.mobile-notice')!.click()
    await flush()
    expect(dialog.open).toBe(true)
    expect(detail).toHaveBeenCalledWith('ask-1')
    const input = dialog.querySelector<HTMLTextAreaElement>('textarea')!
    input.value = '继续'
    input.dispatchEvent(new Event('input'))
    await nextTick()
    expect(dialog.querySelector<HTMLButtonElement>('button[type=submit]')?.disabled).toBe(false)
    dialog.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    await flush()
    expect(reply).toHaveBeenCalledWith('ask-1', { confirm: ['继续'] })
    expect(dialog.open).toBe(false)
  })

  it('hides only the native status bar and leaves browser previews unchanged', async () => {
    mount(); await flush()
    expect(native.hide).not.toHaveBeenCalled()
    dispose?.()
    native.enabled = true
    mount(); await flush()
    expect(native.hide).toHaveBeenCalledWith({ bar: 'StatusBar' })
  })
  it('validates a phone selection without asking the desktop to change workspaces', async () => {
    vi.mocked(MobileHostApi.prototype.status).mockResolvedValue({ activeProjectPath: 'D:/one' } as never)
    vi.mocked(MobileHostApi.prototype.listRecentProjects).mockResolvedValue([
      { path: 'D:/one', name: 'One', lastOpenedAt: '' }, { path: 'D:/two', name: 'Two', lastOpenedAt: '' },
    ])
    vi.spyOn(MobileHostApi.prototype, 'listDirectory').mockImplementation(async path => ({ path, entries: [] }))
    const { root } = mount('/mobile/', '#token=saved-token'); await flush()
    expect(MobileHostApi.prototype.view).not.toHaveBeenCalled()
    root.querySelector<HTMLButtonElement>('[aria-label="打开工作区资源管理器"]')!.click(); await flush()
    root.querySelector<HTMLButtonElement>('[aria-label="选择历史工作区"]')!.click(); await flush()
    let reject!: (error: Error) => void
    vi.mocked(MobileHostApi.prototype.listDirectory).mockImplementationOnce(() => new Promise((_, fail) => { reject = fail }))
    clickText(root, 'TwoD:/two'); await flush()
    expect(root.querySelector('.test-terminal')?.getAttribute('data-root')).toBe('D:/one')
    reject(new Error('无法读取目录')); await flush()
    expect(root.querySelector('.test-terminal')?.getAttribute('data-root')).toBe('D:/one')
    expect(root.textContent).toContain('无法读取目录')
  })

  it('renders HTML independently of the desktop file and mode', async () => {
    vi.useFakeTimers()
    vi.mocked(MobileHostApi.prototype.status).mockResolvedValue({ activeProjectPath: 'D:/html', viewState: { filePath: null, htmlPreviewEnabled: false, revision: 1 } } as never)
    vi.spyOn(MobileHostApi.prototype, 'listDirectory').mockResolvedValue({ path: 'D:/html', entries: [{ path: 'D:/html/page.html', name: 'page.html', type: 'file' }] } as never)
    vi.spyOn(MobileHostApi.prototype, 'readTextFile').mockResolvedValue('<h1>Real HTML</h1>')
    vi.mocked(MobileHostApi.prototype.view).mockImplementation(async request => request.operation === 'html-document' ? { document: '<h1>Mobile preview</h1>', standalone: true, contextMessages: [] } : true)
    const { root } = mount('/mobile/', '#token=saved-token'); await flush()
    root.querySelector<HTMLButtonElement>('[aria-label="打开工作区资源管理器"]')!.click(); await flush()
    root.querySelector<HTMLButtonElement>('.mobile-file-row')!.click(); await flush()
    expect(MobileHostApi.prototype.view).toHaveBeenCalledTimes(1)
    expect(MobileHostApi.prototype.view).toHaveBeenCalledWith({ operation: 'html-document', root: 'D:/html', path: 'D:/html/page.html', standalone: true })
    const badge = root.querySelector<HTMLButtonElement>('.mobile-file-type')!
    expect(badge.textContent).toBe('HTML')
    expect(badge.getAttribute('aria-pressed')).toBe('true')
    const frame = root.querySelector('iframe')
    expect(frame?.getAttribute('srcdoc')).toContain('<h1>Mobile preview</h1>')
    vi.mocked(MobileHostApi.prototype.status).mockResolvedValue({ activeProjectPath: 'D:/other', viewState: { filePath: 'D:/other/other.md', htmlPreviewEnabled: false, revision: 2 } } as never)
    await vi.advanceTimersByTimeAsync(3000); await flush()
    expect(root.querySelector('iframe')).toBe(frame)
    expect(badge.getAttribute('aria-pressed')).toBe('true')
    badge.click(); await flush()
    expect(root.querySelector('iframe')).toBeNull()
    expect(badge.getAttribute('aria-pressed')).toBe('false')
    expect(root.querySelector('.mobile-viewer pre')?.textContent).toBe('<h1>Real HTML</h1>')
    expect(MobileHostApi.prototype.view).toHaveBeenCalledTimes(1)
  })

  it('expands folders in place, keeps siblings, and collapses nested files without changing the root', async () => {
    vi.mocked(MobileHostApi.prototype.status).mockResolvedValue({ activeProjectPath: 'D:/tree' } as never)
    vi.spyOn(MobileHostApi.prototype, 'listDirectory').mockImplementation(async path => ({ path, entries: path === 'D:/tree' ? [
      { path: 'D:/tree/src', name: 'src', type: 'directory' }, { path: 'D:/tree/README.md', name: 'README.md', type: 'file' },
    ] : [{ path: 'D:/tree/src/main.ts', name: 'main.ts', type: 'file' }] }) as never)
    vi.spyOn(MobileHostApi.prototype, 'readTextFile').mockResolvedValue('export {}')
    const { root } = mount('/mobile/', '#token=saved-token'); await flush()
    root.querySelector<HTMLButtonElement>('[aria-label="打开工作区资源管理器"]')!.click(); await flush()
    const folder = root.querySelector<HTMLButtonElement>('[title="D:/tree/src"]')!
    folder.click(); await flush()
    expect(folder.getAttribute('aria-expanded')).toBe('true')
    expect(root.querySelector('.mobile-path')?.textContent).toBe('D:/tree')
    expect([...root.querySelectorAll('.mobile-file-row strong')].map(e => e.textContent)).toEqual(['src', 'main.ts', 'README.md'])
    root.querySelector<HTMLButtonElement>('[title="D:/tree/src/main.ts"]')!.click(); await flush()
    expect(root.querySelector('.mobile-viewer pre')?.textContent).toBe('export {}')
    root.querySelector<HTMLButtonElement>('[aria-label="打开工作区资源管理器"]')!.click(); await flush()
    root.querySelector<HTMLButtonElement>('[title="D:/tree/src"]')!.click(); await flush()
    expect(root.querySelector('[title="D:/tree/src/main.ts"]')).toBeNull()
    expect(root.querySelector('[title="D:/tree/README.md"]')).not.toBeNull()
    expect(root.querySelector('.mobile-path')?.textContent).toBe('D:/tree')
  })
  it('keeps return to top, collapse and close independent in the explorer', async () => {
    vi.mocked(MobileHostApi.prototype.status).mockResolvedValue({ activeProjectPath: 'D:/plugins' } as never)
    vi.spyOn(MobileHostApi.prototype, 'listDirectory').mockImplementation(async path => ({
      path, entries: path === 'D:/plugins'
        ? [{ path: 'D:/plugins/src', name: 'src', type: 'directory' }]
        : [{ path: 'D:/plugins/src/main.ts', name: 'main.ts', type: 'file' }],
    }) as never)
    const { root } = mount('/mobile/', '#token=saved-token')
    await flush()
    const open = root.querySelector<HTMLButtonElement>('[aria-label="打开工作区资源管理器"]')!
    open.click(); await flush()
    const header = root.querySelector('.mobile-explorer-header')!
    const buttons = [...header.querySelectorAll('button')]
    expect(buttons.map(button => button.ariaLabel)).toEqual(['返回顶部', '收起所有文件夹', '关闭资源管理器'])
    const [top, collapse, close] = buttons
    expect(top.disabled).toBe(true)
    expect(collapse.disabled).toBe(true)
    const folder = root.querySelector<HTMLButtonElement>('.mobile-file-row')!
    folder.click(); await flush()
    const tree = root.querySelector<HTMLElement>('.project-browser')!
    tree.scrollTop = 530
    tree.dispatchEvent(new Event('scroll'))
    await flush()
    expect(top.disabled).toBe(false)
    expect(collapse.disabled).toBe(false)
    close.click(); await flush()
    expect(root.querySelector('.mobile-pages')?.getAttribute('data-page')).toBe('chat')
    open.click(); await flush()
    expect(tree.scrollTop).toBe(530)
    top.click(); await flush()
    expect(tree.scrollTop).toBe(0)
    expect(top.disabled).toBe(true)
    expect(folder.getAttribute('aria-expanded')).toBe('true')
    collapse.click(); await flush()
    expect(folder.getAttribute('aria-expanded')).toBe('false')
    expect(root.querySelector('.mobile-pages')?.getAttribute('data-page')).toBe('code')
  })

  it('handles Android back from the tree and file preview without leaving the chat or changing desktop files', async () => {
    vi.mocked(MobileHostApi.prototype.status).mockResolvedValue({ activeProjectPath: 'D:/one' } as never)
    vi.spyOn(MobileHostApi.prototype, 'listDirectory').mockResolvedValue({
      path: 'D:/one', entries: [{ path: 'D:/one/a.ts', name: 'a.ts', type: 'file' }],
    } as never)
    vi.spyOn(MobileHostApi.prototype, 'readTextFile').mockResolvedValue('export {}')
    const { root, systemBack, unmount } = mount('/mobile/', '#token=saved-token', true)
    await flush()
    const pages = root.querySelector<HTMLElement>('.mobile-pages')!
    const open = root.querySelector<HTMLButtonElement>('[aria-label="打开工作区资源管理器"]')!
    const file = root.querySelector<HTMLButtonElement>('.mobile-file-row')!
    const chat = root.querySelector('.test-terminal')
    expect(systemBack()).toBe(false)
    open.click(); await flush()
    expect(systemBack()).toBe(true)
    await flush()
    expect(pages.dataset.page).toBe('chat')
    open.click(); await flush()
    file.click(); await flush()
    expect(root.querySelector('.mobile-code')?.textContent).toBe('export {}')
    expect(systemBack()).toBe(true)
    await flush()
    expect(pages.dataset.page).toBe('chat')
    expect(root.querySelector('.test-terminal')).toBe(chat)
    expect(systemBack()).toBe(false)
    open.click(); await flush()
    expect(root.querySelector('.mobile-viewer')).toBeNull()
    file.click(); await flush()
    root.querySelector<HTMLButtonElement>('[aria-label="关闭代码预览"]')!.click()
    await flush()
    expect(pages.dataset.page).toBe('chat')
    expect(MobileHostApi.prototype.view).not.toHaveBeenCalled()
    open.click(); await flush()
    unmount(); dispose = undefined
    expect(systemBack()).toBe(false)
  })

  it('does not reopen the preview when a file finishes loading after back', async () => {
    vi.mocked(MobileHostApi.prototype.status).mockResolvedValue({ activeProjectPath: 'D:/one' } as never)
    vi.spyOn(MobileHostApi.prototype, 'listDirectory').mockResolvedValue({
      path: 'D:/one', entries: [{ path: 'D:/one/a.ts', name: 'a.ts', type: 'file' }],
    } as never)
    let resolve!: (text: string) => void
    vi.spyOn(MobileHostApi.prototype, 'readTextFile').mockImplementationOnce(() => new Promise(done => { resolve = done }))
    const { root, systemBack } = mount('/mobile/', '#token=saved-token')
    await flush()
    root.querySelector<HTMLButtonElement>('[aria-label="打开工作区资源管理器"]')!.click(); await flush()
    root.querySelector<HTMLButtonElement>('.mobile-file-row')!.click()
    expect(systemBack()).toBe(true)
    resolve('stale')
    await flush()
    expect(root.querySelector('.mobile-pages')?.getAttribute('data-page')).toBe('chat')
    expect(root.querySelector('.mobile-viewer')).toBeNull()
    expect(systemBack()).toBe(false)
  })

  it('dismisses an overlay before returning from the explorer in the local shell', async () => {
    native.enabled = true
    const { root, systemBack } = mount('/')
    const pages = root.querySelector<HTMLElement>('.mobile-pages')!
    root.querySelector<HTMLButtonElement>('[aria-label="打开工作区资源管理器"]')!.click(); await flush()
    root.querySelector<HTMLButtonElement>('.mobile-drawer .mobile-primary-button')!.click(); await flush()
    root.querySelector<HTMLButtonElement>('.mobile-settings-row')!.click(); await flush()
    expect(systemBack()).toBe(true)
    await flush()
    expect(root.querySelector('.mobile-settings-row')).not.toBeNull()
    expect(systemBack()).toBe(true)
    await flush()
    expect(pages.dataset.page).toBe('code')
    expect(systemBack()).toBe(true)
    await flush()
    expect(pages.dataset.page).toBe('chat')
    expect(systemBack()).toBe(false)
  })

  it('toggles the uppercase Markdown badge and remembers source mode for the next file', async () => {
    vi.mocked(MobileHostApi.prototype.status).mockResolvedValue({ activeProjectPath: 'D:/docs' } as never)
    vi.spyOn(MobileHostApi.prototype, 'listDirectory').mockResolvedValue({ path: 'D:/docs', entries: [{ path: 'D:/docs/README.md', name: 'README.md', type: 'file', extension: '.md' }] } as never)
    vi.spyOn(MobileHostApi.prototype, 'readTextFile').mockResolvedValue('# Heading')
    const { root } = mount('/mobile/', '#token=saved-token'); await flush()
    root.querySelector<HTMLButtonElement>('[aria-label="打开工作区资源管理器"]')!.click(); await flush()
    expect(root.querySelector('.mobile-file-row .tree-kind-icon.document')).not.toBeNull()
    root.querySelector<HTMLButtonElement>('.mobile-file-row')!.click(); await flush()
    const badge = root.querySelector<HTMLButtonElement>('.mobile-file-type')!
    expect(badge.textContent).toBe('MARKDOWN')
    expect(root.querySelector('.mobile-markdown-rendered h1')?.textContent).toBe('Heading')
    badge.click(); await flush()
    expect(root.querySelector('.mobile-markdown-rendered')).toBeNull()
    expect(root.querySelector('.mobile-viewer pre')?.textContent).toBe('# Heading')
    expect(badge.getAttribute('aria-pressed')).toBe('false')
    root.querySelector<HTMLButtonElement>('[aria-label="关闭文件"]')!.click(); await flush()
    root.querySelector<HTMLButtonElement>('[aria-label="打开工作区资源管理器"]')!.click(); await flush()
    root.querySelector<HTMLButtonElement>('.mobile-file-row')!.click(); await flush()
    expect(root.querySelector('.mobile-markdown-rendered')).toBeNull()
    root.querySelector<HTMLButtonElement>('.mobile-file-type')!.click(); await flush()
    expect(root.querySelector('.mobile-markdown-rendered h1')).not.toBeNull()
  })

  it('opens a Markdown file through a relative file link with a line suffix', async () => {
    vi.mocked(MobileHostApi.prototype.status).mockResolvedValue({ activeProjectPath: 'D:/editor', viewState: { htmlPreviewEnabled: false, revision: 1, filePath: null } } as never)
    vi.spyOn(MobileHostApi.prototype, 'listDirectory').mockResolvedValue({ path: 'D:/editor', entries: [{ path: 'D:/editor/README.md', name: 'README.md', type: 'file' }] } as never)
    const read = vi.spyOn(MobileHostApi.prototype, 'readTextFile').mockResolvedValueOnce('[配置说明](docs/配置%20说明.md#L3)').mockResolvedValue('# 配置说明')
    const { root } = mount('/mobile/', '#token=saved-token'); await flush()
    root.querySelector<HTMLButtonElement>('[aria-label="打开工作区资源管理器"]')!.click(); await flush()
    root.querySelector<HTMLButtonElement>('.mobile-file-row')!.click(); await flush()
    root.querySelector<HTMLAnchorElement>('.mobile-markdown-rendered a')!.click(); await flush()
    expect(read).toHaveBeenLastCalledWith('D:/editor/docs/配置 说明.md')
    expect(root.querySelector('.mobile-markdown-rendered h1')?.textContent).toBe('配置说明')
    expect(MobileHostApi.prototype.view).not.toHaveBeenCalled()
  })

  it('opens linked images and videos in the media viewer, with video seeking and speed controls', async () => {
    vi.mocked(MobileHostApi.prototype.status).mockResolvedValue({ activeProjectPath: 'D:/editor' } as never)
    vi.spyOn(MobileHostApi.prototype, 'listDirectory').mockResolvedValue({ path: 'D:/editor', entries: [{ path: 'D:/editor/README.md', name: 'README.md', type: 'file' }] } as never)
    const readText = vi.spyOn(MobileHostApi.prototype, 'readTextFile').mockResolvedValue('[图片](shot.png) [视频](clip.mp4)')
    const readMedia = vi.spyOn(MobileHostApi.prototype, 'readMediaFile').mockResolvedValue(new Blob(['media']))
    const revoke = vi.fn()
    vi.stubGlobal('URL', class extends URL {
      static createObjectURL = vi.fn().mockReturnValue('blob:mobile-test')
      static revokeObjectURL = revoke
    })
    const { root } = mount('/mobile/', '#token=saved-token'); await flush()

    async function openMediaLink(index: number) {
      root.querySelector<HTMLButtonElement>('[aria-label="打开工作区资源管理器"]')!.click(); await flush()
      root.querySelector<HTMLButtonElement>('.mobile-file-row')!.click(); await flush()
      root.querySelectorAll<HTMLAnchorElement>('.mobile-markdown-rendered a')[index]!.click(); await flush()
    }
    await openMediaLink(0)
    expect(readMedia).toHaveBeenCalledWith('D:/editor/shot.png', expect.any(AbortSignal))
    expect(root.querySelector('.mobile-media img')?.getAttribute('alt')).toBe('shot.png')
    root.querySelector<HTMLButtonElement>('[aria-label="关闭文件"]')!.click(); await flush()
    expect(revoke).toHaveBeenCalledWith('blob:mobile-test')

    await openMediaLink(1)
    expect(readMedia).toHaveBeenCalledWith('D:/editor/clip.mp4', expect.any(AbortSignal))
    const video = root.querySelector('video')!
    Object.defineProperty(video, 'duration', { value: 12 })
    video.dispatchEvent(new Event('loadedmetadata')); await flush()
    const progress = root.querySelector<HTMLInputElement>('[aria-label="播放进度"]')!
    progress.value = '8.5'
    progress.dispatchEvent(new Event('input'))
    expect(video.currentTime).toBe(8.5)
    const speed = root.querySelector<HTMLSelectElement>('[aria-label="播放倍速"]')!
    speed.value = '1.5'
    speed.dispatchEvent(new Event('change'))
    expect(video.playbackRate).toBe(1.5)
    expect(readText.mock.calls.every(([path]) => path === 'D:/editor/README.md')).toBe(true)
  })

  it('labels a Markdown table from its section heading and copies its columns', async () => {
    const copy = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('navigator', { clipboard: { writeText: copy } })
    vi.mocked(MobileHostApi.prototype.status).mockResolvedValue({ activeProjectPath: 'D:/docs' } as never)
    vi.spyOn(MobileHostApi.prototype, 'listDirectory').mockResolvedValue({ path: 'D:/docs', entries: [{ path: 'D:/docs/README.md', name: 'README.md', type: 'file' }] } as never)
    vi.spyOn(MobileHostApi.prototype, 'readTextFile').mockResolvedValue('## 汇总\n\n| 文件 | 角色 |\n| --- | --- |\n| main.ts | 入口 |')
    const { root } = mount('/mobile/', '#token=saved-token'); await flush()
    root.querySelector<HTMLButtonElement>('[aria-label="打开工作区资源管理器"]')!.click(); await flush()
    root.querySelector<HTMLButtonElement>('.mobile-file-row')!.click(); await flush()
    expect(root.querySelector('.mobile-table-title')?.textContent).toBe('汇总')
    root.querySelector<HTMLButtonElement>('.mobile-table [aria-label="复制表格"]')!.click(); await flush()
    expect(copy).toHaveBeenCalledWith('文件\t角色\nmain.ts\t入口')
    expect(root.querySelector('.mobile-table-status')?.textContent).toBe('已复制表格')
  })
  it('slides between sessions, chat and the retained code page without hijacking vertical scroll', async () => {
    vi.mocked(MobileHostApi.prototype.status).mockResolvedValue({ activeProjectPath: 'D:/one' } as never)
    vi.spyOn(MobileHostApi.prototype, 'listDirectory').mockResolvedValue({
      path: 'D:/one', entries: [{ name: 'a.ts', path: 'D:/one/a.ts', type: 'file' }],
    } as never)
    vi.spyOn(MobileHostApi.prototype, 'readTextFile').mockResolvedValue('export {}')
    const { root } = mount('/mobile/', '#token=saved-token')
    await flush()
    const pages = root.querySelector<HTMLElement>('.mobile-pages')!
    const swipe = async (x: number, y: number) => {
      const target = pages.querySelector('.mobile-track')!
      for (const [name, dx, dy] of [['touchstart', 0, 0], ['touchmove', x, y], ['touchend', x, y]] as const) {
        const event = new Event(name, { bubbles: true, cancelable: true })
        Object.defineProperty(event, 'touches', { value: name === 'touchend' ? [] : [{ clientX: 195 + dx, clientY: 360 + dy }] })
        target.dispatchEvent(event)
        await nextTick()
      }
      return pages.dataset.page
    }
    expect(await swipe(-85, 200)).toBe('chat')
    expect(await swipe(-15, 0)).toBe('chat')
    expect(await swipe(140, 0)).toBe('sessions')
    expect(await swipe(-140, 0)).toBe('chat')
    expect(await swipe(-140, 0)).toBe('code')
    root.querySelector<HTMLButtonElement>('.mobile-file-row')!.click()
    await flush()
    const file = root.querySelector('.mobile-viewer pre')
    expect(file?.textContent).toBe('export {}')
    expect(await swipe(140, 0)).toBe('chat')
    expect(await swipe(-140, 0)).toBe('code')
    expect(root.querySelector('.mobile-viewer pre')).toBe(file)
    expect(MobileHostApi.prototype.view).not.toHaveBeenCalled()
  })

  it('keeps the phone workspace while the desktop switches or closes its project and refreshes visible files', async () => {
    vi.useFakeTimers()
    vi.mocked(MobileHostApi.prototype.status).mockResolvedValue({ activeProjectPath: 'D:/first' } as never)
    const dirs = vi.spyOn(MobileHostApi.prototype, 'listDirectory').mockImplementation(async path => ({ path, entries: [{ name: 'README.md', path: `${path}/README.md`, type: 'file', extension: '.md' }] }) as never)
    const { root } = mount('/mobile/', '#token=saved-token'); await flush()
    expect(root.querySelector('.test-terminal')?.getAttribute('data-root')).toBe('D:/first')
    vi.mocked(MobileHostApi.prototype.status).mockResolvedValue({ activeProjectPath: 'D:/second' } as never)
    await vi.advanceTimersByTimeAsync(3000); await flush()
    expect(root.querySelector('.test-terminal')?.getAttribute('data-root')).toBe('D:/first')
    root.querySelector<HTMLButtonElement>('[aria-label="打开工作区资源管理器"]')!.click(); await flush()
    dirs.mockResolvedValue({ path: 'D:/first', entries: [{ name: 'new.txt', path: 'D:/first/new.txt', type: 'file' }] } as never)
    await vi.advanceTimersByTimeAsync(3000); await flush()
    expect(root.querySelector('.mobile-drawer')?.textContent).toContain('new.txt')
    expect(root.querySelector('.mobile-drawer')?.textContent).not.toContain('README.md')
    vi.mocked(MobileHostApi.prototype.status).mockResolvedValue({ activeProjectPath: null } as never)
    await vi.advanceTimersByTimeAsync(3000); await flush()
    expect(root.querySelector('.test-terminal')?.getAttribute('data-root')).toBe('D:/first')
    expect(root.querySelector('.mobile-path')?.textContent).toBe('D:/first')
  })

  it('ignores the previous workspace preview while the desktop publishes a workspace transition', async () => {
    vi.useFakeTimers()
    vi.mocked(MobileHostApi.prototype.status).mockResolvedValue({ activeProjectPath: 'D:/first', viewState: { filePath: null, revision: 1 } } as never)
    vi.spyOn(MobileHostApi.prototype, 'listDirectory').mockImplementation(async path => ({ path, entries: [] }))
    const read = vi.spyOn(MobileHostApi.prototype, 'readTextFile').mockResolvedValue('current workspace text')
    const { root } = mount('/mobile/', '#token=saved-token'); await flush()
    root.querySelector<HTMLButtonElement>('[aria-label="打开工作区资源管理器"]')!.click(); await flush()
    vi.mocked(MobileHostApi.prototype.status).mockResolvedValue({ activeProjectPath: 'D:/second', viewState: { filePath: 'D:/first/old.html', htmlPreviewEnabled: true, revision: 2 } } as never)
    await vi.advanceTimersByTimeAsync(3000); await flush()
    expect(root.querySelector('.mobile-path')?.textContent).toBe('D:/first')
    expect(root.querySelector('.mobile-viewer')).toBeNull()
    expect(read).not.toHaveBeenCalled()
    vi.mocked(MobileHostApi.prototype.status).mockResolvedValue({ activeProjectPath: 'D:/second', viewState: { filePath: 'D:/second/current.txt', htmlPreviewEnabled: false, revision: 3 } } as never)
    await vi.advanceTimersByTimeAsync(3000); await flush()
    expect(root.querySelector('.mobile-viewer')).toBeNull()
    expect(read).not.toHaveBeenCalled()
  })

  it('ignores a directory refresh that finishes after disconnect', async () => {
    vi.useFakeTimers()
    vi.mocked(MobileHostApi.prototype.status).mockResolvedValue({ activeProjectPath: 'D:/first' } as never)
    const dirs = vi.spyOn(MobileHostApi.prototype, 'listDirectory').mockResolvedValue({ path: 'D:/first', entries: [] } as never)
    const { root } = mount('/mobile/', '#token=saved-token'); await flush()
    root.querySelector<HTMLButtonElement>('[aria-label="打开工作区资源管理器"]')!.click(); await flush()
    let resolve!: (value: never) => void
    dirs.mockImplementationOnce(() => new Promise(done => { resolve = done }))
    await vi.advanceTimersByTimeAsync(3000); await flush()
    root.querySelector<HTMLButtonElement>('[aria-label="关闭资源管理器"]')!.click(); await flush()
    root.querySelector<HTMLButtonElement>('[aria-label="账号与设置"]')!.click(); await flush()
    clickText(root, '退出登录'); await flush()
    resolve({ path: 'D:/first', entries: [{ name: 'stale.txt' }] } as never); await flush()
    expect(root.querySelector('.test-terminal')?.getAttribute('data-connected')).toBe('false')
    expect(root.textContent).not.toContain('stale.txt')
  })

  it('retries saved connections until the restarted desktop becomes available', async () => {
    vi.useFakeTimers()
    native.enabled = true
    localStorage.setItem(key, JSON.stringify({ baseUrl: 'http://host.test:10320', token: 'saved-token' }))
    vi.mocked(MobileHostApi.prototype.status).mockRejectedValueOnce(new Error('offline')).mockRejectedValueOnce(new Error('offline'))
    const { root, location } = mount('/'); await flush()
    expect(MobileHostApi.prototype.status).toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(3000); await flush()
    expect(location.assign).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(3000); await flush()
    expect(location.assign).toHaveBeenCalledWith('http://host.test:10320/mobile/#token=saved-token')
  })

  it('recovers after a temporary outage without replacing the current terminal view', async () => {
    vi.useFakeTimers()
    const { root } = mount('/mobile/', '#token=saved-token'); await flush()
    const terminal = root.querySelector('.test-terminal')
    vi.mocked(MobileHostApi.prototype.status).mockRejectedValueOnce(new Error('offline'))
    await vi.advanceTimersByTimeAsync(3000); await flush()
    expect(MobileHostApi.prototype.status).toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(3000); await flush()
    expect(root.querySelector('.test-terminal')?.getAttribute('data-connected')).toBe('true')
    expect(root.querySelector('.test-terminal')).toBe(terminal)
    expect(terminalRefresh).toHaveBeenCalledTimes(1)
  })

  it('cancels pending retries when the user logs out', async () => {
    vi.useFakeTimers()
    localStorage.setItem(key, JSON.stringify({ baseUrl: 'http://host.test:10320', token: 'saved-token' }))
    vi.mocked(MobileHostApi.prototype.status).mockRejectedValue(new Error('offline'))
    const { root } = mount('/'); await flush()
    root.querySelector<HTMLButtonElement>('[aria-label="账号与设置"]')!.click(); await flush()
    clickText(root, '数据管理'); await flush()
    clickText(root, '清除已保存连接并退出'); await flush()
    vi.mocked(MobileHostApi.prototype.status).mockClear()
    await vi.advanceTimersByTimeAsync(15000); await flush()
    expect(MobileHostApi.prototype.status).not.toHaveBeenCalled()
    expect(localStorage.getItem(key)).toBeNull()
    expect(root.textContent).not.toContain('正在重连')
  })

  it('stops retrying rejected credentials and after unmount', async () => {
    vi.useFakeTimers()
    vi.mocked(MobileHostApi.prototype.status).mockRejectedValue(new MobileHostError('unauthorized', 401))
    mount('/mobile/', '#token=saved-token'); await flush()
    await vi.advanceTimersByTimeAsync(15000)
    expect(MobileHostApi.prototype.status).toHaveBeenCalledTimes(1)
    dispose?.(); dispose = undefined
    vi.mocked(MobileHostApi.prototype.status).mockRejectedValue(new Error('offline')).mockClear()
    const { unmount } = mount('/mobile/', '#token=saved-token'); await flush()
    unmount(); dispose = undefined
    await vi.advanceTimersByTimeAsync(15000)
    expect(MobileHostApi.prototype.status).toHaveBeenCalledTimes(1)
  })

  it('ignores older preference polls and late responses after disconnect', async () => {
    vi.mocked(MobileHostApi.prototype.status).mockResolvedValue({ themeId: 'dark', hiddenCliProviderIds: ['codex'] } as never)
    const { root } = mount('/mobile/', '#token=handoff-token'); await flush()
    let resolveOld!: (value: never) => void
    vi.mocked(MobileHostApi.prototype.status).mockImplementationOnce(() => new Promise(resolve => { resolveOld = resolve }))
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' })
    document.dispatchEvent(new Event('visibilitychange')); await flush()
    vi.mocked(MobileHostApi.prototype.status).mockResolvedValueOnce({ themeId: 'opencode-github-dark', hiddenCliProviderIds: [] } as never)
    document.dispatchEvent(new Event('visibilitychange')); await flush()
    resolveOld({ themeId: 'opencode-github-light', hiddenCliProviderIds: ['codex'] } as never); await flush()
    expect(localStorage.getItem('super-high-mobile-theme-cache')).toBe('opencode-github-dark')
    vi.mocked(MobileHostApi.prototype.status).mockImplementationOnce(() => new Promise(resolve => { resolveOld = resolve }))
    document.dispatchEvent(new Event('visibilitychange')); await flush()
    root.querySelector<HTMLButtonElement>('[aria-label="账号与设置"]')!.click(); await flush()
    clickText(root, '退出登录'); await flush()
    resolveOld({ themeId: 'opencode-github-light', hiddenCliProviderIds: ['codex'] } as never); await flush()
    expect(root.querySelector('.test-terminal')?.getAttribute('data-connected')).toBe('false')
    expect(localStorage.getItem('super-high-mobile-theme-cache')).toBe('opencode-github-dark')
  })

  it('uses the desktop theme and persists mobile theme and CLI visibility changes', async () => {
    vi.mocked(MobileHostApi.prototype.status).mockResolvedValue({ themeId: 'opencode-github-dark', hiddenCliProviderIds: ['codex'] } as never)
    const save = vi.spyOn(MobileHostApi.prototype, 'updatePreferences').mockImplementation(async value => {
      const result = { themeId: value.themeId ?? 'opencode-github-light', hiddenCliProviderIds: value.hiddenCliProviderIds ?? ['codex'] }
      vi.mocked(MobileHostApi.prototype.status).mockResolvedValue(result as never)
      return result
    })
    const { root } = mount('/mobile/', '#token=handoff-token'); await flush()
    expect(localStorage.getItem('super-high-mobile-theme-cache')).toBe('opencode-github-dark')
    root.querySelector<HTMLButtonElement>('[aria-label="账号与设置"]')!.click(); await flush()
    clickText(root, '外观'); await flush()
    const select = root.querySelector<HTMLSelectElement>('.mobile-settings-field select')!
    expect(select.value).toBe('opencode-github-dark')
    expect([...select.options].map(option => option.value)).toEqual(Object.keys(THEMES))
    select.value = 'opencode-github-light'; select.dispatchEvent(new Event('change')); await flush()
    expect(save).toHaveBeenCalledWith({ themeId: 'opencode-github-light' })
    expect(localStorage.getItem('super-high-mobile-theme-cache')).toBe('opencode-github-light')
    root.querySelector<HTMLButtonElement>('.mobile-settings [aria-label="返回"]')!.click(); await flush()
    clickText(root, 'CLI 显示'); await flush()
    const codex = root.querySelector<HTMLInputElement>('input[role="switch"][aria-label="Codex"]')!
    expect(codex.checked).toBe(false)
    codex.checked = true; codex.dispatchEvent(new Event('change')); await flush()
    expect(save).toHaveBeenLastCalledWith({ hiddenCliProviderIds: [] })
  })

  it('defaults to chat and restores the mobile session mode after reopening', async () => {
    const enterAppearance = async (root: HTMLElement) => {
      root.querySelector<HTMLButtonElement>('[aria-label="账号与设置"]')!.click()
      await flush()
      clickText(root, '外观')
      await flush()
    }
    const first = mount('/')
    await enterAppearance(first.root)
    expect(first.root.querySelector('[aria-label="会话模式"] [aria-pressed="true"]')?.textContent).toBe('聊天模式')
    expect(first.root.querySelector('.test-terminal')?.getAttribute('data-view-mode')).toBe('chat')
    clickText(first.root, '工作模式')
    await flush()
    expect(first.root.querySelector('.test-terminal')?.getAttribute('data-view-mode')).toBe('work')
    first.unmount()

    const { root } = mount('/')
    await enterAppearance(root)
    expect(root.querySelector('[aria-label="会话模式"] [aria-pressed="true"]')?.textContent).toBe('工作模式')
    expect(root.querySelector('.test-terminal')?.getAttribute('data-view-mode')).toBe('work')
    root.querySelector<HTMLButtonElement>('.mobile-settings [aria-label="返回"]')!.click()
    await flush()
    clickText(root, '数据管理')
    await flush()
    clickText(root, '重置显示偏好')
    await flush()
    expect(root.querySelector('.test-terminal')?.getAttribute('data-view-mode')).toBe('chat')
  })

  it('opens the terminal home without forcing a connection form', async () => {
    const { root } = mount('/')
    await flush()
    expect(root.querySelector('.test-terminal')).not.toBeNull()
    expect((root.querySelector('.mobile-settings') as HTMLElement).style.display).toBe('none')
    expect(root.querySelector('input[type="url"]')).toBeNull()
    root.querySelector<HTMLButtonElement>('[aria-label="账号与设置"]')!.click()
    await flush(); clickText(root, '账号管理'); await flush()
    expect(root.querySelector('input[type="url"]')).not.toBeNull()
  })
  it('consumes the token fragment and connects without redirecting again', async () => {
    native.enabled = true
    const { root, location, history } = mount('/mobile/', '#token=handoff-token')
    expect(history.replaceState).toHaveBeenCalledWith(null, '', '/mobile/')
    await flush()
    expect(root.querySelector('.test-terminal')?.getAttribute('data-connected')).toBe('true')
    expect(JSON.parse(localStorage.getItem(key)!)).toEqual({ baseUrl: location.origin, token: 'handoff-token' })
    expect(location.assign).not.toHaveBeenCalled()
  })
  it('selects the desktop active workspace and exposes its real files in the drawer', async () => {
    vi.mocked(MobileHostApi.prototype.status).mockResolvedValue({ activeProjectPath: 'D:/current' } as never)
    vi.mocked(MobileHostApi.prototype.listRecentProjects).mockResolvedValue([{ path: 'D:/old', name: 'Old', lastOpenedAt: '' }, { path: 'D:/current', name: 'Current', lastOpenedAt: '' }])
    vi.spyOn(MobileHostApi.prototype, 'listDirectory').mockResolvedValue({ path: 'D:/current', entries: [{ name: 'README.md', path: 'D:/current/README.md', type: 'file', extension: '.md' }] } as never)
    const { root } = mount('/mobile/', '#token=handoff-token')
    await flush()
    expect(root.querySelector('.test-terminal')?.getAttribute('data-root')).toBe('D:/current')
    root.querySelector<HTMLButtonElement>('[aria-label="打开工作区资源管理器"]')!.click(); await flush()
    expect(root.querySelector('.mobile-drawer')?.textContent).toContain('README.md')
  })
  it('restores the last mobile workspace and highlights it when the drawer opens the workspace picker', async () => {
    localStorage.setItem('super-high-mobile-workspace', 'D:/old')
    vi.mocked(MobileHostApi.prototype.status).mockResolvedValue({ activeProjectPath: 'D:/current' } as never)
    vi.mocked(MobileHostApi.prototype.listRecentProjects).mockResolvedValue([{ path: 'D:/old', name: 'Old', lastOpenedAt: '' }, { path: 'D:/current', name: 'Current', lastOpenedAt: '' }])
    vi.spyOn(MobileHostApi.prototype, 'listDirectory').mockImplementation(async path => ({ path, entries: [] }) as never)
    const { root } = mount('/mobile/', '#token=handoff-token')
    await flush()
    expect(root.querySelector('.test-terminal')?.getAttribute('data-root')).toBe('D:/old')
    root.querySelector<HTMLButtonElement>('.mobile-account-row [aria-label="选择历史工作区"]')!.click()
    await flush()
    expect(root.querySelector('.mobile-workspace-dialog [aria-current="true"] strong')?.textContent).toBe('Old')
  })
  it('routes terminal sessions to the desktop instance that owns a selected historical workspace', async () => {
    vi.mocked(MobileHostApi.prototype.status).mockResolvedValue({
      activeProjectPath: 'D:/工作区甲',
      workspaceHosts: [
        { path: 'D:/工作区甲', port: 10320 },
        { path: 'D:/工作区乙', port: 43125 },
      ],
    } as never)
    vi.mocked(MobileHostApi.prototype.listRecentProjects).mockResolvedValue([
      { path: 'D:/工作区甲', name: '工作区甲', lastOpenedAt: '' },
      { path: 'D:/工作区乙', name: '工作区乙', lastOpenedAt: '' },
    ])
    vi.spyOn(MobileHostApi.prototype, 'listDirectory').mockImplementation(async path => ({ path, entries: [] }) as never)
    const { root } = mount('/mobile/', '#token=handoff-token')
    await flush()
    root.querySelector<HTMLButtonElement>('[aria-label="打开工作区资源管理器"]')!.click(); await flush()
    root.querySelector<HTMLButtonElement>('[aria-label="选择历史工作区"]')!.click(); await flush()
    clickText(root, '工作区乙D:/工作区乙'); await flush()
    expect(MobileHostApi.prototype.view).not.toHaveBeenCalled()
    expect(localStorage.getItem('super-high-mobile-workspace')).toBe('D:/工作区乙')
    expect(root.querySelector('.test-terminal')?.getAttribute('data-root')).toBe('D:/工作区乙')
    root.querySelector<HTMLButtonElement>('.probe-active-host')!.click(); await flush()
    const context = vi.mocked(MobileHostApi.prototype.status).mock.contexts.at(-1) as unknown as { baseUrl: string }
    expect(context.baseUrl).toBe('http://host.test:43125')
  })
  it('reconnects a saved native connection and loads Host UI with a fragment', async () => {
    native.enabled = true
    localStorage.setItem(key, JSON.stringify({ baseUrl: 'http://host.test:10320', token: 'saved-token' }))
    const { location } = mount('/')
    await flush()
    expect(location.assign).toHaveBeenCalledWith('http://host.test:10320/mobile/#token=saved-token')
    expect(MobileHostApi.prototype.listRecentProjects).not.toHaveBeenCalled()
  })
  it('keeps the terminal home and reports an older Host with no mobile page', async () => {
    native.enabled = true
    localStorage.setItem(key, JSON.stringify({ baseUrl: 'http://host.test:10320', token: 'saved-token' }))
    vi.mocked(MobileHostApi.prototype.checkMobilePage).mockRejectedValue(new Error('电脑 Host 未提供手机界面，请先更新电脑端 Super High。'))
    const { root, location } = mount('/')
    await flush()
    expect(location.assign).not.toHaveBeenCalled()
    expect(root.textContent).toContain('请先更新电脑端 Super High')
    expect(root.querySelector('.test-terminal')).not.toBeNull()
  })
  it('disconnects through settings and returns to native home', async () => {
    native.enabled = true
    const { root, location } = mount('/mobile/', '#token=handoff-token')
    await flush()
    root.querySelector<HTMLButtonElement>('[aria-label="账号与设置"]')!.click(); await flush()
    clickText(root, '退出登录')
    expect(location.replace).toHaveBeenCalledWith('http://localhost/#disconnect=1')
    expect(localStorage.getItem(key)).toBeNull()
  })
  it('consumes native logout marker before reading old localhost credentials', async () => {
    localStorage.setItem(key, JSON.stringify({ baseUrl: 'http://old-host', token: 'old-token' }))
    const { root, history } = mount('/', '#disconnect=1', true)
    await flush()
    expect(localStorage.getItem(key)).toBeNull()
    expect(history.replaceState).toHaveBeenCalledWith(null, '', '/')
    expect(MobileHostApi.prototype.status).not.toHaveBeenCalled()
    expect(root.querySelector('.test-terminal')).not.toBeNull()
  })
  it('recognizes the Android voice bridge on a hosted page when Capacitor reports web', async () => {
    const { root, location } = mount('/mobile/', '#token=handoff-token', true)
    await flush()
    root.querySelector<HTMLButtonElement>('[aria-label="账号与设置"]')!.click(); await flush()
    clickText(root, '退出登录')
    expect(location.replace).toHaveBeenCalledWith('http://localhost/#disconnect=1')
  })
  it('keeps the verified host while editing credentials and after failed validation', async () => {
    localStorage.setItem(key, JSON.stringify({ baseUrl: 'http://old-host', token: 'old-token' }))
    const { root } = mount('/')
    await flush()
    const existingTerminal = root.querySelector('.test-terminal')
    root.querySelector<HTMLButtonElement>('[aria-label="账号与设置"]')!.click(); await flush()
    clickText(root, '账号管理'); await flush()
    const address = root.querySelector<HTMLInputElement>('input[type="url"]')!
    const credential = root.querySelector<HTMLInputElement>('input[type="password"]')!
    address.value = 'http://new-host'; address.dispatchEvent(new Event('input'))
    credential.value = 'candidate-secret'; credential.dispatchEvent(new Event('input')); await flush()
    root.querySelector<HTMLButtonElement>('.probe-active-host')!.click(); await flush()
    const contexts = vi.mocked(MobileHostApi.prototype.status).mock.contexts
    expect((contexts.at(-1) as unknown as { baseUrl: string }).baseUrl).toBe('http://old-host')
    vi.mocked(MobileHostApi.prototype.status).mockRejectedValueOnce(new Error('Rejected candidate-secret'))
    root.querySelector('.mobile-settings form')!.dispatchEvent(new Event('submit', { cancelable: true })); await flush()
    expect(root.querySelector('.test-terminal')).toBe(existingTerminal)
    expect(root.textContent).not.toContain('candidate-secret')
    expect(root.textContent).toContain('令牌已隐藏')
    expect(JSON.parse(localStorage.getItem(key)!)).toEqual({ baseUrl: 'http://old-host', token: 'old-token' })
    root.querySelector<HTMLButtonElement>('.probe-active-host')!.click(); await flush()
    expect((contexts.at(-1) as unknown as { baseUrl: string }).baseUrl).toBe('http://old-host')
    vi.mocked(MobileHostApi.prototype.listRecentProjects).mockRejectedValueOnce(new Error('Projects unavailable'))
    root.querySelector('.mobile-settings form')!.dispatchEvent(new Event('submit', { cancelable: true })); await flush()
    expect(root.querySelector('.test-terminal')).toBe(existingTerminal)
    expect(JSON.parse(localStorage.getItem(key)!).baseUrl).toBe('http://old-host')
  })
  it('commits a verified new host and remounts the terminal even for the same workspace path', async () => {
    localStorage.setItem(key, JSON.stringify({ baseUrl: 'http://old-host', token: 'old-token' }))
    vi.mocked(MobileHostApi.prototype.listRecentProjects).mockResolvedValue([{ path: 'D:/same', name: 'Same', lastOpenedAt: '' }])
    vi.spyOn(MobileHostApi.prototype, 'listDirectory').mockResolvedValue({ path: 'D:/same', entries: [] } as never)
    const { root } = mount('/')
    await flush()
    const existingTerminal = root.querySelector('.test-terminal')
    root.querySelector<HTMLButtonElement>('[aria-label="账号与设置"]')!.click(); await flush()
    clickText(root, '账号管理'); await flush()
    const address = root.querySelector<HTMLInputElement>('input[type="url"]')!
    address.value = 'http://new-host'; address.dispatchEvent(new Event('input')); await flush()
    root.querySelector('.mobile-settings form')!.dispatchEvent(new Event('submit', { cancelable: true })); await flush()
    expect(root.querySelector('.test-terminal')).not.toBe(existingTerminal)
    expect(root.querySelector('.test-terminal')?.getAttribute('data-root')).toBe('D:/same')
    expect(JSON.parse(localStorage.getItem(key)!).baseUrl).toBe('http://new-host')
    root.querySelector<HTMLButtonElement>('.probe-active-host')!.click(); await flush()
    expect((vi.mocked(MobileHostApi.prototype.status).mock.contexts.at(-1) as unknown as { baseUrl: string }).baseUrl).toBe('http://new-host')
  })
})
