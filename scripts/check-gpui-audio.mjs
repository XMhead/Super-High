import { connectPreview, waitFor } from './gpui-webview-client.mjs'

const client = await connectPreview(Number(process.argv[2]))
const { contexts, evaluate, clickControl } = client

const state = `(() => {
  if (location.hostname !== 'superhigh-editor.localhost' || location.pathname !== '/runtime/file-preview-runtime.html') return null
  const audio = document.querySelector('audio[controls]')
  if (!audio) return null
  return { ready: audio.readyState, duration: audio.duration, position: audio.currentTime, paused: audio.paused,
    error: audio.error?.code, seekable: audio.seekable.length > 0, visible: audio.getBoundingClientRect().width > 0 }
})()`

try {
  const frame = await waitFor(async () => {
    const matches = []
    for (const [sessionId, frames] of contexts) {
      for (const [contextId, frameId] of frames) {
        const frame = { sessionId, contextId, frameId }
        const result = await evaluate(frame, state).catch(() => null)
        if (result?.error) throw new Error(`Audio decoding failed with MediaError ${result.error}`)
        if (result?.ready >= 2 && result.duration === 4 && result.seekable && result.visible) matches.push(frame)
      }
    }
    if (matches.length > 1) throw new Error('More than one fixture audio player is visible')
    return matches[0]
  }, 'The isolated audio preview did not expose its four-second timeline')
  await clickControl(frame, 'button', /^(播放|Play)$/)
  await waitFor(async () => (await evaluate(frame, state))?.position >= 0.2, 'The audio play control did not start playback')
  await clickControl(frame, 'button', /^(暂停|Pause)$/)
  await waitFor(async () => (await evaluate(frame, state))?.paused, 'The audio pause control did not stop playback')
  await clickControl(frame, 'slider', /^(音频时间进度条|Audio time scrubber)$/i)
  await waitFor(async () => Math.abs((await evaluate(frame, state))?.position - 2) < 0.25, 'The audio timeline did not seek to the midpoint')
} finally {
  client.close()
}
