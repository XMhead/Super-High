import { createApp, nextTick, type App } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { MemoRecord } from '@/types'
import { useWorkspaceStore } from '@/stores/workspace'
import { previewMemoPage } from '@/preview/memoPage'
import MemoWindow from './MemoWindow.vue'
import { runMemoCommand } from '@/lib/memoCommands'

const mocks = vi.hoisted(() => ({
  listMemos: vi.fn(),
  listMemoPage: vi.fn(),
  getMemo: vi.fn(),
  createMemo: vi.fn(),
  fetchWebpageTitles: vi.fn(),
  updateMemo: vi.fn(),
  deleteMemo: vi.fn(),
  saveMemoImage: vi.fn(),
  readImageAsDataUrl: vi.fn(),
  resolveTerminalPath: vi.fn(),
  openUrl: vi.fn(),
  saveSettings: vi.fn(),
  isTauri: vi.fn(),
  onMemoCliRequest: vi.fn(),
  memoCliReady: vi.fn(),
  memoCliData: vi.fn(),
  memoCliComplete: vi.fn(),
  listMemoCategories: vi.fn(),
  pickSaveFilePath: vi.fn(),
  writeFile: vi.fn(),
}))

vi.mock('@/lib/tauri', () => ({
  backend: {
    listMemos: mocks.listMemos,
    listMemoPage: mocks.listMemoPage,
    getMemo: mocks.getMemo,
    createMemo: mocks.createMemo,
    fetchWebpageTitles: mocks.fetchWebpageTitles,
    updateMemo: mocks.updateMemo,
    deleteMemo: mocks.deleteMemo,
    saveMemoImage: mocks.saveMemoImage,
    readImageAsDataUrl: mocks.readImageAsDataUrl,
    resolveTerminalPath: mocks.resolveTerminalPath,
    openUrl: mocks.openUrl,
    saveSettings: mocks.saveSettings,
    memoCliReady: mocks.memoCliReady,
    memoCliData: mocks.memoCliData,
    memoCliComplete: mocks.memoCliComplete,
    listMemoCategories: mocks.listMemoCategories,
    pickSaveFilePath: mocks.pickSaveFilePath,
    writeFile: mocks.writeFile,
  },
  isTauri: mocks.isTauri,
  onMemoCliRequest: mocks.onMemoCliRequest,
  onProjectServiceStatus: vi.fn(),
  onTerminalExit: vi.fn(),
  onTerminalOutput: vi.fn(),
  onWorkspaceFilesChanged: vi.fn(),
}))

vi.mock('@/lib/monaco', () => ({ getMonaco: vi.fn() }))

let app: App<Element> | null = null
const componentUpdates = vi.fn()

function memo(overrides: Partial<MemoRecord> = {}): MemoRecord {
  return {
    id: 'memo-1',
    title: '',
    content: '第一条正文',
    attachments: [],
    createdAt: '2026-07-10T08:57:00.000Z',
    updatedAt: '2026-07-10T08:57:00.000Z',
    ...overrides,
  }
}

async function settle() {
  for (let index = 0; index < 18; index += 1) await Promise.resolve()
  await nextTick()
}

async function mountWindow(records: MemoRecord[] = [memo()], saved = { category: '', id: '' }) {
  const pinia = createPinia()
  setActivePinia(pinia)
  const store = useWorkspaceStore()
  store.settings.memoLastCategory = saved.category
  store.settings.memoLastSelectedId = saved.id
  store.workspace = {
    id: 'workspace',
    name: 'Super High',
    displayName: 'Super High',
    rootPath: 'D:/Demo Files',
    openedAt: '2026-08-10T00:00:00.000Z',
  }
  store.memoWindowOpen = true
  mocks.listMemos.mockImplementation(async (filter) => records.filter((note) => !filter?.category || note.category === filter.category))
  mocks.getMemo.mockImplementation(async (id) => {
    const note = records.find((item) => item.id === id)
    if (!note) throw new Error('missing memo')
    return structuredClone(note)
  })
  mocks.listMemoPage.mockImplementation(async (filter, page = {}) => previewMemoPage(await mocks.listMemos(filter), filter, page))
  mocks.saveSettings.mockImplementation(async (settings) => settings)
  const root = document.createElement('div')
  document.body.appendChild(root)
  app = createApp(MemoWindow)
  app.mixin({ updated: componentUpdates })
  app.use(pinia)
  app.mount(root)
  await settle()
  return { root, store, records }
}

