import assert from 'node:assert/strict'
import { test } from 'node:test'
import { JSDOM } from 'jsdom'
import { runInNewContext } from 'node:vm'
import { createServer } from 'node:http'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'
import { WebSocketServer } from 'ws'
import { inspectPreview, snapshotChat, snapshotDom, snapshotElement, snapshotNativeControls, snapshotNotices, snapshotTerminal, snapshotTheme } from './inspect-preview.mjs'

test('element evidence bounds form values and omits password values', () => {
  const { document } = new JSDOM('<input id="name" value="retained"><input type="password" value="secret"><p>status</p>').window
  document.querySelector('#name').getBoundingClientRect = () => ({ x: 8, y: 10, width: 140, height: 30 })
  const result = snapshotElement('input,p', 2, document)
  assert.equal(result.elements[0].visible, true)
  assert.equal(result.elements[0].value, 'retained')
  assert.equal(result.elements[1].value, null)
  assert.equal(result.remainingElements, 1)
  assert.doesNotMatch(JSON.stringify(result), /secret/)
  assert.equal(snapshotElement('.missing', 2, document), null)
})

test('element hit testing chooses a visible wrapped fragment and rejects gaps, occlusion and hidden elements', () => {
  const { document } = new JSDOM('<a id="wrapped"><span>file path</span></a><div id="cover"></div>').window
  const link = document.querySelector('a'), cover = document.querySelector('#cover')
  const rect = (left, top, width, height) => ({ x: left, y: top, left, top, width, height, right: left + width, bottom: top + height })
  link.getBoundingClientRect = () => rect(0, 10, 240, 60)
  link.getClientRects = () => [rect(140, 10, 100, 20), rect(0, 50, 100, 20)]
  document.elementFromPoint = (x, y) => x >= 140 && y >= 10 && y <= 30 ? link.firstChild : cover
  assert.equal(document.elementFromPoint(120, 40), cover)
  assert.deepEqual(snapshotElement('a', 1, document).elements[0].clickPoint, { x: 190, y: 20 })
  // The CDP entry serializes the function: it must work without module helpers.
  assert.deepEqual(JSON.parse(JSON.stringify(runInNewContext(`(${snapshotElement})('a', 1, document)`, { document }).elements[0].clickPoint)), { x: 190, y: 20 })
  document.elementFromPoint = () => cover
  assert.equal(snapshotElement('a', 1, document).elements[0].clickPoint, null)
  link.style.visibility = 'hidden'
  document.elementFromPoint = () => link
  assert.equal(snapshotElement('a', 1, document).elements[0].clickPoint, null)
  link.style.visibility = 'visible'
  link.getClientRects = () => [rect(-20, 10, 30, 20), rect(0, -40, 30, 20)]
  assert.deepEqual(snapshotElement('a', 1, document).elements[0].clickPoint, { x: 5, y: 20 })
  link.getClientRects = () => [rect(2000, 10, 30, 20)]
  assert.equal(snapshotElement('a', 1, document).elements[0].clickPoint, null)
  link.getClientRects = () => [rect(10.5, 20.5, 1, 1)]
  assert.deepEqual(snapshotElement('a', 1, document).elements[0].clickPoint, { x: 11, y: 21 })
  link.getClientRects = () => [rect(10.2, 20.2, .2, .2)]
  assert.equal(snapshotElement('a', 1, document).elements[0].clickPoint, null)
})

test('theme evidence detects a body override and captures the painted target background', () => {
  const { document } = new JSDOM('<html style="--theme-bg: rgb(30, 30, 46)"><body style="--theme-bg: rgb(21, 21, 23)"><main style="background: rgb(21, 21, 23); color: rgb(200, 201, 202)"></main></body></html>').window
  const result = snapshotTheme('main', '--theme-bg', 8, document).theme
  assert.equal(result.rootToken, 'rgb(30, 30, 46)')
  // jsdom does not implement inheritance of custom properties: compare the body itself.
  assert.equal(snapshotTheme('body', '--theme-bg', 8, document).theme.targetToken, 'rgb(21, 21, 23)')
  assert.equal(result.background, 'rgb(21, 21, 23)')
  assert.equal(result.foreground, 'rgb(200, 201, 202)')
  assert.deepEqual(result.layers.map(layer => layer.tag), ['main', 'body', 'html'])
  assert.equal(result.remainingLayers, false)
  assert.equal(snapshotTheme('main', '', 1, document).theme.remainingLayers, true)
  assert.equal(snapshotTheme('.missing', '', 8, document), null)
})

test('element evidence exposes table borders, clipping and scroll overflow within its limit', () => {
  const { document } = new JSDOM(`<div class="markdown-body"><table style="border:1px solid rgba(69,71,90,0.58);border-collapse:collapse;border-spacing:0px;border-radius:6px;overflow-x:hidden;overflow-y:auto;background:rgb(24,24,37);color:rgb(205,214,244)"><tbody><tr><td>entry</td></tr></tbody></table></div>`).window
  const table = document.querySelector('table')
  for (const [key, value] of Object.entries({ clientWidth: 120, clientHeight: 40, scrollWidth: 240, scrollHeight: 80 })) {
    Object.defineProperty(table, key, { value })
  }
  const result = snapshotElement('.markdown-body table,.markdown-body td', 1, document)
  assert.equal(result.remainingElements, 1)
  assert.deepEqual(result.elements[0].scroll, { clientWidth: 120, clientHeight: 40, width: 240, height: 80 })
  const style = result.elements[0].style
  assert.equal(style.background, 'rgb(24, 24, 37)')
  assert.equal(style.foreground, 'rgb(205, 214, 244)')
  assert.deepEqual(style.border, Object.fromEntries(['top', 'right', 'bottom', 'left'].map(side => [side, '1px solid rgba(69, 71, 90, 0.58)'])))
  assert.equal(style.borderCollapse, 'collapse')
  assert.equal(style.borderSpacing, '0px')
  assert.equal(style.borderRadius, '6px')
  assert.equal(style.overflowX, 'hidden')
  assert.equal(style.overflowY, 'auto')
})

function chatDocument() {
  const { document } = new JSDOM(`<title>Chat fixture</title><div class="command-search"></div><select class="search-sort-select"></select>
    <section class="chat-workspace"><aside class="chat-history-sidebar"><select aria-label="筛选智能体"><option value="codex" selected>Codex</option></select>
    <section class="chat-history-group"><div class="chat-project-row current"><button class="chat-project-toggle" aria-expanded="true">private workspace</button></div>
    <div class="chat-live-row"><button class="chat-history-row"><small>已打开</small></button><button class="chat-live-close"></button></div>
    <section class="chat-history-day"><button class="chat-history-row">private session title</button></section></section></aside>
    <main class="chat-workspace-main"><div style="display:none"><section class="cli-chat"><textarea class="cli-chat-input"></textarea><p class="cli-chat-error">hidden error</p></section></div>
    <section class="cli-chat cli-chat--history"><button class="cli-chat-thinking-toggle">加载更早记录</button><article class="cli-chat-turn"><p class="cli-chat-answer-body">private answer</p>
    <details class="cli-chat-step-disclosure" open><pre class="cli-chat-step-output">tool output</pre></details></article><button class="chat-resume-button">resume</button></section></main>
    <aside class="chat-workspace-preview"></aside><p class="chat-history-error">one</p><p class="cli-chat-error">two</p></section>`).window
  for (const element of document.querySelectorAll('*')) {
    element.getClientRects = () => element.closest('[style="display:none"]') ? [] : [element.getBoundingClientRect()]
    element.getBoundingClientRect = () => ({ x: element.classList.contains('command-search') ? 801 : 800, y: 0, width: 200, height: 100, right: 1000, bottom: 100 })
  }
  Object.defineProperty(document.defaultView.performance, 'getEntriesByType', { configurable: true, value: () => [] })
  return document
}

