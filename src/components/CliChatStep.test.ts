import { createApp, h, nextTick, ref } from 'vue'
import { afterEach, expect, it, vi } from 'vitest'
import CliChatStep from './CliChatStep.vue'
import type { CliChatStep as Step } from '@/lib/tauri'

let app: ReturnType<typeof createApp> | undefined
let host: HTMLDivElement
afterEach(() => { app?.unmount(); host?.remove() })
function mount(step: Step, loadContent = vi.fn()) {
  const current = ref(step)
  host = document.createElement('div')
  document.body.append(host)
  app = createApp({ render: () => h(CliChatStep, { step: current.value, loadContent }) })
  app.mount(host)
  return current
}

it('shows failures and native metadata without hiding them inside another closed disclosure', async () => {
  mount({ kind: 'tool', title: '运行命令', detail: 'cargo test', status: 'failed', exitCode: 1, durationMs: 250,
    input: '{"cmd":"cargo test"}', output: 'compile failed', outputLines: 1, cwd: 'file:///D:/%E9%A1%B9%E7%9B%AE' })
  expect(host.querySelector('details')?.open).toBe(true)
  expect(host.querySelector('summary')?.textContent).toContain('失败 exit 1')
  expect(host.querySelector('summary')?.textContent).toContain('250ms')
  expect(host.querySelector('.cli-chat-step-result')?.textContent).toContain('compile failed')
  expect(host.querySelector('.cli-chat-step-params')?.textContent).toContain('cargo test')
  expect(host.querySelector('.cli-chat-step-cwd')?.textContent).toContain('D:/项目')
})

it('highlights patch rows in failed exec parameters and keeps highlighting when the full input loads', async () => {
  const preview = [
    'const patch=String.raw`*** Begin Patch',
    '*** Update File: AGENTS.md',
    '@@',
    ' - retained context',
    '-- old Markdown list item',
    '+- new <section> & text',
    '*** Add File: notes.md',
    '+new file',
  ].join('\n')
  const load = vi.fn().mockResolvedValue({ text: `${preview}\n+another line\n*** End Patch\n\x60\n+wrapper code`, nextOffset: null })
  mount({ kind: 'tool', title: 'exec', detail: '', status: 'failed', input: preview, inputTruncated: true,
    inputRef: { offset: 1, length: 2, pointer: '/payload/input', command: false }, output: '+plain output\n-plain output' }, load)

  const params = host.querySelector('.cli-chat-step-params')!
  const rows = (kind: string) => [...params.querySelectorAll(`.sh-patch-${kind}`)].map(row => row.textContent)
  expect(rows('removed')).toEqual(['-- old Markdown list item'])
  expect(rows('added')).toEqual(['+- new <section> & text', '+new file'])
  expect(params.querySelector('section')).toBeNull()
  expect(params.querySelector('code')?.textContent).toContain('\n - retained context\n')
  expect(host.querySelector('.cli-chat-step-result .sh-apply-patch')).toBeNull()

  params.querySelector('button')!.click()
  await vi.waitFor(() => expect(rows('added')).toEqual(['+- new <section> & text', '+new file', '+another line']))
  expect(params.querySelector('code')?.textContent).toContain('\n+wrapper code')
})

it('keeps successful content unmounted and fetches native full output only on explicit expansion', async () => {
  const reference = { offset: 10, length: 100, pointer: '/payload/output', command: false }
  const load = vi.fn().mockResolvedValueOnce({ text: 'full output\nfirst page', nextOffset: 22 }).mockResolvedValueOnce({ text: '\nlast page', nextOffset: null })
  mount({ kind: 'tool', title: '运行命令', detail: 'test', output: 'preview', outputTruncated: true, outputRef: reference }, load)
  expect(host.querySelector('.cli-chat-step-output')).toBeNull()
  expect(load).not.toHaveBeenCalled()
  const tool = host.querySelector<HTMLDetailsElement>('details')!
  tool.open = true
  tool.dispatchEvent(new Event('toggle'))
  await nextTick()
  expect(load).not.toHaveBeenCalled()
  const button = [...host.querySelectorAll('button')].find(button => button.textContent === '显示全文')!
  button.click()
  await vi.waitFor(() => expect(host.querySelector('.cli-chat-step-result')?.textContent).toContain('full output'))
  expect(load).toHaveBeenCalledWith(reference, 0)
  ;[...host.querySelectorAll('button')].find(button => button.textContent === '加载更多')!.click()
  await vi.waitFor(() => expect(host.querySelector('.cli-chat-step-result')?.textContent).toContain('last page'))
  expect(load).toHaveBeenLastCalledWith(reference, 22)
})

it('retains the preview and permits retry when reading full native output fails', async () => {
  const load = vi.fn().mockRejectedValueOnce(new Error('log unavailable')).mockResolvedValueOnce({ text: 'recovered', nextOffset: null })
  mount({ kind: 'tool', title: 'test', detail: '', status: 'failed', output: 'preview', outputTruncated: true,
    outputRef: { offset: 1, length: 2, pointer: '/payload/output', command: false } }, load)
  ;[...host.querySelectorAll('button')].find(button => button.textContent === '显示全文')!.click()
  await vi.waitFor(() => expect(host.querySelector('[role=alert]')?.textContent).toContain('log unavailable'))
  expect(host.querySelector('.cli-chat-step-result')?.textContent).toContain('preview')
  ;[...host.querySelectorAll('button')].find(button => button.textContent === '重试')!.click()
  await vi.waitFor(() => expect(host.querySelector('.cli-chat-step-result')?.textContent).toContain('recovered'))
})
