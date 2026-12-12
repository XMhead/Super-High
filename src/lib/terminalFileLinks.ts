import { resolveWorkspaceReference } from './path'
import { fileLinkSuffix, parseLinkTarget, splitFileLinkLocation, trimLinkPunctuation, type FileLinkPosition } from './linkTargets'
import type { IBufferLine, ILink, ILinkProvider, Terminal } from '@xterm/xterm'

export interface TerminalFileLinkOptions {
  fileExists?: (path: string) => Promise<boolean> | boolean
  resolvePath?: (path: string) => Promise<TerminalPathTarget | null> | TerminalPathTarget | null
  openFile: (path: string, lineNumber?: number, position?: FileLinkPosition) => Promise<void> | void
  openUrl?: (url: string) => Promise<void> | void
  openFolder?: (path: string) => Promise<void> | void
  resolveTruncatedFile?: (link: TruncatedTerminalLink) => Promise<(() => void) | null>
  workspaceRoot?: () => string | null
}

export interface TerminalPathTarget {
  path: string
  isFile: boolean
}

export interface TerminalFilePathMatch extends FileLinkPosition {
  path: string
  text: string
  start: number
  end: number
  lineNumber?: number
}

export interface TruncatedTerminalLink {
  fragment: string
  match: TerminalFilePathMatch
  cwd: string
}

type LogicalLinePart = {
  bufferLineNumber: number
  line: IBufferLine
  start: number
  text: string
  columnOffset: number
}

type LogicalLine = {
  parts: LogicalLinePart[]
  text: string
}

type SoftPathContinuation = {
  text: string
  columnOffset: number
  hasTuiGutter: boolean
}

