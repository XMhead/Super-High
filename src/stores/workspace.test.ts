import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { CliNativeConversationSummary, DirectoryListing, EditorTab, PlanProposal, Workspace } from '@/types'
import { useWorkspaceStore } from '@/stores/workspace'
import { readTerminalDraft, removeTerminalDraft } from '@/lib/terminalDraftStorage'
import { confirmCliMessages, forgetCliDelivery, pendingCliMessages } from '@/lib/cliChatDelivery'
import { backend } from '@/lib/tauri'
import { CODEX_CLEAR_DRAFT_INPUT } from '@/lib/terminalMenu'

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  listen: vi.fn(async (_event: string, _handler: (event: { payload: unknown }) => void) => vi.fn()),
  isTauri: vi.fn(),
  onTerminalExit: vi.fn(async (_handler: (event: { sessionId: string; exitCode: number | null }) => void) => vi.fn()),
  searchProjectFiles: vi.fn(),
  cancelProjectSearch: vi.fn(async () => undefined),
  takeStartupOpenTarget: vi.fn(),
  getSettings: vi.fn(),
  writeFile: vi.fn(),
  pickSaveFilePath: vi.fn(async (_path: string): Promise<string | null> => null),
  writeEditorFile: vi.fn(async (_path: string, _content: string, _encoding: string): Promise<void> => undefined),
  createDirectory: vi.fn(),
  deletePath: vi.fn(),
  listDirectory: vi.fn(),
  closeTerminal: vi.fn(),
  restoreAgentSessions: vi.fn(async () => []),
  getProjectStartupConfig: vi.fn(async () => null),
  closeTerminalSessionsForWorkspace: vi.fn(),
  writeTerminalInput: vi.fn(),
  getTerminalBuffer: vi.fn(),
  readCliChatUi: vi.fn(),
  readTerminalChatPage: vi.fn(),
  listLiveTerminalSessionIds: vi.fn(),
  syncWorkspaceWatchRoots: vi.fn(),
  syncWorkspaceWatchTargets: vi.fn(),
  openProject: vi.fn(),
  openPath: vi.fn(),
  readFile: vi.fn(),
  readEditorFile: vi.fn(async (path: string, encoding?: string) => ({ content: await mocks.readFile(path), encoding: encoding ?? 'utf-8' })),
  isFile: vi.fn(),
  readMediaAsDataUrl: vi.fn(),
  readImageAsDataUrl: vi.fn(),
  readOfficeFileBase64: vi.fn(),
  saveSettings: vi.fn(),
  listRecentProjects: vi.fn(),
  createTerminalSession: vi.fn(),
  createProjectStartupTerminalSession: vi.fn(),
  startProjectServices: vi.fn(),
  startMinecraftClient: vi.fn(),
  stopMinecraftClient: vi.fn(),
  listWorkspaceCliConversations: vi.fn(),
  readWorkspaceCliConversation: vi.fn(),
  resumeCliConversation: vi.fn(),
  loadCliHistory: vi.fn(),
  refreshCliHistory: vi.fn(),
  recordCliHistoryMessage: vi.fn(),
  getMinecraftClientConfig: vi.fn(),
  updateMobileHostConfig: vi.fn(),
}))

vi.mock('@tauri-apps/api/event', () => ({ listen: mocks.listen }))
vi.mock('@tauri-apps/api/core', () => ({ invoke: mocks.invoke }))

vi.mock('@/lib/monaco', () => ({
  getMonaco: vi.fn(),
}))

vi.mock('@/lib/tauri', () => ({
  backend: {
    searchProjectFiles: mocks.searchProjectFiles,
    cancelProjectSearch: mocks.cancelProjectSearch,
    takeStartupOpenTarget: mocks.takeStartupOpenTarget,
    getSettings: mocks.getSettings,
    writeFile: mocks.writeFile,
    pickSaveFilePath: mocks.pickSaveFilePath,
    writeEditorFile: mocks.writeEditorFile,
    createDirectory: mocks.createDirectory,
    deletePath: mocks.deletePath,
    listDirectory: mocks.listDirectory,
    closeTerminal: mocks.closeTerminal,
    restoreAgentSessions: mocks.restoreAgentSessions,
    getProjectStartupConfig: mocks.getProjectStartupConfig,
    closeTerminalSessionsForWorkspace: mocks.closeTerminalSessionsForWorkspace,
    writeTerminalInput: mocks.writeTerminalInput,
    getTerminalBuffer: mocks.getTerminalBuffer,
    readCliChatUi: mocks.readCliChatUi,
    readTerminalChatPage: mocks.readTerminalChatPage,
    listLiveTerminalSessionIds: mocks.listLiveTerminalSessionIds,
    syncWorkspaceWatchRoots: mocks.syncWorkspaceWatchRoots,
    syncWorkspaceWatchTargets: mocks.syncWorkspaceWatchTargets,
    openProject: mocks.openProject,
    openPath: mocks.openPath,
    readFile: mocks.readFile,
    readEditorFile: mocks.readEditorFile,
    isFile: mocks.isFile,
    readMediaAsDataUrl: mocks.readMediaAsDataUrl,
    readImageAsDataUrl: mocks.readImageAsDataUrl,
    readOfficeFileBase64: mocks.readOfficeFileBase64,
    saveSettings: mocks.saveSettings,
    listRecentProjects: mocks.listRecentProjects,
    createTerminalSession: mocks.createTerminalSession,
    createProjectStartupTerminalSession: mocks.createProjectStartupTerminalSession,
    startProjectServices: mocks.startProjectServices,
    startMinecraftClient: mocks.startMinecraftClient,
    stopMinecraftClient: mocks.stopMinecraftClient,
    listWorkspaceCliConversations: mocks.listWorkspaceCliConversations,
    readWorkspaceCliConversation: mocks.readWorkspaceCliConversation,
    resumeCliConversation: mocks.resumeCliConversation,
    loadCliHistory: mocks.loadCliHistory,
    refreshCliHistory: mocks.refreshCliHistory,
    recordCliHistoryMessage: mocks.recordCliHistoryMessage,
    getMinecraftClientConfig: mocks.getMinecraftClientConfig,
    updateMobileHostConfig: mocks.updateMobileHostConfig,
  },
  isTauri: mocks.isTauri,
  onTerminalExit: mocks.onTerminalExit,
  onTerminalOutput: vi.fn(async () => vi.fn()),
  onWorkspaceFilesChanged: vi.fn(async () => vi.fn()),
  onGlobalPluginFilesChanged: vi.fn(async () => vi.fn()),
  onProjectServiceStatus: vi.fn(async () => vi.fn()),
}))

describe('persistent Agent session restoration', () => {
  it('restores an Agent draft without duplicating the session', async () => {
    setActivePinia(createPinia())
    const store = useWorkspaceStore()
    store.setTerminalDraft('reconnected-draft', '重启后继续编辑')
    mocks.isTauri.mockReturnValue(true)
    store.workspace = workspace('D:/Project')
    mocks.restoreAgentSessions.mockResolvedValue([{ id: 'reconnected-draft', title: 'Codex', providerKind: 'codex', cwd: 'D:/Project', readOnly: false }] as any)
    await store.restoreWorkspaceSessions('D:/Project')
    await store.restoreWorkspaceSessions('D:/Project')
    expect(store.terminalSessions).toHaveLength(1)
    expect(store.activeCliSessionId).toBe('reconnected-draft')
    expect(store.terminalDrafts['reconnected-draft']).toBe('重启后继续编辑')
    removeTerminalDraft('reconnected-draft')
  })
})

describe('mobile Host token updates', () => {
  it('publishes only the token accepted by the running Host and preserves the previous token on failure', async () => {
    setActivePinia(createPinia())
    mocks.isTauri.mockReturnValue(true)
    const store = useWorkspaceStore()
    store.mobileHostConfig = { port: 10320, token: 'old-token' }
    store.settings.mobileHost = { ...store.mobileHostConfig }
    mocks.updateMobileHostConfig.mockResolvedValue({ running: true, port: 10320, token: 'new-token', urls: [] })
    await store.updateMobileHostConfig({ token: 'new-token' })
    expect(mocks.updateMobileHostConfig).toHaveBeenCalledWith({ port: 10320, token: 'new-token' })
    expect(store.mobileHostStatus?.token).toBe('new-token')
    expect(store.settings.mobileHost.token).toBe('new-token')
    mocks.updateMobileHostConfig.mockRejectedValueOnce(new Error('Host refused'))
    await store.updateMobileHostConfig({ token: 'failed-token' })
    expect(store.mobileHostConfig.token).toBe('new-token')
    expect(store.mobileHostStatus?.token).toBe('new-token')
    vi.restoreAllMocks()
  })
})

describe('project editor configuration binding', () => {
  it('keeps the page during tree selection and saved-content sync, but permits explicit code navigation', async () => {
    setActivePinia(createPinia())
    const store = useWorkspaceStore()
    const origin = 'D:/Project/.superhigh/editor/items.html'
    const first = 'D:/Project/Items/a.yml'
    const second = 'D:/Project/Items/b.yml'
    const outside = 'D:/Project/other.yml'
    store.workspace = { rootPath: 'D:/Project' } as Workspace
    store.tabs = [origin, first, second, outside].map((path, index) => ({
      id: String(index), path, name: path.split('/').at(-1)!, content: index === 1 ? 'draft: true' : 'saved: true',
      contentType: 'text', language: 'yaml', isDirty: index === 1,
    }))
    store.activeTabId = '0'
    vi.spyOn(store, 'recordFileOpen').mockImplementation(() => undefined)
    vi.spyOn(store, 'revealPathInExplorer').mockResolvedValue(undefined as any)
    vi.spyOn(store, 'saveSettings').mockResolvedValue(undefined as any)
    expect(await store.bindScopedCodePreview(first, 'D:/Project/Items', origin)).toBe(true)
    expect(store.activeTabId).toBe('0')
    expect(store.tabs[1]!.content).toBe('draft: true')
    expect(await store.openFile(second, { bindToActiveEditor: true })).toBe(true)
    expect(store.activeTabId).toBe('0')
    expect(store.projectEditorBindings[origin.toLowerCase()]?.path).toBe(second)
    expect(store.setScopedCodePreviewContent(second, 'updated: true', { isDirty: false, keepActiveTab: true })).toBe(true)
    expect(store.activeTabId).toBe('0')
    expect(store.tabs[2]!.lastKnownDiskContent).toBe('updated: true')
    expect(await store.openScopedCodePreview(second, 'D:/Project/Items', { originPath: origin })).toBe(true)
    expect(store.activeTabId).toBe('2')
    store.activeTabId = '0'
    expect(await store.openFile(outside, { bindToActiveEditor: true })).toBe(true)
    expect(store.activeTabId).toBe('3')
    expect(await store.bindScopedCodePreview(outside, 'D:/Project/Items', origin)).toBe(false)
    vi.restoreAllMocks()
  })
})

describe('file search preferences', () => {
  it('persists workspace counts and sorting without counting tab focus or encoding reload', async () => {
    setActivePinia(createPinia())
    mocks.isTauri.mockReturnValue(false)
    mocks.readFile.mockResolvedValue('content')
    mocks.saveSettings.mockImplementation(async (settings) => settings)
    const store = useWorkspaceStore()
    store.workspace = { id: 'one', name: 'One', displayName: 'One', rootPath: 'D:/One', openedAt: '' }
    await store.openFile('D:/One/file.txt', { revealInExplorer: false, skipWorkspaceWatchSync: true })
    store.activeTabId = store.tabs[0].id
    expect(store.fileOpenCount('d:/one/file.txt')).toBe(1)
    await store.openFile('D:/One/file.txt', { revealInExplorer: false, skipWorkspaceWatchSync: true })
    await store.openFile('D:/One/file.txt', { recordOpen: false, verifyExistingFile: true, revealInExplorer: false, skipWorkspaceWatchSync: true })
    expect(store.fileOpenCount('D:/One/file.txt')).toBe(2)
    await store.setSearchSortMode('mostOpened')
    const saved = mocks.saveSettings.mock.calls.at(-1)![0]
    mocks.getSettings.mockResolvedValue(saved)
    setActivePinia(createPinia())
    const restored = useWorkspaceStore()
    await restored.loadSettings()
    restored.workspace = store.workspace
    expect(restored.settings.searchSortMode).toBe('mostOpened')
    expect(restored.fileOpenCount('D:/One/file.txt')).toBe(2)
    restored.workspace = { ...store.workspace, rootPath: 'D:/Two' }
    expect(restored.fileOpenCount('D:/One/file.txt')).toBe(0)
  })
})

describe('terminal file navigation', () => {
  it('opens chat diffs in the existing tab, preserves dirty text and explicitly expands the preview', async () => {
    setActivePinia(createPinia())
    const store = useWorkspaceStore()
    const reveal = vi.spyOn(store, 'revealPathInExplorer').mockResolvedValue()
    const events = vi.fn()
    window.addEventListener('superhigh:chat-preview', events)
    store.tabs = [{ id: 'dirty', path: 'D:/Demo/a.ts', name: 'a.ts', content: 'unsaved', contentType: 'text', language: 'typescript', isDirty: true }]
    mocks.invoke.mockResolvedValue({ oldText: 'old', newText: 'disk', canUndo: true, reason: '' })
    try {
      await store.openChatChangePreview('D:/Demo/a.ts', 'D:/Demo', [])
      expect(store.tabs).toHaveLength(1)
      expect(store.activeTab?.changePreview).toMatchObject({ showingDiff: true, loading: false, oldText: 'old', newText: 'disk' })
      expect(store.activeTab?.content).toBe('unsaved')
      expect(store.activeTab?.isDirty).toBe(true)
      expect(events).toHaveBeenCalledTimes(1)
      mocks.readFile.mockResolvedValue('disk')
      expect(await store.openTerminalFileLink('D:/Demo/a.ts', undefined, { preserveChangePreview: true })).toBe(true)
      expect(store.activeTab?.changePreview?.showingDiff).toBe(false)
      expect(store.activeTab?.content).toBe('unsaved')
      expect(events).toHaveBeenCalledTimes(2)
      expect(await store.openTerminalFileLink('D:/Demo/a.ts')).toBe(true)
      expect(store.activeTab?.changePreview).toBeUndefined()
    } finally {
      window.removeEventListener('superhigh:chat-preview', events)
      reveal.mockRestore()
    }
  })

  it('opens changed IUI files in the rendered preview and clears diff state on normal file opens', async () => {
    setActivePinia(createPinia())
    const store = useWorkspaceStore()
    const reveal = vi.spyOn(store, 'revealPathInExplorer').mockResolvedValue()
    mocks.readFile.mockResolvedValue('root = Text("界面")')
    mocks.invoke.mockResolvedValue({ oldText: '', newText: 'root = Text("界面")', canUndo: true, reason: '' })
    try {
      await store.openChatChangePreview('D:/Demo/page.shui', 'D:/Demo', [])
      expect(store.activeTab?.content).toBe('root = Text("界面")')
      expect(store.activeTab?.contentType).toBe('text')
      expect(store.activeTab?.changePreview).toMatchObject({ showingDiff: false, sourceOnly: false })
      store.activeTab!.changePreview!.showingDiff = true
      await store.openFile('D:/Demo/page.shui', { revealInExplorer: false })
      expect(store.activeTab?.changePreview).toBeUndefined()
    } finally { reveal.mockRestore() }
  })

  it('ignores superseded diff reads and does not reactivate a closed tab', async () => {
    setActivePinia(createPinia())
    const store = useWorkspaceStore()
    let finish!: (result: object) => void
    mocks.invoke.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    const first = store.openChatChangePreview('D:/Demo/a.ts', 'D:/Demo', [])
    mocks.invoke.mockResolvedValueOnce({ oldText: 'latest old', newText: 'latest new', canUndo: true, reason: '' })
    await store.openChatChangePreview('D:/Demo/a.ts', 'D:/Demo', [])
    finish({ oldText: 'stale', newText: 'stale', canUndo: true, reason: '' }); await first
    expect(store.activeTab?.changePreview?.newText).toBe('latest new')
    mocks.invoke.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    const pending = store.openChatChangePreview('D:/Demo/missing.ts', 'D:/Demo', [])
    store.closeTab(store.activeTabId!)
    finish({ oldText: '', newText: '', canUndo: false, reason: 'missing' }); await pending
    expect(store.tabs).toHaveLength(1)
    expect(store.activeTab?.path).toBe('D:/Demo/a.ts')
  })

  it('keeps unavailable or failed diffs read-only and lets the user open the source', async () => {
    setActivePinia(createPinia())
    const store = useWorkspaceStore()
    mocks.invoke.mockResolvedValueOnce({ oldText: '', newText: 'now', canUndo: false, reason: '记录不完整' })
    await store.openChatChangePreview('D:/Demo/missing.ts', 'D:/Demo', [])
    expect(store.activeTab?.contentType).toBe('unsupported')
    expect(store.activeTab?.changePreview?.reason).toBe('记录不完整')
    mocks.invoke.mockRejectedValueOnce(new Error('read failed'))
    await store.openChatChangePreview('D:/Demo/missing.ts', 'D:/Demo', [])
    expect(store.activeTab?.changePreview).toMatchObject({ loading: false, error: 'read failed' })
  })

  it('opens the file and reveals its line while explorer expansion is still pending', async () => {
    setActivePinia(createPinia())
    vi.useFakeTimers()
    mocks.isTauri.mockReturnValue(false)
    mocks.readFile.mockResolvedValue('one\ntwo\nthree')
    mocks.saveSettings.mockImplementation(async (settings) => settings)
    const store = useWorkspaceStore()
    store.workspace = { id: 'demo', name: 'Demo', displayName: 'Demo', rootPath: 'D:/Demo', openedAt: '' }
    let finishReveal!: () => void
    const expansion = new Promise<void>((resolve) => { finishReveal = resolve })
    const reveal = vi.spyOn(store, 'revealPathInExplorer').mockReturnValue(expansion)
    const positions: unknown[] = []
    const onPosition = (event: Event) => positions.push((event as CustomEvent).detail)
    window.addEventListener('superhigh:reveal-editor-position', onPosition)
    try {
      expect(await store.openTerminalFileLink('D:/Demo/dir/file.txt', 3)).toBe(true)
      expect(store.activeTab?.content).toBe('one\ntwo\nthree')
      vi.advanceTimersByTime(100)
      expect(positions).toEqual([{ path: 'D:/Demo/dir/file.txt', lineNumber: 3, column: 1 }])
      await store.openTerminalFileLink('D:/Demo/dir/file.txt', 2, { column: 3, endLineNumber: 3, endColumn: 4 })
      vi.advanceTimersByTime(100)
      expect(positions.at(-1)).toEqual({ path: 'D:/Demo/dir/file.txt', lineNumber: 2, column: 3, endLineNumber: 3, endColumn: 4 })
    } finally {
      finishReveal()
      window.removeEventListener('superhigh:reveal-editor-position', onPosition)
      reveal.mockRestore()
      vi.useRealTimers()
    }
  })
})

