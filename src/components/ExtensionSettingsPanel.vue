<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { FileCode2, FolderOpen, LayoutTemplate, Play, RefreshCw, Search, Terminal, Trash2 } from 'lucide-vue-next'
import { appConfirm } from '@/lib/appDialog'
import { appDataDirectory, globalEditorDirectory, loadEditorCatalog, openEditor, projectEditorDirectory, type EditorCatalogEntry } from '@/lib/editorCatalog'
import { normalizePath } from '@/lib/path'
import { SOURCE_SCOPE_LABELS, type SourceScope } from '@/lib/sourceScopes'
import { backend, type ExtensionProject } from '@/lib/tauri'
import { useWorkspaceStore } from '@/stores/workspace'
import type { ScriptToolDescriptor, ScriptToolListResponse, ScriptToolRunResponse } from '@/types'
import ScriptToolExtensionPanel from './ScriptToolExtensionPanel.vue'
import SourceBadge from './SourceBadge.vue'

const props = defineProps<{ preview?: boolean }>()
const store = useWorkspaceStore()
const root = computed(() => store.workspace?.rootPath)
const editors = ref<EditorCatalogEntry[]>([])
const registry = ref<ScriptToolListResponse>()
const references = ref<ExtensionProject[]>([])
const dataDirectory = ref('')
const loading = ref(false)
const saving = ref(false)
const editorError = ref('')
const toolError = ref('')
const referenceError = ref('')
const tab = ref<'editors' | 'tools' | 'references'>('editors')
const catalogError = computed(() => tab.value === 'editors' ? editorError.value : toolError.value)
const scope = ref<SourceScope | 'all'>('all')
const query = ref('')
const selectedTool = ref<ScriptToolDescriptor>()
const runValues = ref<Record<string, string>>({})
const runResult = ref<ScriptToolRunResponse>()
const running = ref(false)
const runError = ref('')
let catalogRequest = 0
let runRequest = 0

const features = [
  { key: 'commands', label: '项目指令' },
  { key: 'scriptTools', label: '脚本工具' },
  { key: 'editors', label: '编辑器' },
] as const
const tabs = computed(() => [
  { id: 'editors' as const, label: '编辑器', count: editors.value.length },
  { id: 'tools' as const, label: '脚本工具', count: registry.value?.tools.length ?? 0 },
  { id: 'references' as const, label: '项目引用', count: references.value.length },
])
const toolScope = (tool: ScriptToolDescriptor) => tool.scope ?? 'project'
const includesQuery = (...values: (string | undefined)[]) => {
  const needle = query.value.trim().toLocaleLowerCase()
  return values.some(value => value?.toLocaleLowerCase().includes(needle))
}
const displayedEditors = computed(() => editors.value.filter(editor => (scope.value === 'all' || editor.scope === scope.value) && includesQuery(editor.title, editor.id, editor.entry, editor.path)))
const displayedTools = computed(() => (registry.value?.tools ?? []).filter(tool => (scope.value === 'all' || toolScope(tool) === scope.value) && includesQuery(tool.displayName, tool.id, tool.sourcePath)))
const relevantScopes = computed<SourceScope[]>(() => tab.value === 'tools' ? ['global', 'project'] : ['system', 'global', 'project'])
const parameters = computed(() => selectedTool.value?.parameters?.filter(parameter => parameter.literal == null) ?? [])
const locationRows = computed(() => {
  const locations = tab.value === 'editors'
    ? { project: root.value && `${projectEditorDirectory(root.value)}/editor.json`, global: dataDirectory.value && `${globalEditorDirectory(dataDirectory.value)}/editor.json` }
    : { project: registry.value?.configPath, global: registry.value?.globalConfigPath }
  return (['project', 'global'] as const).filter(source => scope.value === 'all' || scope.value === source)
    .flatMap(source => {
      const path = locations[source]
      return path ? [{ source, path }] : []
    })
})

function selectTab(value: typeof tab.value) {
  tab.value = value
  scope.value = 'all'
  query.value = ''
}

async function refresh() {
  const request = ++catalogRequest
  const workspace = root.value
  editorError.value = ''
  toolError.value = ''
  referenceError.value = ''
  if (props.preview) return
  loading.value = true
  const [directory, catalog, projects, tools] = await Promise.allSettled([
    appDataDirectory(), loadEditorCatalog(workspace),
    workspace ? backend.getExtensionProjects(workspace) : Promise.resolve([]),
    workspace ? backend.listProjectScriptTools(workspace, true) : Promise.resolve(undefined),
  ])
  if (request !== catalogRequest) return
  if (directory.status === 'fulfilled') dataDirectory.value = directory.value
  if (catalog.status === 'fulfilled') editors.value = catalog.value
  else editorError.value = String(catalog.reason)
  if (projects.status === 'fulfilled') references.value = projects.value
  else referenceError.value = String(projects.reason)
  if (tools.status === 'fulfilled') registry.value = tools.value
  else toolError.value = String(tools.reason)
  loading.value = false
}

