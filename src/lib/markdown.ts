import { Marked, Parser, Renderer } from 'marked'

import { markdownMathExtensions } from './markdownMath'
import { memoTitleColor } from './theme'
import { buildYamlColorPreviewLines } from './yamlColorPreview'

export interface MarkdownHeadingSpan {
  /** Heading text without the Markdown marker or optional closing hashes. */
  keyName: string
  /** 1-based line number. */
  lineNumber: number
  /** 0-based column where the heading text starts on its line. */
  startColumn: number
  /** 0-based column past the last heading character. */
  endColumn: number
  /** Heading depth (`1` for `#`, `6` for `######`). */
  level: number
  /** Stable id used to locate this heading in the rendered preview. */
  anchorId: string
  /** Relative depth in the navigation tree. */
  navigationDepth: number
}

// Single source of truth for Markdown rendering across the app so that the
// task-card preview and the editor preview look identical.
const marked = new Marked({
  gfm: true,
  breaks: true,
  extensions: markdownMathExtensions,
})

export interface MarkdownRenderOptions {
  headingOffset?: number
  /** Render compact content such as IUI table cells without paragraph wrappers. */
  inline?: boolean
  resolveUrl?: (url: string, kind: 'image' | 'link') => string
  /** Show raw HTML in the source as literal text instead of injecting it. */
  escapeRawHtml?: boolean
  /** Annotate rendered blocks for editor links that refer to source lines. */
  sourceLines?: boolean
}

type AnsiThemeColor =
  | { kind: 'theme'; name: string }
  | { kind: 'rgb'; value: string }

interface AnsiStyleState {
  foreground: AnsiThemeColor | null
  background: AnsiThemeColor | null
  bold: boolean
  dim: boolean
  italic: boolean
  underline: boolean
  strike: boolean
  inverse: boolean
}

