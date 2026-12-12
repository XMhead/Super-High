import { installNativeScrollSpeed, normalizeScrollSpeed } from '@/lib/scrollSpeed'
import { findPluginPreviewProvider, pluginPreviewExtensions, registerPluginPreviewProvider, type PluginPreviewProvider, type PluginPreviewTab, type PluginPreviewInstance } from '@/lib/pluginPreviewProviders'
import { createPluginRuntime, type RegisteredPluginEditorTab } from '@/lib/pluginRuntime'
import type { PluginListResponse, PluginShellExecResult, PluginWorkspaceContext } from '@/types'

type Catalog = { catalog: PluginListResponse; workspace: PluginWorkspaceContext; reload: string[] }
type Mounted = {
  tab: RegisteredPluginEditorTab
  node: HTMLElement
  lifecycle: ReturnType<RegisteredPluginEditorTab['mount']>
  visible: boolean
}

const tabs = document.querySelector('#tabs')!
const error = document.querySelector<HTMLElement>('#error')!
const fonts = document.createElement('style')
document.head.append(fonts)

let scrollSpeed = 100
const stopScrollSpeed = installNativeScrollSpeed(() => scrollSpeed)
let channel = ''
let workspaceMode = false
let activeProvider: string | null = null
const providerListeners = new Set<(provider: string | null) => void>()
let preview: PluginPreviewTab | null = null
let previewMount: { provider: PluginPreviewProvider; tab: PluginPreviewTab; node: HTMLElement; instance?: PluginPreviewInstance } | undefined

function releasePreview() {
  const entry = previewMount
  previewMount = undefined
  if (!entry) return
  try { entry.instance?.dispose?.() } catch (cause) { console.error(cause) }
  finally { entry.node.remove() }
}

function reconcilePreview() {
  const tab = preview
  const provider = tab && findPluginPreviewProvider(tab.path)
  if (!tab || !provider || previewMount?.provider !== provider || previewMount.tab.path !== tab.path) releasePreview()
  if (!tab || !provider) return
  if (previewMount) {
    const old = previewMount.tab
    if (old.content === tab.content && old.isDirty === tab.isDirty) return
    if (previewMount.instance?.update) {
      previewMount.instance.update(tab)
      previewMount.tab = tab
      return
    }
    releasePreview()
  }
  const node = document.createElement('section')
  tabs.append(node)
  try {
    const instance = provider.mount(node, tab)
    previewMount = { node, provider, tab, instance: instance || undefined }
  } catch (error) {
    node.remove()
    throw error
  }
}

let catalog: Catalog | undefined
let selected: string | null = null
let visible = false
let disposed = false
let updating = false
let refresh = Promise.resolve()
let sequence = 0
const mounted = new Map<string, Mounted>()
const requestedTabs = new Set<string>()
const waiting = new Map<number, { resolve(value: unknown): void; reject(error: Error): void }>()

function send(type: string, payload: object = {}) {
  window.parent.postMessage({ ...payload, type, nativeChannel: channel }, '*')
}

function request<T>(operation: string, payload: object = {}): Promise<T> {
  if (disposed) return Promise.reject(new Error('插件窗口已关闭'))
  const requestId = ++sequence
  return new Promise((resolve, reject) => {
    waiting.set(requestId, { resolve: value => resolve(value as T), reject })
    send('plugins:request', { ...payload, operation, requestId })
  })
}

function report(cause: unknown) {
  error.textContent = cause instanceof Error ? cause.message : String(cause)
  error.hidden = false
}

function release(id: string, entry: Mounted) {
  mounted.delete(id)
  try {
    entry.lifecycle.dispose()
  } catch (cause) {
    console.error('释放插件标签失败', cause)
  } finally {
    entry.node.remove()
  }
}

function reconcile() {
  if (disposed || updating) return
  if (workspaceMode) {
    error.hidden = true
    try { reconcilePreview() } catch (cause) { report(cause) }
    send('plugins:state', { commands: runtime.getCommands(), cards: runtime.getPanelCards(), extensions: pluginPreviewExtensions(),
      running: runtime.getStatuses().filter(plugin => plugin.status === 'loaded' || plugin.status === 'failed')
        .map(({ id, name, error }) => ({ id, name, error })) })
    return
  }
  const entries = runtime.getEditorTabs()
  const byId = new Map(entries.map(tab => [tab.id, tab]))
  for (const [id, entry] of mounted) {
    if (byId.get(id) !== entry.tab || !requestedTabs.has(id)) release(id, entry)
  }
  for (const id of requestedTabs) {
    if (!byId.has(id)) requestedTabs.delete(id)
  }
  error.hidden = true
  if (visible && selected && !mounted.has(selected)) {
    const tab = byId.get(selected)
    if (tab && requestedTabs.has(selected)) {
      const node = document.createElement('section')
      tabs.append(node)
      try {
        const lifecycle = tab.mount(node)
        mounted.set(selected, { tab, node, lifecycle, visible: false })
      } catch (cause) {
        node.remove()
        report(cause)
      }
    }
  }
  for (const [id, entry] of mounted) {
    const next = visible && selected === id
    entry.node.hidden = !next
    if (entry.visible !== next) {
      entry.visible = next
      try { entry.lifecycle.setVisible(next) } catch (cause) { report(cause) }
    }
  }
  send('plugins:state', {
    tabs: entries.map(({ id, title, source, pluginId }) => ({ id, title, source, pluginId })),
    running: runtime.getStatuses().filter(plugin => plugin.status === 'loaded' || plugin.status === 'failed')
      .map(({ id, name, error }) => ({ id, name, error })),
  })
}

