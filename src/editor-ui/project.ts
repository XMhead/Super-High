import type { EmbeddedEditor, EmbeddedEditorHost } from './embeddedEditor'
import { mountNativeEditorFrame } from './nativeEditorFrame'

const frame = document.querySelector('iframe')!
const error = document.querySelector('#error')!
let editor: EmbeddedEditor | undefined
let root = ''
let theme: Record<string, unknown> = {}
let subscription: ((data: unknown) => void) | undefined
let watcher: ((paths: string[], kind: string) => void) | undefined
let sequence = 0
const pending = new Map<string, { resolve(value: unknown): void; reject(error: Error): void }>()

const host: EmbeddedEditorHost = {
  rootPath: () => root,
  theme: () => theme,
  async request<T>(method: string, args: object) {
    if (method === 'editorOpen') return editor as T
    if (method === 'editorClose') return undefined as T
    const request: Record<string, unknown> = method === 'editorRequest'
      ? (args as { request: Record<string, unknown> }).request
      : { type: 'native-editor:host', method, args }
    const requestId = typeof request.requestId === 'string' ? request.requestId : `native-${++sequence}`
    return new Promise<T>((resolve, reject) => {
      pending.set(requestId, { resolve: value => resolve(value as T), reject })
      window.parent.postMessage({ ...request, requestId, nativeChannel: editor!.id }, '*')
    })
  },
  subscribe(_editor, listener) {
    subscription = listener
    return () => { subscription = undefined }
  },
  onFiles(listener) {
    watcher = listener
    return () => { watcher = undefined }
  },
  ready(editor) {
    window.parent.postMessage({ type: 'superhigh-editor:preview-ready', nativeChannel: editor }, '*')
  },
}

function applyTheme(next: { vars?: Record<string, string>; colorScheme?: string; fontFaces?: string }) {
  theme = next
  const rootStyle = document.documentElement.style
  rootStyle.colorScheme = next.colorScheme ?? 'dark'
  for (const [name, value] of Object.entries(next.vars ?? {})) rootStyle.setProperty(name, value)
  const fonts = document.getElementById('native-project-fonts') ?? document.createElement('style')
  fonts.id = 'native-project-fonts'
  fonts.textContent = next.fontFaces ?? ''
  document.head.append(fonts)
}

window.addEventListener('message', ({ source, data }) => {
  if (source !== window.parent || !data || typeof data.type !== 'string') return
  if (data.type === 'native-editor:init' && !editor) {
    const opened: EmbeddedEditor = data.editor
    editor = opened
    root = data.workspace
    applyTheme(data.theme)
    mountNativeEditorFrame(frame, opened.path, host, () => ({}), message => { error.textContent = message })
  } else if (data.type === 'native-editor:files') {
    watcher?.(data.paths, data.kind)
  } else if (typeof data.requestId === 'string' && pending.has(data.requestId)) {
    const waiting = pending.get(data.requestId)!
    pending.delete(data.requestId)
    if (data.type.endsWith('-error')) waiting.reject(new Error(data.error))
    else waiting.resolve(data.result)
  } else {
    if (data.type === 'superhigh-editor:theme') applyTheme(data)
    subscription?.(data)
  }
})

window.parent.postMessage({ type: 'native-editor:ready' }, '*')