watch([root, () => props.preview], () => {
  editors.value = []
  registry.value = undefined
  references.value = []
  selectedTool.value = undefined
  runResult.value = undefined
  runError.value = ''
  running.value = false
  loading.value = false
  runRequest++
  void refresh()
}, { immediate: true })
onBeforeUnmount(() => { catalogRequest++; runRequest++ })

async function saveReferences(projects: ExtensionProject[]) {
  const workspace = root.value
  if (!workspace || saving.value || props.preview) return
  saving.value = true
  referenceError.value = ''
  try {
    await backend.saveExtensionProjects(workspace, projects)
    if (workspace !== root.value) return
    references.value = projects
    window.dispatchEvent(new Event('superhigh:extension-projects-changed'))
    await refresh()
  } catch (error) { if (workspace === root.value) referenceError.value = String(error) }
  finally { saving.value = false }
}

async function addReference() {
  const workspace = root.value
  try {
    const path = await backend.selectDirectory(workspace)
    if (!path || workspace !== root.value) return
    await saveReferences([...references.value, { path, commands: true, scriptTools: true, editors: true }])
  } catch (error) { if (workspace === root.value) referenceError.value = String(error) }
}

async function toggleReference(index: number, key: typeof features[number]['key'], event: Event) {
  const input = event.target as HTMLInputElement
  const reference = references.value[index]
  const checked = input.checked
  await saveReferences(references.value.map((item, position) => position === index ? { ...item, [key]: checked } : item))
  input.checked = references.value.find(item => item.path === reference.path)?.[key] ?? reference[key]
}

const projectName = (path: string) => normalizePath(path).split('/').filter(Boolean).at(-1) ?? path

async function removeReference(path: string) {
  const workspace = root.value
  if (!await appConfirm(`移除「${projectName(path)}」的项目引用？`, '移除项目引用', '移除') || workspace !== root.value) return
  await saveReferences(references.value.filter(reference => reference.path !== path))
}

async function openCatalogEditor(editor: EditorCatalogEntry) {
  try {
    if (!await openEditor(store, editor)) store.showErrorMessage(`无法打开编辑器：${editor.title ?? editor.id}`)
  } catch (error) { store.showErrorMessage(`编辑器打开失败：${String(error)}`) }
}

async function openRegistration(path: string) {
  const directory = normalizePath(path).replace(/\/[^/]+$/, '')
  if (tab.value === 'editors') await backend.createDirectory(directory).catch(() => undefined)
  await store.openPath(directory)
}

async function openScript(tool: ScriptToolDescriptor) {
  const path = tool.sourceAbsolutePath || `${root.value?.replace(/[\\/]+$/, '')}/${tool.sourcePath}`
  store.setSettingsOpen(false)
  store.setWorkspaceSurface('project')
  store.resetCodePreview()
  await store.openFile(path)
}

function selectTool(tool: ScriptToolDescriptor) {
  selectedTool.value = tool
  runValues.value = {}
  runResult.value = undefined
  runError.value = ''
  if (!tool.uiPath && !parameters.value.length) void runTool(tool)
}

async function runTool(tool: ScriptToolDescriptor) {
  const workspace = root.value
  if (!workspace || running.value || props.preview) return
  const request = ++runRequest
  running.value = true
  runError.value = ''
  runResult.value = undefined
  try {
    const values = Object.fromEntries(Object.entries(runValues.value).filter(([, value]) => value !== ''))
    const result = await backend.runProjectScriptTool(workspace, tool.id, values)
    if (request === runRequest) runResult.value = result
  } catch (error) { if (request === runRequest) runError.value = String(error) }
  finally { if (request === runRequest) running.value = false }
}
</script>