describe('mobile-created terminal selection', () => {
  it('routes a phone session to an unopened workspace without moving desktop focus', async () => {
    setActivePinia(createPinia())
    mocks.isTauri.mockReturnValue(true)
    mocks.listen.mockClear()
    mocks.listLiveTerminalSessionIds.mockResolvedValue(['phone'])
    const store = useWorkspaceStore()
    store.workspace = workspace('D:/desktop')
    const session = { id: 'phone', title: 'Claude', cwd: 'D:/phone', providerKind: 'claude' }
    store.bindBackendEvents()
    const handler = mocks.listen.mock.calls.find(([name]) => name === 'mobile-session-created')![1]
    handler({ payload: session })
    handler({ payload: session })
    expect(store.workspace?.rootPath).toBe('D:/desktop')
    expect(store.openWorkspacePaths).not.toContain('D:/phone')
    expect(store.terminalSessions).toEqual([])
    const target = store.terminalStateTargetForSession('phone')!
    expect(target.current).toBe(false)
    expect(target.rootPath).toBe('D:/phone')
    target.state.terminalConversationReplyPending.phone = true
    store.restoreWorkspaceScopedState(workspace('D:/phone'))
    expect(store.terminalSessions).toEqual([session])
    expect(store.terminalConversationReplyPending.phone).toBe(true)
    expect(store.mobileSessionStates.phone).toBeUndefined()
    store.unbindBackendEvents()
  })

  it('selects the new CLI session on desktop without duplicating replayed events', () => {
    setActivePinia(createPinia())
    mocks.isTauri.mockReturnValue(true)
    mocks.listen.mockClear()
    const store = useWorkspaceStore()
    mocks.listLiveTerminalSessionIds.mockResolvedValue(['fourth', 'fifth'])
    store.workspace = workspace('D:/project')
    const fourth = { id: 'fourth', title: 'Codex', cwd: 'D:/project', providerKind: 'codex' }
    const fifth = { ...fourth, id: 'fifth' }
    store.terminalSessions = [fourth]
    store.setActiveTerminalSession(fourth.id)
    store.bindBackendEvents()
    const handler = mocks.listen.mock.calls.find(([name]) => name === 'mobile-terminal-created')![1]
    handler({ payload: fifth })
    expect(store.activeCliSessionId).toBe('fifth')
    expect(store.activeTerminalSessionId).toBe('fifth')
    expect(store.terminalDrafts.fifth).toBe('')
    store.setActiveTerminalSession(fourth.id)
    handler({ payload: fifth })
    expect(store.terminalSessions).toHaveLength(2)
    expect(store.activeCliSessionId).toBe('fourth')
    store.unbindBackendEvents()
  })
})

function workspace(rootPath: string): Workspace {
  return {
    id: rootPath,
    name: rootPath.split('/').pop() ?? rootPath,
    displayName: rootPath.split('/').pop() ?? rootPath,
    rootPath,
    openedAt: '2026-05-09T00:00:00Z',
  }
}

function textTab(id: string, path: string, isDirty: boolean, content = `${id} content`): EditorTab {
  return {
    id,
    path,
    name: path.split('/').pop() ?? path,
    content,
    contentType: 'text',
    language: 'plaintext',
    isDirty,
  }
}

function planProposal(sessionId: string, decisions: PlanProposal['decisions'] = [
  { key: 'step-1', title: 'Step 1', question: 'Proceed?', yesText: 'do it', noText: 'skip this', recommendation: 'do it', choice: 'pending' },
]): PlanProposal {
  return {
    id: 'plan-sample',
    sessionId,
    decisions,
    createdAt: '2026-05-09T00:00:00Z',
  }
}

async function flushPromises() {
  for (let index = 0; index < 10; index += 1) {
    await Promise.resolve()
  }
}

function scopedState(rootPath: string) {
  return {
    workspace: workspace(rootPath),
    directoryCache: {},
    expandedPaths: [],
    loadingDirectories: [],
    tabs: [],
    activeTabId: null,
    searchQuery: '',
    searchResults: null,
    searchOpen: false,
    searchLoading: false,
    terminalSessions: [],
    activeTerminalSessionId: null,
    activeCliSessionId: null,
    terminalDrafts: {},
    terminalConversation: {},
    activeWorkspaceSurface: 'project' as const,
  }
}

describe('startup media mode', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    mocks.isTauri.mockReset()
    mocks.takeStartupOpenTarget.mockReset()
    mocks.getSettings.mockReset()
    mocks.listRecentProjects.mockReset()
    mocks.openProject.mockReset()
    mocks.loadCliHistory.mockReset()
    mocks.refreshCliHistory.mockReset()
    mocks.recordCliHistoryMessage.mockReset()
    mocks.isTauri.mockReturnValue(true)
    mocks.loadCliHistory.mockResolvedValue({
      messages: [],
      paths: [],
      scannedFiles: 0,
      indexedFiles: 0,
      indexedMessages: 0,
    })
    mocks.refreshCliHistory.mockResolvedValue({
      messages: [],
      paths: [],
      scannedFiles: 0,
      indexedFiles: 0,
      indexedMessages: 0,
    })
    mocks.recordCliHistoryMessage.mockResolvedValue(undefined)
    mocks.takeStartupOpenTarget.mockResolvedValue({
      workspacePath: 'D:/Media',
      filePath: 'D:/Media/ICON.PNG',
    })
    mocks.getSettings.mockResolvedValue({})
  })

  it('opens media directly without restoring workspace state', async () => {
    const store = useWorkspaceStore()

    await store.initialize()

    expect(store.startupMediaPath).toBe('D:/Media/ICON.PNG')
    expect(store.initialized).toBe(true)
    expect(store.workspace).toBeNull()
    expect(mocks.getSettings).toHaveBeenCalledOnce()
    expect(mocks.listRecentProjects).not.toHaveBeenCalled()
    expect(mocks.openProject).not.toHaveBeenCalled()
  })

  it('keeps ordinary startup files in the existing workspace flow', async () => {
    mocks.takeStartupOpenTarget.mockResolvedValue({
      workspacePath: 'D:/Project',
      filePath: 'D:/Project/notes.txt',
    })
    mocks.listRecentProjects.mockResolvedValue([])
    const store = useWorkspaceStore()
    const openProject = vi.spyOn(store, 'openProject').mockResolvedValue(true)
    vi.spyOn(store, 'refreshStartupMetadataInBackground').mockImplementation(() => undefined)

    await store.initialize()

    expect(store.startupMediaPath).toBeNull()
    expect(openProject).toHaveBeenCalledWith('D:/Project', { silent: true })
  })

  it.each(['doc', 'docx', 'pdf'])('shows associated %s files in the code preview', async (extension) => {
    mocks.takeStartupOpenTarget.mockResolvedValue({ workspacePath: 'E:/', filePath: `E:/document.${extension}` })
    mocks.getSettings.mockResolvedValue({ multiTerminalMode: true })
    mocks.listRecentProjects.mockResolvedValue([])
    const store = useWorkspaceStore()
    vi.spyOn(store, 'openProject').mockResolvedValue(true)
    const openFile = vi.spyOn(store, 'openFile').mockResolvedValue(true)
    vi.spyOn(store, 'refreshStartupMetadataInBackground').mockImplementation(() => undefined)
    await store.initialize()
    expect(openFile).toHaveBeenCalledWith(`E:/document.${extension}`)
    expect(store.settings).toMatchObject({ multiTerminalMode: false })
    expect(store.activeWorkspaceSurface).toBe('project')
  })
})

