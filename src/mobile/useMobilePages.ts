import { ref, watch } from 'vue'

type Page = 'sessions' | 'chat' | 'code'
const pages: Page[] = ['sessions', 'chat', 'code']

export function useMobilePages(blocked: () => boolean) {
  const page = ref<Page>('chat')
  const offset = ref(0)
  let start: { x: number; y: number; at: number; element: Element } | undefined
  function reset() {
    start = undefined
    offset.value = 0
  }
  watch(page, () => {
    reset()
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
  }, { flush: 'sync' })

  function onStart(event: TouchEvent) {
    reset()
    const el = event.target
    if (blocked() || event.touches.length !== 1 || !(el instanceof Element)
      || el.closest('input, textarea, select, video, dialog, [contenteditable=true], .mobile-terminal, .mobile-media-image')
      || window.getSelection?.()?.type === 'Range') return
    const touch = event.touches[0]
    start = { x: touch.clientX, y: touch.clientY, at: event.timeStamp, element: el }
  }

  function onMove(event: TouchEvent) {
    if (!start || event.touches.length !== 1 || blocked()) return reset()
    const dx = event.touches[0].clientX - start.x
    const dy = event.touches[0].clientY - start.y
    if (!offset.value) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) < 8) return
      if (Math.abs(dx) < Math.abs(dy) * 1.35) return reset()
      // Preserve horizontal text, table and code scrolling until the relevant edge.
      let el: Element | null = start.element
      while (el && !el.classList.contains('mobile-pages')) {
        if (el.scrollWidth > el.clientWidth + 1 && /auto|scroll/.test(getComputedStyle(el).overflowX)
          && (dx > 0 ? el.scrollLeft > 1 : el.scrollLeft + el.clientWidth < el.scrollWidth - 1)) return reset()
        el = el.parentElement
      }
    }
    if (event.cancelable) event.preventDefault()
    const width = (event.currentTarget as HTMLElement).clientWidth || window.innerWidth
    const drawer = Math.min(width * .83, 420)
    const min = page.value === 'code' ? 0 : page.value === 'chat' ? -width : -drawer
    const max = page.value === 'sessions' ? 0 : page.value === 'chat' ? drawer : width
    offset.value = Math.max(min, Math.min(max, dx))
  }

  function onEnd(event: TouchEvent) {
    const dx = offset.value
    if (start && dx && !blocked() && (Math.abs(dx) >= 64 || (Math.abs(dx) >= 28 && event.timeStamp - start.at < 230))) {
      page.value = pages[pages.indexOf(page.value) - Math.sign(dx)]
    }
    reset()
  }

  return { page, offset, gestures: { touchstart: onStart, touchmove: onMove, touchend: onEnd, touchcancel: reset } }
}
