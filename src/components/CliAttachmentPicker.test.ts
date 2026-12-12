import { createApp, nextTick } from 'vue'
import { afterEach, expect, it, vi } from 'vitest'
import CliAttachmentPicker from './CliAttachmentPicker.vue'

const mocks = vi.hoisted(() => ({ select: vi.fn(), error: vi.fn() }))
vi.mock('@/lib/tauri', () => ({ backend: { selectFiles: mocks.select } }))
vi.mock('@/stores/workspace', () => ({ useWorkspaceStore: () => ({ workspace: { rootPath: 'D:/Current' }, showErrorMessage: mocks.error }) }))
let app: ReturnType<typeof createApp>
let host: HTMLDivElement
afterEach(() => { app?.unmount(); host?.remove(); vi.clearAllMocks() })

function mount() {
  const selected = vi.fn()
  host = document.createElement('div')
  document.body.append(host)
  app = createApp(CliAttachmentPicker, { directory: 'D:/Old session', onSelect: selected })
  app.mount(host)
  return selected
}

it('opens at the current workspace and leaves the draft untouched on cancel or failure', async () => {
  mocks.select.mockResolvedValueOnce([]).mockRejectedValueOnce(new Error('dialog unavailable'))
  const selected = mount()
  host.querySelector('button')!.click()
  await vi.waitFor(() => expect(mocks.select).toHaveBeenCalledWith('D:/Current'))
  await nextTick()
  expect(selected).not.toHaveBeenCalled()
  host.querySelector('button')!.click()
  await vi.waitFor(() => expect(mocks.error).toHaveBeenCalledWith(expect.stringContaining('dialog unavailable')))
  expect(selected).not.toHaveBeenCalled()
})

it('ignores a dialog result after its session has been unmounted', async () => {
  let finish!: (paths: string[]) => void
  mocks.select.mockImplementationOnce(() => new Promise<string[]>(resolve => { finish = resolve }))
  const selected = mount()
  host.querySelector('button')!.click()
  app.unmount()
  finish(['D:/Current/file.pdf'])
  await Promise.resolve()
  expect(selected).not.toHaveBeenCalled()
})
