import { createApp, h, shallowRef } from 'vue'
import SuperhighUiDocument from '@/components/SuperhighUiDocument.vue'
import NativeUiEditor from './NativeUiEditor.vue'
import { embeddedEditorHost } from './embeddedEditor'
import type { UiDocumentHost, UiDocumentTab } from '@/lib/superhighUiDocumentHost'
import { typographyCssVariables } from '@/lib/typography'
import type { WorkspaceFilesChangedEvent } from '@/types'
import '@/styles.css'
import '@/superhigh-ui.css'
import './document.css'

const tab = shallowRef<UiDocumentTab>()
const listeners = new Set<(event: WorkspaceFilesChangedEvent) => void>()
const editors = new Map<string, (data: unknown) => void>()
const editorFileListeners = new Set<(paths: string[], kind: string) => void>()
const editorTheme = shallowRef<Record<string, unknown>>({})
const pending = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>()
let workspace = ''
let channel = ''
let sequence = 0

function request<T>(method: string, args: object = {}): Promise<T> {
  return new Promise((resolve, reject) => {
    const id = ++sequence
    pending.set(id, { resolve: value => resolve(value as T), reject })
    window.parent.postMessage({ type: 'iui-document:request', nativeChannel: channel, id, method, args }, '*')
  })
}

const host: UiDocumentHost = {
  rootPath: () => workspace,
  readFile: path => request('read', { path }),
  writeFile: (path, content, previous) => request('state', { path, content, previous }),
  readMediaAsDataUrl: path => request('media', { path }),
  readImageAsDataUrl: path => request('media', { path }),
  readMediaPreview: async path => ({ url: await request('media', { path }) }),
  openUrl: url => request('url', { url }),
  openFile: target => request('open', target),
  onFilesChanged: async handler => {
    listeners.add(handler)
    return () => { listeners.delete(handler) }
  },
  watchFiles: (_owner, _root, paths) => request('watch', { paths }),
  submitDraft: (_path, text) => request('draft', { text }),
  saveSource: (content, previous) => request('saveSource', { content, previous }),
  immediateState: true,
  editorComponent: NativeUiEditor,
}

function applyTheme(theme: { vars?: Record<string, string>; colorScheme?: string; fontFaces?: string }) {
  editorTheme.value = { ...theme, type: 'superhigh-editor:theme' }
  const root = document.documentElement
  root.style.colorScheme = theme.colorScheme ?? 'dark'
  for (const [name, value] of Object.entries({ ...typographyCssVariables(), ...theme.vars })) {
    root.style.setProperty(name, value)
  }
  const fontStyle = document.getElementById('native-iui-fonts') ?? document.createElement('style')
  fontStyle.id = 'native-iui-fonts'
  fontStyle.textContent = theme.fontFaces ?? ''
  document.head.append(fontStyle)
}

window.addEventListener('message', ({ source, data }) => {
  if (source !== window.parent || !data || typeof data !== 'object') return
  if (data.type === 'iui-document:init') {
    channel = data.nativeChannel
    workspace = data.workspace
    host.componentDrag = data.cliDrop ? event => request('componentDrag', event) : undefined
    applyTheme(data.theme)
    tab.value = { id: data.path, path: data.path, content: data.content }
  } else if (data.type === 'superhigh-editor:theme') {
    applyTheme(data)
  } else if (data.type === 'iui-document:source' && tab.value) {
    tab.value = { ...tab.value, content: data.content }
  } else if (data.type === 'iui-document:files') {
    for (const listener of listeners) listener(data.event)
  } else if (data.type === 'iui-document:editor-event') {
    editors.get(data.editor)?.(data.message)
  } else if (data.type === 'iui-document:editor-files') {
    for (const listener of editorFileListeners) listener(data.paths, data.kind)
  } else if (data.type === 'iui-document:reply') {
    const waiting = pending.get(data.id)
    if (!waiting) return
    pending.delete(data.id)
    if (data.error) waiting.reject(new Error(data.error))
    else waiting.resolve(data.result)
  }
})

createApp({ render: () => tab.value ? h(SuperhighUiDocument, { tab: tab.value, host }) : null })
  .provide(embeddedEditorHost, {
    theme: () => editorTheme.value,
    rootPath: () => workspace,
    request,
    subscribe(editor, listener) {
      editors.set(editor, listener)
      return () => editors.delete(editor)
    },
    onFiles(listener) {
      editorFileListeners.add(listener)
      return () => editorFileListeners.delete(listener)
    },
  })
  .mount('#app')
window.parent.postMessage({ type: 'iui-document:ready' }, '*')
