<script setup lang="ts">
import { computed, nextTick, onMounted, onBeforeUnmount, ref, watch } from 'vue'
import { Capacitor, SystemBars, SystemBarType } from '@capacitor/core'
import { useMobilePages } from './useMobilePages'
import MobileSessions from './MobileSessions.vue'
import MobileSettings from './MobileSettings.vue'
import MobileCode from './MobileCode.vue'
import MobileHtml from './MobileHtml.vue'
import MobileMarkdown from './MobileMarkdown.vue'
import MobileMediaViewer from './MobileMediaViewer.vue'
import MobileTableReader from './MobileTableReader.vue'
import { isMobileWorkspaceFile, type MobileFileTarget } from './mobilePreviewLinks'
import MobileUiPreview from './MobileUiPreview.vue'
import NoticeDetail from './NoticeDetail.vue'
import { isSuperhighUiPath } from '@/lib/superhighUi'
import CliProviderIcon from '@/components/icons/CliProviderIcon.vue'
import { takeSessionNotice, useMobileNotices } from './mobileNotices'
import { chatWorkspaceKey } from '@/lib/chatHistory'
import { discoverPairedComputer, PairingFailure, pairingBridge, redeemPairingCode, rememberPairedAddress, scanPairingCode, verifyPairedComputer, type PairedComputer } from './mobilePairing'
import {
  AlertTriangle, ArrowLeft, ArrowUpToLine, ChevronsUpDown, MoreHorizontal,
  FolderOpen, FoldVertical, FileCode2,
  RefreshCw,
  Search,
  X,
} from 'lucide-vue-next'

import { applyTheme, registerCustomThemes, THEMES } from '@/lib/theme'
import { applyFontStyle, registerCustomFonts, registerCustomFontStyles } from '@/lib/fontStyles'
import { applyMarkdownHeadingColors, clearMarkdownHeadingColors } from '@/lib/markdownHeadingColors'
import { MobileHostApi, MobileHostError, normalizeHostBaseUrl, type MobileNoticeDetail, type MobilePreferences } from '@/lib/hostApi'
import { extensionFromPath, fileNameFromPath, inferLanguage, isPreviewableImage, isMediaVideo } from '@/lib/path'
import { fileIconTone, fileIconComponents } from '@/lib/fileIcons'
import type {
  CliViewMode,
  DirectoryListing,
  FileEntry,
  MobileHostApiStatus,
  ProjectFileMatch,
  ProjectSearchResult,
  RecentProject,
  TextSearchMatch,
  ThemeTokens,
} from '@/types'

const CONNECTION_STORAGE_KEY = 'super-high-mobile-connection'
const CLI_VIEW_MODE_STORAGE_KEY = 'super-high-mobile-cli-view-mode'
const hostedPage = window.location.pathname.startsWith('/mobile/')
const nativeApp = Capacitor.isNativePlatform() || !!(window as Window & { SuperHighVoice?: unknown }).SuperHighVoice
const nativePairing = pairingBridge()

type ConnectionAttempt = { baseUrl: string; token: string; fallbackUrl?: string; computer?: PairedComputer; paired?: boolean }

type FileViewer = MobileFileTarget & { name: string } & ({
  type: 'image' | 'video'
} | {
  type: 'text'
  content: string
  language: string
  renderMarkdown?: boolean
  renderHtml?: boolean
  renderUi?: boolean
})

const baseUrl = ref('')
const token = ref('')
const connectionAddress = ref('')
const connectionPhase = ref<'idle' | 'checking' | 'discovering' | 'connected' | 'unavailable' | 'identity' | 'authorization'>('idle')
const openConnectionSettings = ref(false)
const pairingBusy = ref(false)
let pairedSession = false
const activeConnection = ref<{ baseUrl: string; token: string } | null>(null)
const connectionEpoch = ref(0)
let connectionAttempt = 0
let reconnectTimer: ReturnType<typeof setTimeout> | undefined
let pendingConnection: ConnectionAttempt | null = null
const status = ref<MobileHostApiStatus | null>(null)
const recentProjects = ref<RecentProject[]>([])
const activeProject = ref<RecentProject | null>(null)
const currentPath = ref('')
const listing = ref<DirectoryListing | null>(null)
const expandedDirectories = ref<string[]>([])
const childListings = ref<Record<string, DirectoryListing>>({})
const directoryBusy = ref<string[]>([])
const directoryErrors = ref<Record<string, string>>({})
const treeScroller = ref<HTMLElement | null>(null)
const treeScrollTop = ref(0)
const explorerAtTop = computed(() => treeScrollTop.value <= 0)
watch(treeScroller, element => { if (element) element.scrollTop = treeScrollTop.value }, { flush: 'post' })
const visibleFileRows = computed(() => {
  const rows: { entry: FileEntry; depth: number }[] = []
  function append(entries: FileEntry[], depth: number) {
    for (const entry of entries) {
      rows.push({ entry, depth })
      if (entry.type === 'directory' && expandedDirectories.value.includes(entry.path)) append(childListings.value[entry.path]?.entries ?? [], depth + 1)
    }
  }
  append(listing.value?.entries ?? [], 0)
  return rows
})

function scrollExplorerTop() {
  treeScrollTop.value = 0
  if (treeScroller.value) treeScroller.value.scrollTop = 0
}