let runtime: ReturnType<typeof createPluginRuntime>
function makeRuntime() {
  return createPluginRuntime({
    editorWindow: !workspaceMode,
    host: "gpui",
    listPlugins: async () => catalog!.catalog,
    readPluginAsset: (pluginId, relativePath) => request<string>('asset', { pluginId, relativePath }),
    execPluginShell: options => request<PluginShellExecResult>('shell', {
      options: { captureToFile: true, ...options },
    }),
    getUnsafe: plugin => ({
      window, document,
      ...(plugin.id === 'dsh-web' ? {
        backend: {
          showDshWebview: (url: string, bounds: object, theme: object) => request('dsh-show', { url, bounds, theme }),
          hideDshWebview: () => request('dsh-hide'),
        },
      } : {}),
  }),
  getWorkspaceApi: () => ({
    rootPath: catalog!.workspace.rootPath,
    name: catalog!.workspace.name,
    exists: (path: string) => request<boolean>('exists', { path }),
    list: (path = '') => request('list', { path }),
    readText: (path: string) => request<string>('read', { path }),
    copyPath: (path: string, line?: number) => request('copy-path', { path, line }),
    openFile: (path: string, line?: number) => request('open-file', { path, line }),
  }),
  getEditorApi: () => ({}),
  ...(workspaceMode ? {
    terminal: {
      activeProvider: () => activeProvider,
      onActiveProviderChanged: (listener: (provider: string | null) => void) => {
        providerListeners.add(listener)
        return () => { providerListeners.delete(listener) }
      },
    },
    registerPreviewProvider: (provider: PluginPreviewProvider) => {
      const unregister = registerPluginPreviewProvider(provider)
      reconcile()
      return () => { unregister(); reconcile() }
    },
  } : {}),
  showToast: message => send('plugins:toast', { message }),
  confirm: message => request('confirm', { message }),
  onChanged: reconcile,
  })
}

function dispose() {
  if (disposed) return
  disposed = true
  stopScrollSpeed()
  for (const [id, entry] of mounted) release(id, entry)
  releasePreview()
  runtime?.disposeAll()
  for (const entry of waiting.values()) entry.reject(new Error('插件窗口已关闭'))
  waiting.clear()
}

window.addEventListener('message', ({ source, data }) => {
  if (source !== window.parent || !data || typeof data.type !== 'string') return
  if (data.type === 'plugins:init') {
    if (channel) return
    channel = data.nativeChannel
    workspaceMode = data.workspaceMode === true
    runtime = makeRuntime()
    send('plugins:connected')
  } else if (data.type === 'plugins:scroll-speed' && channel) {
    scrollSpeed = normalizeScrollSpeed(data.percent)
  } else if (data.type === 'plugins:terminal' && workspaceMode) {
    const provider = typeof data.provider === 'string' ? data.provider : null
    if (provider === activeProvider) return
    activeProvider = provider
    for (const listener of [...providerListeners]) {
      try { listener(provider) } catch (cause) { console.error(cause) }
    }
  } else if (data.type === 'plugins:catalog') {
    const next: Catalog = data
    refresh = refresh.then(async () => {
      if (disposed) return
      const workspaceChanged = catalog?.workspace.rootPath !== next.workspace.rootPath
      if (workspaceMode && workspaceChanged) {
        updating = true
        releasePreview()
        runtime.disposeAll()
      }
      catalog = next
      updating = true
      try {
        if (workspaceMode && next.reload.length) releasePreview()
        // Unmount before the underlying module is deactivated, then restore the selected tab.
        for (const [id, entry] of mounted) {
          const plugin = next.catalog.plugins.find(item => item.id === entry.tab.pluginId)
          if (!plugin || plugin.status !== 'matched' || next.reload.includes(plugin.id)) release(id, entry)
        }
        await runtime.refresh(next.workspace, [], new Set(next.reload))
      } finally {
        updating = false
        reconcile()
      }
    }).catch(report)
  } else if (data.type === 'plugins:preview' && workspaceMode) {
    preview = data.tab
    if (!updating && !disposed) {
      error.hidden = true
      try { reconcilePreview() } catch (cause) { report(cause) }
    }
  } else if (data.type === 'plugins:command' && workspaceMode) {
    void runtime.runCommand(data.id).catch(cause => send('plugins:toast', { message: cause instanceof Error ? cause.message : String(cause) }))
  } else if (data.type === 'plugins:selection') {
    selected = data.id
    visible = data.visible
    if (selected) requestedTabs.add(selected)
    reconcile()
  } else if (data.type === 'plugins:close') {
    requestedTabs.delete(data.id)
    if (selected === data.id) selected = null
    reconcile()
  } else if (data.type === 'plugins:dispose') {
    dispose()
    send('plugins:disposed')
  } else if (data.type === 'plugins:reply') {
    const pending = waiting.get(data.requestId)
    if (!pending) return
    waiting.delete(data.requestId)
    if (data.error) pending.reject(new Error(data.error))
    else pending.resolve(data.result)
  } else if (data.type === 'superhigh-editor:theme') {
    const rootStyle = document.documentElement.style
    rootStyle.colorScheme = data.colorScheme ?? 'dark'
    for (const [name, value] of Object.entries<string>(data.vars ?? {})) rootStyle.setProperty(name, value)
    fonts.textContent = data.fontFaces ?? ''
  }
})

window.addEventListener('pagehide', dispose, { once: true })
send('plugins:ready')
