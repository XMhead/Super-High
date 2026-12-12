import type { TerminalScreenLine } from './terminalMenu'

export function sideChatCommand(provider: string, text: string): string | undefined {
  const command = provider === 'codex' ? '/side' : provider === 'claude' ? '/btw' : null
  if (!command) return
  const input = text.trim()
  if (input === command || input.startsWith(command) && /\s/.test(input.charAt(command.length))) {
    return input.slice(command.length).trim()
  }
}

export interface ClaudeSideOverlay {
  question: string
  lines: string[]
  pending: boolean
  moreBelow: boolean
}

export function claudeSideOverlay(screen: TerminalScreenLine[]): ClaudeSideOverlay | undefined {
  const footer = screen.map(({ text }) => /^(?:(?:↑\/↓ to scroll · )?c to copy · f to fork · )?Esc to close$/u.test(text.trim())).lastIndexOf(true)
  if (footer < 0) return
  const heading = screen.slice(0, footer).map(({ text }) => /^\/btw(?:\s|$)/u.test(text.trim())).lastIndexOf(true)
  if (heading < 0) return
  const inlineQuestion = screen[heading].text.trim().slice(4).trim()
  const questionRow = inlineQuestion ? heading : screen.findIndex(({ text }, index) => index > heading && index < footer && !!text.trim())
  if (questionRow < 0) return
  const rows = screen.slice(questionRow + 1, footer).map(({ text }) => text.trimEnd())
  const moreBelow = rows.some(text => /\s{2,}↓$/u.test(text))
  const pending = screen[footer].text.trim() === 'Esc to close'
  const answer = rows.map(text => text.replace(/\s{2,}[↑↓]$/u, ''))
  while (answer.length && !answer[0].trim()) answer.shift()
  while (answer.length && !answer[answer.length - 1].trim()) answer.pop()
  const indent = Math.min(...answer.filter(text => text.trim()).map(text => text.length - text.trimStart().length))
  return { question: inlineQuestion || screen[questionRow].text.trim(), pending, moreBelow,
    lines: pending ? [] : answer.map(text => text.slice(indent)) }
}

export function appendClaudeSidePage(previous: string[], next: string[]): string[] {
  // Claude advances three screen rows per arrow key, with a shorter final step.
  for (let advance = Math.min(3, previous.length); advance >= 0; advance--) {
    const overlap = previous.slice(advance)
    if (overlap.length && overlap.every((line, i) => line === next[i])) return previous.slice(0, advance).concat(next)
  }
  return previous.concat(next)
}
