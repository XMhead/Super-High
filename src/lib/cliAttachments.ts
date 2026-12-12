import { fileNameFromPath, type CliImageAttachment } from './cliImagePaste'
import type { CliTextAttachment } from './cliTextPaste'
import { isMediaImage, normalizePath } from './path'

export function appendCliAttachments(paths: string[], images: CliImageAttachment[], files: CliTextAttachment[]) {
  const key = (path: string) => /^[a-z]:[\\/]|^[/\\]{2}/i.test(path) ? normalizePath(path).toLowerCase() : path
  const existing = new Set([...images, ...files].map(item => key(item.path)))
  const next = { images: [...images], files: [...files] }
  for (const path of paths) {
    if (!path.trim() || existing.has(key(path))) continue
    existing.add(key(path))
    const item = { id: crypto.randomUUID(), path, fileName: fileNameFromPath(path) }
    if (isMediaImage(path)) next.images.push({ ...item, previewUrl: '' })
    else next.files.push(item)
  }
  return next
}

export function formatAttachmentSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  const units = ['KB', 'MB', 'GB', 'TB']
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)) - 1, units.length - 1)
  return `${Number((bytes / 1024 ** (index + 1)).toFixed(1))} ${units[index]}`
}
