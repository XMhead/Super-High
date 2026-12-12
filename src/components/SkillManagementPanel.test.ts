import { createApp, h, nextTick, ref } from 'vue'
import { afterEach, expect, it, vi } from 'vitest'
import SkillManagementPanel from './SkillManagementPanel.vue'
import AppDialog from './AppDialog.vue'
import { backend, type SkillManagement } from '@/lib/tauri'

const sample: SkillManagement = {
  skills: [{ scope: 'system', name: 'Build', description: 'Build project', folder: 'build', path: 'S:/build/SKILL.md' }],
  configuredScopes: [],
  targets: [{ id: 'project/cli', scope: 'project', label: 'CLI', path: 'D:/app/.cli/skills', configured: false }],
  states: { 'S:/build/SKILL.md': { 'project/cli': 'missing' } },
}

function mount() {
  const root = document.createElement('div')
  const project = ref('D:/app')
  const app = createApp({ render: () => [h(SkillManagementPanel, { projectPath: project.value }), h(AppDialog)] })
  app.mount(root)
  return { root, project, app }
}

afterEach(() => { vi.restoreAllMocks(); document.body.innerHTML = '' })

async function chooseFormat(format: 'folder' | 'zip' | 'rar' = 'zip') {
  await nextTick()
  const select = document.querySelector<HTMLSelectElement>('[role="dialog"] [aria-label="导出格式"]')!
  expect(select).toBeTruthy()
  select.value = format
  select.dispatchEvent(new Event('change'))
  await nextTick()
  document.querySelector<HTMLButtonElement>('[role="dialog"] .app-dialog-button.primary')!.click()
  await nextTick()
}

it('links to the selected project target and refreshes its status', async () => {
  const read = vi.spyOn(backend, 'listSkillManagement').mockResolvedValue(sample)
  const link = vi.spyOn(backend, 'setSkillLink').mockResolvedValue()
  const { root, app } = mount()
  try {
    await vi.waitFor(() => expect(root.querySelector('.skill-summary')).toBeTruthy())
    root.querySelector<HTMLButtonElement>('.skill-summary')!.click()
    await nextTick()
    const scope = root.querySelector<HTMLSelectElement>('.skill-target-scope select')!
    scope.value = 'project'
    scope.dispatchEvent(new Event('change'))
    await nextTick()
    read.mockResolvedValue({ ...sample, states: { 'S:/build/SKILL.md': { 'project/cli': 'linked' } } })
    root.querySelector<HTMLButtonElement>('.skill-detail .skill-target button')!.click()
    await vi.waitFor(() => expect(root.textContent).toContain('取消链接'))
    expect(link).toHaveBeenCalledWith('D:/app', 'S:/build/SKILL.md', 'project/cli', true)
  } finally { app.unmount() }
})

it.each(['folder', 'zip', 'rar'] as const)('asks for %s format before opening the export directory picker', async format => {
  vi.spyOn(backend, 'listSkillManagement').mockResolvedValue(sample)
  const picker = vi.spyOn(backend, 'selectDirectory').mockResolvedValue('D:/out')
  const share = vi.spyOn(backend, 'exportSkill').mockResolvedValue(`D:/out/build.${format}`)
  const { root, app } = mount()
  try {
    await vi.waitFor(() => expect(root.querySelector('.skill-summary')).toBeTruthy())
    expect(root.querySelector('[aria-label="导出格式"]')).toBeNull()
    root.querySelector<HTMLButtonElement>('[aria-label="分享 Build"]')!.click()
    expect(picker).not.toHaveBeenCalled()
    await chooseFormat(format)
    await vi.waitFor(() => expect(share).toHaveBeenCalledWith('S:/build/SKILL.md', 'D:/out', 'build', format))
    expect(root.textContent).toContain(`D:/out/build.${format}`)
  } finally { app.unmount() }
})

