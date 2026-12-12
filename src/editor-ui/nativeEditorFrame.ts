import { editorWatchPaths, parseEditorFileWatch } from '@/lib/editorFileWatch'
import { buildExternalLinkBridgeScript, HTML_PREVIEW_OPEN_FILE_MESSAGE, urlFromExternalUrlMessage } from '@/lib/externalLinks'
import { buildHtmlPreviewResourceBridge, HTML_PREVIEW_DOWNLOAD_MESSAGE, HTML_PREVIEW_RESOURCE_ERROR_MESSAGE, HTML_PREVIEW_RESOURCE_MESSAGE, HTML_PREVIEW_RESOURCE_RESULT_MESSAGE, inlineHtmlPreviewAssets, resolveHtmlPreviewResourcePath } from '@/lib/htmlPreviewResources'
import { HTML_PREVIEW_STORAGE_MESSAGE } from '@/lib/htmlPreviewStorage'
import { prepareHtmlPreviewScripts } from '@/lib/htmlPreviewScripts'
import { renderProjectEditorContent } from '@/lib/projectEditorRender'
import type { EmbeddedEditor, EmbeddedEditorHost } from './embeddedEditor'

export function mountNativeEditorFrame(
  frame: HTMLIFrameElement,
  source: string,
  host: EmbeddedEditorHost,
  parameters: () => Record<string, unknown>,
  onError: (error: string) => void,
) {
  let editor: EmbeddedEditor | undefined
  let disposed = false
  let unsubscribe: (() => void) | undefined
  let unwatch: (() => void) | undefined
  frame.style.visibility = 'hidden'

  function send(data: unknown) {
    if (!disposed) frame.contentWindow?.postMessage(data, '*')
  }

  function sendParameters() {
    if (editor) send({ type: 'superhigh-editor:parameters', parameters: JSON.parse(JSON.stringify(parameters())) })
  }

  function fail(cause: unknown) {
    if (!disposed) onError(cause instanceof Error ? cause.message : String(cause))
  }

  function close(opened: EmbeddedEditor) {
    void host.request('editorClose', { editor: opened.id }).catch(() => undefined)
  }

  async function open() {
    const opened = await host.request<EmbeddedEditor>('editorOpen', { source })
    if (disposed) {
      close(opened)
      return
    }
    editor = opened
    unsubscribe = host.subscribe(opened.id, send)
    const scopes = parseEditorFileWatch(opened.fileWatch ?? undefined)
    if (scopes.length) unwatch = host.onFiles((paths, kind) => {
      const changed = editorWatchPaths(scopes, paths, kind)
      if (changed.length) send({ type: 'superhigh-editor:workspace-files-changed', paths: changed, kind })
    })
    const bridges = buildExternalLinkBridgeScript()
      + buildHtmlPreviewResourceBridge(opened.path, { channel: opened.id, entries: opened.storage })
    const withAssets = await inlineHtmlPreviewAssets(opened.document, opened.path, {
      readFile: path => host.request('read', { path }),
      readMediaAsDataUrl: path => host.request('media', { path }),
    }, host.rootPath(), bridges)
    if (disposed) return
    frame.srcdoc = prepareHtmlPreviewScripts(withAssets)
    frame.style.visibility = ''
  }

  async function onMessage({ source: sender, data }: MessageEvent) {
    if (!editor || sender !== frame.contentWindow || !data || typeof data !== 'object') return
    const current = editor
    const type = data.type
    if (type === HTML_PREVIEW_RESOURCE_MESSAGE && typeof data.requestId === 'string') {
      try {
        const path = resolveHtmlPreviewResourcePath(current.path, String(data.path ?? ''), host.rootPath())
        if (!path) throw new Error('资源必须位于当前工作区')
        const media = data.kind === 'media'
        const result = await host.request<string>(media ? 'media' : 'read', { path })
        send({
          type: HTML_PREVIEW_RESOURCE_RESULT_MESSAGE, requestId: data.requestId,
          [media ? 'dataUrl' : 'text']: result,
        })
      } catch (cause) {
        send({
          type: HTML_PREVIEW_RESOURCE_ERROR_MESSAGE, requestId: data.requestId,
          error: cause instanceof Error ? cause.message : String(cause),
        })
      }
      return
    }
    const url = urlFromExternalUrlMessage(data)
    if (url || type === HTML_PREVIEW_OPEN_FILE_MESSAGE) {
      try {
        if (url) await host.request('url', { url })
        else {
          const path = resolveHtmlPreviewResourcePath(current.path, String(data.path ?? ''), host.rootPath())
          if (path) await host.request('open', { path })
        }
      } catch (cause) {
        fail(cause)
      }
      return
    }
    if (data.nativeChannel !== current.id) return
    if (type === HTML_PREVIEW_STORAGE_MESSAGE || type === HTML_PREVIEW_DOWNLOAD_MESSAGE) {
      try {
        await host.request('editorRequest', { editor: current.id, request: data })
      } catch (cause) {
        fail(cause)
      }
      return
    }
    if (type === 'superhigh-editor:preview-ready') {
      send(host.theme())
      send({ type: 'superhigh-editor:context', ...current.context })
      sendParameters()
      host.ready?.(current.id)
      return
    }
    if (typeof type !== 'string' || !type.startsWith('superhigh-editor:')) return
    const requestId = data.requestId
    if (typeof requestId !== 'string' && !['superhigh-editor:toggle-explorer', 'superhigh-editor:toggle-editor-picker'].includes(type)) return
    try {
      const result = type === 'superhigh-editor:render-content'
        ? renderProjectEditorContent(data.content, data.format)
        : await host.request('editorRequest', { editor: current.id, request: data })
      if (requestId) send({ type: `${type}-result`, requestId, result })
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : String(cause)
      if (requestId) send({ type: `${type}-error`, requestId, error: message })
    }
  }

  function dispose() {
    if (disposed) return
    disposed = true
    window.removeEventListener('message', onMessage)
    unsubscribe?.()
    unwatch?.()
    if (editor) close(editor)
    frame.removeAttribute('srcdoc')
  }

  window.addEventListener('message', onMessage)
  void open().catch((cause) => {
    fail(cause)
    if (!disposed) dispose()
  })
  return { send, sendParameters, dispose }
}
