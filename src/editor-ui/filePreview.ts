import { createApp, defineAsyncComponent, h, ref, shallowRef, watch } from 'vue'
import { backend } from '@/lib/tauri'
import type { MediaViewerHost } from '@/lib/mediaViewerHost'
import { installNativeScrollSpeed, normalizeScrollSpeed } from '@/lib/scrollSpeed'
import EditorMediaPreview from '@/components/EditorMediaPreview.vue'
import FileOpenActions from '@/components/FileOpenActions.vue'
import ImageFilePreview from '@/components/ImageFilePreview.vue'
import '@/lib/previewTabNavigation.js'
import '@/styles.css'

const PdfPreview = defineAsyncComponent(() => import('@/components/PdfPreview.vue'))
const OfficePreview = defineAsyncComponent(() => import('@/components/OfficePreview.vue'))
const PresentationPreview = defineAsyncComponent(() => import('@/components/PresentationPreview.vue'))
const MediaViewer = defineAsyncComponent(() => import('@/components/MediaViewer.vue'))
type Source = { path: string; name: string; kind: 'image' | 'media' | 'pdf' | 'office' | 'presentation' | 'unsupported' | 'viewer'; url: string }

let channel = ''
const source = shallowRef<Source>()
const content = ref('')
const error = ref('')
const loading = ref(false)
const gallery = ref(false)
const galleryZoom = ref(1)
let scrollSpeedPercent = 100
let sequence = 0
const pending = new Map<number, { resolve: (result: unknown) => void; reject: (error: Error) => void }>()
const viewer = shallowRef<{ requestClose: () => void } | null>(null)

function request<T = void>(action: string, url?: string, args?: object) {
  return new Promise<T>((resolve, reject) => {
    const id = ++sequence
    pending.set(id, { resolve: result => resolve(result as T), reject })
    window.parent.postMessage({ type: 'file-preview:action', nativeChannel: channel, action, id, url, args }, '*')
  })
}

installNativeScrollSpeed(() => scrollSpeedPercent)

const viewerHost: MediaViewerHost = {
  listDirectory: () => request('viewer-list'),
  readMediaPreview: path => request('viewer-load', undefined, { path }),
  saveImageDataUrl: (path, dataUrl) => request('viewer-save', undefined, { path, dataUrl }),
  pickPngExportPath: path => request('viewer-export-path', undefined, { path }),
  openPath: path => request('viewer-reveal', undefined, { path }),
  copyFilesToClipboard: () => request('viewer-copy-file'),
  mediaFileMissing: path => request('viewer-missing', undefined, { path }),
  nativeVideoSupported: () => backend.nativeVideoSupported(),
  setTitle: () => request('viewer-title'),
  minimize: () => request('viewer-minimize'),
  setFullscreen: fullscreen => request('viewer-fullscreen', undefined, { fullscreen }),
  startDragging: () => request('viewer-drag'),
  writeText: text => request('viewer-copy-text', undefined, { text }),
  writePng: dataUrl => request('viewer-copy-png', undefined, { dataUrl }),
  openWithApp: () => request('viewer-choose'),
}

watch(viewer, instance => {
  if (instance) void request('viewer-ready').catch(() => {})
})

backend.openFileWithApp = () => request('choose')
backend.openPath = () => request('locate')
backend.openUrl = url => request('url', url)
backend.nativeVideoSupported = () => request('native-video-supported')
backend.nativeVideo = (playerId, operation) => request('native-video', undefined, { playerId, operation })

function applyTheme(theme: { vars?: Record<string, string>; colorScheme?: string; fontFaces?: string }) {
  const root = document.documentElement.style
  root.colorScheme = theme.colorScheme ?? 'dark'
  for (const [name, value] of Object.entries(theme.vars ?? {})) root.setProperty(name, value)
  const fonts = document.getElementById('preview-fonts') ?? document.createElement('style')
  fonts.id = 'preview-fonts'
  fonts.textContent = theme.fontFaces ?? ''
  document.head.append(fonts)
}

