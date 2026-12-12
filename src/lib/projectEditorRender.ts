import { renderCodeBlock, renderMarkdown } from './markdown'

export function renderProjectEditorContent(content: unknown, format: unknown): string {
  if (typeof content !== 'string') throw new Error('渲染内容必须是文本。')
  if (!['markdown', 'ansi', 'plain'].includes(String(format))) throw new Error('未知的文本格式。')
  const autoAnsi = format === 'markdown' && !content.includes('```') && /(?:\x1b\[|\\(?:x1b|u001b)\[)/i.test(content)
  return format === 'markdown' && !autoAnsi
    ? renderMarkdown(content, { escapeRawHtml: true })
    : renderCodeBlock(content, format === 'ansi' || autoAnsi ? 'ansi' : '')
}