function escapeAttribute(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

function isYamlLanguage(language: string | undefined): boolean {
  return language?.trim().toLowerCase() === 'yaml' || language?.trim().toLowerCase() === 'yml'
}

function isAnsiLanguage(language: string | undefined): boolean {
  const normalized = language?.trim().toLowerCase()
  return normalized === 'ansi' || normalized === 'ansi-color' || normalized === 'ansi-colors'
}

function hasAnsiSgr(text: string): boolean {
  return /(?:\x1b\[[0-9;]*m|\x9b[0-9;]*m)/.test(text)
}

function decodeAnsiEscapes(text: string): string {
  return text.replace(/\\(?:x1b|u001b|0*33|e)(?=\[)/gi, '\x1b')
}

function defaultAnsiStyle(): AnsiStyleState {
  return {
    foreground: null,
    background: null,
    bold: false,
    dim: false,
    italic: false,
    underline: false,
    strike: false,
    inverse: false,
  }
}

function ansiThemeColor(name: string): AnsiThemeColor {
  return { kind: 'theme', name }
}

function ansiIndexedColor(index: number): AnsiThemeColor {
  const names = [
    'black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white',
    'brightBlack', 'brightRed', 'brightGreen', 'brightYellow',
    'brightBlue', 'brightMagenta', 'brightCyan', 'brightWhite',
  ]
  if (index < names.length) return ansiThemeColor(names[index])
  if (index >= 232) {
    const channel = 8 + (index - 232) * 10
    return { kind: 'rgb', value: `rgb(${channel}, ${channel}, ${channel})` }
  }
  const cube = Math.max(0, index - 16)
  const levels = [0, 95, 135, 175, 215, 255]
  return {
    kind: 'rgb',
    value: `rgb(${levels[Math.floor(cube / 36)]}, ${levels[Math.floor(cube / 6) % 6]}, ${levels[cube % 6]})`,
  }
}

function ansiColor(code: number, bright: boolean): AnsiThemeColor {
  const names = ['black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white']
  return ansiThemeColor(bright ? `bright${names[code - 30][0].toUpperCase()}${names[code - 30].slice(1)}` : names[code - 30])
}

function applyAnsiSgr(sequence: string, state: AnsiStyleState): void {
  const prefixLength = sequence.startsWith('\x9b') ? 1 : 2
  const body = sequence.slice(prefixLength, -1)
  const params = body ? body.split(';').map((value) => Number(value || 0)) : [0]
  for (let index = 0; index < params.length; index += 1) {
    const code = params[index]
    if (code === 0) {
      Object.assign(state, defaultAnsiStyle())
    } else if (code === 1) state.bold = true
    else if (code === 2) state.dim = true
    else if (code === 22) { state.bold = false; state.dim = false }
    else if (code === 3) state.italic = true
    else if (code === 23) state.italic = false
    else if (code === 4) state.underline = true
    else if (code === 24) state.underline = false
    else if (code === 9) state.strike = true
    else if (code === 29) state.strike = false
    else if (code === 7) state.inverse = true
    else if (code === 27) state.inverse = false
    else if (code === 39) state.foreground = null
    else if (code === 49) state.background = null
    else if (code >= 30 && code <= 37) state.foreground = ansiColor(code, false)
    else if (code >= 90 && code <= 97) state.foreground = ansiColor(code - 60, true)
    else if (code >= 40 && code <= 47) state.background = ansiColor(code - 10, false)
    else if (code >= 100 && code <= 107) state.background = ansiColor(code - 70, true)
    else if (code === 38 || code === 48) {
      const mode = params[index + 1]
      if (mode === 5 && Number.isInteger(params[index + 2])) {
        const color = ansiIndexedColor(Math.max(0, Math.min(255, params[index + 2])))
        if (code === 38) state.foreground = color
        else state.background = color
        index += 2
      } else if (mode === 2 && params.slice(index + 2, index + 5).every(Number.isInteger)) {
        const channels = params.slice(index + 2, index + 5).map((value) => Math.max(0, Math.min(255, value)))
        const color: AnsiThemeColor = { kind: 'rgb', value: `rgb(${channels.join(', ')})` }
        if (code === 38) state.foreground = color
        else state.background = color
        index += 4
      }
    }
  }
}

function ansiColorValue(color: AnsiThemeColor): string {
  return color.kind === 'theme' ? `var(--terminal-ansi-${color.name})` : color.value
}

function ansiStyleAttribute(state: AnsiStyleState): string {
  let foreground = state.foreground
  let background = state.background
  if (state.inverse) [foreground, background] = [background, foreground]
  const styles: string[] = []
  if (foreground) styles.push(`color:${ansiColorValue(foreground)}`)
  if (background) styles.push(`background-color:${ansiColorValue(background)}`)
  if (state.bold) styles.push('font-weight:var(--sh-weight-strong)')
  if (state.dim) styles.push('opacity:.7')
  if (state.italic) styles.push('font-style:italic')
  if (state.underline || state.strike) styles.push(`text-decoration:${[state.underline && 'underline', state.strike && 'line-through'].filter(Boolean).join(' ')}`)
  return styles.join(';')
}

function renderAnsiText(text: string, state = defaultAnsiStyle(), encode = true): string {
  const source = decodeAnsiEscapes(text)
  const sequencePattern = /\x1b\[[0-?]*[ -/]*[@-~]|\x9b[0-?]*[ -/]*[@-~]/g
  const chunks: string[] = []
  let cursor = 0
  for (const match of source.matchAll(sequencePattern)) {
    const start = match.index ?? 0
    if (start > cursor) {
      const value = encode ? escapeHtml(source.slice(cursor, start)) : source.slice(cursor, start)
      const style = ansiStyleAttribute(state)
      chunks.push(style ? `<span style="${escapeAttribute(style)}">${value}</span>` : value)
    }
    const sequence = match[0]
    if (sequence.endsWith('m')) applyAnsiSgr(sequence, state)
    cursor = start + sequence.length
  }
  const trailing = encode ? escapeHtml(source.slice(cursor)) : source.slice(cursor)
  const trailingStyle = ansiStyleAttribute(state)
  chunks.push(trailingStyle ? `<span style="${escapeAttribute(trailingStyle)}">${trailing}</span>` : trailing)
  return chunks.join('')
}

function renderAnsiCode(text: string, language: string): string {
  return `<pre class="sh-ansi-preview"><code class="language-${escapeAttribute(language)} sh-code-highlight sh-code-highlight-ansi">${renderAnsiText(text)}</code></pre>\n`
}

/** Render apply_patch text embedded in tool calls, including previews cut off before End Patch. */
export function renderApplyPatchCode(content: string): string | null {
  if (!/\*\*\* Begin Patch[ \t]*$/m.test(content)) return null

  let inPatch = false
  let inFile = false
  const lines = content.split('\n').map(line => {
    if (!inPatch && line.trimEnd().endsWith('*** Begin Patch')) {
      inPatch = true
      inFile = false
    } else if (line.startsWith('*** End Patch')) {
      inPatch = false
    } else if (inPatch && line.startsWith('*** ') && !line.startsWith('*** Move to: ')) {
      inFile = /^\*\*\* (?:Add|Update) File: /.test(line)
    }

    const escaped = escapeHtml(line)
    if (inPatch && inFile) {
      if (line.startsWith('+')) return `<span class="sh-patch-added">${escaped}</span>`
      if (line.startsWith('-')) return `<span class="sh-patch-removed">${escaped}</span>`
    }
    return escaped
  })
  return `<pre><code class="sh-apply-patch">${lines.join('\n')}\n</code></pre>\n`
}

/** Shared fenced-code rendering, also used by IUI Code/Ansi components. */
export function renderCodeBlock(content: string, language = ''): string {
  const normalized = language.trim().split(/\s+/)[0].toLowerCase()
  if (isAnsiLanguage(normalized) || hasAnsiSgr(decodeAnsiEscapes(content))) return renderAnsiCode(content, normalized || 'ansi')
  if (isYamlLanguage(normalized)) return renderYamlCode(content, normalized)
  const className = normalized ? ` class="language-${escapeAttribute(normalized)}"` : ''
  return `<pre><code${className}>${escapeHtml(content)}\n</code></pre>\n`
}

/**
 * Scan Markdown headings for the editor navigation tree. A single level-one
 * heading followed by deeper headings is treated as the document title, so
 * the next heading level becomes the tree root (for example CHANGELOG.md).
 * Fenced code blocks are ignored so examples in README files do not become
 * navigation entries.
 */
export function scanMarkdownHeadings(source: string, options: { includeDocumentTitle?: boolean } = {}): MarkdownHeadingSpan[] {
  const headings: Array<Omit<MarkdownHeadingSpan, 'navigationDepth'>> = []
  const lines = source.split(/\r?\n/)
  let fence: { marker: '`' | '~'; length: number } | null = null
  let headingOrdinal = 0

  const addHeading = (title: string, lineNumber: number, startColumn: number, level: number) => {
    const normalizedTitle = title.trim().replace(/[ \t]+#+[ \t]*$/, '').trim()
    if (!normalizedTitle) return
    const anchorId = `md-heading-${headingOrdinal}`
    headingOrdinal += 1
    headings.push({
      keyName: normalizedTitle,
      lineNumber,
      startColumn,
      endColumn: startColumn + normalizedTitle.length,
      level,
      anchorId,
    })
  }

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]
    const fenceMatch = line.match(/^ {0,3}(`{3,}|~{3,})/)
    if (fenceMatch) {
      const marker = fenceMatch[1][0] as '`' | '~'
      if (!fence) fence = { marker, length: fenceMatch[1].length }
      else if (fence.marker === marker && fenceMatch[1].length >= fence.length) fence = null
      continue
    }
    if (fence) continue

    const match = line.match(/^( {0,3})(#{1,6})([ \t]+|$)(.*)$/)
    if (match) {
      addHeading(match[4], index + 1, match[1].length + match[2].length + match[3].length, match[2].length)
      continue
    }

    const setext = line.match(/^ {0,3}(\S(?:.*?\S)?)\s*$/)
    const underline = lines[index + 1]?.match(/^ {0,3}(=+|-+)\s*$/)
    if (setext && underline) {
      addHeading(setext[1], index + 1, line.indexOf(setext[1]), underline[1][0] === '=' ? 1 : 2)
      index += 1
    }
  }

  const levelOneCount = headings.filter((heading) => heading.level === 1).length
  const hasDeeperHeading = headings.some((heading) => heading.level > 1)
  const hasDocumentTitle = headings[0]?.level === 1 && levelOneCount === 1 && hasDeeperHeading
  const contentHeadings = hasDocumentTitle && !options.includeDocumentTitle ? headings.filter((heading) => heading.level !== 1) : headings
  const rootLevel = contentHeadings.length ? Math.min(...contentHeadings.map((heading) => heading.level)) : 1
  return contentHeadings.map((heading) => ({
    ...heading,
    navigationDepth: Math.max(0, heading.level - rootLevel),
  }))
}

/** Keep completed top-level blocks stable while the final streaming block grows. */
export function markdownBlocks(source: string): Array<{ source: string; headingOffset: number }> {
  // References and ANSI can carry state between blocks; render those as one document.
  if (/^ {0,3}\[[^\]]+\]:/m.test(source) || /\x1b|\x9b|\\(?:x1b|u001b)/i.test(source)) return [{ source, headingOffset: 0 }]
  let headingOffset = 0
  return marked.lexer(source).map(token => {
    const block = { source: token.raw, headingOffset }
    if (token.type === 'heading') headingOffset++
    return block
  })
}

function renderYamlCode(text: string, language: string): string {
  const content = buildYamlColorPreviewLines(text).map((line) => line.segments.map((segment) => {
    const value = escapeHtml(segment.text)
    if (segment.kind === 'indent') return value
    const color = segment.color ? ` style="color:${escapeAttribute(segment.color)}"` : ''
    return `<span class="sh-code-token sh-code-token-${segment.kind}"${color}>${value}</span>`
  }).join('')).join('\n')
  return `<pre><code class="language-${escapeAttribute(language)} sh-code-highlight sh-code-highlight-yaml">${content}</code></pre>\n`
}

/** Resolve source headings, GitHub-style slugs (including duplicates), and our rendered ids. */
export function findMarkdownHeading(source: string, fragment: string): MarkdownHeadingSpan | undefined {
  let anchor = fragment.replace(/^#/, '')
  try { anchor = decodeURIComponent(anchor) } catch { /* Keep the literal fragment. */ }
  anchor = anchor.replace(/^user-content-/, '').toLowerCase()
  const duplicates = new Map<string, number>()
  return scanMarkdownHeadings(source, { includeDocumentTitle: true }).find(heading => {
    const plain = heading.keyName.replace(/!?(?:\[([^\]]+)\])\([^)]*\)/g, '$1').replace(/<[^>]+>/g, '').replace(/[*`~]/g, '')
    const slug = plain.toLowerCase().replace(/[^\p{L}\p{N}\p{M}_\-\s]/gu, '').replace(/\s/g, '-')
    const count = duplicates.get(slug) ?? 0
    duplicates.set(slug, count + 1)
    return [heading.anchorId, heading.keyName.toLowerCase(), count ? `${slug}-${count}` : slug].includes(anchor)
  })
}

export function* markdownSourceBlocks(source: string, parserOptions = marked.defaults) {
  const input = source.replace(/\r\n?/g, '\n')
  let offset = 0
  let line = 1
  for (const token of marked.lexer(input, parserOptions)) {
    // Definitions can consume source without producing a block token.
    const start = input.indexOf(token.raw, offset)
    const blockStart = start < 0 ? offset : start
    const lineNumber = line + (input.slice(offset, blockStart).match(/\n/g)?.length ?? 0)
    offset = Math.min(input.length, blockStart + token.raw.length)
    line = lineNumber + (input.slice(blockStart, offset).match(/\n/g)?.length ?? 0)
    yield { token, lineNumber }
  }
}

export function renderMarkdown(source: string | null | undefined, options: MarkdownRenderOptions = {}): string {
  const renderer = new Renderer()
  if (hasAnsiSgr(decodeAnsiEscapes(source ?? ''))) {
    const state = defaultAnsiStyle()
    const plainText = renderer.text.bind(renderer)
    renderer.text = token => 'tokens' in token && token.tokens
      ? renderer.parser.parseInline(token.tokens) : renderAnsiText(plainText(token), state, false)
    renderer.codespan = token => `<code>${renderAnsiText(escapeHtml(token.text), state, false)}</code>`
  }
  let headingOrdinal = options.headingOffset ?? 0
  renderer.heading = (token) => {
    const anchorId = `md-heading-${headingOrdinal}`
    headingOrdinal += 1
    const content = renderer.parser.parseInline(token.tokens)
    // 与“YAML 键值 RGBA 标题配色”共用同一套色板：按标题文字取稳定颜色，
    // 是否显示由根元素的 data-md-heading-colors 控制，关闭时回退主题文字色。
    const color = memoTitleColor(`md-heading:${token.text.trim()}`)
    return `<h${token.depth} id="${escapeAttribute(anchorId)}" data-md-heading-id="${escapeAttribute(anchorId)}" class="md-codex-heading" style="--md-codex-heading-color:${escapeAttribute(color)}">${content}</h${token.depth}>\n`
  }
  renderer.code = (token) => renderCodeBlock(token.text, token.lang)
  if (options.escapeRawHtml) renderer.html = (token) => escapeHtml(token.text)

  if (options.resolveUrl) {
    const resolveUrl = options.resolveUrl
    renderer.image = (token) => {
      const href = resolveUrl(token.href, 'image')
      const title = token.title ? ` title="${escapeAttribute(token.title)}"` : ''
      const alt = token.text ? ` alt="${escapeAttribute(token.text)}"` : ' alt=""'
      return `<img src="${escapeAttribute(href)}"${alt}${title}>`
    }
    renderer.link = (token) => {
      const href = resolveUrl(token.href, 'link')
      const title = token.title ? ` title="${escapeAttribute(token.title)}"` : ''
      return `<a href="${escapeAttribute(href)}"${title}>${renderer.parser.parseInline(token.tokens)}</a>`
    }
  }

  if (options.inline) return marked.parseInline(source ?? '', { async: false, renderer })
  if (!options.sourceLines) return marked.parse(source ?? '', { async: false, renderer })

  const parserOptions = { ...marked.defaults, renderer }
  const parser = new Parser(parserOptions)
  return Array.from(markdownSourceBlocks(source ?? '', parserOptions), ({ token, lineNumber }) => {
    return parser.parse([token]).replace(/^(\s*<[a-z][\w:-]*)(?=[\s/>])/i, '$1 data-md-source-line="' + lineNumber + '"')
  }).join('')
}