describe('workspace dirty tab handling', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    mocks.isTauri.mockReset()
    mocks.takeStartupOpenTarget.mockReset()
    mocks.getSettings.mockReset()
    mocks.writeFile.mockReset()
    mocks.writeEditorFile.mockReset()
    mocks.createDirectory.mockReset()
    mocks.deletePath.mockReset()
    mocks.listDirectory.mockReset()
    mocks.closeTerminal.mockReset()
    mocks.closeTerminalSessionsForWorkspace.mockReset()
    mocks.writeTerminalInput.mockReset()
    mocks.getTerminalBuffer.mockReset()
    mocks.listLiveTerminalSessionIds.mockReset()
    mocks.syncWorkspaceWatchRoots.mockReset()
    mocks.syncWorkspaceWatchTargets.mockReset()
    mocks.openProject.mockReset()
    mocks.openPath.mockReset()
    mocks.readFile.mockReset()
    mocks.readEditorFile.mockReset()
    mocks.readImageAsDataUrl.mockReset()
    mocks.saveSettings.mockReset()
    mocks.listRecentProjects.mockReset()
    mocks.createTerminalSession.mockReset()
    mocks.listWorkspaceCliConversations.mockReset()
    mocks.readWorkspaceCliConversation.mockReset()
    mocks.resumeCliConversation.mockReset()
    mocks.loadCliHistory.mockReset()
    mocks.refreshCliHistory.mockReset()
    mocks.recordCliHistoryMessage.mockReset()
    mocks.isTauri.mockReturnValue(false)
    mocks.loadCliHistory.mockResolvedValue({
      messages: [],
      paths: [],
      scannedFiles: 0,
      indexedFiles: 0,
      indexedMessages: 0,
    })
    mocks.refreshCliHistory.mockResolvedValue({
      messages: [],
      paths: [],
      scannedFiles: 0,
      indexedFiles: 0,
      indexedMessages: 0,
    })
    mocks.recordCliHistoryMessage.mockResolvedValue(undefined)
    mocks.getSettings.mockResolvedValue({})
    mocks.writeFile.mockResolvedValue(undefined)
    mocks.writeEditorFile.mockResolvedValue(undefined)
    mocks.createDirectory.mockResolvedValue(undefined)
    mocks.deletePath.mockResolvedValue(undefined)
    mocks.listDirectory.mockImplementation(async (path: string) => ({ path, entries: [] }))
    mocks.closeTerminal.mockResolvedValue(undefined)
    mocks.closeTerminalSessionsForWorkspace.mockResolvedValue(undefined)
    mocks.writeTerminalInput.mockResolvedValue(undefined)
    mocks.getTerminalBuffer.mockResolvedValue({ buffer: '', startByte: 0, endByte: 0 })
    mocks.listLiveTerminalSessionIds.mockResolvedValue(['session-1', 'resumed-session-1'])
    mocks.syncWorkspaceWatchRoots.mockResolvedValue(undefined)
    mocks.syncWorkspaceWatchTargets.mockResolvedValue(undefined)
    mocks.openProject.mockImplementation(async (path: string) => workspace(path))
    mocks.openPath.mockResolvedValue(undefined)
    mocks.readFile.mockResolvedValue('file content')
    mocks.readEditorFile.mockImplementation(async (path: string, encoding?: string) => ({ content: await mocks.readFile(path), encoding: encoding ?? 'utf-8' }))
    mocks.readImageAsDataUrl.mockResolvedValue('data:image/png;base64,AA==')
    mocks.saveSettings.mockImplementation(async (settings) => settings)
    mocks.listRecentProjects.mockResolvedValue([])
    mocks.createTerminalSession.mockResolvedValue({
      id: 'session-1',
      title: 'Codex CLI',
      providerKind: 'codex',
      cwd: 'D:/One',
    })
    mocks.listWorkspaceCliConversations.mockResolvedValue([])
    mocks.readWorkspaceCliConversation.mockResolvedValue(null)
    mocks.resumeCliConversation.mockResolvedValue({
      id: 'resumed-session-1',
      title: 'Codex CLI',
      providerKind: 'codex',
      cwd: 'D:/One',
    })
  })

  it('counts dirty text tabs in current workspace and inactive snapshots', () => {
    const store = useWorkspaceStore()
    store.workspace = workspace('D:/One')
    store.tabs = [
      textTab('current-dirty', 'D:/One/a.txt', true),
      { ...textTab('current-clean', 'D:/One/b.txt', false), isDirty: false },
      { ...textTab('image-dirty', 'D:/One/c.png', true), contentType: 'image' },
    ]
    store.workspaceSnapshots = {
      'd:/one': {
        workspace: workspace('D:/One'),
        directoryCache: {},
        expandedPaths: [],
        loadingDirectories: [],
        tabs: [textTab('stale-current-snapshot', 'D:/One/stale.txt', true)],
        activeTabId: null,
        searchQuery: '',
        searchResults: null,
        searchOpen: false,
        searchLoading: false,
        terminalSessions: [],
        activeTerminalSessionId: null,
        activeCliSessionId: null,
        activeWorkspaceSurface: 'project',
      },
      'd:/two': {
        workspace: workspace('D:/Two'),
        directoryCache: {},
        expandedPaths: [],
        loadingDirectories: [],
        tabs: [textTab('snapshot-dirty', 'D:/Two/a.txt', true)],
        activeTabId: null,
        searchQuery: '',
        searchResults: null,
        searchOpen: false,
        searchLoading: false,
        terminalSessions: [],
        activeTerminalSessionId: null,
        activeCliSessionId: null,
        activeWorkspaceSurface: 'project',
      },
    }

    expect(store.hasDirtyTextTabs).toBe(true)
    expect(store.dirtyTextTabs.map((ref) => ref.tab.id)).toEqual(['current-dirty', 'snapshot-dirty'])
  })


  it('defaults the project layout mode when loading older settings', async () => {
    const store = useWorkspaceStore()
    mocks.getSettings.mockResolvedValue({
      themeId: 'dark',
      panelLayout: { previewWidth: 520 },
    })

    await store.loadSettings()

    expect(store.settings.projectLayoutMode).toBe('default')
  })

  it('restores scroll speed and rolls back failed saves without resetting conversation history', async () => {
    const store = useWorkspaceStore()
    mocks.getSettings.mockResolvedValue({ scrollSpeedPercent: 200, themeId: 'dark' })
    await store.loadSettings()
    expect(store.settings.scrollSpeedPercent).toBe(200)
    store.terminalDrafts = { history: '保留草稿' }
    await store.setScrollSpeedPercent(250)
    expect(mocks.saveSettings).toHaveBeenLastCalledWith(expect.objectContaining({ scrollSpeedPercent: 250 }))
    mocks.saveSettings.mockRejectedValueOnce(new Error('disk unavailable'))
    await store.setScrollSpeedPercent(125)
    expect(store.settings.scrollSpeedPercent).toBe(250)
    expect(store.terminalDrafts).toEqual({ history: '保留草稿' })
    expect(store.errorMessage).toContain('保存滚动速度失败')
    mocks.getSettings.mockResolvedValue({ themeId: 'dark' })
    await store.loadSettings()
    expect(store.settings.scrollSpeedPercent).toBe(100)
  })

  it('defaults and normalizes the memo window frame when loading settings', async () => {
    const store = useWorkspaceStore()
    mocks.getSettings.mockResolvedValue({
      themeId: 'dark',
      memoWindowFrame: {
        left: Number.NaN,
        top: -20,
        width: 100,
        height: Number.POSITIVE_INFINITY,
      },
      panelLayout: { previewWidth: 520 },
    })

    await store.loadSettings()

    expect(store.settings.memoWindowFrame).toEqual({
      left: null,
      top: 0,
      width: 520,
      height: 680,
    })
  })

  it.each([[760, 620], [988, 806], [1710, 1395]])('migrates the previous memo default %i × %i to the compact size', async (width, height) => {
    const store = useWorkspaceStore()
    mocks.getSettings.mockResolvedValue({
      themeId: 'dark',
      memoWindowFrame: { left: 24, top: 36, width, height },
      panelLayout: { previewWidth: 520 },
    })

    await store.loadSettings()

    expect(store.settings.memoWindowFrame).toEqual({
      left: 24,
      top: 36,
      width: 960,
      height: 680,
    })
  })

  it('opens the memo window only when a workspace is active', () => {
    const store = useWorkspaceStore()

    store.setMemoWindowOpen(true)
    expect(store.memoWindowOpen).toBe(false)

    store.workspace = workspace('D:/One')
    store.toggleMemoWindow()
    expect(store.memoWindowOpen).toBe(true)

    store.toggleMemoWindow()
    expect(store.memoWindowOpen).toBe(false)
  })

  it('normalizes and persists the memo window frame on request', () => {
    const store = useWorkspaceStore()

    store.setMemoWindowFrame({ left: 24, top: 36, width: 900, height: 700 }, true)

    expect(store.settings.memoWindowFrame).toEqual({ left: 24, top: 36, width: 900, height: 700 })
    expect(mocks.saveSettings).toHaveBeenLastCalledWith(expect.objectContaining({
      memoWindowFrame: { left: 24, top: 36, width: 900, height: 700 },
    }))
  })

  it('uses the compact explorer width when loading older settings', async () => {
    const store = useWorkspaceStore()
    mocks.getSettings.mockResolvedValue({
      themeId: 'dark',
      panelLayout: { previewWidth: 520 },
    })

    await store.loadSettings()

    expect(store.settings.panelLayout.explorerWidth).toBe(192)
  })

  it('migrates the old default explorer width to the compact default', async () => {
    const store = useWorkspaceStore()
    mocks.getSettings.mockResolvedValue({
      themeId: 'dark',
      panelLayout: { previewWidth: 520, explorerWidth: 240 },
    })

    await store.loadSettings()

    expect(store.settings.panelLayout.explorerWidth).toBe(192)
  })

  it('toggles and saves the remembered project layout mode', () => {
    const store = useWorkspaceStore()

    store.toggleProjectLayoutMode()

    expect(store.settings.projectLayoutMode).toBe('swapped')
    expect(mocks.saveSettings).toHaveBeenLastCalledWith(expect.objectContaining({
      projectLayoutMode: 'swapped',
    }))
  })

  it('enables multi-terminal mode in the code preview and remembers it', () => {
    const store = useWorkspaceStore()

    store.setMultiTerminalMode(true)

    expect(store.settings.multiTerminalMode).toBe(true)
    expect(mocks.saveSettings).toHaveBeenLastCalledWith(expect.objectContaining({
      multiTerminalMode: true,
    }))
  })

  it('loads native workspace conversations and resumes one only once', async () => {
    mocks.isTauri.mockReturnValue(true)
    const store = useWorkspaceStore()
    store.workspace = workspace('D:/One')
    const conversation: CliNativeConversationSummary = {
      id: 'codex:session-1',
      providerKind: 'codex',
      nativeSessionId: 'session-1',
      title: '修复对话地图',
      summary: '已经找到根因。',
      cwd: 'D:/One',
      createdAt: '2026-08-25T01:00:00Z',
      updatedAt: '2026-08-25T01:03:00Z',
      messageCount: 2,
      sourcePath: 'C:/Users/ExampleUser01/.codex/sessions/rollout.jsonl',
      resumeSupported: true,
    }
    mocks.listWorkspaceCliConversations.mockResolvedValue([conversation])

    await store.refreshNativeCliConversations()
    const resumed = await store.resumeNativeCliConversation(conversation)
    const resumedAgain = await store.resumeNativeCliConversation(conversation)

    expect(mocks.listWorkspaceCliConversations).toHaveBeenCalledWith('D:/One')
    expect(store.nativeCliConversations).toEqual([conversation])
    expect(mocks.resumeCliConversation).toHaveBeenCalledOnce()
    expect(mocks.resumeCliConversation).toHaveBeenCalledWith('D:/One', 'codex', 'D:/One', 'session-1')
    expect(resumed?.nativeConversationId).toBe('codex:session-1')
    expect(resumedAgain?.id).toBe('resumed-session-1')
    expect(store.terminalSessions).toHaveLength(1)
  })



  it('keeps the newer selection and its draft when a native resume finishes late', async () => {
    const store = useWorkspaceStore()
    store.workspace = workspace('D:/One')
    store.terminalSessions = [{ id: 'other', title: 'Other', providerKind: 'codex', cwd: 'D:/One' }]
    let finish!: (session: any) => void
    mocks.resumeCliConversation.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    const pending = store.resumeNativeCliConversation({ id: 'history', nativeSessionId: 'native', providerKind: 'codex', cwd: 'D:/One', title: 'History', sourcePath: 'history', resumeSupported: true } as CliNativeConversationSummary)
    store.setActiveTerminalSession('other')
    store.setTerminalDraft('other', '正在写的草稿')
    finish({ id: 'resumed', title: 'Resumed', providerKind: 'codex', cwd: 'D:/One' })
    await pending
    expect(store.activeCliSessionId).toBe('other')
    expect(store.terminalDrafts.other).toBe('正在写的草稿')
  })

  it('keeps the newer selection when terminal creation finishes late', async () => {
    const store = useWorkspaceStore()
    store.workspace = workspace('D:/One')
    store.terminalSessions = [{ id: 'other', title: 'Other', providerKind: 'codex', cwd: 'D:/One' }]
    let finish!: (session: any) => void
    mocks.createTerminalSession.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    const pending = store.createTerminalSession('codex')
    store.setActiveTerminalSession('other')
    finish({ id: 'created', title: 'Created', providerKind: 'codex', cwd: 'D:/One' })
    await pending
    expect(store.activeCliSessionId).toBe('other')
  })

  it('terminates an explicitly closed session and preserves its tab on failure', async () => {
    const store = useWorkspaceStore()
    store.workspace = workspace('D:/One')
    store.terminalSessions = [{ id: 'manual', title: 'Codex', providerKind: 'codex', cwd: 'D:/One' }]
    store.setActiveTerminalSession('manual')
    store.setTerminalDraft('manual', '保留草稿')
    mocks.closeTerminal.mockRejectedValueOnce(new Error('cannot terminate'))
    await store.closeTerminalSession('manual', true)
    expect(mocks.closeTerminal).toHaveBeenCalledWith('manual', true)
    expect(store.activeCliSessionId).toBe('manual')
    expect(store.terminalDrafts.manual).toBe('保留草稿')
    await store.closeTerminalSession('manual', true)
    expect(store.terminalSessions).toEqual([])
    expect(store.terminalDrafts.manual).toBeUndefined()
  })

  it('keeps a live tab and draft when closing its backend view fails', async () => {
    const store = useWorkspaceStore()
    store.workspace = workspace('D:/One')
    store.terminalSessions = [{ id: 'other', title: 'Other', providerKind: 'codex', cwd: 'D:/One' }]
    store.setActiveTerminalSession('other')
    store.setTerminalDraft('other', '保留草稿')
    mocks.closeTerminal.mockRejectedValueOnce(new Error('cannot detach'))
    await store.closeTerminalSession('other')
    expect(store.activeCliSessionId).toBe('other')
    expect(store.terminalDrafts.other).toBe('保留草稿')
    expect(store.terminalSessions.map(session => session.id)).toEqual(['other'])
  })

  it('does not restore an old mode when a settings read finishes after a local change', async () => {
    const store = useWorkspaceStore()
    let finish!: (settings: any) => void
    mocks.getSettings.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    const pending = store.loadSettings()
    store.setCliViewMode('chat')
    finish({ cliViewMode: 'work' })
    await pending
    expect(store.settings.cliViewMode).toBe('chat')
  })

  it('binds the exact native source to the matching session only', () => {
    const store = useWorkspaceStore()
    store.workspace = workspace('D:/One')
    store.terminalSessions = [{ id: 'a', title: 'A', providerKind: 'codex', cwd: 'D:/One' }, { id: 'b', title: 'B', providerKind: 'codex', cwd: 'D:/One' }]
    store.bindTerminalChatSource('a', 'D:/logs/a.jsonl')
    store.bindTerminalChatSource('b', null)
    expect(store.terminalSessions[0].nativeConversationId).toBe('D:/logs/a.jsonl')
    expect(store.terminalSessions[1].nativeConversationId).toBeUndefined()
  })

  it('restarts an exited native conversation instead of reusing the stale session', async () => {
    mocks.isTauri.mockReturnValue(true)
    const store = useWorkspaceStore()
    store.workspace = workspace('D:/One')
    store.terminalSessions = [{ id: 'stale', title: 'old', providerKind: 'codex', cwd: 'D:/One', nativeConversationId: 'codex:session-1' }]
    mocks.listLiveTerminalSessionIds.mockResolvedValue(['resumed-session-1'])
    const conversation: CliNativeConversationSummary = { id: 'codex:session-1', providerKind: 'codex', nativeSessionId: 'session-1', title: 'old', summary: '', cwd: 'D:/One', createdAt: '', updatedAt: '', messageCount: 0, sourcePath: 'history', resumeSupported: true }
    const resumed = await store.resumeNativeCliConversation(conversation)
    expect(resumed?.id).toBe('resumed-session-1')
    expect(mocks.resumeCliConversation).toHaveBeenCalledOnce()
    expect(store.terminalSessions.map(session => session.id)).toEqual(['resumed-session-1'])
  })

  it('saves dirty text tabs across workspaces and clears dirty flags', async () => {
    const store = useWorkspaceStore()
    store.workspace = workspace('D:/One')
    store.tabs = [textTab('current-dirty', 'D:/One/a.txt', true, 'current')]
    store.workspaceSnapshots = {
      'd:/two': {
        workspace: workspace('D:/Two'),
        directoryCache: {},
        expandedPaths: [],
        loadingDirectories: [],
        tabs: [textTab('snapshot-dirty', 'D:/Two/a.txt', true, 'snapshot')],
        activeTabId: null,
        searchQuery: '',
        searchResults: null,
        searchOpen: false,
        searchLoading: false,
        terminalSessions: [],
        activeTerminalSessionId: null,
        activeCliSessionId: null,
        activeWorkspaceSurface: 'project',
      },
    }

    await expect(store.saveDirtyTextTabs()).resolves.toBe(true)

    expect(mocks.writeEditorFile).toHaveBeenCalledWith('D:/One/a.txt', 'current', 'utf-8')
    expect(mocks.writeEditorFile).toHaveBeenCalledWith('D:/Two/a.txt', 'snapshot', 'utf-8')
    expect(store.hasDirtyTextTabs).toBe(false)
  })

  it('discards dirty flags without writing files', () => {
    const store = useWorkspaceStore()
    store.workspace = workspace('D:/One')
    store.tabs = [textTab('current-dirty', 'D:/One/a.txt', true)]
    store.workspaceSnapshots = {
      'd:/two': {
        workspace: workspace('D:/Two'),
        directoryCache: {},
        expandedPaths: [],
        loadingDirectories: [],
        tabs: [textTab('snapshot-dirty', 'D:/Two/a.txt', true)],
        activeTabId: null,
        searchQuery: '',
        searchResults: null,
        searchOpen: false,
        searchLoading: false,
        terminalSessions: [],
        activeTerminalSessionId: null,
        activeCliSessionId: null,
        activeWorkspaceSurface: 'project',
      },
    }

    store.discardDirtyTextTabs()

    expect(mocks.writeFile).not.toHaveBeenCalled()
    expect(store.hasDirtyTextTabs).toBe(false)
  })

  it('does not close a workspace while it still has dirty text tabs', async () => {
    const store = useWorkspaceStore()
    store.workspace = workspace('D:/One')
    store.openWorkspacePaths = ['D:/One', 'D:/Two']
    store.workspaceSnapshots = {
      'd:/two': {
        workspace: workspace('D:/Two'),
        directoryCache: {},
        expandedPaths: [],
        loadingDirectories: [],
        tabs: [textTab('snapshot-dirty', 'D:/Two/a.txt', true)],
        activeTabId: null,
        searchQuery: '',
        searchResults: null,
        searchOpen: false,
        searchLoading: false,
        terminalSessions: [],
        activeTerminalSessionId: null,
        activeCliSessionId: null,
        activeWorkspaceSurface: 'project',
      },
    }

    await store.closeWorkspaceTab('D:/Two')

    expect(store.openWorkspacePaths).toEqual(['D:/One', 'D:/Two'])
    expect(store.workspaceSnapshots['d:/two']).toBeTruthy()
    expect(store.pendingWorkspaceCloseRootPath).toBe('D:/Two')
  })
})