function resetFileTree() {
  scrollExplorerTop()
  expandedDirectories.value = []
  childListings.value = {}
  directoryBusy.value = []
  directoryErrors.value = {}
}
const viewer = ref<FileViewer | null>(null)
const markdownRendered = ref(localStorage.getItem('super-high-mobile-markdown-rendered') !== '0')
const htmlRendered = ref(localStorage.getItem('super-high-mobile-html-rendered') !== '0')
const searchQuery = ref('')
const { page, offset, gestures } = useMobilePages(() => settingsOpen.value || projectPickerOpen.value || !!noticeId.value)
const codePage = ref<HTMLElement | null>(null)
watch(page, (next, previous) => {
  if (previous === 'code' && next !== 'code') {
    cancelFileRead()
    codePage.value?.querySelector('video')?.pause()
  }
}, { flush: 'sync' })
const drawerOpen = computed(() => page.value === 'sessions')
const sessionsView = ref<InstanceType<typeof MobileSessions> | null>(null)
const settingsOpen = ref(false)
const settingsView = ref<InstanceType<typeof MobileSettings> | null>(null)
const dismissedApk = ref('')
watch(() => status.value?.apkUpdate?.sha256, () => { dismissedApk.value = '' })
function showApkUpdate() {
  settingsOpen.value = true
  settingsView.value?.showUpdate()
}
const cliViewMode = ref<CliViewMode>(localStorage.getItem(CLI_VIEW_MODE_STORAGE_KEY) === 'work' ? 'work' : 'chat')
watch(cliViewMode, mode => localStorage.setItem(CLI_VIEW_MODE_STORAGE_KEY, mode))
localStorage.removeItem('super-high-mobile-theme')
const cachedTheme = localStorage.getItem('super-high-mobile-theme-cache') || 'dark'
const appearance = ref({ theme: THEMES[cachedTheme] ? cachedTheme : 'dark', fontSize: 14 })
const appliedFontStyleId = ref('anthropic')
const fontCatalogRevision = ref<string>()
let fontStyleRequest: { id: string; revision?: string; client: MobileHostApi } | undefined
const customThemes = ref<ThemeTokens[]>([])
const themeRevision = ref(0)
let themeCatalog = '[]'
const hiddenCliProviderIds = ref<string[]>([])
const workspaceDrafts = ref(new Map<string, string>())
const draftKey = computed(() => activeProject.value?.path ?? '')
const messageDraft = computed({
  get: () => workspaceDrafts.value.get(draftKey.value) ?? '',
  set: text => { workspaceDrafts.value.set(draftKey.value, text) },
})
const preferencesBusy = ref(false)
let preferencesTimer: ReturnType<typeof setTimeout> | undefined
let preferencesGeneration = 0
let preferencesRequest = 0
let preferencesDisposed = false
let viewRequest: symbol | undefined
let mobileActionGeneration = 0
let hostUnavailable = false
let directoryRequest = 0
function acceptPreferences(value: Partial<MobilePreferences>) {
  if (value.markdownHeadingColorsEnabled === false) clearMarkdownHeadingColors()
  else applyMarkdownHeadingColors()
  const nextCatalog = value.customThemes === undefined ? themeCatalog : JSON.stringify(value.customThemes)
  const catalogChanged = nextCatalog !== themeCatalog
  if (catalogChanged) {
    themeCatalog = nextCatalog
    customThemes.value = registerCustomThemes(value.customThemes ?? [])
    themeRevision.value++
  }
  if (value.themeId && (THEMES[value.themeId] || customThemes.value.some(theme => theme.id === value.themeId))
      && (catalogChanged || value.themeId !== appearance.value.theme)) {
    appearance.value.theme = value.themeId
    localStorage.setItem('super-high-mobile-theme-cache', value.themeId)
    applyTheme(value.themeId)
  }
  if (value.fontStyleId) void syncMobileFontStyle(value.fontStyleId, value.fontCatalogRevision)
  if (value.hiddenCliProviderIds) hiddenCliProviderIds.value = value.hiddenCliProviderIds
}
applyTheme(appearance.value.theme)
applyFontStyle('anthropic')

async function syncMobileFontStyle(id: string, revision?: string) {
  if (id === appliedFontStyleId.value && revision === fontCatalogRevision.value) {
    fontStyleRequest = undefined
    return
  }
  const client = api.value
  if (fontStyleRequest?.id === id && fontStyleRequest.revision === revision && fontStyleRequest.client === client) return
  const request = { id, revision, client }
  fontStyleRequest = request
  try {
    const payload = await client.fontStyle()
    if (request !== fontStyleRequest || client !== api.value || payload.fontStyleId !== id
        || (revision !== undefined && payload.fontCatalogRevision !== revision)) return
    const customFonts = registerCustomFonts(payload.customFonts)
    const customStyles = registerCustomFontStyles(payload.customFontStyles, customFonts)
    appliedFontStyleId.value = applyFontStyle(id, customFonts, customStyles).id
    fontCatalogRevision.value = revision
  } catch {
    // Keep the active style and retry on the next poll.
  } finally {
    if (request === fontStyleRequest) fontStyleRequest = undefined
  }
}
async function syncPreferences() {
  clearTimeout(preferencesTimer)
  const epoch = preferencesGeneration
  const request = ++preferencesRequest
  const client = api.value
  const action = mobileActionGeneration
  if (!connected.value || preferencesDisposed) return
  try {
    const next = await client.status()
    if (epoch === preferencesGeneration && request === preferencesRequest && action === mobileActionGeneration && !preferencesDisposed && !preferencesBusy.value) {
      status.value = next
      acceptPreferences(next)
      const valid = () => epoch === preferencesGeneration && request === preferencesRequest && action === mobileActionGeneration && !preferencesDisposed
      if (hostUnavailable) {
        hostUnavailable = false
        connectionPhase.value = 'connected'
        await sessionsView.value?.refresh()
        if (!valid()) return
      }
      try {
        await refreshVisibleTree(valid)
      } catch (error) {
        if (valid()) errorMessage.value = formatError(error)
      }
    }
  } catch (error) {
    if (epoch === preferencesGeneration && request === preferencesRequest && !preferencesDisposed) {
      hostUnavailable = true
      if (error instanceof MobileHostError && [401, 403].includes(error.status)) {
        status.value = null
        activeConnection.value = null
        settingsOpen.value = true
        openConnectionSettings.value = true
        connectionPhase.value = 'authorization'
        errorMessage.value = '连接凭据已失效，请重新连接电脑。'
        return
      }
      connectionPhase.value = 'unavailable'
      if (pairedSession && nativePairing && hostedPage) {
        window.location.replace('http://localhost/?recover=1')
        return
      }
    }
  }
  if (epoch === preferencesGeneration && request === preferencesRequest && !preferencesDisposed) preferencesTimer = setTimeout(() => void syncPreferences(), 3000)
}
function resumePreferences() {
  if (document.visibilityState !== 'visible') return
  if (pendingConnection && !loading.value) void connect(pendingConnection)
  else void syncPreferences()
}
async function updatePreferences(value: { themeId?: string; hiddenCliProviderIds?: string[] }) {
  if (!connected.value) { acceptPreferences({ themeId: value.themeId, hiddenCliProviderIds: hiddenCliProviderIds.value }); return }
  const epoch = ++preferencesGeneration
  clearTimeout(preferencesTimer)
  preferencesBusy.value = true
  errorMessage.value = ''
  try {
    const next = await api.value.updatePreferences(value)
    if (epoch === preferencesGeneration && !preferencesDisposed) acceptPreferences(next)
  } catch (error) {
    if (epoch === preferencesGeneration) errorMessage.value = formatError(error)
  } finally {
    if (epoch === preferencesGeneration && !preferencesDisposed) { preferencesBusy.value = false; void syncPreferences() }
  }
}
watch(activeConnection, () => {
  hostUnavailable = false
  preferencesGeneration += 1
  preferencesBusy.value = false
  clearTimeout(preferencesTimer)
  if (activeConnection.value) void syncPreferences()
})
const projectPickerOpen = ref(false)
const projectDialog = ref<HTMLElement | null>(null)
const projectPickerButton = ref<HTMLButtonElement | null>(null)
let projectPickerTrigger: HTMLElement | undefined
watch(projectPickerOpen, open => {
  if (open) projectDialog.value?.focus()
  else {
    if (projectPickerTrigger?.isConnected) projectPickerTrigger.focus()
    else projectPickerButton.value?.focus()
    projectPickerTrigger = undefined
  }
}, { flush: 'post' })

