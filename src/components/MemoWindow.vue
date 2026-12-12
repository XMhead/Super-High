<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { ChevronDown, ChevronUp, Ellipsis, ListTree, PanelLeft, Pin, CalendarDays, Check, Eye, EyeOff, Link, Maximize, NotebookPen, Pencil, Plus, Search, Trash2, X, ZoomIn, ZoomOut } from 'lucide-vue-next'

import { renderMarkdown, scanMarkdownHeadings, type MarkdownHeadingSpan } from '@/lib/markdown'
import { fileLinkArguments, parseLinkTarget } from '@/lib/linkTargets'
import { memoTitleColor } from '@/lib/theme'
import { registerMemoCommandHandler } from '@/lib/memoCommands'
import { backend, isTauri, onMemoCliRequest, type MemoCliRequest } from '@/lib/tauri'
import {
  findTerminalFilePathMatches,
  type TerminalFilePathMatch,
  type TerminalPathTarget,
} from '@/lib/terminalFileLinks'
import { useWorkspaceStore } from '@/stores/workspace'
import type { MemoCursor, MemoRecord, MemoSummary } from '@/types'

const store = useWorkspaceStore()
const DEFAULT_WIDTH = 1040
const DEFAULT_HEIGHT = 720
const MIN_WIDTH = 680
const MIN_HEIGHT = 360
const TOP_BOUNDARY = 76
const STATUS_BAR_HEIGHT = 22
const resizeEdges = ['n', 'e', 's', 'w', 'ne', 'nw', 'se', 'sw'] as const

type ResizeEdge = typeof resizeEdges[number]
type SaveStatus = 'idle' | 'dirty' | 'saving' | 'saved' | 'error'

const notes = ref<MemoSummary[]>([])
const selectedMemo = ref<MemoRecord | null>(null)
const previousCursor = ref<MemoCursor | null>(null)
const nextCursor = ref<MemoCursor | null>(null)
let detailSequence = 0
const selectedId = ref(store.settings.memoLastSelectedId || '')
const query = ref('')
const dateFrom = ref('')
const dateTo = ref('')
const selectedCategory = ref(store.settings.memoLastCategory || '')
const categories = ref<string[]>([])
const newCategory = ref('')
const editingCategory = ref<string | null>(null)
const categoryName = ref('')
const categorySaving = ref(false)
const categoryInput = ref<HTMLInputElement[]>([])
const loading = ref(false)
const creating = ref(false)
const deleting = ref(false)
const loaded = ref(false)
const error = ref('')
const saveStatus = ref<SaveStatus>('idle')
const previewMode = ref(false)
const copyStatus = ref<'idle' | 'copying' | 'copied' | 'error'>('idle')
const pathCopyStatus = ref<'idle' | 'copied' | 'error'>('idle')
const exportStatus = ref<'idle' | 'exporting' | 'exported' | 'error'>('idle')
const exportedPath = ref('')
const addingLinks = ref(false)
const dateMenuOpen = ref(false)
const dateControl = ref<HTMLElement | null>(null)
const windowRoot = ref<HTMLElement | null>(null)
const frame = reactive({ left: 0, top: 76, width: DEFAULT_WIDTH, height: DEFAULT_HEIGHT })
const previewLinks = ref<Array<{ match: TerminalFilePathMatch, target: TerminalPathTarget }>>([])
const previewImagePaths = ref<string[]>([])
const attachmentUrls = reactive<Record<string, string>>({})
const imagePreviewPath = ref('')
const imagePreviewUrl = ref('')
const imageStage = ref<HTMLElement | null>(null)
const imageScale = ref(1)
const imageNaturalSize = reactive({ width: 0, height: 0 })
let imagePan: { x: number, y: number, left: number, top: number } | null = null

const isFullHtmlMemo = computed(() => {
  const content = selectedMemo.value?.content ?? ''
  return /^\s*(?:<!doctype\s+html\b|<html(?:\s|>))/i.test(content)
})
const attachmentPaths = computed(() => selectedMemo.value?.attachments ?? [])
const copyLabel = computed(() => copyStatus.value === 'copied' ? '已复制正文' : copyStatus.value === 'error' ? '复制失败，请重试' : '复制正文')
const activeCliSession = computed(() => store.activeCliTerminalSession)
const canInsertMemo = computed(() => {
  const session = activeCliSession.value
  return !!session
})

async function memoTextForCli(note: MemoRecord) {
  const resolvedImages = await Promise.all(note.attachments.map(async (path) => {
    if (/^(?:[a-z]:[\\/]|[\\\\]{1,2})/i.test(path)) return path
    return (await backend.resolveTerminalPath(path).catch(() => null))?.path ?? path
  }))
  return [note.content, ...resolvedImages].filter(Boolean).join('\n')
}

async function copyCurrentMemo() {
  const note = selectedMemo.value
  if (!note || (!note.content && !note.attachments.length) || copyStatus.value === 'copying') return
  const { id, content } = note
  pathCopyStatus.value = 'idle'
  exportStatus.value = 'idle'
  copyStatus.value = 'copying'
  try {
    const copied = await memoTextForCli(note)
    await navigator.clipboard.writeText(copied)
    if (selectedId.value === id && selectedMemo.value?.content === content) copyStatus.value = 'copied'
  } catch {
    if (selectedId.value === id && selectedMemo.value?.content === content) copyStatus.value = 'error'
  }
}

async function insertMemoIntoCli() {
  const note = selectedMemo.value
  const session = activeCliSession.value
  if (!note || !session || !canInsertMemo.value) return
  try {
    const text = await memoTextForCli(note)
    if (!text.trim()) return
    store.insertIntoTerminalDraft(session.id, text)
    store.setActiveTerminalSession(session.id)
    window.dispatchEvent(new Event('superhigh:focus-cli-input'))
    store.showActivityMessage('已插入备忘录内容到 CLI 输入框')
  } catch (caught) {
    error.value = `插入 CLI 输入框失败：${formatError(caught)}`
  }
}

async function copyMemoPath() {
  const note = selectedMemo.value
  copyStatus.value = 'idle'
  pathCopyStatus.value = 'idle'
  exportStatus.value = 'idle'
  if (!note || !(await flushSave())) return
  try {
    const idArgument = `'${note.id.replace(/'/g, "''")}'`
    await navigator.clipboard.writeText([
      `分类：${note.category || '未分类'}（全部中可见）`,
      `ID：${note.id}`,
      `读取：superhigh-cli memo get --id ${idArgument} --json`,
      `编辑：superhigh-cli memo update --id ${idArgument} --content-file - --json`,
    ].join('\n'))
    if (selectedId.value === note.id) pathCopyStatus.value = 'copied'
  } catch {
    if (selectedId.value === note.id) pathCopyStatus.value = 'error'
  }
}

function memoExportFileName(note: MemoRecord, html: boolean) {
  const base = (note.title.trim() || note.content.trim().split(/\r?\n/, 1)[0] || '备忘录')
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/, '')
    .slice(0, 60) || '备忘录'
  return `${base}.${html ? 'html' : 'md'}`
}

// 导出正文为文件：完整 HTML 备忘录按 .html 原样写出，其余按 Markdown 写出并以图片语法附上附件绝对路径。
async function exportMemoToFile() {
  const note = selectedMemo.value
  if (!note || exportStatus.value === 'exporting') return
  copyStatus.value = 'idle'
  pathCopyStatus.value = 'idle'
  exportStatus.value = 'idle'
  if (!(await flushSave())) return
  const html = /^\s*(?:<!doctype\s+html\b|<html(?:\s|>))/i.test(note.content)
  const root = store.workspace?.rootPath?.replace(/[\\/]+$/, '') ?? ''
  const fileName = memoExportFileName(note, html)
  exportStatus.value = 'exporting'
  try {
    if (!root) throw new Error('请先打开项目工作区')
    const target = `${root}/${fileName}`
    let content = note.content
    if (!html && note.attachments.length) {
      const images = await Promise.all(note.attachments.map(async (path) => {
        const absolute = /^(?:[a-z]:[\\/]|[\\\\]{1,2})/i.test(path)
          ? path
          : (await backend.resolveTerminalPath(path).catch(() => null))?.path ?? path
        return `![](<${absolute.replace(/\\/g, '/')}>)`
      }))
      content = [content.replace(/\s+$/, ''), images.join('\n')].filter(Boolean).join('\n\n')
    }
    await backend.writeFile(target, content.endsWith('\n') ? content : `${content}\n`)
    if (selectedId.value === note.id) {
      exportedPath.value = target
      exportStatus.value = 'exported'
    }
  } catch (caught) {
    if (selectedId.value === note.id) {
      exportStatus.value = 'error'
      error.value = `导出文件失败：${formatError(caught)}`
    }
  }
}

watch(() => [selectedId.value, selectedMemo.value?.content, selectedMemo.value?.attachments], () => { copyStatus.value = 'idle' })
watch(() => [selectedId.value, selectedMemo.value?.content, selectedMemo.value?.title], () => { if (exportStatus.value !== 'exporting') exportStatus.value = 'idle' })
watch(() => [selectedId.value, selectedMemo.value?.title, selectedMemo.value?.category], () => { pathCopyStatus.value = 'idle' })
const hasDateFilter = computed(() => !!dateFrom.value || !!dateTo.value)
const quickDateFilters = [7, 14, 30] as const
const activeQuickDateFilter = computed(() => quickDateFilters.find((days) => {
  const today = dateInputValue(new Date())
  return dateFrom.value === dateInputValue(addDays(new Date(), -(days - 1))) && dateTo.value === today
}) ?? null)
const frameStyle = computed(() => ({
  left: `${frame.left}px`,
  top: `${frame.top}px`,
  width: `${frame.width}px`,
  height: `${frame.height}px`,
}))
const saveStatusText = computed(() => {
  if (saveStatus.value === 'dirty') return '等待保存'
  if (saveStatus.value === 'saving') return '正在保存...'
  if (saveStatus.value === 'saved') return '已保存'
  if (saveStatus.value === 'error') return '保存失败'
  return ''
})

let loadTimer: number | null = null
let saveTimer: number | null = null
let loadSequence = 0
let saveInFlight: Promise<boolean> | null = null
let needsSave = false
let activePointer: {
  pointerId: number
  mode: 'drag' | 'resize'
  startX: number
  startY: number
  left: number
  top: number
  width: number
  height: number
  edge?: ResizeEdge
  nextFrame: typeof frame
} | null = null
let pointerFrame: number | null = null

const timestampFormatter = new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
})
function formatTimestamp(value: string) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  const parts = timestampFormatter.formatToParts(date)
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((item) => item.type === type)?.value ?? ''
  return `${part('year')}/${part('month')}/${part('day')} ${part('hour')}:${part('minute')}`
}

function displayTitle(note: MemoRecord) {
  return note.title.trim() || plainDescription(note.content.split(/\r?\n/, 1)[0] ?? '') || '未命名备忘录'
}