function chatColumns(document, { left = 200, width = 736 } = {}) {
  const active = document.querySelector('.cli-chat--history')
  active.insertAdjacentHTML('beforeend', '<div class="cli-chat-scroll"><div class="cli-chat-column"></div></div><div class="chat-changes"></div><div class="cli-chat-composer"><textarea class="cli-chat-input">private draft</textarea></div>')
  const column = active.querySelector('.cli-chat-column')
  column.append(active.querySelector('.cli-chat-turn'))
  const setRect = (element, x, size) => {
    element.getClientRects = () => [{}]
    element.getBoundingClientRect = () => ({ x, y: 20, width: size, height: 100, right: x + size, bottom: 120 })
  }
  setRect(column, left, width)
  setRect(column.firstElementChild, left, width)
  setRect(active.querySelector('.chat-changes'), left, width)
  setRect(active.querySelector('.cli-chat-composer'), left, width)
  return { active, column, setRect }
}

test('chat alignment checks both edges and width, including a visible change summary', () => {
  const document = chatDocument()
  const { active, setRect } = chatColumns(document)
  const alignment = () => snapshotChat(8, document).chat.layout.columnAlignment
  assert.equal(alignment().aligned, true)
  assert.deepEqual(alignment().contentDelta, { left: 0, right: 0, width: 0 })
  setRect(active.querySelector('.cli-chat-composer'), 220, 736)
  assert.deepEqual(alignment().contentDelta, { left: -20, right: -20, width: 0 })
  assert.equal(alignment().aligned, false)
  setRect(active.querySelector('.cli-chat-composer'), 200, 500)
  assert.equal(alignment().contentDelta.width, 236)
  assert.equal(alignment().aligned, false)
  setRect(active.querySelector('.cli-chat-composer'), 200, 736)
  setRect(active.querySelector('.chat-changes'), 201, 736)
  assert.equal(alignment().aligned, true)
  setRect(active.querySelector('.chat-changes'), 202, 736)
  assert.equal(alignment().aligned, false)
  assert.doesNotMatch(JSON.stringify(alignment()), /private/)
  assert.deepEqual(JSON.parse(JSON.stringify(runInNewContext(`(${snapshotChat})(8, document)`, { document }).chat.layout.columnAlignment)), alignment())
})

test('empty chats measure content padding and missing or zero-width composers stay unavailable', () => {
  const document = chatDocument()
  const { active, column, setRect } = chatColumns(document, { left: 100, width: 400 })
  active.querySelector('.cli-chat-turn').remove()
  column.style.padding = '0 20px'
  setRect(active.querySelector('.cli-chat-composer'), 120, 360)
  active.querySelector('.chat-changes').remove()
  let evidence = snapshotChat(8, document).chat.layout.columnAlignment
  assert.equal(evidence.aligned, true)
  assert.equal(evidence.content.width, 360)
  setRect(active.querySelector('.cli-chat-composer'), 120, 0)
  assert.equal(snapshotChat(8, document).chat.layout.columnAlignment.aligned, null)
  active.querySelector('.cli-chat-composer').remove()
  evidence = snapshotChat(8, document).chat.layout.columnAlignment
  assert.equal(evidence.composer, null)
  assert.equal(evidence.aligned, null)
})

test('declared transcript insets preserve raw deltas and validate the content column', () => {
  const document = chatDocument()
  const { active, column, setRect } = chatColumns(document)
  const turn = active.querySelector('.cli-chat-turn')
  active.style.setProperty('--chat-transcript-inset', '5px')
  setRect(turn, 205, 726)
  let evidence = snapshotChat(8, document).chat.layout.columnAlignment
  assert.equal(evidence.aligned, true)
  assert.equal(evidence.inset, 5)
  assert.deepEqual(evidence.contentDelta, { left: 5, right: -5, width: -10 })
  assert.deepEqual(evidence.expectedDelta, { left: 0, right: 0, width: 0 })
  assert.equal(evidence.centerDelta, 0)

  // A different inset and narrower reader column exercise the same contract.
  active.style.setProperty('--chat-transcript-inset', '8px')
  setRect(column, 220, 500)
  setRect(turn, 228, 484)
  setRect(active.querySelector('.cli-chat-composer'), 200, 540)
  setRect(active.querySelector('.chat-changes'), 200, 540)
  const alignment = () => snapshotChat(8, document).chat.layout.columnAlignment
  evidence = alignment()
  assert.equal(evidence.aligned, true)
  assert.equal(evidence.expectedContent.width, 484)
  assert.deepEqual(evidence.contentDelta, { left: 28, right: -28, width: -56 })
  assert.deepEqual(JSON.parse(JSON.stringify(runInNewContext(`(${snapshotChat})(8, document)`, { document }).chat.layout.columnAlignment)), evidence)

  setRect(turn, 230, 484)
  assert.equal(alignment().aligned, false)
  setRect(turn, 228, 484)
  setRect(active.querySelector('.cli-chat-composer'), 202, 540)
  assert.equal(alignment().aligned, false)
  setRect(active.querySelector('.cli-chat-composer'), 200, 540)
  setRect(active.querySelector('.chat-changes'), 202, 540)
  assert.equal(alignment().aligned, false)
  setRect(active.querySelector('.chat-changes'), 200, 540)
  setRect(active.querySelector('.cli-chat-composer'), 230, 480)
  assert.equal(alignment().aligned, false)
  active.append(turn)
  column.remove()
  assert.equal(alignment().aligned, null)
})

test('empty inset layouts use the column content box and invalid inset declarations stay unavailable', () => {
  const document = chatDocument()
  const { active, setRect } = chatColumns(document, { left: 100, width: 400 })
  active.style.setProperty('--chat-transcript-inset', '12px')
  active.querySelector('.cli-chat-turn').remove()
  assert.equal(snapshotChat(8, document).chat.layout.columnAlignment.aligned, true)
  active.style.setProperty('--chat-transcript-inset', '-12px')
  assert.equal(snapshotChat(8, document).chat.layout.columnAlignment.aligned, null)
  active.style.setProperty('--chat-transcript-inset', '1em')
  assert.equal(snapshotChat(8, document).chat.layout.columnAlignment.aligned, null)
  active.style.setProperty('--chat-transcript-inset', '12px')
  setRect(active.querySelector('.cli-chat-composer'), 100, 0)
  assert.equal(snapshotChat(8, document).chat.layout.columnAlignment.aligned, null)
})

