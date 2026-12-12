import { parseArgs } from 'node:util'
import { pathToFileURL } from 'node:url'

export const FIELD_CONSUMERS = {
  complete: { 'superhigh-html/SKILL.md': 'Choose whether further evidence is required before diagnosing the feature.' },
  errors: { 'superhigh-html/SKILL.md': 'Distinguish connection, permission and unavailable-frame failures.' },
  view: { 'superhigh-html/SKILL.md': 'Interpret the selected HTML, IUI, chat, theme or notification evidence.' },
  frames: { 'superhigh-html/SKILL.md': 'Locate broken images, media errors and missing model canvases in the target frame.' },
  frameTotal: { 'superhigh-html/SKILL.md': 'Check how many frames belong to the selected view.' },
  remainingFrames: { 'superhigh-html/SKILL.md': 'Increase the limit or narrow the frame selection when coverage was capped.' },
  notices: { 'superhigh-html/SKILL.md': 'Distinguish missing windows from hidden native notifications.' },
  chat: { 'superhigh-html/references/chat-history.md': 'Check rendered history, read-only mode, tool details and panel alignment before selecting the next UI action.' },
  'chat.sidebar': { 'superhigh-html/references/chat-history.md': 'Expect one current workspace group. Check renderedOtherGroups even when expandedOtherGroups is zero. Collapsed groups must have zero renderedCollapsedRows.' },
  'chat.receipts': { 'superhigh-html/references/chat-history.md': 'Check native and supplemental message counts, outstanding confirmations and draft length during mid-turn and late-receipt acceptance.' },
  'chat.usage': { 'superhigh-html/references/chat-history.md': 'Check the latest rendered token totals, cache details, cost labels and source tooltips within the requested limit.' },
  'chat.runtime': { 'superhigh-html/references/chat-history.md': 'Check terminalHosts, mountedTerminals and loadedTerminalResources on chat startup and after switching modes; null resource counts require another collection method.' },
  'chat.questions': { 'superhigh-html/references/chat-history.md': 'Check visible forms and disabledSubmits before answering and after native acknowledgement; verify answer content in the native session.' },
  'chat.controls': { 'superhigh-html/references/chat-history.md': 'Check the visible model picker and Fast toggle before and after a settings action without reading drafts.' },
  'chat.nativeControls': { 'superhigh-html/references/chat-history.md': 'Compare the explicitly selected terminal session model, effort, tier and settings revision with the visible controls after native acknowledgement.' },
  'chat.reader': { 'superhigh-html/references/chat-history.md': 'Check filters, outline, step batches and bounded text-block lengths before and after expanding native history.' },
  'chat.layout.columnAlignment': { 'superhigh-html/references/chat-history.md': 'Check column centers, declared transcript inset and change-summary edges; retain raw deltas when --expect-chat-alignment validates the layout.' },
  theme: { 'superhigh-html/SKILL.md': 'Compare the actual target element and its background layers with host theme tokens and identify overrides.' },
  elements: { 'superhigh-html/SKILL.md': 'Read bounded form values, geometry, computed colors, borders and scroll dimensions to verify input retention and diagnose faint or clipped content.' },
  'elements.clickPoint': { 'superhigh-html/SKILL.md': 'Click a hit-tested visible fragment when a wrapped link or partially clipped control has no clickable bounding-box center; null requires scrolling or resolving an obstruction.' },
  remainingElements: { 'superhigh-html/SKILL.md': 'Narrow the selector or increase the bound before judging the selected elements.' },
  terminal: { 'superhigh-html/references/terminal-rendering.md': 'Check the active renderer and fallback, disposed hosts, canvas scaling and loaded Wraith Wasm before accepting a renderer change.' },
  'terminal.hosts.restoring': { 'superhigh-html/references/terminal-rendering.md': 'Wait for the terminal restore overlay to leave before accepting its renderer.' },
  'terminal.hosts.ready': { 'superhigh-html/references/terminal-rendering.md': 'Require a mounted terminal within the viewport and a visible GPU canvas before --expect-renderer succeeds.' },
}

