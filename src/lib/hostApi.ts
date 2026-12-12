import type { AppUpdateStatus, CliChatTranscript, CliChatControls, CodexChatAction, CodexChatActionResult } from '@/lib/tauri'
import type { MarkdownHeadingColors } from '@/lib/markdownHeadingColors'
import type { PlanRequest } from '@/lib/cliCompletion'
import { isPreviewableImage } from '@/lib/path'
import type {
  DirectoryListing,
  MobileCliNotice,
  MobileHostApiStatus,
  ProjectSearchResult,
  RecentProject,
  SkillCompletionItem,
  SkillScopeOrder,
  CliConversationMessage,
  CliProviderEnvironment,
  CliNativeConversationSummary,
  CliNativeConversationDetail,
  TerminalSession,
  TerminalProviderKind,
} from '@/types'

export interface MobileTerminalBuffer {
  buffer: string
  startByte: number
  endByte: number
  running: boolean
  reset: boolean
  cols?: number
  rows?: number
}

export class MobileHostError extends Error {
  constructor(message: string, public readonly status: number) { super(message) }
}

export interface MobileHostConnection {
  baseUrl: string
  token: string
}

export interface MobilePreferences {
  themeId: string
  hiddenCliProviderIds: string[]
  fontStyleId?: string
  fontCatalogRevision?: string
  customThemes?: unknown[]
  markdownHeadingColors?: MarkdownHeadingColors
  markdownHeadingColorsEnabled?: boolean
}

export interface MobileFontStylePayload {
  fontStyleId: string
  fontCatalogRevision?: string
  customFonts: unknown[]
  customFontStyles: unknown[]
}

export interface MobileAttachment {
  path: string
  name: string
  mimeType: string
  size: number
}

export interface MobileNoticeDetail {
  workspace?: string
  sessionId?: string
  title: string
  provider: string
  body: string
  plan: boolean
  planRequest: PlanRequest | null
  themeId?: string | null
  fontStyleId?: string | null
}

export class MobileHostApi {
  private readonly baseUrl: string
  private readonly token: string

  constructor(connection: MobileHostConnection) {
    this.baseUrl = connection.baseUrl.replace(/\/+$/, '')
    this.token = connection.token.trim()
  }

  notices(after?: number) {
    const query = after === undefined ? '' : `?${new URLSearchParams({ after: String(after) })}`
    return this.getJson<{ latest: number; notices: MobileCliNotice[] }>(`/api/mobile/notices${query}`)
  }

  noticeDetail(id: string) {
    return this.getJson<MobileNoticeDetail>(`/api/mobile/notices/detail?${new URLSearchParams({ id })}`)
  }

  completions(root: string) {
    return this.getJson<{ skills: SkillCompletionItem[]; commands: SkillCompletionItem[]; order: SkillScopeOrder; status: string }>(
      `/api/mobile/completions?${new URLSearchParams({ root })}`)
  }

  promptHistory(root: string) {
    return this.getJson<CliConversationMessage[]>(`/api/mobile/prompt-history?${new URLSearchParams({ root })}`)
  }

  replyNotice(noticeId: string, answers: Record<string, string[]>) {
    return this.postJson<{ ok: boolean }>('/api/mobile/notices/reply', { noticeId, answers })
  }

  status() {
    return this.getJson<MobileHostApiStatus>('/api/mobile/status')
  }

  async apkBrowserLink(sha256: string) {
    const { path } = await this.postJson<{ path: string }>(`/api/mobile/apk/link?${new URLSearchParams({ sha256 })}`, {})
    if (!/^\/api\/mobile\/apk-browser\/[a-f0-9]{32}\/SuperHigh\.apk$/.test(path)) throw new Error('安装包链接无效')
    return new URL(path, this.baseUrl).href
  }

  view<T = unknown>(request: { operation: 'workspace' | 'file' | 'html-preview' | 'html-document' | 'html-message' | 'iui-state' | 'iui-submit'; root: string; path?: string; enabled?: boolean; standalone?: boolean; data?: Record<string, unknown> }) {
    return this.postJson<T>('/api/mobile/view', request)
  }

  fontStyle() {
    return this.getJson<MobileFontStylePayload>('/api/mobile/font-style')
  }

  updatePreferences(preferences: Partial<Pick<MobilePreferences, 'themeId' | 'hiddenCliProviderIds'>>) {
    return this.postJson<MobilePreferences>('/api/mobile/preferences', preferences)
  }