test('chat usage evidence bounds recent footers and separates missing, native and estimated costs', () => {
  const document = chatDocument()
  const history = document.querySelector('.cli-chat--history')
  history.insertAdjacentHTML('beforeend', `
    <footer class="cli-chat-usage"><span>old</span><span>1 tokens</span><span>费用 —</span></footer>
    <footer class="cli-chat-usage"><span>1s</span><span title="输入未知">100 输出 tokens</span><span title="无法匹配价格">费用 —</span></footer>
    <footer class="cli-chat-usage"><span>2s</span><span>约 5.0 tok/s</span><span title="输入 10 · 输出 10">20 tokens</span><span title="原生日志记录的费用">$0.0000</span></footer>
    <footer class="cli-chat-usage"><span>3s</span><span>约 6.0 tok/s</span><span title="输入 1381 · 输出 452 · 缓存读取 310000">1,833 tokens</span><span title="按 cc-switch 本地模型价格表估算">约 $0.0383</span></footer>
    <footer class="cli-chat-usage" style="display:none"><span>hidden</span><span>private tokens</span><span>private cost</span></footer>`)
  document.querySelector('.cli-chat:not(.cli-chat--history)').insertAdjacentHTML('beforeend', '<footer class="cli-chat-usage"><span>other session</span></footer>')
  for (const footer of document.querySelectorAll('.cli-chat-usage')) footer.getClientRects = () => [footer.getBoundingClientRect()]
  const usage = snapshotChat(3, document).chat.usage
  assert.equal(usage.total, 4)
  assert.equal(usage.remaining, 1)
  assert.deepEqual(usage.items.map(item => item.cost), ['费用 —', '$0.0000', '约 $0.0383'])
  assert.equal(usage.items[0].speed, null)
  assert.equal(usage.items[1].speed, '约 5.0 tok/s')
  assert.equal(usage.items[2].tokensDetail, '输入 1381 · 输出 452 · 缓存读取 310000')
  assert.equal(usage.items[2].costTitle, '按 cc-switch 本地模型价格表估算')
  assert.doesNotMatch(JSON.stringify(usage), /private|other session|old/)
  const expression = `(${snapshotChat})(1, document)`
  assert.deepEqual(JSON.parse(JSON.stringify(runInNewContext(expression, { document }).chat.usage)), {
    total: 4, remaining: 3, items: [usage.items[2]],
  })
})

test('chat evidence separates native history from a hidden live view and bounds text exposure', () => {
  const document = chatDocument()
  const result = snapshotChat(1, document).chat
  assert.equal(result.scope, 'rendered-chat-dom')
  assert.equal(result.mode, 'history')
  assert.equal(result.providerFilter, 'codex')
  assert.deepEqual(result.sidebar, { visible: true, renderedGroups: 1, renderedOtherGroups: 0, expandedGroups: 1, expandedOtherGroups: 0, renderedCollapsedRows: 0, renderedRows: 2, renderedLiveRows: 1, renderedUnreadRows: 0, renderedExitedRows: 0 })
  assert.deepEqual(result.content, { renderedTurns: 1, answerCharacters: 14, expandedSteps: 1, outputCharacters: 11, earlierPageAvailable: true })
  assert.deepEqual(result.receipts, { nativeMessages: 0, supplementalMessages: 0, pendingMessages: 0, unconfirmedMessages: 0, draftCharacters: 0 })
  assert.deepEqual(result.actions, { composerVisible: false, resumeVisible: true })
  assert.deepEqual(result.layout.alignment, { previewLeft: 800, searchLeft: 801, sortRight: 1000 })
  assert.equal(result.errorTotal, 2)
  assert.equal(result.remainingErrors, 1)
  assert.deepEqual(result.errors, ['one'])
  assert.doesNotMatch(JSON.stringify(result), /private|hidden error|tool output/)
  document.querySelector('.chat-workspace').getClientRects = () => []
  assert.equal(snapshotChat(8, document), null)
})

test('chat sidebar separates unread live replies from retained exits without exposing titles', () => {
  const document = chatDocument()
  document.querySelector('.chat-history-day').insertAdjacentHTML('beforebegin', `
    <div class="chat-live-row"><button class="chat-history-row finished">private reply<small>新回复</small></button><button class="chat-live-close" disabled></button></div>
    <div class="chat-live-row"><button class="chat-history-row finished active">private exit<small>已结束</small></button></div>`)
  const sidebar = runInNewContext(`(${snapshotChat})(1, document)`, { document }).chat.sidebar
  assert.equal(sidebar.renderedRows, 4)
  assert.equal(sidebar.renderedLiveRows, 2)
  assert.equal(sidebar.renderedUnreadRows, 1)
  assert.equal(sidebar.renderedExitedRows, 1)
  assert.doesNotMatch(JSON.stringify(sidebar), /private/)
})

test('chat sidebar evidence distinguishes current and manually expanded groups and catches hidden collapsed rows', () => {
  const document = chatDocument()
  const sidebar = document.querySelector('.chat-history-sidebar')
  sidebar.innerHTML = `<section class="chat-history-group"><div class="chat-project-row current"><button class="chat-project-toggle" aria-expanded="true">private current path</button></div><button class="chat-history-row">current</button></section>
    <section class="chat-history-group"><div class="chat-project-row"><button class="chat-project-toggle" aria-expanded="false">private other path</button></div><div style="display:none"><button class="chat-history-row">hidden row</button></div></section>
    <section class="chat-history-group"><div class="chat-project-row"><button class="chat-project-toggle" aria-expanded="true">manually expanded</button></div><button class="chat-history-row">other</button></section>`
  const evidence = snapshotChat(1, document).chat.sidebar
  assert.equal(evidence.renderedOtherGroups, 2)
  assert.equal(evidence.expandedGroups, 2)
  assert.equal(evidence.expandedOtherGroups, 1)
  assert.equal(evidence.renderedCollapsedRows, 1)
  assert.doesNotMatch(JSON.stringify(evidence), /private|hidden row/)
  sidebar.querySelector('[style]').remove()
  assert.equal(snapshotChat(1, document).chat.sidebar.renderedCollapsedRows, 0)
  const expression = `(${snapshotChat})(1, document)`
  assert.equal(runInNewContext(expression, { document }).chat.sidebar.expandedOtherGroups, 1)
  sidebar.lastElementChild.remove()
  const collapsed = runInNewContext(expression, { document }).chat.sidebar
  assert.equal(collapsed.expandedOtherGroups, 0)
  assert.equal(collapsed.renderedOtherGroups, 1)
  assert.equal(collapsed.renderedCollapsedRows, 0)
  assert.doesNotMatch(JSON.stringify(collapsed), /private/)
})

test('reader evidence separates closed steps, batches and text pages without exposing their contents', () => {
  const document = chatDocument()
  const history = document.querySelector('.cli-chat--history')
  history.insertAdjacentHTML('beforeend', `<div class="cli-chat-reader-toolbar">
    <div class="cli-chat-reader-filters"><button aria-pressed="false">全部</button><button aria-pressed="true">改动</button></div>
    <input type="search" value="private query"></div><nav class="cli-chat-outline"><button>private prompt</button></nav>
    <ol class="cli-chat-steps"><li><details class="cli-chat-step-disclosure cli-chat-step-failed"><summary>private command</summary></details></li>
    <li><details class="cli-chat-step-disclosure" open><summary>private command</summary>
    <div class="cli-chat-block"><pre class="cli-chat-step-output">12345</pre><button>显示全文</button></div>
    <div class="cli-chat-block"><pre class="cli-chat-step-output">123456789</pre><button>收起</button><button>加载更多</button><span role="status">正在读取…</span><span class="cli-chat-block-error">private error</span></div>
    </details></li></ol><button class="cli-chat-thinking-toggle">显示后续步骤（剩余 40 项）</button>`)
  for (const element of history.querySelectorAll('*')) {
    element.getClientRects = () => [element.getBoundingClientRect()]
    element.getBoundingClientRect = () => ({ x: 4, y: 8, width: 221, height: 30 })
  }
  const toolbar = history.querySelector('.cli-chat-reader-toolbar')
  Object.defineProperties(toolbar, { scrollWidth: { value: 400 }, clientWidth: { value: 280 } })
  const result = snapshotChat(1, document).chat
  assert.equal(result.content.expandedSteps, 2)
  assert.equal(result.reader.filter, '改动')
  assert.equal(result.reader.searchCharacters, 13)
  assert.equal(result.reader.outlineVisible, true)
  assert.equal(result.reader.outlineItems, 1)
  assert.deepEqual(result.reader.steps, { rendered: 2, details: 3, failed: 1, moreAvailable: true })
  assert.deepEqual(result.reader.blocks, { total: 2, remaining: 1, items: [
    { characters: 5, expandAvailable: true, moreAvailable: false, expanded: false, loading: false, failed: false },
  ] })
  assert.equal(result.layout.reader.minimumStepWidth, 221)
  assert.equal(result.layout.reader.minimumOutputWidth, 221)
  assert.equal(result.layout.reader.toolbarOverflow, true)
  const expanded = snapshotChat(2, document).chat.reader.blocks.items[1]
  assert.deepEqual(expanded, { characters: 9, expandAvailable: false, moreAvailable: true, expanded: true, loading: true, failed: true })
  assert.doesNotMatch(JSON.stringify(result.reader), /private|12345/)
  assert.deepEqual(JSON.parse(JSON.stringify(runInNewContext(`(${snapshotChat})(1, document)`, { document }).chat.reader)), result.reader)
  toolbar.remove()
  history.setAttribute('data-chat-detail', 'dialog')
  const current = snapshotChat(1, document).chat.reader
  assert.equal(current.toolbarVisible, false)
  assert.equal(current.filter, '对话')
})

