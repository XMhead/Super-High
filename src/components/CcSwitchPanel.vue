<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { Copy, ExternalLink, RefreshCw } from 'lucide-vue-next'
import { backend, type CcSwitchDetection } from '@/lib/tauri'

const props = defineProps<{ preview?: boolean }>()
const detection = ref<CcSwitchDetection>()
const loading = ref(false)
const error = ref('')
const copyStatus = ref('')
const releaseUrl = 'https://github.com/farion1231/cc-switch/releases/latest'
const databaseLabels: Record<CcSwitchDetection['databaseStatus'], string> = {
  ready: '可只读访问', missing: '未找到数据库', unreadable: '无法读取', incompatible: '数据库结构不兼容',
}

const windowsCommand = `$release = Invoke-RestMethod 'https://api.github.com/repos/farion1231/cc-switch/releases/latest' -ErrorAction Stop
$suffix = if ([Runtime.InteropServices.RuntimeInformation]::OSArchitecture -eq 'Arm64') { 'Windows-arm64.msi' } else { 'Windows.msi' }
$msi = $release.assets | Where-Object name -like "*-$suffix" | Select-Object -First 1
if (-not $msi) { throw "最新版缺少 $suffix" }
$file = Join-Path $env:TEMP $msi.name
Invoke-WebRequest $msi.browser_download_url -OutFile $file -UseBasicParsing -ErrorAction Stop
msiexec.exe /i $file`
const install = computed(() => {
  const fallback = /windows/i.test(navigator.userAgent) ? 'windows' : /macintosh/i.test(navigator.userAgent) ? 'macos' : 'linux'
  switch (detection.value?.platform ?? fallback) {
    case 'windows': return { title: 'Windows · PowerShell', command: windowsCommand, hint: '下载 GitHub 最新版 MSI 并打开安装向导。便携版可从发布页下载。' }
    case 'macos': return { title: 'macOS · Homebrew', command: 'brew install --cask cc-switch', hint: '也可从 GitHub 最新发布页下载 DMG。' }
    default: return { title: 'Arch Linux · paru', command: 'paru -S cc-switch-bin', hint: 'Debian、Ubuntu 和 Fedora 用户可从 GitHub 发布页下载对应架构的 DEB 或 RPM。' }
  }
})

async function refresh() {
  if (props.preview || loading.value) return
  loading.value = true
  error.value = ''
  try {
    detection.value = await backend.detectCcSwitch()
  } catch (cause) {
    detection.value = undefined
    error.value = String(cause)
  } finally { loading.value = false }
}
onMounted(refresh)

async function copyCommand() {
  try {
    await navigator.clipboard.writeText(install.value.command)
    copyStatus.value = '已复制安装指令'
  } catch {
    copyStatus.value = '复制失败，请选择并复制下方指令。'
  }
}
</script>

<template>
  <section class="settings-content-section cc-switch-panel" aria-label="CC Switch">
    <div class="settings-section-heading">
      <div class="section-title">CC Switch</div>
      <button class="ghost-button small" :disabled="preview || loading" @click="refresh"><RefreshCw :size="13" />重新检测</button>
    </div>
    <div class="settings-block settings-row-group" aria-live="polite">
      <div v-if="preview || loading || error" class="settings-option-row">
        <span class="settings-path">{{ preview ? '在桌面应用查看本机识别结果。' : loading ? '正在检测…' : '检测失败：' + error }}</span>
      </div>
      <template v-else-if="detection">
        <div class="settings-option-row">
          <div class="settings-main"><strong class="settings-subtitle">桌面程序</strong><span v-if="detection.executablePath" class="settings-path">{{ detection.executablePath }}</span></div>
          <span class="settings-value">{{ detection.executablePath ? '已识别' : '未找到程序' }}</span>
        </div>
        <div class="settings-option-row">
          <div class="settings-main"><strong class="settings-subtitle">本地数据库</strong><span v-if="detection.databasePath" class="settings-path">{{ detection.databasePath }}</span></div>
          <span class="settings-value">{{ databaseLabels[detection.databaseStatus] }}</span>
        </div>
      </template>
    </div>
    <p class="settings-footnote">Super High 从 CC Switch 数据库只读加载渠道配置和用量记录。首次安装后，打开 CC Switch 并配置服务商，再重新检测。</p>
    <div class="settings-block">
      <div class="settings-option-row">
        <div class="settings-main"><strong class="settings-subtitle">{{ install.title }} 安装指令</strong><span class="settings-path">{{ install.hint }}</span></div>
        <button class="ghost-button small" @click="copyCommand"><Copy :size="13" />复制指令</button>
      </div>
      <pre class="install-command">{{ install.command }}</pre>
      <span v-if="copyStatus" role="status" class="settings-path">{{ copyStatus }}</span>
      <a class="release-link" :href="releaseUrl" target="_blank" rel="noopener noreferrer"><ExternalLink :size="13" />GitHub 最新发布</a>
    </div>
  </section>
</template>

<style scoped>
.cc-switch-panel .settings-main { min-width: 0; }
.cc-switch-panel .settings-value, .cc-switch-panel button { flex: none; }
.cc-switch-panel .settings-path { overflow-wrap: anywhere; }
.install-command { margin: 0; font: 12px/1.5 var(--font-mono); white-space: pre-wrap; overflow-wrap: anywhere; user-select: text; }
.release-link { align-self: flex-start; display: inline-flex; align-items: center; gap: 6px; font-size: 12px; color: var(--color-accent-blue); }
</style>
