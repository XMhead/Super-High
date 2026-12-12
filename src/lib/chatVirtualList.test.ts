import { createApp, h, nextTick, ref } from 'vue'
import { afterEach, expect, it, vi } from 'vitest'
import { useChatVirtualList } from './chatVirtualList'

let app: ReturnType<typeof createApp> | undefined
let host: HTMLDivElement | undefined
afterEach(() => { app?.unmount(); host?.remove(); vi.restoreAllMocks() })

it('bounds mounted rows, preserves interacted rows, and restores a native-ID anchor after prepend', async () => {
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(600)
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(800)
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const top = this.className === 'list' ? -(this.parentElement?.scrollTop ?? 0) : 0
    return { top, left: 0, bottom: top + 240, right: 800, height: 240, width: 800, x: 0, y: top, toJSON() {} }
  })
  const turns = ref(Array.from({ length: 240 }, (_, index) => ({ id: `t${index}` })))
  const scroller = ref<HTMLElement | null>(null)
  let virtual!: ReturnType<typeof useChatVirtualList<{ id: string }>>
  host = document.createElement('div'); document.body.append(host)
  app = createApp({ setup() {
    virtual = useChatVirtualList(turns, scroller, () => false)
    return () => h('div', { ref: scroller }, [h('div', { ref: virtual.list, class: 'list', onClick: virtual.pin }, virtual.rows.value.map(row =>
      row.turn ? h('article', { key: row.key, 'data-turn-id': row.turn.id }, row.turn.id) : h('div', { key: row.key, style: { height: `${row.space}px` } })))])
  } }); app.mount(host)
  await nextTick()
  expect(host.querySelectorAll('article').length).toBeLessThan(15)
  scroller.value!.scrollTop = 240 * 100 + 20
  virtual.updateViewport(); await nextTick()
  const interacted = host.querySelector<HTMLElement>('[data-turn-id="t100"]')!
  expect(interacted).not.toBeNull(); interacted.click()
  const anchor = virtual.captureAnchor()
  turns.value = [...Array.from({ length: 20 }, (_, index) => ({ id: `older${index}` })), ...turns.value]
  await nextTick(); virtual.restoreAnchor(anchor); await nextTick()
  expect(scroller.value!.scrollTop).toBe(240 * 120 + 20)
  scroller.value!.scrollTop = 240 * 200
  virtual.updateViewport(); await nextTick()
  expect(host.querySelector('[data-turn-id="t100"]')).toBe(interacted)
  expect(host.querySelectorAll('article').length).toBeLessThan(20)
  await virtual.ensureVisible('t2')
  expect(host.querySelector('[data-turn-id="t2"]')).not.toBeNull()
})