describe('workspace file refresh and scoped state performance', () => {
  let fakeNow = Date.parse('2026-05-09T00:00:00Z')

  beforeEach(() => {
    vi.useFakeTimers()
    fakeNow += 10_000
    vi.setSystemTime(fakeNow)
    setActivePinia(createPinia())
    mocks.isTauri.mockReset()
    mocks.writeFile.mockReset()
    mocks.createDirectory.mockReset()
    mocks.deletePath.mockReset()
    mocks.listDirectory.mockReset()
    mocks.closeTerminal.mockReset()
    mocks.closeTerminalSessionsForWorkspace.mockReset()
    mocks.writeTerminalInput.mockReset()
    mocks.getTerminalBuffer.mockReset()
    mocks.readCliChatUi.mockReset()
    mocks.readTerminalChatPage.mockReset()
    mocks.listLiveTerminalSessionIds.mockReset()
    mocks.syncWorkspaceWatchRoots.mockReset()
    mocks.syncWorkspaceWatchTargets.mockReset()
    mocks.openProject.mockReset()
    mocks.openPath.mockReset()
    mocks.readFile.mockReset()
    mocks.readImageAsDataUrl.mockReset()
    mocks.saveSettings.mockReset()
    mocks.listRecentProjects.mockReset()
    mocks.createTerminalSession.mockReset()
    mocks.loadCliHistory.mockReset()
    mocks.refreshCliHistory.mockReset()
    mocks.recordCliHistoryMessage.mockReset()
    mocks.isTauri.mockReturnValue(false)
    mocks.loadCliHistory.mockResolvedValue({
      messages: [],
      paths: [],
      scannedFiles: 0,
      indexedFiles: 0,
      indexedMessages: 0,
    })
    mocks.refreshCliHistory.mockResolvedValue({
      messages: [],
      paths: [],
      scannedFiles: 0,
      indexedFiles: 0,
      indexedMessages: 0,
    })
    mocks.recordCliHistoryMessage.mockResolvedValue(undefined)
    mocks.createDirectory.mockResolvedValue(undefined)
    mocks.deletePath.mockResolvedValue(undefined)
    mocks.listDirectory.mockImplementation(async (path: string) => ({ path, entries: [] }))
    mocks.closeTerminal.mockResolvedValue(undefined)
    mocks.closeTerminalSessionsForWorkspace.mockResolvedValue(undefined)
    mocks.writeTerminalInput.mockResolvedValue(undefined)
    mocks.getTerminalBuffer.mockResolvedValue({ buffer: '', startByte: 0, endByte: 0 })
    mocks.listLiveTerminalSessionIds.mockResolvedValue(['session-1', 'resumed-session-1'])
    mocks.syncWorkspaceWatchRoots.mockResolvedValue(undefined)
    mocks.syncWorkspaceWatchTargets.mockResolvedValue(undefined)
    mocks.openProject.mockImplementation(async (path: string) => workspace(path))
    mocks.openPath.mockResolvedValue(undefined)
    mocks.readFile.mockResolvedValue('file content')
    mocks.readImageAsDataUrl.mockResolvedValue('data:image/png;base64,AA==')
    mocks.saveSettings.mockImplementation(async (settings) => settings)
    mocks.listRecentProjects.mockResolvedValue([])
    mocks.createTerminalSession.mockResolvedValue({
      id: 'session-1',
      title: 'Codex CLI',
      providerKind: 'codex',
      cwd: 'D:/One',
    })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('queues a forced directory refresh while the same directory is already loading', async () => {
    const store = useWorkspaceStore()
    let resolveFirst: (listing: DirectoryListing) => void = () => undefined
    mocks.listDirectory
      .mockImplementationOnce(async (path: string) => new Promise<DirectoryListing>((resolve) => {
        resolveFirst = resolve
      }))
      .mockResolvedValueOnce({
        path: 'D:/One',
        entries: [{
          name: 'fresh.txt',
          path: 'D:/One/fresh.txt',
          type: 'file',
          extension: '.txt',
          size: 5,
          modified: 1,
          isHidden: false,
        }],
      })

    const firstLoad = store.loadDirectory('D:/One', true)
    const secondLoad = store.loadDirectory('D:/One', true)

    expect(mocks.listDirectory).toHaveBeenCalledTimes(1)
    resolveFirst({ path: 'D:/One', entries: [] })
    await Promise.all([firstLoad, secondLoad])

    expect(mocks.listDirectory).toHaveBeenCalledTimes(2)
    expect(store.directoryCache['D:/One'].entries.map((entry) => entry.name)).toEqual(['fresh.txt'])
  })

  it('refreshes the requested explorer root and its expanded children', async () => {
    const store = useWorkspaceStore()
    store.workspace = workspace('D:/One')
    store.expandedPaths = [
      'D:/One',
      'D:/One/src',
      'D:/One/ProjectEditor',
      'D:/One/ProjectEditor/cards',
    ]

    await store.refreshExplorer('D:/One/ProjectEditor')

    expect(mocks.listDirectory).toHaveBeenCalledTimes(2)
    expect(mocks.listDirectory).toHaveBeenNthCalledWith(1, 'D:/One/ProjectEditor')
    expect(mocks.listDirectory).toHaveBeenNthCalledWith(2, 'D:/One/ProjectEditor/cards')
  })

  it('collapses every expanded directory, keeping only the root', () => {
    const store = useWorkspaceStore()
    store.workspace = workspace('D:/One')
    store.expandedPaths = [
      'D:/One',
      'D:/One/src',
      'D:/One/ProjectEditor',
      'D:/One/ProjectEditor/cards',
    ]

    store.collapseAllDirectories('D:/One')

    expect(store.expandedPaths).toEqual(['D:/One'])
  })

  it('refreshes only affected cached or expanded directories in the current workspace', async () => {
    const store = useWorkspaceStore()
    store.workspace = workspace('D:/One')
    store.openWorkspacePaths = ['D:/One']
    store.directoryCache = {
      'D:/One': { path: 'D:/One', entries: [] },
      'D:/One/src': { path: 'D:/One/src', entries: [] },
      'D:/One/docs': { path: 'D:/One/docs', entries: [] },
    }
    store.expandedPaths = ['D:/One', 'D:/One/src']

    store.scheduleWorkspaceFilesChangedRefresh({
      rootPath: 'D:/One',
      changedPaths: ['D:/One/src/new.ts'],
      affectedDirectories: ['D:/One/src'],
      kind: 'create',
      sequence: 1,
    })
    await vi.advanceTimersByTimeAsync(130)

    expect(mocks.listDirectory).toHaveBeenCalledTimes(1)
    expect(mocks.listDirectory).toHaveBeenCalledWith('D:/One/src')
  })

  it('refreshes an externally created file while further watcher events continue arriving', async () => {
    const store = useWorkspaceStore()
    store.workspace = workspace('D:/One')
    store.openWorkspacePaths = ['D:/One']
    store.directoryCache = {
      'D:/One': { path: 'D:/One', entries: [] },
    }

    store.scheduleWorkspaceFilesChangedRefresh({
      rootPath: 'D:/One',
      changedPaths: ['D:/One/new.txt'],
      affectedDirectories: ['D:/One'],
      kind: 'create',
      sequence: 1,
    })
    await vi.advanceTimersByTimeAsync(100)
    expect(mocks.listDirectory).not.toHaveBeenCalled()
    store.scheduleWorkspaceFilesChangedRefresh({
      rootPath: 'D:/One',
      changedPaths: ['D:/One/server.log'],
      affectedDirectories: ['D:/One'],
      kind: 'modify',
      sequence: 2,
    })
    await vi.advanceTimersByTimeAsync(30)

    expect(mocks.listDirectory).toHaveBeenCalledWith('D:/One')
  })

  it('ignores a delayed watcher event for the last confirmed ProjectEditor write', async () => {
    const store = useWorkspaceStore()
    const tab = textTab('projecteditor', 'D:/One/ProjectEditor/Gui/menu.yml', true, 'next draft')
    tab.lastKnownDiskContent = 'saved by ProjectEditor'
    store.tabs = [tab]
    store.fileConflictPaths['d:/one/projecteditor/gui/menu.yml'] = true
    mocks.readFile.mockResolvedValueOnce('saved by ProjectEditor')

    await store.reloadOpenTabsForChangedPaths(
      store.tabs,
      new Set(['d:/one/projecteditor/gui/menu.yml']),
    )

    expect(tab.content).toBe('next draft')
    expect(tab.isDirty).toBe(true)
    expect(store.fileConflictPaths['d:/one/projecteditor/gui/menu.yml']).toBeUndefined()
  })

  it('auto-loads a real external file change over a dirty draft', async () => {
    const store = useWorkspaceStore()
    const tab = textTab('projecteditor', 'D:/One/ProjectEditor/Gui/menu.yml', true, 'local draft')
    tab.lastKnownDiskContent = 'known disk content'
    store.tabs = [tab]
    store.fileConflictPaths['d:/one/projecteditor/gui/menu.yml'] = true
    mocks.readFile.mockResolvedValueOnce('external disk content')

    await store.reloadOpenTabsForChangedPaths(
      store.tabs,
      new Set(['d:/one/projecteditor/gui/menu.yml']),
    )

    expect(tab.content).toBe('external disk content')
    expect(tab.isDirty).toBe(false)
    expect(tab.lastKnownDiskContent).toBe('external disk content')
    expect(store.fileConflictPaths['d:/one/projecteditor/gui/menu.yml']).toBeUndefined()
  })

  it('records clean ProjectEditor preview content and clears mixed-case conflicts', () => {
    const store = useWorkspaceStore()
    const tab = textTab('projecteditor', 'D:/One/ProjectEditor/Gui/Menu.yml', true, 'old')
    store.tabs = [tab]
    store.fileConflictPaths['d:/one/projecteditor/gui/menu.yml'] = true

    const updated = store.setScopedCodePreviewContent(
      'd:/one/projecteditor/gui/menu.yml',
      'saved by ProjectEditor',
      { isDirty: false },
    )

    expect(updated).toBe(true)
    expect(tab.content).toBe('saved by ProjectEditor')
    expect(tab.isDirty).toBe(false)
    expect(tab.lastKnownDiskContent).toBe('saved by ProjectEditor')
    expect(store.fileConflictPaths['d:/one/projecteditor/gui/menu.yml']).toBeUndefined()
  })

  it('reloads an open text tab from disk and resets its conflict baseline', async () => {
    const store = useWorkspaceStore()
    const tab = textTab('projecteditor', 'D:/One/ProjectEditor/Gui/menu.yml', true, 'local draft')
    tab.lastKnownDiskContent = 'old disk content'
    store.tabs = [tab]
    store.activeTabId = tab.id
    store.fileConflictPaths['d:/one/projecteditor/gui/menu.yml'] = true
    mocks.readFile.mockResolvedValueOnce('current disk content')

    await expect(store.reloadActiveTabFromDisk()).resolves.toBe(true)

    expect(tab.content).toBe('current disk content')
    expect(tab.isDirty).toBe(false)
    expect(tab.lastKnownDiskContent).toBe('current disk content')
    expect(store.fileConflictPaths['d:/one/projecteditor/gui/menu.yml']).toBeUndefined()
  })

  it('keeps the visible directory cached until an external refresh finishes', async () => {
    let resolveRefresh!: (listing: DirectoryListing) => void
    mocks.listDirectory.mockImplementation(() => new Promise<DirectoryListing>((resolve) => {
      resolveRefresh = resolve
    }))
    const store = useWorkspaceStore()
    store.workspace = workspace('D:/One')
    store.openWorkspacePaths = ['D:/One']
    store.directoryCache = {
      'D:/One': {
        path: 'D:/One',
        entries: [{ name: 'existing.txt', path: 'D:/One/existing.txt', type: 'file' }],
      },
    }

    store.scheduleWorkspaceFilesChangedRefresh({
      rootPath: 'D:/One',
      changedPaths: ['D:/One/new.txt'],
      affectedDirectories: ['D:/One'],
      kind: 'create',
      sequence: 2,
    })
    await vi.advanceTimersByTimeAsync(130)

    expect(store.directoryCache['D:/One'].entries[0]?.name).toBe('existing.txt')

    resolveRefresh({
      path: 'D:/One',
      entries: [{ name: 'new.txt', path: 'D:/One/new.txt', type: 'file' }],
    })
    await vi.waitFor(() => {
      expect(store.directoryCache['D:/One'].entries[0]?.name).toBe('new.txt')
    })
  })

  it('keeps background workspace directory refresh deferred until activation', async () => {
    const store = useWorkspaceStore()
    store.workspace = workspace('D:/One')
    store.openWorkspacePaths = ['D:/One', 'D:/Two']
    store.workspaceSnapshots = {
      'd:/two': {
        ...scopedState('D:/Two'),
        directoryCache: {
          'D:/Two/src': { path: 'D:/Two/src', entries: [] },
        },
        expandedPaths: ['D:/Two', 'D:/Two/src', 'D:/Two/docs'],
      },
    }

    store.scheduleWorkspaceFilesChangedRefresh({
      rootPath: 'D:/Two',
      changedPaths: ['D:/Two/docs/page.md', 'D:/Two/src/main.ts'],
      affectedDirectories: ['D:/Two/docs', 'D:/Two/src'],
      kind: 'modify',
      sequence: 2,
    })
    await vi.advanceTimersByTimeAsync(130)

    expect(mocks.listDirectory).not.toHaveBeenCalled()
    expect(store.workspaceSnapshots['d:/two'].directoryCache['D:/Two/src']).toBeUndefined()
  })

  it('reloads expanded directories whose background cache was cleared on activation', async () => {
    const store = useWorkspaceStore()
    store.workspace = workspace('D:/One')
    store.openWorkspacePaths = ['D:/One', 'D:/Two']
    store.directoryCache = {
      'D:/One': { path: 'D:/One', entries: [] },
    }
    store.workspaceSnapshots = {
      'd:/two': {
        ...scopedState('D:/Two'),
        directoryCache: {
          'D:/Two': { path: 'D:/Two', entries: [] },
          'D:/Two/src': { path: 'D:/Two/src', entries: [] },
          'D:/Two/docs': { path: 'D:/Two/docs', entries: [] },
        },
        expandedPaths: ['D:/Two', 'D:/Two/src'],
      },
    }

    store.scheduleWorkspaceFilesChangedRefresh({
      rootPath: 'D:/Two',
      changedPaths: ['D:/Two/src/main.ts', 'D:/Two/docs/page.md'],
      affectedDirectories: ['D:/Two/src', 'D:/Two/docs'],
      kind: 'modify',
      sequence: 3,
    })
    await vi.advanceTimersByTimeAsync(130)
    expect(store.pendingWorkspaceFileChanges['d:/two']).toBeUndefined()
    expect(store.workspaceSnapshots['d:/two'].directoryCache['D:/Two/src']).toBeUndefined()
    mocks.listDirectory.mockClear()

    await store.switchWorkspace('D:/Two')

    expect(mocks.listDirectory).toHaveBeenCalledTimes(1)
    expect(mocks.listDirectory).toHaveBeenCalledWith('D:/Two/src')
  })


  it('opens a project without loading legacy terminal state and never saves terminal tabs', async () => {
    mocks.isTauri.mockReturnValue(true)
    mocks.readFile.mockResolvedValue(JSON.stringify({
      version: 1,
      terminalSessions: [{ id: 'old', title: 'Old server', providerKind: 'project-service', cwd: 'D:/One' }],
    }))
    const store = useWorkspaceStore()
    await store.openProject('D:/One')
    expect(store.terminalSessions).toEqual([])
    expect(mocks.readFile).not.toHaveBeenCalledWith('D:/One/.superhigh/terminal-state.json')
    await store.createTerminalSession('codex')
    store.setTerminalDraft('session-1', 'temporary draft')
    store.renameTerminalSession('session-1', 'temporary name')
    await vi.advanceTimersByTimeAsync(1000)
    expect(mocks.writeFile).not.toHaveBeenCalledWith('D:/One/.superhigh/terminal-state.json', expect.anything())
  })

  it('removes exited background sessions and cached active copies before switching back', async () => {
    const store = useWorkspaceStore()
    store.workspace = workspace('D:/One')
    store.terminalSessions = [
      { id: 'old', title: 'Server', providerKind: 'project-service', cwd: 'D:/One' },
      { id: 'live', title: 'Codex', providerKind: 'codex', cwd: 'D:/One' },
    ]
    store.activeTerminalSessionId = 'old'
    store.terminalDrafts.old = 'discard me'
    store.terminalConversation.old = []
    store.stashActiveWorkspaceState()
    store.restoreWorkspaceScopedState(workspace('D:/Two'))
    await store.closeTerminalSession('old')
    store.queueTerminalOutput('old', 'late output')
    store.restoreWorkspaceScopedState(workspace('D:/One'))
    expect(store.terminalSessions.map(session => session.id)).toEqual(['live'])
    expect(store.activeTerminalSessionId).toBe('live')
    expect(store.terminalDrafts.old).toBeUndefined()
    expect(store.terminalConversation.old).toBeUndefined()
    await store.closeTerminalSession('live')
    store.restoreWorkspaceScopedState(workspace('D:/One'))
    expect(store.terminalSessions).toEqual([])
  })




  it('preserves a live terminal if backend liveness checking fails', async () => {
    mocks.isTauri.mockReturnValue(true)
    mocks.listLiveTerminalSessionIds.mockRejectedValueOnce(new Error('offline'))
    const store = useWorkspaceStore()
    store.workspace = workspace('D:/One')
    store.terminalSessions = [{ id: 'live', title: 'Codex', providerKind: 'codex', cwd: 'D:/One' }]
    await store.removeTerminalIfNotLive('live')
    expect(store.terminalSessions).toHaveLength(1)
    expect(mocks.closeTerminal).not.toHaveBeenCalled()
  })

  it('adopts Agent-created sessions without replacing the active terminal or duplicating events', () => {
    const store = useWorkspaceStore()
    store.workspace = workspace('D:/One')
    store.terminalSessions = [{ id: 'existing', title: 'Codex', providerKind: 'codex', cwd: 'D:/One' }]
    store.activeTerminalSessionId = 'existing'
    store.activeCliSessionId = 'existing'
    const created = { id: 'delegated', title: 'Claude', providerKind: 'claude', cwd: 'D:/One' }
    store.registerAgentTerminalSession(created)
    store.registerAgentTerminalSession(created)
    expect(store.terminalSessions.map((session) => session.id)).toEqual(['existing', 'delegated'])
    expect(store.activeTerminalSessionId).toBe('existing')
    expect(store.activeCliSessionId).toBe('existing')
    expect(store.agentCreatedSessions).toHaveLength(1)
  })

  it('keeps a delegated session in its background project and adopts it when the project opens', () => {
    const store = useWorkspaceStore()
    store.workspace = workspace('D:/One')
    store.registerAgentTerminalSession({ id: 'background', title: 'Codex', providerKind: 'codex', cwd: 'D:/Two' })
    expect(store.workspace.rootPath).toBe('D:/One')
    expect(store.terminalSessions).toHaveLength(0)
    expect(store.openWorkspacePaths).toContain('D:/Two')
    store.restoreWorkspaceScopedState(workspace('D:/Two'))
    expect(store.terminalSessions.map((session) => session.id)).toEqual(['background'])
    expect(store.activeCliSessionId).toBe('background')
  })

  it('records background terminal replies into the matching workspace snapshot', async () => {
    mocks.isTauri.mockReturnValue(true)
    mocks.writeFile.mockResolvedValue(undefined)
    const store = useWorkspaceStore()
    store.workspace = workspace('D:/One')
    store.openWorkspacePaths = ['D:/One', 'D:/Two']
    store.workspaceSnapshots = {
      'd:/two': {
        ...scopedState('D:/Two'),
        terminalSessions: [{ id: 'session-two', title: 'Codex', providerKind: 'codex', cwd: 'D:/Two' }],
        terminalConversation: {
          'session-two': [{ id: 'msg-two', sessionId: 'session-two', role: 'user', content: '后台任务', timestamp: '2026-05-09T00:00:00Z' }],
        },
        terminalConversationReplyPending: { 'session-two': true },
      },
    }

    store.appendTerminalConversationReply('session-two', '已完成后台任务。')

    const messages = store.workspaceSnapshots['d:/two'].terminalConversation?.['session-two'] ?? []
    expect(messages).toHaveLength(2)
    expect(messages[1].content).toContain('已完成后台任务')

    await vi.advanceTimersByTimeAsync(510)
    expect(mocks.writeFile).not.toHaveBeenCalled()
  })

  it('clears terminal state when closing a background workspace without saving it', async () => {
    mocks.isTauri.mockReturnValue(true)
    mocks.writeFile.mockResolvedValue(undefined)
    const store = useWorkspaceStore()
    store.workspace = workspace('D:/One')
    store.openWorkspacePaths = ['D:/One', 'D:/Two']
    store.workspaceSnapshots = {
      'd:/two': {
        ...scopedState('D:/Two'),
        terminalSessions: [{ id: 'session-two', title: 'Codex', providerKind: 'codex', cwd: 'D:/Two' }],
        terminalConversation: {
          'session-two': [{ id: 'msg-two', sessionId: 'session-two', role: 'user', content: '旧会话', timestamp: '2026-05-09T00:00:00Z' }],
        },
      },
    }

    await store.closeWorkspaceTab('D:/Two')
    await flushPromises()

    expect(mocks.closeTerminalSessionsForWorkspace).toHaveBeenCalledWith('D:/Two')
    expect(mocks.writeFile).not.toHaveBeenCalled()
    expect(store.workspaceSnapshots['d:/two']).toBeUndefined()
  })

  it.each([true, false])('waits for terminal shutdown before closing a workspace (active: %s)', async (active) => {
    mocks.isTauri.mockReturnValue(true)
    const store = useWorkspaceStore()
    const state = {
      ...scopedState('D:/Two'),
      terminalSessions: [{ id: 'session-two', title: 'Codex', providerKind: 'codex', cwd: 'D:/Two' }],
      terminalDrafts: { 'session-two': '保留草稿' },
    }
    if (active) {
      store.$patch(state)
      store.openWorkspacePaths = ['D:/Two']
    } else {
      store.workspace = workspace('D:/One')
      store.openWorkspacePaths = ['D:/One', 'D:/Two']
      store.workspaceSnapshots = { 'd:/two': state }
    }
    let finish!: () => void
    mocks.closeTerminalSessionsForWorkspace.mockReturnValue(new Promise<void>((resolve) => { finish = resolve }))

    const pending = store.closeWorkspaceTab('D:/Two')
    await flushPromises()

    expect(store.openWorkspacePaths).toContain('D:/Two')
    const pendingState = active ? store : store.workspaceSnapshots['d:/two']
    expect(pendingState.terminalSessions.map((session) => session.id)).toEqual(['session-two'])
    expect(pendingState.terminalDrafts?.['session-two']).toBe('保留草稿')

    finish()
    await pending

    expect(store.openWorkspacePaths).not.toContain('D:/Two')
    expect(store.workspaceSnapshots['d:/two']).toBeUndefined()
    expect(store.workspace?.rootPath ?? null).toBe(active ? null : 'D:/One')
  })

  it.each([true, false])('keeps the workspace and drafts when terminal shutdown fails (active: %s)', async (active) => {
    mocks.isTauri.mockReturnValue(true)
    const store = useWorkspaceStore()
    const state = {
      ...scopedState('D:/Two'),
      terminalSessions: [{ id: 'session-two', title: 'Codex', providerKind: 'codex', cwd: 'D:/Two' }],
      terminalDrafts: { 'session-two': '保留草稿' },
    }
    if (active) {
      store.$patch(state)
      store.openWorkspacePaths = ['D:/Two']
    } else {
      store.workspace = workspace('D:/One')
      store.openWorkspacePaths = ['D:/One', 'D:/Two']
      store.workspaceSnapshots = { 'd:/two': state }
    }
    mocks.closeTerminalSessionsForWorkspace.mockRejectedValueOnce(new Error('宿主未退出'))

    expect(await store.closeWorkspaceTab('D:/Two')).toBe(false)

    expect(store.openWorkspacePaths).toContain('D:/Two')
    const retainedState = active ? store : store.workspaceSnapshots['d:/two']
    expect(retainedState.terminalSessions.map((session) => session.id)).toEqual(['session-two'])
    expect(retainedState.terminalDrafts?.['session-two']).toBe('保留草稿')
    expect(store.errorMessage).toContain('宿主未退出')
  })






  it('opens SuperHigh editor HTML as a regular code-preview tab', async () => {
    const store = useWorkspaceStore()
    const path = 'D:/One/.superhigh/editor/items.html'
    store.workspace = workspace('D:/One')
    mocks.readFile.mockResolvedValue('<main>Items</main>')

    await expect(store.openFile(path, { revealInExplorer: false })).resolves.toBe(true)

    expect(store.activeTab).toMatchObject({ path, content: '<main>Items</main>', contentType: 'text', language: 'html' })
    expect(store.activeWorkspaceSurface).toBe('project')
    expect(store.tabs).toHaveLength(1)
    await store.openFile(path, { revealInExplorer: false })
    expect(store.tabs).toHaveLength(1)
    expect(store.activeTab?.path).toBe(path)
  })

  it('rereads a collapsed directory when expanded after unwatched changes', async () => {
    const store = useWorkspaceStore()
    store.workspace = workspace('D:/One')
    store.expandedPaths = ['D:/One']
    store.directoryCache['D:/One/Data'] = { path: 'D:/One/Data', entries: [] }
    mocks.listDirectory.mockResolvedValueOnce({ path: 'D:/One/Data', entries: [{ name: 'new.yml', path: 'D:/One/Data/new.yml', kind: 'file' }] })
    await store.toggleDirectory('D:/One/Data')
    expect(mocks.listDirectory).toHaveBeenCalledWith('D:/One/Data')
    expect(store.directoryCache['D:/One/Data'].entries?.[0]?.name).toBe('new.yml')
  })

  it('watches external image parents until their last tab closes and reloads changed pixels', async () => {
    const store = useWorkspaceStore()
    const root = 'D:/Server/plugins'
    const path = 'D:/Client/resourcepacks/gui/slot1.png'
    store.workspace = workspace(root)
    store.openWorkspacePaths = [root]
    mocks.readImageAsDataUrl.mockResolvedValueOnce('data:image/png;base64,before')
      .mockResolvedValueOnce('data:image/png;base64,after')
    await store.openFile(path, { revealInExplorer: false })
    const id = store.activeTabId
    expect(store.workspaceWatchTargets()[0]?.directories).toContain('D:/Client/resourcepacks/gui')

    store.scheduleWorkspaceFilesChangedRefresh({
      rootPath: root,
      changedPaths: [path],
      affectedDirectories: [root],
      kind: 'modify',
      sequence: 1,
    })
    await vi.advanceTimersByTimeAsync(130)

    expect(store.activeTab).toMatchObject({ id, contentType: 'image', content: 'data:image/png;base64,after' })
    store.tabs = []
    expect(store.workspaceWatchTargets()[0]?.directories).not.toContain('D:/Client/resourcepacks/gui')
  })

  it('refreshes an open SuperHigh editor HTML tab after an external save', async () => {
    const store = useWorkspaceStore()
    const path = 'D:/One/.superhigh/editor/items.html'
    store.workspace = workspace('D:/One')
    store.openWorkspacePaths = ['D:/One']
    mocks.readFile.mockResolvedValueOnce('<main>Before</main>').mockResolvedValueOnce('<main>After</main>')
    await store.openFile(path, { revealInExplorer: false })

    store.scheduleWorkspaceFilesChangedRefresh({
      rootPath: 'D:/One',
      changedPaths: [path],
      affectedDirectories: ['D:/One/.superhigh/editor'],
      kind: 'modify',
      sequence: 1,
    })
    await vi.advanceTimersByTimeAsync(130)

    expect(store.activeTab?.content).toBe('<main>After</main>')
    expect(store.activeTab?.lastKnownDiskContent).toBe('<main>After</main>')
  })

  it.each(['doc', 'docx', 'PDF', 'XLSX', 'ppt', 'PPTX'])('opens and refreshes Office %s files without text decoding or saving', async (extension) => {
    const store = useWorkspaceStore()
    const path = `D:/One/说明.${extension}`
    store.workspace = workspace('D:/One')
    mocks.readOfficeFileBase64.mockResolvedValue('UEsAAf8=')
    await expect(store.openFile(path, { revealInExplorer: false })).resolves.toBe(true)
    expect(store.activeTab).toMatchObject({ contentType: 'office', content: 'UEsAAf8=', isDirty: false })
    expect(store.activeTab?.lastKnownDiskContent).toBeUndefined()
    await store.openFile(path, { verifyExistingFile: true, revealInExplorer: false })
    store.updateActiveTabContent('should not replace binary content')
    await store.saveActiveTab()
    expect(store.activeTab?.content).toBe('UEsAAf8=')
    expect(mocks.writeFile).not.toHaveBeenCalledWith(path, expect.anything())
    mocks.readOfficeFileBase64.mockResolvedValue('UEsCAw==')
    await store.reloadOpenTabsForChangedPaths(store.tabs, new Set([path.toLowerCase()]))
    expect(store.activeTab).toMatchObject({ contentType: 'office', content: 'UEsCAw==' })
    expect(mocks.readFile).not.toHaveBeenCalledWith(path)
  })

  it.each(['MP4', 'mkv', 'mp3', 'WAV'])('opens and refreshes %s through streaming without reading or saving text', async (extension) => {
    const store = useWorkspaceStore()
    const path = `D:/One/原生运镜.${extension}`
    mocks.readMediaAsDataUrl.mockResolvedValue('http://asset.localhost/media')
    await store.openFile(path, { revealInExplorer: false })
    await store.openFile(path, { verifyExistingFile: true, revealInExplorer: false })
    await store.reloadOpenTabsForChangedPaths(store.tabs, new Set([path.toLowerCase()]))
    expect(store.tabs).toHaveLength(1)
    expect(store.activeTab).toMatchObject({ contentType: 'media', content: 'http://asset.localhost/media' })
    store.updateActiveTabContent('overwrite')
    await store.saveActiveTab()
    expect(mocks.readFile).not.toHaveBeenCalledWith(path)
    expect(mocks.writeFile).not.toHaveBeenCalledWith(path, expect.anything())
  })

  it.each(['large.txt', 'unknown.blob', 'plugin.jar', 'program.exe', 'broken.mp4'])('keeps %s reachable when preview fails, including repeat terminal jumps', async (name) => {
    const store = useWorkspaceStore()
    const path = `D:/One/${name}`
    mocks.isFile.mockResolvedValue(true)
    mocks.readFile.mockRejectedValue(new Error('此文件无法在内置编辑器预览'))
    mocks.readMediaAsDataUrl.mockRejectedValue(new Error('无法预览此媒体'))
    const options = { createUnsupportedTabOnError: false, verifyExistingFile: true, revealInExplorer: false }
    await store.openFile(path, options)
    await store.openFile(path, options)
    expect(store.tabs).toHaveLength(1)
    expect(store.activeTab).toMatchObject({ path, contentType: 'unsupported', isDirty: false })
    expect(mocks.openPath).not.toHaveBeenCalled()
  })

  it('does not replace dirty text or create a tab for a missing terminal target', async () => {
    const store = useWorkspaceStore()
    const path = 'D:/One/notes.txt'
    store.tabs = [textTab('dirty', path, true)]
    const content = store.tabs[0].content
    mocks.readFile.mockResolvedValue('changed on disk')
    await store.openFile(path, { verifyExistingFile: true, revealInExplorer: false })
    expect(store.tabs[0].content).toBe(content)
    mocks.readFile.mockRejectedValue(new Error('missing'))
    mocks.isFile.mockResolvedValue(false)
    await expect(store.openFile('D:/One/missing.txt', { createUnsupportedTabOnError: false })).resolves.toBe(false)
    expect(store.tabs).toHaveLength(1)
  })

  it('reveals opened files by expanding parent directories and focusing the file', async () => {
    const store = useWorkspaceStore()
    store.workspace = workspace('D:/One')
    store.directoryCache = {
      'D:/One': { path: 'D:/One', entries: [] },
    }
    store.expandedPaths = ['D:/One']

    await store.openFile('D:/One/src/components/App.vue')

    expect(mocks.readFile).toHaveBeenCalledWith('D:/One/src/components/App.vue')
    expect(store.expandedPaths).toEqual(['D:/One', 'D:/One/src', 'D:/One/src/components'])
    expect(store.explorerFocusedPath).toBe('D:/One/src/components/App.vue')
    expect(store.explorerRevealRequestId).toBe(1)
    expect(mocks.listDirectory).toHaveBeenCalledWith('D:/One/src')
    expect(mocks.listDirectory).toHaveBeenCalledWith('D:/One/src/components')
  })

  it('reveals an already-open tab when the tab is activated', async () => {
    const store = useWorkspaceStore()
    store.workspace = workspace('D:/One')
    store.tabs = [textTab('tab-a', 'D:/One/src/App.vue', false)]
    store.activeTabId = null
    store.expandedPaths = ['D:/One']

    await store.setActiveTab('tab-a')

    expect(store.activeTabId).toBe('tab-a')
    expect(store.explorerFocusedPath).toBe('D:/One/src/App.vue')
    expect(store.explorerRevealRequestId).toBe(1)
  })

  it('verifies an already-open image with the image reader', async () => {
    const store = useWorkspaceStore()
    store.workspace = workspace('D:/One')
    store.tabs = [{
      ...textTab('image-tab', 'D:/One/outputs/result.PNG', false),
      content: 'data:image/png;base64,previous',
      contentType: 'image',
      language: 'image',
    }]

    await expect(store.openFile('D:/One/outputs/result.PNG', {
      createUnsupportedTabOnError: false,
      verifyExistingFile: true,
      revealInExplorer: false,
    })).resolves.toBe(true)

    expect(mocks.readImageAsDataUrl).toHaveBeenCalledWith('D:/One/outputs/result.PNG')
    expect(mocks.readFile).not.toHaveBeenCalledWith('D:/One/outputs/result.PNG')
  })

  it('opens breadcrumb file targets inside the code preview instead of system explorer', async () => {
    const store = useWorkspaceStore()
    store.workspace = workspace('D:/One')
    store.activeWorkspaceSurface = 'files'
    store.tabs = [textTab('tab-a', 'D:/One/src/App.vue', false)]
    store.activeTabId = null
    store.expandedPaths = ['D:/One']

    await store.openBreadcrumbTarget('D:/One/src/App.vue')

    expect(store.activeWorkspaceSurface).toBe('project')
    expect(store.activeTabId).toBe('tab-a')
    expect(store.explorerFocusedPath).toBe('D:/One/src/App.vue')
    expect(mocks.openPath).not.toHaveBeenCalled()
  })

  it('reveals breadcrumb directory targets inside the explorer', async () => {
    const store = useWorkspaceStore()
    store.workspace = workspace('D:/One')
    store.expandedPaths = ['D:/One']

    await store.openBreadcrumbTarget('D:/One/src/components')

    expect(store.expandedPaths).toEqual(['D:/One', 'D:/One/src', 'D:/One/src/components'])
    expect(store.explorerFocusedPath).toBe('D:/One/src/components')
    expect(mocks.readFile).not.toHaveBeenCalled()
    expect(mocks.openPath).not.toHaveBeenCalled()
  })

  it('does not reveal when closing or saving tabs', async () => {
    const store = useWorkspaceStore()
    store.workspace = workspace('D:/One')
    store.tabs = [textTab('tab-a', 'D:/One/a.txt', true, 'changed')]
    store.activeTabId = 'tab-a'

    await store.saveTab('tab-a')
    store.closeTab('tab-a')

    expect(store.explorerRevealRequestId).toBe(0)
    expect(store.explorerFocusedPath).toBeNull()
  })

  it('stores and restores scoped workspace state by reference', () => {
    const store = useWorkspaceStore()
    const cache = { 'D:/One': { path: 'D:/One', entries: [] } }
    const tabs = [textTab('a', 'D:/One/a.txt', false)]
    store.workspace = workspace('D:/One')
    store.directoryCache = cache
    store.tabs = tabs

    store.stashActiveWorkspaceState()
    const snapshot = store.workspaceSnapshots['d:/one']

    expect(snapshot.directoryCache).toBe(store.directoryCache)
    expect(snapshot.tabs).toBe(store.tabs)

    store.directoryCache = {}
    store.tabs = []
    store.restoreWorkspaceScopedState(workspace('D:/One'))

    expect(store.directoryCache).toBe(snapshot.directoryCache)
    expect(store.tabs).toBe(snapshot.tabs)
  })

  it('syncs visible CLI output into the conversation after a user message', async () => {
    mocks.isTauri.mockReturnValue(true)
    const store = useWorkspaceStore()
    store.workspace = workspace('D:/One')
    store.terminalSessions = [{ id: 'session-main', title: 'Codex', providerKind: 'codex', cwd: 'D:/One' }]
    store.activeTerminalSessionId = 'session-main'
    store.activeCliSessionId = 'session-main'

    const send = store.sendTerminalConversationMessage('session-main', '现在回复我')
    await vi.advanceTimersByTimeAsync(250)
    await send
    store.appendTerminalConversationReply('session-main', '\u001b[32m已收到，我会处理。\u001b[0m\r\n')

    expect(store.terminalConversation['session-main'].map((message) => message.role)).toEqual(['user', 'system'])
    expect(store.terminalConversation['session-main'][1].content).toBe('已收到，我会处理。')
  })

  it('keeps a detected legacy encoding when editing and saving a file', async () => {
    const store = useWorkspaceStore()
    mocks.readEditorFile.mockResolvedValue({ content: '拒绝访问', encoding: 'gbk' })
    await store.openFile('D:/One/restart.log', { revealInExplorer: false })
    store.updateActiveTabContent('已修复')

    await store.saveActiveTab()

    expect(store.activeTab?.encoding).toBe('gbk')
    expect(mocks.writeEditorFile).toHaveBeenCalledWith('D:/One/restart.log', '已修复', 'gbk')
  })

  it('reopens using a selected encoding and blocks encoding changes for dirty tabs', async () => {
    const store = useWorkspaceStore()
    mocks.readEditorFile.mockResolvedValueOnce({ content: 'readable as UTF-8', encoding: 'utf-8' })
      .mockResolvedValueOnce({ content: '拒绝访问', encoding: 'gbk' })
    await store.openFile('D:/One/restart.log', { revealInExplorer: false })
    const tabId = store.activeTab!.id

    await expect(store.reopenTabWithEncoding(tabId, 'gbk')).resolves.toBe(true)
    expect(store.activeTab).toMatchObject({ content: '拒绝访问', encoding: 'gbk' })
    store.updateActiveTabContent('unsaved')
    await expect(store.reopenTabWithEncoding(tabId, 'utf-8')).resolves.toBe(false)
    expect(store.activeTab?.content).toBe('unsaved')
  })

  it('sends multiline AI prompts as one bracketed paste before a separate Enter', async () => {
    const store = useWorkspaceStore()
    store.workspace = workspace('D:/One')
    store.terminalSessions = [{ id: 'session-main', title: 'Claude', providerKind: 'claude', cwd: 'D:/One' }]

    const send = store.sendTerminalConversationMessage(
      'session-main',
      '请读取 D:/One/src/main.ts\n然后分两段说明结果',
    )
    await vi.advanceTimersByTimeAsync(0)
    expect(mocks.writeTerminalInput).toHaveBeenCalledWith(
      'session-main',
      '\u001b[200~请读取 D:/One/src/main.ts\n然后分两段说明结果\u001b[201~',
    )
    expect(mocks.writeTerminalInput).not.toHaveBeenCalledWith('session-main', '\r')

    await vi.advanceTimersByTimeAsync(250)
    await expect(send).resolves.toBe(true)
    expect(mocks.writeTerminalInput).toHaveBeenLastCalledWith('session-main', '\r')
  })

  it('does not flood a confirmed empty Codex editor with clear keys before pasting', async () => {
    const store = useWorkspaceStore()
    store.workspace = workspace('D:/One')
    store.terminalSessions = [{ id: 'session-main', title: 'Codex', providerKind: 'codex', cwd: 'D:/One' }]
    mocks.readCliChatUi.mockResolvedValueOnce({ revision: 1, emptyPrompt: true, promptText: '', lines: [{ text: '›' }] })
    await expect(store.sendTerminalConversationMessage('session-main', '中文\nsecond line')).resolves.toBe(true)
    expect(mocks.writeTerminalInput.mock.calls).toEqual([
      ['session-main', '\u001b[200~中文\nsecond line\u001b[201~\u001b[F\r'],
    ])
  })

  it('preserves Codex multiline input and reconciles the native receipt by client ID', async () => {
    const action = vi.fn().mockResolvedValue({ state: 'accepted', turnId: 'turn-a' })
    const sessionId = 'codex-native-delivery'
    const store = useWorkspaceStore()
    store.workspace = workspace('D:/One')
    store.terminalSessions = [{ id: sessionId, title: 'Codex', providerKind: 'codex', cwd: 'D:/One' }]
    Object.defineProperty(backend, 'codexChatAction', { configurable: true, value: action })
    try {
      const text = '使用Agent-Updater\nSkill 文件：D:/One/SKILL.md\n第二行'
      expect(await store.sendTerminalConversationMessage(sessionId, text)).toBe(true)
      const send = action.mock.calls[0][1]
      expect(send).toMatchObject({ kind: 'send', text })
      expect(mocks.writeTerminalInput).not.toHaveBeenCalled()
      expect(pendingCliMessages(sessionId)[0]).toMatchObject({ id: send.clientId, turnId: 'turn-a', uncertain: false })
      const turn = { id: 'turn-a', prompt: text, startedAt: 0, completedAt: null, steps: [], answer: '', durationMs: null, interrupted: false }
      confirmCliMessages(sessionId, [{ ...turn, userMessages: [{ id: 'other', text, at: 0 }] }])
      expect(pendingCliMessages(sessionId)).toHaveLength(1)
      confirmCliMessages(sessionId, [{ ...turn, userMessages: [{ id: 'native', clientId: send.clientId, text, at: 0 }] }])
      expect(pendingCliMessages(sessionId)).toEqual([])
    } finally {
      Reflect.deleteProperty(backend, 'codexChatAction')
      forgetCliDelivery(sessionId)
    }
  })

  it('clears only the sent Codex draft as soon as the PTY accepts the submit sequence', async () => {
    forgetCliDelivery('session-main')
    const store = useWorkspaceStore()
    store.workspace = workspace('D:/One')
    store.terminalSessions = [{ id: 'session-main', title: 'Codex', providerKind: 'codex', cwd: 'D:/One' }]
    store.setTerminalDraft('session-main', 'hello')
    mocks.readCliChatUi.mockResolvedValue({ revision: 1, emptyPrompt: true, promptText: '', lines: [{ text: '›' }] })
    let finish!: () => void
    mocks.writeTerminalInput.mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve }))

    const send = store.sendTerminalConversationMessage('session-main', 'hello')
    await vi.advanceTimersByTimeAsync(0)
    expect(mocks.writeTerminalInput.mock.calls).toEqual([['session-main', '\u001b[200~hello\u001b[201~\u001b[F\r']])
    expect(store.terminalDrafts['session-main']).toBe('hello')

    store.setTerminalDraft('session-main', 'next draft')
    finish()

    await expect(send).resolves.toBe(true)
    expect(store.terminalDrafts['session-main']).toBe('next draft')
    expect(mocks.readCliChatUi).toHaveBeenCalledOnce()
    expect(mocks.readTerminalChatPage).toHaveBeenCalledOnce()
    expect(pendingCliMessages('session-main')).toEqual([expect.objectContaining({ text: 'hello', uncertain: false })])
  })

  it('cleans a nonempty Codex editor before pasting and submitting, and can preserve the frontend draft', async () => {
    forgetCliDelivery('session-main')
    const store = useWorkspaceStore()
    store.workspace = workspace('D:/One')
    store.terminalSessions = [{ id: 'session-main', title: 'Codex', providerKind: 'codex', cwd: 'D:/One' }]
    store.setTerminalDraft('session-main', 'desktop draft')
    mocks.readCliChatUi.mockResolvedValue({ revision: 1, emptyPrompt: false, promptText: 'stale', lines: [{ text: '› stale' }] })

    await expect(store.sendTerminalConversationMessage('session-main', '中文\r\nnext line', { preserveDraft: true })).resolves.toBe(true)

    expect(mocks.writeTerminalInput.mock.calls).toEqual([
      ['session-main', CODEX_CLEAR_DRAFT_INPUT],
      ['session-main', '\u001b[200~中文\nnext line\u001b[201~\u001b[F\r'],
    ])
    expect(store.terminalDrafts['session-main']).toBe('desktop draft')
  })

  it.each([
    { title: 'model menu', lines: ['Select model', '› 1. Current', '  2. Other', 'Enter to select · Esc to cancel'] },
    { title: 'question queue', lines: ['Queued follow-up inputs', 'shift+← to answer', '›'] },
  ])('keeps the draft when Codex has a $title open', async ({ lines }) => {
    forgetCliDelivery('session-main')
    const store = useWorkspaceStore()
    store.workspace = workspace('D:/One')
    store.terminalSessions = [{ id: 'session-main', title: 'Codex', providerKind: 'codex', cwd: 'D:/One' }]
    store.setTerminalDraft('session-main', 'hello')
    mocks.readCliChatUi.mockResolvedValue({ emptyPrompt: false, promptText: null, lines: lines.map(text => ({ text })) })

    await expect(store.sendTerminalConversationMessage('session-main', 'hello')).resolves.toBe(false)

    expect(mocks.writeTerminalInput).not.toHaveBeenCalled()
    expect(store.terminalDrafts['session-main']).toBe('hello')
  })

  it('does not clear native input typed while the initial log snapshot is in flight', async () => {
    forgetCliDelivery('session-main')
    const store = useWorkspaceStore()
    store.workspace = workspace('D:/One')
    store.terminalSessions = [{ id: 'session-main', title: 'Codex', providerKind: 'codex', cwd: 'D:/One' }]
    let finish!: (page: null) => void
    mocks.readTerminalChatPage.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    const send = store.sendTerminalConversationMessage('session-main', 'hello')
    await store.writeTerminalInput('manual input', 'session-main')
    finish(null)
    expect(await send).toBe(false)
    expect(mocks.writeTerminalInput.mock.calls).toEqual([['session-main', 'manual input']])
    expect(pendingCliMessages('session-main')[0]).toMatchObject({ text: 'hello', uncertain: true })
  })

  it('does not paste over native input queued while clearing the old CLI editor', async () => {
    forgetCliDelivery('session-main')
    const store = useWorkspaceStore()
    store.workspace = workspace('D:/One')
    store.terminalSessions = [{ id: 'session-main', title: 'Codex', providerKind: 'codex', cwd: 'D:/One' }]
    let finish!: () => void
    mocks.writeTerminalInput.mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve }))
    const send = store.sendTerminalConversationMessage('session-main', 'hello')
    await vi.advanceTimersByTimeAsync(0)
    const nativeInput = store.writeTerminalInput('manual input', 'session-main')
    finish()
    expect(await send).toBe(false)
    await nativeInput
    expect(mocks.writeTerminalInput.mock.calls).toEqual([['session-main', CODEX_CLEAR_DRAFT_INPUT], ['session-main', 'manual input']])
  })

  it('rejects overlapping sends across view changes and retains the in-flight message in session state', async () => {
    forgetCliDelivery('session-main')
    const store = useWorkspaceStore()
    store.workspace = workspace('D:/One')
    store.terminalSessions = [{ id: 'session-main', title: 'Codex', providerKind: 'codex', cwd: 'D:/One' }]
    mocks.readCliChatUi.mockResolvedValue({ emptyPrompt: true, lines: [{ text: '›' }] })
    let finish!: () => void
    mocks.writeTerminalInput.mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve }))
    const send = store.sendTerminalConversationMessage('session-main', 'hello')
    await vi.advanceTimersByTimeAsync(0)
    expect(await store.sendTerminalConversationMessage('session-main', 'hello')).toBe(false)
    expect(pendingCliMessages('session-main')).toHaveLength(1)
    finish()
    expect(await send).toBe(true)
    await vi.advanceTimersByTimeAsync(2000)
    expect(store.terminalConversationReplyPending['session-main']).toBe(false)
    expect(pendingCliMessages('session-main')[0].text).toBe('hello')
  })

  it('keeps a rejected message out of history and clears pending reply state', async () => {
    const store = useWorkspaceStore()
    store.workspace = workspace('D:/One')
    store.terminalSessions = [{ id: 'session-main', title: 'Claude', providerKind: 'claude', cwd: 'D:/One' }]
    store.terminalDrafts['session-main'] = 'keep this draft'
    store.setTerminalReplyPending('session-main', true)
    mocks.writeTerminalInput.mockRejectedValueOnce(new Error('PTY closed'))
    await expect(store.sendTerminalConversationMessage('session-main', 'keep this draft')).resolves.toBe(false)
    expect(store.terminalDrafts['session-main']).toBe('keep this draft')
    expect(store.terminalConversation['session-main'] ?? []).toEqual([])
    expect(store.terminalConversationReplyPending['session-main']).toBe(false)
  })

  it('sends up to five scheduled messages on time without clearing the current draft', async () => {
    const store = useWorkspaceStore()
    store.workspace = workspace('D:/One')
    store.terminalSessions = [{ id: 'session-main', title: 'Claude', providerKind: 'claude', cwd: 'D:/One' }]
    store.terminalDrafts['session-main'] = 'typing next message'

    expect(store.scheduleTerminalMessage('session-main', 'too soon', 0)).toBe(false)
    expect(store.scheduleTerminalMessage('session-main', 'too late', 361)).toBe(false)
    for (const minutes of [2, 1, 360, 30, 5]) {
      expect(store.scheduleTerminalMessage('session-main', `after ${minutes}`, minutes)).toBe(true)
    }
    expect(store.scheduleTerminalMessage('session-main', 'sixth', 1)).toBe(false)
    expect(store.scheduledTerminalMessages['session-main'].map((item) => item.text))
      .toEqual(['after 1', 'after 2', 'after 5', 'after 30', 'after 360'])

    await vi.advanceTimersByTimeAsync(59_000)
    expect(mocks.writeTerminalInput).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1_250)
    expect(mocks.writeTerminalInput).toHaveBeenCalledWith('session-main', 'after 1')
    expect(mocks.writeTerminalInput).toHaveBeenLastCalledWith('session-main', '\r')
    expect(store.terminalDrafts['session-main']).toBe('typing next message')
    expect(store.terminalConversation['session-main'].map((message) => message.content)).toEqual(['after 1'])
    expect(store.scheduledTerminalMessages['session-main']).toHaveLength(4)
  })

  it('replaces a scheduled message and its timer even when the queue is full', async () => {
    const store = useWorkspaceStore()
    store.workspace = workspace('D:/One')
    store.terminalSessions = [{ id: 'session-main', title: 'Claude', providerKind: 'claude', cwd: 'D:/One' }]
    for (const minutes of [1, 10, 20, 30, 40]) store.scheduleTerminalMessage('session-main', `after ${minutes}`, minutes)
    const original = store.scheduledTerminalMessages['session-main'][0]
    await vi.advanceTimersByTimeAsync(30_000)

    expect(store.scheduleTerminalMessage('session-main', 'edited message', 0, original.id)).toBe(false)
    expect(store.scheduleTerminalMessage('session-main', 'edited message', 2, original.id)).toBe(true)
    expect(store.scheduledTerminalMessages['session-main']).toHaveLength(5)
    expect(store.scheduledTerminalMessages['session-main'][0]).toMatchObject({
      id: original.id, text: 'edited message', dueAt: Date.now() + 120_000,
    })
    await vi.advanceTimersByTimeAsync(119_999)
    expect(mocks.writeTerminalInput).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(251)
    expect(mocks.writeTerminalInput.mock.calls).toEqual([
      ['session-main', '\u001b[F\u0015'], ['session-main', 'edited message'], ['session-main', '\r'],
    ])
    expect(store.scheduleTerminalMessage('session-main', 'already sent', 1, original.id)).toBe(false)
    store.clearScheduledTerminalMessages('session-main')
  })

  it('waits for a confirmed empty prompt in the background workspace and sends one message at a time', async () => {
    forgetCliDelivery('session-background')
    const store = useWorkspaceStore()
    store.workspace = workspace('D:/One')
    store.workspaceSnapshots = {
      'd:/two': {
        ...scopedState('D:/Two'),
        terminalSessions: [{ id: 'session-background', title: 'Codex', providerKind: 'codex', cwd: 'D:/Two' }],
      },
    }
    const view = (emptyPrompt: boolean, ...rows: string[]) => ({
      revision: 1, emptyPrompt, lines: rows.map((text) => ({ text, highlighted: false })),
    })
    const idle = view(true, '› Ask Codex a question')
    mocks.readCliChatUi.mockResolvedValue(view(true, '• Working (esc to interrupt)', '› Ask Codex a question'))
    expect(store.scheduleTerminalMessage('session-background', 'first follow-up', 0, undefined, true)).toBe(true)
    expect(store.scheduleTerminalMessage('session-background', 'second follow-up', 0, undefined, true)).toBe(true)
    await vi.advanceTimersByTimeAsync(4000)
    expect(mocks.writeTerminalInput).not.toHaveBeenCalled()

    mocks.readCliChatUi.mockResolvedValue(view(false, '› draft in the native CLI'))
    await vi.advanceTimersByTimeAsync(4000)
    expect(mocks.writeTerminalInput).not.toHaveBeenCalled()

    mocks.readCliChatUi.mockRejectedValue(new Error('screen unavailable'))
    await vi.advanceTimersByTimeAsync(2000)
    expect(mocks.writeTerminalInput).not.toHaveBeenCalled()

    mocks.readCliChatUi.mockResolvedValue(idle)
    await vi.advanceTimersByTimeAsync(3250)
    expect(mocks.writeTerminalInput.mock.calls).toEqual([
      ['session-background', '\u001b[200~first follow-up\u001b[201~\u001b[F\r'],
    ])
    mocks.readCliChatUi.mockResolvedValue(view(true, 'Queued follow-up inputs', 'shift+← to answer', '›'))
    await vi.advanceTimersByTimeAsync(4000)
    expect(mocks.writeTerminalInput).toHaveBeenCalledTimes(1)

    mocks.readCliChatUi.mockResolvedValue(idle)
    const completedAt = Date.now()
    mocks.readTerminalChatPage.mockResolvedValue({ transcript: { turns: [
      { id: 'scheduled-receipt', prompt: 'first follow-up', startedAt: completedAt, completedAt, steps: [] },
    ] } })
    await vi.advanceTimersByTimeAsync(3250)
    expect(mocks.writeTerminalInput.mock.calls.slice(1)).toEqual([
      ['session-background', '\u001b[200~second follow-up\u001b[201~\u001b[F\r'],
    ])
    expect(store.scheduledTerminalMessages['session-background']).toBeUndefined()
  })

  it('counts from Codex completion even when its previous answer contains the busy hint', async () => {
    forgetCliDelivery('session-main')
    const store = useWorkspaceStore()
    store.workspace = workspace('D:/One')
    store.terminalSessions = [{ id: 'session-main', title: 'Codex', providerKind: 'codex', cwd: 'D:/One' }]
    const screen = {
      emptyPrompt: true,
      lines: [{ text: '• The shortcut reads esc to interrupt', highlighted: false }, { text: '›', highlighted: false }],
    }
    mocks.readCliChatUi.mockResolvedValue(screen)
    const turn = { completedAt: null as number | null, interrupted: false }
    mocks.readTerminalChatPage.mockResolvedValue({ transcript: { turns: [turn] } })
    expect(store.scheduleTerminalMessage('session-main', 'follow-up', 1, undefined, true)).toBe(true)
    await vi.advanceTimersByTimeAsync(70_000)
    expect(store.scheduledTerminalMessages['session-main'][0].dueAt).toBeNull()
    expect(mocks.writeTerminalInput).not.toHaveBeenCalled()

    mocks.readCliChatUi.mockRejectedValue(new Error('terminal resize in progress'))
    turn.completedAt = Date.now()
    await vi.advanceTimersByTimeAsync(3000)
    expect(store.scheduledTerminalMessages['session-main'][0].dueAt).toBe(turn.completedAt + 60_000)
    mocks.readCliChatUi.mockResolvedValue(screen)
    await vi.advanceTimersByTimeAsync(56_999)
    expect(mocks.writeTerminalInput).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(251)
    expect(mocks.writeTerminalInput.mock.calls).toEqual([['session-main', '\u001b[200~follow-up\u001b[201~\u001b[F\r']])
  })

  it('ignores an in-flight idle read after editing and restarts the delay', async () => {
    forgetCliDelivery('session-main')
    const store = useWorkspaceStore()
    store.workspace = workspace('D:/One')
    store.terminalSessions = [{ id: 'session-main', title: 'Codex', providerKind: 'codex', cwd: 'D:/One' }]
    const idle = { revision: 1, emptyPrompt: true, lines: [{ text: '›', highlighted: false }] }
    let resolveRead!: (snapshot: typeof idle) => void
    mocks.readCliChatUi
      .mockResolvedValue(idle)
      .mockResolvedValueOnce(idle)
      .mockResolvedValueOnce(idle)
      .mockImplementationOnce(() => new Promise((resolve) => { resolveRead = resolve }))
    mocks.readTerminalChatPage.mockResolvedValue({ transcript: { turns: [{ completedAt: Date.now(), interrupted: false }] } })
    expect(store.scheduleTerminalMessage('session-main', 'original', 1, undefined, true)).toBe(true)
    const { id } = store.scheduledTerminalMessages['session-main'][0]
    await vi.advanceTimersByTimeAsync(2000)
    expect(mocks.readCliChatUi).toHaveBeenCalledTimes(3)
    expect(store.scheduleTerminalMessage('session-main', 'edited', 1, id, true)).toBe(true)
    resolveRead(idle)
    await vi.advanceTimersByTimeAsync(59_999)
    expect(mocks.writeTerminalInput).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(252)
    expect(mocks.writeTerminalInput.mock.calls).toEqual([['session-main', '\u001b[200~edited\u001b[201~\u001b[F\r']])
  })

  it('sends an edited scheduled message immediately only once and keeps the current draft', async () => {
    const store = useWorkspaceStore()
    store.workspace = workspace('D:/One')
    store.terminalSessions = [{ id: 'session-main', title: 'Codex', providerKind: 'codex', cwd: 'D:/One' }]
    store.terminalDrafts['session-main'] = 'keep typing'
    store.scheduleTerminalMessage('session-main', 'original message', 1)
    const { id } = store.scheduledTerminalMessages['session-main'][0]
    expect(await store.sendScheduledTerminalMessage('session-main', id, '  ')).toBe(false)
    expect(store.scheduledTerminalMessages['session-main']).toHaveLength(1)

    const send = store.sendScheduledTerminalMessage('session-main', id, 'edited immediate message')
    expect(await store.sendScheduledTerminalMessage('session-main', id, 'duplicate')).toBe(false)
    await vi.advanceTimersByTimeAsync(250)
    expect(await send).toBe(true)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(mocks.writeTerminalInput.mock.calls).toEqual([
      ['session-main', CODEX_CLEAR_DRAFT_INPUT], ['session-main', '\u001b[200~edited immediate message\u001b[201~\u001b[F\r'],
    ])
    expect(store.scheduledTerminalMessages['session-main']).toBeUndefined()
    expect(store.terminalDrafts['session-main']).toBe('keep typing')
  })

  it('delivers scheduled messages to background workspaces and cancels them when the session closes', async () => {
    const store = useWorkspaceStore()
    store.workspace = workspace('D:/One')
    store.terminalSessions = [{ id: 'session-main', title: 'Codex', providerKind: 'codex', cwd: 'D:/One' }]
    store.workspaceSnapshots = {
      'd:/two': {
        ...scopedState('D:/Two'),
        terminalSessions: [{ id: 'session-background', title: 'Claude', providerKind: 'claude', cwd: 'D:/Two' }],
      },
    }

    expect(store.scheduleTerminalMessage('session-background', 'background ping', 1)).toBe(true)
    expect(store.scheduleTerminalMessage('session-main', 'cancelled ping', 1)).toBe(true)
    await store.closeTerminalSession('session-main')
    expect(store.scheduledTerminalMessages['session-main']).toBeUndefined()

    await vi.advanceTimersByTimeAsync(60_250)
    expect(mocks.writeTerminalInput).toHaveBeenCalledWith('session-background', 'background ping')
    expect(mocks.writeTerminalInput).not.toHaveBeenCalledWith('session-main', 'cancelled ping')
    expect(store.workspaceSnapshots['d:/two'].terminalConversation?.['session-background']?.map((message) => message.content))
      .toEqual(['background ping'])
  })

  it('updates inactive and background terminal titles, including output before creation completes', async () => {
    const store = useWorkspaceStore()
    store.workspace = workspace('D:/One')
    store.terminalSessions = [{ id: 'title-active', title: 'Codex', providerKind: 'codex', cwd: 'D:/One' }]
    store.workspaceSnapshots = {
      'd:/two': {
        ...scopedState('D:/Two'),
        terminalSessions: [{ id: 'title-background', title: 'Claude', providerKind: 'claude', cwd: 'D:/Two' }],
      },
    }
    store.queueTerminalOutput('title-active', '\x1b]2;前台\x07')
    store.queueTerminalOutput('title-background', '\x1b]2;后台')
    store.queueTerminalOutput('title-background', '任务\x1b\\')
    expect(store.terminalSessions[0].terminalTitle).toBe('前台')
    expect(store.workspaceSnapshots['d:/two'].terminalSessions[0].terminalTitle).toBe('后台任务')

    store.queueTerminalOutput('title-new', '\x1b]0;启动标题\x07')
    store.terminalSessions.push({ id: 'title-new', title: 'Codex', providerKind: 'codex', cwd: 'D:/One' })
    store.setActiveTerminalSession('title-new')
    expect(store.activeCliTerminalSession?.terminalTitle).toBe('启动标题')
    await store.closeTerminalSession('title-new')
    store.terminalSessions.push({ id: 'title-new', title: 'Codex', providerKind: 'codex', cwd: 'D:/One' })
    store.setActiveTerminalSession('title-new')
    expect(store.activeCliTerminalSession?.terminalTitle).toBeUndefined()
  })

  it('batches terminal output and cancels queued replies when the session closes', async () => {
    const store = useWorkspaceStore()
    store.workspace = workspace('D:/One')
    store.terminalSessions = [{ id: 'session-main', title: 'Codex', providerKind: 'codex', cwd: 'D:/One' }]
    store.terminalConversation = {
      'session-main': [{ id: 'message-1', sessionId: 'session-main', role: 'user', content: '处理这个任务', timestamp: '2026-05-09T00:00:00Z' }],
    }
    store.terminalConversationReplyPending = { 'session-main': true }
    const planDetection = vi.spyOn(store, 'schedulePlanDetection')

    store.queueTerminalOutput('session-main', 'first ')
    store.queueTerminalOutput('session-main', 'second')
    await vi.advanceTimersByTimeAsync(79)

    expect(store.terminalConversation['session-main']).toHaveLength(1)
    expect(planDetection).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(1)
    expect(store.terminalConversation['session-main']).toHaveLength(2)
    expect(store.terminalConversation['session-main'][1]?.content).toContain('first second')
    expect(planDetection).toHaveBeenCalledTimes(1)
    expect(planDetection).toHaveBeenLastCalledWith('session-main', 'first second')

    store.queueTerminalOutput('session-main', ' tail')
    await store.closeTerminalSession('session-main')
    await vi.advanceTimersByTimeAsync(2000)
    expect(store.terminalConversation['session-main']).toBeUndefined()
    expect(store.terminalConversationReplyPending['session-main']).toBeUndefined()
    expect(planDetection).toHaveBeenCalledTimes(1)
  })

  it.each(['local', 'codex', 'claude'])('removes %s tabs on backend exit, including unknown exit codes', async (providerKind) => {
    const store = useWorkspaceStore()
    store.workspace = workspace('D:/One')
    store.terminalSessions = [{ id: 'local-ended', title: 'PowerShell', providerKind, cwd: 'D:/One' }]
    store.activeTerminalSessionId = 'local-ended'
    store.terminalDrafts['local-ended'] = '残留输入'

    mocks.isTauri.mockReturnValue(true)
    store.bindBackendEvents()
    const onExit = mocks.onTerminalExit.mock.calls.at(-1)![0]
    onExit({ sessionId: 'local-ended', exitCode: null })
    await Promise.resolve()

    expect(mocks.closeTerminal).toHaveBeenCalledWith('local-ended')
    expect(store.terminalSessions).toEqual([])
    expect(store.terminalDrafts['local-ended']).toBeUndefined()
    expect(store.activeTerminalSessionId).toBeNull()
    store.unbindBackendEvents()
  })

  it('splits one oversized terminal event into 64 KiB Plan-detection batches', async () => {
    const store = useWorkspaceStore()
    store.workspace = workspace('D:/One')
    store.terminalSessions = [{ id: 'session-main', title: 'Codex', providerKind: 'codex', cwd: 'D:/One' }]
    store.terminalConversation = {
      'session-main': [{ id: 'message-1', sessionId: 'session-main', role: 'user', content: '处理这个任务', timestamp: '2026-05-09T00:00:00Z' }],
    }
    store.terminalConversationReplyPending = { 'session-main': true }
    const planDetection = vi.spyOn(store, 'schedulePlanDetection')
    const output = 'x'.repeat(64 * 1024 + 1)

    store.queueTerminalOutput('session-main', output)
    await vi.advanceTimersByTimeAsync(80)

    expect(planDetection).toHaveBeenCalledTimes(1)
    expect(planDetection).toHaveBeenLastCalledWith('session-main', output.slice(0, 64 * 1024))

    await vi.advanceTimersByTimeAsync(15)
    expect(planDetection).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(planDetection).toHaveBeenCalledTimes(2)
    expect(planDetection).toHaveBeenLastCalledWith('session-main', 'x')
  })

  it('closing a CLI session removes related store state and active ids', async () => {
    const store = useWorkspaceStore()
    store.terminalSessions = [
      { id: 'cli-1', title: 'Codex', providerKind: 'codex', cwd: 'D:/One' },
      { id: 'cli-2', title: 'Claude', providerKind: 'claude', cwd: 'D:/One' },
    ]
    store.activeTerminalSessionId = 'cli-1'
    store.activeCliSessionId = 'cli-1'
    store.terminalDrafts['cli-1'] = 'draft'
    store.terminalConversation['cli-1'] = [{
      id: 'message-1',
      sessionId: 'cli-1',
      role: 'user',
      content: 'hello',
      timestamp: '2026-05-09T00:00:00Z',
    }]

    await store.closeTerminalSession('cli-1')

    expect(mocks.closeTerminal).toHaveBeenCalledWith('cli-1')
    expect(store.terminalSessions.map((session) => session.id)).toEqual(['cli-2'])
    expect(store.activeTerminalSessionId).toBe('cli-2')
    expect(store.activeCliSessionId).toBe('cli-2')
    expect(store.terminalDrafts['cli-1']).toBeUndefined()
    expect(store.terminalConversation['cli-1']).toBeUndefined()
  })

  it('does not write terminal input when any decision is still pending', async () => {
    const store = useWorkspaceStore()
    store.cliPlans = {
      'session-1': [planProposal('session-1', [
        { key: 'step-1', title: 'Step 1', question: 'Proceed?', yesText: 'do it', noText: 'skip this', recommendation: 'do it', choice: 'pending' },
        { key: 'step-2', title: 'Step 2', question: 'Confirm?', yesText: 'yes', noText: 'no', recommendation: 'yes', choice: 'yes' },
      ])],
    }

    await store.submitPlanProposal('session-1', 'plan-sample')

    expect(mocks.writeTerminalInput).not.toHaveBeenCalled()
    expect(store.cliPlans['session-1']).toHaveLength(1)
  })

  it('writes terminal input when all decisions are non-pending', async () => {
    const store = useWorkspaceStore()
    store.cliPlans = {
      'session-1': [planProposal('session-1', [
        { key: 'step-1', title: 'Step 1', question: 'Proceed?', yesText: 'do it', noText: 'skip this', recommendation: 'do it', choice: 'yes' },
      ])],
    }

    await store.submitPlanProposal('session-1', 'plan-sample')

    expect(mocks.writeTerminalInput).toHaveBeenCalledWith(
      'session-1',
      expect.stringContaining('采纳：do it'),
    )
    expect(mocks.writeTerminalInput.mock.calls[0][1]).toContain('请据此继续。')
  })

  it('includes the selected choice note in the plan receipt', async () => {
    const store = useWorkspaceStore()
    store.cliPlans = {
      'session-1': [planProposal('session-1', [
        { key: 'step-1', title: 'Step 1', question: 'Proceed?', yesText: 'do it', noText: 'skip this', recommendation: 'do it', choice: 'yes' },
      ])],
    }

    store.setPlanDecisionChoiceNote('session-1', 'plan-sample', 'step-1', 'yes', '只做最小改动')
    await store.submitPlanProposal('session-1', 'plan-sample')

    expect(mocks.writeTerminalInput.mock.calls[0][1]).toContain('补充：只做最小改动')
  })

  it('removes the plan from cliPlans on dismiss', () => {
    const store = useWorkspaceStore()
    store.cliPlans = {
      'session-1': [planProposal('session-1')],
    }

    store.dismissPlanProposal('session-1', 'plan-sample')

    expect(store.cliPlans['session-1'] ?? []).toHaveLength(0)
  })

  it('updates a decision choice via setPlanDecisionChoice', () => {
    const store = useWorkspaceStore()
    store.cliPlans = {
      'session-1': [planProposal('session-1')],
    }

    store.setPlanDecisionChoice('session-1', 'plan-sample', 'step-1', 'no')

    const decision = store.cliPlans['session-1'][0].decisions[0]
    expect(decision.choice).toBe('no')
  })
})


