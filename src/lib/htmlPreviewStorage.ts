import { normalizePath } from './path'
import storageFrame from './htmlPreviewStorageFrame.js?raw'

export const HTML_PREVIEW_STORAGE_MESSAGE = 'superhigh-html:storage'

export interface NativeHtmlStorage {
  channel: string
  entries: Record<string, string>
}

function storageKey(path: string) {
  return `superhigh:html-storage:${normalizePath(path).toLowerCase()}`
}

export function persistHtmlPreviewStorage(path: string, data: unknown) {
  if (!data || typeof data !== 'object') return false
  const message = data as { type?: unknown; entries?: unknown }
  if (message.type !== HTML_PREVIEW_STORAGE_MESSAGE) return false
  if (!message.entries || typeof message.entries !== 'object' || Array.isArray(message.entries)) return true
  const entries = Object.entries(message.entries)
  if (entries.some(([, value]) => typeof value !== 'string')) return true
  window.localStorage.setItem(storageKey(path), JSON.stringify(Object.fromEntries(entries)))
  return true
}

// Opaque sandbox origins cannot access Web Storage. Keep the sandbox isolated
// while providing the standard synchronous API with per-document persistence.
export function buildHtmlPreviewStorageBridge(path: string, native?: NativeHtmlStorage) {
  const create = (entries: string) => `;${storageFrame}(${entries.replace(/</g, '\\u003c')}`
  if (native) {
    return `${create(JSON.stringify(native.entries))}, (_, mutation) => {
      window.parent.postMessage({ type: '${HTML_PREVIEW_STORAGE_MESSAGE}', nativeChannel: ${JSON.stringify(native.channel)}, mutation }, '*');
    });`
  }
  let entries = '{}'
  try {
    const stored = JSON.parse(window.localStorage.getItem(storageKey(path)) ?? '{}')
    if (stored && typeof stored === 'object' && !Array.isArray(stored)) entries = JSON.stringify(stored)
  } catch {}
  return `${create(entries)}, (data) => {
    window.parent.postMessage({ type: '${HTML_PREVIEW_STORAGE_MESSAGE}', entries: Object.fromEntries(data) }, '*');
  });`
}
