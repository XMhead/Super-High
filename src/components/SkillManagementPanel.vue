<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { BookOpen, ChevronRight, RefreshCw, Search, Share2 } from 'lucide-vue-next'
import { SOURCE_SCOPE_LABELS, type SourceScope } from '@/lib/sourceScopes'
import { appSelect } from '@/lib/appDialog'
import { normalizePath } from '@/lib/path'
import { backend, type ManagedSkill, type SkillLinkState, type SkillManagement, type SkillSyncResult, type SkillTargetScope } from '@/lib/tauri'

type Target = SkillManagement['targets'][number]
const props = defineProps<{ projectPath?: string; preview?: boolean }>()
const scope = ref<SourceScope>('system')
const targetScope = ref<SkillTargetScope>('global')
const search = ref('')
const catalog = ref<SkillManagement>()
const expanded = ref('')
const loading = ref(false)
const working = ref(false)
const error = ref('')
const message = ref('')
const showOtherTargets = ref(false)
const rangeChosen = ref(false)
const usage = ref(new Map<string, { recent: number; idle: number | null }>())
let generation = 0
let usageGeneration = 0
let exportChoice: AbortController | undefined

const skills = computed(() => {
  const query = search.value.trim().toLocaleLowerCase()
  return catalog.value?.skills.filter(skill => skill.scope === scope.value
    && (!query || [skill.name, skill.description, skill.folder].some(text => text.toLocaleLowerCase().includes(query)))) ?? []
})
const targets = computed(() => catalog.value?.targets.filter(target => target.scope === targetScope.value) ?? [])
const availableTargets = computed(() => targets.value.filter(target => target.configured || target.available !== false))
const otherTargets = computed(() => targets.value.length - availableTargets.value.length)
const busy = computed(() => working.value || loading.value || props.preview)
const states: Record<SkillLinkState, string> = {
  linked: '已链接', copied: '已同步副本', missing: '可链接', local: '源目录', conflict: '同名冲突', readonly: '只读',
}
const groups: { label: string; states: SkillLinkState[] }[] = [
  { label: '已启用', states: ['linked', 'copied', 'local'] },
  { label: '可链接', states: ['missing'] },
  { label: '需要处理', states: ['conflict', 'readonly'] },
]

function stateOf(skill: ManagedSkill, target: Target) {
  return catalog.value?.states[skill.path]?.[target.id] ?? 'readonly'
}

function enabledTargets(skill: ManagedSkill) {
  return availableTargets.value.filter(target => groups[0].states.includes(stateOf(skill, target)))
}

const targetGroups = computed(() => {
  const skill = skills.value.find(item => item.path === expanded.value)
  if (!skill) return []
  const rows = (showOtherTargets.value ? targets.value : availableTargets.value).map(target => ({ target, state: stateOf(skill, target) }))
  return groups.map(group => ({ label: group.label, rows: rows.filter(row => group.states.includes(row.state)) })).filter(group => group.rows.length)
})

function usageLabel(skill: ManagedSkill) {
  const entry = usage.value.get(normalizePath(skill.path).replace(/\/SKILL\.md$/i, '').toLowerCase())
  if (!entry) return ''
  if (entry.recent) return `${entry.recent.toLocaleString()} 次 / 30 天`
  return entry.idle == null ? '脚本未调用' : `闲置 ${entry.idle} 天`
}

async function refreshUsage() {
  const request = ++usageGeneration
  try {
    const result = await backend.loadScriptUsage(props.projectPath ?? '')
    if (request !== usageGeneration || result.error) return
    const counts = new Map<string, { recent: number; idle: number | null }>()
    for (const script of result.scripts) {
      const key = normalizePath(script.skillDir).toLowerCase()
      const count = counts.get(key) ?? { recent: 0, idle: null }
      count.recent += script.recent30d
      if (script.idleDays != null) count.idle = Math.min(count.idle ?? script.idleDays, script.idleDays)
      counts.set(key, count)
    }
    usage.value = counts
  } catch { /* The catalog remains available when usage data cannot be read. */ }
}

async function refresh() {
  const request = ++generation
  loading.value = true
  error.value = ''
  try {
    const result = await backend.listSkillManagement(props.projectPath)
    if (request === generation) catalog.value = result
  } catch (cause) {
    if (request === generation) error.value = String(cause)
  } finally {
    if (request === generation) loading.value = false
  }
}