test('a hidden history view cannot replace evidence for the visible live conversation', () => {
  const document = chatDocument()
  document.querySelector('.cli-chat--history').getClientRects = () => []
  const live = document.querySelector('.cli-chat:not(.cli-chat--history)')
  live.parentElement.removeAttribute('style')
  live.insertAdjacentHTML('beforeend', '<article class="cli-chat-turn"><p class="cli-chat-answer-body">live</p></article>')
  assert.equal(snapshotChat(8, document).chat.mode, 'live')
  assert.equal(snapshotChat(8, document).chat.content.answerCharacters, 4)
})

test('chat runtime evidence counts hidden terminals and retains resource history after disposal', () => {
  const document = chatDocument()
  const hidden = document.querySelector('[style="display:none"]')
  hidden.insertAdjacentHTML('beforeend', '<div class="terminal-host"><div class="xterm"></div></div>')
  Object.defineProperty(document.defaultView.performance, 'getEntriesByType', { configurable: true, value: type => {
    assert.equal(type, 'resource')
    return [{ name: 'http://fixture/assets/xterm-ab.js' }, { name: 'http://fixture/assets/xterm-ab.css' },
      { name: 'http://fixture/assets/addon-fit-ab.js' }, { name: 'http://fixture/assets/wraith_engine_bg-ab.wasm' },
      { name: 'http://fixture/assets/main.js' }]
  } })
  assert.deepEqual(snapshotChat(8, document).chat.runtime, { terminalHosts: 1, mountedTerminals: 1, loadedTerminalResources: 4 })
  hidden.querySelector('.terminal-host').remove()
  assert.deepEqual(snapshotChat(8, document).chat.runtime, { terminalHosts: 0, mountedTerminals: 0, loadedTerminalResources: 4 })
  Object.defineProperty(document.defaultView.performance, 'getEntriesByType', { configurable: true, value: undefined })
  assert.equal(snapshotChat(8, document).chat.runtime.loadedTerminalResources, null)
})

test('chat settings evidence uses visible controls and includes teleported picker state without drafts', () => {
  const document = chatDocument()
  const active = document.querySelector('.cli-chat--history')
  active.insertAdjacentHTML('beforeend', '<div class="cli-chat-composer"><textarea class="cli-chat-input">draft secret</textarea><button class="cli-chat-model" aria-expanded="true">model-new high</button><button class="chat-fast-button" aria-pressed="true" disabled>Fast</button></div>')
  document.body.insertAdjacentHTML('beforeend', '<div class="chat-model-menu"></div><div class="chat-model-submenu" style="display:none"></div>')
  for (const element of document.querySelectorAll('.cli-chat-composer *,.chat-model-menu,.chat-model-submenu')) {
    element.getClientRects = () => [element.getBoundingClientRect()]
  }
  const controls = snapshotChat(8, document).chat.controls
  assert.deepEqual(controls, { model: { visible: true, label: 'model-new high', disabled: false, expanded: true },
    fast: { visible: true, pressed: true, disabled: true }, modelMenuVisible: true, effortMenuVisible: false })
  assert.doesNotMatch(JSON.stringify(snapshotChat(8, document)), /draft secret/)
  active.querySelector('.chat-fast-button').style.display = 'none'
  assert.deepEqual(snapshotChat(8, document).chat.controls.fast, { visible: false, pressed: null, disabled: null })
})

test('native settings evidence reads only the specified session and bounds its projection', async () => {
  const calls = []
  const result = await snapshotNativeControls(async (method, args) => {
    calls.push([method, args])
    return { provider: 'codex', model: 'other-model', effort: 'high', serviceTier: 'priority', settingsRevision: 7,
      canSelectModel: true, models: [{ description: 'catalog secret' }], context: { source: 'private source' } }
  }, 'terminal-2')
  assert.deepEqual(calls, [['read_terminal_chat_controls_command', { sessionId: 'terminal-2' }]])
  assert.deepEqual(result, { sessionId: 'terminal-2', provider: 'codex', model: 'other-model', effort: 'high', serviceTier: 'priority',
    settingsRevision: 7, speedStateAvailable: true, modelCount: 1, canSelectModel: true })
  assert.doesNotMatch(JSON.stringify(result), /catalog secret|private source/)
  const legacy = await snapshotNativeControls(async () => ({ model: 'x'.repeat(200) }), 'legacy')
  assert.equal(legacy.model.length, 160)
  assert.equal(legacy.speedStateAvailable, false)
  assert.equal(legacy.settingsRevision, null)
  await assert.rejects(snapshotNativeControls(async () => { throw new Error('session closed') }, 'closed'), /session closed/)
  await assert.rejects(inspectPreview({ view: 'terminal', sessionId: 'wrong-scope' }), /requires --view chat/)
  await assert.rejects(inspectPreview({ view: 'terminal', expectChatMode: 'history' }), /requires --view chat/)
  await assert.rejects(inspectPreview({ view: 'chat', expectChatMode: 'invalid' }), /requires --view chat/)
  await assert.rejects(inspectPreview({ view: 'terminal', expectChatAlignment: true }), /requires --view chat/)
})

function addTerminal(document) {
  document.body.insertAdjacentHTML('beforeend', `<section class="terminal-host" data-terminal-renderer="webgpu">
    <div class="xterm"><canvas width="150" height="75"></canvas><textarea>private input</textarea></div></section>`)
  const host = document.querySelector('.terminal-host')
  for (const element of [host, host.querySelector('canvas')]) {
    element.getClientRects = () => [element.getBoundingClientRect()]
    element.getBoundingClientRect = () => ({ x: 0, y: 0, width: 120, height: 60 })
  }
  Object.defineProperties(document.defaultView, { isSecureContext: { value: true, configurable: true }, devicePixelRatio: { value: 1.25, configurable: true } })
  Object.defineProperty(document.defaultView.navigator, 'gpu', { value: {}, configurable: true })
  Object.defineProperty(document.defaultView.performance, 'getEntriesByType', { configurable: true, value: () => [
    { name: 'http://fixture/assets/wraith_engine_bg-test.wasm?token=private', decodedBodySize: 200 },
    { name: 'http://fixture/pdf/other.wasm', decodedBodySize: 300 },
  ] })
  return host
}