function trapProjectDialogFocus(event: KeyboardEvent) {
  if (event.key !== 'Tab') return
  const buttons = projectDialog.value?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')
  if (!buttons?.length) return
  const first = buttons[0]
  const last = buttons[buttons.length - 1]
  if (event.shiftKey && (document.activeElement === first || document.activeElement === projectDialog.value)) {
    event.preventDefault()
    last.focus()
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault()
    first.focus()
  }
}
const searchResults = ref<ProjectSearchResult | null>(null)
const loading = ref(false)
const errorMessage = ref('')
const connected = computed(() => !!status.value)
const api = computed(() => new MobileHostApi(activeConnection.value ?? { baseUrl: '', token: '' }))
function projectOrigin(project: RecentProject | null) {
  const connection = activeConnection.value
  if (!connection || !project) return connection?.baseUrl ?? ''
  const host = status.value?.workspaceHosts?.find(item => samePath(item.path, project.path))
  if (!host) return connection.baseUrl
  const url = new URL(connection.baseUrl)
  url.port = String(host.port)
  return url.origin
}
const workspaceApiBaseUrl = computed(() => projectOrigin(activeProject.value))
function projectApi(project: RecentProject) {
  return new MobileHostApi({ baseUrl: projectOrigin(project), token: activeConnection.value?.token ?? '' })
}
const { banners: noticeBanners, dismiss: dismissNotice, noticeText } = useMobileNotices(api, connected, activeConnection)
const noticeId = ref<string | null>(null)
const noticeDialog = ref<HTMLDialogElement | null>(null)
watch([api, connected], () => { noticeId.value = null })
watch(noticeId, id => {
  const dialog = noticeDialog.value
  if (id && dialog && !dialog.open) dialog.showModal()
  if (!id && dialog?.open) dialog.close()
}, { flush: 'post' })

const workspaceApi = computed(() => new MobileHostApi({
  baseUrl: workspaceApiBaseUrl.value,
  token: activeConnection.value?.token ?? '',
}))

// Android can deliver the intent before the paired Host page has even loaded.
function consumeNoticeRequest() {
  if (!connected.value || loading.value) return
  const id = takeSessionNotice()
  if (id) void openNoticeSession(id)
}
watch([connected, loading], consumeNoticeRequest, { flush: 'post' })

async function openNoticeSession(target: string | MobileNoticeDetail) {
  noticeId.value = null
  const client = api.value
  const epoch = connectionEpoch.value
  const action = ++mobileActionGeneration
  const current = () => !preferencesDisposed && epoch === connectionEpoch.value && client === api.value && action === mobileActionGeneration
  try {
    const detail = typeof target === 'string' ? await client.noticeDetail(target) : target
    if (!current()) return
    if (!detail.workspace || !detail.sessionId) throw new Error('通知没有关联的会话')
    const key = chatWorkspaceKey(detail.workspace)
    const matches = (item: RecentProject) => chatWorkspaceKey(item.path) === key
    if (!recentProjects.value.some(matches)) {
      const projects = await client.listRecentProjects()
      if (!current()) return
      recentProjects.value = projects
    }
    const project = recentProjects.value.find(matches)
    if (!project) throw new Error('通知对应的工作区已不可用')
    // Resolve the exact target before leaving the current workspace or its draft.
    const sessions = await projectApi(project).listTerminals()
    if (!current()) return
    const session = sessions.find(item => item.id === detail.sessionId && chatWorkspaceKey(item.cwd) === key)
    if (!session) throw new Error('通知对应的会话已关闭或不可用')
    await selectProject(project, true, action)
    await nextTick()
    if (!current() || !activeProject.value || !matches(activeProject.value)) return
    settingsOpen.value = false
    projectPickerOpen.value = false
    errorMessage.value = ''
    sessionsView.value?.openNoticeSession(session)
  } catch (cause) {
    if (current()) errorMessage.value = formatError(cause)
  }
}

async function refreshVisibleTree(valid: () => boolean) {
  if (!loading.value && page.value === 'code' && !viewer.value && !projectPickerOpen.value && activeProject.value) {
    const path = listing.value?.path ?? activeProject.value.path
    const request = directoryRequest
    const updated = await workspaceApi.value.listDirectory(path)
    if (valid() && !loading.value && request === directoryRequest && samePath(currentPath.value, path)) listing.value = updated
    if (!valid() || request !== directoryRequest) return
    const expanded = visibleFileRows.value.filter(({ entry }) => entry.type === 'directory' && expandedDirectories.value.includes(entry.path) && !directoryBusy.value.includes(entry.path))
    await Promise.allSettled(expanded.map(async ({ entry }) => {
      try {
        const next = await workspaceApi.value.listDirectory(entry.path)
        if (valid() && request === directoryRequest) {
          childListings.value[entry.path] = next
          delete directoryErrors.value[entry.path]
        }
      } catch (error) {
        if (valid() && request === directoryRequest) directoryErrors.value[entry.path] = formatError(error)
      }
    }))
  }
}

