import type { CliConversationMessage, SkillCompletionItem, SkillScopeOrder } from '@/types'
import { SOURCE_SCOPE_LABELS, SOURCE_SCOPE_DESCRIPTIONS } from '@/lib/sourceScopes'

export interface SkillInvocationState {
  name: string
  description: string
  path: string
}

export type SkillKind = 'command' | 'project-command' | 'global-command' | 'project' | 'global'
export type SkillCategory = 'all' | 'commands' | 'skills' | SkillKind

export const SKILL_KIND_LABELS: Record<SkillKind, string> = {
  command: SOURCE_SCOPE_LABELS.system,
  'project-command': '项目指令',
  'global-command': '全局指令',
  project: SOURCE_SCOPE_LABELS.project,
  global: SOURCE_SCOPE_LABELS.global,
}

export const SKILL_KIND_DESCRIPTIONS: Record<SkillKind, string> = {
  command: SOURCE_SCOPE_DESCRIPTIONS.system,
  'project-command': SOURCE_SCOPE_DESCRIPTIONS.project,
  'global-command': SOURCE_SCOPE_DESCRIPTIONS.global,
  project: SOURCE_SCOPE_DESCRIPTIONS.project,
  global: SOURCE_SCOPE_DESCRIPTIONS.global,
}

export const SKILL_CATEGORIES: Array<{ id: SkillCategory, label: string }> = [
  { id: 'all', label: '全部' },
  { id: 'command', label: SOURCE_SCOPE_LABELS.system },
  { id: 'global-command', label: '全局指令' },
  { id: 'project-command', label: '项目指令' },
  { id: 'global', label: '全局 Skills' },
  { id: 'project', label: '项目 Skills' },
]

const CHAT_CATEGORIES: typeof SKILL_CATEGORIES = [
  { id: 'all', label: '全部' },
  { id: 'commands', label: '指令' },
  { id: 'skills', label: 'Skills' },
]

export function skillCategories(chat: boolean) {
  return chat ? CHAT_CATEGORIES : SKILL_CATEGORIES
}

export function matchesSkillCategory(skill: SkillCompletionItem, category: SkillCategory): boolean {
  if (category === 'all') return true
  const command = !!skill.commandId || skill.path.startsWith('superhigh:')
  if (category === 'commands') return command
  if (category === 'skills') return !command
  return skillKind(skill) === category
}

export function skillKind(skill: Pick<SkillCompletionItem, 'scope' | 'path' | 'commandId'>): SkillKind {
  if (skill.scope === 'system' || skill.path.startsWith('superhigh:')) return 'command'
  return skill.commandId ? `${skill.scope}-command` : skill.scope
}

export function skillStableId(skill: Pick<SkillCompletionItem, 'path' | 'commandId'>): string {
  return skill.commandId ? `${skill.path}#${skill.commandId}` : skill.path
}

/** 把 frontmatter 描述拆成一句摘要和后续要点，便于列表单行展示与详情分条阅读。 */
export function summarizeSkillDescription(description: string): { summary: string, details: string[] } {
  const text = description.replace(/\s+/g, ' ').trim()
  const sentences = text
    .split(/(?<=[。！？；;])\s*|(?<=[.!?])\s+(?=\S)/)
    .map((sentence) => sentence.trim())
    .filter(Boolean)
  return { summary: sentences[0] ?? '', details: sentences.slice(1) }
}

/** 只在输入开头的斜杠命令上打开 Skills 菜单。 */
export function skillQueryFromDraft(draft: string, cursorOffset = draft.length): string | null {
  if (cursorOffset !== draft.length) return null
  const match = draft.match(/^\/([^\s/]*)$/)
  return match ? match[1] : null
}

/** 先过滤，再按确认次数排序。次数相同才比较匹配程度、来源偏好和名称。 */
export function matchSkillCandidates(skills: SkillCompletionItem[], query: string, order: SkillScopeOrder, usage: Readonly<Record<string, number>> = {}): SkillCompletionItem[] {
  const normalized = query.trim().toLocaleLowerCase()
  const kindRank: Record<SkillKind, number> = {
    command: 0, 'global-command': order === 'globalFirst' ? 1 : 2,
    'project-command': order === 'globalFirst' ? 2 : 1,
    project: order === 'globalFirst' ? 4 : 3, global: order === 'globalFirst' ? 3 : 4,
  }
  function matchRank(skill: SkillCompletionItem) {
    const name = skill.name.toLocaleLowerCase()
    if (name === normalized) return 0
    if (name.startsWith(normalized)) return 1
    if (name.includes(normalized)) return 2
    if (skill.description.toLocaleLowerCase().includes(normalized)) return 3
    return -1
  }
  return skills.map(skill => ({
    skill, match: matchRank(skill), count: usage[skillStableId(skill)] ?? 0,
    kind: skill.path === 'superhigh:prompt' ? -1 : kindRank[skillKind(skill)],
  }))
    .filter(entry => entry.match >= 0)
    .sort((a, b) => b.count - a.count || a.match - b.match || a.kind - b.kind
      || a.skill.name.localeCompare(b.skill.name))
    .map(entry => entry.skill)
}

export const promptCommand: SkillCompletionItem = { name: 'prompt', description: '搜索并复用当前工作区的提示词', scope: 'project', path: 'superhigh:prompt' }

export function filterPromptHistory(entries: CliConversationMessage[], search: string) {
  const query = search.trim().toLocaleLowerCase()
  return entries.filter(entry => !query || entry.content.toLocaleLowerCase().includes(query))
}

export function completionCandidates(available: SkillCompletionItem[], selected: SkillInvocationState[], query: string,
  category: SkillCategory, order: SkillScopeOrder, usage: Readonly<Record<string, number>>) {
  const used = new Set(selected.map(skill => skill.path || skill.name))
  const skills = available.filter(skill => skill.name.toLowerCase() !== 'prompt' && !used.has(skill.path || skill.name))
  if (!used.size) skills.unshift(promptCommand)
  return matchSkillCandidates(skills, query, order, usage).filter(skill => matchesSkillCategory(skill, category))
}

export function skillInvocationFromCandidate(skill: SkillCompletionItem): SkillInvocationState {
  return { name: skill.name, description: skill.description, path: skill.path }
}

/** 追加一个已选 Skill；同一文件只保留一次。 */
export function addSkillInvocation(skills: SkillInvocationState[], skill: SkillInvocationState): SkillInvocationState[] {
  const key = skill.path || skill.name
  return skills.some((item) => (item.path || item.name) === key) ? skills : [...skills, skill]
}

export function formatSkillMessage(skills: SkillInvocationState[] | SkillInvocationState | null, draft: string): string {
  const body = draft.trim()
  const list = Array.isArray(skills) ? skills : skills ? [skills] : []
  if (!list.length) return body
  const lines = [`使用${list.map((skill) => skill.name).join('、')}`]
  let withPath = 0
  for (const skill of list) {
    const path = skill.path.trim().replace(/\\/g, '/')
    if (!path) continue
    withPath += 1
    if (list.length > 1) lines.push(`[${skill.name}]`)
    lines.push(`Skill 文件：${path}`, `Skill 目录：${path.slice(0, path.lastIndexOf('/'))}`)
  }
  if (withPath === 1 && list.length === 1) lines.push('请先读取该 Skill 文件，并以 Skill 目录解析其中的相对路径。')
  else if (withPath) lines.push('请先读取以上全部 Skill 文件，并以各自的 Skill 目录解析其中的相对路径。')
  const instruction = lines.join('\n')
  return body ? `${instruction}\n\n${body}` : instruction
}
