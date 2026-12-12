import { parseArgs } from 'node:util'
import { writeFile } from 'node:fs/promises'
import { resolve, relative, isAbsolute, sep } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

// A real phone's isolated WebView only. No ADB input or interaction with display 0.
const { values } = parseArgs({ options: { cdp: { type: 'string' }, smoke: { type: 'boolean' }, recovery: { type: 'boolean' },
  'lan-fallback': { type: 'boolean' }, 'session-mode': { type: 'boolean' }, 'preview-markdown': { type: 'string' },
  'preview-html': { type: 'string' }, 'preview-width': { type: 'string' }, crop: { type: 'string' }, output: { type: 'string' }, help: { type: 'boolean' } } })
if (values.help) {
  console.log(`Usage: node check-phone-ui.mjs --cdp <mobile debug-start cdpUrl> [--smoke] [--session-mode] [--recovery | --lan-fallback] [--crop <selector> --output <png>]
       node check-phone-ui.mjs --cdp <url> [--preview-markdown <path>] [--preview-html <path>] [--preview-width <360|390>]
Use --session-mode with a chat-capable session and an empty composer. Use --lan-fallback with both a LAN address and an ADB route.
For file previews, open a chat-capable session and pass files containing tables from the workspace selected on the phone. The check inserts a fixture into the isolated chat view and copies tables to the phone clipboard.
Use mobile debug-stop afterwards.`)
  process.exit(0)
}
if (!values.cdp || new URL(values.cdp).hostname !== '127.0.0.1' || !!values.crop !== !!values.output || (values.recovery && values['lan-fallback'])) throw new Error('See --help')
const previewFiles = [
  { kind: 'Markdown', path: values['preview-markdown'], extension: /\.(?:md|mdx|markdown)$/i },
  { kind: 'HTML', path: values['preview-html'], extension: /\.(?:html?|xhtml)$/i },
].filter(file => file.path !== undefined)
const previewWidth = values['preview-width']
if (previewFiles.some(file => !file.extension.test(file.path)) ||
    (previewWidth !== undefined && (!previewFiles.length || !['360', '390'].includes(previewWidth)))) {
  throw new Error('Pass Markdown or HTML preview files and optionally --preview-width 360 or 390')
}
const targets = await (await fetch(new URL('/json/list', values.cdp), { signal: AbortSignal.timeout(5000) })).json()
const pages = targets.filter(page => page.type === 'page' && new URL(page.url).pathname.startsWith('/mobile/'))
if (pages.length !== 1) throw new Error('Expected exactly one isolated phone /mobile/ WebView; refusing ambiguous targets')
const ws = new WebSocket(pages[0].webSocketDebuggerUrl)
const pending = new Map()
let sequence = 0
let refusedRequests = 0
let chatFixture = ''
const previewOperations = new Set()
const interceptionErrors = []
ws.addEventListener('message', event => {
  const response = JSON.parse(event.data)
  if (response.method === 'Network.requestWillBeSent') {
    const { request } = response.params
    if (request.method === 'POST' && new URL(request.url).pathname === '/api/mobile/view') {
      let operation = 'unknown'
      try {
        const body = JSON.parse(request.postData)
        operation = body.standalone === true ? `standalone:${body.operation}` : body.operation
      } catch { /* The check rejects an unreadable view request. */ }
      previewOperations.add(operation)
    }
  }
  if (response.method === 'Fetch.requestPaused') {
    const { requestId } = response.params
    const interception = chatFixture
      ? call('Fetch.fulfillRequest', { requestId, responseCode: 200, responseHeaders: [{ name: 'Content-Type', value: 'application/json' }], body: chatFixture })
      : call('Fetch.failRequest', { requestId, errorReason: 'ConnectionRefused' })
    if (!chatFixture) refusedRequests++
    void interception.catch(error => interceptionErrors.push(error.message))
    return
  }
  const task = pending.get(response.id)
  if (!task) return
  pending.delete(response.id)
  clearTimeout(task.timer)
  response.error ? task.reject(new Error(response.error.message)) : task.resolve(response.result)
})
function call(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = ++sequence
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`${method} timed out`)) }, 6000)
    pending.set(id, { resolve, reject, timer })
    ws.send(JSON.stringify({ id, method, params }))
  })
}
async function evaluate(expression, contextId) {
  const result = await call('Runtime.evaluate', { expression, contextId, returnByValue: true, awaitPromise: true })
  if (result.exceptionDetails) throw new Error('Phone evaluation failed')
  return result.result.value
}
// Inactive swipe pages stay mounted and still pass checkVisibility().
function onActivePage(node) {
  return !!node && !node.closest('[inert]') && node.checkVisibility()
}
function inViewport(node) {
  if (!onActivePage(node)) return false
  const r = node.getBoundingClientRect()
  const view = window.visualViewport
  const x = view?.offsetLeft ?? 0
  const y = view?.offsetTop ?? 0
  return r.width > 0 && r.height > 0 && r.right > x && r.bottom > y
    && r.left < x + (view?.width ?? innerWidth) && r.top < y + (view?.height ?? innerHeight)
}
const pageChecks = `${onActivePage.toString()};${inViewport.toString()}`
async function point(selector, labels = [], { contextId, scroll, first } = {}) {
  const result = await evaluate(`(() => {
    ${pageChecks}
    const labels = ${JSON.stringify(labels)};
    const nodes = [...document.querySelectorAll(${JSON.stringify(selector)})].filter(node =>
      onActivePage(node) && (!labels.length || labels.includes(node.textContent.trim())));
    if (!nodes.length || (!${Boolean(first)} && nodes.length !== 1)) return null;
    if (${Boolean(scroll)}) nodes[0].scrollIntoView({block:'nearest', inline:'nearest'});
    if (!inViewport(nodes[0])) return null;
    const r = nodes[0].getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2, width: r.width, height: r.height, left: r.x, top: r.y };
  })()`, contextId)
  if (!result?.width || !result.height) throw new Error(`Expected one visible control: ${selector}`)
  return result
}
async function click(selector, labels, options) {
  const target = await point(selector, labels, options)
  const offset = options?.offset ?? { left: 0, top: 0 }
  const { x, y } = { x: target.x + offset.left, y: target.y + offset.top }
  await call('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 })
  await call('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 })
  await evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))')
}
async function waitFor(expression, message) {
  const deadline = Date.now() + 15000
  while (Date.now() < deadline) {
    try {
      const state = await (typeof expression === 'function' ? expression() : evaluate(expression))
      if (state) return state
    } catch { /* Navigation replaces the execution context. */ }
    await delay(200)
  }
  throw new Error(message)
}