onMounted(() => {
  // The fragment is a one-time handoff and must not remain in browser history.
  const handoff = new URLSearchParams(window.location.hash.slice(1))
  const disconnected = !hostedPage && handoff.get('disconnect') === '1'
  if (disconnected) {
    localStorage.removeItem(CONNECTION_STORAGE_KEY)
    nativePairing?.forget()
    window.history.replaceState(null, '', window.location.pathname + window.location.search)
  }
  const recovering = nativeApp && !hostedPage && !disconnected && handoff.get('recovery') === '1'
  const handedToken = hostedPage || recovering ? handoff.get('token') : null
  if (handedToken !== null) {
    window.history.replaceState(null, '', window.location.pathname + window.location.search)
  }
  const saved = localStorage.getItem(CONNECTION_STORAGE_KEY)
  let fallbackUrl: string | undefined
  let computer: PairedComputer | undefined
  if (saved) {
    try {
      const parsed = JSON.parse(saved) as Partial<ConnectionAttempt>
      if (typeof parsed.baseUrl === 'string') baseUrl.value = parsed.baseUrl
      if (typeof parsed.token === 'string') token.value = parsed.token
      if (nativeApp && !hostedPage && typeof parsed.fallbackUrl === 'string') fallbackUrl = parsed.fallbackUrl
      if (nativePairing && !hostedPage && parsed.computer?.key && parsed.computer.hostId && parsed.computer.deviceId) computer = parsed.computer
      if (nativePairing && hostedPage) pairedSession = parsed.paired === true
    } catch {
      localStorage.removeItem(CONNECTION_STORAGE_KEY)
    }
  }
  if (hostedPage) {
    baseUrl.value = window.location.origin
    if (handedToken !== null) {
      token.value = handedToken
      pairedSession = !!nativePairing && handoff.get('paired') === '1'
    }
  } else if (recovering && handoff.get('baseUrl') && handedToken) {
    baseUrl.value = normalizeHostBaseUrl(handoff.get('baseUrl')!)
    token.value = handedToken
    fallbackUrl = normalizeHostBaseUrl(handoff.get('fallbackUrl') ?? '') || undefined
    localStorage.setItem(CONNECTION_STORAGE_KEY, JSON.stringify({ baseUrl: baseUrl.value, token: token.value, fallbackUrl }))
    settingsOpen.value = true
  }
  const pairingAction = handoff.get('pair')
  if (nativePairing && !hostedPage && pairingAction) {
    window.history.replaceState(null, '', window.location.pathname + window.location.search)
    settingsOpen.value = true
    openConnectionSettings.value = true
    if (pairingAction === 'scan') void scanForComputer()
    return
  }
  if (computer) { settingsOpen.value = true; openConnectionSettings.value = true }
  if (baseUrl.value.trim() && token.value.trim()) void connect({ baseUrl: baseUrl.value, token: token.value, fallbackUrl, computer })
})

async function pairComputer(input: string) {
  if (!nativePairing || hostedPage || pairingBusy.value) return
  clearTimeout(reconnectTimer)
  pendingConnection = null
  const attempt = ++connectionAttempt
  pairingBusy.value = true
  loading.value = false
  errorMessage.value = ''
  connectionPhase.value = 'checking'
  try {
    const paired = await redeemPairingCode(input)
    if (attempt === connectionAttempt && !preferencesDisposed) await connect(paired)
  } catch (error) {
    if (attempt === connectionAttempt && !preferencesDisposed) {
      showConnectionFailure(error)
      if (!(error instanceof PairingFailure)) connectionPhase.value = 'idle'
    }
  } finally { pairingBusy.value = false }
}

async function scanForComputer() {
  if (!nativePairing || pairingBusy.value) return
  if (hostedPage) {
    window.location.assign('http://localhost/#pair=scan')
    return
  }
  pairingBusy.value = true
  let code: string | null = null
  try { code = await scanPairingCode() }
  catch (error) { if (!preferencesDisposed) errorMessage.value = formatError(error) }
  finally { pairingBusy.value = false }
  if (code && !preferencesDisposed) await pairComputer(code)
}

function showConnectionFailure(error: unknown, secret?: string) {
  const message = formatError(error)
  errorMessage.value = secret ? message.split(secret).join('[令牌已隐藏]') : message
  connectionPhase.value = isAuthenticationError(error) ? 'authorization'
    : error instanceof PairingFailure && error.stage === 'identity' ? 'identity' : 'unavailable'
}

async function connect(retry?: ConnectionAttempt) {
  clearTimeout(reconnectTimer)
  pendingConnection = null
  const normalized = normalizeHostBaseUrl(retry?.baseUrl ?? baseUrl.value)
  const candidateToken = (retry?.token ?? token.value).trim()
  if (!normalized || !candidateToken) {
    errorMessage.value = '需要填写 Host 地址和令牌'
    return
  }

  loading.value = true
  errorMessage.value = ''
  const attempt = ++connectionAttempt
  if (!retry) pairedSession = false
  const candidate: ConnectionAttempt = { baseUrl: normalized, token: candidateToken, fallbackUrl: retry?.fallbackUrl, computer: retry?.computer, paired: pairedSession || undefined }
  const superseded = () => attempt !== connectionAttempt || preferencesDisposed
  const addresses = candidate.fallbackUrl ? [normalized, candidate.fallbackUrl] : [normalized]
  let hasDiscovered = false
  try {
    let verified: { status: MobileHostApiStatus; api: MobileHostApi } | undefined
    for (const address of addresses) {
      const client = new MobileHostApi({ baseUrl: address, token: candidateToken })
      connectionAddress.value = address
      connectionPhase.value = 'checking'
      try {
        if (candidate.computer) await verifyPairedComputer(address, candidate.computer)
        if (superseded()) return
        const next = await client.status()
        if (superseded()) return
        if ((nativeApp && !hostedPage) || (hostedPage && new URL(address).origin !== window.location.origin)) {
          await client.checkMobilePage()
          if (superseded()) return
          if (candidate.computer) {
            if (!address.startsWith('http://127.0.0.1:')) candidate.baseUrl = address
            if (!await rememberPairedAddress(address)) throw new Error('手机未能保存配对信息')
            if (superseded()) return
          } else if (!retry) nativePairing?.forget()
          localStorage.setItem(CONNECTION_STORAGE_KEY, JSON.stringify(candidate))
          const page = new URL('/mobile/', address)
          page.hash = new URLSearchParams({ token: candidateToken }).toString()
          if (candidate.computer) page.hash += '&paired=1'
          window.location.assign(page.href)
          return
        }
        verified = { status: next, api: client }
        break
      } catch (error) {
        if (superseded()) return
        if (address === addresses.at(-1) && candidate.computer && !hasDiscovered && !isAuthenticationError(error)) {
          hasDiscovered = true
          connectionPhase.value = 'discovering'
          const discovered = await discoverPairedComputer(candidate.computer.hostId)
          if (superseded()) return
          addresses.push(...new Set(discovered.filter(url => !addresses.includes(url))))
        }
        if (address === addresses.at(-1) || isAuthenticationError(error)) throw error
      }
    }
    if (!verified) return
    const { status: nextStatus, api: candidateApi } = verified
    const projects = await candidateApi.listRecentProjects()
    if (superseded()) return
    localStorage.setItem(CONNECTION_STORAGE_KEY, JSON.stringify(candidate))
    if (activeConnection.value && activeConnection.value.baseUrl !== candidate.baseUrl) workspaceDrafts.value.clear()
    activeConnection.value = candidate
    connectionPhase.value = 'connected'
    baseUrl.value = normalized
    connectionEpoch.value += 1
    status.value = nextStatus
    acceptPreferences({ ...nextStatus, customThemes: nextStatus.customThemes ?? [] })
    recentProjects.value = projects
    activeProject.value = null
    listing.value = null
    viewer.value = null
    searchResults.value = null
    const activePath = nextStatus.activeProjectPath
    const savedPath = localStorage.getItem('super-high-mobile-workspace')
    const savedProject = savedPath ? projects.find(p => samePath(p.path, savedPath)) : undefined
    const desktopProject = activePath ? projects.find(p => samePath(p.path, activePath)) ?? { path: activePath, name: fileNameFromPath(activePath), lastOpenedAt: '' } : undefined
    const selected = savedProject ?? desktopProject ?? projects[0]
    if (selected) await selectProject(selected, false)
    settingsOpen.value = false
    page.value = 'chat'
  } catch (error) {
    if (!superseded()) {
      showConnectionFailure(error, candidate.token)
      const authenticationFailed = isAuthenticationError(error)
      if (!candidate.computer && recoveringEndpoint(candidate.baseUrl, candidate.fallbackUrl) && !authenticationFailed) {
        errorMessage.value = '正在等待电脑连接恢复。可使用无线 ADB 或 USB；也可在连接设置中改用电脑局域网地址。'
      }
      if (!activeConnection.value && !authenticationFailed) {
        pendingConnection = candidate
        reconnectTimer = setTimeout(() => void connect(candidate), 3000)
      }
    }
  } finally {
    if (attempt === connectionAttempt) loading.value = false
  }
}

