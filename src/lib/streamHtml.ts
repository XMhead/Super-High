import type { ObjectDirective } from 'vue'

// Both renderers supply complete, already rendered Markdown. Only fast-path a
// literal extension of the final paragraph. Formatting, links, tables and
// corrections always use the renderer's new HTML verbatim.
function appendParagraph(element: HTMLElement, before: string, after: string) {
  const paragraph = element.lastElementChild
  if (paragraph?.tagName !== 'P' || after.length <= before.length) return false
  const end = before.lastIndexOf('</p>')
  if (end < 0 || before.slice(end + 4).trim() || !after.startsWith(before.slice(0, end)) || !after.endsWith(before.slice(end))) return false
  const added = after.slice(end, end + after.length - before.length)
  if (/[<>&\r\n]/.test(added)) return false
  if (!paragraph.animate || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
    if (paragraph.lastChild instanceof Text) paragraph.lastChild.appendData(added)
    else paragraph.append(added)
    return true
  }
  const tail = document.createElement('span')
  tail.textContent = added
  paragraph.append(tail)
  const fade = tail.animate([{ opacity: 0.28 }, { opacity: 1 }], { duration: 165, easing: 'ease-out' })
  fade.onfinish = () => {
    const previous = tail.previousSibling
    if (previous instanceof Text) { previous.appendData(added); tail.remove() }
    else tail.replaceWith(...tail.childNodes)
  }
  return true
}

export const vStreamHtml: ObjectDirective<HTMLElement, { html: string; streaming: boolean }> = {
  beforeMount(element, { value }) { element.innerHTML = value.html },
  beforeUpdate(element, { value, oldValue }) {
    if (value.html === oldValue?.html) return
    if (value.streaming && oldValue?.streaming && appendParagraph(element, oldValue.html, value.html)) return
    element.innerHTML = value.html
  },
}
