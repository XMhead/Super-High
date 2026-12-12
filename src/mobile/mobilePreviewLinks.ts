import { parseLinkTarget, targetFromAnchor, type LinkTarget } from '@/lib/linkTargets'
import { normalizePath } from '@/lib/path'

export type MobileFileTarget = Extract<LinkTarget, { kind: 'file' }>

export function isMobileWorkspaceFile(path: string, root: string) {
  return Boolean(root && normalizePath(path).toLowerCase().startsWith(`${normalizePath(root).replace(/\/+$/, '').toLowerCase()}/`))
}

export function mobilePreviewLink(event: MouseEvent, cwd: string) {
  if (event.defaultPrevented || event.button !== 0) return
  const anchor = event.target instanceof Element ? event.target.closest('a[href]') : null
  if (!anchor || anchor.hasAttribute('download')) return
  const href = anchor.getAttribute('href') ?? ''
  if (href.startsWith('#')) return
  let target
  try { target = targetFromAnchor(anchor, cwd) } catch { return }
  if (!target) return
  event.preventDefault()
  if (target.kind === 'file') return target
  window.open(target.url, '_blank', 'noopener,noreferrer')
}

export function resolveMobileChatPath(path: string, root: string) {
  const target = parseLinkTarget(path, root)
  return target?.kind === 'file' && isMobileWorkspaceFile(target.path, root) ? { path: target.path, isFile: true } : null
}