test('terminal evidence separates active GPU, fallback, hidden hosts and missing observations without exposing input', () => {
  const { document } = new JSDOM('<title>Terminal fixture</title>').window
  const host = addTerminal(document)
  const result = snapshotTerminal('.terminal-host', 8, document).terminal
  assert.equal(result.gpuAvailable, true)
  assert.equal(result.secureContext, true)
  assert.equal(result.devicePixelRatio, 1.25)
  assert.equal(result.hosts[0].renderer, 'webgpu')
  assert.equal(result.hosts[0].fallbackReason, null)
  assert.equal(result.hosts[0].mounted, true)
  assert.equal(result.hosts[0].restoring, false)
  assert.equal(result.hosts[0].ready, true)
  assert.deepEqual(result.hosts[0].canvases[0].pixels, { width: 150, height: 75 })
  assert.equal(result.hosts[0].canvases[0].rect.width, 120)
  assert.deepEqual(result.wasm, { observed: true, total: 1, remaining: 0, resources: [{ asset: 'wraith_engine_bg-test.wasm', decodedBytes: 200 }] })
  assert.doesNotMatch(JSON.stringify(result), /private|token=/)
  host.dataset.terminalRenderer = 'dom'
  host.dataset.terminalRendererFallback = 'WebGPU device lost'
  host.style.display = 'none'
  const fallback = snapshotTerminal('.terminal-host', 8, document).terminal.hosts[0]
  assert.equal(fallback.visible, false)
  assert.equal(fallback.ready, false)
  assert.equal(fallback.mounted, true)
  assert.equal(fallback.renderer, 'dom')
  assert.equal(fallback.fallbackReason, 'WebGPU device lost')
  host.remove()
  Object.defineProperty(document.defaultView.performance, 'getEntriesByType', { value: undefined })
  const disposed = snapshotTerminal('.terminal-host', 8, document).terminal
  assert.equal(disposed.hostTotal, 0)
  assert.equal(disposed.wasm.observed, false)
})

test('terminal evidence bounds every repeated resource and permits a different host selector', () => {
  const { document } = new JSDOM().window
  const host = addTerminal(document)
  host.className = 'mobile-terminal'
  host.querySelector('.xterm').append(document.createElement('canvas'))
  document.body.append(host.cloneNode(true))
  Object.defineProperty(document.defaultView.performance, 'getEntriesByType', { value: () => [
    { name: '/wraith_engine_bg-one.wasm' }, { name: '/wraith_engine_bg-two.wasm' },
  ] })
  const result = snapshotTerminal('.mobile-terminal', 1, document).terminal
  assert.equal(result.hostTotal, 2)
  assert.equal(result.remainingHosts, 1)
  assert.equal(result.hosts[0].remainingCanvases, 1)
  assert.equal(result.wasm.remaining, 1)
  assert.equal(result.hosts.length, 1)
  assert.equal(result.wasm.resources.length, 1)
})

test('question evidence reports disabled and visible forms without exposing questions or drafts', () => {
  const document = chatDocument()
  const active = document.querySelector('.cli-chat--history')
  active.querySelector('.cli-chat-thinking-toggle').textContent = '取消菜单'
  active.insertAdjacentHTML('beforeend', `<section class="cli-session-questions">
    <form><p>private question</p><textarea>private answer</textarea><button type="submit" disabled>Reply</button></form>
    <form><button type="submit">Reply</button></form>
    <form style="display:none"><button type="submit" disabled>Reply</button></form>
    <p role="alert">Request unavailable</p></section>`)
  for (const element of active.querySelectorAll('.cli-session-questions *')) {
    element.getClientRects = () => element.closest('[style="display:none"]') ? [] : [{}]
  }
  const result = snapshotChat(8, document).chat
  assert.deepEqual(result.questions, { forms: 2, disabledSubmits: 1 })
  assert.equal(result.content.earlierPageAvailable, false)
  assert.ok(result.errors.includes('Request unavailable'))
  assert.doesNotMatch(JSON.stringify(result), /private question|private answer/)
})

function addChatReceipts(document) {
  const active = document.querySelector('.cli-chat--history')
  active.querySelector('.cli-chat-turn').insertAdjacentHTML('afterbegin', `<div class="cli-chat-user-bubble">private initial</div>
    <ol><li class="cli-chat-step--user"><div class="cli-chat-user-bubble">private first supplement</div></li>
    <li class="cli-chat-step--user"><div class="cli-chat-user-bubble">private second supplement</div></li></ol>`)
  active.insertAdjacentHTML('beforeend', `<article class="cli-chat-turn cli-chat-pending"><div class="cli-chat-user-bubble">private pending</div>
    <p class="cli-chat-note">等待 CLI 接收消息</p></article><article class="cli-chat-turn cli-chat-pending"><div class="cli-chat-user-bubble">private unconfirmed</div>
    <p class="cli-chat-note">暂未确认 CLI 接收，仍在核对；可切到工作模式查看。</p></article><textarea class="cli-chat-input">private draft</textarea>`)
  document.querySelector('.cli-chat:not(.cli-chat--history)').insertAdjacentHTML('beforeend', '<article class="cli-chat-pending"><div class="cli-chat-user-bubble">hidden pending</div></article>')
  return active
}

test('chat receipt evidence separates mid-turn messages, pending sends and drafts without exposing their text', () => {
  const document = chatDocument()
  const active = addChatReceipts(document)
  const result = snapshotChat(8, document).chat
  assert.equal(result.content.renderedTurns, 1)
  assert.deepEqual(result.receipts, { nativeMessages: 3, supplementalMessages: 2, pendingMessages: 2, unconfirmedMessages: 1, draftCharacters: 13 })
  assert.doesNotMatch(JSON.stringify(result), /private|hidden pending/)
  for (const element of active.querySelectorAll('.cli-chat-pending')) element.remove()
  active.querySelector('textarea').value = ''
  assert.deepEqual(snapshotChat(8, document).chat.receipts,
    { nativeMessages: 3, supplementalMessages: 2, pendingMessages: 0, unconfirmedMessages: 0, draftCharacters: 0 })
})

test('image evidence separates loaded, pending and broken resources with bounded labels', () => {
  const { document } = new JSDOM('<img alt="loaded"><img alt="pending"><img alt="broken one"><img alt="broken two">').window
  for (const [index, image] of [...document.images].entries()) Object.defineProperties(image, {
    complete: { value: index !== 1 }, naturalWidth: { value: index === 0 ? 16 : 0 },
  })
  assert.deepEqual(snapshotDom('html', 1, document).images,
    { total: 4, loaded: 1, pending: 1, broken: 2, brokenLabels: ['broken one'] })
})

test('IUI evidence requires its real root and retains media failures and limited detail', () => {
  const { document } = new JSDOM('<main class="shui-root"><audio></audio><video></video><div class="shui-model"><canvas width="640" height="320"></canvas></div><div class="shui-issue">model failed</div></main>').window
  Object.defineProperty(document.querySelector('audio'), 'error', { value: { code: 4 } })
  const result = snapshotDom('iui', 1, document)
  assert.equal(result.mediaTotal, 2)
  assert.equal(result.media.length, 1)
  assert.equal(result.media[0].error, 4)
  assert.equal(result.media[0].duration, null)
  assert.deepEqual(result.models, [{ width: 640, height: 320 }])
  assert.deepEqual(result.issues, ['model failed'])
  document.querySelector('main').remove()
  assert.equal(snapshotDom('iui', 1, document), null)
})