describe('file search request lifecycle', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.useFakeTimers()
    mocks.searchProjectFiles.mockReset()
    mocks.cancelProjectSearch.mockClear()
  })
  afterEach(() => vi.useRealTimers())

  it('only searches the latest input after one short debounce', async () => {
    const store = useWorkspaceStore()
    store.workspace = workspace('D:/project')
    mocks.searchProjectFiles.mockResolvedValue({ files: [], textMatches: [] })
    const first = store.searchProject('app', 'app', { fileNameOnly: true })
    await vi.advanceTimersByTimeAsync(60)
    const last = store.searchProject('AppTopBar', 'AppTopBar', { fileNameOnly: true })
    await vi.advanceTimersByTimeAsync(120)
    await Promise.all([first, last])
    expect(mocks.searchProjectFiles).toHaveBeenCalledTimes(1)
    expect(mocks.searchProjectFiles).toHaveBeenCalledWith('AppTopBar', ['D:/project'], {
      fileNameOnly: true, includeText: false, limit: 80,
    }, 'workspace-file-search')
    store.cancelSearch()
    expect(mocks.cancelProjectSearch).toHaveBeenCalledWith('workspace-file-search')
  })

  it('does not restore results or reopen the dropdown after dismissal', async () => {
    const store = useWorkspaceStore()
    store.workspace = workspace('D:/project')
    let finish!: (value: unknown) => void
    mocks.searchProjectFiles.mockImplementation(() => new Promise(resolve => { finish = resolve }))
    const pending = store.searchProject('app')
    await vi.advanceTimersByTimeAsync(120)
    store.cancelSearch()
    store.searchOpen = false
    finish({ files: [{ path: 'D:/project/app.vue', name: 'app.vue', relativePath: 'app.vue' }], textMatches: [] })
    await pending
    expect(store.searchResults).toBeNull()
    expect(store.searchOpen).toBe(false)
    expect(store.searchLoading).toBe(false)
  })
})

