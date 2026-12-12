import type { InjectionKey } from 'vue'

export interface EmbeddedEditor {
  id: string
  path: string
  document: string
  context: { pageId: string | null; codePreviewRoot: string | null }
  fileWatch: unknown
  storage: Record<string, string>
}

export interface EmbeddedEditorHost {
  theme(): Record<string, unknown>
  rootPath(): string
  request<T>(method: string, args: object): Promise<T>
  subscribe(editor: string, listener: (data: unknown) => void): () => void
  onFiles(listener: (paths: string[], kind: string) => void): () => void
  ready?(editor: string): void
}

export const embeddedEditorHost: InjectionKey<EmbeddedEditorHost> = Symbol('embedded editor host')
