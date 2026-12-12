<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'

import { fontStyleCssVariables } from '@/lib/fontStyles'
import { mountScriptToolExtension, updateScriptToolTheme } from '@/lib/scriptToolExtension'
import { buildSurfaceVars, getTheme, themeToCssVariables } from '@/lib/theme'
import { backend } from '@/lib/tauri'
import { useWorkspaceStore } from '@/stores/workspace'
import type { ScriptToolDescriptor } from '@/types'

const props = defineProps<{ tool: ScriptToolDescriptor }>()

const store = useWorkspaceStore()
const extensionHost = ref<HTMLDivElement | null>(null)
const content = ref('')
const error = ref('')
const workspaceRoot = computed(() => store.workspace?.rootPath ?? '')
let loadVersion = 0
const theme = computed(() => {
  const current = getTheme(store.settings.themeId)
  const variables = Object.entries({
    ...themeToCssVariables(current),
    ...buildSurfaceVars(current.id),
    ...fontStyleCssVariables(store.settings.fontStyleId, store.settings.customFonts, store.settings.customFontStyles),
  }).map(([name, value]) => `${name}:${value};`).join('')
  return { scheme: current.type, variables }
})

function formatError(value: unknown) {
  return value instanceof Error ? value.message : String(value)
}

async function loadExtension() {
  const version = ++loadVersion
  const rootPath = workspaceRoot.value
  const uiPath = props.tool.uiPath
  content.value = ''
  error.value = ''
  if (!rootPath || !uiPath) return
  try {
    const result = await backend.readFile(props.tool.uiAbsolutePath || `${rootPath.replace(/[\\/]+$/, '')}/${uiPath}`)
    if (version === loadVersion) content.value = result
  } catch (loadError) {
    if (version === loadVersion) error.value = `未加载脚本扩展 UI：${formatError(loadError)}`
  }
}

function mountExtensionDocument() {
  const host = extensionHost.value
  const workspace = workspaceRoot.value
  const tool = props.tool
  if (!host || !content.value || !workspace) return
  mountScriptToolExtension(host, content.value, tool, {
    workspace,
    run: (values, onProgress) => onProgress
      ? backend.runProjectScriptToolStreaming(workspace, tool.id, values, onProgress)
      : backend.runProjectScriptTool(workspace, tool.id, values),
    copy: async (text) => {
      if (!navigator.clipboard?.writeText) throw new Error('当前环境不支持写入剪贴板。')
      await navigator.clipboard.writeText(text)
      store.showActivityMessage('已复制')
    },
    notify: (message, level) => {
      if (level === 'error') store.showErrorMessage(message)
      else store.showActivityMessage(message)
    },
    openFile: async (path, lineNumber, column) => {
      store.setWorkspaceSurface('project')
      const opened = await store.openFile(path)
      if (opened && lineNumber) {
        window.setTimeout(() => window.dispatchEvent(new CustomEvent('superhigh:reveal-editor-position', {
          detail: { path, lineNumber, column },
        })), 100)
      }
    },
  }, theme.value.scheme, theme.value.variables)
}

watch(() => [workspaceRoot.value, props.tool.id, props.tool.uiPath, props.tool.uiAbsolutePath], () => { void loadExtension() }, { immediate: true })
watch(content, () => { void nextTick(mountExtensionDocument) }, { flush: 'post' })
watch(theme, ({ scheme, variables }) => {
  const host = extensionHost.value
  if (host) updateScriptToolTheme(host, scheme, variables)
})
</script>

<template>
  <section class="script-tool-extension" :aria-label="`${tool.displayName} 扩展 UI`">
    <div v-if="error" class="script-tool-extension-error">{{ error }}</div>
    <div v-else ref="extensionHost" class="script-tool-extension-host" />
  </section>
</template>

<style scoped>
.script-tool-extension { min-width: 0; min-height: 0; overflow: auto; background: var(--color-bg-primary); }
.script-tool-extension-host { min-height: 100%; }
.script-tool-extension-error { margin: 12px; padding: 10px; border: 1px solid var(--surface-accent-red-border); border-radius: 4px; color: var(--color-accent-red); background: var(--surface-accent-red-soft); font-size: 12px; line-height: 1.45; }
</style>