test('native notices use Tauri window labels and actual visibility, without control actions', async () => {
  const calls = []
  const invoke = async (method, args) => {
    calls.push([method, args])
    return method.endsWith('get_all_windows') ? ['main', 'cli-completion-one', 'cli-completion-two'] : false
  }
  assert.deepEqual(await snapshotNotices(invoke, 1), {
    total: 2, remaining: 1, windows: [{ label: 'cli-completion-one', visible: false }],
  })
  assert.deepEqual(calls.map(([method]) => method), ['plugin:window|get_all_windows', 'plugin:window|is_visible'])
})

test('notice query failures remain failures instead of an empty success', async () => {
  await assert.rejects(snapshotNotices(async () => { throw new Error('permission denied') }, 8), /permission denied/)
})

test('rejects non-HTTP debugging endpoints before connecting', async () => {
  await assert.rejects(inspectPreview({ cdp: 'file:///fixture', pageUrl: 'http://tauri.localhost/', view: 'notices' }), /HTTP/)
})

test('CDP collection reads the child frame and marks missing contexts incomplete', async () => {
  const savedFetch = globalThis.fetch
  const savedWebSocket = globalThis.WebSocket
  const documents = [chatDocument(),
    new JSDOM('<title>Review</title><img alt="missing">').window.document]
  const methods = []
  let childAvailable = true
  let closed = 0
  class FixtureSocket extends EventTarget {
    constructor() { super(); queueMicrotask(() => this.dispatchEvent(new Event('open'))) }
    message(value) { this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(value) })) }
    async send(raw) {
      const { id, method, params } = JSON.parse(raw)
      methods.push(method)
      let result = {}
      if (method === 'Runtime.enable') {
        for (const contextId of childAvailable ? [1, 2] : [1]) this.message({ method: 'Runtime.executionContextCreated',
          params: { context: { id: contextId, auxData: { isDefault: true, frameId: contextId === 1 ? 'root' : 'child' } } } })
      } else if (method === 'Page.getFrameTree') {
        result = { frameTree: { frame: { id: 'root' }, childFrames: [{ frame: { id: 'child' } }] } }
      } else if (method === 'Runtime.evaluate') {
        try { result = { result: { value: await runInNewContext(params.expression, { document: documents[params.contextId - 1] }) } } }
        catch (error) { result = { exceptionDetails: { text: error.message } } }
      } else throw new Error(`Unexpected CDP action: ${method}`)
      this.message({ id, result })
    }
    close() { closed++; this.dispatchEvent(new Event('close')) }
  }
  try {
    globalThis.fetch = async () => ({ ok: true, json: async () => [
      { type: 'page', url: 'http://tauri.localhost/', webSocketDebuggerUrl: 'ws://fixture/' },
    ] })
    globalThis.WebSocket = FixtureSocket
    const options = { cdp: 'http://fixture/', pageUrl: 'http://tauri.localhost/', view: 'html', frameTitle: 'Review' }
    const present = await inspectPreview(options)
    assert.equal(present.complete, true)
    assert.equal(present.frames[0].title, 'Review')
    assert.equal(present.frames[0].images.broken, 1)
    const embeddedTheme = await inspectPreview({ ...options, view: 'theme', selector: 'body', themeToken: '--theme-bg' })
    assert.equal(embeddedTheme.complete, true)
    assert.equal(embeddedTheme.frames.length, 1)
    assert.equal(embeddedTheme.frames[0].title, 'Review')
    assert.equal(embeddedTheme.frames[0].theme.selector, 'body')
    const chat = await inspectPreview({ ...options, view: 'chat', frameTitle: undefined, limit: 1 })
    assert.equal(chat.complete, false)
    assert.equal(chat.frames[0].chat.mode, 'history')
    assert.equal(chat.frames[0].chat.remainingErrors, 1)
    childAvailable = false
    const missing = await inspectPreview(options)
    assert.equal(missing.complete, false)
    assert.match(missing.errors[0].error, /execution context/)
    assert.equal(closed, 4)
    assert.deepEqual([...new Set(methods)], ['Runtime.enable', 'Page.getFrameTree', 'Runtime.evaluate'])
  } finally { globalThis.fetch = savedFetch; globalThis.WebSocket = savedWebSocket }
})

