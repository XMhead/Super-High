import { defineStore } from 'pinia'
import { appendClaudeSidePage, claudeSideOverlay } from '@/lib/cliSideChat'
import { backend, type CliChatTurn, type CodexChatActionResult } from '@/lib/tauri'
import type { TerminalSession } from '@/types'

export interface SideTab {
  id: string
  provider: 'codex' | 'claude'
  title: string
  draft: string
  turns: CliChatTurn[]
  question: string
  answer: string
  running: boolean
  sending: boolean
  error: string
  hidden: boolean
  opened: number
  nativeOpen: boolean
  closing: boolean
  requestedAt: number
}

function newTab(id: string, provider: SideTab['provider']): SideTab {
  return { id, provider, title: '', draft: '', turns: [], question: '', answer: '', running: false, sending: false,
    error: '', hidden: false, opened: 0, nativeOpen: false, closing: false, requestedAt: 0 }
}

const pause = (ms: number) => new Promise<void>(resolve => window.setTimeout(resolve, ms))
const singleLine = (text: string) => text.trim().replace(/\s+/gu, ' ')
const unsupported = '当前会话宿主不支持 /side，请用新版 Super High 打开 Codex 会话。'

function requireAccepted(result: CodexChatActionResult | null) {
  if (!result) throw new Error(unsupported)
  if (result.state === 'rejected') throw new Error(result.error)
  if (result.state === 'unconfirmed') throw new Error('Codex 尚未确认请求，请先查看旁支对话状态。')
}