  async uploadAttachment(root: string, file: File): Promise<MobileAttachment> {
    if (file.size > 32 * 1024 * 1024) throw new Error('附件不能超过 32 MiB。')
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('读取附件失败。'))
      reader.onerror = () => reject(new Error('读取附件失败。'))
      reader.onabort = () => reject(new Error('附件读取已取消。'))
      reader.readAsDataURL(file)
    })
    return this.postJson<MobileAttachment>('/api/mobile/attachments', { root, name: file.name, dataUrl })
  }

  async checkMobilePage() {
    try {
      const response = await this.request('/mobile/', undefined, false)
      if (!response.headers.get('content-type')?.includes('text/html')) {
        throw new Error('电脑 Host 未提供手机界面，请先更新电脑端 Super High。')
      }
    } catch (error) {
      if (error instanceof MobileHostError) {
        throw new Error('电脑 Host 未提供手机界面，请先更新电脑端 Super High。')
      }
      throw error
    }
  }

  getAppUpdateStatus() { return this.getJson<AppUpdateStatus>('/api/mobile/update') }
  checkAppUpdate() { return this.postJson<AppUpdateStatus>('/api/mobile/update/check', {}) }
  downloadAppUpdate() { return this.postJson<AppUpdateStatus>('/api/mobile/update/download', {}) }
  installAppUpdate() { return this.postJson<AppUpdateStatus>('/api/mobile/update/install', {}) }

  listRecentProjects() {
    return this.getJson<RecentProject[]>('/api/mobile/recent-projects')
  }

  listDirectory(path: string) {
    return this.getJson<DirectoryListing>(`/api/mobile/dirs?${new URLSearchParams({ path })}`)
  }

  readTextFile(path: string) {
    return this.getText(`/api/mobile/files/text?${new URLSearchParams({ path })}`)
  }

  readImageFile(path: string) {
    return this.getText(`/api/mobile/files/image?${new URLSearchParams({ path })}`)
  }

  async readMediaFile(path: string, signal: AbortSignal) {
    try {
      return await this.request(this.mediaPath(path), undefined, true, signal, response => response.blob())
    } catch (error) {
      if (!(error instanceof MobileHostError && error.status === 404 && isPreviewableImage(path))) throw error
      const data = await this.request(
        `/api/mobile/files/image?${new URLSearchParams({ path })}`, undefined, true, signal, response => response.text(),
      )
      return (await fetch(data, { signal })).blob()
    }
  }

  mediaShareSource(path: string) {
    return { url: `${this.baseUrl}${this.mediaPath(path)}`, token: this.token }
  }

  private mediaPath(path: string) {
    return `/api/mobile/files/media?${new URLSearchParams({ path })}`
  }

  search(root: string, q: string) {
    return this.getJson<ProjectSearchResult>(`/api/mobile/search?${new URLSearchParams({ root, q })}`)
  }

  listProviders() {
    return this.getJson<CliProviderEnvironment[]>('/api/mobile/providers')
  }

  listTerminals() {
    return this.getJson<TerminalSession[]>('/api/mobile/terminals')
  }

  createTerminal(cwd: string, providerKind: TerminalProviderKind) {
    return this.postJson<TerminalSession>('/api/mobile/terminals', { cwd, providerKind })
  }

  async terminalBuffer(sessionId: string, after: number, options: { waitMs?: number; cols?: number; rows?: number; signal?: AbortSignal } = {}) {
    const params = new URLSearchParams({ sessionId, after: String(after) })
    for (const key of ['waitMs', 'cols', 'rows'] as const) {
      if (options[key] !== undefined) params.set(key, String(options[key]))
    }
    const response = await this.request(`/api/mobile/terminals/buffer?${params}`, undefined, true, options.signal)
    return response.json() as Promise<MobileTerminalBuffer>
  }

  terminalChat(sessionId: string) {
    return this.getJson<CliChatTranscript | null>(`/api/mobile/terminals/chat?${new URLSearchParams({ sessionId })}`)
  }

  sendTerminalChat(sessionId: string, text: string, waitForPrompt = false, clientId?: string) {
    return this.postJson<{ ok: boolean; delivery?: CodexChatActionResult }>('/api/mobile/terminals/send', { sessionId, text, waitForPrompt, clientId })
  }

  codexChatAction(sessionId: string, action: Exclude<CodexChatAction, { kind: 'send' }>) {
    return this.postJson<CodexChatActionResult | null>('/api/mobile/terminals/codex-action', { sessionId, action })
  }

  openTerminalModelMenu(sessionId: string) {
    return this.postJson<{ ok: boolean }>('/api/mobile/terminals/model-menu', { sessionId })
  }

  terminalControls(sessionId: string) {
    return this.getJson<CliChatControls>(`/api/mobile/terminals/controls?sessionId=${encodeURIComponent(sessionId)}`)
  }

  chatContent(root: string, sourcePath: string, reference: import('./tauri').CliChatContentRef, offset: number) {
    return this.postJson<import('./tauri').CliChatContentPage>('/api/mobile/chat/content', { root, sourcePath, reference, offset })
  }

  writeTerminal(sessionId: string, input: string) {
    return this.postJson('/api/mobile/terminals/input', { sessionId, input })
  }

  resizeTerminal(sessionId: string, cols: number, rows: number) {
    return this.postJson('/api/mobile/terminals/resize', { sessionId, cols, rows })
  }

  closeTerminal(sessionId: string) {
    return this.postJson('/api/mobile/terminals/close', { sessionId })
  }

  listConversations(root: string) {
    return this.getJson<CliNativeConversationSummary[]>(`/api/mobile/conversations?${new URLSearchParams({ root })}`)
  }

  readConversation(root: string, sourcePath: string) {
    return this.getJson<CliNativeConversationDetail>(`/api/mobile/conversation?${new URLSearchParams({ root, sourcePath })}`)
  }

  resumeConversation(cwd: string, providerKind: string, nativeSessionId: string) {
    return this.postJson<TerminalSession>('/api/mobile/terminals/resume', { cwd, providerKind, nativeSessionId })
  }

  private async postJson<T = unknown>(path: string, body: unknown): Promise<T> {
    const response = await this.request(path, body)
    return response.json() as Promise<T>
  }

  private async getJson<T>(path: string): Promise<T> {
    const response = await this.request(path)
    return response.json() as Promise<T>
  }

  private async getText(path: string): Promise<string> {
    const response = await this.request(path)
    return response.text()
  }

  private async request<T = Response>(path: string, body?: unknown, authenticated = true, signal?: AbortSignal, consume?: (response: Response) => Promise<T>): Promise<T> {
    const controller = new AbortController()
    const abort = () => controller.abort()
    signal?.addEventListener('abort', abort, { once: true })
    if (signal?.aborted) controller.abort()
    const timeoutMs = path === '/api/mobile/update/download' ? 31 * 60 * 1000
      : path === '/api/mobile/attachments' || path.startsWith('/api/mobile/files/media?') ? 120000
        : path === '/api/mobile/status' || path.startsWith('/api/mobile/terminals/buffer?') ? 3000 : 35000
    const timeout = setTimeout(() => controller.abort(), timeoutMs)
    try {
      const response = await fetch(`${this.baseUrl}${path}`, {
        method: body === undefined ? 'GET' : 'POST',
        headers: {
          ...(authenticated ? { Authorization: `Bearer ${this.token}` } : {}),
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: controller.signal,
      })
      if (response.ok) return consume ? await consume(response) : response as T

      let message = `${response.status} ${response.statusText}`
      try {
        const text = await response.text()
        try {
          const body = JSON.parse(text) as { error?: unknown }
          if (typeof body.error === 'string' && body.error.trim()) message = body.error
        } catch { if (text.trim()) message = text.trim() }
      } catch { /* Preserve HTTP status when the response body is unavailable. */ }
      throw new MobileHostError(message, response.status)
    } catch (error) {
      if (signal?.aborted) throw error
      if (controller.signal.aborted) {
        throw new Error('连接超时，请确认电脑 Host 已启动、地址正确，且手机与电脑在同一局域网。')
      }
      if (error instanceof TypeError) {
        throw new Error('无法连接电脑，请检查 Host 地址、网络和电脑防火墙。')
      }
      throw error
    } finally {
      clearTimeout(timeout)
      signal?.removeEventListener('abort', abort)
    }
  }
}

export function normalizeHostBaseUrl(value: string): string {
  const trimmed = value.trim().replace(/\/+$/, '')
  if (!trimmed) return ''
  if (/^https?:\/\//i.test(trimmed)) return trimmed
  return `http://${trimmed}`
}