export function snapshotTheme(selector, token, limit, document) {
  const target = document.querySelector(selector)
  if (!target) return null
  const window = document.defaultView
  const styleOf = element => window.getComputedStyle(element)
  const targetStyle = styleOf(target)
  const rootStyle = styleOf(document.documentElement)
  const layers = []
  let node = target
  while (node && layers.length < limit) {
    const style = styleOf(node)
    layers.push({ tag: node.tagName.toLowerCase(), background: style.backgroundColor,
      backgroundImage: style.backgroundImage && style.backgroundImage !== 'none' ? 'present' : 'none', opacity: style.opacity })
    node = node.parentElement
  }
  return { title: document.title, theme: { selector, token: token || null,
    rootToken: token ? rootStyle.getPropertyValue(token).trim() : null,
    targetToken: token ? targetStyle.getPropertyValue(token).trim() : null,
    background: targetStyle.backgroundColor, foreground: targetStyle.color,
    colorScheme: targetStyle.colorScheme, layers, remainingLayers: Boolean(node) } }
}

export function snapshotElement(selector, limit, document) {
  const elements = [...document.querySelectorAll(selector)]
  if (!elements.length) return null
  return { title: document.title, elements: elements.slice(0, limit).map(element => {
    const { x, y, width, height } = element.getBoundingClientRect()
    const style = document.defaultView.getComputedStyle(element)
    let clickPoint = null
    if (style.visibility !== 'hidden' && style.display !== 'none' && document.elementFromPoint) {
      for (const rect of element.getClientRects()) {
        const left = Math.max(0, rect.left), top = Math.max(0, rect.top)
        const right = Math.min(document.defaultView.innerWidth, rect.right)
        const bottom = Math.min(document.defaultView.innerHeight, rect.bottom)
        if (right <= left || bottom <= top) continue
        const point = { x: Math.round((left + right) / 2), y: Math.round((top + bottom) / 2) }
        if (point.x < left || point.x >= right || point.y < top || point.y >= bottom) continue
        const hit = document.elementFromPoint(point.x, point.y)
        if (hit && element.contains(hit)) { clickPoint = point; break }
      }
    }
    return { tag: element.tagName.toLowerCase(), id: element.id || null,
      visible: width > 0 && height > 0 && style.visibility !== 'hidden' && style.display !== 'none',
      text: element.textContent.slice(0, 160),
      value: element.type !== 'password' && typeof element.value === 'string' ? element.value.slice(0, 160) : null,
      rect: { x, y, width, height },
      clickPoint,
      style: { foreground: style.color, background: style.backgroundColor,
        border: { top: style.borderTop, right: style.borderRight, bottom: style.borderBottom, left: style.borderLeft },
        borderCollapse: style.borderCollapse, borderSpacing: style.borderSpacing,
        borderRadius: style.borderRadius, overflowX: style.overflowX, overflowY: style.overflowY },
      scroll: { clientWidth: element.clientWidth, clientHeight: element.clientHeight,
        width: element.scrollWidth, height: element.scrollHeight } }
  }), remainingElements: Math.max(0, elements.length - limit) }
}

