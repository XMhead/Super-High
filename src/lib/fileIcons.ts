import { File, FileCode2, FileImage, FileJson, FileText } from 'lucide-vue-next'
import BlockbenchIcon from '@/components/icons/BlockbenchIcon.vue'
import JavaIcon from '@/components/icons/JavaIcon.vue'
import NotepadPlusPlusIcon from '@/components/icons/NotepadPlusPlusIcon.vue'
import { isMediaFile } from './path'
import fileExtensions from './fileExtensions.json'
import { h, render, type Component } from 'vue'

export function fileIconTone(path: string, extension?: string | null) {
  extension = (extension ?? path.match(/\.[^./\\]+$/)?.[0] ?? '').toLowerCase()
  for (const tone of ['model', 'java', 'yaml', 'code', 'data', 'document'] as const) {
    if (fileExtensions[tone].includes(extension)) return tone
  }
  if (isMediaFile(path)) return 'image'
  return 'file'
}

export const fileIconComponents = { code: FileCode2, data: FileJson, document: FileText, image: FileImage, model: BlockbenchIcon, java: JavaIcon, yaml: NotepadPlusPlusIcon, file: File }

/** Shared file icons for rendered Markdown, which has no Vue component tree. */
export function fileIconElement(path: string): HTMLElement {
  const tone = fileIconTone(path)
  const holder = document.createElement('span')
  holder.className = `tree-kind-icon ${tone}`
  holder.setAttribute('aria-hidden', 'true')
  render(h(fileIconComponents[tone] as Component, { size: 14 }), holder)
  const icon = holder.cloneNode(true) as HTMLElement
  render(null, holder)
  return icon
}
