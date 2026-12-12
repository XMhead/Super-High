import { connectPreview, waitFor } from './gpui-webview-client.mjs'

const client = await connectPreview(Number(process.argv[2]))
try {
  const frame = await client.findFrame("Boolean(document.querySelector('.shbb-overlay'))")
  const status = () => client.evaluate(frame, `({
    message: document.querySelector('.shbb-message')?.textContent,
    stats: document.querySelector('.shbb-info')?.textContent,
    frame: !!document.querySelector('.shbb-frame'),
  })`)
  let last
  const stats = await waitFor(async () => {
    last = await status()
    if (last.message?.startsWith('无法启动')) throw new Error(last.message)
    return / · [1-9]\d* 方块 · \d+ 网格 · \d+ 贴图 · \d+ 动画/.test(last.stats ?? '') && last.stats
  }, 'Blockbench did not load the model', 25000).catch(async error => {
    const frames = []
    for (const [sessionId, contexts] of client.contexts) {
      for (const [contextId] of contexts) {
        const result = await client.evaluate({ sessionId, contextId }, `({
          origin: location.origin, path: location.pathname,
          blockbench: typeof window.Blockbench,
          canvas: !!document.querySelector('#preview canvas'),
        })`).catch(() => null)
        if (result) frames.push(result)
      }
    }
    throw new Error(`${error.message}; status=${JSON.stringify(last)}; frames=${JSON.stringify(frames)}`)
  })
  console.log(stats)
} finally { client.close() }