export const useSideChats = defineStore('sideChats', {
  state: () => ({
    tabs: {} as Record<string, SideTab[]>,
    selected: {} as Record<string, string | null>,
    selectionVersion: {} as Record<string, number>,
    opening: {} as Record<string, boolean>,
  }),
  actions: {
    tab(sessionId: string, id: string, provider: SideTab['provider']) {
      this.tabs[sessionId] ??= []
      const tabs = this.tabs[sessionId]
      let tab = tabs.find(item => item.id === id)
      if (!tab) {
        tabs.push(newTab(id, provider))
        tab = tabs[tabs.length - 1]
      }
      return tab
    },

    select(sessionId: string, tab: SideTab) {
      tab.hidden = false
      this.selected[sessionId] = tab.id
      this.selectionVersion[sessionId] = (this.selectionVersion[sessionId] ?? 0) + 1
    },

    close(sessionId: string, tab: SideTab) {
      tab.hidden = true
      if (this.selected[sessionId] === tab.id) this.selected[sessionId] = null
    },

    discardSession(sessionId: string) {
      delete this.tabs[sessionId]
      delete this.selected[sessionId]
      delete this.selectionVersion[sessionId]
      delete this.opening[sessionId]
    },

    async open(session: TerminalSession, question: string, canUseTerminal: () => boolean) {
      if (this.opening[session.id]) return false
      if (session.providerKind === 'claude') {
        const tab = this.tab(session.id, '/btw', 'claude')
        this.select(session.id, tab)
        if (question) {
          tab.draft = question
          await this.send(session.id, tab, canUseTerminal)
        }
        return true
      }
      this.opening[session.id] = true
      try {
        const result = await backend.openCodexSideChat(session.id)
        requireAccepted(result)
        if (!result?.threadId) throw new Error('Codex 未返回旁支线程。')
        const tab = this.tab(session.id, result.threadId, 'codex')
        this.select(session.id, tab)
        if (question) {
          tab.draft = question
          await this.send(session.id, tab, canUseTerminal)
        }
        return true
      } finally {
        delete this.opening[session.id]
      }
    },

    async send(sessionId: string, tab: SideTab, canUseTerminal: () => boolean) {
      const draft = tab.draft
      const text = draft.trim()
      if (!text || tab.running || tab.sending || tab.nativeOpen || !canUseTerminal()) return
      tab.sending = true
      tab.error = ''
      try {
        if (tab.provider === 'codex') {
          requireAccepted(await backend.sendCodexSideMessage(sessionId, tab.id, text))
          tab.running = true
          await this.refreshCodexTranscript(sessionId, tab)
        } else {
          await this.submitClaude(sessionId, tab, text, canUseTerminal)
        }
        if (tab.draft === draft) tab.draft = ''
      } catch (error) {
        tab.error = error instanceof Error ? error.message : String(error)
      } finally {
        tab.sending = false
      }
    },

    async syncCodex(sessionId: string, isCurrent: () => boolean) {
      const chats = await backend.listCodexSideChats(sessionId)
      if (!Array.isArray(chats) || !isCurrent()) return
      let latest: SideTab | undefined
      for (const chat of chats) {
        const tab = this.tab(sessionId, chat.id, 'codex')
        if (chat.title) tab.title = chat.title
        if (chat.opened > tab.opened && (!latest || chat.opened > latest.opened)) latest = tab
        tab.opened = Math.max(tab.opened, chat.opened)
      }
      if (latest) this.select(sessionId, latest)
      const active = this.tabs[sessionId]?.find(tab => tab.id === this.selected[sessionId])
      if (active) await this.refreshCodexTranscript(sessionId, active)
    },

    async refreshCodexTranscript(sessionId: string, tab: SideTab) {
      const result = await backend.readCodexSideChat(sessionId, tab.id)
      if (!Array.isArray(result?.turns)) return
      const last = result.turns.at(-1)
      tab.turns = result.turns
      tab.running = result.running
      if (result.error) tab.error = result.error
      if (!tab.title) tab.title = result.turns.find(turn => turn.prompt)?.prompt.split('\n')[0] || ''
      if (last?.interrupted && !result.error) tab.error = '旁支轮次已中断。'
    },

    async submitClaude(sessionId: string, tab: SideTab, question: string, canUseTerminal: () => boolean) {
      const before = await backend.readCliChatUi(sessionId)
      if (claudeSideOverlay(before.lines)) throw new Error('请先关闭 Claude 当前临时提问。')
      if (before.promptText == null) throw new Error('Claude 输入框尚未就绪。')
      const command = '/btw ' + singleLine(question.replace(/[\u0000-\u0008\u000e-\u001f\u007f]/gu, ''))
      if (!canUseTerminal()) throw new Error('已切换会话，请重新发送。')
      if (before.promptText) {
        await backend.writeTerminalInput(sessionId, '\u0015')
        let empty = false
        for (let i = 0; i < 12 && canUseTerminal(); i++) {
          await pause(60)
          if ((await backend.readCliChatUi(sessionId)).promptText === '') { empty = true; break }
        }
        if (!empty || !canUseTerminal()) throw new Error('Claude 输入框未清空，请重试。')
      }
      await backend.writeTerminalInput(sessionId, command)
      for (let i = 0; i < 20 && canUseTerminal(); i++) {
        await pause(75)
        const view = await backend.readCliChatUi(sessionId)
        if (singleLine(view.promptText ?? '') !== command) continue
        if (!canUseTerminal()) break
        tab.question = question
        tab.answer = ''
        tab.running = true
        tab.requestedAt = Date.now()
        try {
          await backend.writeTerminalInput(sessionId, '\r')
          return
        } catch (error) {
          tab.running = false
          tab.requestedAt = 0
          throw error
        }
      }
      if (canUseTerminal()) {
        const view = await backend.readCliChatUi(sessionId)
        if (singleLine(view.promptText ?? '') === command && canUseTerminal()) await backend.writeTerminalInput(sessionId, '\u0015')
      }
      throw new Error('Claude 未确认临时提问已进入输入框。')
    },

    async syncClaude(sessionId: string, isCurrent: () => boolean, canUseTerminal: () => boolean) {
      const read = async () => claudeSideOverlay((await backend.readCliChatUi(sessionId)).lines)
      const overlay = await read()
      if (!isCurrent()) return
      const tab = this.tabs[sessionId]?.find(tab => tab.provider === 'claude')
      if (!overlay) {
        if (!tab) return
        if (tab.running && (tab.nativeOpen || tab.requestedAt > 0 && Date.now() - tab.requestedAt > 10_000)) {
          tab.running = false
          tab.requestedAt = 0
          tab.error = tab.nativeOpen ? 'Claude 临时提问已关闭。' : '未检测到 Claude 临时提问。'
        }
        tab.nativeOpen = false
        tab.closing = false
        return
      }
      const current = tab ?? this.tab(sessionId, '/btw', 'claude')
      if (current.closing) return
      if (!current.nativeOpen) this.select(sessionId, current)
      current.nativeOpen = true
      current.running = overlay.pending
      if (!current.requestedAt) current.question = overlay.question
      if (overlay.pending) {
        current.answer = ''
        return
      }
      current.answer = overlay.lines.join('\n')
      if (!canUseTerminal() || !current.requestedAt) return
      let page = overlay
      let answer = page.lines
      // Work mode leaves the overlay in the native terminal. Chat mode collects
      // the consecutive visible pages before releasing the main input.
      for (let count = 0; page.moreBelow && count < 100 && canUseTerminal(); count++) {
        await backend.writeTerminalInput(sessionId, '\u001b[B')
        await pause(40)
        const next = await read()
        if (!next || next.question !== overlay.question || !canUseTerminal()) return
        const merged = appendClaudeSidePage(page.lines, next.lines)
        if (merged.length === page.lines.length) {
          current.error = 'Claude 终端未继续滚动，已保留可见回答。'
          break
        }
        answer = answer.concat(merged.slice(page.lines.length))
        page = next
      }
      current.answer = answer.join('\n')
      if (page.moreBelow && !current.error) current.error = '已保留读取到的回答。其余内容可在工作模式滚动查看。'
      if (canUseTerminal() && !page.moreBelow) {
        await this.dismissClaude(sessionId, current, canUseTerminal)
      }
    },

    async dismissClaude(sessionId: string, tab: SideTab, canUseTerminal: () => boolean) {
      if (!canUseTerminal() || tab.closing) return
      tab.closing = true
      try {
        const view = await backend.readCliChatUi(sessionId)
        if (claudeSideOverlay(view.lines) && canUseTerminal()) await backend.writeTerminalInput(sessionId, '\u001b')
        else tab.closing = false
        tab.requestedAt = 0
      } catch (error) {
        tab.closing = false
        tab.error = error instanceof Error ? error.message : String(error)
      }
    },

    blocksClaudeInput(sessionId: string) {
      return this.tabs[sessionId]?.some(tab => tab.provider === 'claude' && (tab.nativeOpen || tab.running || tab.sending)) ?? false
    },
  },
})