export function snapshotTerminal(selector, limit, document) {
  const window = document.defaultView
  const visible = element => {
    if (!element.getClientRects().length) return false
    const { x, y, width, height } = element.getBoundingClientRect()
    const style = window.getComputedStyle(element)
    return width > 0 && height > 0 && x < window.innerWidth && y < window.innerHeight
      && x + width > 0 && y + height > 0 && style.visibility !== 'hidden' && style.display !== 'none'
  }
  const rect = element => {
    const { x, y, width, height } = element.getBoundingClientRect()
    return { x, y, width, height }
  }
  const hosts = [...document.querySelectorAll(selector)]
  const resources = typeof window.performance?.getEntriesByType === 'function' ? window.performance.getEntriesByType('resource') : null
  const wasm = resources?.filter(resource => /\/wraith[^/?#]*\.wasm(?:[?#]|$)/i.test(resource.name)) ?? []
  return { title: document.title, terminal: {
    selector, secureContext: window.isSecureContext ?? null, gpuAvailable: Boolean(window.navigator?.gpu),
    devicePixelRatio: window.devicePixelRatio, viewport: { width: window.innerWidth, height: window.innerHeight },
    hostTotal: hosts.length, remainingHosts: Math.max(0, hosts.length - limit),
    hosts: hosts.slice(0, limit).map(host => {
      const canvases = [...host.querySelectorAll('canvas')]
      const shown = visible(host), mounted = Boolean(host.querySelector('.xterm'))
      const restoring = Boolean(host.parentElement?.querySelector(':scope > .terminal-restore-status'))
      const renderer = host.dataset.terminalRenderer ?? null
      const ready = shown && mounted && !restoring && (renderer === 'dom'
        || (renderer === 'webgpu' && canvases.some(canvas => visible(canvas) && canvas.width > 0 && canvas.height > 0)))
      return { visible: shown, mounted, restoring, ready,
        renderer, fallbackReason: host.dataset.terminalRendererFallback ?? null,
        rect: rect(host), canvasTotal: canvases.length, remainingCanvases: Math.max(0, canvases.length - limit),
        canvases: canvases.slice(0, limit).map(canvas => ({ visible: visible(canvas),
          pixels: { width: canvas.width, height: canvas.height }, rect: rect(canvas) })) }
    }),
    wasm: { observed: resources !== null, total: wasm.length, remaining: Math.max(0, wasm.length - limit),
      resources: wasm.slice(0, limit).map(resource => ({
        asset: resource.name.split(/[?#]/)[0].split('/').at(-1), decodedBytes: resource.decodedBodySize ?? null,
      })) },
  } }
}

export function snapshotChat(limit, document) {
  const root = document.querySelector('.chat-workspace')
  if (!root) return null
  const window = document.defaultView
  const visible = element => Boolean(element && element.getClientRects().length
    && window.getComputedStyle(element).visibility !== 'hidden' && window.getComputedStyle(element).display !== 'none')
  if (!visible(root)) return null
  const rect = element => {
    if (!visible(element)) return null
    const { x, y, width, height } = element.getBoundingClientRect()
    return { x, y, width, height }
  }
  const history = [...root.querySelectorAll('.cli-chat--history')].find(visible)
  const active = history ?? [...root.querySelectorAll('.cli-chat')].find(visible)
  const pendingMessages = [...active?.querySelectorAll('.cli-chat-pending') ?? []]
  const rows = [...root.querySelectorAll('.chat-history-row')]
  // Retained history rows keep the same wrapper and status label after exit.
  const topRows = [...root.querySelectorAll('.chat-live-row')]
  const liveRows = topRows.filter(row => row.querySelector('.chat-live-close'))
  const groups = [...root.querySelectorAll('.chat-history-group')]
  const otherWorkspace = group => !group.querySelector('.chat-project-row.current')
  const expandedGroups = groups.filter(group => group.querySelector('.chat-project-toggle')?.getAttribute('aria-expanded') === 'true')
  const errors = [...root.querySelectorAll('.chat-history-error,.cli-chat-error,.cli-session-questions [role="alert"]')].filter(visible)
  const questionForms = [...active?.querySelectorAll('.cli-session-questions form') ?? []].filter(visible)
  const resources = typeof window.performance?.getEntriesByType === 'function' ? window.performance.getEntriesByType('resource') : null
  const sidebar = root.querySelector('.chat-history-sidebar')
  const provider = root.querySelector('[aria-label="筛选智能体"]')
  const preview = document.querySelector('.chat-workspace-preview')
  const search = document.querySelector('.command-search')
  const sort = document.querySelector('.search-sort-select')
  const previewRect = rect(preview)
  const model = active?.querySelector('.cli-chat-model')
  const fast = active?.querySelector('.cli-chat-composer .chat-fast-button')
  const usageFooters = [...active?.querySelectorAll('.cli-chat-usage') ?? []].filter(visible)
  const label = element => element?.textContent.trim().slice(0, 160) ?? null
  const toolbar = active?.querySelector('.cli-chat-reader-toolbar')
  const outline = active?.querySelector('.cli-chat-outline')
  const stepDetails = [...active?.querySelectorAll('.cli-chat-step-disclosure') ?? []].filter(visible)
  const outputs = [...active?.querySelectorAll('.cli-chat-step-output') ?? []].filter(visible)
  const blocks = [...active?.querySelectorAll('.cli-chat-block') ?? []].filter(visible)
  const hasButton = (element, text) => [...element.querySelectorAll('button')].some(button => visible(button) && button.textContent.trim() === text)
  const column = active?.querySelector('.cli-chat-scroll .cli-chat-column')
  const turnRect = rect(active?.querySelector('.cli-chat-turn'))
  let columnContent = null
  if (visible(column)) {
    const bounds = rect(column)
    const style = window.getComputedStyle(column)
    const left = parseFloat(style.paddingLeft) || 0
    const right = parseFloat(style.paddingRight) || 0
    columnContent = { ...bounds, x: bounds.x + left, width: bounds.width - left - right }
  }
  const contentRect = turnRect ?? columnContent
  const composerRect = rect(active?.querySelector('.cli-chat-composer'))
  const changesRect = rect(active?.querySelector('.chat-changes'))
  const difference = (bounds, reference = composerRect) => bounds && reference ? {
    left: bounds.x - reference.x,
    right: bounds.x + bounds.width - reference.x - reference.width,
    width: bounds.width - reference.width,
  } : null
  const contentDelta = contentRect?.width > 0 && composerRect?.width > 0 ? difference(contentRect) : null
  const changesDelta = difference(changesRect)
  const insetToken = active ? window.getComputedStyle(active).getPropertyValue('--chat-transcript-inset').trim() : ''
  const inset = insetToken ? (/^(?:0|(?:\d+(?:\.\d+)?|\.\d+)px)$/.test(insetToken) ? parseFloat(insetToken) : null) : 0
  const expectedContent = inset > 0 ? columnContent && {
    ...columnContent, x: columnContent.x + (turnRect ? inset : 0),
    width: columnContent.width - (turnRect ? inset * 2 : 0),
  } : composerRect
  const expectedDelta = contentDelta && expectedContent?.width > 0 ? difference(contentRect, expectedContent) : null
  const centerDelta = columnContent && composerRect ? columnContent.x + columnContent.width / 2 - composerRect.x - composerRect.width / 2 : null
  const tolerance = 1
  const withinTolerance = delta => Object.values(delta).every(value => Math.abs(value) <= tolerance)
  const aligned = inset !== null && expectedDelta ? withinTolerance(expectedDelta)
    && (!changesDelta || withinTolerance(changesDelta))
    && (inset === 0 || (Math.abs(centerDelta) <= tolerance && columnContent.width <= composerRect.width + tolerance)) : null
  return { title: document.title, chat: {
    scope: 'rendered-chat-dom', mode: history ? 'history' : active ? 'live' : 'native-or-empty',
    providerFilter: provider?.value ?? null,
    runtime: {
      terminalHosts: root.querySelectorAll('.terminal-host').length,
      mountedTerminals: root.querySelectorAll('.xterm').length,
      loadedTerminalResources: resources ? resources.filter(resource => /\/(?:xterm[.-]|wraith_engine[._-]|addon-(?:fit|serialize|webgl)[.-])/i.test(resource.name)).length : null,
    },
    questions: { forms: questionForms.length,
      disabledSubmits: questionForms.filter(form => form.querySelector('button[type="submit"]')?.disabled).length },
    controls: {
      model: { visible: visible(model), label: visible(model) ? model.textContent.trim().slice(0, 160) : null,
        disabled: visible(model) ? model.disabled : null, expanded: visible(model) ? model.getAttribute('aria-expanded') === 'true' : null },
      fast: { visible: visible(fast), pressed: visible(fast) ? fast.getAttribute('aria-pressed') === 'true' : null,
        disabled: visible(fast) ? fast.disabled : null },
      modelMenuVisible: [...document.querySelectorAll('.chat-model-menu')].some(visible),
      effortMenuVisible: [...document.querySelectorAll('.chat-model-submenu')].some(visible),
    },
    sidebar: { visible: visible(sidebar), renderedGroups: groups.length,
      renderedOtherGroups: groups.filter(otherWorkspace).length,
      expandedGroups: expandedGroups.length, expandedOtherGroups: expandedGroups.filter(otherWorkspace).length,
      renderedCollapsedRows: groups.filter(group => group.querySelector('.chat-project-toggle')?.getAttribute('aria-expanded') === 'false')
        .reduce((sum, group) => sum + group.querySelectorAll('.chat-history-row').length, 0),
      renderedRows: rows.length, renderedLiveRows: liveRows.length,
      renderedUnreadRows: liveRows.filter(row => row.querySelector('.chat-history-row.finished')).length,
      renderedExitedRows: topRows.length - liveRows.length },
    content: { renderedTurns: active?.querySelectorAll('.cli-chat-turn:not(.cli-chat-pending)').length ?? 0,
      answerCharacters: [...active?.querySelectorAll('.cli-chat-answer-body') ?? []].reduce((sum, item) => sum + item.textContent.length, 0),
      expandedSteps: stepDetails.filter(element => element.open).length,
      outputCharacters: outputs.reduce((sum, item) => sum + item.textContent.length, 0),
      earlierPageAvailable: [...active?.querySelectorAll('.cli-chat-thinking-toggle') ?? []].some(button => button.textContent.trim() === '加载更早记录') },
    reader: {
      toolbarVisible: visible(toolbar),
      filter: ({ all: '全部', dialog: '对话', changes: '改动' })[active?.getAttribute('data-chat-detail')]
        ?? label(toolbar?.querySelector('.cli-chat-reader-filters [aria-pressed="true"]')),
      searchCharacters: toolbar?.querySelector('input[type="search"]')?.value.length ?? 0,
      outlineVisible: visible(outline), outlineItems: visible(outline) ? outline.querySelectorAll('button').length : 0,
      steps: { rendered: active?.querySelectorAll('.cli-chat-steps > li').length ?? 0, details: stepDetails.length,
        failed: stepDetails.filter(element => element.classList.contains('cli-chat-step-failed')).length,
        moreAvailable: [...active?.querySelectorAll('.cli-chat-thinking-toggle') ?? []].some(button => visible(button) && button.textContent.trim().startsWith('显示后续步骤')) },
      blocks: { total: blocks.length, remaining: Math.max(0, blocks.length - limit),
        items: blocks.slice(0, limit).map(block => ({ characters: [...block.querySelectorAll('.cli-chat-step-output')].filter(visible).reduce((sum, item) => sum + item.textContent.length, 0),
          expandAvailable: hasButton(block, '显示全文'), moreAvailable: hasButton(block, '加载更多'),
          expanded: hasButton(block, '收起'), loading: [...block.querySelectorAll('[role="status"]')].some(visible),
          failed: [...block.querySelectorAll('.cli-chat-block-error')].some(visible) })) },
    },
    receipts: {
      nativeMessages: [...active?.querySelectorAll('.cli-chat-user-bubble') ?? []].filter(element => !element.closest('.cli-chat-pending')).length,
      supplementalMessages: active?.querySelectorAll('.cli-chat-step--user .cli-chat-user-bubble').length ?? 0,
      pendingMessages: pendingMessages.length,
      unconfirmedMessages: pendingMessages.filter(element => element.querySelector('.cli-chat-note')?.textContent.trim().startsWith('暂未确认 CLI 接收')).length,
      draftCharacters: active?.querySelector('.cli-chat-input')?.value.length ?? 0,
    },
    usage: { total: usageFooters.length, remaining: Math.max(0, usageFooters.length - limit),
      items: usageFooters.slice(-limit).map(footer => {
        const spans = [...footer.querySelectorAll(':scope > span')]
        return { duration: label(spans[0]), speed: spans.length > 3 ? label(spans[1]) : null,
          tokens: label(spans.at(-2)), tokensDetail: spans.at(-2)?.title.slice(0, 160) ?? null,
          cost: label(spans.at(-1)), costTitle: spans.at(-1)?.title.slice(0, 160) ?? null }
      }) },
    actions: { composerVisible: visible(active?.querySelector('.cli-chat-input')),
      resumeVisible: visible(active?.querySelector('.chat-resume-button')) },
    layout: { viewport: { width: window.innerWidth, height: window.innerHeight },
      horizontalOverflow: document.documentElement.scrollWidth > window.innerWidth,
      columnAlignment: { content: contentRect, composer: composerRect, changes: changesRect, contentDelta, changesDelta,
        inset, expectedContent, expectedDelta, centerDelta, tolerance, aligned },
      panels: { sidebar: rect(sidebar), main: rect(root.querySelector('.chat-workspace-main')), preview: previewRect },
      reader: { chat: rect(active), column: rect(active?.querySelector('.cli-chat-column')), outline: rect(outline), toolbar: rect(toolbar),
        toolbarOverflow: visible(toolbar) ? toolbar.scrollWidth > toolbar.clientWidth : null,
        minimumStepWidth: stepDetails.length ? Math.min(...stepDetails.map(element => element.getBoundingClientRect().width)) : null,
        minimumOutputWidth: outputs.length ? Math.min(...outputs.map(element => element.getBoundingClientRect().width)) : null },
      alignment: previewRect ? { previewLeft: previewRect.x, searchLeft: rect(search)?.x ?? null,
        sortRight: visible(sort) ? sort.getBoundingClientRect().right : null } : null },
    errorTotal: errors.length, remainingErrors: Math.max(0, errors.length - limit),
    errors: errors.slice(0, limit).map(item => item.textContent.slice(0, 160)),
  } }
}
export function snapshotDom(view, limit, document) {
  const root = view === 'iui' ? document.querySelector('.shui-root') : document
  if (!root) return null
  const images = view === 'iui' ? [...root.querySelectorAll('img')] : [...document.images]
  const broken = images.filter(image => image.complete && !image.naturalWidth)
  const result = {
    title: document.title,
    images: { total: images.length, loaded: images.filter(image => image.complete && image.naturalWidth > 0).length,
      pending: images.filter(image => !image.complete).length, broken: broken.length,
      brokenLabels: broken.slice(0, limit).map(image => image.alt.slice(0, 100)) },
  }
  if (view === 'iui') {
    const media = [...root.querySelectorAll('audio,video')]
    const canvases = [...root.querySelectorAll('.shui-model canvas')]
    const issues = [...root.querySelectorAll('.shui-issue')]
    Object.assign(result, {
      mediaTotal: media.length,
      media: media.slice(0, limit).map(item => ({ kind: item.tagName, ready: item.readyState,
        duration: Number.isFinite(item.duration) ? item.duration : null, time: item.currentTime,
        paused: item.paused, ended: item.ended, error: item.error?.code ?? null })),
      modelTotal: canvases.length,
      models: canvases.slice(0, limit).map(canvas => ({ width: canvas.width, height: canvas.height })),
      issueTotal: issues.length, issues: issues.slice(0, limit).map(item => item.textContent.slice(0, 160)),
    })
  }
  return result
}

export async function snapshotNotices(invoke, limit) {
  const labels = (await invoke('plugin:window|get_all_windows')).filter(label => label.startsWith('cli-completion-'))
  return { total: labels.length, remaining: Math.max(0, labels.length - limit),
    windows: await Promise.all(labels.slice(0, limit).map(async label => ({ label,
      visible: await invoke('plugin:window|is_visible', { label }) }))) }
}

export async function snapshotNativeControls(invoke, sessionId) {
  const controls = await invoke('read_terminal_chat_controls_command', { sessionId })
  const bounded = value => typeof value === 'string' ? value.slice(0, 160) : null
  return { sessionId, provider: bounded(controls.provider), model: bounded(controls.model), effort: bounded(controls.effort),
    serviceTier: bounded(controls.serviceTier),
    settingsRevision: Number.isSafeInteger(controls.settingsRevision) ? controls.settingsRevision : null,
    speedStateAvailable: Object.hasOwn(controls, 'serviceTier'),
    modelCount: Array.isArray(controls.models) ? controls.models.length : 0,
    canSelectModel: controls.canSelectModel === true }
}

export async function inspectPreview({ cdp, pageUrl, targetId, view, frameTitle, selector, themeToken, expectRenderer, expectChatMode, expectChatAlignment = false, sessionId, limit = 8 }) {
  if (expectChatMode && (view !== 'chat' || !['history', 'live'].includes(expectChatMode))) throw new Error('--expect-chat-mode history|live requires --view chat')
  if (expectChatAlignment && view !== 'chat') throw new Error('--expect-chat-alignment requires --view chat')
  if (sessionId && view !== 'chat') throw new Error('--session-id requires --view chat')
  selector ??= view === 'terminal' ? '.terminal-host' : 'body'
  const origin = new URL(cdp)
  if (!['http:', 'https:'].includes(origin.protocol)) throw new Error('--cdp requires an HTTP debugging origin')
  const response = await fetch(new URL('/json/list', origin), { signal: AbortSignal.timeout(5000) })
    .catch(() => { throw new Error('CDP discovery failed; check that the selected app exposes its debugging endpoint') })
  if (!response.ok) throw new Error(`CDP discovery: HTTP ${response.status}`)
  const targets = (await response.json()).filter(target => target.type === 'page' && target.url === pageUrl && (!targetId || target.id === targetId))
  if (targets.length !== 1) throw new Error(`Expected one exact --page-url${targetId ? ' and --target-id' : ''} match; found ${targets.length}${!targetId && targets.length > 1 ? '; select --target-id from /json/list' : ''}`)
  const ws = new WebSocket(targets[0].webSocketDebuggerUrl)
  const pending = new Map()
  const contexts = new Map()
  let sequence = 0
  const failPending = () => {
    for (const request of pending.values()) { clearTimeout(request.timer); request.reject(new Error('CDP disconnected')) }
    pending.clear()
  }
  ws.addEventListener('close', failPending)
  ws.addEventListener('message', event => {
    const message = JSON.parse(event.data)
    if (message.method === 'Runtime.executionContextCreated') contexts.set(message.params.context.id, message.params.context)
    if (message.method === 'Runtime.executionContextDestroyed') contexts.delete(message.params.executionContextId)
    if (message.method === 'Runtime.executionContextsCleared') contexts.clear()
    const request = pending.get(message.id)
    if (!request) return
    clearTimeout(request.timer); pending.delete(message.id)
    message.error ? request.reject(new Error(message.error.message)) : request.resolve(message.result)
  })
  function call(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = ++sequence
      const timer = setTimeout(() => { pending.delete(id); reject(new Error(`${method} timed out`)) }, 5000)
      pending.set(id, { resolve, reject, timer })
      ws.send(JSON.stringify({ id, method, params }))
    })
  }
  async function evaluate(contextId, expression) {
    const value = await call('Runtime.evaluate', { contextId, expression, awaitPromise: true, returnByValue: true })
    if (value.exceptionDetails) throw new Error(value.exceptionDetails.exception?.description ?? value.exceptionDetails.text)
    return value.result.value
  }
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => { reject(new Error('CDP connection timed out')) }, 5000)
      ws.addEventListener('open', () => { clearTimeout(timer); resolve() }, { once: true })
      ws.addEventListener('error', () => { clearTimeout(timer); reject(new Error('CDP connection failed')) }, { once: true })
    })
    await call('Runtime.enable')
    const tree = (await call('Page.getFrameTree')).frameTree
    const flatten = node => [node.frame, ...(node.childFrames ?? []).flatMap(flatten)]
    const expected = flatten(tree).filter(frame => view === 'html' ? frame.id !== tree.frame.id
      : ['theme', 'element', 'terminal'].includes(view) && frameTitle ? true : frame.id === tree.frame.id)
    const result = { view, complete: expected.length <= limit, frameTotal: expected.length,
      remainingFrames: Math.max(0, expected.length - limit), frames: [], errors: [] }
    for (const frame of expected.slice(0, limit)) {
      const context = [...contexts.values()].find(context => context.auxData?.isDefault && context.auxData.frameId === frame.id)
      if (!context) { result.errors.push({ frameId: frame.id, error: 'No available default execution context' }); continue }
      try {
        const title = await evaluate(context.id, 'document.title')
        if (frameTitle && title !== frameTitle) continue
        if (view === 'notices') {
          result.notices = await evaluate(context.id, `(${snapshotNotices})(window.__TAURI_INTERNALS__.invoke, ${limit})`)
        } else {
          const expression = view === 'chat' ? `(${snapshotChat})(${limit}, document)`
            : view === 'terminal' ? `(${snapshotTerminal})(${JSON.stringify(selector)}, ${limit}, document)`
            : view === 'element' ? `(${snapshotElement})(${JSON.stringify(selector)}, ${limit}, document)`
            : view === 'theme' ? `(${snapshotTheme})(${JSON.stringify(selector)}, ${JSON.stringify(themeToken ?? '')}, ${limit}, document)`
            : `(${snapshotDom})(${JSON.stringify(view)}, ${limit}, document)`
          const frame = await evaluate(context.id, expression)
          if (!frame) {
            if (['theme', 'element'].includes(view)) result.errors.push({ frameId: context.auxData.frameId, error: view === 'theme' ? 'No element matches the theme selector' : 'No element matches the selector' })
            continue
          }
          if (frame.chat && sessionId) frame.chat.nativeControls = await evaluate(context.id,
            `(${snapshotNativeControls})(window.__TAURI_INTERNALS__.invoke, ${JSON.stringify(sessionId)})`)
          result.frames.push({ frameId: context.auxData.frameId, ...frame })
          if (frame.chat?.remainingErrors || frame.chat?.reader.blocks.remaining || frame.theme?.remainingLayers || frame.remainingElements) result.complete = false
          if (frame.terminal?.remainingHosts || frame.terminal?.wasm.remaining || frame.terminal?.hosts.some(host => host.remainingCanvases)) result.complete = false
        }
      } catch (error) { result.errors.push({ frameId: context.auxData.frameId, error: error.message }) }
    }
    if (result.errors.length || (view === 'notices' ? !result.notices || result.notices.remaining > 0 : !result.frames.length)) result.complete = false
    if (expectChatMode && result.frames.some(frame => frame.chat && frame.chat.mode !== expectChatMode)) {
      result.errors.push({ error: `Visible chat mode does not match ${expectChatMode}` })
      result.complete = false
    }
    if (expectChatAlignment && (!result.frames.length || result.frames.some(frame => frame.chat?.layout?.columnAlignment?.aligned !== true))) {
      result.errors.push({ error: 'Chat columns are unavailable or differ from the composer by more than 1 CSS pixel' })
      result.complete = false
    }
    if (expectRenderer) {
      const hosts = result.frames.flatMap(frame => frame.terminal?.hosts ?? []).filter(host => host.visible && host.mounted)
      if (!hosts.length) result.errors.push({ error: `No visible mounted terminal for expected renderer ${expectRenderer}` })
      else if (hosts.some(host => host.renderer !== expectRenderer)) result.errors.push({ error: `Visible terminal renderer does not match ${expectRenderer}` })
      else if (hosts.some(host => !host.ready)) result.errors.push({ error: `Visible terminal is not ready for expected renderer ${expectRenderer}` })
      if (result.errors.length) result.complete = false
    }
    return result
  } finally { ws.close(); failPending() }
}

