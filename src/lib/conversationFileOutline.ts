import { isMap, isSeq, parseDocument } from 'yaml'
import { markdownSourceBlocks } from './markdown'

interface ConversationFileEntry {
  label: string
  lineNumber: number
  column: number
}

type RecordValue = Record<string, unknown>
const record = (value: unknown): RecordValue => value !== null && typeof value === 'object' ? value as RecordValue : {}
const text = (value: unknown) => typeof value === 'string' ? value : ''
const agentName = /^(?:Antigravity(?: CLI)?|Claude(?: Code)?|Codex|CodeBuddy(?: Code)?|Copilot(?: CLI)?|DeepSeek Harness|DSH|Gemini(?: CLI)?|GitHub Copilot(?: CLI)?|Grok(?: Build)?|Hermes(?: Agent)?|Kimi(?: Code)?|MiniMax Code|Oh My Pi|OpenClaw|OpenCode|Pi|Qoder(?: CLI)?|WorkBuddy|ZCode)$/i
const questionName = /^(?:User|You|你|用户|あなた|사용자|Sie|Вы|sen)$/i
const assistantName = /^(?:Assistant|助手|Reasoning|Activity|Tools?|System)$/i
const isAgentRole = (role: string) => agentName.test(role) || assistantName.test(role)

function entry(content: string, lineNumber: number, column = 1): ConversationFileEntry {
  const summary = content.trim().slice(0, 320).replace(/\s+/g, ' ')
  return { label: summary || '无文字消息', lineNumber, column }
}