const absolutePathStart = /(?:[A-Za-z]:[\\/]|~[\\/]|(?:\$env:[A-Za-z_][A-Za-z0-9_]*|\$\{env:[A-Za-z_][A-Za-z0-9_]*\}|%[A-Za-z_][A-Za-z0-9_]*%)[\\/])/gi
const relativePath = /(?:^|[\s("'`[{=,:“‘（【《，。；：！？、])((?:\.[\\/])?(?:(?:[\p{L}\p{N}\p{M}_@.…·§™+-]+[\\/])+[\p{L}\p{N}\p{M}_@.…·§™+-]*|[\p{L}\p{N}\p{M}_@·§™+-]+(?:\.[\p{L}\p{N}\p{M}_-]+)+))(?=$|[\s"'`(),#\]}>;:!?”’），。；：！？、】》…])/gu
// Codex renders Markdown as "label (relative path)". Paired brackets inside
// a filename belong to the target, but a closing wrapper ends it before the next link.
const delimitedPath = /[(\["'`（【<]((?:[\p{L}\p{N}\p{M}\p{So}_@.…·§+&!~%$=, \\/-]|\([^()\r\n]*\)|\[[^\[\]\r\n]*\]|（[^（）\r\n]*）|【[^【】\r\n]*】)+)(?=$|[)\]"'`）】>:#])/gu
const pathTerminator = /["'`<>|\u001b\r\n]/
const pathWrappers: Record<string, string> = { '(': ')', '（': '）', '[': ']', '【': '】' }
const toolDetailsRow = /^\s*[+−-]\s+(?:Show|Hide) details\s*$/
export const terminalCommandSummary = /^\s*(?:[•●⏺⎿└›▸▾▶▼]\s*)?(?:\d+\s+tool calls?\s*[·•]\s*)?(?:Ran|Running)\s+\S/
export const terminalLinkEllipsis = /…|\.{3}/
const imagePathEntryRow = /^\s*(?:[•●⏺⎿└›]\s*)?(?:Viewed image(?:\s|$)|图片\d*路径\s*[:：])/i
// Diff rows rendered by CLI edit tools: "  471 -  code", "  ⎿  600", "│ 12 +code".
const diffRow = /^(\s*(?:[⎿└│]\s*)?)(\d{1,6})(?=$|\s)/
// Claude Code: "● Update(src/a.ts)"; Codex: "• Edited src/a.ts (+2 -1)".
const diffHeader = /^\s*[●⏺•]\s*(?:(?:Update|Edit|MultiEdit|Write|Create)\((.+)\)\s*$|(?:Edited|Added|Updated|Created)\s+(.+?)(?:\s+\(\+\d+\s+-\d+\))?\s*$)/
const diffHeaderSearchRows = 300

export function registerTerminalFileLinks(terminal: Terminal, options: TerminalFileLinkOptions) {
  let gesture: { x: number; y: number; activated: boolean } | undefined
  let disposed = false
  const provider = createTerminalFileLinkProvider(terminal, {
    ...options,
    openUrl(url) {
      if (gesture) gesture.activated = true
      return options.openUrl?.(url)
    },
    openFile(...args) {
      if (gesture) gesture.activated = true
      return options.openFile(...args)
    },
    openFolder(path) {
      if (gesture) gesture.activated = true
      return options.openFolder?.(path)
    },
    resolveTruncatedFile: options.resolveTruncatedFile && (async (link) => {
      const open = await options.resolveTruncatedFile?.(link)
      return open ? () => {
        if (gesture) gesture.activated = true
        open()
      } : null
    }),
  })
  const registration = terminal.registerLinkProvider(provider)
  const element = terminal.element
  const onMouseDown = (event: MouseEvent) => {
    gesture = event.button === 0 ? { x: event.clientX, y: event.clientY, activated: false } : undefined
  }
  // xterm requires a resolved hover link at mouse-down. A quick first click can
  // precede the filesystem reply; resolve that click too, without opening twice.
  const onClick = (event: MouseEvent) => {
    const click = gesture
    if (!click || click.activated || event.button !== 0 || event.detail > 1 || terminal.hasSelection()
      || Math.hypot(event.clientX - click.x, event.clientY - click.y) > 3) return
    const screen = element?.querySelector('.xterm-screen')
    const rect = screen?.getBoundingClientRect()
    if (!rect?.width || !rect.height) return
    const x = Math.floor((event.clientX - rect.left) * terminal.cols / rect.width) + 1
    const row = Math.floor((event.clientY - rect.top) * terminal.rows / rect.height) + 1
    if (x < 1 || x > terminal.cols || row < 1 || row > terminal.rows) return
    const y = terminal.buffer.active.viewportY + row
    provider.provideLinks(y, (links) => {
      if (disposed || gesture !== click || click.activated) return
      const link = links?.find(({ range }) => y >= range.start.y && y <= range.end.y
        && (y !== range.start.y || x >= range.start.x)
        && (y !== range.end.y || x <= range.end.x))
      link?.activate(event, link.text)
    })
  }
  element?.addEventListener('mousedown', onMouseDown, true)
  element?.addEventListener('click', onClick)
  return {
    markActivated() {
      if (gesture) gesture.activated = true
    },
    dispose() {
      disposed = true
      registration.dispose()
      element?.removeEventListener('mousedown', onMouseDown, true)
      element?.removeEventListener('click', onClick)
    },
  }
}

export function createTerminalFileLinkProvider(terminal: Terminal, options: TerminalFileLinkOptions): ILinkProvider {
  const pathExistence = new Map<string, Promise<TerminalPathTarget | null>>()

  const resolvePath = (path: string) => {
    const key = path.toLowerCase()
    const existing = pathExistence.get(key)
    if (existing) return existing
    const check = options.resolvePath
      ? Promise.resolve(options.resolvePath(path)).catch(() => null)
      : Promise.resolve(options.fileExists?.(path)).then((isFile) => isFile ? { path, isFile: true } : null).catch(() => null)
    pathExistence.set(key, check)
    void check.then((target) => {
      if (!target) pathExistence.delete(key)
    })
    return check
  }

  return {
    provideLinks(bufferLineNumber, callback) {
      const cwd = options.workspaceRoot?.() ?? ''
      const line = readLogicalLine(terminal, bufferLineNumber)
      if (!line) {
        callback(undefined)
        return
      }
      const logicalLines = [
        readSoftWrappedPathLine(terminal, bufferLineNumber, cwd),
        readSoftWrappedPathLine(terminal, bufferLineNumber, cwd, true),
        line,
      ].filter((line): line is LogicalLine => line !== null)

      const matches = logicalLines.flatMap((logicalLine) =>
        findTerminalFilePathMatches(logicalLine.text, cwd).map((match) => {
          const omitted = options.resolveTruncatedFile && extendTruncatedMatch(logicalLine.text, match)
          return { logicalLine, match: omitted || match, fragment: omitted ? omitted.text : null }
        }).filter(({ match }) => pathTouchesBufferLine(logicalLine, match, bufferLineNumber)))
      const diffLine = findDiffLineNumberMatch(terminal, bufferLineNumber, cwd)
      if (diffLine) matches.push({
        ...diffLine,
        fragment: options.resolveTruncatedFile && terminalLinkEllipsis.test(diffLine.headerPath) ? diffLine.headerPath : null,
      })
      if (!matches.length) {
        callback(undefined)
        return
      }

      // Plain, verified links take priority over a longer display fragment.
      matches.sort((left, right) => Number(!!left.fragment) - Number(!!right.fragment))
      const recoveries = new Map<string, Promise<(() => void) | null>>()
      void Promise.all(matches.map(async ({ logicalLine, match, fragment }) => {
        if (/^https?:\/\//i.test(match.path)) {
          return !fragment && options.openUrl ? createFileLink(terminal, logicalLine, match, { path: match.path, isFile: true }, options) : null
        }
        if (fragment && options.resolveTruncatedFile) {
          const key = JSON.stringify([fragment, match.path, match.lineNumber])
          let recovery = recoveries.get(key)
          if (!recovery) {
            recovery = options.resolveTruncatedFile({ fragment, match, cwd }).catch(() => null)
            recoveries.set(key, recovery)
          }
          const open = await recovery
          return open ? createBufferLink(terminal, logicalLine, match, open) : null
        }
        const target = await resolvePath(match.path)
        if (!target) return null
        return createFileLink(terminal, logicalLine, match, target, options)
      })).then((links) => {
        const seenRanges = new Set<string>()
        const resolved = links.filter((link): link is ILink => {
          if (!link) return false
          const key = `${link.range.start.x}:${link.range.start.y}:${link.range.end.x}:${link.range.end.y}`
          if (seenRanges.has(key)) return false
          seenRanges.add(key)
          return true
        })
        callback(resolved.length ? resolved : undefined)
      }).catch(() => callback(undefined))
    },
  }
}

function extendTruncatedMatch(line: string, match: TerminalFilePathMatch): TerminalFilePathMatch | null {
  const trailingMarker = /^(?:…|\.{3})/.exec(line.slice(match.end))?.[0] ?? ''
  const text = match.text + trailingMarker
  return terminalLinkEllipsis.test(text) ? { ...match, text, end: match.end + trailingMarker.length } : null
}

export function findTerminalFilePathMatches(text: string, workspaceRoot = ''): TerminalFilePathMatch[] {
  const urls = [...text.matchAll(/\b(?:https?:\/\/|file:\/\/\/|www\.)[^\s"'`<>|\u001b]+/gi)].map((match) => {
    const value = trimLinkPunctuation(match[0], true)
    const target = parseLinkTarget(value, workspaceRoot)
    const { path, kind: _kind, ...position } = target?.kind === 'file' ? target : { path: target?.kind === 'url' ? target.url : '', kind: 'url' }
    return { ...position, path: target?.kind === 'file' ? normalizeWindowsPath(path) : path, text: value, start: match.index!, end: match.index! + value.length }
  })
  const matches = [
    ...urls.filter((match) => match.path),
    ...findAbsoluteFilePathMatches(text, urls),
  ]
  const normalizedWorkspaceRoot = normalizeWindowsPath(workspaceRoot.trim()).replace(/\\+$/, '')
  if (!normalizedWorkspaceRoot) return completeFilePathMatches(matches, text, workspaceRoot)

  for (const match of text.matchAll(delimitedPath)) {
    const raw = match[1]!
    const candidate = trimLinkPunctuation(raw.trimEnd())
    if (/^[\s\\/]/.test(candidate) || !/(?:[\\/]|\.[\p{L}\p{N}_-]+$)/u.test(candidate)) continue
    const start = match.index! + match[0].length - raw.length
    const end = start + candidate.length
    if (matches.some((existing) => start < existing.end && end > existing.start)) continue
    matches.push({
      path: normalizeWindowsPath(resolveWorkspaceReference(normalizedWorkspaceRoot, candidate)),
      text: candidate,
      start,
      end,
    })
  }

  // Unquoted log paths may put a parenthesized suffix in the filename.
  const namedPaths = /(?:^|[\s"'`(=,:])((?:[\p{L}\p{N}\p{M}_@.…+()-]+[\\/])+[\p{L}\p{N}\p{M}_@.…+-]+(?:[ \t]+\([^\r\n"'`<>|]*?\))\.[\p{L}\p{N}_-]+)/gu
  const bareFiles = /(?:^|[\s("'`[{=,:“‘（【《，。；：！？、])((?:\.[\p{L}\p{N}_-][\p{L}\p{N}_.-]*|Dockerfile(?:\.[\w.-]+)?|LICENSE(?:\.[\w.-]+)?|Makefile|Justfile|README|NOTICE|COPYING|Gemfile|Procfile))(?=$|[\s"'`),#\]}>;:!?”’），。；：！？、】》])/giu
  for (const pattern of [namedPaths, bareFiles]) {
    for (const match of text.matchAll(pattern)) {
      const candidate = match[1]!
      const start = match.index! + match[0].length - candidate.length
      const end = start + candidate.length
      if (matches.some(existing => start < existing.end && end > existing.start)) continue
      matches.push({ path: normalizeWindowsPath(resolveWorkspaceReference(normalizedWorkspaceRoot, candidate)), text: candidate, start, end })
    }
  }

  relativePath.lastIndex = 0
  let relativeMatch: RegExpExecArray | null
  while ((relativeMatch = relativePath.exec(text))) {
    const spelling = relativeMatch[1] ?? ''
    const candidate = trimLinkPunctuation(spelling)
    if (!candidate) continue
    const start = relativeMatch.index + relativeMatch[0].length - spelling.length
    const end = start + candidate.length
    if (matches.some((match) => start < match.end && end > match.start)) continue
    matches.push({
      path: normalizeWindowsPath(resolveWorkspaceReference(normalizedWorkspaceRoot, candidate)),
      text: candidate,
      start,
      end,
    })
  }
  relativePath.lastIndex = 0

  return completeFilePathMatches(matches, text, workspaceRoot)
}

function completeFilePathMatches(matches: TerminalFilePathMatch[], text: string, workspaceRoot: string) {
  const seen = new Set<string>()
  return matches.map(match => {
    if (/^(?:https?:\/\/|file:\/\/\/|www\.)/i.test(match.text)) return match
    const suffix = trimLinkPunctuation(fileLinkSuffix.exec(text.slice(match.end))?.[0] ?? '')
    const { path, ...position } = splitFileLinkLocation(match.path + suffix)
    const lineStart = text.lastIndexOf('\n', match.start - 1) + 1
    const prefix = text.slice(lineStart, match.start)
    const diff = /^(?:\s*(?:---|\+\+\+)\s+|\s*diff --git\s+)/.test(prefix)
    const original = splitFileLinkLocation(match.text).path
    const relative = original.replace(/^[ab][\\/]/, '')
    const resolvedPath = diff && relative !== original
      ? normalizeWindowsPath(resolveWorkspaceReference(workspaceRoot, `./${relative}`)) : path
    const result = { ...match, ...position, path: resolvedPath, text: match.text + suffix, end: match.end + suffix.length }
    const key = `${result.start}:${result.end}:${result.path}`
    if (seen.has(key)) return null
    seen.add(key)
    return result
  }).filter((match): match is TerminalFilePathMatch => match !== null)
    .sort((left, right) => left.start - right.start || right.end - left.end)
}

function findAbsoluteFilePathMatches(text: string, urls: TerminalFilePathMatch[]): TerminalFilePathMatch[] {
  const matches: TerminalFilePathMatch[] = []
  const seen = new Set<string>()
  absolutePathStart.lastIndex = 0

  let startMatch: RegExpExecArray | null
  while ((startMatch = absolutePathStart.exec(text))) {
    const start = startMatch.index
    // The last letter of "https://" also looks like a drive. Do not let it
    // consume the following local links on the same row.
    const url = urls.find(url => url.end > start)
    if (url && start >= url.start) {
      absolutePathStart.lastIndex = url.end
      continue
    }
    const opener = text[start - (text[start - 1] === '/' ? 2 : 1)] ?? ''
    const closer = pathWrappers[opener]
    let depth = 0
    let rawEnd = start + startMatch[0].length
    while (rawEnd < (url?.start ?? text.length) && !pathTerminator.test(text[rawEnd]!)) {
      if (closer && text[rawEnd] === opener) depth++
      if (text[rawEnd] === closer) {
        if (!depth) break
        depth--
      }
      rawEnd++
    }
    const raw = text.slice(start, rawEnd)

    for (const candidate of pathCandidates(raw)) {
      const path = normalizeWindowsPath(candidate)
      const end = start + candidate.length
      const key = `${start}:${end}:${path.toLowerCase()}`
      if (!path || seen.has(key)) continue
      seen.add(key)
      matches.push({ path, text: candidate, start, end })
    }

    absolutePathStart.lastIndex = Math.max(rawEnd, start + startMatch[0].length)
  }

  return matches
}

// Line numbers in an edit tool's diff open the file named by the tool header.
function findDiffLineNumberMatch(terminal: Terminal, bufferLineNumber: number, workspaceRoot: string) {
  const buffer = terminal.buffer.active
  const line = buffer.getLine(bufferLineNumber - 1)
  if (!line || line.isWrapped) return null
  const text = line.translateToString(true)
  const row = text.match(diffRow)
  if (!row || /^\s*[●⏺•]/.test(text)) return null

  for (let lineNumber = bufferLineNumber - 1; lineNumber >= Math.max(1, bufferLineNumber - diffHeaderSearchRows); lineNumber -= 1) {
    const candidate = buffer.getLine(lineNumber - 1)?.translateToString(true) ?? ''
    if (!/^\s*[●⏺•]/.test(candidate)) continue
    const header = readLogicalLine(terminal, lineNumber)?.text.match(diffHeader)
    const headerPath = (header?.[1] ?? header?.[2])?.trim()
    if (!headerPath) return null
    const path = resolveHeaderPath(headerPath, workspaceRoot)
    if (!path) return null
    const start = row[1].length
    const logicalLine: LogicalLine = { parts: [{ bufferLineNumber, line, start: 0, text, columnOffset: 0 }], text }
    const match: TerminalFilePathMatch = { path, text: row[2], start, end: start + row[2].length, lineNumber: Number(row[2]) }
    return { logicalLine, match, headerPath }
  }
  return null
}

function resolveHeaderPath(path: string, workspaceRoot: string): string | null {
  if (/^(?:[A-Za-z]:[\\/]|~[\\/])/.test(path)) return normalizeWindowsPath(path)
  const root = normalizeWindowsPath(workspaceRoot.trim()).replace(/\\+$/, '')
  return root ? normalizeWindowsPath(resolveWorkspaceReference(root, path)) : null
}

function readLogicalLine(terminal: Terminal, bufferLineNumber: number): LogicalLine | null {
  const buffer = terminal.buffer.active
  if (bufferLineNumber < 1 || bufferLineNumber > buffer.length) return null
  if (toolDetailsRow.test(buffer.getLine(bufferLineNumber - 1)?.translateToString(true) ?? '')) return null

  let first = bufferLineNumber
  while (first > 1 && buffer.getLine(first - 1)?.isWrapped
    && !imagePathEntryRow.test(buffer.getLine(first - 1)?.translateToString(true) ?? '')
    && !terminalCommandSummary.test(buffer.getLine(first - 1)?.translateToString(true) ?? '')
    && !toolDetailsRow.test(buffer.getLine(first - 2)?.translateToString(true) ?? '')) first -= 1
  if (terminalCommandSummary.test(buffer.getLine(first - 1)?.translateToString(true) ?? '')) return null

  let last = bufferLineNumber
  while (last < buffer.length && buffer.getLine(last)?.isWrapped
    && !imagePathEntryRow.test(buffer.getLine(last)?.translateToString(true) ?? '')
    && !terminalCommandSummary.test(buffer.getLine(last)?.translateToString(true) ?? '')
    && !toolDetailsRow.test(buffer.getLine(last)?.translateToString(true) ?? '')) last += 1

  const parts: LogicalLinePart[] = []
  let text = ''
  for (let lineNumber = first; lineNumber <= last; lineNumber += 1) {
    const line = buffer.getLine(lineNumber - 1)
    if (!line) continue
    const lineText = line.translateToString(true)
    parts.push({
      bufferLineNumber: lineNumber,
      line,
      start: text.length,
      text: lineText,
      columnOffset: 0,
    })
    text += lineText
  }
  return { parts, text }
}

// Full-screen CLIs may reflow a long path into separate rows and can mark
// unrelated visual rows as wrapped while redrawing their TUI.
function readSoftWrappedPathLine(terminal: Terminal, bufferLineNumber: number, workspaceRoot: string, restoreWordSpaces = false): LogicalLine | null {
  const buffer = terminal.buffer.active
  const firstSearchLine = Math.max(1, bufferLineNumber - 7)

  for (let start = bufferLineNumber; start >= firstSearchLine; start -= 1) {
    const startLine = buffer.getLine(start - 1)
    if (!startLine) continue
    const startText = startLine.translateToString(true)
    if (!startText || terminalCommandSummary.test(startText)) break
    if (restoreWordSpaces && /\b(?:https?:\/\/|file:\/\/\/)/i.test(startText)) continue
    if (!hasDrivePathStart(startText) && !findTerminalFilePathMatches(startText, workspaceRoot).length) continue

    const parts: LogicalLinePart[] = [{
      bufferLineNumber: start,
      line: startLine,
      start: 0,
      text: startText,
      columnOffset: 0,
    }]
    let text = startText

    for (let lineNumber = start + 1; lineNumber <= Math.min(buffer.length, start + 7); lineNumber += 1) {
      const line = buffer.getLine(lineNumber - 1)
      if (!line) break
      const lineText = line.translateToString(true)
      if (!isSoftPathContinuation(text, parts[parts.length - 1], lineText, terminal.cols, workspaceRoot)) break

      const continuation = continuationFromTerminalRow(lineText)
      if (continuation.hasTuiGutter) {
        text = trimTuiColumnOverflow(text, parts)
      }
      const previousPart = parts[parts.length - 1]
      const trimmedPreviousText = previousPart.text.trimEnd()
      if (trimmedPreviousText.length !== previousPart.text.length) {
        text = text.slice(0, text.length - previousPart.text.length) + trimmedPreviousText
        previousPart.text = trimmedPreviousText
      }
      // Some CLIs wrap at word boundaries and discard the separating space.
      // Try that spelling as well; only a real filesystem target becomes a link.
      if (restoreWordSpaces && !line.isWrapped
        && /[\p{L}\p{N}_-]$/u.test(text)
        && /^[\p{L}\p{N}_-]/u.test(continuation.text)) text += ' '
      parts.push({
        bufferLineNumber: lineNumber,
        line,
        start: text.length,
        text: continuation.text,
        columnOffset: continuation.columnOffset,
      })
      text += continuation.text
    }

    if (parts.length > 1 && parts.some((part) => part.bufferLineNumber === bufferLineNumber)) {
      return { parts, text }
    }
  }

  return null
}

function hasDrivePathStart(text: string): boolean {
  absolutePathStart.lastIndex = 0
  const matched = absolutePathStart.test(text)
  absolutePathStart.lastIndex = 0
  return matched || /\b(?:https?:\/\/|file:\/\/\/)/i.test(text)
}

function isSoftPathContinuation(
  pathText: string,
  previousPart: LogicalLinePart,
  nextLineText: string,
  cols: number,
  workspaceRoot: string,
): boolean {
  if (!nextLineText.trim()) return false
  // Codex can place each image entry on an indented row inside a prompt or tool group.
  if (/^[•●⏺⎿└]/.test(nextLineText.trimStart()) || toolDetailsRow.test(nextLineText)
    || imagePathEntryRow.test(nextLineText) || terminalCommandSummary.test(nextLineText)) return false

  const isIndentedContinuation = /^\s+/.test(nextLineText)
  const fillsTerminalRow = bufferColumnForTextOffset(previousPart.line,
    previousPart.columnOffset + previousPart.text.length - 1, cols) >= cols - 1
  if (!isIndentedContinuation && !fillsTerminalRow) return false

  const starts = [...pathText.matchAll(/(?:https?:\/\/|file:\/\/\/|[A-Za-z]:[\\/])/gi)]
  const start = starts.at(-1)?.index ?? findTerminalFilePathMatches(pathText, workspaceRoot).at(-1)?.start
  if (start === undefined) return false

  const trailingPath = pathText.slice(start).trimEnd()
  if (trailingPath.endsWith('…') || trailingPath.endsWith('...')) return false
  if (/^https?:\/\//i.test(trailingPath)) {
    const continuation = continuationFromTerminalRow(nextLineText).text
    if (!fillsTerminalRow || /\s/.test(continuation) || /^(?:https?:\/\/|[•└])/i.test(continuation)) return false
  }
  return !!trailingPath && !/[)\]）】]/.test(trailingPath)
    && ![...trailingPath].some((character) => pathTerminator.test(character))
}

function continuationFromTerminalRow(lineText: string): SoftPathContinuation {
  const withoutIndent = lineText.trimStart()
  const gutter = withoutIndent.match(/^[│┃]\s*/)
  const text = gutter ? withoutIndent.slice(gutter[0].length) : withoutIndent
  return {
    text,
    columnOffset: lineText.length - text.length,
    hasTuiGutter: !!gutter,
  }
}

// OpenCode's full-screen renderer can carry a fragment from an adjacent visual
// column after a path prefix. Its continuation rows are explicitly marked by a gutter.
function trimTuiColumnOverflow(text: string, parts: LogicalLinePart[]): string {
  const starts = [...text.matchAll(/[A-Za-z]:[\\/]/g)]
  const start = starts.at(-1)?.index
  if (start === undefined) return text

  const gap = text.slice(start).match(/\s{2,}/)
  if (!gap || gap.index === undefined) return text

  const cutAt = start + gap.index
  const previousPart = parts[parts.length - 1]
  if (cutAt < previousPart.start) return text
  previousPart.text = previousPart.text.slice(0, cutAt - previousPart.start)
  return text.slice(0, cutAt)
}

function pathTouchesBufferLine(logicalLine: LogicalLine, match: TerminalFilePathMatch, bufferLineNumber: number): boolean {
  const start = positionForOffset(logicalLine, match.start)
  const end = positionForOffset(logicalLine, match.end - 1)
  return !!start && !!end && start.y <= bufferLineNumber && end.y >= bufferLineNumber
}

function createFileLink(
  terminal: Terminal,
  logicalLine: LogicalLine,
  match: TerminalFilePathMatch,
  target: TerminalPathTarget,
  options: TerminalFileLinkOptions,
): ILink | null {
  return createBufferLink(terminal, logicalLine, match, () => {
    if (/^https?:\/\//i.test(target.path)) void options.openUrl?.(target.path)
    else if (target.isFile && (match.column || match.endLineNumber || match.anchor)) void options.openFile(target.path, match.lineNumber, {
      ...(match.column ? { column: match.column } : {}),
      ...(match.endLineNumber ? { endLineNumber: match.endLineNumber } : {}),
      ...(match.endColumn ? { endColumn: match.endColumn } : {}),
      ...(match.anchor ? { anchor: match.anchor } : {}),
    })
    else if (target.isFile && match.lineNumber) void options.openFile(target.path, match.lineNumber)
    else if (target.isFile) void options.openFile(target.path)
    else void options.openFolder?.(target.path)
  })
}

function createBufferLink(
  terminal: Terminal,
  logicalLine: LogicalLine,
  match: TerminalFilePathMatch,
  open: () => void,
): ILink | null {
  const start = positionForOffset(logicalLine, match.start, terminal.cols)
  const end = positionForOffset(logicalLine, match.end - 1, terminal.cols)
  if (!start || !end) return null

  return {
    range: { start, end },
    text: match.text,
    decorations: { pointerCursor: true, underline: true },
    activate(event) {
      event.preventDefault()
      open()
    },
  }
}

function positionForOffset(logicalLine: LogicalLine, offset: number, cols = 1): { x: number; y: number } | null {
  for (const part of logicalLine.parts) {
    const end = part.start + part.text.length
    if (offset < part.start || offset >= end) continue
    return {
      x: bufferColumnForTextOffset(part.line, offset - part.start + part.columnOffset, cols),
      y: part.bufferLineNumber,
    }
  }
  return null
}

function bufferColumnForTextOffset(line: IBufferLine, offset: number, cols: number): number {
  let textOffset = 0
  for (let column = 0; column < cols; column += 1) {
    const cell = line.getCell(column)
    if (!cell) break
    const chars = cell.getChars()
    const length = chars.length || (cell.getWidth() === 1 ? 1 : 0)
    if (textOffset + length > offset) return column + 1
    textOffset += length
  }
  return Math.max(1, offset + 1)
}

function pathCandidates(raw: string): string[] {
  const candidates = new Set<string>()
  const add = (value: string) => {
    const path = trimPathSuffix(value)
    if (path.length > 3) candidates.add(path)
  }

  add(raw)
  add(raw.replace(/:\d+(?::\d+)?(?:[),\]}]*)?$/, ''))
  for (const match of raw.matchAll(/\.[A-Za-z0-9_-]{1,16}(?=$|[\s,;:()[\]{}，。；！？、])/g)) {
    add(raw.slice(0, (match.index ?? 0) + match[0].length))
  }
  for (const match of raw.matchAll(/[，。；！？、]/g)) add(raw.slice(0, match.index))
  return [...candidates].sort((left, right) => right.length - left.length)
}

function trimPathSuffix(value: string): string {
  return value.trim()
    .replace(/[),\]}`>,;!?]+$/, '')
    .replace(/:\d+(?::\d+)?$/, '')
    .replace(/\.+$/, '')
    .trimEnd()
}

function normalizeWindowsPath(path: string): string {
  return path.replace(/\//g, '\\').replace(/\\{2,}/g, '\\')
}