const settingsVisible = 'document.querySelector(".mobile-settings")?.checkVisibility()'
const settingsBack = '.mobile-settings .mobile-topbar button'
async function waitForPage(name) {
  await waitFor(`(() => {
    const pages = document.querySelector('.mobile-pages')
    return pages?.dataset.page === ${JSON.stringify(name)} && !pages.querySelector('.mobile-track').getAnimations().length
  })()`, 'Phone page did not settle on ' + name)
}
async function openSettings() {
  if (await evaluate(settingsVisible)) throw new Error('Close existing settings before the check')
  await click('[aria-label="打开会话列表"]')
  await waitForPage('sessions')
  await click('[aria-label="账号与设置"]')
  await waitFor(settingsVisible, 'Settings did not open in phone WebView')
}
async function closeSettings() {
  await click(settingsBack)
  await click('[aria-label="收起会话"]')
  await waitForPage('chat')
}

async function checkFilePreview() {
  const chat = '.mobile-chat-answer'
  const viewer = '.mobile-viewer'
  const dialog = '.mobile-table-dialog[open]'
  const closeFile = '[aria-label="关闭文件"]'
  const copyStatus = "document.querySelector('.mobile-table-status')?.textContent"
  const copied = `${copyStatus} === '已复制表格'`
  const scroll = { scroll: true }
  const visible = selector => `(() => { ${pageChecks}; return inViewport(document.querySelector(${JSON.stringify(selector)})) })()`
  const desktopView = `(async () => {
    const saved = JSON.parse(localStorage.getItem('super-high-mobile-connection'));
    const response = await fetch('/api/mobile/status', {headers: {Authorization: 'Bearer ' + saved.token}});
    if (!response.ok) throw new Error('Host status request failed');
    const {activeProjectPath, viewState} = await response.json();
    return { root: activeProjectPath, path: viewState?.filePath, html: viewState?.htmlPreviewEnabled };
  })()`
  const before = await evaluate(desktopView)
  const phoneRoot = await evaluate("localStorage.getItem('super-high-mobile-workspace')")
  if (!phoneRoot || !(await evaluate(visible('.mobile-chat-scroll')))) {
    throw new Error('Open a chat-capable session in the selected phone workspace')
  }
  const files = previewFiles.map(file => {
    const path = resolve(phoneRoot, file.path)
    const within = relative(phoneRoot, path)
    if (!within || within === '..' || within.startsWith(`..${sep}`) || isAbsolute(within)) {
      throw new Error('Preview files must be in the selected phone workspace')
    }
    const normalized = path.replaceAll('\\', '/')
    const absolute = /^[a-z]:\//i.test(normalized) ? `/${normalized}` : normalized
    const href = encodeURI(absolute).replace(/[()?#]/g, character => '%' + character.charCodeAt(0).toString(16))
    return { kind: file.kind, path: normalized, link: `[${file.kind} 预览验收](${href})` }
  })
  const columns = Array.from({ length: 10 }, (_, index) => `文件 ${index + 1}`)
  const table = [columns, columns.map(() => '---'), columns.map(() => '预览内容')].map(row => `| ${row.join(' | ')} |`).join('\n')
  const heading = '手机文件预览验收'
  chatFixture = Buffer.from(JSON.stringify({
    turns: [{ id: 'phone-preview-check', prompt: '', steps: [], completedAt: 1, answer: `## ${heading}\n\n${table}\n\n${files.map(file => file.link).join('\n\n')}` }],
  })).toString('base64')

  async function checkTable(scope, options = {}) {
    const toolbar = `${scope} .mobile-table-toolbar`.trimStart()
    const selection = { first: true, scroll: true, ...options }
    const title = await waitFor(() => evaluate(`[...document.querySelectorAll(${JSON.stringify(toolbar)})]
      .find(node => node.checkVisibility())?.querySelector('.mobile-table-title')?.textContent`, options.contextId), 'Rendered table toolbar did not appear')
    await waitFor(`!(${copied})`, 'Clipboard feedback from the prior operation did not clear')
    await click(`${toolbar} [aria-label="复制表格"]`, [], selection)
    await waitFor(copied, 'Table could not be copied to the phone clipboard')
    await click(`${toolbar} [aria-label="全屏查看表格"]`, [], selection)
    try {
      const result = await waitFor(`(() => {
        const dialog = document.querySelector(${JSON.stringify(dialog)});
        const reader = dialog?.querySelector('.mobile-table-reader-scroll');
        if (!reader?.querySelector('table tr')) return false;
        const bounds = dialog.getBoundingClientRect();
        reader.scrollLeft = 64;
        return { title: dialog.querySelector('.mobile-table-title').textContent, rows: reader.querySelectorAll('tr').length,
          horizontalScroll: reader.scrollLeft > 0, fullscreen: Math.abs(bounds.width - innerWidth) < 1 && Math.abs(bounds.height - visualViewport.height) < 1 };
      })()`, 'Table did not open in the full-screen reader')
      if (title !== result.title || !result.fullscreen) throw new Error('Full-screen table bounds or title do not match')
      return { rows: result.rows, copied: true, fullscreen: true, horizontalScroll: result.horizontalScroll }
    } finally {
      if (await evaluate(visible(dialog))) {
        await click(`${dialog} button`, ['返回'])
        await waitFor(`!(${visible(dialog)})`, 'Table reader did not close')
      }
    }
  }

  try {
    if (previewWidth) {
      const { height } = await evaluate('({height: innerHeight})')
      await call('Emulation.setDeviceMetricsOverride', { width: Number(previewWidth), height, deviceScaleFactor: 0, mobile: true })
    }
    await call('Network.enable')
    await call('Fetch.enable', { patterns: [{ urlPattern: '*/api/mobile/terminals/chat?*' }] })
    await waitFor(`[...document.querySelectorAll('${chat} .mobile-table-title')].some(title => title.textContent === ${JSON.stringify(heading)})`, 'The isolated chat did not load the preview fixture')
    const width = await evaluate('innerWidth')
    if (previewWidth && width !== Number(previewWidth)) throw new Error('The WebView did not apply the requested width')
    const chatTable = await checkTable(chat)
    if (width <= 600 && !chatTable.horizontalScroll) throw new Error('The wide chat table did not scroll horizontally')
    const rendered = {}
    for (const file of files) {
      await click(`${chat} a`, [`${file.kind} 预览验收`], scroll)
      await waitFor(`document.querySelector('${viewer} .mobile-viewer-meta span')?.textContent.toLowerCase() === ${JSON.stringify(file.path.toLowerCase())}`, `Chat link did not open the expected ${file.kind} file`)
      await waitForPage('code')
      const badge = `${viewer} .mobile-file-type`
      const inSourceMode = await evaluate(visible(`${badge}[aria-pressed="false"]`))
      if (inSourceMode) await click(badge)
      try {
        if (file.kind === 'Markdown') {
          rendered.markdown = await checkTable('.mobile-markdown-rendered')
        } else {
          const iframe = 'iframe.mobile-html-preview'
          await waitFor(visible(iframe), 'HTML did not open in the preview iframe')
          const frameId = await waitFor(async () => {
            const { frameTree } = await call('Page.getFrameTree')
            return frameTree.childFrames?.find(({ frame }) => frame.url === 'about:srcdoc')?.frame.id
          }, 'HTML iframe did not reach srcdoc')
          const { executionContextId: contextId } = await call('Page.createIsolatedWorld', { frameId, worldName: 'superhigh-phone-preview-check' })
          rendered.html = await checkTable('', { contextId, offset: await point(iframe) })
          await click(badge)
          await waitFor(visible(`${viewer} .mobile-code`), 'HTML source did not appear')
          await click(badge)
          await waitFor(visible(iframe), 'HTML renderer did not return from source mode')
          rendered.html.sourceToggle = true
        }
      } finally {
        if (await evaluate(visible(`${badge}[aria-pressed="${inSourceMode}"]`))) await click(badge)
        await click(closeFile)
        await click('[aria-label="关闭资源管理器"]')
        await waitForPage('chat')
      }
    }
    const allowed = ['standalone:html-document', 'standalone:html-message']
    if (interceptionErrors.length || [...previewOperations].some(operation => !allowed.includes(operation))
      || (values['preview-html'] && !previewOperations.has('standalone:html-document'))) {
      throw new Error('Unexpected Host view request during isolated preview')
    }
    const after = await evaluate(desktopView)
    const desktopViewStable = before.root === after.root && before.path === after.path && before.html === after.html
    return { width, chat: chatTable, ...rendered, desktopViewStable, hostOperations: [...previewOperations] }
  } finally {
    await call('Fetch.disable').catch(() => {})
    chatFixture = ''
    await call('Network.disable').catch(() => {})
    if (previewWidth) await call('Emulation.clearDeviceMetricsOverride').catch(() => {})
  }
}

async function checkSessionMode() {
  const key = JSON.stringify('super-high-mobile-cli-view-mode')
  const draft = 'document.querySelector(".mobile-compose-row textarea")'
  const selectedTab = 'document.querySelector(".mobile-sessions")?.dataset.sessionId'
  const chatVisible = 'document.querySelector(".mobile-chat-scroll")?.checkVisibility()'
  const workVisible = 'document.querySelector(".mobile-terminal-area")?.checkVisibility()'
  const modeButtons = '.mobile-settings-mode-options button'
  const pressed = `document.querySelector(${JSON.stringify(`${modeButtons}[aria-pressed=true]`)})?.textContent.trim()`
  const chatLabels = ['聊天模式', 'Chat mode']
  const workLabels = ['工作模式', 'Work mode']
  const multilineDraft = 'Layout check\nSecond line\nThird line\nFourth line'
  const layout = `(() => {
    const input = ${draft};
    const form = input.closest('.mobile-compose-row');
    return { viewport: visualViewport.height, input: input.clientHeight, content: input.scrollHeight,
      bottom: form.getBoundingClientRect().bottom, focused: document.activeElement === input };
  })()`
  async function reload() {
    await evaluate('document.documentElement.dataset.phoneUiProbe = "reloading"')
    await call('Page.reload', { ignoreCache: true })
    await waitFor('!document.documentElement.dataset.phoneUiProbe && !!document.querySelector(".mobile-app")', 'Phone interface did not reload')
  }
  async function openAppearance() {
    await openSettings()
    await click('.mobile-settings-row', ['外观', 'Appearance'])
  }
  async function checkPressed(labels) {
    if (!labels.includes(await evaluate(pressed))) throw new Error(`Selected session mode was not ${labels[0]}`)
  }
  if (!(await evaluate(`!(${settingsVisible}) && ${draft}?.value === ''`))) {
    throw new Error('Open the session screen with an empty composer before checking session mode')
  }
  const saved = await evaluate(`localStorage.getItem(${key})`)
  try {
    await evaluate(`localStorage.removeItem(${key})`)
    await reload()
    await waitFor(`${selectedTab} && ${chatVisible}`, 'The first loaded session needs to support chat mode')
    const resting = await evaluate(layout)
    await click('.mobile-compose-row textarea')
    const keyboard = await waitFor(`(() => {
      const state = ${layout};
      return state.focused && state.viewport < ${resting.viewport} && state.bottom <= state.viewport + 1 && state;
    })()`, 'Composer did not stay above the soft keyboard')
    await call('Input.insertText', { text: multilineDraft })
    const multiline = await waitFor(`(() => {
      const state = ${layout};
      return state.content > ${keyboard.content} && state.bottom <= state.viewport + 1 && state;
    })()`, 'Multiline draft did not expand or scroll above the soft keyboard')
    await evaluate(`${draft}.blur()`)
    await openAppearance()
    await checkPressed(chatLabels)
    const selectedId = await evaluate(selectedTab)
    await click(modeButtons, workLabels)
    await checkPressed(workLabels)
    await click(settingsBack)
    await closeSettings()
    await waitFor(`${workVisible} && ${selectedTab} === ${JSON.stringify(selectedId)} && ${draft}.value === ${JSON.stringify(multilineDraft)}`, 'Work mode did not preserve the selected session and draft')
    await reload()
    await waitFor(`${selectedTab} && ${workVisible}`, 'Work mode did not survive reload')
    await openAppearance()
    await checkPressed(workLabels)
    await click(modeButtons, chatLabels)
    await checkPressed(chatLabels)
    await click(settingsBack)
    await closeSettings()
    await waitFor(chatVisible, 'Chat view did not return after switching back')
    return { defaultChat: true, workPersisted: true, chatRestored: true, sessionRetained: true, draftRetained: true, resting, keyboard, multiline }
  } finally {
    await evaluate(saved === null ? `localStorage.removeItem(${key})` : `localStorage.setItem(${key}, ${JSON.stringify(saved)})`)
    await reload()
  }
}

async function checkRecovery() {
  const origin = new URL(pages[0].url).origin
  await call('Fetch.enable', { patterns: [
    { urlPattern: `${origin}/mobile/*`, resourceType: 'Document', requestStage: 'Request' },
    { urlPattern: `${origin}/api/mobile/status*`, requestStage: 'Request' },
  ] })
  let local
  try {
    await evaluate(`(() => {
      const connection = JSON.parse(localStorage.getItem('super-high-mobile-connection'));
      const page = new URL('/mobile/', connection.baseUrl);
      page.searchParams.set('connection_recovery_probe', String(Date.now()));
      page.hash = new URLSearchParams({token: connection.token}).toString();
      setTimeout(() => location.assign(page.href), 0);
      return true;
    })()`)
    local = await waitFor(`(() => {
      if (location.hostname !== 'localhost' || !document.querySelector('.mobile-app')) return false;
      const hint = document.body.innerText.includes('正在等待电脑连接恢复');
      const connection = JSON.parse(localStorage.getItem('super-high-mobile-connection') || '{}');
      if (!hint || !connection.token) return false;
      return {localShell:true, retryVisible:hint, credentialsRetained:true, fragmentCleared:location.hash === ''};
    })()`, 'Native connection failure did not recover into the local shell')
  } catch (error) {
    const state = await evaluate(`({origin:location.origin,path:location.pathname,app:!!document.querySelector('.mobile-app'),nativeVoice:!!window.SuperHighVoice,fragmentLength:location.hash.length,retryVisible:document.body.innerText.includes('正在等待电脑连接恢复'),connectionRefused:document.body.innerText.includes('ERR_CONNECTION_REFUSED')})`).catch(() => null)
    console.log(JSON.stringify({recoveryFailure:state,refusedRequests,interceptionErrors}))
    throw error
  } finally {
    await call('Fetch.disable')
  }
  const restored = await waitFor(`(async () => {
    if (!location.pathname.startsWith('/mobile/') || !document.querySelector('.mobile-app')) return false;
    try {
      const connection = JSON.parse(localStorage.getItem('super-high-mobile-connection'));
      return (await fetch('/api/mobile/status', {headers:{Authorization:'Bearer '+connection.token}})).ok;
    } catch {return false}
  })()`, 'Native recovery did not reconnect to the Host')
  if (interceptionErrors.length || !local.fragmentCleared) throw new Error('Recovery interception or credential cleanup failed')
  return {...local, refusedRequests, reconnected:restored}
}
async function checkLanFallback() {
  const initial = new URL(pages[0].url)
  if (initial.hostname === '127.0.0.1' || initial.hostname === 'localhost') throw new Error('Expected initial connection via LAN')
  const lan = initial.origin
  const adb = `http://127.0.0.1:${initial.port}`
  async function block(origins) {
    await call('Fetch.enable', { patterns: origins.flatMap(origin => [
      { urlPattern: `${origin}/mobile/*`, resourceType: 'Document' },
      { urlPattern: `${origin}/api/mobile/status*` },
    ]) })
    await call('Page.navigate', { url: `${origins[0]}/mobile/?recovery_probe=${Date.now()}` })
  }
  function verify(origin) {
    return waitFor(`(async () => {
      if (location.origin !== ${JSON.stringify(origin)} || location.pathname !== '/mobile/' || location.hash
          || !window.SuperHighVoice || !document.querySelector('.mobile-app')) return false;
      const config = JSON.parse(localStorage.getItem('super-high-mobile-connection') || '{}');
      return !!config.token && (await fetch('/api/mobile/status', {headers: {Authorization: 'Bearer ' + config.token}})).ok;
    })()`, `Expected a connected native WebView on ${origin}`)
  }
  try {
    await block([adb])
    const lanWithAdbBlocked = await verify(lan)
    await call('Fetch.disable')
    await block([lan])
    const adbWithLanBlocked = await verify(adb)
    await call('Fetch.disable')
    await block([adb, lan])
    const waitedWhenBothBlocked = await waitFor(
      "location.hostname === 'localhost' && !location.hash && document.body.innerText.includes('正在等待电脑连接恢复')",
      'Expected native retry state with both routes unavailable',
    )
    await call('Fetch.disable')
    const retriedToLan = await verify(lan)
    if (interceptionErrors.length || refusedRequests < 4) throw new Error('Expected request interceptions on both routes')
    return { lanWithAdbBlocked, adbWithLanBlocked, waitedWhenBothBlocked, retriedToLan, refusedRequests }
  } finally {
    await call('Fetch.disable').catch(() => {})
  }
}
try {
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Phone CDP connection timed out')), 5000)
    ws.addEventListener('open', () => { clearTimeout(timer); resolve() }, { once: true })
    ws.addEventListener('error', () => { clearTimeout(timer); reject(new Error('Phone CDP connection failed')) }, { once: true })
  })
  const evidence = await evaluate(`(async () => {
    ${pageChecks}
    let connected=false;
    try { const saved=JSON.parse(localStorage.getItem('super-high-mobile-connection')); connected=!!saved?.token && (await fetch('/api/mobile/status',{headers:{Authorization:'Bearer '+saved.token}})).ok; } catch {}
    return {path:location.pathname,viewport:{width:innerWidth,height:innerHeight,dpr:devicePixelRatio},
      nativeVoice:!!window.SuperHighVoice,app:!!document.querySelector('.mobile-app'),connected,
      settingsVisible:inViewport(document.querySelector('.mobile-settings')),
      visibleErrors:[...document.querySelectorAll('[role="alert"]')].filter(inViewport).length,
      controls:[...document.querySelectorAll('button[aria-label]')].filter(inViewport).map(e=>e.getAttribute('aria-label')).filter(label=>!/[a-f0-9]{8}-[a-f0-9-]{27}/.test(label)).slice(0,12)}
  })()`)
  if (!evidence.app || !evidence.nativeVoice || !evidence.connected || evidence.visibleErrors) {
    console.log(JSON.stringify(evidence))
    throw new Error('Real native mobile app not ready, disconnected or displays an error')
  }
  if (values.recovery) evidence.recovery = await checkRecovery()
  if (values['lan-fallback']) evidence.lanFallback = await checkLanFallback()
  if (values.smoke) {
    await openSettings()
    await closeSettings()
    evidence.smoke = { settingsOpened: true, returned: !(await evaluate(settingsVisible)) }
  }
  if (values['session-mode']) evidence.sessionMode = await checkSessionMode()
  if (previewFiles.length) evidence.filePreview = await checkFilePreview()
  if (values.crop) {
    const rect = await point(values.crop)
    const image = await call('Page.captureScreenshot', { format: 'png', clip: { x: rect.left, y: rect.top, width: rect.width, height: rect.height, scale: 1 } })
    await writeFile(values.output, Buffer.from(image.data, 'base64'))
    evidence.crop = { selector: values.crop, path: values.output, ...rect }
  }
  console.log(JSON.stringify(evidence))
} finally {
  for (const task of pending.values()) { clearTimeout(task.timer); task.reject(new Error('CDP disconnected')) }
  ws.close()
}
