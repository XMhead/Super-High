import { afterEach, describe, expect, it } from 'vitest'
import './previewTabNavigation.js'

afterEach(() => {
  document.body.replaceChildren()
  window.getSelection()?.removeAllRanges()
})

function direction(target: Element, key = 'd', init: KeyboardEventInit = {}) {
  let result = 0
  const read = (event: KeyboardEvent) => { result = superhighPreviewTabDirection(event) }
  window.addEventListener('keydown', read, { once: true })
  target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, composed: true, cancelable: true, ...init }))
  return result
}

describe('preview file tab navigation', () => {
  it('accepts reading keys in preview content and ignores other keys', () => {
    expect(direction(document.body, 'a')).toBe(-1)
    expect(direction(document.body, 'ArrowLeft')).toBe(-1)
    expect(direction(document.body, 'D')).toBe(1)
    expect(direction(document.body, 'ArrowRight')).toBe(1)
    expect(direction(document.body, ' ')).toBe(0)
  })

  it('preserves input, media controls and explicitly opted out surfaces', () => {
    document.body.innerHTML = '<input><button><span>action</span></button><video controls></video><div role="slider"></div><div data-preview-tab-navigation="off"><canvas></canvas></div>'
    for (const target of document.body.querySelectorAll('input, span, video, [role="slider"], canvas')) {
      expect(direction(target), target.outerHTML).toBe(0)
    }
  })

  it('finds editable controls through a shadow boundary', () => {
    const host = document.createElement('section')
    document.body.append(host)
    const shadow = host.attachShadow({ mode: 'open' })
    shadow.innerHTML = '<input>'
    expect(direction(shadow.querySelector('input')!)).toBe(0)
  })

  it('preserves modifiers, composition and page-owned keys', () => {
    for (const flag of ['ctrlKey', 'altKey', 'shiftKey', 'metaKey', 'isComposing']) {
      expect(direction(document.body, 'd', { [flag]: true })).toBe(0)
    }
    document.body.addEventListener('keydown', event => event.preventDefault(), { once: true })
    expect(direction(document.body)).toBe(0)
  })

  it('does not navigate away from a nonempty text selection', () => {
    document.body.textContent = 'Keep this selection'
    const range = document.createRange()
    range.selectNodeContents(document.body)
    window.getSelection()!.addRange(range)
    expect(direction(document.body)).toBe(0)
  })
})
