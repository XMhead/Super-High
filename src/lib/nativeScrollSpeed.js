// Shared by bundled previews and the native HTML initialization script.
;(() => {
  const SCROLL_SPEED_STEPS = [100, 125, 150, 175, 200, 225, 250]

  function normalizeScrollSpeed(value) {
    return typeof value === 'number' && SCROLL_SPEED_STEPS.some(step => step === value) ? value : 100
  }

  function scrollSpeedMultiplier(value) {
    return normalizeScrollSpeed(value) / 100
  }

  /** Native scroll containers only. Monaco and xterm apply the multiplier themselves. */
  function installNativeScrollSpeed(readPercent, root = document) {
    const handleWheel = (event) => {
      const multiplier = scrollSpeedMultiplier(readPercent())
      if (multiplier === 1 || event.defaultPrevented || !event.cancelable || event.ctrlKey || event.metaKey) return
      const target = event.target instanceof Element ? event.target : null
      if (!target || target.closest('.monaco-editor, .xterm, .editor-tabs-list, .document-image-stage, .file-manager-media-stage, .memo-image-stage, .image-preview-stage, .media-viewer-stage')) return
      let deltaX = event.deltaX
      let deltaY = event.deltaY
      if (event.shiftKey && !deltaX) { deltaX = deltaY; deltaY = 0 }
      const canScroll = (node, delta, horizontal) => {
        const max = horizontal ? node.scrollWidth - node.clientWidth : node.scrollHeight - node.clientHeight
        const position = horizontal ? node.scrollLeft : node.scrollTop
        return max > 0 && (delta < 0 ? position > 0 : position < max)
      }
      const findScroller = (delta, horizontal) => {
        if (!delta) return null
        for (let node = target; node; node = node.parentElement) {
          if (!(node instanceof HTMLElement)) continue
          const style = getComputedStyle(node)
          const overflow = horizontal ? style.overflowX : style.overflowY
          if (!/^(auto|scroll|overlay)$/.test(overflow)) continue
          if (canScroll(node, delta, horizontal)) return node
          if ((horizontal ? style.overscrollBehaviorX : style.overscrollBehaviorY).match(/contain|none/)) return node
        }
        const viewport = root.scrollingElement
        if (viewport instanceof HTMLElement) {
          const style = getComputedStyle(viewport)
          const overflow = horizontal ? style.overflowX : style.overflowY
          if (!/^(hidden|clip)$/.test(overflow) && canScroll(viewport, delta, horizontal)) return viewport
        }
        return null
      }
      const x = findScroller(deltaX, true)
      const y = findScroller(deltaY, false)
      if (!x && !y) return
      event.preventDefault()
      const pixels = (node, horizontal) => {
        if (event.deltaMode === WheelEvent.DOM_DELTA_PAGE) return horizontal ? node.clientWidth : node.clientHeight
        if (event.deltaMode === WheelEvent.DOM_DELTA_LINE) return parseFloat(getComputedStyle(node).lineHeight) || 16
        return 1
      }
      if (x) x.scrollLeft += deltaX * pixels(x, true) * multiplier
      if (y) y.scrollTop += deltaY * pixels(y, false) * multiplier
    }
    root.addEventListener('wheel', handleWheel, { capture: true, passive: false })
    return () => root.removeEventListener('wheel', handleWheel, true)
  }
  globalThis.superhighNativeScrollSpeed = { SCROLL_SPEED_STEPS, normalizeScrollSpeed, scrollSpeedMultiplier, installNativeScrollSpeed }
})()