function markdownOutline(source: string): ConversationFileEntry[] {
  if (!/(?:^|\n)[ \t]{0,3}(?:#{2,3}[ \t]+(?:👤 )?(?:User|You|你|用户)(?=\s|$)|\*\*(?:User|You|你|用户|あなた|사용자|Sie|Вы|sen)\*\*|Session file:)/i.test(source)) return []
  const blocks = [...markdownSourceBlocks(source)].filter(({ token }) => token.type !== 'space')
  const first = blocks[0]?.token
  const title = first?.type === 'heading' && first.depth === 1 ? text(first.text) : ''
  const titledAgent = title.match(/^(.+?) (?:conversation|session(?: export)?)$/i)?.[1]
  const agentTranscript = !!titledAgent && agentName.test(titledAgent)
  const copilotTranscript = title === '🤖 Copilot CLI Session'
  const geminiTranscript = first?.type === 'heading' && first.depth === 2 && /^(?:USER 🧑‍💻|MODEL ✨)$/.test(first.text)
  const grokTranscript = first?.type === 'heading' && first.depth === 2 && questionName.test(first.text)
    && blocks.some(({ token }) => token.type === 'heading' && token.depth === 2 && /^Assistant$/i.test(token.text))
  const boldMarkers = blocks.map(({ token }) => token.type === 'paragraph'
    ? /^\*\*([^*\n]+)\*\*(?:[ \t]+[^\n]+)?$/.exec(token.raw.trimEnd())?.[1] ?? '' : '')
  // CC Switch places the localized role and optional timestamp in a paragraph of their own.
  const switchTranscript = !!title && boldMarkers.some(label => agentName.test(label))
  const dshTranscript = !!title && blocks[1]?.token.type === 'paragraph' && blocks[1].token.raw.trim() === 'Session file:'
    && blocks[2]?.token.type === 'code' && /(?:^|[\\/])session\.v\d+\.jsonl(?:\.zstd)?$/i.test(blocks[2].token.text.trim())

  return blocks.flatMap(({ token, lineNumber }, index) => {
    if (dshTranscript && token.type === 'blockquote') return [entry(token.text, lineNumber)]
    const roleHeading = token.type === 'heading' && (
      ((agentTranscript || grokTranscript) && token.depth === 2)
      || (titledAgent?.toLowerCase() === 'kimi' && token.depth === 3)
    ) && questionName.test(token.text)
    const copilotQuestion = copilotTranscript && token.type === 'heading' && token.depth === 3 && token.text === '👤 User'
    const geminiQuestion = geminiTranscript && token.type === 'heading' && token.depth === 2 && token.text === 'USER 🧑‍💻'
    const roleMarker = switchTranscript && questionName.test(boldMarkers[index])
    if (!roleHeading && !roleMarker && !copilotQuestion && !geminiQuestion) return []
    const next = blocks[index + 1]?.token
    const empty = !next || next.type === 'hr' || (next.type === 'heading' && (isAgentRole(next.text) || questionName.test(next.text) || next.text === '💬 Copilot'))
      || Boolean(roleMarker && (isAgentRole(boldMarkers[index + 1] ?? '') || questionName.test(boldMarkers[index + 1] ?? '')))
    return [entry(empty ? '' : next.raw, lineNumber)]
  })
}

function messageText(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content.map(part => {
    const { type, text: value } = record(part)
    if (!type || type === 'text' || type === 'input_text') return text(value)
    if (type === 'image' || type === 'input_image' || type === 'image_url') return '图片'
    return ''
  }).filter(Boolean).join(' ')
}

function humanMessage(content: unknown): string | null {
  if (Array.isArray(content) && content.some(part => record(part).type === 'tool_result')) return null
  const raw = messageText(content)
  const prompt = (raw.match(/<user_query>([\s\S]*?)<\/user_query>/i)?.[1] ?? raw)
    .replace(/<system-reminder>[\s\S]*?<\/system-reminder>/gi, '').trim()
  return prompt && !/^(?:# AGENTS\.md instructions|<environment_context>|<session_context>|<permissions instructions>|<local-command-(?:caveat|stdout)>|<command-name>|<task-notification>|<user-prompt-submit-hook>)/i.test(prompt)
    ? prompt : null
}

interface NativeQuestion {
  content: unknown
  kind?: 'codex' | 'kimi'
  priority?: number
  id?: string
}

function nativeQuestion(value: RecordValue, fileName: string, gemini: boolean): NativeQuestion | undefined {
  const message = record(value.message)
  const payload = record(value.payload)
  const data = record(value.data)
  switch (value.type) {
    case 'event_msg':
      if (payload.type === 'user_message') return { content: payload.message || (Array.isArray(payload.images) && payload.images.length ? '图片' : ''), kind: 'codex', priority: 2 }
      break
    case 'response_item':
      if (payload.type === 'message' && payload.role === 'user') return { content: payload.content, kind: 'codex', priority: 1 }
      break
    case 'user/message':
      if (record(value.surfaceOp).op !== 'replace' && (!record(data.source).kind || record(data.source).kind === 'user')) {
        return { content: data.content, id: text(data.id) }
      }
      break
    case 'user.message':
      if (data.messageId || value.timestamp) return { content: data.content }
      break
    case 'turn.prompt':
      return { content: value.input, kind: 'kimi', priority: 3 }
    case 'agent.message.appended':
      if (record(message.message).role === 'user') return { content: record(message.message).content, kind: 'kimi', priority: 2 }
      break
    case 'context.append_message':
      if (message.role === 'user') return { content: message.content, kind: 'kimi', priority: 1 }
      break
    case 'message':
      if (value.role === 'user' && typeof value.sessionId === 'string') return { content: value.content }
      if (message.role === 'user' && (value.timestamp || value.parentId)) return { content: message.content }
      break
    case 'user':
      if (message.role === 'user' && (value.sessionId || value.uuid) && !value.isMeta && !value.isCompactSummary && !value.toolUseResult) return { content: message.content }
      if (gemini || fileName === 'chat_history.jsonl') return { content: value.content, id: text(value.id) }
      break
    default:
      if (value.role === 'user' && typeof value.ts === 'number') return { content: value.content }
  }
}

function jsonLinesOutline(source: string, fileName: string): ConversationFileEntry[] {
  const questions: Array<{ position: ConversationFileEntry; kind?: NativeQuestion['kind']; priority?: number }> = []
  const priorities = { codex: 0, kimi: 0 }
  const seenIds = new Set<string>()
  let gemini = false
  for (const [index, line] of source.split(/\r\n?|\n/).entries()) {
    if (!/"(?:user|user_message|user\/message|user\.message|turn\.prompt|sessionId)"/.test(line)) continue
    let value: RecordValue
    try { value = record(JSON.parse(line)) } catch { continue }
    if (value.sessionId && (typeof value.projectHash === 'string' || typeof value.startTime === 'string')) gemini = true
    const question = nativeQuestion(value, fileName, gemini)
    if (!question) continue
    const prompt = humanMessage(question.content)
    if (!prompt || (question.id && seenIds.has(question.id))) continue
    if (question.id) seenIds.add(question.id)
    if (question.kind) priorities[question.kind] = Math.max(priorities[question.kind], question.priority ?? 0)
    questions.push({ position: entry(prompt, index + 1, line.search(/\S/) + 1), kind: question.kind, priority: question.priority })
  }
  return questions.filter(question => !question.kind || question.priority === priorities[question.kind]).map(question => question.position)
}

function jsonOutline(source: string, fileName: string): ConversationFileEntry[] {
  if (!/"messages"\s*:|^\s*\[\s*\{/.test(source)) return []
  let parsed: unknown
  try { parsed = JSON.parse(source) } catch { return [] }
  const value = record(parsed)
  const items = Array.isArray(parsed) ? parsed : value.messages
  if (!Array.isArray(items)) return []
  const opencode = typeof record(value.info).id === 'string'
  const gemini = typeof value.sessionId === 'string' && (
    typeof value.projectHash === 'string' || typeof value.startTime === 'string'
    || items.some(message => record(message).type === 'gemini')
  )
  const geminiShare = Array.isArray(parsed) && items.every(item => typeof record(item).role === 'string' && Array.isArray(record(item).parts))
    && (fileName.startsWith('gemini-conversation-') || items.some(item => record(item).role === 'model'))
  if (!opencode && !gemini && !geminiShare) return []

  const questions = items.map((raw: unknown) => {
    const message = record(raw)
    if (opencode && record(message.info).role === 'user') return humanMessage(message.parts)
    if (opencode && message.type === 'user') return humanMessage(message.text)
    if (gemini && message.type === 'user') return humanMessage(message.content)
    if (geminiShare && message.role === 'user') return humanMessage(message.parts)
    return null
  })
  if (!questions.some(Boolean)) return []
  const { contents } = parseDocument(source, { schema: 'json' })
  const messages = isMap(contents) ? contents.get('messages') : contents
  if (!isSeq(messages)) return []
  const lineStarts = [0, ...Array.from(source.matchAll(/\r\n?|\n/g), newline => newline.index + newline[0].length)]
  let line = 0
  return messages.items.flatMap((node, index) => {
    const prompt = questions[index]
    if (!prompt || !isMap(node) || !node.range) return []
    const start = node.range[0]
    while (line + 1 < lineStarts.length && lineStarts[line + 1] <= start) line++
    return [entry(prompt, line + 1, start - lineStarts[line] + 1)]
  })
}

export function conversationFileOutline(path: string, source: string): ConversationFileEntry[] {
  const fileName = path.split(/[\\/]/).at(-1)?.toLowerCase() ?? ''
  const content = source.replace(/^\uFEFF/, '')
  if (fileName.endsWith('.txt') && /Claude Code\s+v\d/i.test(content.slice(0, 2000))) {
    const lines = content.split(/\r\n?|\n/)
    return lines.flatMap((line, index) => {
      const prompt = /^❯(?:\s+(.*)|\s*)$/.exec(line)
      if (!prompt) return []
      return [entry(prompt[1] || (/^ {2}\S/.test(lines[index + 1] ?? '') ? lines[index + 1] : ''), index + 1)]
    })
  }
  if (/^conversation-\d{4}-\d{2}-\d{2}\.txt$/.test(fileName) && /^●\s/m.test(content)) {
    return content.split(/\r\n?|\n/).flatMap((line, index) => line.startsWith('> ') ? [entry(line.slice(2), index + 1)] : [])
  }
  if (/\.(?:md|markdown|txt)$/.test(fileName)) return markdownOutline(content)
  if (/\.json$/.test(fileName)) return jsonOutline(content, fileName)
  if (/\.(?:jsonl|ndjson)$/.test(fileName)) return jsonLinesOutline(content, fileName)
  return []
}
