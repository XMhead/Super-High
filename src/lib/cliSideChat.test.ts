import { expect, it } from 'vitest'
import { appendClaudeSidePage, claudeSideOverlay, sideChatCommand } from './cliSideChat'

const screen = (...lines: string[]) => lines.map(text => ({ text, highlighted: false }))

it('matches only the side command of the active provider', () => {
  expect(sideChatCommand('codex', ' /side ')).toBe('')
  expect(sideChatCommand('codex', '/side\nwhat changed?')).toBe('what changed?')
  expect(sideChatCommand('codex', '/sideways')).toBeUndefined()
  expect(sideChatCommand('codex', '/btw check')).toBeUndefined()
  expect(sideChatCommand('claude', '/btw check')).toBe('check')
})

it('reads pending and paged Claude overlays without confusing the main transcript', () => {
  expect(claudeSideOverlay(screen('❯ /btw check', '  ⎿ Usage: /btw <your question>'))).toBeUndefined()
  expect(claudeSideOverlay(screen('/btw check', '', '✻ Answering…', '', 'Esc to close')))
    .toEqual({ question: 'check', lines: [], pending: true, moreBelow: false })
  expect(claudeSideOverlay(screen('/btw', ' check', '', '  a', '    b', '  c       ↓', '', '↑/↓ to scroll · c to copy · f to fork · Esc to close')))
    .toEqual({ question: 'check', lines: ['a', '  b', 'c'], pending: false, moreBelow: true })
  expect(appendClaudeSidePage(['1', '2', '3', '4', '5'], ['3', '4', '5', '6', '7']))
    .toEqual(['1', '2', '3', '4', '5', '6', '7'])
})
