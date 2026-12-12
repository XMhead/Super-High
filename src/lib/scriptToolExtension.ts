import { renderMarkdown } from './markdown'
import { findScriptToolFileReferences, resolveScriptToolWorkspaceFile } from './scriptToolOutput'
import type { ScriptToolDescriptor, ScriptToolRunResponse } from '@/types'

export type Progress = (event: { stream: 'stdout' | 'stderr'; chunk: string }) => void
interface Services {
  workspace: string
  run(values: Record<string, string>, progress?: Progress): Promise<ScriptToolRunResponse>
  copy(text: string): Promise<void>
  notify(message: string, level?: 'error' | 'info'): void
  openFile(path: string, lineNumber?: number, column?: number): void | Promise<void>
}

function scriptOutputText(output: ScriptToolRunResponse | string): string {
  if (typeof output === 'string') return output
  return [output.stdout, output.stderr].filter(Boolean).join('\n\n')
}

function linkifyWorkspaceFiles(container: HTMLElement, rootPath: string) {
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT)
  const textNodes: Text[] = []
  for (let node = walker.nextNode(); node; node = walker.nextNode()) textNodes.push(node as Text)

  for (const textNode of textNodes) {
    if (textNode.parentElement?.closest('a, script, style')) continue
    const references = findScriptToolFileReferences(textNode.data)
      .filter((reference) => resolveScriptToolWorkspaceFile(rootPath, reference.filePath))
    if (!references.length) continue

    const fragment = document.createDocumentFragment()
    let cursor = 0
    for (const reference of references) {
      fragment.append(document.createTextNode(textNode.data.slice(cursor, reference.index)))
      const link = document.createElement('a')
      link.href = '#'
      link.textContent = reference.text
      link.dataset.superhighFilePath = reference.filePath
      if (reference.lineNumber) link.dataset.superhighLineNumber = String(reference.lineNumber)
      if (reference.column) link.dataset.superhighColumn = String(reference.column)
      link.title = '在 SuperHigh 代码预览中打开'
      fragment.append(link)
      cursor = reference.index + reference.text.length
    }
    fragment.append(document.createTextNode(textNode.data.slice(cursor)))
    textNode.replaceWith(fragment)
  }
}

function renderScriptToolOutput(target: HTMLElement, output: ScriptToolRunResponse | string, services: Services, bound: WeakSet<HTMLElement>) {
  const text = scriptOutputText(output) || '脚本没有输出内容。'
  target.classList.add('sh-markdown')
  target.innerHTML = renderMarkdown(text)
  linkifyWorkspaceFiles(target, services.workspace)
  if (bound.has(target)) return
  bound.add(target)
  target.addEventListener('click', (event) => {
    const link = (event.target as HTMLElement | null)?.closest<HTMLAnchorElement>('a[data-superhigh-file-path]')
    if (!link) return
    event.preventDefault()
    const path = resolveScriptToolWorkspaceFile(services.workspace, link.dataset.superhighFilePath ?? '')
    if (path) void services.openFile(path, Number(link.dataset.superhighLineNumber) || undefined, Number(link.dataset.superhighColumn) || 1)
  })
}


