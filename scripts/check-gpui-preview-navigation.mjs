import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { connectPreview, waitFor } from './gpui-webview-client.mjs'

const [port, kind, hwnd, pid] = process.argv.slice(2)
const selectors = {
  image: '.image-preview-stage',
  media: 'audio[controls]',
  pdf: '.pdf-page canvas',
  presentation: '.presentation-preview[aria-busy="false"] .presentation-host',
  video: '.native-video-player button[aria-label="播放"]:not(:disabled)',
}
if (kind !== 'html' && kind !== 'document' && !Object.hasOwn(selectors, kind)) throw new Error('Unexpected preview fixture kind')
const client = await connectPreview(Number(port))
try {
  const match = kind === 'html'
    ? `location.pathname.endsWith('/navigation.html') && document.querySelector('#navigation-fixture')`
    : `location.hostname === 'superhigh-editor.localhost' && location.pathname === '/runtime/file-preview-runtime.html' && ${kind === 'document' ? `document.querySelector('.office-word')?.shadowRoot?.textContent.includes('navigation document')` : `document.querySelector(${JSON.stringify(selectors[kind])})`}`
  const frame = await client.findFrame(`Boolean(${match})`)
  await client.evaluate(frame, `globalThis.fixtureTrustedKeys=[]; addEventListener('keydown',e=>{if(e.isTrusted)fixtureTrustedKeys.push({key:e.key,ctrl:e.ctrlKey})},true)`)
  const readKeys = () => client.evaluate(frame, 'fixtureTrustedKeys')
  let nativeInput = false
  const directKey = key => execFileSync('pwsh', ['-NoProfile', '-File', fileURLToPath(new URL('./send-gpui-preview-key.ps1', import.meta.url)), '-Hwnd', hwnd, '-ProcessId', pid, '-Key', String(key)], { encoding: 'utf8', timeout: 3000, windowsHide: true })
  async function guardedKey(key, code, vk, modifiers = 0, allowNative = false) {
    const index = (await readKeys()).length
    if (nativeInput && !modifiers) directKey(vk)
    else await client.pressKey(frame, key, code, vk, modifiers)
    if (allowNative && (await readKeys()).length === index && hwnd && pid) {
      directKey(vk)
      nativeInput = true
    }
    const received = await waitFor(async () => (await readKeys())[index], `${kind}: no trusted keydown for ${key}`, 600)
    if (received.key.toLowerCase() !== key.toLowerCase() || received.ctrl !== Boolean(modifiers & 2)) throw new Error(`Unexpected keyboard event for ${key}: ${JSON.stringify(received)}`)
  }
  if (kind === 'html') {
    await client.evaluate(frame, `document.querySelector('input').focus()`)
    await guardedKey('ArrowRight', 'ArrowRight', 39, 0, true)
    if (!await client.evaluate(frame, `document.activeElement.matches('input')`)) throw new Error('The HTML input lost focus')
    await client.evaluate(frame, `document.querySelector('input').blur(); getSelection().selectAllChildren(document.querySelector('p'))`)
    await guardedKey('d', 'KeyD', 68)
    if (!await client.evaluate(frame, `!getSelection().isCollapsed`)) throw new Error('The HTML selection was lost')
    await client.evaluate(frame, `getSelection().removeAllRanges(); document.body.tabIndex=-1; document.body.focus()`)
    await guardedKey('a', 'KeyA', 65)
    await client.evaluate(frame, `document.querySelector('#navigation-fixture').isConnected`)
  } else if (kind === 'pdf') {
    await client.clickControl(frame, 'button', /^展开阅读$/)
    await waitFor(() => client.evaluate(frame, 'document.querySelector(".pdf-toolbar button[aria-pressed=true]")?.textContent === "收起阅读"'), 'PDF reading layout did not expand')
    await guardedKey('Escape', 'Escape', 27)
    await waitFor(() => client.evaluate(frame, 'document.querySelector(".pdf-toolbar button[aria-pressed=false]")?.textContent === "展开阅读"'), 'PDF Escape did not close the reading layout')
    await client.evaluate(frame, 'document.body.tabIndex=-1; document.body.focus()')
  } else if (kind === 'presentation') {
    await client.send('Emulation.setFocusEmulationEnabled', { enabled: true }, frame.sessionId)
    await client.clickControl(frame, 'generic', /^幻灯片，点击/)
    await guardedKey('End', 'End', 35)
    await waitFor(() => client.evaluate(frame, 'Number(document.querySelector(".presentation-page-input input").value) > 1'), 'Presentation End did not navigate to the last slide')
    await guardedKey('ArrowLeft', 'ArrowLeft', 37)
    await waitFor(() => client.evaluate(frame, 'document.querySelector(".presentation-preview").getAttribute("aria-busy") === "false"'), 'Presentation did not render after ArrowLeft')
    await client.evaluate(frame, 'document.body.tabIndex=-1; document.body.focus()')
  } else if (kind === 'video') {
    await client.send('Emulation.setFocusEmulationEnabled', { enabled: true }, frame.sessionId)
    await waitFor(async () => {
      if (await client.evaluate(frame, 'document.activeElement.matches(".native-video-player")')) return true
      await client.clickControl(frame, 'region', /^原片视频播放$/)
      return false
    }, 'The native video stage did not take focus')
    await guardedKey(' ', 'Space', 32)
    await waitFor(() => client.evaluate(frame, `document.querySelector('.native-video-player button[aria-label="暂停"]') !== null`), 'Space did not begin native video playback')
    await guardedKey(' ', 'Space', 32)
    await waitFor(() => client.evaluate(frame, `document.querySelector('.native-video-player button[aria-label="播放"]') !== null`), 'Space did not pause native video playback')
    await client.evaluate(frame, 'document.body.tabIndex=-1; document.body.focus()')
  } else if (kind === 'media') {
    await client.evaluate(frame, `document.querySelector('audio').focus()`)
    await guardedKey('ArrowRight', 'ArrowRight', 39)
    if (!await client.evaluate(frame, `document.activeElement.matches('audio')`)) throw new Error('The audio control lost focus')
    await client.evaluate(frame, `document.body.tabIndex=-1; document.body.focus()`)
  } else {
    await client.evaluate(frame, `document.body.tabIndex=-1; document.body.focus()`)
  }
  // Controller-targeted CDP handles Ctrl without changing the OS modifier state.
  // A native fallback only covers plain keys when the controller rejects CDP input.
  if (!nativeInput) await guardedKey('d', 'KeyD', 68, 2)
  if (nativeInput) directKey(68)
  else await client.pressKey(frame, 'd', 'KeyD', 68)
  console.log(`${kind}: trusted preview keys delivered via ${nativeInput ? 'renderer HWND (plain keys)' : 'CDP'}; guarded controls preserved`)
} finally { client.close() }