async function main() {
  try {
    const { values } = parseArgs({ options: { cdp: { type: 'string' }, 'page-url': { type: 'string' }, 'target-id': { type: 'string' },
      view: { type: 'string' }, 'frame-title': { type: 'string' }, selector: { type: 'string' },
      'theme-token': { type: 'string' }, 'expect-renderer': { type: 'string' }, 'expect-chat-mode': { type: 'string' }, 'expect-chat-alignment': { type: 'boolean' }, 'session-id': { type: 'string' }, limit: { type: 'string', default: '8' }, help: { type: 'boolean' } } })
    if (values.help) {
      console.log('Usage: node inspect-preview.mjs --cdp <HTTP origin> --page-url <exact URL> [--target-id <CDP target ID>] --view html|iui|chat|notices|theme|element|terminal [--frame-title <exact title>] [--selector <CSS selector>] [--theme-token color-bg-primary] [--expect-renderer webgpu|dom] [--expect-chat-mode history|live] [--expect-chat-alignment] [--session-id <terminal ID>] [--limit 1..20]\nRead-only snapshot; Node.js with built-in WebSocket required. Select --target-id from /json/list when several windows share the same URL. Chat reports frames[].chat with reader filters, outline, step batches, bounded text-block lengths, narrow-panel geometry and recent usage; --expect-chat-mode fails on a different visible chat mode; --expect-chat-alignment checks column centers and declared --chat-transcript-inset against the content column, or matching edges when no inset is declared; deviations over 1 CSS pixel and misaligned change summaries fail; --session-id reads bounded native settings for that exact terminal, without resuming or sending. HTML covers child frames; theme, element and terminal search frames when --frame-title is set. Terminal defaults to .terminal-host, omits terminal text and reports renderer, fallback, restoring/ready, canvas dimensions and Wraith Wasm assets. --expect-renderer requires a ready mounted terminal within the viewport; WebGPU also requires a visible canvas with nonzero pixel dimensions. Element reports bounded form values and geometry. Incomplete coverage exits nonzero. Inspect native composition and input in their actual consumers.')
      return
    }
    const limit = Number(values.limit)
    if (!values.cdp || !values['page-url'] || !['html', 'iui', 'chat', 'notices', 'theme', 'element', 'terminal'].includes(values.view)
      || (values.selector && !['theme', 'element', 'terminal'].includes(values.view))
      || (values['theme-token'] && values.view !== 'theme')
      || (values['session-id'] !== undefined && (values.view !== 'chat' || !values['session-id'].trim()))
      || (values['expect-renderer'] && (values.view !== 'terminal' || !['webgpu', 'dom'].includes(values['expect-renderer'])))
      || (values['expect-chat-mode'] && (values.view !== 'chat' || !['history', 'live'].includes(values['expect-chat-mode'])))
      || (values['expect-chat-alignment'] && values.view !== 'chat')
      || (values['theme-token'] && !/^(?:--)?[a-zA-Z0-9_-]+$/.test(values['theme-token']))
      || !Number.isInteger(limit) || limit < 1 || limit > 20) throw new Error('Invalid or missing argument; see --help')
    const themeToken = values['theme-token'] ? `--${values['theme-token'].replace(/^--/, '')}` : undefined
    const result = await inspectPreview({ cdp: values.cdp, pageUrl: values['page-url'], targetId: values['target-id'], view: values.view, frameTitle: values['frame-title'], selector: values.selector, themeToken, expectRenderer: values['expect-renderer'], expectChatMode: values['expect-chat-mode'], expectChatAlignment: values['expect-chat-alignment'], sessionId: values['session-id'], limit })
    console.log(JSON.stringify(result))
    if (!result.complete) process.exitCode = 1
  } catch (error) {
    console.log(JSON.stringify({ complete: false, errors: [{ error: error.message }] }))
    process.exitCode = 1
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main()
