import { connectPreview, waitFor } from './gpui-webview-client.mjs'

const [port, kind, percent] = process.argv.slice(2)
if (!['html', 'plugin'].includes(kind) || !['100', '250'].includes(percent)) throw new Error('Expected debug port, html/plugin, and 100/250')
const client = await connectPreview(Number(port))
try {
  const marker = kind === 'html' ? '#navigation-fixture' : '#scroll-plugin-fixture'
  const frame = await client.findFrame(`Boolean(document.querySelector(${JSON.stringify(marker)}))`)
  await client.evaluate(frame, `(() => {
    const marker = document.querySelector(${JSON.stringify(marker)})
    let box = marker.querySelector('#fixture-scroll-box')
    if (!box) {
      box = Object.assign(document.createElement('div'), { id: 'fixture-scroll-box' })
      box.style.cssText = 'position:fixed;top:48px;left:12px;width:150px;height:120px;overflow:auto;background:white;z-index:9999'
      const content = document.createElement('div')
      content.style.cssText = 'width:1200px;height:1200px'
      box.append(content)
      marker.append(box)
    }
    box.scrollTo(0,0)
  })()`)
  const sample = await waitFor(async () => {
    const sample = await client.evaluate(frame, `(() => {
      const box = document.querySelector('#fixture-scroll-box')
      box.scrollTo(0,0)
      const event=new WheelEvent('wheel',{deltaX:4.4,deltaY:7.6,bubbles:true,cancelable:true})
      box.firstElementChild.dispatchEvent(event)
      return { x: box.scrollLeft, y: box.scrollTop, prevented: event.defaultPrevented }
    })()`)
    if (percent === '100' && !sample.prevented && !sample.x && !sample.y) return sample
    if (percent === '250' && sample.prevented && Math.abs(sample.x - 11) <= 1 && Math.abs(sample.y - 19) <= 1) return sample
    return null
  }, `${kind}: WebView did not apply the ${percent}% setting to precision wheel events`)
  if (percent === '100' && kind === 'html') {
    const point = await client.evaluate(frame, `(() => { const box=document.querySelector('#fixture-scroll-box').getBoundingClientRect(); return { x: box.left+25, y: box.top+25 } })()`)
    await client.send('Input.dispatchMouseEvent', { ...point, type: 'mouseWheel', deltaX: 4.4, deltaY: 7.6 }, frame.sessionId)
    await waitFor(async () => {
      const native = await client.evaluate(frame, `(() => { const box=document.querySelector('#fixture-scroll-box'); return { x:box.scrollLeft,y:box.scrollTop } })()`)
      if (Math.abs(native.x-4.4)<=1 && Math.abs(native.y-7.6)<=1) return native
      return null
    }, 'HTML: trusted CDP wheel did not scroll at the browser baseline')
  }
  console.log(JSON.stringify({ kind, percent, syntheticWheel: sample }))
} finally {
  client.close()
}