watch(() => [props.projectPath, props.preview], () => {
  exportChoice?.abort()
  exportChoice = undefined
  generation++
  usageGeneration++
  working.value = false
  loading.value = false
  expanded.value = ''
  message.value = ''
  error.value = ''
  catalog.value = undefined
  usage.value = new Map()
  rangeChosen.value = false
  targetScope.value = scope.value === 'project' && props.projectPath ? 'project' : 'global'
  if (!props.preview) { void refresh(); void refreshUsage() }
}, { immediate: true })
watch(scope, (selected) => {
  expanded.value = ''
  if (!rangeChosen.value) targetScope.value = selected === 'project' && props.projectPath ? 'project' : 'global'
})
watch(targetScope, () => { showOtherTargets.value = false })
onBeforeUnmount(() => { generation++; usageGeneration++; exportChoice?.abort() })

async function run(action: () => Promise<string | undefined>, reload = true) {
  if (busy.value) return
  const request = generation
  working.value = true
  message.value = ''
  error.value = ''
  try {
    const result = await action()
    if (request !== generation) return
    message.value = result ?? ''
  } catch (cause) {
    if (request === generation) error.value = String(cause)
    return
  } finally {
    if (request === generation) working.value = false
  }
  if (reload && request === generation) await refresh()
}

function report(result: SkillSyncResult) {
  return [`已建立 ${result.linked} 个链接，写入 ${result.copied} 个副本，移除 ${result.removed} 项。`, ...result.issues].join('\n')
}

function sync() {
  const selected = scope.value
  if (selected === 'system') return
  void run(async () => report(await backend.syncSkillshare(props.projectPath, selected)))
}

async function toggleEnabled(skill: ManagedSkill, event: Event) {
  const selected = skill.scope
  if (selected === 'system' || skill.enabled == null) return
  const input = event.target as HTMLInputElement
  await run(async () => report(await backend.setSkillshareEnabled(props.projectPath, selected, skill.path, input.checked)))
  input.checked = catalog.value?.skills.find(item => item.path === skill.path)?.enabled ?? skill.enabled
}

function setLink(skill: ManagedSkill, targetId: string) {
  const state = catalog.value?.states[skill.path]?.[targetId]
  if (state !== 'linked' && state !== 'missing') return
  void run(async () => {
    await backend.setSkillLink(props.projectPath, skill.path, targetId, state === 'missing')
    return state === 'missing' ? '已建立链接。' : '已取消链接。'
  })
}

async function configure(target: Target, event: Event) {
  const input = event.target as HTMLInputElement
  const checked = input.checked
  await run(async () => {
    await backend.setSkillshareTarget(props.projectPath, target.id, checked)
    return checked ? '已将此目录加入同步配置。' : '已从同步配置中移除此目录。'
  })
  input.checked = catalog.value?.targets.find(item => item.id === target.id)?.configured ?? target.configured
}

function importSkill() {
  const selected = scope.value
  if (selected === 'system' || (selected === 'project' && !props.projectPath)) return
  const request = generation
  void run(async () => {
    const directory = await backend.selectDirectory()
    if (!directory || request !== generation) return
    const output = await backend.importSkill(props.projectPath, selected, directory)
    return `已导入至 ${output}`
  })
}

function share(skill: ManagedSkill) {
  const request = generation
  void run(async () => {
    const choice = new AbortController()
    exportChoice = choice
    const format = await appSelect('导出格式', [
      { value: 'zip', label: 'ZIP 压缩包（.zip）' },
      { value: 'rar', label: 'RAR 压缩包（.rar，需 WinRAR）' },
      { value: 'folder', label: '文件夹' },
    ] as const, 'zip', `导出 ${skill.name}`, choice.signal)
    if (exportChoice === choice) exportChoice = undefined
    if (!format || request !== generation) return
    const directory = await backend.selectDirectory()
    if (!directory || request !== generation) return
    const output = await backend.exportSkill(skill.path, directory, skill.folder, format)
    return `Skill 已导出至 ${output}`
  }, false)
}

function expand(skill: ManagedSkill) {
  expanded.value = expanded.value === skill.path ? '' : skill.path
  showOtherTargets.value = false
}
</script>

