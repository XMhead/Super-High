import { createApp, h, nextTick } from 'vue'
import { afterEach, expect, it } from 'vitest'
import AppDialog from './AppDialog.vue'
import { appConfirm, appPrompt, resolveAppDialog } from '@/lib/appDialog'

afterEach(() => { resolveAppDialog(null); document.body.innerHTML = '' })

it('preserves confirmation and prompt values with the shared dialog', async () => {
  const root = document.createElement('div')
  const app = createApp({ render: () => h(AppDialog) })
  app.mount(root)
  try {
    const confirmation = appConfirm('确认操作')
    await nextTick()
    document.querySelector<HTMLButtonElement>('.app-dialog-button.primary')!.click()
    expect(await confirmation).toBe(true)
    const prompt = appPrompt('输入名称', '原名')
    await nextTick()
    const input = document.querySelector<HTMLInputElement>('.app-dialog-input')!
    expect(input.value).toBe('原名')
    input.value = '新名'
    input.dispatchEvent(new Event('input'))
    await nextTick()
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }))
    expect(await prompt).toBe('新名')
  } finally { app.unmount() }
})