<template>
  <section class="settings-content-section extension-settings">
    <div class="settings-section-heading">
      <div class="section-title settings-entry-label"><span class="settings-entry-icon" aria-hidden="true"><LayoutTemplate :size="16" /></span>脚本与编辑器</div>
      <div class="settings-heading-actions"><button class="ghost-button small" :disabled="preview || loading || saving" @click="refresh"><RefreshCw :size="13" />{{ loading ? '刷新中' : '刷新' }}</button></div>
    </div>
    <nav class="extension-tabs" aria-label="资源分类">
      <button v-for="item in tabs" :key="item.id" class="extension-tab" :aria-pressed="tab === item.id" @click="selectTab(item.id)">{{ item.label }} <span>{{ item.count }}</span></button>
    </nav>

    <template v-if="tab === 'references'">
      <div class="settings-block settings-row-group">
        <div class="settings-option-row">
          <div class="settings-entry-label"><span class="settings-entry-icon" aria-hidden="true"><FolderOpen :size="14" /></span><div class="settings-main"><span class="settings-subtitle">当前工作区</span><span class="settings-path">{{ root || '未打开项目' }}</span><span v-if="root" class="settings-path">当前工作区优先，其次按项目引用顺序加载。</span></div></div>
          <button class="ghost-button small" :disabled="preview || loading || saving || !root" @click="addReference"><FolderOpen :size="13" />添加项目</button>
        </div>
        <div v-for="(reference, index) in references" :key="reference.path" class="settings-option-row">
          <div class="settings-entry-label"><span class="settings-entry-icon" aria-hidden="true"><FolderOpen :size="14" /></span><div class="settings-main"><span class="settings-subtitle">{{ projectName(reference.path) }}</span><span class="settings-path">{{ reference.path }}</span>
            <div class="reference-features"><label v-for="feature in features" :key="feature.key"><input type="checkbox" :checked="reference[feature.key]" :disabled="preview || loading || saving" @change="toggleReference(index, feature.key, $event)" />{{ feature.label }}</label></div>
          </div></div>
          <button class="ghost-button small" :aria-label="`移除 ${projectName(reference.path)} 的项目引用`" :disabled="preview || loading || saving" @click="removeReference(reference.path)"><Trash2 :size="13" /></button>
        </div>
        <div v-if="referenceError" class="settings-option-row"><span class="settings-path extension-error" role="alert">{{ referenceError }}</span></div>
      </div>
    </template>

    <template v-else>
      <div class="settings-plugin-toolbar extension-toolbar">
        <div class="settings-plugin-filters" aria-label="资源来源"><button class="ghost-button small" :class="{ selected: scope === 'all' }" :aria-pressed="scope === 'all'" @click="scope = 'all'">全部</button><button v-for="source in relevantScopes" :key="source" class="ghost-button small" :class="{ selected: scope === source }" :aria-pressed="scope === source" @click="scope = source">{{ SOURCE_SCOPE_LABELS[source] }}</button></div>
        <label class="settings-search settings-plugin-search"><Search :size="14" /><input v-model="query" type="search" aria-label="搜索资源" placeholder="搜索资源…" /></label>
      </div>
      <p v-if="catalogError" class="settings-footnote extension-error" role="alert">{{ catalogError }}</p>

      <div v-if="tab === 'editors' && displayedEditors.length" class="settings-block settings-row-group">
        <div v-for="editor in displayedEditors" :key="editor.path" class="settings-option-row">
          <span class="settings-entry-icon" aria-hidden="true"><LayoutTemplate :size="14" /></span>
          <div class="settings-main entry-main"><span class="settings-subtitle">{{ editor.title ?? editor.id }}</span><span class="settings-path" :title="editor.path">{{ editor.entry }}</span></div>
          <SourceBadge :kind="editor.scope === 'system' ? 'command' : editor.scope" />
          <button class="ghost-button small" :disabled="preview" :aria-label="`打开 ${editor.title ?? editor.id}`" @click="openCatalogEditor(editor)">打开</button>
        </div>
      </div>
      <div v-else-if="tab === 'tools' && displayedTools.length" class="settings-block settings-row-group">
        <div v-for="tool in displayedTools" :key="tool.id" class="tool-entry">
          <div class="settings-option-row tool-row">
            <span class="settings-entry-icon script" aria-hidden="true"><Terminal :size="14" /></span>
            <div class="settings-main entry-main"><span class="settings-subtitle" :title="tool.tooltip">{{ tool.displayName }}</span><span class="settings-path" :title="tool.sourceAbsolutePath || tool.sourcePath">{{ tool.sourcePath }}</span></div>
            <span v-if="tool.runtime || tool.hidden" class="tool-meta">{{ [tool.runtime, tool.hidden ? '已隐藏' : ''].filter(Boolean).join(' · ') }}</span>
            <SourceBadge :kind="toolScope(tool)" />
            <div class="settings-inline-actions tool-actions">
              <button class="ghost-button small" :disabled="preview" :aria-label="`查看 ${tool.displayName} 的脚本`" title="查看脚本" @click="openScript(tool)"><FileCode2 :size="13" /></button>
              <button class="ghost-button small" :disabled="preview || running" :aria-label="`${tool.uiPath ? '打开' : '运行'} ${tool.displayName}`" @click="selectTool(tool)"><Play v-if="!tool.uiPath" :size="12" />{{ tool.uiPath ? '打开工具' : '运行' }}</button>
            </div>
          </div>
          <div v-if="selectedTool?.id === tool.id" class="tool-detail">
            <ScriptToolExtensionPanel v-if="tool.uiPath" :tool="tool" />
            <form v-else-if="parameters.length" class="tool-parameters" @submit.prevent="runTool(tool)">
              <label v-for="parameter in parameters" :key="parameter.id"><span>{{ parameter.description || parameter.id }}</span><input v-model="runValues[parameter.id]" class="settings-input" :required="parameter.required" /></label>
              <button class="ghost-button small" type="submit" :disabled="running">运行</button>
            </form>
            <p v-if="running" class="settings-footnote" role="status">正在运行…</p>
            <p v-if="runError" class="settings-footnote extension-error" role="alert">{{ runError }}</p>
            <template v-if="runResult"><p class="settings-footnote" role="status">{{ runResult.exitCode === 0 ? '运行完成' : `运行结束，退出码 ${runResult.exitCode ?? '未知'}` }}</p><pre v-if="runResult.stdout || runResult.stderr">{{ [runResult.stdout, runResult.stderr].filter(Boolean).join('\n') }}</pre></template>
            <button class="ghost-button small tool-close" :disabled="running" @click="selectedTool = undefined">收起</button>
          </div>
        </div>
      </div>
      <p v-else-if="!catalogError" class="settings-footnote">{{ loading ? '正在读取资源…' : tab === 'tools' && !root ? '打开工作区后可查看脚本工具。' : '没有匹配的资源。' }}</p>

      <details v-if="locationRows.length" class="settings-block settings-row-group registration-locations"><summary>登记位置</summary>
        <div v-for="{ source, path } in locationRows" :key="source" class="settings-option-row"><div class="settings-main"><span class="settings-subtitle">{{ SOURCE_SCOPE_LABELS[source] }}</span><span class="settings-path">{{ path }}</span></div><button class="ghost-button small" :disabled="preview" :aria-label="`打开${SOURCE_SCOPE_LABELS[source]}登记目录`" @click="openRegistration(path)"><FolderOpen :size="13" /></button></div>
      </details>
    </template>
  </section>
