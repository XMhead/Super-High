import { expect, it } from 'vitest'
import { chatHistoryDays, filterChatHistory, workspaceChatHistory } from './chatHistory'
import type { CliNativeConversationSummary } from '@/types'

const record = (id: string, cwd: string, providerKind = 'codex', title = id): CliNativeConversationSummary => ({
  id, cwd, providerKind, title, summary: '', nativeSessionId: id, createdAt: '', updatedAt: '2026-10-30T08:00:00Z', messageCount: 2, sourcePath: id, resumeSupported: true,
})

it('scopes both sources to the exact Windows workspace before deduplication', () => {
  const history = [
    record('one', 'D:/Other'), record('one', 'D:/Project'), record('one', 'D:/Project'),
    record('two', '\\\\?\\D:\\PROJECT\\'), record('child', 'D:/Project/subdir'), record('empty', ''),
  ]
  const sessions = [
    { id: 'live', cwd: 'd:\\project\\', providerKind: 'codex', title: 'running', nativeConversationId: 'two' },
    { id: 'other', cwd: 'D:/Other', providerKind: 'codex', title: 'running', nativeConversationId: 'one' },
  ]
  expect(workspaceChatHistory(history, sessions, 'D:/Project')).toEqual({ sessions: [sessions[0]], conversations: [history[1]] })
  expect(workspaceChatHistory(history, sessions, '')).toEqual({ sessions: [], conversations: [] })
  expect(workspaceChatHistory([record('unc', '\\\\?\\UNC\\Share\\Demo')], [], '//share/demo').conversations).toHaveLength(1)
})

it('matches an open session by source path only within its provider and workspace', () => {
  const item = record('conversation', 'D:/Project')
  item.sourcePath = 'D:/history/session.jsonl'
  const session = { id: 'live', cwd: 'd:/project', providerKind: 'codex', title: 'running', nativeConversationId: item.sourcePath }
  expect(workspaceChatHistory([item], [session], item.cwd).conversations).toEqual([])
  expect(workspaceChatHistory([item], [{ ...session, providerKind: 'claude' }], item.cwd).conversations).toEqual([item])
})

it('searches local titles, summaries and providers without matching workspace paths', () => {
  const records = [record('a', 'D:/Server', 'claude', '修复聊天'), record('b', 'D:/Tools', 'codex', '修复聊天'), record('c', 'D:/Server', 'dsh', '检查记录')]
  records[2].summary = '日志'
  const workspace = workspaceChatHistory(records, [], 'D:/Server')
  expect(filterChatHistory(workspace, '修复', ['dsh']).conversations).toEqual([records[0]])
  expect(filterChatHistory(workspace, '日志', []).conversations).toEqual([records[2]])
  expect(filterChatHistory(workspace, '日志', ['dsh']).count).toBe(0)
  expect(filterChatHistory(workspace, 'claude', []).conversations).toEqual([records[0]])
  expect(filterChatHistory(workspace, 'server', []).count).toBe(0)
  expect(filterChatHistory(workspace, 'codex', []).count).toBe(0)
})

it('orders by instant, paginates before grouping and uses local calendar days across New Year', () => {
  const now = new Date(2026, 0, 1, 0, 5).getTime()
  const at = (id: string, updatedAt: string) => ({ ...record(id, 'D:/Project'), updatedAt })
  const history = [at('unknown', 'invalid'), at('yesterday', '2025-12-31T23:59:00'),
    at('first', '2026-01-01T00:00:00'), at('latest', new Date(now).toISOString())]
  const days = chatHistoryDays(history, 3, now)
  expect(days.map(day => day.label)).toEqual(['1月1日 · 今天', '2025年12月31日 · 昨天'])
  expect(days[0].rows.map(row => row.time)).toEqual(['00:05', '00:00'])
  expect(days[1].rows[0].time).toBe('23:59')
  expect(chatHistoryDays(history, 4, now)[2]).toMatchObject({ label: '日期未知', rows: [{ time: '' }] })
})