describe('editor asynchronous ownership', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    mocks.writeEditorFile.mockReset().mockResolvedValue(undefined)
    mocks.readEditorFile.mockReset().mockImplementation(async path => ({ content: await mocks.readFile(path), encoding: 'utf-8' }))
  })
  it.each(['saveTab', 'saveAllTabs'] as const)('%s keeps edits made during a save dirty and serializes subsequent saves', async (action) => {
    const store = useWorkspaceStore()
    store.settings.autoSave = 'off'
    store.tabs = [textTab('a', 'D:/One/a.txt', true, 'A')]
    vi.spyOn(store, 'loadDirectory').mockResolvedValue(undefined)
    let finish!: () => void
    let finishSecond!: () => void
    mocks.writeEditorFile.mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve }))
      .mockImplementationOnce(() => new Promise<void>(resolve => { finishSecond = resolve }))
    const save = () => action === 'saveTab' ? store.saveTab('a') : store.saveAllTabs()
    const first = save()
    await Promise.resolve()
    await Promise.resolve()
    store.updateTabContent('a', 'B')
    const second = save()
    expect(mocks.writeEditorFile).toHaveBeenCalledTimes(1)
    finish()
    await first
    expect(store.tabs[0]?.lastKnownDiskContent).toBe('A')
    expect(store.tabs[0]?.isDirty).toBe(true)
    finishSecond()
    await second
    expect(mocks.writeEditorFile.mock.calls.map(call => call[1])).toEqual(['A', 'B'])
    expect(store.tabs[0]?.lastKnownDiskContent).toBe('B')
    expect(store.tabs[0]?.isDirty).toBe(false)
  })
  it('deduplicates concurrent opens and lets only the latest request select a tab', async () => {
    const store = useWorkspaceStore()
    const reads = new Map<string, (value: {content: string; encoding: string}) => void>()
    mocks.readEditorFile.mockImplementation(path => new Promise(resolve => { reads.set(path, resolve) }))
    const options = { revealInExplorer: false, skipWorkspaceWatchSync: true, recordOpen: false }
    const first = store.openFile('D:/One/a.txt', options)
    const second = store.openFile('D:/One/b.txt', options)
    reads.get('D:/One/b.txt')!({ content: 'B', encoding: 'utf-8' })
    await second
    reads.get('D:/One/a.txt')!({ content: 'A', encoding: 'utf-8' })
    await first
    expect(store.activeTab?.path).toBe('D:/One/b.txt')
    const opened = store.openFile('D:/One/c.txt', options)
    const resolveFirst = reads.get('D:/One/c.txt')!
    const duplicate = store.openFile('D:/One/c.txt', options)
    const resolveSecond = reads.get('D:/One/c.txt')!
    resolveSecond({ content: 'C', encoding: 'utf-8' })
    await duplicate
    resolveFirst({ content: 'C', encoding: 'utf-8' })
    await opened
    expect(store.tabs.filter(tab => tab.path === 'D:/One/c.txt')).toHaveLength(1)
  })
  it('drops a completed read after the workspace tabs are replaced', async () => {
    const store = useWorkspaceStore()
    let finish!: (value: {content: string; encoding: string}) => void
    mocks.readEditorFile.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    const pending = store.openFile('D:/One/a.txt', { revealInExplorer: false })
    store.tabs = []
    finish({ content: 'old workspace', encoding: 'utf-8' })
    expect(await pending).toBe(false)
    expect(store.tabs).toEqual([])
  })
})


