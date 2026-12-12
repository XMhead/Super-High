import { mountScriptToolExtension, updateScriptToolTheme, type Progress } from '@/lib/scriptToolExtension'
import { typographyCssVariables } from '@/lib/typography'
import type { ScriptToolDescriptor, ScriptToolRunResponse } from '@/types'

interface Theme {
  colorScheme: 'light' | 'dark'
  vars: Record<string, string>
  fontFaces: string
}

const host = document.querySelector<HTMLElement>('#extension')!
const declarations = ({ vars }: Theme) => Object.entries({ ...typographyCssVariables(), ...vars })
  .map(([name, value]) => `${name}:${value};`).join('')
const pending = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void; progress?: Progress }>()
let channel = ''
let sequence = 0

function request<T>(method: string, arguments_: object, progress?: Progress): Promise<T> {
  return new Promise((resolve, reject) => {
    const id = ++sequence
    pending.set(id, { resolve: (value) => resolve(value as T), reject, progress })
    window.parent.postMessage({ type: 'script-tool:request', nativeChannel: channel, id, method, arguments: arguments_ }, '*')
  })
}

window.addEventListener('message', ({ source, data }) => {
  if (source !== window.parent || !data || typeof data !== 'object') return
  if (data.type === 'script-tool:init' && !channel) {
    const tool: ScriptToolDescriptor = data.tool
    const theme: Theme = data.theme
    channel = data.nativeChannel
    try {
      mountScriptToolExtension(host, data.source, tool, {
        workspace: data.workspace,
        run: (values, progress) => request<ScriptToolRunResponse>('run', { values }, progress),
        copy: (text) => request<void>('copy', { text }),
        notify: (message, level) => { void request<void>('notify', { message, level }) },
        openFile: (path, lineNumber, column) => request<void>('openFile', { path, lineNumber, column }),
      }, theme.colorScheme, declarations(theme), theme.fontFaces)
    } catch (error) {
      const message = document.createElement('p')
      message.textContent = `未加载脚本扩展 UI：${String(error)}`
      if (host.shadowRoot) host.shadowRoot.append(message)
      else host.append(message)
    }
    return
  }
  if (data.type === 'superhigh-editor:theme' && channel) {
    const theme: Theme = data
    updateScriptToolTheme(host, theme.colorScheme, declarations(theme), theme.fontFaces)
    return
  }
  const waiting = pending.get(data.id)
  if (!waiting) return
  if (data.type === 'script-tool:progress') {
    waiting.progress?.(data.progress)
  } else if (data.type === 'script-tool:reply') {
    pending.delete(data.id)
    if (data.error) waiting.reject(new Error(data.error))
    else waiting.resolve(data.result)
  }
})

window.parent.postMessage({ type: 'script-tool:ready' }, '*')
