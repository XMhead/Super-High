import { Channel, convertFileSrc, invoke } from '@tauri-apps/api/core'
import { listen, type UnlistenFn } from '@tauri-apps/api/event'

import { isPlayableMedia } from '@/lib/path'
import type { MobileApkInfo } from '@/types'
import type { SourceScope } from '@/lib/sourceScopes'
import type { EditorWindowInbox, EditorWindowPage } from '@/lib/editorWindows'

export interface CcSwitchDetection {
  executablePath: string | null
  databasePath: string | null
  databaseStatus: 'ready' | 'missing' | 'unreadable' | 'incompatible'
  platform: string
}

export interface ExtensionProject {
  path: string
  commands: boolean
  scriptTools: boolean
  editors: boolean
}

export type SkillTargetScope = Exclude<SourceScope, 'system'>
export type SkillLinkState = 'linked' | 'copied' | 'local' | 'conflict' | 'missing' | 'readonly'

export interface ManagedSkill {
  name: string
  folder: string
  description: string
  path: string
  scope: SourceScope
  enabled?: boolean | null
}

export interface SkillManagement {
  skills: ManagedSkill[]
  targets: { id: string; label: string; path: string; scope: SkillTargetScope; configured: boolean; available?: boolean }[]
  states: Record<string, Record<string, SkillLinkState>>
  configuredScopes: SkillTargetScope[]
}

export interface SkillSyncResult {
  linked: number
  copied: number
  removed: number
  issues: string[]
}

import type {
  AppSettings,
  AppStorageInfo,
  CliHistorySnapshot,
  CliConversationMessage,
  CliNativeConversationDetail,
  CliNativeConversationSummary,
  CcProfilesResponse,
  UsageStatsResponse,
  ScriptUsageResponse,
  CcProviderInfo,
  ChannelConfig,
  ChannelProbeResult,
  CliProviderEnvironment,
  EndpointLatencyResult,
  FetchedModel,
  DirectoryListing,
  FileOperationResult,
  GitCommit,
  GitCommitDetail,
  GitFileDiff,
  GitStatus,
  GitHubAccountStatus,
  GitHubRepoSummary,
  GitReplayOptions,
  GitReplayStatus,
  GitReplayTarget,
  MemoQuery,
  MemoRecord,
  MemoPage,
  MemoCursor,
  MobileHostConfig,
  MobileHostStatus,
  ProjectInstructionFileKind,
  ProjectInstructionFiles,
  ProjectInstructionMigrationResult,
  ProjectSearchResult,
  ProjectSearchOptions,
  ScriptToolListResponse,
  ScriptToolRunResponse,
  SkillCompletionItem,
  SkillOverviewItem,
  RecentProject,
  TerminalProviderKind,
  TerminalSession,
  Workspace,
  WorkspaceFilesChangedEvent,
  WorkspaceWatchTarget,
  PluginListResponse,
  PluginShellExecRequest,
  PluginShellExecResult,
  PluginWorkspaceContext,
} from '@/types'

export interface PastedTextFile {
  path: string
  name: string
  size: number
  modifiedMs: number
}

export interface GlobalInstructionFile {
  provider: string
  fileName: string
  filePath: string
  exists: boolean
}

export interface TerminalBufferSnapshot {
  buffer: string
  startByte: number
  endByte: number
  /** 截断历史外仍开启的输入模式（鼠标上报等），回放时需补回。 */
  modes?: string
  /** 历史内的 PTY 尺寸变化；首项是 startByte 处生效的尺寸，回放须按同样顺序 resize。 */
  sizes?: TerminalSizeMark[]
}

export interface TerminalSizeMark {
  atByte: number
  cols: number
  rows: number
}

export interface WebpageTitle {
  url: string
  title: string | null
}

export interface MemoCliRequest {
  operation: string
  options: Record<string, string>
}

export function onMemoCliRequest(handler: (event: { id: string, request: MemoCliRequest }) => void): Promise<UnlistenFn> {
  return listen('memo-cli-request', (event) => handler(event.payload as { id: string, request: MemoCliRequest }))
}

export interface EditorFileContent {
  content: string
  encoding: string
}

export interface AppUpdateStatus {
  phase: 'idle' | 'checking' | 'upToDate' | 'available' | 'downloading' | 'ready' | 'installing' | 'error'
  currentVersion: string
  version: string | null
  notes: string | null
  downloadedBytes: number
  totalBytes: number | null
  error: string | null
  blockingSessions: Array<{ id: string; title: string }>
}

export interface CliChatStep {
  kind: 'think' | 'tool' | 'text' | 'user'
  title: string
  detail: string
  output?: string
  callId?: string
  input?: string
  inputRef?: CliChatContentRef
  outputRef?: CliChatContentRef
  inputTruncated?: boolean
  outputTruncated?: boolean
  outputLines?: number
  status?: string
  toolKind?: string
  agentThreadId?: string
  cwd?: string
  exitCode?: number | null
  durationMs?: number | null
  changes?: CliChatChange[]
}

export interface CliChatContentRef {
  offset: number
  length: number
  pointer: string
  command: boolean
  json?: boolean
}
export interface CliChatContentPage { text: string; nextOffset: number | null }
export type CliChatContentLoader = (reference: CliChatContentRef, offset: number) => Promise<CliChatContentPage>

export interface CliChatChange {
  path: string
  kind: string
  hunks: Array<{ before: string; after: string }>
  added: number
  removed: number
  supported: boolean
}

