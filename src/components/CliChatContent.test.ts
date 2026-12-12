import { createApp, h, nextTick, ref } from 'vue'
import { afterEach, expect, it, vi } from 'vitest'
import CliChatContent from './CliChatContent.vue'
import * as markdown from '@/lib/markdown'

const mocks = vi.hoisted(() => ({ resolve: vi.fn(async (_path: string): Promise<{ path: string; isFile: boolean } | null> => null) }))
vi.mock('@/lib/tauri', () => ({ backend: { resolveTerminalPath: mocks.resolve } }))
let app: ReturnType<typeof createApp> | undefined
let host: HTMLDivElement | undefined
afterEach(() => { app?.unmount(); host?.remove(); vi.restoreAllMocks(); vi.useRealTimers(); mocks.resolve.mockReset() })

it('appends live text in place, respects Markdown changes and flushes the last update on completion', async () => {
  vi.useFakeTimers()
  const text = ref('保留 **已有** 内容')
  const streaming = ref(true)
  host = document.createElement('div')
  app = createApp({ render: () => h(CliChatContent, { text: text.value, format: 'markdown', streaming: streaming.value, linkPaths: false }) })
  app.mount(host)
  const bold = host.querySelector('strong')
  text.value += '，继续输出'
  await vi.advanceTimersByTimeAsync(40)
  expect(host.querySelector('strong')).toBe(bold)
  expect(host.textContent?.trim()).toBe('保留 已有 内容，继续输出')
  text.value += ' **新增**'
  await vi.advanceTimersByTimeAsync(40)
  expect(host.querySelectorAll('strong')).toHaveLength(2)
  text.value = '最终 & 完整'
  streaming.value = false
  await nextTick()
  expect(host.textContent?.trim()).toBe('最终 & 完整')
  expect(vi.getTimerCount()).toBe(0)
})

it('keeps completed Markdown DOM and parses only the changing final block', async () => {
  const render = vi.spyOn(markdown, 'renderMarkdown')
  const text = ref('## Heading\n\nStable **paragraph**\n\nFirst tail')
  host = document.createElement('div'); document.body.append(host)
  app = createApp({ setup: () => () => h(CliChatContent, { text: text.value, format: 'markdown', linkPaths: false }) }); app.mount(host)
  const heading = host.querySelector('h2')
  const paragraph = host.querySelector('strong')
  const calls = render.mock.calls.length
  text.value += ' grows'
  await nextTick()
  expect(render.mock.calls.length).toBe(calls + 1)
  expect(host.querySelector('h2')).toBe(heading)
  expect(host.querySelector('strong')).toBe(paragraph)
  expect(host.textContent).toContain('First tail grows')
  expect(mocks.resolve).not.toHaveBeenCalled()
  text.value += '\n\n## Second heading'
  await nextTick()
  expect([...host.querySelectorAll('h2')].map(node => node.id)).toEqual(['md-heading-0', 'md-heading-1'])
})

it('keeps a pending path resolution across an unchanged block and drops stale tail results', async () => {
  let finish!: (value: { path: string; isFile: boolean }) => void
  mocks.resolve.mockImplementation(() => new Promise(resolve => { finish = resolve }))
  const text = ref('Read `D:/demo/code.ts`.\n\nTail')
  host = document.createElement('div'); document.body.append(host)
  app = createApp({ setup: () => () => h(CliChatContent, { text: text.value, cwd: 'D:/demo', format: 'markdown' }) }); app.mount(host)
  text.value += ' grows'
  await nextTick()
  expect(mocks.resolve).toHaveBeenCalledTimes(1)
  finish({ path: 'D:/demo/code.ts', isFile: true })
  await vi.waitFor(() => expect(host?.querySelector('[data-workspace-path]')).not.toBeNull())
  expect(host.textContent).toContain('Tail grows')
})