function isAuthenticationError(error: unknown) {
  return (error instanceof MobileHostError && [401, 403].includes(error.status))
    || (error instanceof PairingFailure && error.stage === 'authorization')
}

function recoveringEndpoint(url: string, fallbackUrl?: string) {
  return nativeApp && !hostedPage && (!!fallbackUrl || url.startsWith('http://127.0.0.1:'))
}

async function refreshProjects() {
  if (!connected.value) return connect()
  loading.value = true
  errorMessage.value = ''
  try {
    recentProjects.value = await api.value.listRecentProjects()
  } catch (error) {
    errorMessage.value = formatError(error)
  } finally {
    loading.value = false
  }
}

async function selectProject(project: RecentProject, manual = true, action = ++mobileActionGeneration) {
  if (manual && activeProject.value && samePath(activeProject.value.path, project.path)) {
    projectPickerOpen.value = false
    return
  }
  const request = ++directoryRequest
  const epoch = connectionEpoch.value
  cancelFileRead()
  loading.value = true
  errorMessage.value = ''
  try {
    // Validate the target on its owning host without changing the paired endpoint or desktop focus.
    const next = await projectApi(project).listDirectory(project.path)
    if (request !== directoryRequest || epoch !== connectionEpoch.value || preferencesDisposed || action !== mobileActionGeneration) return
    resetFileTree()
    listing.value = next
    currentPath.value = next.path
    activeProject.value = project
    localStorage.setItem('super-high-mobile-workspace', project.path)
    projectPickerOpen.value = false
    viewer.value = null
    searchResults.value = null
    searchQuery.value = ''
    if (manual && page.value !== 'code') page.value = 'chat'
  } catch (error) {
    if (request !== directoryRequest || epoch !== connectionEpoch.value || preferencesDisposed) return
    if (!manual) {
      activeProject.value = project
      currentPath.value = project.path
    }
    errorMessage.value = formatError(error)
  } finally {
    if (request === directoryRequest && epoch === connectionEpoch.value) loading.value = false
  }
}

async function openEntry(entry: FileEntry) {
  if (entry.type === 'directory') {
    if (expandedDirectories.value.includes(entry.path)) {
      expandedDirectories.value = expandedDirectories.value.filter(path => path !== entry.path)
      return
    }
    expandedDirectories.value.push(entry.path)
    if (directoryBusy.value.includes(entry.path)) return
    const request = directoryRequest
    const epoch = connectionEpoch.value
    directoryBusy.value.push(entry.path)
    delete directoryErrors.value[entry.path]
    try {
      const next = await workspaceApi.value.listDirectory(entry.path)
      if (request === directoryRequest && epoch === connectionEpoch.value && !preferencesDisposed) childListings.value[entry.path] = next
    } catch (error) {
      if (request === directoryRequest && epoch === connectionEpoch.value) directoryErrors.value[entry.path] = formatError(error)
    } finally {
      if (request === directoryRequest && epoch === connectionEpoch.value) directoryBusy.value = directoryBusy.value.filter(path => path !== entry.path)
    }
    return
  }
  await openFile(entry.path)
}

async function openFile(reference: string | MobileFileTarget) {
  const target = typeof reference === 'string' ? { kind: 'file' as const, path: reference } : reference
  const { path } = target
  const root = activeProject.value?.path
  if (!root || !isMobileWorkspaceFile(path, root)) {
    errorMessage.value = '文件不在当前手机工作区内。'
    return
  }
  mobileActionGeneration++
  cancelFileRead()
  const epoch = connectionEpoch.value
  const client = workspaceApi.value
  errorMessage.value = ''
  const name = fileNameFromPath(path)
  const media = isPreviewableImage(path) ? 'image' : isMediaVideo(path) ? 'video' : null
  if (media) {
    page.value = 'code'
    viewer.value = { ...target, name, type: media }
    return
  }
  const request = Symbol()
  viewRequest = request
  loading.value = true
  try {
    const content = await client.readTextFile(path)
    if (request !== viewRequest || epoch !== connectionEpoch.value || preferencesDisposed) return
    page.value = 'code'
    const language = inferLanguage(path)
    viewer.value = {
      ...target,
      name,
      type: 'text',
      content,
      language,
      renderMarkdown: language === 'markdown' && markdownRendered.value,
      renderHtml: isHtmlFile(path) && htmlRendered.value,
      renderUi: isSuperhighUiPath(path),
    }
  } catch (error) {
    if (request === viewRequest && epoch === connectionEpoch.value) errorMessage.value = formatError(error)
  } finally {
    if (request === viewRequest && epoch === connectionEpoch.value) cancelFileRead()
  }
}

