import { reactive } from 'vue'

export type AppDialogKind = 'confirm' | 'prompt' | 'select'

export interface AppDialogRequest {
  kind: AppDialogKind
  title: string
  message: string
  defaultValue?: string
  confirmLabel?: string
  placeholder?: string
  options?: readonly { value: string; label: string }[]
  resolve: (value: boolean | string | null) => void
}

export const appDialogState = reactive<{ request: AppDialogRequest | null }>({ request: null })

function open(request: Omit<AppDialogRequest, 'resolve'>, signal?: AbortSignal): Promise<boolean | string | null> {
  if (signal?.aborted) return Promise.resolve(null)
  return new Promise((resolve) => {
    const finish = (value: boolean | string | null) => {
      signal?.removeEventListener('abort', abort)
      resolve(value)
    }
    const abort = () => {
      if (appDialogState.request?.resolve === finish) appDialogState.request = null
      finish(null)
    }
    appDialogState.request = { ...request, resolve: finish }
    signal?.addEventListener('abort', abort, { once: true })
  })
}

export function appConfirm(message: string, title = 'Super High', confirmLabel = '确认'): Promise<boolean> {
  return open({ kind: 'confirm', title, message, confirmLabel }).then((value) => value === true)
}

export function appPrompt(message: string, defaultValue = '', title = 'Super High'): Promise<string | null> {
  return open({ kind: 'prompt', title, message, defaultValue }).then((value) => typeof value === 'string' ? value : null)
}

export function appSelect<T extends string>(message: string, options: readonly { value: T; label: string }[], defaultValue: T, title = 'Super High', signal?: AbortSignal): Promise<T | null> {
  return open({ kind: 'select', title, message, options, defaultValue }, signal)
    .then(value => options.some(option => option.value === value) ? value as T : null)
}

export function resolveAppDialog(value: boolean | string | null) {
  const request = appDialogState.request
  if (!request) return
  appDialogState.request = null
  request.resolve(value)
}