<template>
  <section class="settings-content-section skill-management">
    <div class="settings-section-heading">
      <div class="section-title settings-entry-label"><span class="settings-entry-icon skill" aria-hidden="true"><BookOpen :size="16" /></span>Skill 管理</div>
      <div class="settings-heading-actions">
        <button v-if="scope !== 'system'" class="ghost-button small" :disabled="busy || (scope === 'project' && !projectPath)" title="选择含 SKILL.md 的文件夹" @click="importSkill">导入 Skill</button>
        <button v-if="scope !== 'system' && catalog?.configuredScopes.includes(scope)" class="ghost-button small" :disabled="busy" @click="sync">按配置同步</button>
        <button class="ghost-button small" :disabled="busy" @click="refresh(); refreshUsage()"><RefreshCw :size="13" />刷新</button>
      </div>
    </div>
    <div class="skill-scope-toolbar">
      <label class="skill-target-scope">链接范围
        <select v-model="targetScope" class="settings-input" @change="rangeChosen = true"><option value="global">全局 CLI</option><option value="project" :disabled="!projectPath">项目 CLI</option></select>
      </label>
      <details v-if="targets.length" class="settings-plugin-details skill-paths">
        <summary>配置同步目标</summary>
        <div class="settings-block skill-path-panel">
          <div v-for="target in targets" :key="target.id" class="skill-target">
            <div class="settings-main"><strong>{{ target.label }}</strong><span class="settings-path" :title="target.path">{{ target.path }}</span></div>
            <label class="skill-sync-option"><input type="checkbox" :aria-label="`同步到${SOURCE_SCOPE_LABELS[target.scope]}${target.label}`" :checked="target.configured" :disabled="busy" @change="configure(target, $event)" />同步目标</label>
          </div>
        </div>
      </details>
    </div>
    <div class="settings-plugin-toolbar skill-toolbar">
      <div class="settings-plugin-filters" aria-label="Skill 来源">
        <button v-for="(label, key) in SOURCE_SCOPE_LABELS" :key="key" class="ghost-button small" :class="{ selected: scope === key }" :aria-pressed="scope === key" @click="scope = key">
          {{ label }} {{ catalog?.skills.filter(skill => skill.scope === key).length ?? '' }}
        </button>
      </div>
      <label class="settings-search settings-plugin-search"><Search :size="14" /><input v-model="search" type="search" aria-label="搜索 Skill" placeholder="搜索 Skill…" /></label>
    </div>
    <p v-if="scope === 'project' && projectPath" class="settings-path">{{ projectPath }}</p>
    <p v-if="error" role="alert" class="skill-error">{{ error }}</p>
    <p v-if="message" role="status" class="settings-footnote skill-report">{{ message }}</p>
    <p v-if="!skills.length && !error" class="settings-footnote">
      {{ preview ? '在桌面应用查看本机 Skill。' : loading ? '正在读取 Skill…' : scope === 'project' && !projectPath ? '打开项目后可管理项目 Skill。' : search.trim() ? '没有匹配的 Skill。' : '此来源暂无 Skill。' }}
    </p>
    <div v-if="skills.length" class="settings-block settings-row-group skill-list">
      <article v-for="skill in skills" :key="skill.path" class="skill-item">
        <div class="skill-line">
          <button class="skill-summary" :aria-expanded="expanded === skill.path" :title="skill.description" @click="expand(skill)">
            <ChevronRight :size="13" class="skill-chevron" aria-hidden="true" />
            <span class="settings-entry-icon skill" aria-hidden="true"><BookOpen :size="14" /></span>
            <span class="skill-summary-text"><strong>{{ skill.name }}</strong><span v-if="skill.description" class="settings-path">{{ skill.description }}</span></span>
          </button>
          <button class="ghost-button small skill-count" :aria-expanded="expanded === skill.path" :aria-label="`${skill.name} 的 CLI 链接`" :title="enabledTargets(skill).map(target => target.label).join('、')" @click="expand(skill)">{{ enabledTargets(skill).length }}/{{ availableTargets.length }} 已启用</button>
          <span v-if="usageLabel(skill)" class="skill-usage" title="Skill 脚本调用次数">{{ usageLabel(skill) }}</span>
          <button class="ghost-button small skill-share" :disabled="busy" title="选择格式并导出完整 Skill" :aria-label="`分享 ${skill.name}`" @click="share(skill)"><Share2 :size="13" /></button>
        </div>
        <div v-if="expanded === skill.path" class="skill-detail">
          <p v-if="skill.description" class="settings-footnote">{{ skill.description }}</p>
          <div class="settings-path">{{ skill.path }}</div>
          <label v-if="skill.enabled != null" class="skill-sync-option">
            <input type="checkbox" :checked="skill.enabled" :disabled="busy" @change="toggleEnabled(skill, $event)" />按 skillshare 配置同步此 Skill
          </label>
          <section v-for="group in targetGroups" :key="group.label" class="skill-target-group">
            <h3>{{ group.label }}</h3>
            <div v-for="{ target, state } in group.rows" :key="target.id" class="skill-target">
              <div class="settings-main"><strong>{{ target.label }}</strong><span class="settings-path" :title="target.path">{{ target.path }}</span></div>
              <span class="skill-link-status" :data-state="state">{{ states[state] }}</span>
              <button v-if="state === 'linked' || state === 'missing'" class="ghost-button small" :disabled="busy" :aria-label="`${state === 'linked' ? '取消链接' : '链接'} ${target.label}`" @click="setLink(skill, target.id)">{{ state === 'linked' ? '取消链接' : '链接' }}</button>
            </div>
          </section>
          <p v-if="!targetGroups.length" class="settings-footnote">没有可用的 CLI 目录。</p>
          <button v-if="otherTargets" class="ghost-button small skill-other-targets" :aria-expanded="showOtherTargets" @click="showOtherTargets = !showOtherTargets">{{ showOtherTargets ? '收起其他目录' : `其他目录（${otherTargets}）` }}</button>
        </div>
      </article>
    </div>
  </section>