function isHtmlFile(path: string) {
  return ['.html', '.htm', '.xhtml'].includes(extensionFromPath(path))
}

function toggleHtmlRender() {
  const file = viewer.value
  if (file?.type !== 'text' || !isHtmlFile(file.path)) return
  file.renderHtml = !file.renderHtml
  htmlRendered.value = file.renderHtml
  localStorage.setItem('super-high-mobile-html-rendered', file.renderHtml ? '1' : '0')
}

function toggleMarkdownRender() {
  if (viewer.value?.type === 'text' && viewer.value.language === 'markdown') {
    viewer.value.renderMarkdown = !viewer.value.renderMarkdown
    markdownRendered.value = viewer.value.renderMarkdown
    localStorage.setItem('super-high-mobile-markdown-rendered', markdownRendered.value ? '1' : '0')
  }
}

function cancelFileRead() {
  if (!viewRequest) return
  viewRequest = undefined
  loading.value = false
}

function openExplorer() {
  cancelFileRead()
  viewer.value = null
  page.value = 'code'
}

function handleSystemBack(event: Event) {
  if (event.defaultPrevented) return
  const dialog = document.activeElement?.closest<HTMLDialogElement>('dialog[open]')
    ?? document.querySelector<HTMLDialogElement>('dialog[open]')
  if (dialog) dialog.close()
  else if (settingsOpen.value) settingsView.value?.goBack()
  else if (projectPickerOpen.value) projectPickerOpen.value = false
  else if (page.value !== 'chat') page.value = 'chat'
  else if (viewRequest) cancelFileRead()
  else return
  event.preventDefault()
}

function goBackToProjects(trigger?: HTMLElement) {
  projectPickerTrigger = trigger
  projectPickerOpen.value = true
  void refreshProjects()
}


async function runSearch() {
  const project = activeProject.value
  const query = searchQuery.value.trim()
  if (!project || !query) {
    searchResults.value = null
    return
  }
  loading.value = true
  errorMessage.value = ''
  try {
    const results = await workspaceApi.value.search(project.path, query)
    if (activeProject.value === project && query === searchQuery.value.trim()) searchResults.value = results
  } catch (error) {
    errorMessage.value = formatError(error)
  } finally {
    loading.value = false
  }
}

function disconnect() {
  cancelFileRead()
  page.value = 'chat'
  workspaceDrafts.value.clear()
  resetFileTree()
  directoryRequest++
  clearTimeout(reconnectTimer)
  pendingConnection = null
  connectionAttempt += 1
  connectionEpoch.value += 1
  activeConnection.value = null
  fontStyleRequest = undefined
  appliedFontStyleId.value = 'anthropic'
  fontCatalogRevision.value = undefined
  applyFontStyle('anthropic')
  loading.value = false
  status.value = null
  activeProject.value = null
  listing.value = null
  viewer.value = null
  recentProjects.value = []
  searchResults.value = null
  errorMessage.value = ''
  token.value = ''
  pairedSession = false
  connectionPhase.value = 'idle'
  connectionAddress.value = ''
  localStorage.removeItem(CONNECTION_STORAGE_KEY)
  nativePairing?.forget()
  if (nativeApp && hostedPage) window.location.replace('http://localhost/#disconnect=1')
}

function updateViewport() {
  const viewport = window.visualViewport
  document.documentElement.style.setProperty('--mobile-viewport-height', `${viewport?.height ?? window.innerHeight}px`)
  document.documentElement.style.setProperty('--mobile-viewport-top', `${viewport?.offsetTop ?? 0}px`)
}

onMounted(() => {
  if (Capacitor.isNativePlatform()) {
    void SystemBars.hide({ bar: SystemBarType.StatusBar }).catch(() => { /* Older shells hide the status bar natively. */ })
  }
  updateViewport()
  window.addEventListener('superhigh:back', handleSystemBack)
  window.addEventListener('superhigh:open-notice-session', consumeNoticeRequest)
  document.addEventListener('visibilitychange', resumePreferences)
  window.visualViewport?.addEventListener('resize', updateViewport)
  window.visualViewport?.addEventListener('scroll', updateViewport)
})
onBeforeUnmount(() => {
  connectionAttempt += 1
  clearTimeout(reconnectTimer)
  pendingConnection = null
  preferencesDisposed = true
  fontStyleRequest = undefined
  preferencesGeneration += 1
  clearTimeout(preferencesTimer)
  window.removeEventListener('superhigh:back', handleSystemBack)
  window.removeEventListener('superhigh:open-notice-session', consumeNoticeRequest)
  document.removeEventListener('visibilitychange', resumePreferences)
  window.visualViewport?.removeEventListener('resize', updateViewport)
  window.visualViewport?.removeEventListener('scroll', updateViewport)
})

