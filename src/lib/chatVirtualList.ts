import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch, type Ref } from 'vue'

/** Variable-height chat rows; measurements and anchors are keyed by native turn ID. */
export function useChatVirtualList<T extends { id: string }>(turns: Ref<T[]>, scroller: Ref<HTMLElement | null>, followBottom: () => boolean) {
  const list = ref<HTMLElement | null>(null)
  const viewport = ref({ top: 0, height: 0, width: 0 })
  const measured = new Map<string, number>()
  const pinned = new Set<string>()
  const revision = ref(0)
  const forced = ref('')
  let observer: ResizeObserver | undefined
  let frame: number | undefined
  let disposed = false
  let observed = new Set<Element>()
  const offsets = computed(() => {
    void revision.value
    const values = [0]
    for (const turn of turns.value) values.push(values.at(-1)! + (measured.get(turn.id) ?? 240))
    return values
  })
  const enabled = computed(() => turns.value.length > 60 && viewport.value.height > 0 && viewport.value.width > 0)
  function listTop() {
    const el = scroller.value
    return el && list.value ? list.value.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop : 0
  }
  function indexAt(top: number) {
    let low = 0, high = turns.value.length
    while (low < high) {
      const middle = (low + high) >>> 1
      if (offsets.value[middle + 1]! <= top) low = middle + 1
      else high = middle
    }
    return Math.min(low, Math.max(0, turns.value.length - 1))
  }
  const rows = computed(() => {
    void revision.value
    const first = enabled.value ? indexAt(Math.max(0, viewport.value.top - 700)) : 0
    const last = enabled.value ? indexAt(viewport.value.top + viewport.value.height + 700) : turns.value.length - 1
    const result: Array<{ key: string; turn?: T; space: number }> = []
    let end = 0
    for (let index = 0; index < turns.value.length; index++) {
      const turn = turns.value[index]!
      if (index < first || index > last) {
        if (!pinned.has(turn.id) && turn.id !== forced.value) continue
      }
      const space = offsets.value[index]! - end
      if (space) result.push({ key: `space:${turn.id}`, space })
      result.push({ key: turn.id, turn, space: 0 })
      end = offsets.value[index + 1]!
    }
    const space = offsets.value.at(-1)! - end
    if (space) result.push({ key: 'space:end', space })
    return result
  })
  function captureAnchor() {
    const el = scroller.value
    if (!enabled.value || !el || !turns.value.length) return null
    const index = indexAt(el.scrollTop - listTop())
    return { id: turns.value[index]!.id, offset: el.scrollTop - listTop() - offsets.value[index]! }
  }
  function restoreAnchor(anchor: ReturnType<typeof captureAnchor>) {
    if (!anchor || !scroller.value) return
    const index = turns.value.findIndex(turn => turn.id === anchor.id)
    if (index >= 0) scroller.value.scrollTop = listTop() + offsets.value[index]! + anchor.offset
    updateViewport()
  }
  function updateViewport() {
    const el = scroller.value
    if (!el) return
    if (viewport.value.width && el.clientWidth && Math.abs(viewport.value.width - el.clientWidth) > 1) {
      measured.clear(); revision.value++
    }
    viewport.value = { top: el.scrollTop - listTop(), height: el.clientHeight, width: el.clientWidth }
  }
  function pin(event: Event) {
    const id = (event.target as Element | null)?.closest<HTMLElement>('[data-turn-id]')?.dataset.turnId
    // Preserve local tool disclosure/full-content state after the reader interacts with it.
    if (id) pinned.add(id)
  }
  async function ensureVisible(id: string) {
    forced.value = id
    await nextTick()
    syncObserved()
  }
  function syncObserved() {
    if (disposed) return
    const elements = new Set<Element>(list.value?.querySelectorAll('[data-turn-id]') ?? [])
    for (const element of observed) if (!elements.has(element)) observer?.unobserve(element)
    for (const element of elements) if (!observed.has(element)) observer?.observe(element)
    observed = elements
  }
  function reset() {
    measured.clear(); pinned.clear(); forced.value = ''; revision.value++
    void nextTick(updateViewport)
  }
  watch(rows, () => { void nextTick(syncObserved) }, { flush: 'post' })
  onMounted(() => {
    updateViewport()
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(entries => {
        const anchor = followBottom() ? null : captureAnchor()
        let changed = false
        for (const entry of entries ?? []) {
          const element = entry.target as HTMLElement
          const id = element.dataset.turnId
          if (!id) continue
          const height = element.getBoundingClientRect().height
          if (height > 0 && Math.abs((measured.get(id) ?? 240) - height) > 0.5) { measured.set(id, height); changed = true }
        }
        if (changed) {
          revision.value++
          void nextTick(() => { if (!disposed) restoreAnchor(anchor) })
        }
        if (frame === undefined) frame = requestAnimationFrame(() => { frame = undefined; updateViewport() })
      })
      if (scroller.value) observer.observe(scroller.value)
      syncObserved()
    }
  })
  onBeforeUnmount(() => { disposed = true; observer?.disconnect(); if (frame !== undefined) cancelAnimationFrame(frame) })
  return { list, rows, updateViewport, captureAnchor, restoreAnchor, ensureVisible, pin, reset }
}