test('inspection CLI collects bounded evidence and enforces the requested renderer through HTTP and WebSocket', async () => {
  const document = chatDocument()
  addChatReceipts(document)
  document.querySelector('.cli-chat--history').insertAdjacentHTML('beforeend', '<footer class="cli-chat-usage"><span>2s</span><span title="输入 10 · 输出 5">15 tokens</span><span title="按 cc-switch 本地模型价格表估算">约 $0.0001</span></footer>')
  const footer = document.querySelector('.cli-chat-usage')
  footer.getClientRects = () => [footer.getBoundingClientRect()]
  const pageUrl = 'http://fixture.local/chat'
  const methods = []
  const nativeCalls = []
  let nativeFailure = false
  const window = { __TAURI_INTERNALS__: { invoke: async (method, args) => {
    nativeCalls.push([method, JSON.parse(JSON.stringify(args))])
    if (nativeFailure) throw new Error('requested terminal unavailable')
    return { provider: 'codex', model: 'chosen-model', effort: 'high', serviceTier: 'default', settingsRevision: 8, models: [] }
  } } }
  let advertiseDuplicate = false
  const connections = []
  let port
  const server = createServer((_request, response) => {
    response.setHeader('Content-Type', 'application/json')
    response.end(JSON.stringify([
      { id: 'first', type: 'page', url: pageUrl, webSocketDebuggerUrl: `ws://127.0.0.1:${port}/first` },
      ...(advertiseDuplicate ? [{ id: 'second', type: 'page', url: pageUrl, webSocketDebuggerUrl: `ws://127.0.0.1:${port}/second` }] : []),
    ]))
  })
  const sockets = new WebSocketServer({ server })
  sockets.on('connection', (socket, request) => { connections.push(request.url); socket.on('message', async raw => {
    const { id, method, params } = JSON.parse(raw)
    methods.push(method)
    let result = {}
    if (method === 'Runtime.enable') socket.send(JSON.stringify({ method: 'Runtime.executionContextCreated', params: {
      context: { id: 1, auxData: { isDefault: true, frameId: 'root' } },
    } }))
    else if (method === 'Page.getFrameTree') result = { frameTree: { frame: { id: 'root' } } }
    else if (method === 'Runtime.evaluate') {
      try { result = { result: { value: await runInNewContext(params.expression, { document, window }) } } }
      catch (error) { result = { exceptionDetails: { text: error.message } } }
    } else result = { unexpected: method }
    socket.send(JSON.stringify({ id, result }))
  }) })
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    port = server.address().port
    const { stdout } = await promisify(execFile)(process.execPath, [fileURLToPath(new URL('./inspect-preview.mjs', import.meta.url)),
      '--cdp', `http://127.0.0.1:${port}`, '--page-url', pageUrl, '--view', 'chat'], { windowsHide: true, timeout: 10_000 })
    const result = JSON.parse(stdout)
    assert.equal(result.complete, true)
    assert.equal(result.frames[0].chat.mode, 'history')
    assert.equal(result.frames[0].chat.actions.composerVisible, false)
    assert.equal(result.frames[0].chat.content.outputCharacters, 11)
    assert.deepEqual(result.frames[0].chat.runtime, { terminalHosts: 0, mountedTerminals: 0, loadedTerminalResources: 0 })
    assert.deepEqual(result.frames[0].chat.questions, { forms: 0, disabledSubmits: 0 })
    assert.equal(result.frames[0].chat.usage.items[0].cost, '约 $0.0001')
    assert.equal(result.frames[0].chat.usage.items[0].costTitle, '按 cc-switch 本地模型价格表估算')
    assert.deepEqual(result.frames[0].chat.receipts,
      { nativeMessages: 3, supplementalMessages: 2, pendingMessages: 2, unconfirmedMessages: 1, draftCharacters: 13 })
    assert.doesNotMatch(stdout, /private|hidden pending/)
    const chatArgs = [fileURLToPath(new URL('./inspect-preview.mjs', import.meta.url)),
      '--cdp', `http://127.0.0.1:${port}`, '--page-url', pageUrl, '--view', 'chat', '--session-id', 'terminal-exact', '--expect-chat-mode', 'history']
    await assert.rejects(promisify(execFile)(process.execPath, [...chatArgs.slice(0, -4), '--expect-chat-mode', 'live'], { windowsHide: true, timeout: 10_000 }), error => {
      assert.equal(error.code, 1)
      const failed = JSON.parse(error.stdout)
      assert.equal(failed.complete, false)
      assert.match(failed.errors[0].error, /Visible chat mode does not match live/)
      return true
    })
    const nativeRun = await promisify(execFile)(process.execPath, chatArgs, { windowsHide: true, timeout: 10_000 })
    assert.equal(JSON.parse(nativeRun.stdout).frames[0].chat.nativeControls.serviceTier, 'default')
    assert.deepEqual(nativeCalls, [['read_terminal_chat_controls_command', { sessionId: 'terminal-exact' }]])
    nativeFailure = true
    await assert.rejects(promisify(execFile)(process.execPath, chatArgs, { windowsHide: true, timeout: 10_000 }), error => {
      const failed = JSON.parse(error.stdout)
      assert.equal(failed.complete, false)
      assert.match(failed.errors[0].error, /requested terminal unavailable/)
      return true
    })
    nativeFailure = false
    const history = document.querySelector('.cli-chat--history')
    history.insertAdjacentHTML('beforeend', '<div class="cli-chat-block"><pre class="cli-chat-step-output">private long output</pre><button>显示全文</button></div><div class="cli-chat-block"><pre class="cli-chat-step-output">private second output</pre><button>加载更多</button><button>收起</button></div>')
    for (const block of history.querySelectorAll('.cli-chat-block')) {
      for (const element of [block, ...block.querySelectorAll('*')]) element.getClientRects = () => [element.getBoundingClientRect()]
    }
    await assert.rejects(promisify(execFile)(process.execPath, [...chatArgs.slice(0, -4), '--expect-chat-mode', 'history', '--limit', '1'], { windowsHide: true, timeout: 10_000 }), error => {
      assert.equal(error.code, 1)
      const capped = JSON.parse(error.stdout)
      assert.equal(capped.complete, false)
      assert.equal(capped.frames[0].chat.reader.blocks.remaining, 1)
      assert.equal(capped.frames[0].chat.reader.blocks.items[0].expandAvailable, true)
      assert.doesNotMatch(error.stdout, /private long output|private second output/)
      return true
    })
    for (const block of history.querySelectorAll('.cli-chat-block')) block.remove()
    const alignmentArgs = [...chatArgs.slice(0, -4), '--expect-chat-alignment']
    await assert.rejects(promisify(execFile)(process.execPath, alignmentArgs, { windowsHide: true, timeout: 10_000 }), error => {
      assert.equal(error.code, 1)
      assert.match(JSON.parse(error.stdout).errors[0].error, /Chat columns are unavailable/)
      return true
    })
    const { setRect } = chatColumns(document)
    const alignedRun = await promisify(execFile)(process.execPath, alignmentArgs, { windowsHide: true, timeout: 10_000 })
    assert.equal(JSON.parse(alignedRun.stdout).frames[0].chat.layout.columnAlignment.aligned, true)
    history.style.setProperty('--chat-transcript-inset', '5px')
    setRect(history.querySelector('.cli-chat-turn'), 205, 726)
    const insetRun = await promisify(execFile)(process.execPath, alignmentArgs, { windowsHide: true, timeout: 10_000 })
    const insetAlignment = JSON.parse(insetRun.stdout).frames[0].chat.layout.columnAlignment
    assert.equal(insetAlignment.aligned, true)
    assert.equal(insetAlignment.inset, 5)
    const engineArgs = process.env.SUPERHIGH_SKILL_ENGINE ? ['-B', process.env.SUPERHIGH_SKILL_ENGINE, 'call',
      '--skill', fileURLToPath(new URL('../', import.meta.url)), '--workspace', fileURLToPath(new URL('../../../../', import.meta.url)),
      '--name', 'desktop_preview_inspect_inspect', '--args-json', JSON.stringify({ cdp: `http://127.0.0.1:${port}`,
        page_url: pageUrl, view: 'chat', expect_chat_alignment: true })] : null
    if (engineArgs) {
      const called = JSON.parse((await promisify(execFile)('python', engineArgs, { windowsHide: true, timeout: 20_000 })).stdout)
      assert.equal(called.status, 'done')
      assert.equal(called.result.stdout.frames[0].chat.layout.columnAlignment.aligned, true)
    }
    setRect(history.querySelector('.cli-chat-composer'), 240, 736)
    await assert.rejects(promisify(execFile)(process.execPath, alignmentArgs, { windowsHide: true, timeout: 10_000 }), error => {
      assert.equal(error.code, 1)
      const failed = JSON.parse(error.stdout)
      assert.equal(failed.complete, false)
      assert.equal(failed.frames[0].chat.layout.columnAlignment.aligned, false)
      return true
    })
    if (engineArgs) {
      await assert.rejects(promisify(execFile)('python', engineArgs, { windowsHide: true, timeout: 20_000 }), error => {
        const failed = JSON.parse(error.stdout)
        assert.equal(failed.status, 'failed')
        assert.equal(failed.result.exit_code, 1)
        return true
      })
    }
    const terminalHost = addTerminal(document)
    const terminalArgs = [fileURLToPath(new URL('./inspect-preview.mjs', import.meta.url)),
      '--cdp', `http://127.0.0.1:${port}`, '--page-url', pageUrl, '--view', 'terminal', '--expect-renderer', 'webgpu']
    const terminalRun = await promisify(execFile)(process.execPath, terminalArgs, { windowsHide: true, timeout: 10_000 })
    const terminal = JSON.parse(terminalRun.stdout)
    assert.equal(terminal.complete, true)
    assert.equal(terminal.frames[0].terminal.hosts[0].renderer, 'webgpu')
    assert.equal(terminal.frames[0].terminal.hosts[0].ready, true)
    assert.doesNotMatch(terminalRun.stdout, /private|token=/)
    const terminalEngineArgs = process.env.SUPERHIGH_SKILL_ENGINE ? ['-B', process.env.SUPERHIGH_SKILL_ENGINE, 'call',
      '--skill', fileURLToPath(new URL('../', import.meta.url)), '--workspace', fileURLToPath(new URL('../../../../', import.meta.url)),
      '--name', 'desktop_preview_inspect_inspect', '--args-json', JSON.stringify({ cdp: `http://127.0.0.1:${port}`,
        page_url: pageUrl, view: 'terminal', expect_renderer: 'webgpu' })] : null
    if (terminalEngineArgs) {
      const called = JSON.parse((await promisify(execFile)('python', terminalEngineArgs, { windowsHide: true, timeout: 20_000 })).stdout)
      assert.equal(called.status, 'done')
      assert.equal(called.result.stdout.frames[0].terminal.hosts[0].ready, true)
    }
    const canvas = terminalHost.querySelector('canvas')
    canvas.style.display = 'none'
    await assert.rejects(promisify(execFile)(process.execPath, terminalArgs, { windowsHide: true, timeout: 10_000 }), error => {
      assert.equal(error.code, 1)
      const failed = JSON.parse(error.stdout)
      assert.equal(failed.complete, false)
      assert.equal(failed.frames[0].terminal.hosts[0].ready, false)
      assert.match(failed.errors[0].error, /not ready/)
      return true
    })
    if (terminalEngineArgs) {
      await assert.rejects(promisify(execFile)('python', terminalEngineArgs, { windowsHide: true, timeout: 20_000 }), error => {
        const failed = JSON.parse(error.stdout)
        assert.equal(failed.status, 'failed')
        assert.equal(failed.result.exit_code, 1)
        return true
      })
    }
    canvas.style.display = ''
    canvas.width = 0
    await assert.rejects(promisify(execFile)(process.execPath, terminalArgs, { windowsHide: true, timeout: 10_000 }), error => {
      assert.equal(error.code, 1)
      assert.match(JSON.parse(error.stdout).errors[0].error, /not ready/)
      return true
    })
    canvas.width = 150
    const originalCanvasRect = canvas.getBoundingClientRect
    canvas.getBoundingClientRect = () => ({ x: 0, y: 0, width: 0, height: 0 })
    await assert.rejects(promisify(execFile)(process.execPath, terminalArgs, { windowsHide: true, timeout: 10_000 }), error => {
      assert.equal(error.code, 1)
      assert.match(JSON.parse(error.stdout).errors[0].error, /not ready/)
      return true
    })
    canvas.getBoundingClientRect = originalCanvasRect
    terminalHost.insertAdjacentHTML('afterend', '<div class="terminal-restore-status">private restore status</div>')
    await assert.rejects(promisify(execFile)(process.execPath, terminalArgs, { windowsHide: true, timeout: 10_000 }), error => {
      assert.equal(error.code, 1)
      const failed = JSON.parse(error.stdout)
      assert.equal(failed.frames[0].terminal.hosts[0].restoring, true)
      assert.match(failed.errors[0].error, /not ready/)
      assert.doesNotMatch(error.stdout, /private restore status/)
      return true
    })
    document.querySelector('.terminal-restore-status').remove()
    const originalRect = terminalHost.getBoundingClientRect
    const originalViewport = { innerWidth: document.defaultView.innerWidth, innerHeight: document.defaultView.innerHeight }
    Object.assign(document.defaultView, { innerWidth: 146, innerHeight: 20 })
    terminalHost.getBoundingClientRect = () => ({ x: 442, y: 106, width: 299, height: 279 })
    await assert.rejects(promisify(execFile)(process.execPath, terminalArgs, { windowsHide: true, timeout: 10_000 }), error => {
      assert.equal(error.code, 1)
      const failed = JSON.parse(error.stdout)
      assert.equal(failed.frames[0].terminal.hosts[0].visible, false)
      assert.match(failed.errors[0].error, /No visible mounted terminal/)
      return true
    })
    terminalHost.getBoundingClientRect = originalRect
    Object.assign(document.defaultView, originalViewport)
    canvas.style.display = 'none'
    terminalHost.dataset.terminalRenderer = 'dom'
    const domRun = await promisify(execFile)(process.execPath, [...terminalArgs.slice(0, -1), 'dom'], { windowsHide: true, timeout: 10_000 })
    assert.equal(JSON.parse(domRun.stdout).frames[0].terminal.hosts[0].ready, true)
    await assert.rejects(promisify(execFile)(process.execPath, terminalArgs, { windowsHide: true, timeout: 10_000 }), error => {
      assert.equal(error.code, 1)
      const result = JSON.parse(error.stdout)
      assert.equal(result.complete, false)
      assert.match(result.errors[0].error, /does not match webgpu/)
      return true
    })
    terminalHost.remove()
    await assert.rejects(promisify(execFile)(process.execPath, terminalArgs, { windowsHide: true, timeout: 10_000 }), error => {
      assert.equal(error.code, 1)
      assert.match(JSON.parse(error.stdout).errors[0].error, /No visible mounted terminal/)
      return true
    })
    const themeRun = await promisify(execFile)(process.execPath, [fileURLToPath(new URL('./inspect-preview.mjs', import.meta.url)),
      '--cdp', `http://127.0.0.1:${port}`, '--page-url', pageUrl, '--view', 'theme', '--selector', '.chat-workspace', '--theme-token', 'color-bg-primary'], { windowsHide: true, timeout: 10_000 })
    const theme = JSON.parse(themeRun.stdout)
    assert.equal(theme.complete, true)
    assert.equal(theme.frames[0].theme.selector, '.chat-workspace')
    assert.equal(theme.frames[0].theme.token, '--color-bg-primary')
    assert.doesNotMatch(themeRun.stdout, /private|hidden pending/)
    await assert.rejects(promisify(execFile)(process.execPath, [fileURLToPath(new URL('./inspect-preview.mjs', import.meta.url)),
      '--cdp', `http://127.0.0.1:${port}`, '--page-url', pageUrl, '--view', 'theme', '--selector', '.missing'], { windowsHide: true, timeout: 10_000 }),
    error => /No element matches the theme selector/.test(error.stdout))
    advertiseDuplicate = true
    const args = [fileURLToPath(new URL('./inspect-preview.mjs', import.meta.url)), '--cdp', `http://127.0.0.1:${port}`, '--page-url', pageUrl, '--view', 'element', '--selector', '.cli-chat-input']
    await assert.rejects(promisify(execFile)(process.execPath, args, { windowsHide: true, timeout: 10_000 }), error => /select --target-id/.test(error.stdout))
    const selected = await promisify(execFile)(process.execPath, [...args, '--target-id', 'second'], { windowsHide: true, timeout: 10_000 })
    assert.equal(JSON.parse(selected.stdout).complete, true)
    assert.equal(connections.at(-1), '/second')
    document.querySelector('.cli-chat-input').style.cssText = 'border:1px solid rgb(80,90,100);overflow-x:hidden;background:rgb(20,30,40)'
    const styled = await promisify(execFile)(process.execPath, [...args, '--target-id', 'second'], { windowsHide: true, timeout: 10_000 })
    const element = JSON.parse(styled.stdout).frames[0].elements[0]
    assert.equal(element.style.border.top, '1px solid rgb(80, 90, 100)')
    assert.equal(element.style.background, 'rgb(20, 30, 40)')
    assert.equal(element.style.overflowX, 'hidden')
    assert.equal(typeof element.scroll.clientWidth, 'number')
    await assert.rejects(promisify(execFile)(process.execPath, [...args, '--target-id', 'missing'], { windowsHide: true, timeout: 10_000 }), error => /found 0/.test(error.stdout))
    assert.deepEqual([...new Set(methods)], ['Runtime.enable', 'Page.getFrameTree', 'Runtime.evaluate'])
  } finally {
    for (const client of sockets.clients) client.terminate()
    await new Promise(resolve => sockets.close(resolve))
    await new Promise(resolve => server.close(resolve))
  }
})
