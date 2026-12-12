import type { TerminalSession } from '@/types'
import { cleanCliChatText } from './cliChatText'
import { fileLinkArguments, parseLinkTarget, splitFileLinkLocation, targetFromAnchor, type LinkTarget } from './linkTargets'
import { backend, type CliChatContentPage, type CliChatContentRef, type CliChatStep, type CliChatTranscript } from './tauri'
import { findTerminalFilePathMatches, terminalCommandSummary, terminalLinkEllipsis, type TruncatedTerminalLink } from './terminalFileLinks'
import { renderWorkspaceMarkdown } from './workspacePathLinks'

type LinkSession = Pick<TerminalSession, 'id' | 'providerKind'>
type FileTarget = Extract<LinkTarget, { kind: 'file' }>
type RecoveryResult = FileTarget | 'ambiguous' | null

const firstChatPage = 40
// The native subagent endpoint and the chat subagent reader both cap this window.
const subagentTurnLimit = 159

function comparablePath(text: string) {
  return text.replace(/\\/g, '/').replace(/\/{2,}/g, '/').toLowerCase()
}

function matchesFragment(parts: string[], value: string) {
  const prefix = parts[0]!
  const suffix = parts.at(-1)!
  if (!value.startsWith(prefix) || !value.endsWith(suffix)) return false
  let offset = prefix.length
  for (const part of parts.slice(1, -1)) {
    const next = value.indexOf(part, offset)
    if (next < 0) return false
    offset = next + part.length
  }
  return offset <= value.length - suffix.length
}

async function readChatForLink(sessionId: string, current: () => boolean) {
  let previousLength = -1
  for (let limit = firstChatPage; current(); limit *= 2) {
    const page = await backend.readTerminalChatPage(sessionId, null, limit, {})
    if (!page?.transcript || !current()) return null
    // Some native hosts can return a capped window even when earlier turns exist.
    if (!page.hasMore || page.order.length <= previousLength) return page.transcript
    previousLength = page.order.length
  }
  return null
}

