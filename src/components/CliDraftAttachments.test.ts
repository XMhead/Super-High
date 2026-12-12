import { createApp, h, nextTick, reactive } from 'vue'
import { afterEach, expect, it, vi } from 'vitest'
import CliDraftAttachments from './CliDraftAttachments.vue'
const mocks = vi.hoisted(() => ({ sizes: vi.fn(), preview: vi.fn(), open: vi.fn(), error: vi.fn() }))
vi.mock('@/lib/tauri', () => ({ backend: { fileSizes: mocks.sizes, readImageAsDataUrl: mocks.preview } }))
vi.mock('@/stores/workspace', () => ({ useWorkspaceStore: () => ({ openTerminalFileLink: mocks.open, showErrorMessage: mocks.error }) }))
let app: ReturnType<typeof createApp>
let host: HTMLDivElement
afterEach(() => { app?.unmount(); host?.remove(); vi.clearAllMocks() })

it('loads metadata as one batch and keeps all files visible with shared icons, sizes and preview actions', async () => {
  mocks.sizes.mockResolvedValue([828, 0, null, 1536])
  mocks.preview.mockResolvedValue('data:image/png;base64,preview')
  const remove = vi.fn()
  host = document.createElement('div'); document.body.append(host)
  app = createApp(CliDraftAttachments, {
    files: ['config.yml', 'empty.txt', 'missing.pdf'].map(fileName => ({ id: fileName, fileName, path: `D:/Repo/${fileName}` })),
    images: [{ id: 'image', fileName: 'image.png', path: 'D:/Repo/image.png', previewUrl: '' }], onRemoveFile: remove,
  })
  app.mount(host)
  await vi.waitFor(() => expect(host.textContent).toContain('YML · 828 B'))
  expect(host.textContent).toContain('TXT · 0 B')
  expect(host.textContent).toContain('PDF · 大小不可用')
  expect(host.textContent).toContain('PNG · 1.5 KB')
  expect(mocks.sizes).toHaveBeenCalledOnce()
  expect(host.querySelector('.tree-kind-icon.yaml')).not.toBeNull()
  expect(host.querySelectorAll('.cli-image-chip')).toHaveLength(4)
  host.querySelector<HTMLButtonElement>('[aria-label="查看文件：config.yml"]')!.click()
  expect(mocks.open).toHaveBeenCalledWith('D:/Repo/config.yml')
  host.querySelector<HTMLButtonElement>('[aria-label="移除文件：config.yml"]')!.click()
  expect(remove).toHaveBeenCalledWith('config.yml')
})

it('does not let a late metadata result replace the current attachment list', async () => {
  let finish!: (sizes: number[]) => void
  mocks.sizes.mockImplementationOnce(() => new Promise(resolve => { finish = resolve })).mockResolvedValueOnce([2048])
  const props = reactive({ files: [{ id: 'old', path: 'D:/old.txt', fileName: 'old.txt' }], images: [] })
  host = document.createElement('div'); document.body.append(host)
  app = createApp({ render: () => h(CliDraftAttachments, props) })
  app.mount(host)
  props.files = [{ id: 'new', path: 'D:/new.txt', fileName: 'new.txt' }]
  await nextTick()
  finish([828])
  await vi.waitFor(() => expect(host.textContent).toContain('new.txtTXT · 2 KB'))
  expect(host.textContent).not.toContain('old.txt')
})
