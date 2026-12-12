import type { CliNativeConversationSummary, TerminalSession } from '@/types'
import { cliProviderLabel, cliProviderVisible } from './cliProviders'
import { terminalSessionTitle } from './terminalTitle'
import { normalizePath } from './path'

export const chatWorkspaceKey = (path: string) => normalizePath(path.trim().replace(/\\/g, '/')
  .replace(/^\/\/\?\/UNC\//i, '//').replace(/^\/\/\?\//, '')).replace(/\/$/, '').toLocaleLowerCase()

export function matchesChatSession(session: TerminalSession, item: CliNativeConversationSummary) {
  const id = session.nativeConversationId
  return !!id && session.providerKind === item.providerKind
    && (id === item.id || chatWorkspaceKey(id) === chatWorkspaceKey(item.sourcePath))
}

/** Scope both sources before deduplication, search or pagination. */
export function workspaceChatHistory(
  history: CliNativeConversationSummary[], sessions: TerminalSession[], rootPath: string,
) {
  const key = chatWorkspaceKey(rootPath)
  const belongs = (item: { cwd: string }) => !!key && chatWorkspaceKey(item.cwd) === key
  const live = sessions.filter(belongs)
  const seen = new Set<string>()
  const conversations = history.filter(item => {
    if (!belongs(item) || seen.has(item.id)) return false
    seen.add(item.id)
    return !live.some(session => matchesChatSession(session, item))
  })
  return { sessions: live, conversations }
}

export function filterChatHistory(workspace: ReturnType<typeof workspaceChatHistory>, query: string, hiddenIds: readonly string[],
  exited?: ReadonlyMap<string, CliNativeConversationSummary>) {
  const needle = query.trim().toLocaleLowerCase()
  const matches = (kind: string, title: string, summary = '') => cliProviderVisible(kind, hiddenIds)
    && (!needle || `${title}\n${summary}\n${cliProviderLabel(kind)}`.toLocaleLowerCase().includes(needle))
  const sessions = workspace.sessions.filter(session => {
    const item = exited?.get(session.id)
    return matches(session.providerKind, terminalSessionTitle(session), item ? `${item.title}\n${item.summary}` : '')
  })
  const conversations = workspace.conversations.filter(item => matches(item.providerKind, item.title, item.summary))
  return { sessions, conversations, count: sessions.length + conversations.length }
}

const pad = (n: number) => String(n).padStart(2, '0')
const localDay = (date: Date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`

export function chatHistoryDays(conversations: CliNativeConversationSummary[], limit: number, now: number) {
  const today = new Date(now)
  const yesterday = new Date(now)
  yesterday.setDate(today.getDate() - 1)
  const rows = conversations.map(item => ({ item, at: Date.parse(item.updatedAt) }))
  const sortable = (at: number) => Number.isFinite(at) ? at : -Infinity
  rows.sort((a, b) => sortable(b.at) - sortable(a.at) || a.item.id.localeCompare(b.item.id))
  const days: { key: string; label: string; rows: { item: CliNativeConversationSummary; time: string }[] }[] = []
  for (const { item, at } of rows.slice(0, limit)) {
    const date = new Date(at)
    const key = Number.isFinite(at) ? localDay(date) : ''
    let day = days.at(-1)
    if (!day || day.key !== key) {
      const year = date.getFullYear() === today.getFullYear() ? '' : `${date.getFullYear()}年`
      const relative = key === localDay(today) ? '今天' : key === localDay(yesterday) ? '昨天' : `周${'日一二三四五六'[date.getDay()]}`
      const label = key ? `${year}${date.getMonth() + 1}月${date.getDate()}日 · ${relative}` : '日期未知'
      day = { key, label, rows: [] }
      days.push(day)
    }
    day.rows.push({ item, time: key ? `${pad(date.getHours())}:${pad(date.getMinutes())}` : '' })
  }
  return days
}