it('rescans every cached directory with bounded concurrency and rechecks open tabs', async () => {
  setActivePinia(createPinia())
  const store = useWorkspaceStore()
  store.workspace = workspace('D:/One')
  store.tabs = [textTab('a', 'D:/One/a.txt', false)]
  const dirs = Array.from({ length: 10 }, (_, index) => `D:/One/dir${index}`)
  for (const path of dirs) store.directoryCache[path] = { path, entries: [] }
  store.expandedPaths = ['D:/One/expanded']
  let active = 0
  let maximum = 0
  const load = vi.spyOn(store, 'loadDirectory').mockImplementation(async () => {
    active += 1
    maximum = Math.max(maximum, active)
    await Promise.resolve()
    active -= 1
  })
  const reload = vi.spyOn(store, 'reloadOpenTabsForChangedPaths').mockResolvedValue(undefined)
  await store.applyWorkspaceFilesChangedEvents('d:/one', [{ rootPath: 'D:/One', changedPaths: ['D:/One'], affectedDirectories: ['D:/One'], kind: 'rescan', sequence: 1 }])
  expect(load.mock.calls.map(call => call[0])).toEqual(expect.arrayContaining([...dirs, 'D:/One', 'D:/One/expanded']))
  expect(maximum).toBe(4)
  expect(Object.keys(store.directoryCache)).toEqual([])
  expect(reload).toHaveBeenCalledWith(store.tabs, new Set(['d:/one', 'd:/one/a.txt']))
})


