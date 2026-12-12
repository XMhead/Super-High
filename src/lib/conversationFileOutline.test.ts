import { describe, expect, it } from 'vitest'
import { conversationFileOutline } from './conversationFileOutline'

describe('conversation file outline', () => {
  it.each([
    ['Codex', '# Codex conversation\n\n## User\n\n修复地图\n\n## Assistant\n\n已完成。', 3],
    ['Grok Build', '## User\n\n修复地图\n\n## Assistant\n\n已完成。', 1],
    ['Kimi', '# Kimi Session Export\n\n## Turn 1\n\n### User\n\n修复地图\n\n### Assistant\n\n已完成。', 5],
    ['Copilot CLI', '# 🤖 Copilot CLI Session\n\n<sub>⏱️ 16:00</sub>\n\n### 👤 User\n\n修复地图\n\n---\n\n### 💬 Copilot\n\n已完成。', 5],
    ['Gemini CLI', '## USER 🧑‍💻\n\n修复地图\n\n---\n\n## MODEL ✨\n\n已完成。', 1],
    ['CC Switch', '# 地图\n\n**你** 12月3日 16:00\n\n修复地图\n\n**WorkBuddy** 12月3日 16:01\n\n已完成。', 3],
    ['DeepSeek Harness', '# 地图\n\nSession file:\n\n```text\nD:/sessions/session.v3.jsonl.zstd\n```\n\n> 修复地图\n\n已完成。', 9],
  ])('indexes the question in a %s Markdown export', (_app, source, lineNumber) => {
    expect(conversationFileOutline('renamed.md', source.replace(/\n/g, '\r\n'))).toEqual([
      { label: '修复地图', lineNumber, column: 1 },
    ])
  })

  it('ignores ordinary documents and examples inside transcript code fences', () => {
    const example = '```md\n## User\n\n嗨\n\n## Assistant\n\n你好！\n```'
    expect(conversationFileOutline('README.md', `# Guide\n\n${example}`)).toEqual([])
    expect(conversationFileOutline('README.md', '# Guide\n\n## User\n\nAccount details')).toEqual([])
    expect(conversationFileOutline('log.md', `# Codex conversation\n\n## User\n\n真的问题\n\n## Assistant\n\n${example}`)).toHaveLength(1)
  })

  it('indexes Claude Code terminal exports including prompts on the next line', () => {
    const source = '╭── Claude Code v2.1.335 ──╮\n\n❯\n  修复地图\n\n● 已完成。'
    expect(conversationFileOutline('claude.txt', source)).toEqual([{ label: '修复地图', lineNumber: 3, column: 1 }])
  })

  it('recognizes CodeBuddy terminal exports without treating arbitrary quoted text as a session', () => {
    const source = '> 修复地图\n\n● 已完成。'
    expect(conversationFileOutline('conversation-2026-12-03.txt', source)).toEqual([{ label: '修复地图', lineNumber: 1, column: 1 }])
    expect(conversationFileOutline('notes.txt', source)).toEqual([])
  })

  it('deduplicates Codex event and response entries and excludes injected prompts', () => {
    const response = (message: string) => ({ type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: message }] } })
    const lines = [response('<environment_context>workdir</environment_context>'), response('确实是我问的'),
      { type: 'event_msg', payload: { type: 'user_message', message: '确实是我问的' } }]
    const source = lines.map(line => JSON.stringify(line)).join('\n') + '\n{"type":'
    expect(conversationFileOutline('renamed.jsonl', source)).toEqual([{ label: '确实是我问的', lineNumber: 3, column: 1 }])
  })

  it('indexes structured JSON exports at the actual columns, including compact files', () => {
    const source = JSON.stringify({ info: { id: 'ses_1' }, messages: [
      { info: { role: 'user' }, parts: [{ type: 'text', text: '第一问' }] },
      { type: 'user', text: '第二问' },
    ] })
    expect(conversationFileOutline('opencode.json', source)).toEqual([
      { label: '第一问', lineNumber: 1, column: source.indexOf('{"info":{"role"') + 1 },
      { label: '第二问', lineNumber: 1, column: source.indexOf('{"type":"user"') + 1 },
    ])
    expect(conversationFileOutline('ordinary.json', JSON.stringify({ messages: [{ role: 'user', content: '普通数据' }] }))).toEqual([])
  })

  it('recognizes Gemini share arrays as well as native event files', () => {
    const source = '[\n  {"role":"user","parts":[{"text":"第一问"}]},\n  {"role":"model","parts":[{"text":"回答"}]}\n]'
    expect(conversationFileOutline('share.json', source)).toEqual([{ label: '第一问', lineNumber: 2, column: 3 }])
    const native = '{"sessionId":"gemini-1","projectHash":"h"}\n{"id":"1","type":"user","content":[{"text":"第一问"}]}'
    expect(conversationFileOutline('session.jsonl', native)).toEqual([{ label: '第一问', lineNumber: 2, column: 1 }])
  })
})