export interface CliChatTurn {
  id: string
  prompt: string
  userMessages?: Array<{ id: string; clientId?: string; text: string; at: number }>
  startedAt: number
  steps: CliChatStep[]
  answer: string
  completedAt: number | null
  durationMs: number | null
  interrupted: boolean
  changes?: CliChatChange[]
  usage?: {
    inputTokens: number | null
    outputTokens: number | null
    cacheReadTokens: number | null
    cacheWriteTokens: number | null
    costUsd: number | null
    costEstimated: boolean
  } | null
}

export interface CliChatTranscript {
  source?: string | null
  nativeTurnId?: string | null
  codexRuntime?: CodexRuntime | null
  model: string
  turns: CliChatTurn[]
  agents?: CliChatAgent[]
  agentError?: string | null
}

export interface CodexSubagentTranscript extends CliChatTranscript {
  cwd: string | null
  hasMore: boolean
  running: boolean
}

export interface CodexRuntime {
  status: 'idle' | 'running' | 'unknown' | 'closed' | 'failed'
  turnId: string | null
  awaitingInput: boolean
}

export type CodexChatAction =
  | { kind: 'send'; clientId: string; text: string; idleOnly?: boolean }
  | { kind: 'interrupt' }
  | { kind: 'settings'; model?: string; effort?: string; fast?: boolean }

export type CodexChatActionResult =
  | { state: 'accepted'; turnId?: string | null }
  | { state: 'rejected'; error: string; unsupported?: boolean }
  | { state: 'unconfirmed' }

export interface CodexSideChat {
  id: string
  title: string
  opened: number
}

export interface CodexSideTranscript {
  turns: CliChatTurn[]
  running: boolean
  error: string
}

export interface CliChatModelOption {
  id: string
  label: string
  description: string
  efforts: Array<{ id: string; label: string; description: string }>
  defaultEffort: string | null
  nativeNumber?: number
  nativeSelected?: boolean
}

export interface CliChatPendingSettings {
  model?: CliChatModelOption
  effort?: string
  fast?: boolean
}

export interface CliChatControls {
  provider: string
  model: string | null
  effort: string | null
  serviceTier?: string | null
  settingsRevision?: number
  models: CliChatModelOption[]
  canSelectModel: boolean
  unavailableReason?: string
  context: {
    usedTokens: number | null
    windowTokens: number | null
    inputTokens: number | null
    outputTokens: number | null
    cachedTokens: number | null
    cacheHitRate: number | null
    segments: Array<{ id: string; label: string; tokens: number; kind: 'used' | 'buffer' | 'free' }>
    source: string
  } | null
}

export interface CliChatAgent {
  id: string
  parentId: string
  parentTurnId: string
  name: string
  role: string
  model: string
  task: string
  taskEncrypted?: boolean
  status: 'unknown' | 'running' | 'idle' | 'completed' | 'failed' | 'interrupted' | 'closed'
  startedAt: number | null
  completedAt: number | null
  steps: Array<CliChatStep & { id: string; output: string; status: string; truncated?: boolean }>
  answer: string
  error: string
  historyError: string
}

export interface NativeCliTranscript {
  provider: string
  nativeThreadId: string
  sourcePath: string
  transcript: string
}

export interface CodexBalanceResult {
  ok: boolean
  providerName: string
  baseUrl: string
  balance: number | null
  currency: string
  queriedAt: number | null
  error: string | null
}

export interface CodexOfficialUsageWindow {
  usedPercent: number
  limitWindowSeconds: number | null
  resetAfterSeconds: number | null
  resetAt: number | null
}

export interface CodexOfficialUsageResult {
  ok: boolean
  planType: string
  primaryWindow: CodexOfficialUsageWindow | null
  secondaryWindow: CodexOfficialUsageWindow | null
  limitReached: boolean
  resetCreditsAvailable: number | null
  fetchedAt: number | null
  httpStatus: number | null
  error: string | null
}

export interface StartupOpenTarget {
  workspacePath: string
  filePath: string | null
}

export interface TerminalOutputPayload {
  sessionId: string
  chunk: string
  startByte: number
  endByte: number
}

export interface TerminalExitPayload {
  sessionId: string
  exitCode: number | null
}

type RawTerminalBufferSnapshot = {
  buffer?: unknown
  start_byte?: unknown
  end_byte?: unknown
  startByte?: unknown
  endByte?: unknown
  modes?: unknown
  sizes?: unknown
} | string

type RawTerminalOutputPayload = Partial<TerminalOutputPayload> & {
  session_id?: unknown
  start_byte?: unknown
  end_byte?: unknown
}

type RawTerminalExitPayload = Partial<TerminalExitPayload> & {
  session_id?: unknown
  exit_code?: unknown
}

type RawWorkspaceFilesChangedPayload = Partial<WorkspaceFilesChangedEvent> & {
  root_path?: unknown
  changed_paths?: unknown
  affected_directories?: unknown
}

const terminalTextEncoder = new TextEncoder()

export function isTauri(): boolean {
  return typeof window !== 'undefined' && ('__TAURI_INTERNALS__' in window || '__TAURI__' in window)
}

async function command<T>(name: string, args?: Record<string, unknown>): Promise<T> {
  return invoke<T>(name, args)
}