</template>

<style scoped>
.skill-management { gap: 12px; }
.skill-management .settings-section-heading { margin-bottom: 4px; }
.skill-toolbar { overflow-x: auto; }
.skill-toolbar input { min-width: 0; }
.skill-list { display: block; }
.skill-item + .skill-item, .skill-target + .skill-target { border-top: 1px solid var(--surface-divider-soft); }
.skill-line, .skill-target { display: flex; align-items: center; gap: 8px; padding: 8px 0; }
.skill-line > .ghost-button, .skill-target > .ghost-button { flex: none; }
.skill-summary { flex: 1; min-width: 0; display: flex; align-items: center; gap: 7px; background: transparent; border: 0; border-radius: 4px; padding: 3px 0; text-align: left; color: inherit; font: inherit; cursor: pointer; }
.skill-summary:hover strong { color: var(--color-accent-blue); }
.skill-summary-text { min-width: 0; display: grid; gap: 2px; }
.skill-summary-text > * { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.skill-summary strong { font-weight: var(--sh-weight-emphasis); }
.skill-chevron { flex: none; color: var(--color-text-secondary); }
.skill-summary[aria-expanded='true'] .skill-chevron { transform: rotate(90deg); }
.skill-scope-toolbar { display: flex; align-items: start; justify-content: space-between; gap: 8px; position: relative; }
.skill-paths { display: grid; justify-items: end; }
.skill-paths summary { min-height: 30px; align-content: center; border: 1px solid var(--color-border); border-radius: 4px; padding: 0 8px; color: var(--color-text-primary); white-space: nowrap; }
.skill-path-panel { position: absolute; z-index: 1; inset-inline-end: 0; width: min(440px, 100%); max-height: 330px; overflow: auto; margin-top: 4px; padding: 8px 12px; background: var(--color-bg-secondary); }
.skill-path-panel .settings-path, .skill-target-group .settings-path { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.skill-usage, .skill-link-status { flex: none; color: var(--color-text-secondary); font-size: 11px; white-space: nowrap; }
.skill-link-status[data-state='linked'], .skill-link-status[data-state='copied'] { color: var(--color-accent-green); }
.skill-link-status[data-state='conflict'] { color: var(--color-accent-yellow); }
.skill-line .skill-share { padding-inline: 6px; }
.skill-detail { display: grid; gap: 6px; padding: 4px 0 12px; }
.skill-target-group > h3 { margin: 0; padding-top: 7px; border-top: 1px solid var(--surface-divider-soft); color: var(--color-text-secondary); font-size: 12px; }
.skill-other-targets { justify-self: start; }
.skill-sync-option, .skill-target-scope { display: flex; gap: 6px; align-items: center; font-size: 12px; }
.skill-sync-option { flex: none; }
.skill-target-scope { white-space: nowrap; }
.skill-target { justify-content: space-between; padding: 4px 0; font-size: 12px; }
.skill-error, .skill-report { white-space: pre-wrap; overflow-wrap: anywhere; }
.skill-error { margin: 0; color: var(--color-accent-red); font-size: 12px; }
@media (max-width: 620px) { .skill-line { flex-wrap: wrap; gap: 5px; } .skill-usage { flex-basis: 100%; padding-inline-start: 44px; } }
</style>
