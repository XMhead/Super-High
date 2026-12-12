import type { CliConversationMessage } from '@/types'

const STORAGE_KEY = 'superhigh.skill-completion-usage.v1'
type Counts = Record<string, number>

/** 首次确认前用已有的 Skill 调用初始化。指令展开后缺少 ID，不能从正文推断。 */
export function skillUsageFromHistory(messages: CliConversationMessage[]): Counts {
  const counts: Counts = {}
  const lastSeen = new Map<string, number>()
  for (const { role, content, timestamp } of messages) {
    if (role !== 'user' || !content.includes('Skill 文件：')) continue
    const paths = new Set(Array.from(content.matchAll(/^Skill 文件：(.+)\r?\nSkill 目录：/gm), m => m[1].trim().replace(/\\/g, '/')))
    if (!paths.size) continue
    // 桌面提交与 CLI 回写的同一条消息，时间戳可能相差几秒。
    const time = Date.parse(timestamp)
    if (Math.abs(time - (lastSeen.get(content) ?? -Infinity)) < 5000) continue
    lastSeen.set(content, time)
    for (const path of paths) counts[path] = (counts[path] ?? 0) + 1
  }
  return counts
}

export function readSkillUsage(): Counts | null {
  try {
    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null')
    if (stored && typeof stored === 'object' && !Array.isArray(stored)
      && Object.values(stored).every(n => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0)) return stored
  } catch { /* 存储不可用时仍可使用历史记录。 */ }
  return null
}

export function saveSkillUsage(counts: Counts) {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(counts)) } catch { /* 当前窗口仍保留计数。 */ }
}