const viewKey = 'superhigh.memo.view'
function readView() {
  try { return JSON.parse(localStorage.getItem(viewKey) || '{}') ?? {} } catch { return {} }
}
const savedView = readView()
const pinnedIds = ref<string[]>(Array.isArray(savedView.pinnedIds) ? savedView.pinnedIds.filter((v: unknown) => typeof v === 'string') : [])
const byUpdated = ref(savedView.byUpdated === true)
const collapsed = ref(savedView.collapsed === true)
const listWidth = ref<number>(Number.isFinite(savedView.width) ? savedView.width : 356)
const menu = ref<'more' | 'outline' | null>(null)
const body = ref<HTMLElement | null>(null)
const appliedQuery = ref('')
const hit = ref(0)
const headings = computed(() => isFullHtmlMemo.value ? [] : scanMarkdownHeadings(selectedMemo.value?.content ?? '', { includeDocumentTitle: true }))
const categoryWidth = computed(() => collapsed.value ? 0 : frame.width <= 860 ? 120 : 132)
const maxListWidth = computed(() => Math.max(216, Math.min(520, frame.width - categoryWidth.value - 332)))
const actualWidth = computed(() => Math.min(maxListWidth.value, Math.max(240, listWidth.value)))
watch([pinnedIds, byUpdated, collapsed, listWidth], () => {
  try {
    localStorage.setItem(viewKey, JSON.stringify({ pinnedIds: pinnedIds.value, byUpdated: byUpdated.value, collapsed: collapsed.value, width: listWidth.value }))
  } catch { error.value = '无法保存备忘录显示偏好' }
})

function resizeList(event: PointerEvent) {
  if (!body.value) return
  const handle = event.currentTarget as HTMLElement
  if (event.type === 'pointerdown') handle.setPointerCapture(event.pointerId)
  else if (handle.hasPointerCapture(event.pointerId)) {
    listWidth.value = Math.max(240, Math.min(maxListWidth.value, Math.round(event.clientX - body.value.getBoundingClientRect().left - categoryWidth.value)))
  }
}

async function togglePin(id: string) {
  if (!(await flushSave())) return
  const removing = pinnedIds.value.includes(id)
  pinnedIds.value = removing ? pinnedIds.value.filter(key => key !== id) : [...pinnedIds.value, id]
  await loadMemos(id)
}

function snippet(content: string, word: string) {
  if (!word) return ''
  const at = content.indexOf(word)
  if (at < 0) return ''
  return (at > 12 ? '…' : '') + content.slice(Math.max(0, at - 12), at + word.length + 116)
}

const currentYear = String(new Date().getFullYear())
const memoList = computed(() => {
  const word = appliedQuery.value
  const pins = new Set(pinnedIds.value)
  return notes.value.map(summary => {
    const draft = selectedMemo.value?.id === summary.id ? selectedMemo.value : null
    const note = draft ?? summary
    const content = draft?.content.slice(0, 1024) ?? summary.contentPreview
    const match = word && (draft ? snippet(draft.content, word) : summary.matchPreview || snippet(content, word))
    const named = !!note.title.trim()
    const firstBreak = content.indexOf('\n')
    const title = named ? snippet(note.title, word) || note.title.trim().slice(0, 1024)
      : plainDescription(firstBreak < 0 ? content : content.slice(0, firstBreak))
    const rest = named || !title ? content : firstBreak < 0 ? '' : content.slice(firstBreak + 1)
    const description = plainDescription(rest).slice(0, 180)
    const timestamp = byUpdated.value ? note.updatedAt : note.createdAt
    const date = formatTimestamp(timestamp)
    const time = date.startsWith(currentYear) ? date.slice(5, 10) : date.slice(0, 10)
    const dateMatch = word && note.createdAt.includes(word)
    const summaryText = match || (dateMatch ? note.createdAt : description)
    const primary = named ? title : match || title || description || '未命名备忘录'
    return {
      id: note.id, title: primary, named, color: named ? memoTitleColor(note.id) : undefined,
      description: !named && (match || !title) ? '' : summaryText,
      pinned: pins.has(note.id), time, date, category: note.category,
    }
  })
})

const hits = computed(() => {
  const word = appliedQuery.value
  const text = word ? selectedMemo.value?.content ?? '' : ''
  const offsets: number[] = []
  if (word) {
    for (let i = text.indexOf(word); i >= 0; i = text.indexOf(word, i + word.length)) offsets.push(i)
  }
  return offsets
})

// A matching text box measures wrapped lines as well as explicit line breaks.
function selectText(start: number, length: number, focus: boolean) {
  const area = windowRoot.value?.querySelector<HTMLTextAreaElement>('.memo-content-input')
  if (!area) return
  const mirror = document.createElement('div')
  const style = getComputedStyle(area)
  Object.assign(mirror.style, {
    position: 'absolute', visibility: 'hidden', pointerEvents: 'none', boxSizing: 'border-box',
    top: '0', left: '0', width: area.clientWidth + 'px', font: style.font, lineHeight: style.lineHeight,
    padding: style.padding, whiteSpace: 'pre-wrap', overflowWrap: 'break-word', letterSpacing: style.letterSpacing,
  })
  mirror.textContent = area.value.slice(0, start)
  const marker = document.createElement('span')
  marker.textContent = area.value[start] || '\u200b'
  mirror.append(marker)
  area.parentElement!.append(mirror)
  const top = marker.offsetTop
  mirror.remove()
  if (focus) area.focus({ preventScroll: true })
  area.setSelectionRange(start, start + length)
  area.scrollTop = Math.max(0, top - area.clientHeight / 3)
}

async function goToHit(index: number, focus = true) {
  const count = hits.value.length
  if (!count) return
  hit.value = (index + count) % count
  if (previewMode.value) {
    const marks = windowRoot.value?.querySelectorAll<HTMLElement>('.memo-content-preview mark[data-hit]')
    if (marks?.length === count) {
      marks.forEach((mark, i) => mark.classList.toggle('current', i === hit.value))
      marks[hit.value]?.scrollIntoView?.({ block: 'center' })
      return
    }
    // Raw HTML, Markdown syntax and link destinations may only exist in source.
    if (!focus) return
    previewMode.value = false
    await nextTick()
  }
  const offset = hits.value[hit.value]
  if (offset !== undefined) selectText(offset, appliedQuery.value.length, focus)
}

function jumpHeading(heading: MarkdownHeadingSpan) {
  menu.value = null
  if (previewMode.value) {
    windowRoot.value?.querySelector(`[data-md-heading-id="${heading.anchorId}"]`)?.scrollIntoView?.({ block: 'start' })
  } else {
    const content = selectedMemo.value?.content ?? ''
    let offset = 0
    for (let line = 1; line < heading.lineNumber; line++) offset = content.indexOf('\n', offset) + 1
    selectText(offset + heading.startColumn, heading.endColumn - heading.startColumn, true)
  }
}

watch([selectedMemo, appliedQuery], () => {
  menu.value = null
  hit.value = 0
  void goToHit(0, false)
}, { flush: 'post' })
watch(previewMode, () => { void goToHit(hit.value, false) }, { flush: 'post' })
watch(hits, offsets => { if (hit.value >= offsets.length) hit.value = 0 })

const createdTimestamp = computed(() => formatTimestamp(selectedMemo.value?.createdAt ?? ''))