it('live save is opt-in per tab and never saves a different selected file', async () => {
  vi.useFakeTimers()
  try {
    setActivePinia(createPinia())
    const store = useWorkspaceStore()
    store.settings.autoSave = 'off'
    store.tabs = [textTab('a', 'D:/One/a.txt', false, 'A'), textTab('b', 'D:/One/b.txt', false, 'B')]
    store.tabs[0].encoding = 'gb18030'
    store.activeTabId = 'a'
    vi.spyOn(store, 'loadDirectory').mockResolvedValue(undefined)
    mocks.writeEditorFile.mockResolvedValue(undefined)
    mocks.writeEditorFile.mockClear()
    store.updateTabContent('a', 'manual')
    await vi.advanceTimersByTimeAsync(400)
    expect(mocks.writeEditorFile).not.toHaveBeenCalled()
    store.setTabRealtimeSave('a', true)
    store.updateTabContent('a', 'latest')
    await vi.advanceTimersByTimeAsync(300)
    expect(mocks.writeEditorFile).toHaveBeenCalledTimes(1)
    expect(mocks.writeEditorFile).toHaveBeenCalledWith('D:/One/a.txt', 'latest', 'gb18030')
    expect(store.tabs[0].isDirty).toBe(false)
    store.updateTabContent('a', 'pending')
    store.activeTabId = 'b'
    store.updateTabContent('b', 'manual B')
    await vi.advanceTimersByTimeAsync(400)
    expect(mocks.writeEditorFile).toHaveBeenCalledTimes(1)
    expect(store.tabs[1].realtimeSave).toBeUndefined()
    store.activeTabId = 'a'
    store.updateTabContent('a', 'disabled')
    store.setTabRealtimeSave('a', false)
    await vi.advanceTimersByTimeAsync(400)
    expect(mocks.writeEditorFile).toHaveBeenCalledTimes(1)
  } finally {
    vi.useRealTimers()
  }
})

it('keeps new input when a watcher disk read completes later', async () => {
  setActivePinia(createPinia())
  const store = useWorkspaceStore()
  store.settings.autoSave = 'off'
  store.tabs = [textTab('a', 'D:/One/a.txt', false, 'A')]
  let finish!: (value: { content: string; encoding: string }) => void
  mocks.readEditorFile.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
  const pending = store.reloadOpenTabsForChangedPaths(store.tabs, new Set(['d:/one/a.txt']))
  store.updateTabContent('a', 'new input')
  finish({ content: 'older disk', encoding: 'utf-8' })
  await pending
  expect(store.tabs[0]?.content).toBe('new input')
  expect(store.tabs[0]?.isDirty).toBe(true)
})


it('save as preserves newer input while recording the written snapshot', async () => {
  setActivePinia(createPinia())
  const store = useWorkspaceStore()
  store.settings.autoSave = 'off'
  store.tabs = [textTab('a', 'D:/One/a.txt', true, 'A')]
  vi.spyOn(store, 'loadDirectory').mockResolvedValue(undefined)
  mocks.pickSaveFilePath.mockResolvedValueOnce('D:/One/new.txt')
  let finish!: () => void
  mocks.writeEditorFile.mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve }))
  const pending = store.saveTabAs('a')
  for (let index = 0; index < 5; index += 1) await Promise.resolve()
  store.updateTabContent('a', 'B')
  finish()
  expect(await pending).toBe(true)
  expect(store.tabs[0]).toMatchObject({ path: 'D:/One/new.txt', content: 'B', lastKnownDiskContent: 'A', isDirty: true })
})


it.each(['workspace', 'application'] as const)('keeps %s open when editing continues during save on close', async scope => {
  setActivePinia(createPinia())
  const store = useWorkspaceStore()
  store.settings.autoSave = 'off'
  store.workspace = workspace('D:/One')
  store.openWorkspacePaths = ['D:/One']
  store.tabs = [textTab('a', 'D:/One/a.txt', true, 'A')]
  let finish!: () => void
  mocks.writeEditorFile.mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve }))
  const pending = scope === 'workspace' ? store.closeWorkspaceTab('D:/One', 'save') : store.saveDirtyTextTabs()
  for (let index = 0; index < 5; index += 1) await Promise.resolve()
  store.updateTabContent('a', 'B')
  finish()
  expect(await pending).toBe(false)
  expect(store.openWorkspacePaths).toEqual(['D:/One'])
  expect(store.workspace?.rootPath).toBe('D:/One')
  expect(store.tabs[0]).toMatchObject({ content: 'B', lastKnownDiskContent: 'A', isDirty: true })
})

it.each(['workspace', 'application'] as const)('rechecks earlier tabs before closing the %s', async scope => {
  setActivePinia(createPinia())
  const store = useWorkspaceStore()
  store.settings.autoSave = 'off'
  store.workspace = workspace('D:/One')
  store.openWorkspacePaths = ['D:/One']
  store.tabs = [textTab('a', 'D:/One/a.txt', true, 'A'), textTab('b', 'D:/One/b.txt', true, 'X')]
  vi.spyOn(store, 'loadDirectory').mockResolvedValue(undefined)
  let finish!: () => void
  mocks.writeEditorFile.mockResolvedValueOnce(undefined).mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve }))
  const pending = scope === 'workspace' ? store.closeWorkspaceTab('D:/One', 'save') : store.saveDirtyTextTabs()
  for (let index = 0; index < 20; index += 1) await Promise.resolve()
  expect(store.tabs[0].isDirty).toBe(false)
  store.updateTabContent('a', 'B')
  finish()
  expect(await pending).toBe(false)
  expect(store.tabs[0]).toMatchObject({ content: 'B', lastKnownDiskContent: 'A', isDirty: true })
})