export async function recoverTerminalLink(
  link: TruncatedTerminalLink,
  session: LinkSession,
  current: () => boolean,
): Promise<RecoveryResult> {
  const transcript = await readChatForLink(session.id, current)
  if (!transcript) return null

  const fragment = link.fragment
  const parts = fragment.split(terminalLinkEllipsis)
  let pathFragment = fragment
  if (/^file:\/\//i.test(fragment)) {
    try {
      const target = parseLinkTarget(fragment, link.cwd)
      if (target?.kind === 'file') pathFragment = target.path + fragment.slice(splitFileLinkLocation(fragment).path.length)
    } catch { /* The visible URI can end halfway through an escape. */ }
  }
  const fileParts = comparablePath(pathFragment).split(terminalLinkEllipsis)
  const hint = comparablePath(parts[0]!).split('/').filter(Boolean).at(-1) ?? ''
  const hintPresent = (text: string) => comparablePath(text).includes(hint)
  const targets = new Map<string, FileTarget>()
  const seenAgents = new Set<string>()
  // A diff's line number belongs to the clicked row rather than the tool header.
  const diffPosition = fragment !== link.match.text ? link.match.lineNumber : undefined

  function add(target: LinkTarget, spelling: string) {
    if (target.kind !== 'file' || terminalLinkEllipsis.test(spelling)) return
    if (terminalLinkEllipsis.test(target.path) || (target.anchor && terminalLinkEllipsis.test(target.anchor))) return
    const suffix = spelling.slice(splitFileLinkLocation(spelling).path.length)
    if (!matchesFragment(fileParts, comparablePath(spelling)) &&
        !matchesFragment(fileParts, comparablePath(target.path + suffix)) &&
        !matchesFragment(parts, spelling)) return
    const located = diffPosition ? { kind: 'file' as const, path: target.path, lineNumber: diffPosition } : target
    const [path, line, position] = fileLinkArguments(located)
    targets.set(JSON.stringify([comparablePath(path), line, position]), located)
  }

  function scan(value: string, cwd: string) {
    if (!value || !hintPresent(value) || !current()) return
    const text = cleanCliChatText(value).split('\n').filter(line => !terminalCommandSummary.test(line)).join('\n')
    for (const match of findTerminalFilePathMatches(text, cwd)) {
      const { text: spelling, start: _start, end: _end, ...file } = match
      if (!/^https?:\/\//i.test(match.path)) add({ kind: 'file', ...file }, spelling)
    }
    if (text.includes('[')) {
      const template = document.createElement('template')
      template.innerHTML = renderWorkspaceMarkdown(text, cwd)
      for (const anchor of template.content.querySelectorAll('a[href]')) {
        const target = targetFromAnchor(anchor, cwd)
        if (!target) continue
        add(target, anchor.getAttribute('href') ?? '')
        add(target, anchor.textContent ?? '')
      }
    }
  }

  async function scanContent(
    value: string, cwd: string, projectPath: string, source?: string | null,
    reference?: CliChatContentRef, rootSessionId?: string, truncated = false,
  ) {
    if (!source || !reference) {
      scan(truncated ? value.slice(0, value.lastIndexOf('\n') + 1) : value, cwd)
      return
    }
    // Read the original record when the tool preview contains the visible fragment.
    // A preview cut halfway through a URL or filename is not a complete target.
    if (!hintPresent(value)) return
    let remaining = ''
    let offset: number | null = 0
    while (offset !== null && current()) {
      const page: CliChatContentPage | null = await backend.readCliChatContent(
        projectPath, source, reference, offset, rootSessionId,
      ).catch(() => null)
      if (!page || !current()) break
      const text = remaining + page.text
      const cut = page.nextOffset === null ? text.length : text.lastIndexOf('\n') + 1
      scan(text.slice(0, cut), cwd)
      remaining = text.slice(cut)
      offset = page.nextOffset !== null && page.nextOffset > offset ? page.nextOffset : null
    }
  }

  async function scanSteps(steps: CliChatStep[], cwd: string, source?: string | null, rootSessionId?: string) {
    for (const step of steps) {
      if (!current()) return
      let workdir = step.cwd || cwd
      if (/^file:\/\//i.test(workdir)) {
        try {
          const target = parseLinkTarget(workdir, cwd)
          if (target?.kind === 'file') workdir = target.path
        } catch { workdir = cwd }
      }
      if (step.kind === 'text' || step.kind === 'user') scan(step.detail, workdir)
      for (const change of step.changes ?? []) scan(change.path, workdir)
      // Image tools display their input as a file entry. Shell inputs are command text.
      if (step.toolKind === 'image') {
        await scanContent(step.input ?? step.detail, workdir, cwd, source, step.inputRef, rootSessionId, step.inputTruncated)
      }
      await scanContent(step.output ?? '', workdir, cwd, source, step.outputRef, rootSessionId, step.outputTruncated)
    }
  }

  async function scanTranscript(record: CliChatTranscript, cwd: string, rootSessionId?: string) {
    for (const turn of record.turns) {
      if (!current()) return
      for (const message of turn.userMessages ?? []) scan(message.text, cwd)
      scan(turn.prompt, cwd)
      scan(turn.answer, cwd)
      await scanSteps(turn.steps, cwd, record.source, rootSessionId)
    }
    if (session.providerKind !== 'codex') return
    for (const agent of record.agents ?? []) {
      if (!current()) return
      if (seenAgents.has(agent.id)) continue
      seenAgents.add(agent.id)
      const child = await backend.readCodexSubagentChat(
        cwd, record.source ?? null, agent.id, subagentTurnLimit, session.id,
      ).catch(() => null)
      if (!current()) return
      const directory = child?.cwd || cwd
      if (child?.turns.length) {
        await scanTranscript(child, directory)
      } else {
        scan(agent.task, directory)
        scan(agent.answer, directory)
        await scanSteps(agent.steps.map(step => ({ ...step, outputTruncated: step.truncated ?? step.outputTruncated })), directory)
      }
    }
  }

  await scanTranscript(transcript, link.cwd, session.id)
  const verified = new Map<string, FileTarget>()
  for (const target of targets.values()) {
    if (!current()) return null
    const resolved = await backend.resolveTerminalPath(target.path).catch(() => null)
    if (resolved?.isFile) {
      const [path, line, position] = fileLinkArguments({ ...target, path: resolved.path })
      verified.set(JSON.stringify([comparablePath(path), line, position]), { ...target, path })
    }
    if (verified.size > 1) return 'ambiguous'
  }
  return current() ? verified.values().next().value ?? null : null
}