function numberFromIpc(value: unknown, fallback = 0): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'bigint') return Number(value)
  if (typeof value === 'string') {
    const parsed = Number(value)
    if (Number.isFinite(parsed)) return parsed
  }
  return fallback
}

function normalizeTerminalBufferSnapshot(value: RawTerminalBufferSnapshot): TerminalBufferSnapshot {
  if (typeof value === 'string') {
    const endByte = terminalTextEncoder.encode(value).length
    return { buffer: value, startByte: 0, endByte }
  }

  const buffer = typeof value.buffer === 'string' ? value.buffer : ''
  const bufferBytes = terminalTextEncoder.encode(buffer).length
  const endByte = numberFromIpc(value.endByte ?? value.end_byte, bufferBytes)
  const startByte = numberFromIpc(value.startByte ?? value.start_byte, Math.max(0, endByte - bufferBytes))
  const modes = typeof value.modes === 'string' ? value.modes : ''
  const sizes = normalizeTerminalSizeMarks(value.sizes)
  return {
    buffer,
    startByte,
    endByte,
    ...(modes ? { modes } : {}),
    ...(sizes.length ? { sizes } : {}),
  }
}

function normalizeTerminalSizeMarks(value: unknown): TerminalSizeMark[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((item) => {
    if (!item || typeof item !== 'object') return []
    const mark = item as { atByte?: unknown, at_byte?: unknown, cols?: unknown, rows?: unknown }
    const cols = numberFromIpc(mark.cols)
    const rows = numberFromIpc(mark.rows)
    if (cols <= 0 || rows <= 0) return []
    return [{ atByte: numberFromIpc(mark.atByte ?? mark.at_byte), cols, rows }]
  })
}

function normalizeTerminalOutputPayload(value: unknown): TerminalOutputPayload | null {
  if (!value || typeof value !== 'object') return null
  const payload = value as RawTerminalOutputPayload
  const sessionIdValue = payload.sessionId ?? payload.session_id
  const chunkValue = payload.chunk
  if (typeof sessionIdValue !== 'string' || typeof chunkValue !== 'string') return null

  const startByte = numberFromIpc(payload.startByte ?? payload.start_byte, 0)
  const rawEndByte = payload.endByte ?? payload.end_byte
  const endByte = rawEndByte == null
    ? startByte + terminalTextEncoder.encode(chunkValue).length
    : numberFromIpc(rawEndByte, startByte)
  return {
    sessionId: sessionIdValue,
    chunk: chunkValue,
    startByte,
    endByte: Math.max(endByte, startByte),
  }
}

function normalizeTerminalExitPayload(value: unknown): TerminalExitPayload | null {
  if (!value || typeof value !== 'object') return null
  const payload = value as RawTerminalExitPayload
  const sessionIdValue = payload.sessionId ?? payload.session_id
  if (typeof sessionIdValue !== 'string') return null
  const exitCodeValue = payload.exitCode ?? payload.exit_code
  return {
    sessionId: sessionIdValue,
    exitCode: exitCodeValue == null ? null : numberFromIpc(exitCodeValue, 0),
  }
}

function stringArrayFromIpc(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []
}

function normalizeWorkspaceFilesChangedPayload(value: unknown): WorkspaceFilesChangedEvent | null {
  if (!value || typeof value !== 'object') return null
  const payload = value as RawWorkspaceFilesChangedPayload
  const rootPath = payload.rootPath ?? payload.root_path
  if (typeof rootPath !== 'string' || !rootPath) return null
  return {
    rootPath,
    changedPaths: stringArrayFromIpc(payload.changedPaths ?? payload.changed_paths),
    affectedDirectories: stringArrayFromIpc(payload.affectedDirectories ?? payload.affected_directories),
    kind: typeof payload.kind === 'string' ? payload.kind : 'other',
    sequence: numberFromIpc(payload.sequence, 0),
  }
}

export interface ImageViewerRegistration {
  supported: boolean
  enabled: boolean
  legacyRegistered: boolean
  defaultSelected: boolean
}