describe('MemoWindow', () => {
  it('bounds pages to 80 summaries, fetches only selected bodies and restores an off-page selection', async () => {
    const records = Array.from({ length: 181 }, (_, index) => memo({ id: `memo-${String(index).padStart(3, '0')}`, content: `正文 ${index}\n${'a'.repeat(5000)}` }))
    const { root } = await mountWindow(records)
    expect(root.querySelectorAll('.memo-list-item')).toHaveLength(80)
    expect(mocks.getMemo).toHaveBeenCalledTimes(1)
    const response = await mocks.listMemoPage.mock.results[0]!.value
    expect(response.items[0]).not.toHaveProperty('content')
    expect(response.items[0]).not.toHaveProperty('attachments')
    expect(response.items[0].contentPreview).toHaveLength(1024)
    const pageButton = (text: string) => Array.from(root.querySelectorAll<HTMLButtonElement>('.memo-pagination button')).find((button) => button.textContent === text)!
    pageButton('下一页').click()
    await settle()
    expect(root.querySelector('.memo-list-item.active')?.textContent).toContain('正文 100')
    expect(root.querySelectorAll('.memo-list-item')).toHaveLength(80)
    pageButton('上一页').click()
    await settle()
    expect(root.querySelector('.memo-list-item.active')?.textContent).toContain('正文 180')
    await runMemoCommand({ operation: 'memo.select', options: { id: 'memo-005' } })
    expect(root.querySelector<HTMLTextAreaElement>('.memo-content-input')!.value).toBe(records[5]!.content)
    expect(mocks.listMemoPage).toHaveBeenLastCalledWith(expect.anything(), { anchorId: 'memo-005' })
    app!.unmount(); app = null
    const restored = await mountWindow(records, { category: '', id: 'memo-005' })
    expect(restored.store.settings.memoLastSelectedId).toBe('memo-005')
    expect(restored.root.querySelector('.memo-list-item.active')?.textContent).toContain('正文 5')
    const restoredItems = restored.root.querySelectorAll('.memo-list-item')
    expect(restoredItems).toHaveLength(21)
    expect(restoredItems[0]?.textContent).toContain('正文 20')
    expect(restoredItems[20]?.textContent).toContain('正文 0')
  })

  it('searches body text beyond previews and keeps the complete selected content', async () => {
    const content = 'a'.repeat(10000) + '隐藏搜索目标'
    const { root } = await mountWindow([memo({ content }), memo({ id: 'other', content: '其他' })])
    await runMemoCommand({ operation: 'memo.filter', options: { query: '隐藏搜索目标' } })
    expect(root.querySelectorAll('.memo-list-item')).toHaveLength(1)
    expect(root.querySelector<HTMLTextAreaElement>('.memo-content-input')!.value).toBe(content)
  })

  it('keeps the first line for named notes and wraps untitled single-line content', async () => {
    const content = '这是一条没有换行的备忘录'.repeat(6)
    const { root } = await mountWindow([memo({ title: '配置', content: '第一行\n第二行' }), memo({ id: 'second', content })])
    expect(root.querySelector('.memo-list-description')?.textContent).toBe('第一行 第二行')
    expect(root.querySelector('.unnamed .memo-list-title')?.textContent).toBe(content)
    expect(root.querySelector('.unnamed .memo-list-description')).toBeNull()
  })

  it('shows distant matches on unselected rows and cycles through the selected body', async () => {
    const content = '正文'.repeat(1800) + '目标一\n目标二'
    const { root } = await mountWindow([memo({ title: '长文', content }), memo({ id: 'z', content: '目标' })])
    await runMemoCommand({ operation: 'memo.filter', options: { query: '目标' } })
    await settle()
    const item = root.querySelector<HTMLButtonElement>('.memo-list-item:not(.active)')!
    expect(item.querySelector('mark')?.textContent).toBe('目标')
    item.click()
    await settle()
    const area = root.querySelector('textarea')!
    expect(area.selectionStart).toBe(content.indexOf('目标'))
    root.querySelector<HTMLButtonElement>('[title="上一处"]')!.click()
    await settle()
    expect(area.selectionStart).toBe(content.lastIndexOf('目标'))
    expect(root.querySelector('.memo-hits')?.textContent).toBe('2/2')
    root.querySelector<HTMLButtonElement>('.memo-preview-button')!.click()
    await settle()
    expect(root.querySelectorAll('mark[data-hit]')).toHaveLength(2)
    expect(root.querySelector('mark.current')?.textContent).toBe('目标')
  })

  it('sorts by modification time, keeps pinned rows first and jumps to Markdown headings', async () => {
    const { root } = await mountWindow([memo({ content: '# 第一章\n## 第二章', updatedAt: '2026-12-12T12:00:00Z' }), memo({ id: 'z', title: '置顶项' })])
    const sort = root.querySelector<HTMLSelectElement>('.memo-sort')!
    sort.selectedIndex = 1
    sort.dispatchEvent(new Event('change'))
    await settle()
    expect(root.querySelector('.memo-list-title')?.textContent).toBe('第一章')
    root.querySelectorAll<HTMLButtonElement>('.memo-pin')[1]!.click()
    await settle()
    expect(root.querySelector('.memo-list-title')?.textContent).toBe('置顶项')
    expect(root.querySelector('.memo-pin')?.getAttribute('aria-pressed')).toBe('true')
    root.querySelectorAll<HTMLButtonElement>('.memo-list-item')[1]!.click()
    await settle()
    root.querySelector<HTMLButtonElement>('[title="正文目录"]')!.click()
    await nextTick()
    root.querySelectorAll<HTMLButtonElement>('.memo-outline button')[1]!.click()
    const area = root.querySelector('textarea')!
    expect(area.value.slice(area.selectionStart, area.selectionEnd)).toBe('第二章')
    root.querySelector<HTMLButtonElement>('[title="更多操作"]')!.click()
    await nextTick()
    expect(root.querySelector<HTMLElement>('.memo-menu')!.style.display).not.toBe('none')
  })

  it('ignores a late body response after selecting a different memo', async () => {
    const records = [memo({ id: 'memo-1', content: '第一条' }), memo({ id: 'memo-2', content: '第二条' }), memo({ id: 'memo-3', content: '第三条' })]
    const { root, store } = await mountWindow(records)
    let resolveBody!: (note: MemoRecord) => void
    mocks.getMemo.mockImplementationOnce(() => new Promise<MemoRecord>((resolve) => { resolveBody = resolve }))
    const select = (text: string) => Array.from(root.querySelectorAll<HTMLButtonElement>('.memo-list-item')).find((button) => button.textContent?.includes(text))!.click()
    select('第二条'); await settle()
    select('第一条'); await settle()
    expect(root.querySelector<HTMLTextAreaElement>('.memo-content-input')!.value).toBe('第一条')
    resolveBody(records[1]!); await settle()
    expect(root.querySelector<HTMLTextAreaElement>('.memo-content-input')!.value).toBe('第一条')
    expect(store.settings.memoLastSelectedId).toBe('memo-1')
  })

  it('waits for both revisions of an in-flight save before changing pages', async () => {
    const records = Array.from({ length: 100 }, (_, index) => memo({ id: `memo-${String(index).padStart(3, '0')}` }))
    const { root } = await mountWindow(records)
    let resolveSave!: (note: MemoRecord) => void
    mocks.updateMemo.mockImplementationOnce(() => new Promise<MemoRecord>((resolve) => { resolveSave = resolve }))
    mocks.updateMemo.mockImplementation(async (id, title, content, category, attachments) => {
      const note = records.find((item) => item.id === id)!
      Object.assign(note, { title, content, category, attachments })
      return { ...note }
    })
    const input = root.querySelector<HTMLTextAreaElement>('.memo-content-input')!
    input.value = '第一版'; input.dispatchEvent(new Event('input', { bubbles: true }))
    const next = Array.from(root.querySelectorAll<HTMLButtonElement>('.memo-pagination button')).find((button) => button.textContent === '下一页')!
    next.click(); await settle()
    input.value = '第二版'; input.dispatchEvent(new Event('input', { bubbles: true }))
    expect(mocks.getMemo).toHaveBeenCalledTimes(1)
    resolveSave(memo({ id: 'memo-099', content: '第一版' }))
    await settle(); await settle()
    expect(mocks.updateMemo).toHaveBeenLastCalledWith('memo-099', '', '第二版', '', [])
    expect(records[99]!.content).toBe('第二版')
    expect(root.querySelector('.memo-list-item.active')?.textContent).not.toContain('第二版')
    expect(mocks.getMemo).toHaveBeenLastCalledWith('memo-019')
  })

  it('saves the current draft before importing a file into All outside category filters', async () => {
    const records = [memo({ category: '工作' })]
    const { root, store } = await mountWindow(records, { category: '工作', id: 'memo-1' })
    const content = root.querySelector<HTMLTextAreaElement>('.memo-content-input')!
    content.value = '保留尚未保存的正文'
    content.dispatchEvent(new Event('input', { bubbles: true }))
    const imported = memo({ id: 'imported', title: '文件.md', content: '# 原始正文\n第二行', category: '' })
    mocks.memoCliData.mockImplementation(async () => { records.unshift(imported); return imported })
    await runMemoCommand({ operation: 'memo.create', options: { title: imported.title, content: imported.content, category: '' } })
    expect(mocks.updateMemo).toHaveBeenCalledWith('memo-1', '', '保留尚未保存的正文', '工作', [])
    expect(mocks.updateMemo.mock.invocationCallOrder[0]).toBeLessThan(mocks.memoCliData.mock.invocationCallOrder[0]!)
    expect(store.settings.memoLastCategory).toBe('')
    expect(store.settings.memoLastSelectedId).toBe('imported')
    expect(root.querySelector<HTMLTextAreaElement>('.memo-content-input')!.value).toBe(imported.content)
  })

  it.each(['', '显式标题也不加入定位信息'])('copies only memo identifiers and CLI commands, excluding title %j and content', async (title) => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('navigator', { clipboard: { writeText } })
    const { root } = await mountWindow([memo({ category: '工作', title, content: '这行正文不能进入复制路径\n第二行正文也不能复制' })])
    root.querySelector<HTMLButtonElement>('.memo-path-button')!.click()
    await settle()
    expect(writeText.mock.calls[0]![0]).toBe([
      '分类：工作（全部中可见）',
      'ID：memo-1',
      "读取：superhigh-cli memo get --id 'memo-1' --json",
      "编辑：superhigh-cli memo update --id 'memo-1' --content-file - --json",
    ].join('\n'))
    expect(root.querySelector('.memo-status')!.textContent).toContain('已复制路径')
    writeText.mockRejectedValueOnce(new Error('denied'))
    root.querySelector<HTMLButtonElement>('.memo-path-button')!.click()
    await settle()
    expect(root.querySelector('.memo-status')!.textContent).toContain('路径复制失败')
  })

  it('renames a category through the editor and preserves selected notes and unsaved content', async () => {
    const records = [memo({ category: '旧分类' })]
    mocks.listMemoCategories.mockImplementation(async () => [records[0]!.category!])
    const { root, store } = await mountWindow(records, { category: '旧分类', id: 'memo-1' })
    mocks.updateMemo.mockImplementation(async (_id, title, content, category, attachments) => {
      Object.assign(records[0]!, { title, content, category, attachments })
      return { ...records[0]! }
    })
    mocks.memoCliData.mockImplementation(async () => { records[0]!.category = 'Agent'; return ['Agent'] })
    const content = root.querySelector<HTMLTextAreaElement>('.memo-content-input')!
    content.value = '未保存的正文'
    content.dispatchEvent(new Event('input', { bubbles: true }))
    root.querySelector<HTMLButtonElement>('[aria-label="重命名分类：旧分类"]')!.click()
    await settle()
    const input = root.querySelector<HTMLInputElement>('[aria-label="分类名称"]')!
    input.value = 'Agent'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    await vi.waitFor(() => expect(root.querySelector('[aria-label="重命名分类：Agent"]')).not.toBeNull())
    expect(mocks.memoCliData).toHaveBeenCalledWith({ operation: 'memo.category-rename', options: { name: '旧分类', 'new-name': 'Agent' } })
    expect(mocks.updateMemo.mock.invocationCallOrder[0]).toBeLessThan(mocks.memoCliData.mock.invocationCallOrder[0])
    expect(records[0]!.content).toBe('未保存的正文')
    expect(root.querySelector('.memo-list-item.active')).not.toBeNull()
    expect(store.settings.memoLastCategory).toBe('Agent')
  })

  beforeEach(() => {
    localStorage.removeItem('superhigh.memo.view')
    document.body.innerHTML = ''
    vi.useRealTimers()
    Object.values(mocks).forEach((mock) => mock.mockReset())
    mocks.isTauri.mockReturnValue(false)
    mocks.listMemoCategories.mockResolvedValue([])
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    mocks.updateMemo.mockImplementation(async (id: string, title: string, content: string, category: string, attachments: string[]) => memo({ id, title, content, category, attachments }))
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 })
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 800 })
  })

  it('keeps CLI category changes visible and creates notes in edit mode outside previous filters', async () => {
    mocks.isTauri.mockReturnValue(true)
    mocks.onMemoCliRequest.mockResolvedValue(vi.fn())
    const records = [memo({ category: '旧分类' })]
    const { root } = await mountWindow(records)
    const receive = mocks.onMemoCliRequest.mock.calls[0]![0]
    async function send(operation: string, options: Record<string, string>) {
      mocks.memoCliComplete.mockClear()
      receive({ id: 'request', request: { operation: `memo.${operation}`, options } })
      await vi.waitFor(() => expect(mocks.memoCliComplete).toHaveBeenCalled())
      expect(mocks.memoCliComplete.mock.calls[0]![2]).toBeUndefined()
      return mocks.memoCliComplete.mock.calls[0]![1]
    }
    await send('filter', { category: '旧分类' })
    mocks.memoCliData.mockImplementation(async () => { records[0]!.category = '新分类'; return ['新分类'] })
    await send('category-rename', { name: '旧分类', 'new-name': '新分类' })
    expect((await send('status', {})).filter.category).toBe('新分类')
    await send('category-delete', { name: '新分类' })
    expect((await send('status', {})).filter.category).toBe('')
    root.querySelector<HTMLButtonElement>('.memo-preview-button')!.click()
    await settle()
    await send('filter', { query: '不匹配', category: '其他分类' })
    mocks.memoCliData.mockImplementation(async () => {
      const created = memo({ id: 'memo-new', category: '新分类' })
      records.push(created)
      return created
    })
    await send('create', { category: '新分类' })
    expect(root.querySelector('.memo-content-input')).not.toBeNull()
    expect(root.querySelector('.memo-list-item.active .memo-list-title')?.textContent).toBe('第一条正文')
    expect(root.querySelector<HTMLInputElement>('.memo-search input')!.value).toBe('')
  })

  afterEach(() => {
    app?.unmount()
    app = null
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('copies unsaved text in edit and preview modes and reports clipboard failures', async () => {
    mocks.updateMemo.mockImplementation(async (id: string, title: string, content: string, _category: string, attachments: string[]) => memo({ id, title, content, attachments }))
    const writeText = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('navigator', { clipboard: { writeText } })
    const { root } = await mountWindow()
    const content = root.querySelector<HTMLTextAreaElement>('.memo-content-input')!
    content.value = '尚未保存\nhttps://example.com <正文>'
    content.dispatchEvent(new Event('input', { bubbles: true }))
    await settle()
    const copy = root.querySelector<HTMLButtonElement>('.memo-copy-button')!
    copy.click()
    await settle()
    expect(writeText).toHaveBeenLastCalledWith(content.value)
    expect(root.querySelector('[role="status"]')!.textContent).toBe('已复制正文')
    root.querySelector<HTMLButtonElement>('.memo-preview-button')!.click()
    await settle()
    writeText.mockRejectedValueOnce(new Error('denied'))
    copy.click()
    await settle()
    expect(writeText).toHaveBeenLastCalledWith(content.value)
    expect(root.querySelector('[role="status"]')!.textContent).toBe('复制失败，请重试')
    copy.click()
    await settle()
    expect(root.querySelector('[role="status"]')!.textContent).toBe('已复制正文')
  })

  it('exports the memo body directly into the current workspace without a save dialog', async () => {
    mocks.pickSaveFilePath.mockReset()
    mocks.writeFile.mockReset()
    const { root } = await mountWindow([memo({ title: '发布: 清单?', content: '# 标题\n正文', attachments: ['E:/shots/a b.png'] })])
    const exportButton = root.querySelector<HTMLButtonElement>('.memo-export-button')!
    mocks.writeFile.mockResolvedValueOnce(undefined)
    exportButton.click()
    await settle()
    expect(mocks.pickSaveFilePath).not.toHaveBeenCalled()
    expect(mocks.writeFile).toHaveBeenCalledWith('D:/Demo Files/发布 清单.md', '# 标题\n正文\n\n![](<E:/shots/a b.png>)\n')
    expect(root.querySelector('.memo-status')!.textContent).toContain('已导出到 D:/Demo Files/发布 清单.md')
  })

  it('exports a full HTML memo as an .html file without attachment syntax', async () => {
    mocks.pickSaveFilePath.mockReset()
    mocks.writeFile.mockReset()
    const html = '<!doctype html><html><body>页面</body></html>\n'
    const { root, store } = await mountWindow([memo({ title: '页面', content: html, attachments: ['E:/x.png'] })])
    store.workspace!.rootPath = 'E:\\'
    root.querySelector<HTMLButtonElement>('.memo-export-button')!.click()
    await settle()
    expect(mocks.pickSaveFilePath).not.toHaveBeenCalled()
    expect(mocks.writeFile).toHaveBeenCalledWith('E:/页面.html', html)
  })

  it('reports a missing workspace instead of exporting to a relative path', async () => {
    const { root, store } = await mountWindow()
    store.workspace = null
    root.querySelector<HTMLButtonElement>('.memo-export-button')!.click()
    await settle()
    expect(mocks.pickSaveFilePath).not.toHaveBeenCalled()
    expect(mocks.writeFile).not.toHaveBeenCalled()
    expect(root.textContent).toContain('导出文件失败：请先打开项目工作区')
  })

  it('inserts the selected memo into the active CLI draft', async () => {
    const { root, store } = await mountWindow([memo({ content: '整理这三个文件', attachments: ['E:/one.txt', 'E:/two.txt'] })])
    store.terminalSessions = [{ id: 'session-main', title: 'Codex', providerKind: 'codex', cwd: 'D:/Demo Files' }]
    store.activeTerminalSessionId = 'session-main'
    store.activeCliSessionId = 'session-main'
    store.showActivityMessage = vi.fn()
    await settle()

    const insert = root.querySelector<HTMLButtonElement>('.memo-insert-button')!
    expect(insert.disabled).toBe(false)
    insert.click()
    await settle()

    expect(store.terminalDrafts['session-main']).toBe('整理这三个文件\nE:/one.txt\nE:/two.txt')
    expect(store.showActivityMessage).toHaveBeenCalledWith('已插入备忘录内容到 CLI 输入框')
  })

  it('keeps pasted images out of the body and copies their paths', async () => {
    const path = 'D:/Demo Files/.superhigh/pasted-images/photo.png'
    mocks.saveMemoImage.mockResolvedValue(path)
    mocks.readImageAsDataUrl.mockResolvedValue('data:image/png;base64,AA==')
    const writeText = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('navigator', { clipboard: { writeText } })
    const { root } = await mountWindow()
    const file = new File(['image'], 'photo.png', { type: 'image/png' })
    const item = { type: 'image/png', getAsFile: () => file }
    const paste = new Event('paste', { bubbles: true, cancelable: true })
    Object.defineProperty(paste, 'clipboardData', { value: { items: [item] } })
    root.querySelector<HTMLTextAreaElement>('.memo-content-input')!.dispatchEvent(paste)
    await vi.waitFor(() => expect(root.querySelectorAll('.memo-attachment')).toHaveLength(1))
    expect(paste.defaultPrevented).toBe(true)
    expect(root.querySelector<HTMLTextAreaElement>('.memo-content-input')!.value).toBe('第一条正文')
    root.querySelector<HTMLButtonElement>('.memo-copy-button')!.click()
    await settle()
    expect(writeText).toHaveBeenCalledWith(`第一条正文\n${path}`)
    root.querySelector<HTMLButtonElement>('.memo-attachment')!.click()
    await settle()
    const preview = root.querySelector<HTMLElement>('.memo-image-modal')!
    expect(preview).not.toBeNull()
    preview.querySelector<HTMLButtonElement>('button[title="放大"]')!.click()
    await nextTick()
    expect(preview.textContent).toContain('120%')
    const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    window.dispatchEvent(escape)
    await nextTick()
    expect(escape.defaultPrevented).toBe(true)
    expect(root.querySelector('.memo-image-modal')).toBeNull()
    expect(root.querySelector('.memo-window')).not.toBeNull()
  })

  it('creates an untitled memo immediately and focuses its content', async () => {
    const focus = vi.spyOn(HTMLTextAreaElement.prototype, 'focus')
    const records = [memo()]
    const created = memo({
      id: 'memo-2',
      content: '',
      createdAt: '2026-07-20T12:46:00.000Z',
      updatedAt: '2026-07-20T12:46:00.000Z',
    })
    mocks.createMemo.mockImplementation(async () => {
      records.unshift(created)
      return created
    })
    const { root } = await mountWindow(records)

    root.querySelector<HTMLButtonElement>('.memo-add-button')!.click()
    await settle()

    expect(mocks.createMemo).toHaveBeenCalledOnce()
    expect(root.querySelector<HTMLInputElement>('.memo-title-input')!.value).toBe('')
    await vi.waitFor(() => expect(focus).toHaveBeenCalled())
    expect(root.querySelector('.memo-list-title')!.textContent).toBe('未命名备忘录')
  })

  it('restores the saved category and memo after remount, and falls back when the memo was deleted', async () => {
    const records = [memo(), memo({ id: 'memo-2', category: '工作', content: '第二条' }), memo({ id: 'memo-3', category: '工作', content: '第三条' })]
    mocks.listMemoCategories.mockResolvedValue(['工作'])
    const { root, store } = await mountWindow(records, { category: '工作', id: 'memo-3' })
    expect(root.querySelector('.memo-category-list .active')?.textContent).toBe('工作')
    expect(root.querySelector('.memo-list-item.active .memo-list-title')?.textContent).toBe('第三条')
    Array.from(root.querySelectorAll<HTMLButtonElement>('.memo-list-item')).find((item) => item.textContent?.includes('第二条'))!.click()
    await settle()
    expect(store.settings.memoLastSelectedId).toBe('memo-2')
    app!.unmount()
    app = null
    const reopened = await mountWindow(records, { category: store.settings.memoLastCategory, id: store.settings.memoLastSelectedId })
    expect(reopened.root.querySelector('.memo-list-item.active .memo-list-title')?.textContent).toBe('第二条')
    app!.unmount()
    app = null
    const missing = await mountWindow(records, { category: '工作', id: 'deleted' })
    expect(missing.store.settings.memoLastSelectedId).toBe('memo-3')
  })

  it('uses the live first line as the default title and starts the description at the second line', async () => {
    const { root } = await mountWindow([memo({ content: '# 第一行标题\n第二行 **摘要**\n第三行' })])
    expect(root.querySelector('.memo-list-title')?.textContent).toBe('第一行标题')
    expect(root.querySelector('.memo-list-description')?.textContent).toBe('第二行 摘要 第三行')
    expect(root.querySelector<HTMLInputElement>('.memo-title-input')!.placeholder).toBe('第一行标题')
    const content = root.querySelector<HTMLTextAreaElement>('.memo-content-input')!
    content.value = '修改后的第一行'
    content.dispatchEvent(new Event('input', { bubbles: true }))
    await settle()
    expect(root.querySelector('.memo-list-title')?.textContent).toBe('修改后的第一行')
    expect(root.querySelector('.memo-list-description')).toBeNull()
  })

  it('autosaves title and content after editing without changing createdAt', async () => {
    vi.useFakeTimers()
    const original = memo()
    mocks.updateMemo.mockImplementation(async (id: string, title: string, content: string, _category: string, attachments: string[]) => ({
      ...original,
      id,
      title,
      content,
      attachments,
      updatedAt: '2026-07-10T09:00:00.000Z',
    }))
    const { root } = await mountWindow([original])
    const title = root.querySelector<HTMLInputElement>('.memo-title-input')!
    const content = root.querySelector<HTMLTextAreaElement>('.memo-content-input')!

    title.value = '整理后的标题'
    title.dispatchEvent(new Event('input', { bubbles: true }))
    content.value = '整理后的正文'
    content.dispatchEvent(new Event('input', { bubbles: true }))
    await vi.advanceTimersByTimeAsync(400)
    await settle()

    expect(mocks.updateMemo).toHaveBeenLastCalledWith('memo-1', '整理后的标题', '整理后的正文', '', [])
    expect(original.createdAt).toBe('2026-07-10T08:57:00.000Z')
    expect(root.querySelector('.memo-metadata')!.textContent).toContain('已保存')
  })

  it('toggles preview mode and renders stored website links as clickable anchors', async () => {
    const { root } = await mountWindow([memo({
      content: '参考 https://github.com/XMhead/skills 里的技能',
    })])
    const toggle = root.querySelector<HTMLButtonElement>('.memo-preview-button')!
    expect(root.querySelector('.memo-content-input')).not.toBeNull()
    expect(root.querySelector('.memo-content-preview')).toBeNull()

    toggle.click()
    await settle()

    expect(root.querySelector('.memo-content-input')).toBeNull()
    const preview = root.querySelector<HTMLElement>('.memo-content-preview')!
    expect(preview).not.toBeNull()
    const anchor = preview.querySelector<HTMLAnchorElement>('a[href]')!
    expect(anchor).not.toBeNull()
    expect(anchor.textContent).toBe('https://github.com/XMhead/skills')
    expect(anchor.getAttribute('href')).toBe('https://github.com/XMhead/skills')
    expect(anchor.getAttribute('target')).toBe('_blank')

    toggle.click()
    await nextTick()
    expect(root.querySelector('.memo-content-input')).not.toBeNull()
    expect(root.querySelector('.memo-content-preview')).toBeNull()
  })

  it('adds multiple clipboard URLs as titled links on separate lines and autosaves them', async () => {
    mocks.fetchWebpageTitles.mockResolvedValue([
      { url: 'https://example.com/one', title: 'Example One' },
      { url: 'https://example.com/two', title: null },
    ])
    vi.stubGlobal('navigator', { clipboard: { readText: vi.fn().mockResolvedValue('https://example.com/one https://example.com/two') } })
    const { root } = await mountWindow([memo({ content: '已有内容' })])
    root.querySelector<HTMLButtonElement>('.memo-add-links-button')!.click()
    await settle()

    expect(mocks.fetchWebpageTitles).toHaveBeenCalledWith(['https://example.com/one', 'https://example.com/two'])
    expect(root.querySelector<HTMLTextAreaElement>('.memo-content-input')!.value).toBe(
      '已有内容\n[Example One](https://example.com/one)\n[https://example.com/two](https://example.com/two)',
    )
    await new Promise((resolve) => setTimeout(resolve, 450))
    await settle()
    expect(mocks.updateMemo).toHaveBeenLastCalledWith(
      'memo-1',
      '',
      '已有内容\n[Example One](https://example.com/one)\n[https://example.com/two](https://example.com/two)',
      '',
      [],
    )
  })

  it('renders inserted Markdown-style webpage links using their titles', async () => {
    const { root } = await mountWindow([memo({ content: '[Example One](https://example.com/one)' })])
    root.querySelector<HTMLButtonElement>('.memo-preview-button')!.click()
    await settle()
    const anchor = root.querySelector<HTMLAnchorElement>('.memo-content-preview a[href]')!
    expect(anchor.textContent).toBe('Example One')
    expect(anchor.getAttribute('href')).toBe('https://example.com/one')
  })

  it('renders Markdown structure in preview mode', async () => {
    const { root } = await mountWindow([memo({
      content: '# 标题\n\n- 第一项\n- **第二项**\n\n| 列 | 值 |\n| --- | --- |\n| a | 1 |\n\n```ts\nconst x = 1\n```',
    })])
    root.querySelector<HTMLButtonElement>('.memo-preview-button')!.click()
    await settle()
    const preview = root.querySelector<HTMLElement>('.memo-content-preview.markdown-body')!
    expect(preview.querySelector('h1')?.textContent).toBe('标题')
    expect(preview.querySelectorAll('ul > li')).toHaveLength(2)
    expect(preview.querySelector('li strong')?.textContent).toBe('第二项')
    expect(preview.querySelector('table td')?.textContent).toBe('a')
    expect(preview.querySelector('pre code')?.textContent).toContain('const x = 1')
  })

  it('escapes raw html in preview and trims trailing punctuation off links', async () => {
    const { root } = await mountWindow([memo({
      content: '<b>粗体</b> https://example.com/docs.',
    })])
    root.querySelector<HTMLButtonElement>('.memo-preview-button')!.click()
    await settle()
    const preview = root.querySelector<HTMLElement>('.memo-content-preview')!
    expect(preview.querySelector('b')).toBeNull()
    expect(preview.textContent).toContain('<b>粗体</b>')
    const anchor = preview.querySelector<HTMLAnchorElement>('a[href]')!
    expect(anchor.textContent).toBe('https://example.com/docs')
    expect(anchor.getAttribute('href')).toBe('https://example.com/docs')
  })

  it('uses terminal path matching and opens resolved files in the code preview', async () => {
    const path = 'D:/示例项目/示例服务端/plugins/skillshare/skills/blockbench/references/blockbench-search-models.md'
    const resolvedPath = path.replace(/\//g, '\\')
    mocks.resolveTerminalPath.mockImplementation(async (candidate: string) => (
      candidate === resolvedPath ? { path: resolvedPath, isFile: true } : null
    ))
    const { root, store } = await mountWindow([memo({ content: `参考 ${path} 继续处理` })])
    const openTerminalFileLink = vi.spyOn(store, 'openTerminalFileLink').mockResolvedValue(true)

    root.querySelector<HTMLButtonElement>('.memo-preview-button')!.click()
    await settle()
    const anchor = root.querySelector<HTMLAnchorElement>('.memo-content-preview a[data-terminal-link-index]')!
    expect(anchor.textContent).toBe(path)

    anchor.click()
    await settle()

    expect(mocks.resolveTerminalPath).toHaveBeenCalledWith(resolvedPath)
    expect(openTerminalFileLink).toHaveBeenCalledWith(resolvedPath)
  })

  it('opens a Markdown local link with its line and column', async () => {
    const path = 'D:/示例项目/Mod 源码/文件.kt'
    mocks.resolveTerminalPath.mockImplementation(async (candidate: string) => candidate === path ? { path, isFile: true } : null)
    const { root, store } = await mountWindow([memo({ content: '[代码](<' + path + ':28:3>)' })])
    const open = vi.spyOn(store, 'openTerminalFileLink').mockResolvedValue(true)
    root.querySelector<HTMLButtonElement>('.memo-preview-button')!.click()
    await settle()
    root.querySelector<HTMLAnchorElement>('.memo-content-preview a')!.click()
    await settle()
    expect(mocks.resolveTerminalPath).toHaveBeenCalledWith(path)
    expect(open).toHaveBeenCalledWith(path, 28, { column: 3 })
  })

  it('links inline-code paths with Chinese text and spaces while preserving fenced code', async () => {
    const absolute = 'D:/示例项目/Mod 源码/loading_background.png'
    const relative = 'docs/使用 说明.md'
    const resolvedAbsolute = absolute.replace(/\//g, '\\')
    const resolvedRelative = 'D:\\Demo Files\\docs\\使用 说明.md'
    mocks.resolveTerminalPath.mockImplementation(async (path: string) => (
      [resolvedAbsolute, resolvedRelative].includes(path) ? { path, isFile: true } : null
    ))
    const { root, store } = await mountWindow([memo({ content: `背景：\`${absolute}\`\n说明：\`${relative}\`\n\n\`\`\`text\n${absolute}\n\`\`\`` })])
    const openFile = vi.spyOn(store, 'openTerminalFileLink').mockResolvedValue(true)
    root.querySelector<HTMLButtonElement>('.memo-preview-button')!.click()
    await settle()
    const links = root.querySelectorAll<HTMLAnchorElement>('.memo-content-preview code a')
    expect([...links].map((link) => link.textContent)).toEqual([absolute, relative])
    expect(root.querySelector('.memo-content-preview pre a')).toBeNull()
    links[0]!.click()
    await settle()
    expect(openFile).toHaveBeenLastCalledWith(resolvedAbsolute)
    links[1]!.click()
    await settle()
    expect(openFile).toHaveBeenLastCalledWith(resolvedRelative)
  })

  it('coalesces drag events without rerendering notes and commits the final pointerup position', async () => {
    vi.stubGlobal('innerWidth', 1600)
    vi.stubGlobal('innerHeight', 1100)
    const { root, store } = await mountWindow(Array.from({ length: 100 }, (_, i) => memo({ id: `memo-${i}`, content: `标题 ${i}\n${'正文 '.repeat(1000)}` })))
    await settle()
    const element = root.querySelector<HTMLElement>('.memo-window')!
    const left = parseFloat(element.style.left)
    const top = parseFloat(element.style.top)
    const saveFrame = vi.spyOn(store, 'setMemoWindowFrame')
    const frames: FrameRequestCallback[] = []
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => { frames.push(callback); return frames.length })
    componentUpdates.mockClear()
    root.querySelector('.memo-titlebar')!.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientX: 600, clientY: 100 }))
    for (let i = 1; i <= 10; i++) {
      window.dispatchEvent(new MouseEvent('pointermove', { clientX: 600 - i * 10, clientY: 100 + i * 5 }))
      await nextTick()
    }
    expect(frames).toHaveLength(1)
    frames[0]!(0)
    expect(element.style.transform).toBe('translate3d(-100px, 50px, 0)')
    expect(element.style.left).toBe(`${left}px`)
    expect(componentUpdates).not.toHaveBeenCalled()
    expect(saveFrame).not.toHaveBeenCalled()
    window.dispatchEvent(new MouseEvent('pointerup', { clientX: 480, clientY: 160 }))
    await settle()
    expect(store.settings.memoWindowFrame.left).toBe(left - 120)
    expect(store.settings.memoWindowFrame.top).toBe(top + 60)
    expect(saveFrame).toHaveBeenCalledOnce()
    expect(element.style.transform).toBe('')
  })

  it.each(['n', 'e', 's', 'w', 'ne', 'nw', 'se', 'sw'])('commits %s resize on cancellation and ignores later moves', async (edge) => {
    vi.stubGlobal('innerWidth', 1600)
    vi.stubGlobal('innerHeight', 1100)
    const { root, store } = await mountWindow()
    const element = root.querySelector<HTMLElement>('.memo-window')!
    const initial = { left: parseFloat(element.style.left), top: parseFloat(element.style.top), width: parseFloat(element.style.width), height: parseFloat(element.style.height) }
    root.querySelector(`.memo-resize.is-${edge}`)!.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientX: 100, clientY: 100 }))
    window.dispatchEvent(new MouseEvent('pointermove', { clientX: 120, clientY: 120 }))
    window.dispatchEvent(new Event('pointercancel'))
    await settle()
    expect(store.settings.memoWindowFrame).toEqual({
      left: initial.left + (edge.includes('w') ? 20 : 0), top: initial.top + (edge.includes('n') ? 20 : 0),
      width: initial.width + (edge.includes('e') ? 20 : edge.includes('w') ? -20 : 0),
      height: initial.height + (edge.includes('s') ? 20 : edge.includes('n') ? -20 : 0),
    })
    const committed = { ...store.settings.memoWindowFrame }
    window.dispatchEvent(new MouseEvent('pointermove', { clientX: 400, clientY: 400 }))
    await settle()
    expect(store.settings.memoWindowFrame).toEqual(committed)
  })

  it('queries an inclusive local date range with an exclusive next-day boundary', async () => {
    vi.useFakeTimers()
    const { root } = await mountWindow()
    root.querySelector<HTMLButtonElement>('.memo-date-button')!.click()
    await nextTick()
    const [from, to] = Array.from(root.querySelectorAll<HTMLInputElement>('.memo-date-menu input'))

    from.value = '2026-07-10'
    from.dispatchEvent(new Event('input', { bubbles: true }))
    to.value = '2026-07-20'
    to.dispatchEvent(new Event('input', { bubbles: true }))
    await vi.advanceTimersByTimeAsync(220)
    await settle()

    expect(mocks.listMemos).toHaveBeenLastCalledWith({
      order: { byUpdated: false, pinnedIds: [] },
      text: undefined,
      createdFrom: new Date(2026, 6, 10).toISOString(),
      createdBefore: new Date(2026, 6, 21).toISOString(),
    })
  })

  it('applies a calendar quick filter for the previous seven days', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 6, 20, 12, 0, 0))
    const { root } = await mountWindow()
    root.querySelector<HTMLButtonElement>('.memo-date-button')!.click()
    await nextTick()
    root.querySelector<HTMLButtonElement>('.memo-date-quick-filters button')!.click()
    await vi.advanceTimersByTimeAsync(220)
    await settle()

    expect(mocks.listMemos).toHaveBeenLastCalledWith({
      order: { byUpdated: false, pinnedIds: [] },
      text: undefined,
      createdFrom: new Date(2026, 6, 14).toISOString(),
      createdBefore: new Date(2026, 6, 21).toISOString(),
    })
    expect(root.querySelector('.memo-date-menu')).toBeNull()
  })

  it('persists a dragged frame and deletes the selected memo directly', async () => {
    const { root, store, records } = await mountWindow()
    mocks.deleteMemo.mockImplementation(async (id) => { records.splice(records.findIndex((note) => note.id === id), 1) })
    const titlebar = root.querySelector<HTMLElement>('.memo-titlebar')!
    const memoWindow = root.querySelector<HTMLElement>('.memo-window')!
    const initialLeft = parseFloat(memoWindow.style.left)
    const initialTop = parseFloat(memoWindow.style.top)
    titlebar.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientX: 100, clientY: 100 }))
    window.dispatchEvent(new MouseEvent('pointermove', { clientX: 160, clientY: 150 }))
    window.dispatchEvent(new MouseEvent('pointerup', { clientX: 160, clientY: 150 }))
    await settle()

    expect(store.settings.memoWindowFrame.left).toBe(Math.min(initialLeft + 60, window.innerWidth - parseFloat(memoWindow.style.width)))
    expect(store.settings.memoWindowFrame.top).toBe(Math.min(initialTop + 50, window.innerHeight - 22 - parseFloat(memoWindow.style.height)))
    expect(mocks.saveSettings).toHaveBeenCalled()

    root.querySelector<HTMLButtonElement>('.memo-editor-actions button[title="删除备忘录"]')!.click()
    await settle()
    expect(window.confirm).not.toHaveBeenCalled()
    expect(mocks.deleteMemo).toHaveBeenCalledWith('memo-1')
    expect(root.querySelectorAll('.memo-list-item')).toHaveLength(0)
  })
})
