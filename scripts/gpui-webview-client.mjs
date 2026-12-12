import { setTimeout as sleep } from 'node:timers/promises'

export async function waitFor(read, description, timeout = 6500) {
  const deadline = Date.now() + timeout
  do {
    const value = await read()
    if (value) return value
    await sleep(100)
  } while (Date.now() < deadline)
  throw new Error(description)
}

// Attach only to the isolated fixture's explicit port, never an existing browser.
export async function connectPreview(port) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Expected the isolated WebView2 debug port')
  const version = await waitFor(() => fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(1000) })
    .then(response => response.json()).catch(() => null), 'The isolated WebView2 debug endpoint did not start')
  const url = new URL(version.webSocketDebuggerUrl)
  if (url.hostname !== '127.0.0.1' || Number(url.port) !== port) throw new Error('Unexpected isolated WebView2 endpoint')
  const socket = new WebSocket(url)
  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => { socket.close(); reject(new Error('Could not connect to the isolated preview')) }, 3000)
    socket.addEventListener('open', () => { clearTimeout(timeout); resolve() }, { once: true })
    socket.addEventListener('error', error => { clearTimeout(timeout); reject(error) }, { once: true })
  })
  let sequence = 0
  const calls = new Map()
  const contexts = new Map()
  const attachOptions = { autoAttach: true, waitForDebuggerOnStart: false, flatten: true }
  async function send(method, params = {}, sessionId) {
    const id = ++sequence
    const response = new Promise((resolve, reject) => calls.set(id, { resolve, reject }))
    socket.send(JSON.stringify({ id, method, params, sessionId }))
    const timeout = setTimeout(() => calls.get(id)?.reject(new Error(`${method} timed out`)), 2000)
    try { return await response }
    finally { clearTimeout(timeout); calls.delete(id) }
  }
  socket.addEventListener('message', ({ data }) => {
    const { id, method, params, result, error, sessionId } = JSON.parse(data)
    if (id) {
      const call = calls.get(id)
      if (error) call?.reject(new Error(error.message))
      else call?.resolve(result)
    } else if (method === 'Target.attachedToTarget' && ['page', 'iframe', 'other', 'webview'].includes(params.targetInfo.type)) {
      const child = params.sessionId
      contexts.set(child, new Map())
      void send('Runtime.enable', {}, child).catch(() => {})
      void send('Target.setAutoAttach', attachOptions, child).catch(() => {})
    } else if (method === 'Target.detachedFromTarget') contexts.delete(params.sessionId)
    else if (method === 'Runtime.executionContextCreated' && params.context.auxData?.isDefault) contexts.get(sessionId)?.set(params.context.id, params.context.auxData.frameId)
    else if (method === 'Runtime.executionContextDestroyed') contexts.get(sessionId)?.delete(params.executionContextId)
    else if (method === 'Runtime.executionContextsCleared') contexts.get(sessionId)?.clear()
  })
  async function evaluate(frame, expression) {
    const result = await send('Runtime.evaluate', { expression, contextId: frame.contextId, returnByValue: true }, frame.sessionId)
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? 'The isolated preview could not be inspected')
    return result.result.value
  }
  async function findFrame(expression) {
    return waitFor(async () => {
      const matches = []
      for (const [sessionId, frames] of contexts) {
        for (const [contextId, frameId] of frames) {
          const frame = { sessionId, contextId, frameId }
          if (await evaluate(frame, expression).catch(() => false)) matches.push(frame)
        }
      }
      if (matches.length > 1) throw new Error('More than one isolated preview matches the fixture')
      return matches[0]
    }, 'The isolated preview did not expose the expected document')
  }
  async function clickControl(frame, role, name) {
    const { nodes } = await send('Accessibility.getFullAXTree', { frameId: frame.frameId }, frame.sessionId)
    const control = nodes.find(node => node.role?.value === role && name.test(node.name?.value ?? '') && !node.ignored)
    if (!control?.backendDOMNodeId) throw new Error(`No control matching ${name} in the isolated preview`)
    const { model } = await send('DOM.getBoxModel', { backendNodeId: control.backendDOMNodeId }, frame.sessionId)
    const [left, top, , , right, bottom] = model.content
    const point = { x: (left + right) / 2, y: (top + bottom) / 2, button: 'left', clickCount: 1 }
    await send('Input.dispatchMouseEvent', { ...point, type: 'mousePressed' }, frame.sessionId)
    await send('Input.dispatchMouseEvent', { ...point, type: 'mouseReleased' }, frame.sessionId)
  }
  async function pressKey(frame, key, code, windowsVirtualKeyCode, modifiers = 0) {
    await send('Emulation.setFocusEmulationEnabled', { enabled: true }, frame.sessionId)
    const params = { key, code, windowsVirtualKeyCode, modifiers }
    await send('Input.dispatchKeyEvent', { ...params, type: 'rawKeyDown' }, frame.sessionId)
    await send('Input.dispatchKeyEvent', { ...params, type: 'keyUp' }, frame.sessionId)
  }
  try { await send('Target.setAutoAttach', attachOptions) }
  catch (error) { socket.close(); throw error }
  return { send, contexts, evaluate, findFrame, clickControl, pressKey, close: () => socket.close() }
}