it('discards a pending directory selection when the active project changes', async () => {
  vi.spyOn(backend, 'listSkillManagement').mockResolvedValue(sample)
  let select: (path: string) => void = () => {}
  const picker = vi.spyOn(backend, 'selectDirectory').mockImplementation(() => new Promise(resolve => { select = resolve }))
  const share = vi.spyOn(backend, 'exportSkill')
  const { root, app, project } = mount()
  try {
    await vi.waitFor(() => expect(root.querySelector('[aria-label="分享 Build"]')).toBeTruthy())
    root.querySelector<HTMLButtonElement>('[aria-label="分享 Build"]')!.click()
    await chooseFormat()
    expect(picker).toHaveBeenCalledOnce()
    project.value = 'D:/other'
    await nextTick()
    select('D:/out')
    await nextTick()
    expect(share).not.toHaveBeenCalled()
  } finally { app.unmount() }
})

it('cancels format selection without opening the native picker or exporting', async () => {
  vi.spyOn(backend, 'listSkillManagement').mockResolvedValue(sample)
  const picker = vi.spyOn(backend, 'selectDirectory')
  const share = vi.spyOn(backend, 'exportSkill')
  const { root, app } = mount()
  try {
    await vi.waitFor(() => expect(root.querySelector('.skill-summary')).toBeTruthy())
    root.querySelector<HTMLButtonElement>('[aria-label="分享 Build"]')!.click()
    await nextTick()
    document.querySelector<HTMLButtonElement>('.app-dialog-button:not(.primary)')!.click()
    await nextTick()
    expect(document.querySelector('[role="dialog"]')).toBeNull()
    expect(picker).not.toHaveBeenCalled()
    expect(share).not.toHaveBeenCalled()
    await vi.waitFor(() => expect(root.querySelector<HTMLButtonElement>('[aria-label="分享 Build"]')!.disabled).toBe(false))
  } finally { app.unmount() }
})

it('closes the pending format dialog when the project changes', async () => {
  vi.spyOn(backend, 'listSkillManagement').mockResolvedValue(sample)
  const picker = vi.spyOn(backend, 'selectDirectory')
  const { root, app, project } = mount()
  try {
    await vi.waitFor(() => expect(root.querySelector('.skill-summary')).toBeTruthy())
    root.querySelector<HTMLButtonElement>('[aria-label="分享 Build"]')!.click()
    await nextTick()
    expect(document.querySelector('[role="dialog"]')).toBeTruthy()
    project.value = 'D:/other'
    await nextTick()
    expect(document.querySelector('[role="dialog"]')).toBeNull()
    expect(picker).not.toHaveBeenCalled()
  } finally { app.unmount() }
})

it.each(['global', 'project'] as const)('syncs a configured %s copy target and counts the managed copy', async scope => {
  const target = { ...sample.targets[0], id: scope + '/cli', scope, configured: true }
  const skill = { ...sample.skills[0], scope }
  vi.spyOn(backend, 'listSkillManagement').mockResolvedValue({
    skills: [skill], targets: [target], configuredScopes: [scope], states: { [skill.path]: { [target.id]: 'copied' } },
  })
  const sync = vi.spyOn(backend, 'syncSkillshare').mockResolvedValue({ linked: 0, copied: 1, removed: 0, issues: [] })
  const { root, app } = mount()
  try {
    const label = scope === 'global' ? '全局' : '项目'
    const buttons = () => [...root.querySelectorAll('button')]
    buttons().find(button => button.textContent?.includes(label))!.click()
    await vi.waitFor(() => expect(root.textContent).toContain('1/1 已启用'))
    root.querySelector<HTMLButtonElement>('.skill-summary')!.click()
    await nextTick()
    expect(root.textContent).toContain('已同步副本')
    buttons().find(button => button.textContent === '按配置同步')!.click()
    await vi.waitFor(() => expect(root.textContent).toContain('写入 1 个副本'))
    expect(sync).toHaveBeenCalledWith('D:/app', scope)
  } finally { app.unmount() }
})
