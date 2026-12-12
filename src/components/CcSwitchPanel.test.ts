import { createApp, h } from 'vue'
import { afterEach, expect, it, vi } from 'vitest'
import CcSwitchPanel from './CcSwitchPanel.vue'
import { backend, type CcSwitchDetection } from '@/lib/tauri'

const result: CcSwitchDetection = {
  executablePath: null,
  databasePath: 'C:/Users/test/.cc-switch/cc-switch.db',
  databaseStatus: 'ready',
  platform: 'windows',
}

afterEach(() => { vi.restoreAllMocks() })

it('distinguishes an existing database from an install and refreshes both results', async () => {
  const detect = vi.spyOn(backend, 'detectCcSwitch').mockResolvedValue(result)
  const root = document.createElement('div')
  const app = createApp({ render: () => h(CcSwitchPanel) })
  app.mount(root)
  try {
    await vi.waitFor(() => expect(root.textContent).toContain('可只读访问'))
    expect(root.textContent).toContain('未找到程序')
    expect(root.textContent).toContain(result.databasePath)
    expect(root.querySelector('pre')?.textContent).toContain('/releases/latest')
    expect(root.querySelector('a')?.href).toBe('https://github.com/farion1231/cc-switch/releases/latest')
    detect.mockResolvedValue({ ...result, executablePath: 'D:/CC Switch/cc-switch.exe', databaseStatus: 'unreadable' })
    root.querySelector('button')!.click()
    await vi.waitFor(() => expect(root.textContent).toContain('无法读取'))
    expect(root.textContent).toContain('D:/CC Switch/cc-switch.exe')
    expect(root.textContent).toContain('已识别')
    expect(root.textContent).not.toContain('可只读访问')
  } finally { app.unmount() }
})

it('keeps the install instructions accessible after a detection error', async () => {
  vi.spyOn(backend, 'detectCcSwitch').mockRejectedValue(new Error('fixture error'))
  const root = document.createElement('div')
  const app = createApp({ render: () => h(CcSwitchPanel) })
  app.mount(root)
  try {
    await vi.waitFor(() => expect(root.textContent).toContain('fixture error'))
    expect(root.querySelector('pre')?.textContent).toBeTruthy()
    expect(root.querySelector('button')?.disabled).toBe(false)
  } finally { app.unmount() }
})
