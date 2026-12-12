// Shared by rendered Markdown and the sandboxed HTML document.
export const MOBILE_TABLE_ACTION = 'superhigh:mobile-table-action'

export function installMobileTableControls(root, onAction, wrap = false) {
  const doc = root.ownerDocument || root
  const controls = new WeakMap()
  const headingSelector = 'h1, h2, h3, h4, h5, h6'
  const cellText = element => (element.innerText ?? element.textContent ?? '').trim()

  function titleFor(table) {
    const labelledBy = table.getAttribute('aria-labelledby')?.split(/\s+/)
      .map(id => doc.getElementById(id)?.textContent ?? '').join(' ').trim()
    const label = table.caption?.textContent?.trim() || labelledBy || table.getAttribute('aria-label')?.trim()
    if (label) return label
    const scope = table.closest('.mobile-chat-turn, .mobile-markdown-rendered, section, article, main') || doc.body
    for (let node = table; node && node !== scope; node = node.parentElement) {
      for (let previous = node.previousElementSibling; previous; previous = previous.previousElementSibling) {
        if (previous.matches(headingSelector)) return cellText(previous)
        const heading = Array.from(previous.querySelectorAll(headingSelector)).at(-1)
        if (heading) return cellText(heading)
      }
    }
    return '表格'
  }

  function addControls(table) {
    if (controls.get(table)?.isConnected || table.parentElement?.closest('table') ||
      table.matches('[role="presentation"], [role="none"], [hidden]')) return
    const toolbar = doc.createElement('div')
    toolbar.className = 'mobile-table-toolbar'
    const title = doc.createElement('span')
    title.className = 'mobile-table-title'
    title.textContent = titleFor(table)
    toolbar.append(title)
    for (const [action, label] of [['copy', '复制表格'], ['expand', '全屏查看表格']]) {
      const button = doc.createElement('button')
      button.type = 'button'
      button.className = 'mobile-table-button'
      button.textContent = action === 'copy' ? '复制' : '全屏'
      button.setAttribute('aria-label', label)
      button.addEventListener('click', () => {
        onAction(action, {
          title: titleFor(table),
          rows: Array.from(table.rows, row => ({
            header: row.parentElement?.tagName === 'THEAD',
            cells: Array.from(row.cells, cell => ({
              text: cellText(cell),
              header: cell.tagName === 'TH',
              colSpan: cell.colSpan,
              rowSpan: cell.rowSpan,
            })),
          })),
        })
      })
      toolbar.append(button)
    }
    controls.set(table, toolbar)
    if (!wrap) {
      table.before(toolbar)
      return
    }
    const container = doc.createElement('div')
    container.className = 'mobile-table'
    const scroll = doc.createElement('div')
    scroll.className = 'mobile-table-scroll'
    scroll.tabIndex = 0
    scroll.setAttribute('aria-label', title.textContent)
    table.before(container)
    scroll.append(table)
    container.append(toolbar, scroll)
  }

  root.querySelectorAll('table').forEach(addControls)
  if (wrap) return
  const observer = new MutationObserver(entries => {
    for (const { addedNodes, removedNodes } of entries) {
      for (const node of removedNodes) {
        if (node.tagName === 'TABLE') {
          const toolbar = controls.get(node)
          if (toolbar?.nextElementSibling !== node) toolbar?.remove()
        }
      }
      for (const node of addedNodes) {
        if (node.tagName === 'TABLE') addControls(node)
        node.querySelectorAll?.('table').forEach(addControls)
      }
    }
  })
  observer.observe(root, { childList: true, subtree: true })
}