async function loadDocument(url: string) {
  loading.value = true
  try {
    const response = await fetch(url)
    const value = await response.text()
    if (!response.ok) throw new Error(value || '无法读取文档')
    content.value = value
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : String(cause)
  } finally {
    loading.value = false
  }
}

window.addEventListener('message', ({ source: sender, data }) => {
  if (sender !== window.parent || typeof data?.type !== 'string') return
  if (data.type === 'file-preview:init' && !channel) {
    channel = data.nativeChannel
    source.value = data.file
    gallery.value = data.gallery === true
    if (gallery.value && typeof data.factor === 'number') galleryZoom.value = data.factor
    error.value = data.error ?? ''
    applyTheme(data.theme)
    if (!error.value && ['pdf', 'office', 'presentation'].includes(data.file.kind)) {
      scrollSpeedPercent = normalizeScrollSpeed(data.scrollSpeedPercent)
      void request<number>('scroll-speed').then(percent => { scrollSpeedPercent = normalizeScrollSpeed(percent) }).catch(() => {})
      void loadDocument(data.file.url)
    }
  } else if (data.type === 'superhigh-editor:theme') {
    applyTheme(data)
  } else if (data.type === 'file-preview:request-close') {
    viewer.value?.requestClose()
  } else if (data.type === 'file-preview:gallery-zoom' && gallery.value && typeof data.factor === 'number') {
    galleryZoom.value = data.factor
  } else if (data.type === 'file-preview:scroll-speed') {
    scrollSpeedPercent = normalizeScrollSpeed(data.percent)
  } else if (data.type === 'file-preview:reply') {
    const waiting = pending.get(data.id)
    pending.delete(data.id)
    if (data.error) waiting?.reject(new Error(data.error))
    else waiting?.resolve(data.result)
  }
})

window.addEventListener('wheel', event => {
  if (!gallery.value || event.deltaY === 0) return
  event.preventDefault()
  void request('gallery-zoom', undefined, { scale: event.deltaY < 0 ? 1.1 : 1 / 1.1 }).catch(() => {})
}, { passive: false })

window.addEventListener('keydown', event => {
  if (gallery.value) {
    if (event.key === 'Escape') {
      event.preventDefault()
      void request('gallery-close').catch(() => {})
    }
    return
  }
  if (!channel || source.value?.kind === 'viewer' || !event.isTrusted) return
  const direction = superhighPreviewTabDirection(event)
  if (direction) {
    event.preventDefault()
    void request('navigate-tab', undefined, { direction, path: source.value?.path }).catch(() => {})
  }
})

createApp({
  render() {
    const file = source.value
    if (!file) return null
    if (file.kind === 'viewer') return h(MediaViewer, {
      ref: viewer, initialPath: file.path, host: viewerHost,
      onCloseApproved: () => { void request('viewer-close').catch(() => {}) },
    })
    if (loading.value) return h('div', { class: 'unsupported-preview-panel', role: 'status' }, '正在打开文档…')
    if (error.value || file.kind === 'unsupported') return h('div', { class: 'unsupported-preview-panel' }, [
      h('div', { class: 'unsupported-preview-title' }, '此文件无法预览'),
      h('div', { class: 'unsupported-preview-path' }, file.path),
      h('div', { class: 'unsupported-preview-message', role: 'status' }, error.value),
      h(FileOpenActions, { path: file.path }),
    ])
    if (file.kind === 'image') return h(ImageFilePreview, {
      name: file.name,
      source: file.url,
      onError: () => { error.value = '图片无法解码，请选择其他应用打开。' },
    })
    if (file.kind === 'media') return h(EditorMediaPreview, {
      path: file.path, source: file.url, crossOrigin: 'anonymous',
      autoplay: gallery.value, zoom: gallery.value ? galleryZoom.value : undefined,
    })
    const renderer = file.kind === 'pdf' ? PdfPreview : file.kind === 'presentation' ? PresentationPreview : OfficePreview
    return h(renderer, {
      path: file.path,
      content: content.value,
      hostReadingLayout: true,
      onReadingChange: (expanded: boolean) => { void request('document-layout', undefined, { expanded }).catch(() => {}) },
    })
  },
}).mount('#app')
window.parent.postMessage({ type: 'file-preview:ready' }, '*')