function plainDescription(content: string) {
  return content
    .replace(/^\s*#{1,6}\s+/gm, '')
    .replace(/^\s*(`{3,}|~{3,}).*$/gm, '')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^\s*(?:[-*+>]\s+|\d+[.)]\s+)/gm, '')
    .replace(/[*`~]/g, '')
    .replace(/(^|\s)_{1,2}(.+?)_{1,2}(?=\s|$)/g, '$1$2')
    .replace(/\s+/g, ' ')
    .trim()
}

function extractWebUrls(value: string): string[] {
  const urls = value.match(/https?:\/\/[^\s<>"'`]+/gi) ?? []
  return [...new Set(urls.map((url) => {
    let result = url.replace(/[.,;!?，。；！？]+$/, '')
    while ((result.endsWith(')') && result.split(')').length > result.split('(').length)
      || (result.endsWith(']') && result.split(']').length > result.split('[').length)
      || (result.endsWith('}') && result.split('}').length > result.split('{').length)) result = result.slice(0, -1)
    return result
  }))].filter((url) => {
    try {
      const parsed = new URL(url)
      return parsed.protocol === 'http:' || parsed.protocol === 'https:'
    } catch { return false }
  })
}

function escapeMarkdownLabel(value: string): string {
  return value.replace(/[\\[\]`\r\n]/g, ' ').replace(/\s+/g, ' ').trim() || '网页链接'
}

async function addWebLinks() {
  const note = selectedMemo.value
  if (!note || addingLinks.value) return
  addingLinks.value = true
  error.value = ''
  try {
    const clipboardText = await navigator.clipboard.readText()
    const urls = extractWebUrls(clipboardText)
    if (!urls.length) {
      error.value = '剪贴板中没有找到网页链接'
      return
    }
    const titled = await backend.fetchWebpageTitles(urls)
    const lines = titled.map(({ url, title }) => `[${escapeMarkdownLabel(title || url)}](${url})`)
    const textarea = windowRoot.value?.querySelector<HTMLTextAreaElement>('.memo-content-input')
    const cursor = textarea && textarea.selectionStart >= 0 ? textarea.selectionStart : note.content.length
    const before = note.content.slice(0, cursor).replace(/\s*$/, '')
    const after = note.content.slice(cursor).replace(/^\s*/, '')
    const prefix = before ? `${before}\n` : ''
    const suffix = after ? `\n${after}` : ''
    note.content = `${prefix}${lines.join('\n')}${suffix}`
    markDirty()
    await nextTick()
    const nextCursor = prefix.length + lines.join('\n').length
    const nextTextarea = windowRoot.value?.querySelector<HTMLTextAreaElement>('.memo-content-input')
    nextTextarea?.focus()
    nextTextarea?.setSelectionRange(nextCursor, nextCursor)
  } catch (caught) {
    error.value = `添加网页链接失败：${formatError(caught)}`
  } finally {
    addingLinks.value = false
  }
}

const WEB_URL_PATTERN = /^https?:\/\//i

// Link resolved paths in prose and inline code; preserve existing links and fenced code.
function linkResolvedPaths(root: DocumentFragment, workspaceRoot: string) {
  const indexByText = new Map<string, number>()
  previewLinks.value.forEach(({ match, target }, index) => {
    if (!WEB_URL_PATTERN.test(target.path) && !indexByText.has(match.text)) indexByText.set(match.text, index)
  })
  if (!indexByText.size) return
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  const textNodes: Text[] = []
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!node.parentElement?.closest('a, pre')) textNodes.push(node as Text)
  }
  for (const node of textNodes) {
    const text = node.data
    // Inline code no longer has backtick delimiters, which the matcher needs
    // for relative paths containing spaces. Reuse its exact resolved text first.
    const exactIndex = node.parentElement?.closest('code') ? indexByText.get(text) : undefined
    const matches = exactIndex !== undefined
      ? [{ ...previewLinks.value[exactIndex]!.match, start: 0, end: text.length }]
      : findTerminalFilePathMatches(text, workspaceRoot).filter((match) => indexByText.has(match.text))
    if (!matches.length) continue
    const fragment = document.createDocumentFragment()
    let offset = 0
    for (const match of matches) {
      if (match.start < offset) continue
      fragment.append(text.slice(offset, match.start))
      const anchor = document.createElement('a')
      anchor.href = '#'
      anchor.dataset.terminalLinkIndex = String(indexByText.get(match.text))
      anchor.textContent = match.text
      fragment.append(anchor)
      offset = match.end
    }
    fragment.append(text.slice(offset))
    node.replaceWith(fragment)
  }
}

const previewContent = computed(() => {
  const template = document.createElement('template')
  template.innerHTML = renderMarkdown(selectedMemo.value?.content ?? '', { escapeRawHtml: true })
  const fragment = template.content
  fragment.querySelectorAll('img').forEach((image) => {
    const path = (image.getAttribute('src') ?? '').trim().replace(/^<|>$/g, '')
    const trigger = document.createElement('button')
    trigger.type = 'button'
    trigger.className = 'memo-image-preview-trigger'
    trigger.dataset.memoImageClickPath = path
    const replacement = document.createElement('img')
    replacement.dataset.memoImagePath = path
    replacement.alt = image.getAttribute('alt') || '备忘录图片'
    if (attachmentUrls[path]) replacement.src = attachmentUrls[path]
    trigger.append(replacement)
    image.replaceWith(trigger)
  })
  fragment.querySelectorAll<HTMLAnchorElement>('a[href]').forEach((anchor) => {
    const href = anchor.getAttribute('href') ?? ''
    anchor.dataset.memoHref = href
    if (WEB_URL_PATTERN.test(href)) {
      anchor.target = '_blank'
      anchor.rel = 'noopener'
    }
  })
  linkResolvedPaths(fragment, store.workspace?.rootPath ?? '')
  const word = appliedQuery.value
  if (word && hits.value.length <= 1000) {
    const walker = document.createTreeWalker(fragment, NodeFilter.SHOW_TEXT)
    const nodes: Text[] = []
    while (walker.nextNode()) nodes.push(walker.currentNode as Text)
    for (const node of nodes) {
      if (!node.data.includes(word)) continue
      const replacement = document.createDocumentFragment()
      node.data.split(word).forEach((text, i) => {
        if (i) {
          const mark = document.createElement('mark')
          mark.dataset.hit = ''
          mark.textContent = word
          replacement.append(mark)
        }
        replacement.append(text)
      })
      node.replaceWith(replacement)
    }
  }
  return template.innerHTML
})

let previewLinkSequence = 0
watch([
  () => selectedMemo.value?.content ?? '',
  () => store.workspace?.rootPath ?? '',
  previewMode,
], async ([content, workspaceRoot, preview]) => {
  const sequence = ++previewLinkSequence
  if (!preview || !content) {
    previewLinks.value = []
    return
  }
  const matches = findTerminalFilePathMatches(content, workspaceRoot)
  const resolved = await Promise.all(matches.map(async (match) => {
    if (/^https?:\/\//i.test(match.path)) {
      return { match, target: { path: match.path, isFile: true } }
    }
    const target = await backend.resolveTerminalPath(match.path).catch(() => null)
    return target ? { match, target } : null
  }))
  if (sequence !== previewLinkSequence) return
  previewLinks.value = resolved.filter((link): link is { match: TerminalFilePathMatch, target: TerminalPathTarget } => !!link)
})

async function openPreviewLink(event: MouseEvent) {
  const image = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-memo-image-click-path]') : null
  if (image) {
    const path = image.dataset.memoImageClickPath
    if (path) await openMemoImage(path)
    return
  }
  const anchor = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a') : null
  if (!anchor) return
  event.preventDefault()
  const href = anchor.dataset.memoHref ?? ''
  if (href.startsWith('#')) return
  if (WEB_URL_PATTERN.test(href)) {
    try {
      await backend.openUrl(href)
    } catch (caught) {
      store.showErrorMessage(`打开网页失败：${formatError(caught)}`)
    }
    return
  }
  const target = href ? parseLinkTarget(href, store.workspace?.rootPath ?? '') : null
  const link = anchor.dataset.terminalLinkIndex !== undefined
    ? previewLinks.value[Number(anchor.dataset.terminalLinkIndex)]?.target
    : target?.kind === 'file' ? await backend.resolveTerminalPath(target.path).catch(() => null) : null
  if (!link) {
    if (href) store.showErrorMessage(`未找到路径：${href}`)
    return
  }
  try {
    if (link.isFile && target?.kind === 'file' && (target.lineNumber || target.anchor)) {
      await store.openTerminalFileLink(...fileLinkArguments({ ...target, path: link.path }))
    } else if (link.isFile) await store.openTerminalFileLink(link.path)
    else await store.openPath(link.path)
  } catch (caught) {
    store.showErrorMessage(`打开路径失败：${formatError(caught)}`)
  }
}

function dateBoundary(value: string, nextDay = false) {
  if (!value) return undefined
  const [year, month, day] = value.split('-').map(Number)
  if (!year || !month || !day) return undefined
  return new Date(year, month - 1, day + (nextDay ? 1 : 0)).toISOString()
}

function addDays(date: Date, days: number) {
  const result = new Date(date)
  result.setDate(result.getDate() + days)
  return result
}

function dateInputValue(date: Date) {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

function applyQuickDateFilter(days: typeof quickDateFilters[number]) {
  const today = new Date()
  dateFrom.value = dateInputValue(addDays(today, -(days - 1)))
  dateTo.value = dateInputValue(today)
  dateMenuOpen.value = false
}

async function loadMemos(preferredId?: string, page?: { cursor: MemoCursor, backwards: boolean }) {
  const sequence = ++loadSequence
  if (loadTimer != null) { window.clearTimeout(loadTimer); loadTimer = null }
  loading.value = true
  error.value = ''
  try {
    if (!(await flushSave()) || sequence !== loadSequence) return
    const word = query.value.trim()
    const result = await backend.listMemoPage({
      text: word || undefined,
      order: { pinnedIds: [...pinnedIds.value], byUpdated: byUpdated.value },
      createdFrom: dateBoundary(dateFrom.value),
      createdBefore: dateBoundary(dateTo.value, true),
      category: selectedCategory.value || undefined,
    }, page ?? ((preferredId || selectedId.value) ? { anchorId: preferredId || selectedId.value } : {}))
    if (sequence !== loadSequence || !(await flushSave()) || sequence !== loadSequence) return
    if (!result.items.length && page) { await loadMemos(); return }
    appliedQuery.value = word
    notes.value = result.items
    previousCursor.value = result.previousCursor
    nextCursor.value = result.nextCursor
    const nextId = preferredId || selectedId.value
    await loadSelectedMemo(result.items.some((note) => note.id === nextId) ? nextId : (result.items[0]?.id ?? ''))
    await nextTick()
    if (sequence !== loadSequence) return
    if (!page) windowRoot.value?.querySelector('.memo-list-item.active')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
    loaded.value = true
  } catch (caught) {
    if (sequence !== loadSequence) return
    error.value = formatError(caught)
  } finally {
    if (sequence === loadSequence) loading.value = false
  }
}

async function changePage(backwards: boolean) {
  const cursor = backwards ? previousCursor.value : nextCursor.value
  if (!cursor || loading.value || !(await flushSave())) return
  await loadMemos(undefined, { cursor, backwards })
  windowRoot.value?.querySelector('.memo-list-items')?.scrollTo?.(0, 0)
}

async function loadSelectedMemo(id: string) {
  const sequence = ++detailSequence
  if (!(await flushSave()) || sequence !== detailSequence) return
  selectedId.value = id
  selectedMemo.value = null
  saveStatus.value = 'idle'
  if (id) {
    const note = await backend.getMemo(id)
    if (sequence !== detailSequence) return
    selectedMemo.value = note
  }
  await persistSelection()
}

function scheduleLoad() {
  if (!loaded.value) return
  if (loadTimer != null) window.clearTimeout(loadTimer)
  loadTimer = window.setTimeout(() => {
    loadTimer = null
    void flushSave().then((saved) => {
      if (saved) return loadMemos()
    })
  }, 220)
}

function markDirty() {
  needsSave = true
  saveStatus.value = 'dirty'
  if (saveTimer != null) window.clearTimeout(saveTimer)
  saveTimer = window.setTimeout(() => {
    saveTimer = null
    void flushSave()
  }, 400)
}

async function flushSave(): Promise<boolean> {
  if (saveTimer != null) {
    window.clearTimeout(saveTimer)
    saveTimer = null
  }
  if (saveInFlight) {
    const saved = await saveInFlight
    if (!saved || !needsSave) return saved
  }
  const note = selectedMemo.value
  if (!needsSave || !note) return true
  const snapshot = { title: note.title, content: note.content, category: note.category || '', attachments: [...note.attachments] }
  needsSave = false
  saveStatus.value = 'saving'
  error.value = ''
  saveInFlight = backend.updateMemo(note.id, snapshot.title, snapshot.content, snapshot.category, snapshot.attachments)
    .then((saved) => {
      if (note.title === snapshot.title && note.content === snapshot.content && (note.category || '') === snapshot.category && note.attachments.join('\0') === snapshot.attachments.join('\0')) {
        Object.assign(note, saved)
        const summary = notes.value.find((item) => item.id === note.id)
        if (summary) Object.assign(summary, { matchPreview: snippet(saved.content, appliedQuery.value), title: saved.title.slice(0, 1024), contentPreview: saved.content.slice(0, 1024), category: saved.category, updatedAt: saved.updatedAt })
        if (summary && byUpdated.value) {
          const pins = new Set(pinnedIds.value)
          notes.value.sort((a, b) => Number(pins.has(b.id)) - Number(pins.has(a.id))
            || b.updatedAt.localeCompare(a.updatedAt) || b.id.localeCompare(a.id))
        }
        saveStatus.value = 'saved'
      } else {
        note.updatedAt = saved.updatedAt
        needsSave = true
        saveStatus.value = 'dirty'
      }
      return true
    })
    .catch((caught) => {
      needsSave = true
      saveStatus.value = 'error'
      error.value = `保存失败：${formatError(caught)}`
      return false
    })
    .finally(() => {
      saveInFlight = null
    })
  const saved = await saveInFlight
  if (saved && needsSave) return flushSave()
  return saved
}

async function createMemo() {
  if (creating.value || !(await flushSave())) return
  creating.value = true
  error.value = ''
  query.value = ''
  dateFrom.value = ''
  dateTo.value = ''
  dateMenuOpen.value = false
  try {
    const created = selectedCategory.value ? await backend.createMemo(selectedCategory.value) : await backend.createMemo()
    previewMode.value = false
    await loadMemos(created.id)
    await nextTick()
    windowRoot.value?.querySelector<HTMLTextAreaElement>('.memo-content-input')?.focus()
  } catch (caught) {
    error.value = `新增失败：${formatError(caught)}`
  } finally {
    creating.value = false
  }
}

async function loadCategories() {
  if (typeof backend.listMemoCategories !== 'function') return
  try { categories.value = await backend.listMemoCategories() } catch { /* keep the editor usable */ }
}

async function restoreMemos() {
  await loadCategories()
  selectedCategory.value = store.settings.memoLastCategory || ''
  if (!categories.value.includes(selectedCategory.value)) selectedCategory.value = ''
  await loadMemos(store.settings.memoLastSelectedId || undefined)
}

async function createCategory() {
  const value = newCategory.value.trim()
  if (!value || typeof backend.createMemoCategory !== 'function') return
  try {
    categories.value = await backend.createMemoCategory(value)
    newCategory.value = ''
    selectedCategory.value = value
    await loadMemos()
  } catch (caught) { error.value = `分类创建失败：${formatError(caught)}` }
}

async function editCategory(category: string) {
  editingCategory.value = category
  categoryName.value = category
  await nextTick()
  categoryInput.value[0]?.focus()
  categoryInput.value[0]?.select()
}

async function renameCategory() {
  const name = editingCategory.value
  const newName = categoryName.value.trim()
  if (!name || !newName || categorySaving.value) return
  if (name === newName) { editingCategory.value = null; return }
  if (categories.value.includes(newName)) { error.value = '分类名称已存在'; return }
  categorySaving.value = true
  error.value = ''
  try {
    if (!(await flushSave())) return
    await backend.memoCliData({ operation: 'memo.category-rename', options: { name, 'new-name': newName } })
    if (selectedCategory.value === name) selectedCategory.value = newName
    editingCategory.value = null
    await loadCategories()
    await loadMemos(selectedId.value)
  } catch (caught) {
    error.value = `分类重命名失败：${formatError(caught)}`
  } finally {
    categorySaving.value = false
  }
}

async function setCategory(category: string) {
  if (selectedCategory.value === category) return
  if (!(await flushSave())) return
  selectedCategory.value = category
  await loadMemos()
}

async function attachClipboardImage(event: ClipboardEvent) {
  const note = selectedMemo.value
  const item = Array.from(event.clipboardData?.items ?? []).find((entry) => entry.type.startsWith('image/'))
  if (!note || !item) return
  const blob = item.getAsFile()
  if (!blob) return
  event.preventDefault()
  try {
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result))
      reader.onerror = () => reject(reader.error ?? new Error('读取剪贴板图片失败'))
      reader.readAsDataURL(blob)
    })
    const root = store.workspace?.rootPath || (await backend.getAppStorageInfo()).dataDir
    const path = await backend.saveMemoImage(root, dataUrl, `memo-${note.id}`)
    note.attachments.push(path)
    markDirty()
  } catch (caught) { error.value = `图片附件保存失败：${formatError(caught)}` }
}

async function preparePreviewImages() {
  const contentImages = Array.from(windowRoot.value?.querySelectorAll<HTMLImageElement>('.memo-content-preview img[data-memo-image-path]') ?? [])
    .map((image) => image.dataset.memoImagePath ?? '')
    .filter((path) => path && !attachmentUrls[path])
  const paths = [...new Set([...attachmentPaths.value, ...contentImages])]
  previewImagePaths.value = paths
  await Promise.all(paths.map(async (path) => {
    try {
      const url = await backend.readImageAsDataUrl(path)
      attachmentUrls[path] = url
      windowRoot.value?.querySelectorAll<HTMLImageElement>('img[data-memo-image-path]').forEach((image) => {
        if (image.dataset.memoImagePath === path) image.src = url
      })
    } catch { /* keep path visible when the file is unavailable */ }
  }))
}

async function openMemoImage(path: string) {
  imagePreviewPath.value = path
  imagePreviewUrl.value = attachmentUrls[path] || await backend.readImageAsDataUrl(path).catch(() => '')
  imageScale.value = 1
  imageNaturalSize.width = 0
  imageNaturalSize.height = 0
}

function fitImage() {
  const stage = imageStage.value
  if (!stage || !imageNaturalSize.width || !imageNaturalSize.height) return
  imageScale.value = Math.min(1, (stage.clientWidth - 24) / imageNaturalSize.width, (stage.clientHeight - 24) / imageNaturalSize.height)
  stage.scrollTo(0, 0)
}

function onImageLoad(event: Event) {
  const image = event.target as HTMLImageElement
  imageNaturalSize.width = image.naturalWidth
  imageNaturalSize.height = image.naturalHeight
  fitImage()
}

function zoomImage(factor: number) {
  imageScale.value = Math.min(8, Math.max(0.05, imageScale.value * factor))
}

function onImageWheel(event: WheelEvent) {
  zoomImage(event.deltaY < 0 ? 1.2 : 1 / 1.2)
}

function startImagePan(event: PointerEvent) {
  const stage = imageStage.value
  if (!stage) return
  imagePan = { x: event.clientX, y: event.clientY, left: stage.scrollLeft, top: stage.scrollTop }
  stage.setPointerCapture(event.pointerId)
}

function moveImagePan(event: PointerEvent) {
  const stage = imageStage.value
  if (!stage || !imagePan) return
  stage.scrollLeft = imagePan.left - (event.clientX - imagePan.x)
  stage.scrollTop = imagePan.top - (event.clientY - imagePan.y)
}

async function selectMemo(id: string) {
  if (id === selectedId.value && selectedMemo.value) return goToHit(0)
  try {
    await loadSelectedMemo(id)
    await nextTick()
    if (selectedId.value === id) await goToHit(0)
  }
  catch (caught) { error.value = `读取失败：${formatError(caught)}` }
}

async function persistSelection() {
  try { await store.setMemoSelection(selectedCategory.value, selectedId.value) }
  catch (caught) { error.value = `备忘录选择保存失败：${formatError(caught)}` }
}

async function deleteSelectedMemo() {
  const note = selectedMemo.value
  if (!note || deleting.value || !(await flushSave())) return
  deleting.value = true
  error.value = ''
  try {
    await backend.deleteMemo(note.id)
    pinnedIds.value = pinnedIds.value.filter(id => id !== note.id)
    const index = notes.value.findIndex((item) => item.id === note.id)
    notes.value.splice(index, 1)
    needsSave = false
    selectedMemo.value = null
    await loadMemos(notes.value[Math.min(index, notes.value.length - 1)]?.id)
  } catch (caught) {
    error.value = `删除失败：${formatError(caught)}`
  } finally {
    deleting.value = false
  }
}

async function closeWindow() {
  if (!(await flushSave())) return
  store.setMemoWindowOpen(false)
}

function clearDateFilter() {
  dateFrom.value = ''
  dateTo.value = ''
  dateMenuOpen.value = false
}

function clampFrame(target: typeof frame) {
  const viewportWidth = Math.max(320, window.innerWidth)
  const viewportBottom = Math.max(TOP_BOUNDARY + 240, window.innerHeight - STATUS_BAR_HEIGHT)
  const availableHeight = viewportBottom - TOP_BOUNDARY
  const minWidth = Math.min(MIN_WIDTH, viewportWidth)
  const minHeight = Math.min(MIN_HEIGHT, availableHeight)
  target.width = Math.min(viewportWidth, Math.max(minWidth, target.width))
  target.height = Math.min(availableHeight, Math.max(minHeight, target.height))
  target.left = Math.min(Math.max(0, target.left), Math.max(0, viewportWidth - target.width))
  target.top = Math.min(Math.max(TOP_BOUNDARY, target.top), Math.max(TOP_BOUNDARY, viewportBottom - target.height))
}

function normalizeFrame() {
  stopPointer()
  clampFrame(frame)
}

function restoreFrame() {
  const saved = store.settings.memoWindowFrame
  frame.width = typeof saved?.width === 'number' && Number.isFinite(saved.width) ? saved.width : DEFAULT_WIDTH
  frame.height = typeof saved?.height === 'number' && Number.isFinite(saved.height) ? saved.height : DEFAULT_HEIGHT
  frame.left = typeof saved?.left === 'number' && Number.isFinite(saved.left)
    ? saved.left
    : Math.max(16, window.innerWidth - frame.width - 20)
  frame.top = typeof saved?.top === 'number' && Number.isFinite(saved.top) ? saved.top : 76
  normalizeFrame()
}

function persistFrame() {
  store.setMemoWindowFrame({ ...frame }, true)
}

function startPointer(mode: 'drag' | 'resize', event: PointerEvent, edge?: ResizeEdge) {
  if (event.button !== 0 || activePointer) return
  event.preventDefault()
  activePointer = {
    pointerId: event.pointerId,
    mode,
    startX: event.clientX,
    startY: event.clientY,
    left: frame.left,
    top: frame.top,
    width: frame.width,
    height: frame.height,
    edge,
    nextFrame: { ...frame },
  }
  if (event.isTrusted) windowRoot.value?.setPointerCapture?.(event.pointerId)
  if (mode === 'drag' && windowRoot.value) windowRoot.value.style.willChange = 'transform'
  window.addEventListener('pointermove', movePointer)
  window.addEventListener('pointerup', stopPointer)
  window.addEventListener('pointercancel', stopPointer)
  window.addEventListener('blur', stopPointer)
}

function movePointer(event: PointerEvent) {
  if (!activePointer || event.pointerId !== activePointer.pointerId) return
  const deltaX = event.clientX - activePointer.startX
  const deltaY = event.clientY - activePointer.startY
  if (activePointer.mode === 'drag') {
    activePointer.nextFrame.left = activePointer.left + deltaX
    activePointer.nextFrame.top = activePointer.top + deltaY
    clampFrame(activePointer.nextFrame)
    schedulePointerFrame()
    return
  }
  const edge = activePointer.edge ?? 'se'
  let nextLeft = activePointer.left
  let nextTop = activePointer.top
  let nextWidth = activePointer.width
  let nextHeight = activePointer.height
  if (edge.includes('e')) nextWidth = activePointer.width + deltaX
  if (edge.includes('s')) nextHeight = activePointer.height + deltaY
  if (edge.includes('w')) {
    nextWidth = activePointer.width - deltaX
    nextLeft = activePointer.left + deltaX
  }
  if (edge.includes('n')) {
    nextHeight = activePointer.height - deltaY
    nextTop = activePointer.top + deltaY
  }
  Object.assign(activePointer.nextFrame, { left: nextLeft, top: nextTop, width: nextWidth, height: nextHeight })
  clampFrame(activePointer.nextFrame)
  schedulePointerFrame()
}

function schedulePointerFrame() {
  if (pointerFrame !== null) return
  pointerFrame = window.requestAnimationFrame(() => {
    pointerFrame = null
    if (!activePointer || !windowRoot.value) return
    const { nextFrame, mode, left, top } = activePointer
    const style = windowRoot.value.style
    if (mode === 'drag') {
      style.transform = `translate3d(${nextFrame.left - left}px, ${nextFrame.top - top}px, 0)`
    } else {
      Object.assign(style, { left: `${nextFrame.left}px`, top: `${nextFrame.top}px`, width: `${nextFrame.width}px`, height: `${nextFrame.height}px` })
    }
  })
}

function stopPointer(event?: Event) {
  if (!activePointer) return
  if (event && 'pointerId' in event && event.pointerId !== activePointer.pointerId) return
  if (event?.type === 'pointerup') movePointer(event as PointerEvent)
  if (pointerFrame !== null) window.cancelAnimationFrame(pointerFrame)
  pointerFrame = null
  const { nextFrame, pointerId } = activePointer
  Object.assign(frame, nextFrame)
  activePointer = null
  const root = windowRoot.value
  if (root) {
    Object.assign(root.style, { left: `${frame.left}px`, top: `${frame.top}px`, width: `${frame.width}px`, height: `${frame.height}px`, transform: '', willChange: '' })
    if (root.hasPointerCapture?.(pointerId)) root.releasePointerCapture(pointerId)
  }
  window.removeEventListener('pointermove', movePointer)
  window.removeEventListener('pointerup', stopPointer)
  window.removeEventListener('pointercancel', stopPointer)
  window.removeEventListener('blur', stopPointer)
  persistFrame()
}

function onDocumentPointerDown(event: PointerEvent) {
  if (!(event.target as Element)?.closest?.('.memo-popover-control')) menu.value = null
  if (!dateMenuOpen.value || dateControl.value?.contains(event.target as Node)) return
  dateMenuOpen.value = false
}

function formatError(value: unknown) {
  return value instanceof Error ? value.message : String(value)
}

function cliState() {
  return {
    open: store.memoWindowOpen,
    selectedId: selectedId.value || null,
    mode: previewMode.value ? 'preview' : 'edit',
    frame: { ...frame },
    filter: { query: query.value, from: dateFrom.value, to: dateTo.value, category: selectedCategory.value },
    image: imagePreviewPath.value ? { path: imagePreviewPath.value, scale: imageScale.value * 100 } : null,
  }
}

async function selectCliMemo(id: string) {
  query.value = ''
  dateFrom.value = ''
  dateTo.value = ''
  selectedCategory.value = ''
  await loadMemos(id)
  if (error.value) throw new Error(error.value)
  if (selectedId.value !== id) throw new Error(`备忘录不存在：${id}`)
}

async function runMemoCli(request: MemoCliRequest): Promise<unknown> {
  if (!(await flushSave())) throw new Error(error.value || '备忘录保存失败')
  const op = request.operation.slice('memo.'.length)
  const options = request.options
  if (op === 'status') return cliState()
  if (op === 'close') {
    await closeWindow()
    return cliState()
  }
  const uiOperations = ['open', 'select', 'mode', 'filter', 'frame', 'copy', 'paste', 'insert', 'image-open', 'image-close', 'image-fit', 'image-zoom', 'image-pan']
  if (!uiOperations.includes(op)) {
    let dataRequest = request
    if (op === 'list' && options.days) {
      const { days, ...boundaries } = options
      dataRequest = { ...request, options: {
        ...boundaries,
        from: dateBoundary(dateInputValue(addDays(new Date(), -(Number(days) - 1))))!,
        before: dateBoundary(dateInputValue(new Date()), true)!,
      } }
    }
    const result = await backend.memoCliData(dataRequest)
    if (op === 'delete') pinnedIds.value = pinnedIds.value.filter(id => id !== options.id)
    const reads = ['list', 'get', 'text', 'category-list', 'attachment-list']
    if (!reads.includes(op)) {
      if (op === 'category-rename' && selectedCategory.value === options.name) selectedCategory.value = options['new-name']!.trim()
      if (op === 'category-delete' && selectedCategory.value === options.name) selectedCategory.value = ''
      await loadCategories()
      if (op === 'create') {
        previewMode.value = false
        await selectCliMemo((result as MemoRecord).id)
      } else {
        await loadMemos(selectedId.value || undefined)
      }
      if (error.value) throw new Error(error.value)
    }
    return result
  }
  if (!store.workspace) throw new Error('请先打开工作区')
  if (op === 'open' || op === 'select') {
    store.setMemoWindowOpen(true)
    await nextTick()
    if (options.id) await selectCliMemo(options.id)
    else await loadMemos()
    previewMode.value = options.mode === 'preview'
  } else if (op === 'mode') {
    previewMode.value = options.mode === 'preview'
  } else if (op === 'filter') {
    for (const key of ['from', 'to'] as const) {
      const value = options[key]
      if (value && (!/^\d{4}-\d{2}-\d{2}$/.test(value) || dateInputValue(new Date(`${value}T12:00:00`)) !== value)) throw new Error(`--${key} 日期无效`)
    }
    if (options.from && options.to && options.from > options.to) throw new Error('起始日期不能晚于结束日期')
    query.value = options.query ?? ''
    selectedCategory.value = options.category ?? ''
    dateFrom.value = options.from ?? ''
    dateTo.value = options.to ?? ''
    if (options.days) {
      dateFrom.value = dateInputValue(addDays(new Date(), -(Number(options.days) - 1)))
      dateTo.value = dateInputValue(new Date())
    }
    await loadMemos()
  } else if (op === 'frame') {
    for (const key of ['left', 'top', 'width', 'height'] as const) {
      if (options[key] !== undefined) frame[key] = Number(options[key])
    }
    normalizeFrame()
    persistFrame()
  } else if (op.startsWith('image-') && op !== 'image-open') {
    if (!imagePreviewPath.value) throw new Error('尚未打开图片预览')
    if (op === 'image-close') imagePreviewPath.value = ''
    if (op === 'image-fit') fitImage()
    if (op === 'image-zoom') imageScale.value = Math.min(8, Math.max(0.05, Number(options.scale) / 100))
    if (op === 'image-pan') imageStage.value?.scrollTo(Number(options.left ?? 0), Number(options.top ?? 0))
  } else {
    await selectCliMemo(options.id!)
    if (op === 'copy') {
      await copyCurrentMemo()
      if (copyStatus.value !== 'copied') throw new Error(copyLabel.value)
    } else if (op === 'insert') {
      if (!canInsertMemo.value) throw new Error('没有可插入的活动 CLI 会话')
      await insertMemoIntoCli()
    } else if (op === 'paste') {
      previewMode.value = false
      const note = selectedMemo.value!
      const items = await navigator.clipboard.read()
      for (const item of items) {
        const imageType = item.types.find((type) => type.startsWith('image/'))
        if (imageType) {
          const blob = await item.getType(imageType)
          const dataUrl = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader()
            reader.onload = () => resolve(String(reader.result))
            reader.onerror = () => reject(reader.error)
            reader.readAsDataURL(blob)
          })
          const root = store.workspace.rootPath
          note.attachments.push(await backend.saveMemoImage(root, dataUrl, `memo-${note.id}`))
        } else if (item.types.includes('text/plain')) {
          note.content += await (await item.getType('text/plain')).text()
        }
      }
      markDirty()
      if (!(await flushSave())) throw new Error(error.value)
    } else if (op === 'image-open') {
      if (!selectedMemo.value?.attachments.includes(options.path!)) throw new Error('该图片不是当前备忘录的附件')
      store.setMemoWindowOpen(true)
      await openMemoImage(options.path!)
      if (!imagePreviewUrl.value) throw new Error('图片读取失败')
      await nextTick()
      const image = windowRoot.value?.querySelector<HTMLImageElement>('.memo-image-stage img')
      if (image && !image.complete) await image.decode()
      if (image && image.naturalWidth) onImageLoad({ target: image } as unknown as Event)
    }
  }
  if (error.value) throw new Error(error.value)
  await nextTick()
  return cliState()
}

let memoCliCleanup: (() => void) | null = null
let localCommandCleanup: (() => void) | null = null
let memoCliQueue = Promise.resolve()
let memoMounted = false

function enqueueMemoCommand(request: MemoCliRequest) {
  const result = memoCliQueue.then(() => runMemoCli(request))
  memoCliQueue = result.then(() => {}, () => {})
  return result
}

watch([query, dateFrom, dateTo, selectedCategory], scheduleLoad, { flush: 'sync' })
watch([() => selectedMemo.value?.attachments, previewMode], () => { void nextTick(preparePreviewImages) }, { deep: true })
watch(() => store.memoWindowOpen, (open) => {
  if (!open) {
    stopPointer()
    menu.value = null
    dateMenuOpen.value = false
    void flushSave()
    return
  }
  previewMode.value = false
  restoreFrame()
  void restoreMemos()
})

function onImagePreviewKeydown(event: KeyboardEvent) {
  if (event.key !== 'Escape' || !store.memoWindowOpen || !imagePreviewPath.value) return
  event.preventDefault()
  event.stopImmediatePropagation()
  imagePreviewPath.value = ''
  imagePan = null
}

onMounted(() => {
  memoMounted = true
  localCommandCleanup = registerMemoCommandHandler(enqueueMemoCommand)
  if (isTauri()) void onMemoCliRequest((event) => {
    void enqueueMemoCommand(event.request)
      .then((result) => backend.memoCliComplete(event.id, result), (caught) => backend.memoCliComplete(event.id, null, formatError(caught)))
      .catch((caught) => { error.value = formatError(caught) })
  }).then((cleanup) => {
    if (memoMounted) {
      memoCliCleanup = cleanup
      void backend.memoCliReady(true)
    }
    else cleanup()
  })
  restoreFrame()
  window.addEventListener('resize', normalizeFrame)
  window.addEventListener('keydown', onImagePreviewKeydown, true)
  document.addEventListener('pointerdown', onDocumentPointerDown)
  if (store.memoWindowOpen) void restoreMemos()
  else void loadCategories()
})

onBeforeUnmount(() => {
  memoMounted = false
  localCommandCleanup?.()
  memoCliCleanup?.()
  if (isTauri()) void backend.memoCliReady(false)
  if (loadTimer != null) window.clearTimeout(loadTimer)
  if (saveTimer != null) window.clearTimeout(saveTimer)
  void flushSave()
  stopPointer()
  window.removeEventListener('resize', normalizeFrame)
  window.removeEventListener('keydown', onImagePreviewKeydown, true)
  document.removeEventListener('pointerdown', onDocumentPointerDown)
})
</script>

<template>
  <section ref="windowRoot" class="memo-window" aria-label="备忘录" :style="frameStyle" @lostpointercapture="stopPointer">
    <header class="memo-titlebar" @pointerdown="startPointer('drag', $event)">
      <span class="memo-window-title">
        <button type="button" :title="collapsed ? '展开分类' : '收起分类'" :aria-expanded="!collapsed" @pointerdown.stop @click="collapsed = !collapsed"><PanelLeft :size="16" /></button>
        <NotebookPen :size="14" />备忘录
      </span>
      <div class="memo-titlebar-actions" @pointerdown.stop>
        <button type="button" title="关闭备忘录" @click="closeWindow">
          <X :size="15" />
        </button>
      </div>
    </header>

    <div ref="body" class="memo-body" :style="{ gridTemplateColumns: (collapsed ? '' : categoryWidth + 'px ') + actualWidth + 'px 5px minmax(0, 1fr)' }">
      <aside v-show="!collapsed" class="memo-categories" aria-label="备忘录分类">
        <div class="memo-category-list">
          <button type="button" :class="{ active: !selectedCategory }" @click="setCategory('')"><span>全部</span></button>
          <div v-for="category in categories" :key="category" class="memo-category-row" :class="{ 'is-editing': editingCategory === category }">
            <template v-if="editingCategory === category">
              <input ref="categoryInput" v-model="categoryName" class="memo-category-input" aria-label="分类名称" :disabled="categorySaving" @keydown.enter.prevent="renameCategory" @keydown.esc.stop="editingCategory = null" />
              <div class="memo-category-edit-actions">
                <button class="memo-category-action" type="button" title="保存分类名称" :disabled="categorySaving || !categoryName.trim()" @click="renameCategory"><Check :size="14" /><span>保存</span></button>
                <button class="memo-category-action" type="button" title="取消重命名" :disabled="categorySaving" @click="editingCategory = null"><X :size="14" /><span>取消</span></button>
              </div>
            </template>
            <template v-else>
              <button class="memo-category-name" type="button" :title="category" :class="{ active: selectedCategory === category }" @click="setCategory(category)"><span>{{ category }}</span></button>
              <button class="memo-category-action" type="button" :title="`重命名分类：${category}`" :aria-label="`重命名分类：${category}`" @click="editCategory(category)"><Pencil :size="14" /></button>
            </template>
          </div>
        </div>
        <div class="memo-category-create">
          <input v-model="newCategory" class="memo-category-input" type="text" placeholder="新分类" aria-label="新分类" @keydown.enter.prevent="createCategory" />
          <button class="memo-category-add" type="button" title="创建分类" :disabled="!newCategory.trim()" @click="createCategory"><Plus :size="16" /></button>
        </div>
      </aside>

      <aside class="memo-list" aria-label="备忘录列表">
        <div class="memo-toolbar">
          <label class="memo-search">
            <Search :size="13" />
            <button v-if="selectedCategory" class="memo-scope" type="button" :title="'当前分类 ' + selectedCategory + '，点击搜索全部'" @click="setCategory('')"><span>{{ selectedCategory }}</span><X :size="12" /></button>
            <input v-model="query" type="search" :placeholder="selectedCategory ? '搜索当前分类' : '搜索全部备忘录'" aria-label="搜索标题、正文或时间" @keydown.enter.prevent="goToHit(hit)" />
            <button v-if="query" type="button" title="清空搜索" @click="query = ''"><X :size="12" /></button>
          </label>
          <div class="memo-toolbar-row">
            <div ref="dateControl" class="memo-date-control">
              <button
                class="memo-date-button"
                :class="{ active: hasDateFilter || dateMenuOpen }"
                type="button"
                title="按创建日期筛选"
                @click="dateMenuOpen = !dateMenuOpen"
              >
                <CalendarDays :size="14" />
                <span>{{ hasDateFilter ? `${dateFrom || '起始'} - ${dateTo || '今天'}` : '日期' }}</span>
              </button>
              <div v-if="dateMenuOpen" class="memo-date-menu">
                <div class="memo-date-quick-filters" aria-label="快速日期筛选">
                  <button
                    v-for="days in quickDateFilters"
                    :key="days"
                    type="button"
                    :class="{ active: activeQuickDateFilter === days }"
                    @click="applyQuickDateFilter(days)"
                  >近{{ days }}天</button>
                </div>
                <label><span>从</span><input v-model="dateFrom" type="date" :max="dateTo || undefined" /></label>
                <label><span>到</span><input v-model="dateTo" type="date" :min="dateFrom || undefined" /></label>
                <button type="button" title="清除日期筛选" :disabled="!hasDateFilter" @click="clearDateFilter">
                  <X :size="13" /><span>清除</span>
                </button>
              </div>
            </div>
            <select v-model="byUpdated" class="memo-sort" aria-label="备忘录排序" @change="loadMemos()">
              <option :value="false">最新创建</option>
              <option :value="true">最近修改</option>
            </select>
            <button class="memo-add-button" type="button" title="新增备忘录" :disabled="creating" @click="createMemo">
              <Plus :size="14" /><span>{{ creating ? '新增中...' : '新增' }}</span>
            </button>
          </div>
        </div>
        <div class="memo-list-items">
          <div v-if="loading && !notes.length" class="memo-empty">正在读取...</div>
          <div v-for="note in memoList" :key="note.id" class="memo-row" :class="{ selected: note.id === selectedId }">
            <button class="memo-list-item" :class="{ active: note.id === selectedId, unnamed: !note.named }"
              type="button" :title="note.title" :aria-current="note.id === selectedId" @click="selectMemo(note.id)">
              <span class="memo-row-head">
                <span class="memo-list-title" :style="{ color: note.color }"><template v-for="(part, i) in (appliedQuery ? note.title.split(appliedQuery) : [note.title])" :key="i"><mark v-if="i">{{ appliedQuery }}</mark>{{ part }}</template></span>
                <time :title="(byUpdated ? '修改 ' : '创建 ') + note.date">{{ note.time }}</time>
              </span>
              <span v-if="note.description" class="memo-list-description"><template v-for="(part, i) in (appliedQuery ? note.description.split(appliedQuery) : [note.description])" :key="i"><mark v-if="i">{{ appliedQuery }}</mark>{{ part }}</template></span>
              <span v-if="!selectedCategory && note.category" class="memo-row-category">{{ note.category }}</span>
            </button>
            <button class="memo-pin" :class="{ pinned: note.pinned }" type="button" :title="note.pinned ? '取消置顶' : '置顶'" :aria-pressed="note.pinned" @click="togglePin(note.id)">
              <Pin :size="14" :fill="note.pinned ? 'currentColor' : 'none'" />
            </button>
          </div>
          <div v-if="!loading && !notes.length" class="memo-empty">
            {{ query || hasDateFilter ? '没有匹配的备忘录' : '还没有备忘录' }}
            <button v-if="query && selectedCategory" class="memo-add-button" type="button" @click="setCategory('')">搜索全部分类</button>
          </div>
        </div>
        <div v-if="previousCursor || nextCursor" class="memo-pagination">
          <button type="button" :disabled="loading || !previousCursor" @click="changePage(true)">上一页</button>
          <button type="button" :disabled="loading || !nextCursor" @click="changePage(false)">下一页</button>
        </div>
      </aside>
      <div class="memo-divider" role="separator" aria-orientation="vertical" aria-label="调整备忘录列表宽度"
        tabindex="0" :aria-valuenow="actualWidth" :aria-valuemin="Math.min(240, maxListWidth)" :aria-valuemax="maxListWidth"
        @pointerdown="resizeList" @pointermove="resizeList" @dblclick="listWidth = 356"
        @keydown.left.prevent="listWidth = Math.max(240, actualWidth - 16)" @keydown.right.prevent="listWidth = Math.min(maxListWidth, actualWidth + 16)" />

      <main class="memo-editor">
        <template v-if="selectedMemo">
          <div class="memo-editor-heading">
            <input
              v-model="selectedMemo.title"
              class="memo-title-input"
              :style="{ color: memoTitleColor(selectedMemo.id) }"
              type="text"
              :placeholder="displayTitle({ ...selectedMemo, title: '' })"
              aria-label="备忘录标题"
              @input="markDirty"
              @blur="flushSave"
            />
            <div v-if="hits.length" class="memo-hits">
              <span>{{ hit + 1 }}/{{ hits.length }}</span>
              <button title="上一处" type="button" @click="goToHit(hit - 1)"><ChevronUp :size="15" /></button>
              <button title="下一处" type="button" @click="goToHit(hit + 1)"><ChevronDown :size="15" /></button>
            </div>
          </div>
          <div class="memo-editor-actions" aria-label="备忘录操作" @keydown.esc.stop="menu = null">
            <div class="memo-action-strip">
              <button
                class="memo-preview-button"
                :class="{ active: previewMode }"
                type="button"
                :title="previewMode ? '返回编辑模式' : '预览正文，网页链接可点击打开'"
                @click="previewMode = !previewMode"
              >
                <EyeOff v-if="previewMode" :size="13" />
                <Eye v-else :size="13" />
                <span>{{ previewMode ? '编辑' : '预览' }}</span>
              </button>
              <button
                class="memo-copy-button memo-text-button"
                type="button"
                :title="copyLabel"
                :aria-label="copyLabel"
                :disabled="(!selectedMemo.content && !selectedMemo.attachments.length) || copyStatus === 'copying'"
                @click="copyCurrentMemo"
              >
                复制正文
              </button>
              <button
                class="memo-insert-button memo-text-button"
                type="button"
                title="导入到 CLI 对话框草稿"
                aria-label="导入对话框"
                :disabled="!canInsertMemo || (!selectedMemo.content && !selectedMemo.attachments.length)"
                @click="insertMemoIntoCli"
              >
                导入对话框
              </button>
              <select v-model="selectedMemo.category" class="memo-category-select" aria-label="备忘录分类" @change="markDirty" @blur="flushSave">
                <option value="">未分类</option>
                <option v-for="category in categories" :key="category" :value="category">{{ category }}</option>
              </select>
            </div>
            <div v-if="headings.length" class="memo-popover-control">
              <button type="button" title="正文目录" :aria-expanded="menu === 'outline'" @click="menu = menu === 'outline' ? null : 'outline'"><ListTree :size="16" /></button>
              <div v-if="menu === 'outline'" class="memo-menu memo-outline">
                <button v-for="heading in headings" :key="heading.anchorId" type="button" :style="{ paddingLeft: (8 + heading.navigationDepth * 14) + 'px' }" @click="jumpHeading(heading)">{{ heading.keyName }}</button>
              </div>
            </div>
            <div class="memo-popover-control">
              <button type="button" title="更多操作" :aria-expanded="menu === 'more'" @click="menu = menu === 'more' ? null : 'more'"><Ellipsis :size="17" /></button>
              <div v-show="menu === 'more'" class="memo-menu" @click="menu = null">
                <button
                  class="memo-add-links-button"
                  type="button"
                  title="从剪贴板添加网页链接"
                  aria-label="从剪贴板添加网页链接"
                  :disabled="addingLinks"
                  @click="addWebLinks"
                >
                  <Link :size="14" />添加网页链接
                </button>
                <button class="memo-path-button memo-text-button" type="button" title="复制备忘录分类、ID 和 CLI 编辑命令" @click="copyMemoPath">复制路径</button>
                <button
                  class="memo-export-button memo-text-button"
                  type="button"
                  title="直接导出到当前项目工作区目录（Markdown / 完整 HTML）"
                  aria-label="导出为文件"
                  :disabled="(!selectedMemo.content && !selectedMemo.attachments.length) || exportStatus === 'exporting'"
                  @click="exportMemoToFile"
                >
                  导出文件
                </button>
                <button type="button" title="删除备忘录" :disabled="deleting" @click="deleteSelectedMemo">
                  <Trash2 :size="14" />删除备忘录
                </button>
              </div>
            </div>
          </div>
          <textarea
            v-if="!previewMode"
            v-model="selectedMemo.content"
            class="memo-content-input"
            aria-label="备忘录正文"
            placeholder="直接输入备忘内容"
            spellcheck="false"
            @input="markDirty"
            @paste="attachClipboardImage"
            @blur="flushSave"
          />
          <div v-if="attachmentPaths.length" class="memo-attachments" aria-label="图片附件">
            <button v-for="path in attachmentPaths" :key="path" type="button" class="memo-attachment" :title="`预览 ${path}`" @click="openMemoImage(path)">
              <img v-if="attachmentUrls[path]" :src="attachmentUrls[path]" alt="图片附件" />
              <span v-else>读取图片…</span>
            </button>
          </div>
          <div v-if="previewMode && isFullHtmlMemo" class="memo-content-preview memo-html-preview">
            <iframe class="memo-html-preview-frame" title="HTML 预览" sandbox="allow-scripts allow-forms" :srcdoc="selectedMemo.content" />
          </div>
          <div v-else-if="previewMode" class="memo-content-preview markdown-body" @click="openPreviewLink" v-html="previewContent" />
          <div class="memo-metadata">
            <span class="memo-created-at">创建 {{ createdTimestamp }}</span>
            <div class="memo-status">
              <span v-if="pathCopyStatus !== 'idle'" role="status" :class="{ 'is-error': pathCopyStatus === 'error' }">{{ pathCopyStatus === 'copied' ? '已复制路径' : '路径复制失败，请重试' }}</span>
              <span v-if="copyStatus === 'copied' || copyStatus === 'error'" role="status" :class="{ 'is-error': copyStatus === 'error' }">{{ copyLabel }}</span>
              <span v-if="exportStatus === 'exported'" role="status" :title="exportedPath">已导出到 {{ exportedPath }}</span>
              <span v-if="saveStatusText" :class="`is-${saveStatus}`">{{ saveStatusText }}</span>
            </div>
          </div>
        </template>
        <div v-else class="memo-editor-empty">
          <NotebookPen :size="24" />
          <span>{{ loading ? '正在读取...' : '选择或新增一条备忘录' }}</span>
        </div>
      </main>
    </div>

    <div v-if="error" class="memo-error" role="status">{{ error }}</div>
    <div v-if="imagePreviewPath" class="memo-image-modal" role="dialog" aria-modal="true">
      <div class="memo-image-toolbar">
        <span>图片附件</span>
        <button type="button" title="缩小" @click="zoomImage(1 / 1.2)"><ZoomOut :size="16" /></button>
        <button type="button" title="适合窗口" @click="fitImage"><Maximize :size="16" /></button>
        <button type="button" title="放大" @click="zoomImage(1.2)"><ZoomIn :size="16" /></button>
        <span>{{ Math.round(imageScale * 100) }}%</span>
        <button type="button" title="关闭图片预览" @click="imagePreviewPath = ''"><X :size="16" /></button>
      </div>
      <div ref="imageStage" class="memo-image-stage" @wheel.prevent="onImageWheel" @pointerdown="startImagePan" @pointermove="moveImagePan" @pointerup="imagePan = null" @pointercancel="imagePan = null">
        <img v-if="imagePreviewUrl" :src="imagePreviewUrl" :alt="imagePreviewPath" :style="{ width: `${imageNaturalSize.width * imageScale}px`, height: `${imageNaturalSize.height * imageScale}px` }" @load="onImageLoad" draggable="false" />
      </div>
    </div>
    <div v-for="edge in resizeEdges" :key="edge" class="memo-resize" :class="`is-${edge}`" @pointerdown="startPointer('resize', $event, edge)" />
  </section>
</template>

<style scoped>
.memo-pagination { display: flex; gap: 4px; padding: 6px; border-top: 1px solid var(--color-border); }
.memo-pagination button { flex: 1; font: inherit; color: inherit; background: var(--surface-panel); border: 1px solid var(--color-border); border-radius: 3px; padding: 4px; cursor: pointer; }
.memo-pagination button:disabled { opacity: .45; cursor: default; }

.memo-window { position: fixed; z-index: 1210; container: memo-window / size; display: grid; grid-template-rows: 38px minmax(0, 1fr); min-width: 0; min-height: 0; overflow: hidden; border: 1px solid var(--color-border); border-radius: 6px; color: var(--color-text-primary); background: var(--color-bg-primary); box-shadow: none; }
.memo-titlebar { display: flex; align-items: center; justify-content: space-between; gap: 8px; min-width: 0; padding: 0 5px 0 10px; border-bottom: 1px solid var(--color-border); background: var(--color-bg-secondary); cursor: move; user-select: none; }
.memo-window-title { display: inline-flex; align-items: center; gap: 6px; min-width: 0; font-size: 14px; font-weight: var(--sh-weight-heading); white-space: nowrap; }
.memo-titlebar-actions { display: flex; align-items: center; gap: 2px; }
.memo-titlebar button, .memo-editor-actions button, .memo-search button { display: inline-flex; align-items: center; justify-content: center; width: 32px; height: 32px; padding: 0; border: 1px solid transparent; border-radius: 4px; color: var(--color-text-secondary); background: transparent; cursor: pointer; }
.memo-titlebar button:hover, .memo-editor-actions button:hover, .memo-search button:hover { border-color: var(--surface-accent-blue-border); color: var(--color-text-primary); background: var(--surface-accent-blue-soft); }
.memo-toolbar { position: relative; z-index: 2; display: grid; gap: 6px; flex: 0 0 auto; min-width: 0; padding: 6px; border-bottom: 1px solid var(--color-border); overflow: visible; }
.memo-toolbar-row { display: flex; align-items: center; gap: 5px; min-width: 0; }
.memo-search { display: flex; align-items: center; gap: 5px; min-width: 0; height: 32px; padding: 0 4px 0 7px; border: 1px solid var(--color-border); border-radius: 4px; color: var(--color-text-muted); background: var(--color-bg-primary); }
.memo-search:focus-within { border-color: var(--color-accent-blue); }
.memo-search input { min-width: 0; flex: 1; border: 0; outline: 0; color: var(--color-text-primary); background: transparent; font: inherit; font-size: 14px; }
.memo-search input::-webkit-search-cancel-button { display: none; }
.memo-search button { width: 20px; height: 20px; }
.memo-date-control { position: relative; flex: 1 1 auto; min-width: 0; }
.memo-date-control .memo-date-button { width: 100%; justify-content: flex-start; }
.memo-date-button span { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.memo-date-button, .memo-add-button, .memo-date-menu button { display: inline-flex; align-items: center; justify-content: center; gap: 5px; height: 32px; padding: 0 7px; border: 1px solid var(--color-border); border-radius: 4px; color: var(--color-text-secondary); background: var(--color-bg-primary); cursor: pointer; font-size: 14px; white-space: nowrap; }
.memo-date-button.active, .memo-date-button:hover, .memo-add-button:hover { border-color: var(--surface-accent-blue-border); color: var(--color-text-primary); background: var(--surface-accent-blue-soft); }
.memo-add-button { color: var(--color-text-primary); border-color: var(--surface-accent-blue-border); background: var(--surface-accent-blue-soft); }
.memo-category-input { width: 100%; flex: 1; min-width: 0; height: 32px; padding: 0 6px; border: 1px solid var(--color-border); border-radius: 4px; color: var(--color-text-primary); background: var(--color-bg-primary); font: inherit; font-size: 14px; }
.memo-category-input:focus { border-color: var(--color-accent-blue); }
.memo-category-add { display: inline-flex; align-items: center; justify-content: center; width: 32px; height: 32px; flex: 0 0 auto; padding: 0; border: 1px solid var(--color-border); border-radius: 4px; color: var(--color-text-secondary); background: var(--color-bg-primary); cursor: pointer; }
.memo-date-menu { position: absolute; top: calc(100% + 5px); left: 0; z-index: 3; display: grid; gap: 7px; width: 280px; max-height: calc(100cqh - 138px); overflow: auto; padding: 8px; border: 1px solid var(--color-border); border-radius: 5px; background: var(--color-bg-secondary); box-shadow: none; }
.memo-date-quick-filters { display: flex; gap: 4px; overflow-x: auto; }
.memo-date-quick-filters button { flex: 1 0 auto; height: 32px; padding: 0 8px; border: 1px solid var(--color-border); border-radius: 3px; color: var(--color-text-secondary); background: var(--color-bg-primary); cursor: pointer; font: inherit; font-size: 13px; white-space: nowrap; }
.memo-date-quick-filters button:hover, .memo-date-quick-filters button.active { border-color: var(--surface-accent-blue-border); color: var(--color-text-primary); background: var(--surface-accent-blue-soft); }
.memo-date-menu label { display: grid; grid-template-columns: 24px minmax(0, 1fr); align-items: center; gap: 6px; color: var(--color-text-secondary); font-size: 14px; }
.memo-date-menu input { min-width: 0; height: 32px; padding: 0 6px; border: 1px solid var(--color-border); border-radius: 3px; outline: 0; color: var(--color-text-primary); color-scheme: dark; background: var(--color-bg-primary); font: inherit; }
.memo-date-menu input:focus { border-color: var(--color-accent-blue); }
.memo-date-menu button { justify-self: end; }
.memo-body { display: grid; min-width: 0; min-height: 0; overflow: hidden; }
.memo-categories { display: flex; flex-direction: column; min-width: 0; min-height: 0; padding: 6px; border-right: 1px solid var(--color-border); background: var(--surface-panel); }
.memo-category-list { display: flex; flex-direction: column; flex: 1; gap: 2px; min-height: 0; overflow-y: auto; }
.memo-category-list button { position: relative; display: grid; place-items: center; flex: 0 0 auto; width: 100%; min-height: 40px; height: auto; padding: 8px; border: 1px solid transparent; border-radius: 3px; overflow: hidden; color: var(--color-text-secondary); text-align: center; background: transparent; cursor: pointer; font: inherit; font-size: 16px; line-height: 1.4; overflow-wrap: anywhere; white-space: normal; }
.memo-category-list button > span { width: 100%; min-width: 0; }
.memo-category-row { display: flex; align-items: center; gap: 2px; min-width: 0; flex: 0 0 auto; }
.memo-category-row .memo-category-name { flex: 1; width: auto; min-width: 0; }
.memo-category-row .memo-category-action { width: 24px; min-height: 28px; padding: 3px; flex: 0 0 auto; }
.memo-category-row.is-editing { display: grid; grid-template-columns: minmax(0, 1fr) 24px; gap: 4px 2px; }
.memo-category-row.is-editing .memo-category-input { grid-column: 1; height: 40px; padding: 8px; text-align: center; font-size: 16px; line-height: 1.4; }
.memo-category-edit-actions { display: flex; grid-column: 1 / -1; gap: 4px; min-width: 0; }
.memo-category-edit-actions .memo-category-action { display: flex; align-items: center; justify-content: center; gap: 4px; width: auto; min-width: 0; height: 28px; padding: 0 4px; flex: 1; border-color: var(--color-border); background: var(--color-bg-secondary); font-size: 12px; }
.memo-category-edit-actions .memo-category-action > span { width: auto; }
.memo-category-action:disabled { opacity: 0.45; cursor: default; }
.memo-category-list button:hover { border-color: var(--color-border); color: var(--color-text-primary); background: var(--color-bg-secondary); }
.memo-category-list button.active { border-color: var(--surface-accent-blue-border); color: var(--color-text-primary); background: var(--surface-accent-blue-soft); }
.memo-category-list button.active::before { content: ''; position: absolute; inset: -1px auto -1px -1px; width: 3px; background: var(--color-accent-blue); pointer-events: none; }
.memo-category-create { display: flex; align-items: center; flex: 0 0 auto; gap: 4px; margin-top: 6px; padding-top: 6px; border-top: 1px solid var(--color-border); }
.memo-list { position: relative; z-index: 2; display: flex; flex-direction: column; min-width: 0; min-height: 0; background: var(--surface-panel); }
.memo-list-items { flex: 1; min-height: 0; overflow-y: auto; padding: 6px; }
.memo-list-item { display: flex; flex-direction: column; justify-content: center; gap: 4px; width: 100%; min-width: 0; min-height: 44px; padding: 9px 10px; border: 1px solid transparent; border-radius: 4px; overflow: hidden; color: var(--color-text-secondary); text-align: left; text-overflow: ellipsis; white-space: nowrap; background: transparent; cursor: pointer; font-size: 14px; }
.memo-list-title { display: block; width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: var(--sh-weight-emphasis); line-height: 1.5; }
.memo-list-description { display: -webkit-box; width: 100%; overflow: hidden; -webkit-box-orient: vertical; -webkit-line-clamp: 2; color: var(--color-text-secondary); font-size: 13px; line-height: 1.5; white-space: normal; overflow-wrap: anywhere; }
.memo-row { position: relative; }
.memo-row + .memo-row { border-top: 1px solid var(--color-border); }
.memo-row-head { display: flex; align-items: baseline; gap: 8px; width: 100%; min-width: 0; padding-right: 21px; }
.memo-row-head time, .memo-row-category { flex: none; color: var(--color-text-muted); font-size: 12px; line-height: 1.5; }
.memo-row-category { max-width: 100%; overflow: hidden; text-overflow: ellipsis; }
.memo-list-title { min-width: 0; flex: 1; }
.unnamed .memo-list-title { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 4; font-weight: var(--font-content-weight); font-family: var(--font-content); white-space: normal; overflow-wrap: anywhere; color: var(--color-text-primary); }
.unnamed:has(.memo-list-description) .memo-list-title { -webkit-line-clamp: 2; }
.memo-pin, .memo-hits button { display: inline-grid; place-items: center; width: 24px; height: 26px; background: transparent; border: 0; border-radius: 3px; color: var(--color-text-secondary); cursor: pointer; padding: 0; }
.memo-pin { position: absolute; top: 7px; right: 6px; opacity: 0; }
.memo-row:hover .memo-pin, .memo-pin:focus-visible, .memo-pin.pinned, .memo-row.selected .memo-pin { opacity: 1; }
.memo-pin.pinned, .memo-pin:hover, .memo-hits button:hover { color: var(--color-accent-blue); }
.memo-hits { display: flex; align-items: center; gap: 2px; color: var(--color-text-secondary); font-size: 13px; }
.memo-row mark, .memo-content-preview :deep(mark[data-hit]) { background: var(--surface-accent-blue-soft); color: var(--color-accent-blue); font-weight: var(--sh-weight-emphasis); }
.memo-content-preview :deep(mark[data-hit].current) { outline: 1px solid var(--color-accent-blue); }
.memo-divider { background: linear-gradient(to right, transparent 2px, var(--color-border) 2px 3px, transparent 3px); cursor: col-resize; touch-action: none; }
.memo-divider:hover, .memo-divider:active { background: var(--color-accent-blue); }
.memo-sort { flex: none; height: 32px; color: var(--color-text-secondary); background: var(--color-bg-primary); border: 1px solid var(--color-border); border-radius: 4px; font: inherit; font-size: 13px; }
.memo-search .memo-scope { gap: 2px; width: auto; max-width: 40%; height: 24px; padding: 0 4px; background: var(--surface-accent-blue-soft); color: var(--color-accent-blue); font-size: 13px; white-space: nowrap; }
.memo-scope span { overflow: hidden; text-overflow: ellipsis; }
.memo-scope svg { flex: none; }
.memo-list-item:hover { border-color: var(--color-border); color: var(--color-text-primary); background: var(--color-bg-secondary); }
.memo-list-item.active { border-color: var(--surface-accent-blue-border); color: var(--color-text-primary); background: var(--surface-accent-blue-soft); }
.memo-empty { padding: 18px 8px; color: var(--color-text-muted); font-size: 14px; text-align: center; }
.memo-editor { container: memo-editor / inline-size; display: flex; flex-direction: column; min-width: 0; min-height: 0; gap: 8px; padding: 10px; background: var(--color-bg-primary); }
.memo-editor-heading { display: flex; align-items: center; gap: 5px; min-width: 0; }
.memo-editor-actions, .memo-action-strip { display: flex; align-items: center; gap: 4px; min-width: 0; }
.memo-editor-actions { flex: none; }
.memo-action-strip { flex: 1; overflow-x: auto; }
.memo-popover-control { position: relative; flex: none; }
.memo-menu { position: absolute; z-index: 3; top: calc(100% + 4px); right: 0; width: 168px; max-height: min(340px, calc(100cqh - 155px)); overflow: auto; padding: 4px; background: var(--color-bg-secondary); border: 1px solid var(--color-border); border-radius: 4px; }
.memo-outline { width: min(280px, calc(100cqw - 40px)); }
.memo-editor-actions .memo-menu button { width: 100%; height: auto; min-height: 32px; justify-content: flex-start; padding: 5px 8px; gap: 6px; text-align: left; white-space: normal; overflow-wrap: anywhere; font: inherit; font-size: 14px; }
.memo-menu button[title="删除备忘录"] { color: var(--color-accent-red); }
.memo-editor-actions button { flex-shrink: 0; }
.memo-editor-actions .memo-text-button { width: auto; padding: 0 7px; border-color: var(--color-border); background: var(--color-bg-primary); font: inherit; font-size: 14px; white-space: nowrap; }
.memo-copy-button:disabled,
.memo-export-button:disabled { opacity: 0.45; cursor: default; }
.memo-title-input { width: 100%; min-width: 0; height: 38px; flex: 1; padding: 0 7px; border: 1px solid var(--color-border); border-radius: 4px; outline: 0; color: var(--color-text-primary); background: var(--color-bg-secondary); font: inherit; font-size: 18px; font-weight: var(--sh-weight-emphasis); }
.memo-category-select { max-width: 120px; min-width: 84px; height: 32px; flex: 0 0 auto; margin-left: auto; padding: 0 5px; border: 1px solid var(--color-border); border-radius: 4px; color: var(--color-text-secondary); background: var(--color-bg-secondary); font: inherit; font-size: 13px; }
.memo-title-input:focus { border-color: var(--color-accent-blue); }
.memo-title-input::placeholder { color: inherit; opacity: 1; }
.memo-metadata { display: grid; grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr); align-items: center; gap: 8px; min-width: 0; min-height: 22px; flex: 0 0 auto; color: var(--color-text-muted); font-size: 12px; white-space: nowrap; }
.memo-metadata span { overflow: hidden; text-overflow: ellipsis; }
.memo-created-at { grid-column: 2; text-align: center; color: var(--color-text-primary); }
.memo-status { display: flex; justify-content: flex-end; gap: 8px; min-width: 0; overflow: hidden; }
.memo-metadata .is-error { color: var(--color-accent-red); }
.memo-content-input { width: 100%; flex: 1; min-width: 0; min-height: 0; resize: none; padding: 12px; border: 1px solid var(--color-border); border-radius: 4px; outline: 0; color: var(--color-text-primary); background: var(--color-bg-secondary); font-family: var(--font-content); font-weight: var(--font-content-weight); font-size: 16px; line-height: 1.7; }
.memo-content-input:focus { border-color: var(--color-accent-blue); }
.memo-attachments { display: flex; flex: 0 0 auto; flex-wrap: wrap; gap: 7px; min-height: 0; max-height: 150px; overflow: auto; padding: 7px; border: 1px solid var(--color-border); border-top: 0; background: var(--color-bg-secondary); }
.memo-attachment { display: grid; place-items: center; width: 110px; height: 80px; padding: 4px; border: 1px solid var(--color-border); border-radius: 4px; color: var(--color-text-secondary); background: var(--color-bg-primary); cursor: zoom-in; }
.memo-attachment:hover { border-color: var(--surface-accent-blue-border); background: var(--surface-accent-blue-soft); }
.memo-attachment img { width: 100%; height: 70px; object-fit: contain; }
.memo-attachment span { display: flex; align-items: center; justify-content: center; color: var(--color-text-muted); font-size: 13px; }
.memo-attachment code { overflow: hidden; font-size: 12px; text-overflow: ellipsis; white-space: nowrap; }
.memo-editor-actions .memo-preview-button { width: auto; height: 32px; padding: 0 7px; gap: 4px; font-size: 14px; white-space: nowrap; }
.memo-preview-button.active { border-color: var(--surface-accent-blue-border); color: var(--color-text-primary); background: var(--surface-accent-blue-soft); }
.memo-content-preview { width: 100%; flex: 1; min-width: 0; min-height: 0; overflow: auto; padding: 12px; border: 1px solid var(--color-border); border-radius: 4px; color: var(--color-text-primary); background: var(--color-bg-secondary); font-family: var(--font-content); font-weight: var(--font-content-weight); font-size: 16px; line-height: 1.7; word-break: break-word; }
.memo-html-preview { padding: 0; overflow: hidden; }
.memo-html-preview-frame { display: block; width: 100%; height: 100%; border: 0; background: var(--color-bg-primary); }
.memo-content-preview a { color: var(--color-accent-blue); text-decoration: underline; }
.memo-content-preview a:hover { color: var(--color-accent-blue); }
.memo-image-preview-trigger { display: block; max-width: 100%; padding: 0; margin: 6px 0; border: 0; background: transparent; cursor: zoom-in; }
.memo-image-preview-trigger img { display: block; max-width: 100%; max-height: 240px; object-fit: contain; border: 1px solid var(--color-border); }
.memo-image-modal { position: fixed; inset: 0; z-index: 10; display: flex; flex-direction: column; min-width: 0; min-height: 0; background: var(--color-bg-primary); }
.memo-image-toolbar { display: flex; align-items: center; gap: 6px; min-height: 38px; padding: 0 8px; border-bottom: 1px solid var(--color-border); background: var(--color-bg-secondary); font-size: 14px; }
.memo-image-toolbar span:first-child { margin-right: auto; }
.memo-image-toolbar button { display: inline-flex; align-items: center; justify-content: center; width: 28px; height: 28px; padding: 0; border: 1px solid var(--color-border); border-radius: 4px; color: var(--color-text-primary); background: var(--color-bg-primary); cursor: pointer; }
.memo-image-toolbar button:hover { background: var(--surface-accent-blue-soft); }
.memo-image-stage { display: flex; flex: 1; align-items: safe center; justify-content: safe center; min-width: 0; min-height: 0; overflow: auto; cursor: grab; touch-action: none; }
.memo-image-stage:active { cursor: grabbing; }
.memo-image-stage img { display: block; max-width: none; max-height: none; flex: none; object-fit: contain; image-rendering: auto; }
.memo-editor-empty { display: flex; flex: 1; align-items: center; justify-content: center; gap: 7px; color: var(--color-text-muted); font-size: 14px; }
.memo-error { position: absolute; right: 10px; bottom: 8px; left: 10px; z-index: 2; max-height: 48px; overflow: auto; padding: 6px 8px; border: 1px solid var(--surface-accent-red-border); border-radius: 4px; color: var(--color-accent-red); background: var(--surface-accent-red-soft); font-size: 13px; }
.memo-titlebar, .memo-resize { touch-action: none; }
.memo-resize { position: absolute; z-index: 4; }
.memo-resize.is-n, .memo-resize.is-s { left: 12px; width: calc(100% - 24px); height: 8px; cursor: ns-resize; }
.memo-resize.is-n { top: 0; }.memo-resize.is-s { bottom: 0; }
.memo-resize.is-e, .memo-resize.is-w { top: 12px; width: 8px; height: calc(100% - 24px); cursor: ew-resize; }
.memo-resize.is-e { right: 0; }.memo-resize.is-w { left: 0; }
.memo-resize.is-ne, .memo-resize.is-nw, .memo-resize.is-se, .memo-resize.is-sw { width: 18px; height: 18px; }
.memo-resize.is-ne { top: 0; right: 0; cursor: nesw-resize; }.memo-resize.is-nw { top: 0; left: 0; cursor: nwse-resize; }
.memo-resize.is-se { right: 0; bottom: 0; cursor: nwse-resize; }.memo-resize.is-sw { bottom: 0; left: 0; cursor: nesw-resize; }
button:disabled { opacity: 0.45; cursor: default; }

@container memo-editor (max-width: 395px) {
  .memo-preview-button span { display: none; }
  .memo-editor-actions .memo-preview-button { width: 26px; padding: 0; }
  .memo-editor-actions .memo-text-button { padding: 0 4px; font-size: 13px; }
  .memo-editor-actions, .memo-action-strip { gap: 2px; }
  .memo-category-select { min-width: 72px; max-width: 80px; padding: 0 2px; }
}
@container memo-window (max-width: 860px) {
  .memo-toolbar-row { gap: 3px; }
  .memo-date-button, .memo-add-button { padding: 0 4px; gap: 2px; font-size: 13px; }

  .memo-editor { padding: 6px; }
}
</style>
