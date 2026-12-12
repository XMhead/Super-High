<script setup lang="ts">
import { inject, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { MobileHostError, type MobileHostApi } from '@/lib/hostApi'
import type { MobileHtmlDocument } from '@/lib/mobileHtmlBridge'
import { buildExternalLinkBridgeScript, HTML_PREVIEW_OPEN_FILE_MESSAGE, urlFromExternalUrlMessage } from '@/lib/externalLinks'
import { buildHtmlPreviewResourceBridge, HTML_PREVIEW_RESOURCE_MESSAGE, HTML_PREVIEW_RESOURCE_ERROR_MESSAGE, HTML_PREVIEW_RESOURCE_RESULT_MESSAGE, inlineHtmlPreviewAssets, resolveHtmlPreviewResourcePath } from '@/lib/htmlPreviewResources'
import { prepareHtmlPreviewScripts } from '@/lib/htmlPreviewScripts'
import { persistHtmlPreviewStorage } from '@/lib/htmlPreviewStorage'
import { splitFileLinkLocation } from '@/lib/linkTargets'
import { MOBILE_TABLE_ACTION } from './mobileTableControls'
import tableControls from './mobileTableControls.js?raw'
import tableCss from './mobileTableControls.css?raw'
import { copyMobileText, isMobileTable, mobileTableActionKey } from './mobileTables'
import type { MobileFileTarget } from './mobilePreviewLinks'

const props = defineProps<{ api: MobileHostApi; root: string; path: string; source: string; anchor?: string }>()
const emit = defineEmits<{ error: [message: string]; openFile: [target: MobileFileTarget] }>()
const tableAction = inject(mobileTableActionKey, undefined)
const frame = ref<HTMLIFrameElement | null>(null)
const preview = ref<MobileHtmlDocument | null>(null)
let generation = 0
let boundPath = ''
const codePreviewOperations = ['superhigh-editor:code-preview', 'superhigh-editor:code-preview-bind', 'superhigh-editor:code-preview-set-content']
type View = Pick<typeof props, 'api' | 'root' | 'path' | 'source' | 'anchor'>

async function loadDocument(view: View) {
  const { api, root, path, source, anchor } = view
  let response: MobileHtmlDocument | undefined
  try {
    response = await api.view<MobileHtmlDocument>({ operation: 'html-document', root, path, standalone: true })
  } catch (error) {
    if (!(error instanceof MobileHostError) || error.status !== 409) throw error
  }
  const html = response?.standalone ? response.document : await inlineHtmlPreviewAssets(source, path, {
    readFile: resource => api.readTextFile(resource),
    readMediaAsDataUrl: resource => api.readImageFile(resource),
  }, root)
  const document = new DOMParser().parseFromString(html, 'text/html')
  const bridge = document.getElementById('superhigh-resource-bridge') ?? document.createElement('script')
  bridge.textContent = buildHtmlPreviewResourceBridge(path) + (response?.standalone ? '' : buildExternalLinkBridgeScript())
  if (!bridge.parentElement) document.head.prepend(bridge)
  const controls = document.createElement('script')
  controls.textContent = tableControls.replace(/^export /gm, '') + `
    installMobileTableControls(document, (action, table) => parent.postMessage({ type: MOBILE_TABLE_ACTION, action, table }, '*'));
    const section = ${JSON.stringify(anchor ?? '').replace(/</g, '\\u003c')};
    if (section) document.getElementById(section)?.scrollIntoView();
  `
  const style = document.createElement('style')
  style.textContent = tableCss
  document.head.prepend(style)
  document.body.append(controls)
  return {
    standalone: Boolean(response?.standalone), contextMessages: response?.standalone ? response.contextMessages : [],
    document: prepareHtmlPreviewScripts(document.documentElement.outerHTML),
  }
}

function context() {
  for (const data of preview.value?.contextMessages ?? []) frame.value?.contentWindow?.postMessage(JSON.parse(JSON.stringify(data)), '*')
}
watch(() => [props.api, props.root, props.path, props.source, props.anchor], async () => {
  const request = ++generation
  const { api, root, path, source, anchor } = props
  preview.value = null
  boundPath = ''
  try {
    const next = await loadDocument({ api, root, path, source, anchor })
    if (request === generation) { preview.value = next; context() }
  } catch (error) { if (request === generation) emit('error', error instanceof Error ? error.message : String(error)) }
}, { immediate: true })
async function message(event: MessageEvent) {
  if (!preview.value || event.source !== frame.value?.contentWindow || !event.data || typeof event.data !== 'object') return
  const data = event.data as Record<string, unknown>
  if (data.type === 'superhigh-editor:preview-ready' || data.type === 'superhigh-editor:theme-ready') { context(); return }
  const url = urlFromExternalUrlMessage(data)
  if (url) { window.open(url, '_blank', 'noopener,noreferrer'); return }
  const request = generation
  const target = frame.value?.contentWindow
  const { api, root, path } = props
  try {
    if (persistHtmlPreviewStorage(path, data)) return
    if (data.type === MOBILE_TABLE_ACTION) {
      if ((data.action === 'copy' || data.action === 'expand') && isMobileTable(data.table)) tableAction?.(data.action, data.table)
      return
    }
    if (data.type === HTML_PREVIEW_OPEN_FILE_MESSAGE) {
      const { path: link, ...position } = splitFileLinkLocation(String(data.path ?? ''))
      const resource = resolveHtmlPreviewResourcePath(path, link, root)
      if (!resource) throw new Error('预览资源必须位于当前工作区')
      emit('openFile', { kind: 'file', path: resource, ...position })
      return
    }
    if (codePreviewOperations.includes(String(data.type))) {
      const config = preview.value.contextMessages.find((item): item is { codePreviewRoot: string } =>
        !!item && typeof item === 'object' && 'type' in item && item.type === 'superhigh-editor:context'
        && 'codePreviewRoot' in item && typeof item.codePreviewRoot === 'string')
      const name = String(data.path ?? '').trim().replace(/\\/g, '/')
      const scope = config?.codePreviewRoot
      if (!scope || !name || /^(?:\/|[a-z]:)|(?:^|\/)\.{1,2}(?:\/|$)/i.test(name) ||
        (scope !== '.' && !name.toLowerCase().startsWith(`${scope.toLowerCase()}/`))) throw new Error('代码预览只能打开该编辑器目录内的文件。')
      const file = `${root.replace(/[\\/]+$/, '')}/${name}`
      if (data.type === 'superhigh-editor:code-preview-bind') {
        const content = await api.readTextFile(file)
        if (request !== generation) return
        boundPath = name
        target?.postMessage({ type: 'superhigh-editor:code-preview-content', path: name, content, isDirty: false }, '*')
      } else if (data.type === 'superhigh-editor:code-preview-set-content') {
        if (name !== boundPath || typeof data.content !== 'string') throw new Error('当前文件尚未绑定代码预览。')
        target?.postMessage({ type: 'superhigh-editor:code-preview-content', path: name, content: data.content, isDirty: data.isDirty !== false }, '*')
      }
      target?.postMessage({ type: 'superhigh-editor:code-preview-result', requestId: data.requestId, result: true }, '*')
      if (data.type === 'superhigh-editor:code-preview') {
        emit('openFile', { kind: 'file', path: file, lineNumber: Number(data.lineNumber) || undefined, column: Number(data.column) || undefined })
      }
      return
    }
    if (data.type === 'superhigh-editor:ui') {
      const text = String(data.message ?? '')
      if (data.operation === 'toast') target?.postMessage({ type: 'superhigh-editor:ui-result', requestId: data.requestId, result: true }, '*')
      else if (data.operation === 'confirm') target?.postMessage({ type: 'superhigh-editor:ui-result', requestId: data.requestId, result: window.confirm(text) }, '*')
      else if (data.operation === 'copy') {
        await copyMobileText(String(data.text ?? ''))
        target?.postMessage({ type: 'superhigh-editor:ui-result', requestId: data.requestId, result: true }, '*')
      }
      return
    }
    if (!preview.value.standalone) {
      if (data.type !== HTML_PREVIEW_RESOURCE_MESSAGE) return
      const resource = resolveHtmlPreviewResourcePath(path, String(data.path ?? ''), root)
      if (!resource) throw new Error('预览资源必须位于当前工作区')
      const payload = data.kind === 'text' ? { text: await api.readTextFile(resource) } : { dataUrl: await api.readImageFile(resource) }
      if (request === generation) target?.postMessage({ type: HTML_PREVIEW_RESOURCE_RESULT_MESSAGE, requestId: data.requestId, ...payload }, '*')
      return
    }
    const result = await api.view<{ contextMessages?: unknown[] } | null>({ operation: 'html-message', root, path, data, standalone: true })
    if (request === generation && result) {
      target?.postMessage(result, '*')
      for (const event of result.contextMessages ?? []) target?.postMessage(event, '*')
    }
  } catch (error) {
    if (request !== generation) return
    const text = error instanceof Error ? error.message : String(error)
    if (typeof data.requestId === 'string') target?.postMessage({
      type: codePreviewOperations.includes(String(data.type)) ? 'superhigh-editor:code-preview-error'
        : data.type === HTML_PREVIEW_RESOURCE_MESSAGE ? HTML_PREVIEW_RESOURCE_ERROR_MESSAGE : `${data.type}-error`,
      requestId: data.requestId, error: text,
    }, '*')
    emit('error', text)
  }
}
onMounted(() => window.addEventListener('message', message))
onBeforeUnmount(() => { generation++; window.removeEventListener('message', message) })
</script>

<template>
  <iframe v-if="preview" ref="frame" class="mobile-html-preview" :srcdoc="preview.document" sandbox="allow-scripts allow-downloads allow-modals" title="HTML 预览" @load="context" />
</template>

<style scoped>
.mobile-html-preview { width: 100%; height: 100%; min-height: 0; border: 0; background: var(--color-bg-primary); }
</style>