export const backend = {
  listAutomationTasks(projectPath: string | null) {
    return command<import('./automation').AutomationTask[]>('automation_list_command', { projectPath })
  },
  saveAutomationTask(task: import('./automation').AutomationTask, projectPath: string | null) {
    return command<import('./automation').AutomationTask>('automation_save_command', { task, projectPath })
  },
  deleteAutomationTask(scope: import('./automation').AutomationScope, id: string, projectPath: string | null) {
    return command<void>('automation_delete_command', { scope, id, projectPath })
  },
  showDshWebview(url: string, bounds: { x: number; y: number; width: number; height: number }, theme?: { colorScheme: string; vars: Record<string, string> }) {
    return invoke<void>('dsh_webview_show_command', { url, ...bounds, theme })
  },
  setDshWebviewTheme(theme: { colorScheme: string; vars: Record<string, string> }) {
    return invoke<void>('dsh_webview_theme_command', { theme })
  },
  hideDshWebview() {
    return invoke<void>('dsh_webview_hide_command')
  },
  getImageViewerRegistration() {
    return command<ImageViewerRegistration>('get_image_viewer_registration_command')
  },
  setImageViewerRegistration(enabled: boolean) {
    return command<ImageViewerRegistration>('set_image_viewer_registration_command', { enabled })
  },
  getAppUpdateStatus() {
    return command<AppUpdateStatus>('get_app_update_status_command')
  },
  checkAppUpdate() {
    return command<AppUpdateStatus>('check_app_update_command')
  },
  downloadAppUpdate() {
    return command<AppUpdateStatus>('download_app_update_command')
  },
  installAppUpdate() {
    return command<AppUpdateStatus>('install_app_update_command')
  },
  queryCodexBalance() {
    return command<CodexBalanceResult>('query_codex_balance_command')
  },
  queryCodexOfficialUsage() {
    return command<CodexOfficialUsageResult>('query_codex_official_usage_command')
  },
  takeStartupOpenTarget() {
    return command<StartupOpenTarget | null>('take_startup_open_target')
  },
  openProject(path?: string) {
    return command<Workspace>('open_project', { path })
  },
  listRecentProjects() {
    return command<RecentProject[]>('list_recent_projects')
  },
  removeRecentProject(path: string) {
    return command<void>('remove_recent_project_command', { path })
  },
  getSettings() {
    return command<AppSettings>('get_app_settings')
  },
  openEditorWindow(workspace: Workspace, page?: EditorWindowPage) {
    return command<string>('open_editor_window_command', { workspace, page: page ?? null })
  },
  takeEditorWindowInbox() {
    return command<EditorWindowInbox>('take_editor_window_inbox_command')
  },
  getAppStorageInfo() {
    return command<AppStorageInfo>('get_app_storage_info_command')
  },
  listPlugins(workspace?: PluginWorkspaceContext | null) {
    return invoke<PluginListResponse>('list_plugins_command', { workspace: workspace ?? null })
  },
  readPluginAsset(pluginId: string, relativePath: string, workspace?: PluginWorkspaceContext | null) {
    return invoke<string>('read_plugin_asset_command', {
      pluginId,
      relativePath,
      workspace: workspace ?? null,
    })
  },
  execPluginShell(request: PluginShellExecRequest) {
    return invoke<PluginShellExecResult>('plugin_shell_exec_command', { request })
  },
  shutdownApp() {
    return command<void>('shutdown_app_command')
  },
  openSystemVoiceInput() {
    return command<void>('open_system_voice_input_command')
  },
  closeSystemVoiceInput() {
    return command<void>('close_system_voice_input_command')
  },
  saveSettings(settings: AppSettings) {
    return command<AppSettings>('save_app_settings', { settings })
  },
  probeChannel(config: ChannelConfig) {
    return command<ChannelProbeResult>('probe_channel_command', { config })
  },
  probeWebsiteLatency(config: ChannelConfig) {
    return command<EndpointLatencyResult[]>('probe_website_latency_command', { config })
  },
  fetchChannelModels(config: ChannelConfig) {
    return command<FetchedModel[]>('fetch_channel_models_command', { config })
  },
  detectCcSwitch() {
    return command<CcSwitchDetection>('detect_cc_switch_command')
  },
  listCcProviders() {
    return command<CcProviderInfo[]>('list_cc_providers_command')
  },
  listCcProfiles() {
    return command<CcProfilesResponse>('list_cc_profiles_command')
  },
  loadUsageStats() {
    return command<UsageStatsResponse>('load_usage_stats_command')
  },
  loadScriptUsage(projectPath: string) {
    return command<ScriptUsageResponse>('load_script_usage_command', { projectPath })
  },
  listMemos(query: MemoQuery = {}) {
    return command<MemoRecord[]>('list_memos_command', {
      query: query.text,
      category: query.category,
      createdFrom: query.createdFrom,
      createdBefore: query.createdBefore,
    })
  },
  listMemoPage(query: MemoQuery = {}, page: { cursor?: MemoCursor, backwards?: boolean, anchorId?: string } = {}) {
    return command<MemoPage>('list_memo_page_command', {
      query: query.text, category: query.category,
      createdFrom: query.createdFrom, createdBefore: query.createdBefore, order: query.order, ...page,
    })
  },
  getMemo(id: string) {
    return command<MemoRecord>('get_memo_command', { id })
  },
  memoCliData(request: MemoCliRequest) {
    return command<unknown>('memo_cli_data_command', { request })
  },
  memoCliComplete(id: string, result: unknown, error: string | null = null) {
    return command<void>('memo_cli_complete_command', { id, result: result ?? null, error })
  },
  filesCliComplete(id: string, result: unknown, error: string | null = null) {
    return command<void>('files_cli_complete_command', { id, result: result ?? null, error })
  },
  memoCliReady(ready: boolean) {
    return command<void>('memo_cli_ready_command', { ready })
  },
  createMemo(category = '') {
    return command<MemoRecord>('create_memo_command', category ? { category } : undefined)
  },
  fetchWebpageTitles(urls: string[]) {
    return command<WebpageTitle[]>('fetch_webpage_titles_command', { urls })
  },
  updateMemo(id: string, title: string, content: string, category = '', attachments: string[] = []) {
    return command<MemoRecord>('update_memo_command', { id, title, content, category, attachments })
  },
  listMemoCategories() {
    return command<string[]>('list_memo_categories_command')
  },
  createMemoCategory(name: string) {
    return command<string[]>('create_memo_category_command', { name })
  },
  saveMemoImage(projectPath: string, dataUrl: string, preferredName?: string) {
    return command<string>('save_pasted_image_command', { projectPath, dataUrl, preferredName })
  },
  deleteMemo(id: string) {
    return command<void>('delete_memo_command', { id })
  },
  listDirectory(path: string) {
    return command<DirectoryListing>('list_directory_command', { path })
  },
  fileSizes(paths: string[]) {
    return command<(number | null)[]>('file_sizes_command', { paths })
  },
  gitStatus(projectPath: string) {
    return command<GitStatus>('git_status_command', { projectPath })
  },
  gitLog(projectPath: string, limit = 80, skip = 0) {
    return command<GitCommit[]>('git_log_command', { projectPath, limit, skip })
  },
  gitCommitDetail(projectPath: string, hash: string) {
    return command<GitCommitDetail>('git_commit_detail_command', { projectPath, hash })
  },
  gitWorkingDiff(projectPath: string, path: string, oldPath?: string | null) {
    return command<GitFileDiff>('git_working_diff_command', { projectPath, path, oldPath: oldPath ?? null })
  },
  gitCommitFileDiff(projectPath: string, hash: string, path: string, oldPath?: string | null) {
    return command<GitFileDiff>('git_commit_file_diff_command', { projectPath, hash, path, oldPath: oldPath ?? null })
  },
  githubAccountStatus() {
    return command<GitHubAccountStatus>('github_account_status_command')
  },
  githubRepoList() {
    return command<GitHubRepoSummary[]>('github_repo_list_command')
  },
  gitReplayStatus() {
    return command<GitReplayStatus>('git_replay_status_command')
  },
  gitReplayPrepare(nameWithOwner: string | null, workspacePath: string | null) {
    return command<GitReplayTarget>('git_replay_prepare_command', { nameWithOwner, workspacePath })
  },
  gitReplayStart(workspaceId: string | null, repoPath: string, options: GitReplayOptions) {
    return command<TerminalSession>('git_replay_start_command', { workspaceId, repoPath, options })
  },
  listSkills(projectPath?: string | null) {
    return command<SkillCompletionItem[]>('list_skills_command', { projectPath: projectPath || null })
  },
  listSkillOverview(projectPath?: string | null) {
    return command<SkillOverviewItem[]>('list_skill_overview_command', { projectPath: projectPath || null })
  },
  listSkillManagement(projectPath?: string) {
    return command<SkillManagement>('list_skill_management_command', { projectPath: projectPath || null })
  },
  setSkillLink(projectPath: string | undefined, skillPath: string, targetId: string, enabled: boolean) {
    return command<void>('set_skill_link_command', { projectPath: projectPath || null, skillPath, targetId, enabled })
  },
  syncSkillshare(projectPath: string | undefined, scope: SkillTargetScope) {
    return command<SkillSyncResult>('sync_skillshare_command', { projectPath: projectPath || null, scope })
  },
  setSkillshareTarget(projectPath: string | undefined, targetId: string, enabled: boolean) {
    return command<void>('set_skillshare_target_command', { projectPath: projectPath || null, targetId, enabled })
  },
  importSkill(projectPath: string | undefined, scope: SkillTargetScope, folder: string) {
    return command<string>('import_skill_command', { projectPath: projectPath || null, scope, folder })
  },
  setSkillshareEnabled(projectPath: string | undefined, scope: SkillTargetScope, skillPath: string, enabled: boolean) {
    return command<SkillSyncResult>('set_skillshare_enabled_command', { projectPath: projectPath || null, scope, skillPath, enabled })
  },
  exportSkill(skillPath: string, destination: string, folder: string, format: 'folder' | 'zip' | 'rar' = 'folder') {
    return command<string>('export_skill_command', { skillPath, destination, folder, format })
  },
  listRegisteredCommands(projectPath?: string | null) {
    return command<SkillCompletionItem[]>('list_registered_commands_command', { projectPath: projectPath || null })
  },
  isFile(path: string) {
    return command<boolean>('is_file_command', { path })
  },
  mediaFileMissing(path: string) {
    return command<boolean>('media_file_missing_command', { path })
  },
  listCliPlanRequests(sessionId: string) {
    return command<import('./cliCompletion').PlanRequest[]>('list_cli_plan_requests_command', { sessionId })
  },
  readCliChatUi(sessionId: string) {
    return command<{ revision: number; lines: import('./terminalMenu').TerminalScreenLine[]; emptyPrompt: boolean; promptText?: string | null }>('read_cli_chat_ui_command', { sessionId })
  },
  getCliPlanRequest(sessionId: string, connection: number, requestId: string | number) {
    return command<import('./cliCompletion').PlanRequest | null>('get_cli_plan_request_command', { sessionId, connection, requestId })
  },
  replyCliPlan(sessionId: string, connection: number, requestId: string | number, answers: Record<string, string[]>) {
    return command<void>('reply_cli_plan_command', { sessionId, connection, requestId, answers })
  },
  resolveTerminalPath(path: string) {
    return command<{ path: string, isFile: boolean } | null>('resolve_terminal_path_command', { path })
  },
  readFile(path: string) {
    return command<string>('read_file_command', { path })
  },
  readEditorFile(path: string, encoding?: string) {
    return command<EditorFileContent>('read_editor_file_command', { path, encoding: encoding ?? null })
  },
  readImageAsDataUrl(path: string) {
    return command<string>('read_image_as_data_url_command', { path })
  },
  readOfficeFileBase64(path: string) {
    return command<string>('read_office_file_base64_command', { path })
  },
  async readMediaPreview(path: string): Promise<{ url: string; optimized: boolean }> {
    if (isTauri() && isPlayableMedia(path)) {
      const preview = await command<{ token: string; optimized: boolean }>('prepare_video_preview_command', { path })
      return { url: convertFileSrc(preview.token, 'media'), optimized: preview.optimized }
    }
    return { url: await command<string>('read_media_as_data_url_command', { path }), optimized: false }
  },
  nativeVideoSupported() {
    return isTauri() ? command<boolean>('native_video_supported_command') : Promise.resolve(false)
  },
  nativeVideo<T = void>(id: string, action: import('./nativeVideo').NativeVideoAction) {
    return command<T>('native_video_command', { id, action })
  },
  async readMediaAsDataUrl(path: string) {
    return (await backend.readMediaPreview(path)).url
  },
  saveImageDataUrl(path: string, dataUrl: string) {
    return command<string>('save_image_data_url_command', { path, dataUrl })
  },
  saveDownloadDataUrl(path: string, dataUrl: string) {
    return command<string>('save_download_data_url_command', { path, dataUrl })
  },
  savePastedImage(projectPath: string, dataUrl: string, preferredName?: string) {
    return command<string>('save_pasted_image_command', {
      projectPath,
      dataUrl,
      preferredName,
    })
  },
  savePastedText(projectPath: string, stamp: string, content: string) {
    return command<PastedTextFile>('save_pasted_text_command', { projectPath, stamp, content })
  },
  listPastedTexts(projectPath: string) {
    return command<PastedTextFile[]>('list_pasted_texts_command', { projectPath })
  },
  writeFile(path: string, content: string) {
    return command<void>('write_file_command', { path, content })
  },
  writeEditorFile(path: string, content: string, encoding: string) {
    return command<void>('write_editor_file_command', { path, content, encoding })
  },
  pickSaveFilePath(path: string) {
    return command<string | null>('pick_save_file_path_command', { path })
  },
  pickPngExportPath(sourcePath: string) {
    return command<string | null>('pick_png_export_path_command', { sourcePath })
  },
  selectFiles(path?: string) {
    return command<string[]>('select_files_command', { path })
  },
  createFile(path: string) {
    return command<void>('create_file_command', { path })
  },
  createDirectory(path: string) {
    return command<void>('create_directory_command', { path })
  },
  renamePath(path: string, newPath: string) {
    return command<void>('rename_path_command', { path, newPath })
  },
  deletePath(path: string) {
    return command<void>('delete_path_command', { path })
  },
  recyclePath(path: string) {
    return command<void>('recycle_path_command', { path })
  },
  copyPathsToDirectory(paths: string[], targetDirectory: string) {
    return command<FileOperationResult[]>('copy_paths_to_directory_command', { paths, targetDirectory })
  },
  movePathsToDirectory(paths: string[], targetDirectory: string) {
    return command<FileOperationResult[]>('move_paths_to_directory_command', { paths, targetDirectory })
  },
  copyFilesToClipboard(paths: string[]) {
    return command<void>('copy_files_to_clipboard_command', { paths })
  },
  readFilesFromClipboard() {
    return command<string[]>('read_files_from_clipboard_command')
  },
  replaceImageFromClipboard(path: string) {
    return command<void>('replace_image_from_clipboard_command', { path })
  },
  cancelProjectSearch(consumerId: string) {
    return command<void>('cancel_project_search_command', { consumerId })
  },
  searchProjectFiles(query: string, roots: string[], options: ProjectSearchOptions = {}, consumerId?: string, onMatches?: (matches: ProjectSearchResult['textMatches']) => void) {
    const onBatch = onMatches ? new Channel<ProjectSearchResult['textMatches']>() : undefined
    if (onBatch && onMatches) onBatch.onmessage = onMatches
    return command<ProjectSearchResult>(onBatch ? 'stream_project_search_command' : 'search_project_files_command', { query, roots, options, consumerId, onBatch })
  },
  listProjectScriptTools(projectPath: string, includeHidden = false) {
    return command<ScriptToolListResponse>('list_project_script_tools_command', { projectPath, includeHidden })
  },
  runProjectScriptTool(projectPath: string, toolId: string, values: Record<string, string>) {
    return command<ScriptToolRunResponse>('run_project_script_tool_command', { projectPath, toolId, values })
  },
  runProjectScriptToolStreaming(projectPath: string, toolId: string, values: Record<string, string>, onProgress: (event: { stream: 'stdout' | 'stderr'; chunk: string }) => void) {
    const channel = new Channel<{ stream: 'stdout' | 'stderr'; chunk: string }>()
    channel.onmessage = onProgress
    return command<ScriptToolRunResponse>('run_project_script_tool_streaming_command', { projectPath, toolId, values, onProgress: channel })
  },
  setActiveWorkspace(path: string | null) {
    return command<void>('set_active_workspace_command', { path })
  },
  setMobileViewState(view: import('@/types').MobileViewState) {
    return command<void>('set_mobile_view_state_command', { view })
  },
  completeMobileView(id: string, result: unknown, error: string | null = null) {
    return command<void>('complete_mobile_view_command', { id, result: result ?? null, error })
  },
  updateMobileHostConfig(config: MobileHostConfig) {
    return command<MobileHostStatus>('update_mobile_host_config_command', { config })
  },
  syncWorkspaceWatchRoots(rootPaths: string[]) {
    return command<void>('sync_workspace_watch_roots_command', { rootPaths })
  },
  syncWorkspaceWatchTargets(targets: WorkspaceWatchTarget[]) {
    return command<void>('sync_workspace_watch_targets_command', { targets })
  },
  discoverProjectInstructionFiles(projectPath: string) {
    return command<ProjectInstructionFiles>('discover_project_instruction_files_command', { projectPath })
  },
  discoverGlobalInstructionFiles() {
    return command<GlobalInstructionFile[]>('discover_global_instruction_files_command')
  },
  migrateProjectInstructionFile(
    projectPath: string,
    sourceKind: ProjectInstructionFileKind,
    targetKind: ProjectInstructionFileKind,
  ) {
    return command<ProjectInstructionMigrationResult>('migrate_project_instruction_file_command', {
      projectPath,
      sourceKind,
      targetKind,
    })
  },
  detectCliEnvironments() {
    return command<CliProviderEnvironment[]>('detect_cli_environments_command')
  },
  ensureMobileHostConfig() {
    return command<MobileHostConfig>('ensure_mobile_host_config_command')
  },
  mobileHostStatus() {
    return command<MobileHostStatus>('mobile_host_status_command')
  },
  createMobilePairing(address?: string) {
    return command<{ link: string; qrSize: number; qrPath: string; validSeconds: number }>('create_mobile_pairing_command', { address })
  },
  listMobilePairedDevices() {
    return command<{ deviceId: string; label: string }[]>('list_mobile_paired_devices_command')
  },
  revokeMobilePairedDevice(deviceId: string) {
    return command<void>('revoke_mobile_paired_device_command', { deviceId })
  },
  mobileDevice(request: { operation: string; deviceId?: string; apkPath?: string }) {
    return command<{ apkUpdate?: MobileApkInfo | null; installed?: boolean; autoConnect?: boolean; devices?: { deviceId: string; state: string; model: string; transport?: 'usb' | 'wifi' }[]; debug?: { deviceId: string; displayId: number; running: boolean }[]; cdpUrl?: string }>('mobile_device_command', { request })
  },
  startMobileHost(config?: MobileHostConfig) {
    return command<MobileHostStatus>('start_mobile_host_command', { config })
  },
  stopMobileHost() {
    return command<MobileHostStatus>('stop_mobile_host_command')
  },
  createTerminalSession(workspaceId: string | null, providerKind: TerminalProviderKind, cwd: string, initialPrompt?: string) {
    return command<TerminalSession>('create_terminal_session_command', {
      workspaceId,
      providerKind,
      cwd,
      initialPrompt,
    })
  },
  resumeCliConversation(
    workspaceId: string | null,
    providerKind: TerminalProviderKind,
    cwd: string,
    nativeSessionId: string,
  ) {
    return command<TerminalSession>('resume_cli_conversation_command', {
      workspaceId,
      providerKind,
      cwd,
      nativeSessionId,
    })
  },
  openExternalCli(providerKind: TerminalProviderKind, cwd: string) {
    return command<void>('open_external_cli_command', { providerKind, cwd })
  },
  openExternalCliSession(sessionId: string) {
    return command<void>('open_external_cli_session_command', { sessionId })
  },
  selectDirectory(path?: string) {
    return command<string | null>('select_directory_command', { path })
  },
  getExtensionProjects(projectPath: string) {
    return command<ExtensionProject[]>('get_extension_projects_command', { projectPath })
  },
  saveExtensionProjects(projectPath: string, projects: ExtensionProject[]) {
    return command<void>('save_extension_projects_command', { projectPath, projects })
  },
  listExtensionProjectRoots(projectPath: string, feature: 'commands' | 'scriptTools' | 'editors') {
    return command<string[]>('list_extension_project_roots_command', { projectPath, feature })
  },
  writeTerminalInput(sessionId: string, input: string) {
    return command<void>('write_terminal_input_command', { sessionId, input })
  },
  codexChatAction(sessionId: string, action: CodexChatAction) {
    return command<CodexChatActionResult | null>('codex_chat_action_command', { sessionId, action })
  },
  listCodexSideChats(sessionId: string) {
    return command<CodexSideChat[] | null>('codex_chat_action_command', { sessionId, action: { kind: 'sideList' } })
  },
  readCodexSideChat(sessionId: string, threadId: string) {
    return command<CodexSideTranscript | null>('codex_chat_action_command', { sessionId, action: { kind: 'sideTranscript', threadId } })
  },
  openCodexSideChat(sessionId: string) {
    return command<(CodexChatActionResult & { threadId?: string }) | null>('codex_chat_action_command', { sessionId, action: { kind: 'sideOpen' } })
  },
  sendCodexSideMessage(sessionId: string, threadId: string, text: string) {
    return command<CodexChatActionResult | null>('codex_chat_action_command', { sessionId,
      action: { kind: 'sideSend', threadId, text, clientId: crypto.randomUUID() } })
  },
  resizeTerminal(sessionId: string, cols: number, rows: number, force = false) {
    return command<void>('resize_terminal_session_command', { sessionId, cols, rows, force })
  },
  async getTerminalBuffer(sessionId: string, after?: number) {
    const snapshot = await command<RawTerminalBufferSnapshot>('get_terminal_buffer_command', after === undefined ? { sessionId } : { sessionId, after })
    return normalizeTerminalBufferSnapshot(snapshot)
  },
  listWorkspacePromptHistory(projectPath: string) {
    return command<CliConversationMessage[]>('list_workspace_prompt_history_command', { projectPath })
  },
  loadCliHistory() {
    return command<CliHistorySnapshot>('load_cli_history_command')
  },
  refreshCliHistory() {
    return command<CliHistorySnapshot>('refresh_cli_history_command')
  },
  recordCliHistoryMessage(input: {
    content: string
    timestamp: string
    cwd?: string | null
    sessionId: string
  }) {
    return command<void>('record_cli_history_message_command', input)
  },
  readTerminalChatPage(sessionId: string, revision: string | null, limit: number, known: Record<string, string>) {
    return command<{ revision: string; hasMore: boolean; versions: Record<string, string>; order: string[]; transcript: CliChatTranscript | null } | null>('read_terminal_chat_page_command', { sessionId, revision, limit, known })
  },
  readTerminalChat(sessionId: string) {
    return command<CliChatTranscript | null>('read_terminal_chat_command', { sessionId })
  },
  readTerminalChatControls(sessionId: string) {
    return command<CliChatControls>('read_terminal_chat_controls_command', { sessionId })
  },
  listCliHistoryModels(provider: string) {
    return command<CliChatModelOption[]>('list_cli_history_models_command', { provider })
  },
  readCliHistoryControls(provider: string, cwd: string) {
    return command<CliChatControls>('read_cli_history_controls_command', { provider, cwd })
  },
  getNativeCliTranscript(sessionId: string) {
    return command<NativeCliTranscript | null>('get_native_cli_transcript_command', { sessionId })
  },
  listWorkspaceCliConversations(projectPath: string) {
    return command<CliNativeConversationSummary[]>('list_workspace_cli_conversations_command', { projectPath })
  },
  listCliConversations(refresh = false) {
    return command<CliNativeConversationSummary[]>('list_cli_conversations_command', { refresh })
  },
  readCliConversationChat(projectPath: string, sourcePath: string, limit = 40) {
    return command<CliChatTranscript>('read_cli_conversation_chat_command', { projectPath, sourcePath, limit })
  },
  readCodexSubagentChat(projectPath: string, parentSource: string | null, threadId: string, limit: number, sessionId?: string) {
    return command<CodexSubagentTranscript>('read_codex_subagent_chat_command', { projectPath, parentSource, threadId, limit, sessionId })
  },
  readCliChatContent(projectPath: string, sourcePath: string, reference: CliChatContentRef, offset = 0, sessionId?: string) {
    return command<CliChatContentPage>('read_cli_chat_content_command', { projectPath, sourcePath, reference, offset, sessionId })
  },
  readWorkspaceCliConversation(projectPath: string, sourcePath: string) {
    return command<CliNativeConversationDetail>('read_workspace_cli_conversation_command', {
      projectPath,
      sourcePath,
    })
  },
  listLiveTerminalSessionIds() {
    return command<string[]>('list_live_terminal_session_ids_command')
  },
  restoreAgentSessions(workspaceId: string | null, projectPath: string) {
    return command<TerminalSession[]>('restore_agent_sessions_command', { workspaceId, projectPath })
  },
  closeTerminal(sessionId: string, terminateProcess = false) {
    return command<void>('close_terminal_session_command', { sessionId, terminateProcess })
  },
  closeTerminalSessionsForWorkspace(workspaceId: string) {
    return command<void>('close_terminal_sessions_for_workspace_command', { workspaceId })
  },
  openPath(path: string, createDirectory?: boolean) {
    return command<void>('open_path_command', { path, createDirectory })
  },
  openFileWithApp(path: string) {
    return command<void>('open_file_with_app_command', { path })
  },
  openUrl(url: string) {
    return command<void>('open_url_command', { url })
  },
  openHtmlPreview(workspaceRoot: string, path: string, owner: string, draft: string | null) {
    return command<string>('open_html_preview', { workspaceRoot, path, owner, draft })
  },
  closeHtmlPreviewDraft(url: string, owner: string) {
    return command<void>('close_html_preview_draft', { url, owner })
  },
  onCliChatChanged(handler: (sessionId: string) => void): Promise<UnlistenFn> {
    return listen<string>('cli-chat-changed', event => { if (typeof event.payload === 'string') handler(event.payload) })
  },
  onCliTurnCompleted(handler: (sessionId: string, conversationId: string) => void): Promise<UnlistenFn> {
    return listen<[string, string]>('cli-turn-completed', event => handler(...event.payload))
  },
}

export function onTerminalOutput(handler: (event: TerminalOutputPayload) => void): Promise<UnlistenFn> {
  return listen('terminal-output', (event) => {
    const payload = normalizeTerminalOutputPayload(event.payload)
    if (payload) handler(payload)
  })
}

export function onTerminalExit(handler: (event: TerminalExitPayload) => void): Promise<UnlistenFn> {
  return listen('terminal-exit', (event) => {
    const payload = normalizeTerminalExitPayload(event.payload)
    if (payload) handler(payload)
  })
}

export function onWorkspaceFilesChanged(handler: (event: WorkspaceFilesChangedEvent) => void): Promise<UnlistenFn> {
  return listen('workspace-files-changed', (event) => {
    const payload = normalizeWorkspaceFilesChangedPayload(event.payload)
    if (payload) handler(payload)
  })
}

export function onGlobalPluginFilesChanged(handler: (paths: string[]) => void): Promise<UnlistenFn> {
  return listen('global-plugin-files-changed', (event) => {
    handler(Array.isArray(event.payload) ? event.payload.filter((path): path is string => typeof path === 'string') : [])
  })
}
