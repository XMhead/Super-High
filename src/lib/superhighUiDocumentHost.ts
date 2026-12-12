import type { Component } from 'vue'
import type { EditorTab, WorkspaceFilesChangedEvent } from '@/types'
import type { LinkTarget } from './linkTargets'
import type { UiDraftResult } from './superhighUiDraft'

export type UiDocumentTab = Pick<EditorTab, 'id' | 'path' | 'content'>
export type UiComponentDrag = { phase: 'start'; label: string; text: string } | { phase: 'move' | 'cancel' | 'drop' }

export interface UiDocumentHost {
  rootPath(): string
  readFile(path: string): Promise<string>
  writeFile(path: string, content: string, previous: string | null): Promise<unknown>
  readMediaAsDataUrl(path: string): Promise<string>
  readImageAsDataUrl(path: string): Promise<string>
  readMediaPreview(path: string): Promise<{ url: string }>
  openUrl(url: string): Promise<unknown>
  openFile(target: Extract<LinkTarget, { kind: 'file' }>): Promise<unknown>
  onFilesChanged(handler: (event: WorkspaceFilesChangedEvent) => void): Promise<() => void>
  watchFiles(owner: string, root: string, paths: Array<{ path: string; kind: 'file' }>): Promise<unknown>
  submitDraft(path: string, text: string): Promise<UiDraftResult>
  saveSource(content: string, previous: string): Promise<void>
  componentDrag?(event: UiComponentDrag): Promise<void>
  immediateState?: boolean
  editorComponent?: Component
}
