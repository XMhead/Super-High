export interface CliQuestionReply { question: string; answer: string }

// Only the native envelope identifies an asynchronous reply. Ordinary user text
// may itself contain a question, "回答：" or a pasted JSON example.
export function parseCliQuestionReply(text: string): CliQuestionReply[] | undefined {
  const match = text.trim().match(/^<send_user_message_question_reply>([\s\S]*)<\/send_user_message_question_reply>$/)
  if (!match) return
  try {
    const value: unknown = JSON.parse(match[1]!)
    const rows: unknown[] = Array.isArray(value) ? value : [value]
    const replies: CliQuestionReply[] = []
    for (const row of rows) {
      if (!row || typeof row !== 'object' || !('answer' in row) || typeof row.answer !== 'string') return
      // Older single-question records only carried an item ID and the answer.
      const question = 'question' in row ? row.question
        : 'questionItemId' in row && typeof row.questionItemId === 'string' ? '' : undefined
      if (typeof question !== 'string') return
      replies.push({ question: stripCliControls(question), answer: stripCliControls(row.answer) })
    }
    if (replies.length) return replies
  } catch { /* Keep malformed records visible for diagnosis. */ }
}

export function chatUserMessage(source: string, preserveAnsi = false) {
  const replies = parseCliQuestionReply(source)
  const text = replies?.map(({ question, answer }) => question ? `${question}\n回答：${answer}` : answer).join('\n\n')
  return { text: text ?? stripCliControls(source, preserveAnsi), replies }
}

/** Keep SGR only for shared Markdown/code rendering; plain labels stay unstyled. */
export function cleanCliChatText(text: string, preserveAnsi = false): string {
  return text.includes('<send_user_message_question_reply>') ? chatUserMessage(text, preserveAnsi).text : stripCliControls(text, preserveAnsi)
}

function stripCliControls(text: string, preserveAnsi = false): string {
  const stripControls = (value: string) => value
    .replace(/(?:\u001b\]|\u009d)[\s\S]*?(?:\u0007|\u001b\\|\u009c)/g, '')
    .replace(/(?:\u001b\[|\u009b)[0-?]*[ -/]*[@-~]/g, '')
    .replace(/\u001b[ -/]*[@-~]/g, '')
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, '')
  return preserveAnsi
    ? text.replace(/(?:\u001b\]|\u009d)[\s\S]*?(?:\u0007|\u001b\\|\u009c)/g, '')
      .split(/((?:\u001b\[|\u009b)[0-9;]*m)/g).map((part, index) => index % 2 ? part : stripControls(part)).join('')
    : stripControls(text)
}

/** A local /model command need not generate an assistant record with a model field. */
export function modelFromCommandOutput(answer: string): string | undefined {
  const text = cleanCliChatText(answer)
  const changes = [...text.matchAll(/(?:Model changed to\s+([^\r\n]+)|Set model to\s+(.+?)\s+(?:and saved\b|for this session only\b))/gi)]
  const value = changes.at(-1)?.slice(1).find(Boolean)?.replace(/`/g, '').trim()
    .replace(/\s+for this session only[.!]?$/i, '').replace(/\s+(?:fast|standard|flex)$/i, '')
  return value ? concreteModelOption(value) : undefined
}

export function modelFromScreen(lines: { text: string }[], currentOnly = false): string | undefined {
  // The current status line wins over old startup banners and earlier /model output.
  const rows = lines.map(({ text }) => cleanCliChatText(text))
  const latest = [...rows].reverse()
  for (const text of latest) {
    const status = text.match(/^\s*(?:[│┃]\s*)?((?:gpt|o\d|codex|claude|gemini|deepseek|qwen|kimi|grok)[\w.\-[\]]*(?:\s+(?:with\s+)?(?:none|minimal|low|medium|high|xhigh|extra high|max|maximum|ultra)(?:\s+effort)?)?)(?:\s+(?:fast|standard|flex))?\s*[·•]\s*.+?\s*[·•]\s*(?:Context\b|\d+%)/i)
    if (status) return status[1]!.trim()
  }
  // Claude repaints its header after /model; old command output can remain below it.
  for (const text of latest) {
    const banner = text.match(/^\s*(.+?)\s*[·•]\s*(?:API Usage Billing|Claude (?:Pro|Max)|.*account)/i)
    if (banner) {
      const value = concreteModelOption(banner[1]!.replace(/^[\s\u2500-\u259f]+/u, '').trim())
      if (value) return value
    }
  }
  // The active picker row is newer than Codex's startup banner or old /model output.
  for (const text of latest) {
    const current = text.match(/^\s*[›❯>▶▸➤→]?\s*\d+[.)]\s+(.+?)\s+\(current\)(?:\s|$)/i)
    if (current) {
      const value = concreteModelOption(current[1]!)
      if (value) return value
    }
  }
  if (currentOnly) return undefined
  const changed = modelFromCommandOutput(rows.join('\n'))
  if (changed) return changed
  for (const text of latest) {
    const model = text.match(/\bmodel:\s*(.+?)(?:\s{2,}|$)/i)
    if (model) {
      const value = concreteModelOption(model[1]!.trim())
      if (value) return value
    }
  }
}

/** Claude describes the effective Default model in the option's detail. */
export function modelFromMenuOption(label: string, detail: string): string | undefined {
  return concreteModelOption(label) ?? (/^default\b/i.test(modelOptionLabel(label))
    ? concreteModelOption(detail.match(/\bcurrently\s+(.+)\)\s*$/i)?.[1] ?? '') : undefined)
}

/** Navigation rows and the CLI's Default alias do not identify an effective model. */
export function concreteModelOption(label: string): string | undefined {
  const value = modelOptionLabel(label)
  if (!value || reasoningOption(value) || /^(?:(?:default|custom)(?:\s+\([^)]*\))?$|more\s+reasoning(?:\b|…))/i.test(value)) return undefined
  return value
}

export function modelOptionLabel(label: string): string {
  return cleanCliChatText(label).replace(/\s*\((?:current|default)\)/gi, '').replace(/\s*[✓✔]\s*$/, '').trim()
}

/** The second Codex /model page selects effort, not another model. */
export function reasoningOption(label: string): string | undefined {
  const value = modelOptionLabel(label).toLowerCase()
  if (value === 'extra high') return 'xhigh'
  return /^(?:none|minimal|low|medium|high|xhigh|max|maximum|ultra)$/.test(value) ? value : undefined
}

export function modelWithReasoning(model: string, effort: string): string {
  if (!effort) return model
  return `${model.replace(/\s+(?:with\s+)?(?:none|minimal|low|medium|high|xhigh|extra high|max|maximum|ultra)(?:\s+effort)?$/i, '')} ${effort}`.trim()
}

/** Presentation only: preserve native model IDs in commands and stored state. */
export function formatModelLabel(label: string): string {
  if (!/^gpt-/i.test(label)) return label
  return label.replace(/^gpt-/i, 'GPT-').replace(/-(sol|astra|terra|luna)\b/gi,
    (_, name: string) => `-${name[0]!.toUpperCase()}${name.slice(1).toLowerCase()}`)
}