</template>

<style scoped>
.extension-settings { gap: 12px; }
.extension-settings .settings-section-heading { margin-bottom: 4px; }
.extension-tabs { display: flex; gap: 4px; overflow-x: auto; border-bottom: 1px solid var(--surface-divider-muted); }
.extension-tab { flex: none; min-height: 34px; padding: 5px 10px; border: 0; border-bottom: 2px solid transparent; background: transparent; color: var(--color-text-secondary); font: inherit; white-space: nowrap; cursor: pointer; }
.extension-tab:hover, .extension-tab[aria-pressed='true'] { color: var(--color-text-primary); }
.extension-tab[aria-pressed='true'] { border-color: var(--color-accent-blue); }
.extension-tab span { margin-inline-start: 3px; color: var(--color-text-secondary); font-size: 11px; }
.extension-toolbar { gap: 8px; }
.extension-toolbar .settings-plugin-filters { overflow-x: auto; }
.extension-toolbar .settings-plugin-search { min-width: 92px; }
.extension-toolbar .settings-plugin-search input { min-width: 0; }
.entry-main > * { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.reference-features { display: flex; align-items: center; gap: 9px; overflow-x: auto; padding-top: 5px; }
.reference-features label { display: inline-flex; align-items: center; gap: 4px; flex: none; font-size: 12px; }
.reference-features input { margin: 0; accent-color: var(--color-accent-blue); }
.tool-row { min-height: 52px; padding: 8px 0; }
.tool-entry + .tool-entry { border-top: 1px solid var(--surface-divider-soft); }
.tool-meta { color: var(--color-text-secondary); font-size: 11px; white-space: nowrap; }
.tool-actions { gap: 4px; }
.tool-detail { display: grid; min-width: 0; gap: 8px; padding: 8px 0 12px; border-top: 1px solid var(--surface-divider-soft); }
.tool-detail :deep(.script-tool-extension) { min-height: 260px; }
.tool-parameters { display: grid; gap: 8px; }
.tool-parameters label { display: grid; gap: 4px; }
.tool-parameters button, .tool-close { justify-self: start; }
.tool-detail pre { max-height: 260px; margin: 0; padding: 8px; overflow: auto; font-family: var(--font-mono); font-weight: var(--font-mono-weight); white-space: pre-wrap; overflow-wrap: anywhere; }
.registration-locations summary { padding: 9px 0; cursor: pointer; }
.extension-error { color: var(--color-accent-red); white-space: pre-wrap; }
@media (max-width: 720px) { .tool-meta { display: none; } .tool-row, .extension-settings .settings-option-row { gap: 5px; } }
</style>