export function mountScriptToolExtension(host: HTMLElement, source: string, tool: ScriptToolDescriptor, services: Services, scheme: 'dark' | 'light', variables: string, fonts = '') {
  const injected = `<style>:host{display:block;min-height:100%;color:var(--color-text-primary);background:var(--color-bg-primary);font-family:var(--font-ui);font-weight:var(--font-ui-weight)}*{box-sizing:border-box}button,input,select,textarea{font:inherit}textarea,pre,code,.sh-mono{font-family:var(--font-mono);font-weight:var(--font-mono-weight)}.sh-panel{border:1px solid var(--color-border);border-radius:4px;background:var(--surface-panel)}.sh-status{padding:6px 8px;color:var(--color-text-secondary);border:1px solid var(--surface-divider-muted);border-radius:4px;background:var(--surface-panel-soft)}.sh-markdown{color:var(--color-text-primary);font-size:12px;line-height:1.6}.sh-markdown>:first-child{margin-top:0}.sh-markdown>:last-child{margin-bottom:0}.sh-markdown h1,.sh-markdown h2,.sh-markdown h3,.sh-markdown h4,.sh-markdown h5,.sh-markdown h6{margin:1.1em 0 .45em;color:var(--color-text-primary);font-weight: var(--sh-weight-emphasis);line-height:1.3}.sh-markdown h1{font-size:1.4em;padding-bottom:.28em;border-bottom:1px solid var(--surface-divider-soft)}.sh-markdown h2{font-size:1.18em;padding-bottom:.18em;border-bottom:1px solid var(--surface-divider-muted)}.sh-markdown h3{font-size:1.05em}.sh-markdown h4,.sh-markdown h5,.sh-markdown h6{font-size:1em}.sh-markdown p,.sh-markdown ul,.sh-markdown ol,.sh-markdown pre,.sh-markdown table,.sh-markdown blockquote{margin:0 0 .8em}.sh-markdown ul,.sh-markdown ol{padding-left:1.4em}.sh-markdown li{margin:.2em 0}.sh-markdown a{color:var(--color-accent-blue);text-decoration:none;cursor:pointer}.sh-markdown a:hover{text-decoration:underline}.sh-markdown :not(pre)>code{padding:.12em .35em;border:1px solid var(--color-border);border-radius:4px;background:var(--surface-panel-soft);color:var(--color-accent-purple);font-family:var(--font-mono);word-break:break-word}.sh-markdown pre{padding:9px 10px;overflow:auto;border:1px solid var(--color-border);border-radius:4px;background:var(--color-bg-primary);font-family:var(--font-mono);white-space:pre}.sh-markdown pre code{padding:0;border:0;background:transparent;color:inherit;font-size:inherit}.sh-markdown .sh-code-highlight-yaml .sh-code-token-key{color:var(--color-accent-blue);font-weight: var(--sh-weight-strong)}.sh-markdown .sh-code-highlight-yaml .sh-code-token-separator,.sh-markdown .sh-code-highlight-yaml .sh-code-token-listMarker{color:var(--color-text-muted)}.sh-markdown .sh-code-highlight-yaml .sh-code-token-string{color:var(--color-text-primary)}.sh-markdown .sh-code-highlight-yaml .sh-code-token-number{color:var(--color-accent-yellow)}.sh-markdown .sh-code-highlight-yaml .sh-code-token-literal{color:var(--color-accent-purple);font-weight: var(--sh-weight-emphasis)}.sh-markdown .sh-code-highlight-yaml .sh-code-token-comment{color:var(--color-accent-green);font-style:italic}.sh-markdown .sh-code-highlight-yaml .sh-code-token-value{color:var(--color-text-secondary)}.sh-markdown blockquote{padding:.55em .7em;border-left:3px solid var(--surface-accent-blue-border);border-radius:0 4px 4px 0;background:var(--surface-panel-soft);color:var(--color-text-secondary)}.sh-markdown table{width:100%;border-collapse:collapse;border:1px solid var(--color-border);font-size:12px}.sh-markdown th,.sh-markdown td{padding:5px 7px;border:1px solid var(--surface-divider-soft);text-align:left;vertical-align:top}.sh-markdown th{background:var(--surface-panel-strong)}</style><style data-script-tool-theme>${fonts}:host{color-scheme:${scheme};${variables}}</style>`
  const extensionDocument = /<head(?:\s[^>]*)?>/i.test(source)
    ? source.replace(/<head(?:\s[^>]*)?>/i, (head) => `${head}${injected}`)
    : `${injected}${source}`
  const shadow = host.shadowRoot ?? host.attachShadow({ mode: 'open' })
  const page = new DOMParser().parseFromString(extensionDocument, 'text/html')
  const scripts = Array.from(page.scripts)
  const fragment = document.createDocumentFragment()

  for (const node of [...Array.from(page.head.children), ...Array.from(page.body.children)]) {
    if (node.tagName === 'SCRIPT') continue
    const copy = node.cloneNode(true) as HTMLElement
    if (copy.tagName === 'STYLE') copy.textContent = copy.textContent?.replace(/(^|[},])(\s*)body(?=\s*(?:[,{]))/g, '$1$2:host') ?? ''
    fragment.append(copy)
  }
  shadow.replaceChildren(fragment)

  const extensionDom = {
    getElementById: (id: string) => shadow.querySelector(`#${CSS.escape(id)}`),
    querySelector: shadow.querySelector.bind(shadow),
    querySelectorAll: shadow.querySelectorAll.bind(shadow),
    createElement: document.createElement.bind(document),
    addEventListener: (type: string, listener: EventListenerOrEventListenerObject, options?: AddEventListenerOptions | boolean) => {
      if (type === 'DOMContentLoaded') queueMicrotask(() => typeof listener === 'function' ? listener(new Event(type)) : listener.handleEvent(new Event(type)))
      else shadow.addEventListener(type, listener, options)
    },
  }
  const bound = new WeakSet<HTMLElement>()
  const args = (values: Record<string, unknown>) => {
    if (!values || Array.isArray(values) || typeof values !== 'object') throw new Error('脚本参数必须是键值对象。')
    return Object.fromEntries(Object.entries(values).map(([key, value]) => [key, String(value ?? '')]))
  }
  const extensionWindow = {
    superhighScriptTool: {
      context: () => ({
        id: tool.id, displayName: tool.displayName, sourcePath: tool.sourcePath, sourceAbsolutePath: tool.sourceAbsolutePath,
        scope: tool.scope ?? 'project', registryPath: tool.registryPath, basePath: tool.basePath, workspacePath: services.workspace,
      }),
      run: async (values: Record<string, unknown> = {}) => services.run(args(values)),
      runStreaming: async (values: Record<string, unknown> = {}, onProgress: Progress) => {
        if (typeof onProgress !== 'function') throw new Error('进度回调必须是函数。')
        return services.run(args(values), onProgress)
      },
      renderOutput: (target: HTMLElement, output: ScriptToolRunResponse | string) => {
        if (!(target instanceof HTMLElement)) throw new Error('renderOutput 的第一个参数必须是结果容器元素。')
        renderScriptToolOutput(target, output, services, bound)
      },
      copy: services.copy,
      notify: services.notify,
    },
    addEventListener: shadow.addEventListener.bind(shadow),
    removeEventListener: shadow.removeEventListener.bind(shadow),
  }
  for (const script of scripts) new Function('document', 'window', script.textContent ?? '')(extensionDom, extensionWindow)
}

/** Theme changes leave extension inputs, subscriptions, and in-progress results intact. */
export function updateScriptToolTheme(host: HTMLElement, scheme: 'dark' | 'light', variables: string, fonts = '') {
  const shadow = host.shadowRoot
  if (!shadow) return
  let style = shadow.querySelector<HTMLStyleElement>('style[data-script-tool-theme]')
  if (!style) {
    style = document.createElement('style')
    style.dataset.scriptToolTheme = ''
    shadow.append(style)
  }
  style.textContent = `${fonts}:host{color-scheme:${scheme};${variables}}`
}
