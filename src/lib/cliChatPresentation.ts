import type { CliChatDetail } from '@/types'
import type { CliChatAgent, CliChatChange, CliChatStep, CliChatTurn } from './tauri'
import { chatUserMessage, cleanCliChatText, type CliQuestionReply } from './cliChatText'

export const chatDetailOptions: ReadonlyArray<{ value: CliChatDetail; label: string }> = [
  { value: 'all', label: '全部' },
  { value: 'dialog', label: '聊天' },
  { value: 'changes', label: '改动' },
]

// Native FileChange records can be present both on the turn and on its tool steps.
// Preserve their order and indices for review and undo. A tool name alone proves no edit.
export function chatTurnChanges(turn: CliChatTurn): CliChatChange[] {
  return turn.changes?.length ? turn.changes : turn.steps.flatMap(step =>
    step.status === 'running' || failedChatStep(step) ? [] : step.changes ?? [])
}

export const confirmedChange = (change: CliChatChange) => !change.kind.startsWith('unconfirmed-')
export const chatTurnHasChanges = (turn: CliChatTurn) => chatTurnChanges(turn).some(confirmedChange)

export function chatChangePath(path: string, cwd: string) {
  const value = path.replace(/\\/g, '/').replace(/^(?:\.\/)+/, '')
  const root = cwd.replace(/\\/g, '/').replace(/\/$/, '')
  return /^(?:[a-z]:\/|\/)/i.test(value) || !cwd ? value : `${root}/${value}`
}

export function chatChangeKey(path: string, cwd: string) {
  const absolute = chatChangePath(path, cwd)
  return /^(?:[a-z]:\/|\/\/)/i.test(absolute) ? absolute.toLowerCase() : absolute
}

export function chatAgentsByTurn(agents: CliChatAgent[], turns: CliChatTurn[]) {
  const groups = new Map<string, CliChatAgent[]>()
  const turnIds = new Set(turns.map(turn => turn.id))
  for (const agent of agents) {
    const id = turnIds.has(agent.parentTurnId) ? agent.parentTurnId : ''
    const group = groups.get(id) ?? []
    group.push(agent)
    groups.set(id, group)
  }
  return groups
}

// Codex records the original $mention and the injected skill body as separate user items.
const codexSkillContext = /^<skill>\r?\n<name>[^<>\r\n]+<\/name>\r?\n<path>[^<>\r\n]*[\\/]SKILL\.md<\/path>\r?\n[\s\S]*\r?\n<\/skill>$/i

export type PresentedChatStep = CliChatStep & { replies?: CliQuestionReply[] }
export type PresentedChatTurn = Omit<CliChatTurn, 'steps'> & { replies?: CliQuestionReply[]; steps: PresentedChatStep[] }

export function cleanChatTurn(turn: CliChatTurn, codex: boolean): PresentedChatTurn | null {
  const isSkill = (text: string) => codex && codexSkillContext.test(text.trim())
  const { text: userText, replies } = chatUserMessage(turn.prompt)
  let removedSkill = isSkill(userText)
  const prompt = removedSkill ? '' : userText
  const answer = cleanCliChatText(turn.answer, true)
  const steps = turn.steps.flatMap(step => {
    const user = step.kind === 'user' ? chatUserMessage(step.detail) : undefined
    const detail = user?.text ?? cleanCliChatText(step.detail, step.kind === 'text' || step.kind === 'think')
    if (user && isSkill(detail)) {
      removedSkill = true
      return []
    }
    return [{ ...step, title: cleanCliChatText(step.title), detail, replies: user?.replies, ...(step.output ? { output: cleanCliChatText(step.output, true) } : {}) }]
  })
  if (removedSkill && !prompt && !answer && !steps.length && !turn.changes?.length) return null
  return { ...turn, prompt, replies, answer, steps }
}

export function chatTurnChangeSummary(turn: CliChatTurn, cwd: string) {
  const changes = chatTurnChanges(turn).filter(confirmedChange)
  return {
    turnId: turn.id,
    files: new Set(changes.map(change => chatChangeKey(change.path, cwd))).size,
    added: changes.reduce((total, change) => total + change.added, 0),
    removed: changes.reduce((total, change) => total + change.removed, 0),
  }
}

export const chatAgentStatusLabels: Record<CliChatAgent['status'], string> = {
  unknown: '状态未知', running: '工作中', idle: '等待任务', completed: '已完成', failed: '失败', interrupted: '已中断', closed: '已关闭',
}

export const failedChatStep = (step: CliChatStep) => step.status === 'failed' || step.status === 'interrupted' || (step.exitCode != null && step.exitCode !== 0)

export function chatStepDuration(ms: number | null | undefined): string {
  if (ms == null || ms < 0) return ''
  if (ms < 1000) return `${ms}ms`
  if (ms < 60000) return `${Number((ms / 1000).toFixed(1))}s`
  return `${Math.floor(ms / 60000)}m${Math.round(ms % 60000 / 1000)}s`
}

export function chatStepTarget(step: CliChatStep, cwd = '') {
  let text = step.detail.replace(/\s+/g, ' ').trim()
  if (!text && step.changes?.length) {
    const paths = new Map(step.changes.map(file => [chatChangeKey(file.path, cwd), file.path]))
    text = [...paths.values()].join('、')
  }
  const root = cwd.replace(/\\/g, '/').replace(/\/$/, '')
  if (root && text.replace(/\\/g, '/').toLowerCase().startsWith(`${root.toLowerCase()}/`)) text = text.slice(root.length + 1)
  return text
}

export function chatTurnCounts(turn: CliChatTurn) {
  const tools = turn.steps.filter(step => step.kind === 'tool')
  return { tools: tools.length, failed: tools.filter(failedChatStep).length,
    commands: tools.filter(step => step.toolKind === 'shell' || step.title === '运行命令').length }
}

export function chatOutlineLabel(turn: CliChatTurn) {
  const text = (turn.prompt || turn.steps.find(step => step.kind === 'text')?.detail || turn.answer).replace(/\s+/g, ' ').trim()
  return text || '无文字消息'
}