function formatError(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function samePath(left: string, right: string): boolean {
  return left.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
    === right.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
}


function resultTitle(result: ProjectFileMatch | TextSearchMatch): string {
  return fileNameFromPath(result.path)
}
</script>

<template>
  <MobileTableReader>
  <main class="mobile-app">
    <div v-if="status?.apkUpdate && dismissedApk !== status.apkUpdate.sha256 && !settingsOpen && !projectPickerOpen" class="mobile-apk-offer">
      <button class="mobile-text-button" type="button" @click="showApkUpdate">电脑提供了手机更新 · {{ status.apkUpdate.version }}</button>
      <button class="mobile-icon-button" type="button" aria-label="稍后更新" @click="dismissedApk = status.apkUpdate.sha256"><X :size="16" /></button>
    </div>
    <div v-if="noticeBanners.length" class="mobile-notice-stack" aria-live="polite">
      <button v-for="notice in noticeBanners" :key="notice.key" type="button" class="mobile-notice" @click="noticeId = notice.noticeId; dismissNotice(notice.key)">
        <CliProviderIcon :provider="notice.provider" :size="16" />
        <span><strong>{{ noticeText(notice).title }}</strong><small>{{ noticeText(notice).meta }}</small><em v-if="noticeText(notice).body">{{ noticeText(notice).body }}</em></span>
      </button>
    </div>
    <dialog ref="noticeDialog" class="mobile-notice-detail" aria-label="通知详情" @close="noticeId = null">
      <NoticeDetail v-if="noticeId" :key="noticeId" :host="{ api, id: noticeId }" @close="noticeId = null" @open-session="openNoticeSession" />
    </dialog>
    <div v-if="errorMessage && !settingsOpen && !projectPickerOpen" class="mobile-error" role="alert"><AlertTriangle :size="16" /><span>{{ errorMessage }}</span><button class="mobile-icon-button" @click="errorMessage = ''" aria-label="关闭提示"><X :size="14" /></button></div>
    <div class="mobile-pages" :data-page="page" :class="{ dragging: offset }" :style="{ '--swipe': offset + 'px' }"
      :inert="settingsOpen || projectPickerOpen" v-on="gestures">
      <div class="mobile-track">
        <aside class="mobile-conversations" aria-label="会话" :inert="!drawerOpen">
          <div id="mobile-cli-launchers" />
          <footer class="mobile-account-row">
            <button ref="projectPickerButton" class="mobile-workspace-picker" type="button" aria-label="选择历史工作区" :title="activeProject?.path" @click="connected ? goBackToProjects() : settingsOpen = true">
              <FolderOpen :size="19" /><span>{{ activeProject?.name || (connected ? '选择工作区' : '连接电脑') }}</span><ChevronsUpDown :size="15" />
            </button>
            <button class="mobile-icon-button" type="button" aria-label="打开工作区资源管理器" @click="openExplorer"><FileCode2 :size="18" /></button>
            <button class="mobile-icon-button" type="button" aria-label="账号与设置" @click="settingsOpen = true"><MoreHorizontal :size="21" /></button>
          </footer>
        </aside>
        <div class="mobile-center" :inert="page !== 'chat'">
          <MobileSessions ref="sessionsView" launcher-target :drawer-open="drawerOpen"
            :key="`${connectionEpoch}:${activeProject?.path ?? 'disconnected'}:${workspaceApiBaseUrl}`"
            :api="workspaceApi" :root="activeProject?.path ?? ''" :connected="connected" mode="ai" :view-mode="cliViewMode"
            :theme="appearance.theme" :theme-revision="themeRevision" :font-style-id="appliedFontStyleId" :font-catalog-revision="fontCatalogRevision" :font-size="appearance.fontSize"
            :hidden-cli-provider-ids="hiddenCliProviderIds" :initial-draft="messageDraft" @draft-change="messageDraft = $event"
            @open-file="openFile" @choose-workspace="goBackToProjects" @connect="settingsOpen = true" @open-sessions="page = 'sessions'" @return-chat="page = 'chat'" />
        </div>
        <button v-if="drawerOpen" class="mobile-drawer-backdrop" type="button" aria-label="收起会话" @click="page = 'chat'" />
        <section ref="codePage" class="mobile-code-page" aria-label="代码预览" :inert="page !== 'code'">
          <header class="mobile-topbar mobile-explorer-header">
            <button v-if="viewer" class="mobile-icon-button" type="button" aria-label="关闭文件" title="返回资源管理器" @click="openExplorer"><ArrowLeft :size="19" /></button>
            <strong class="mobile-title">{{ viewer?.name || activeProject?.name || '资源管理器' }}</strong>
            <template v-if="!viewer && connected && activeProject">
              <button class="mobile-icon-button" type="button" aria-label="返回顶部" :disabled="explorerAtTop" @click="scrollExplorerTop"><ArrowUpToLine :size="18" /></button>
              <button class="mobile-icon-button" type="button" aria-label="收起所有文件夹" :disabled="!expandedDirectories.length" @click="expandedDirectories = []"><FoldVertical :size="17" /></button>
            </template>
            <button class="mobile-icon-button" type="button" :aria-label="viewer ? '关闭代码预览' : '关闭资源管理器'" @click="page = 'chat'"><X :size="19" /></button>
          </header>
          <div v-show="!viewer" class="mobile-drawer">
            <div v-if="!connected" class="mobile-section"><p class="mobile-empty">连接电脑后浏览真实工作区文件。</p><button class="mobile-primary-button" type="button" @click="settingsOpen = true">账号管理 · 连接电脑</button></div>
            <section v-else-if="!activeProject" class="mobile-section">
              <div class="mobile-section-header"><strong>工作区</strong><button class="mobile-text-button" type="button" :disabled="loading" @click="refreshProjects"><RefreshCw :size="15" />刷新</button></div>
              <button v-for="project in recentProjects" :key="project.path" class="mobile-project-row" type="button" @click="selectProject(project)"><FolderOpen :size="18" /><span><strong>{{ project.name }}</strong><small>{{ project.path }}</small></span></button>
              <p v-if="!recentProjects.length" class="mobile-empty">电脑端还没有历史工作区。</p>
            </section>
            <section v-if="connected && activeProject" ref="treeScroller" class="mobile-section project-browser" @scroll="treeScrollTop = ($event.target as HTMLElement).scrollTop">

              <form class="mobile-search" @submit.prevent="runSearch">
                <Search :size="16" />
                <input v-model="searchQuery" type="search" placeholder="搜索文件和内容" />
                <button type="submit" :disabled="loading || !searchQuery.trim()">搜索</button>
              </form>

              <div v-if="searchResults" class="mobile-search-results">
                <button
                  v-for="result in searchResults.files"
                  :key="`file-${result.path}`"
                  class="mobile-result-row"
                  type="button"
                  @click="openFile(result.path)"
                >
                  <span class="tree-kind-icon" :class="fileIconTone(result.path)" aria-hidden="true"><component :is="fileIconComponents[fileIconTone(result.path)]" :size="16" /></span>
                  <span>
                    <strong>{{ resultTitle(result) }}</strong>
                    <small>{{ result.relativePath }}</small>
                  </span>
                </button>
                <button
                  v-for="match in searchResults.textMatches"
                  :key="`text-${match.path}-${match.lineNumber}-${match.column}`"
                  class="mobile-result-row"
                  type="button"
                  @click="openFile(match.path)"
                >
                  <Search :size="16" />
                  <span>
                    <strong>{{ resultTitle(match) }}:{{ match.lineNumber }}</strong>
                    <small>{{ match.preview }}</small>
                  </span>
                </button>
              </div>

              <div class="mobile-path">{{ currentPath }}</div>
              <div class="mobile-file-list" role="tree" aria-label="工作区文件树">
                <template v-for="{ entry, depth } in visibleFileRows" :key="entry.path">
                <button
                  class="mobile-file-row"
                  type="button"
                  role="treeitem"
                  :aria-level="depth + 1"
                  :aria-expanded="entry.type === 'directory' ? expandedDirectories.includes(entry.path) : undefined"
                  :aria-busy="directoryBusy.includes(entry.path)"
                  :style="{ paddingLeft: `${8 + depth * 14}px` }"
                  :title="entry.path"
                  @click="openEntry(entry)"
                >
                  <span class="mobile-tree-disclosure" aria-hidden="true">{{ entry.type === 'directory' ? directoryBusy.includes(entry.path) ? '…' : expandedDirectories.includes(entry.path) ? '▾' : '▸' : '' }}</span>
                  <FolderOpen v-if="entry.type === 'directory'" :size="18" />
                  <span v-else class="tree-kind-icon" :class="fileIconTone(entry.path, entry.extension)" aria-hidden="true"><component :is="fileIconComponents[fileIconTone(entry.path, entry.extension)]" :size="18" /></span>
                  <span>
                    <strong>{{ entry.name }}</strong>
                  </span>
                </button>
                <p v-if="expandedDirectories.includes(entry.path) && directoryErrors[entry.path]" class="mobile-tree-status" role="alert">{{ directoryErrors[entry.path] }}</p>
                <p v-else-if="expandedDirectories.includes(entry.path) && !directoryBusy.includes(entry.path) && childListings[entry.path]?.entries.length === 0" class="mobile-tree-status">空文件夹</p>
                </template>
              </div>
            </section>

          </div>
          <section v-if="viewer" class="mobile-viewer" :class="{ 'mobile-viewer-media': viewer.type !== 'text' }">
            <MobileMediaViewer v-if="viewer.type !== 'text'" :key="`${workspaceApiBaseUrl}:${viewer.path}`" :api="workspaceApi" :path="viewer.path" :name="viewer.name" :kind="viewer.type" />
            <template v-else>
            <div class="mobile-viewer-meta">
              <span>{{ viewer.path }}</span>
              <button v-if="isSuperhighUiPath(viewer.path)" type="button" class="mobile-file-type" :aria-pressed="!!viewer.renderUi" :aria-label="viewer.renderUi ? '切换 IUI 原文' : '渲染 IUI'" @click="viewer.renderUi = !viewer.renderUi">IUI</button>
              <button v-else-if="viewer.language === 'markdown'" type="button" class="mobile-file-type" :aria-pressed="!!viewer.renderMarkdown" :aria-label="viewer.renderMarkdown ? '切换 Markdown 原文' : '渲染 Markdown'" :title="viewer.renderMarkdown ? '切换原文' : '渲染 Markdown'" @click="toggleMarkdownRender">MARKDOWN</button>
              <button v-else-if="isHtmlFile(viewer.path)" type="button" class="mobile-file-type" :aria-pressed="!!viewer.renderHtml" :aria-label="viewer.renderHtml ? '切换 HTML 原文' : '渲染 HTML'" @click="toggleHtmlRender">HTML</button>
              <code v-else>{{ viewer.language.toUpperCase() }}</code>
            </div>
            <MobileUiPreview v-if="viewer.renderUi && activeProject" :key="viewer.path" :api="workspaceApi" :root="activeProject.path" :path="viewer.path" :content="viewer.content" />
            <MobileHtml v-else-if="viewer.renderHtml && activeProject" :key="viewer.path" :api="workspaceApi" :root="activeProject.path" :path="viewer.path" :source="viewer.content" :anchor="viewer.anchor" @open-file="openFile" @error="errorMessage = $event" />
            <MobileMarkdown v-else-if="viewer.renderMarkdown" :key="viewer.path" :file="viewer" :content="viewer.content" @open-file="openFile" />
            <MobileCode v-else :content="viewer.content" :language="viewer.language" :position="viewer" />
            </template>
          </section>
        </section>
      </div>
    </div>
    <div v-if="projectPickerOpen" class="mobile-workspace-modal" @click.self="projectPickerOpen = false" @keydown.esc="projectPickerOpen = false">
      <section ref="projectDialog" class="mobile-workspace-dialog" role="dialog" aria-modal="true" aria-label="历史工作区" tabindex="-1" @keydown="trapProjectDialogFocus">
        <header class="mobile-topbar"><strong class="mobile-title">历史工作区</strong><button class="mobile-icon-button" type="button" aria-label="刷新历史工作区" :disabled="loading" @click="refreshProjects"><RefreshCw :size="16" /></button><button class="mobile-icon-button" type="button" aria-label="关闭历史工作区" @click="projectPickerOpen = false"><X :size="18" /></button></header>
        <div v-if="errorMessage" class="mobile-error" role="alert">{{ errorMessage }}</div>
        <div class="mobile-workspace-options"><button v-for="project in recentProjects" :key="project.path" class="mobile-project-row" type="button" :aria-current="activeProject && samePath(activeProject.path, project.path) ? 'true' : undefined" @click="selectProject(project)"><FolderOpen :size="18" /><span><strong>{{ project.name }}</strong><small>{{ project.path }}</small></span></button><p v-if="!recentProjects.length" class="mobile-empty">电脑端还没有历史工作区。</p></div>
      </section>
    </div>
    <MobileSettings ref="settingsView" v-show="settingsOpen" v-model:base-url="baseUrl" v-model:token="token" v-model:view-mode="cliViewMode" :api="api" :connected="connected" :status="status" :loading="loading" :error-message="errorMessage" :scan-available="!!nativePairing" :paste-pairing-available="!!nativePairing && !hostedPage" :pairing-busy="pairingBusy" :show-connection="openConnectionSettings" :connection-address="connectionAddress" :connection-phase="connectionPhase" @pair-scan="scanForComputer" @pair-link="pairComputer" @close="settingsOpen = false; openConnectionSettings = false" @connect="connect()" @disconnect="disconnect" :theme-id="appearance.theme" :custom-themes="customThemes" :hidden-cli-provider-ids="hiddenCliProviderIds" :preferences-busy="preferencesBusy" @font-size="appearance.fontSize = $event" @update-preferences="updatePreferences" />
  </main>
  </MobileTableReader>
</template>



