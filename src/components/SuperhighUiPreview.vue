<script setup lang="ts">
import { backend, onWorkspaceFilesChanged } from '@/lib/tauri'
import { fileLinkArguments } from '@/lib/linkTargets'
import { useWorkspaceStore } from '@/stores/workspace'
import type { UiDocumentHost } from '@/lib/superhighUiDocumentHost'
import type { UiDraftResult } from '@/lib/superhighUiDraft'
import type { EditorTab } from '@/types'
import SuperhighUiDocument from './SuperhighUiDocument.vue'

const props = defineProps<{
  tab: EditorTab
  submitDraft?: (path: string, text: string) => Promise<UiDraftResult>
  saveSource?: (content: string, previous: string) => Promise<void>
}>()
const store = useWorkspaceStore()
const host: UiDocumentHost = {
  rootPath: () => store.workspace?.rootPath ?? '',
  readFile: path => backend.readFile(path),
  writeFile: (path, content) => backend.writeFile(path, content),
  readMediaAsDataUrl: path => backend.readMediaAsDataUrl(path),
  readMediaPreview: path => backend.readMediaPreview(path),
  readImageAsDataUrl: path => backend.readImageAsDataUrl(path),
  openUrl: url => backend.openUrl(url),
  openFile: target => target.lineNumber || target.anchor
    ? store.openTerminalFileLink(...fileLinkArguments(target))
    : store.openFile(target.path),
  onFilesChanged: onWorkspaceFilesChanged,
  watchFiles: (owner, root, paths) => store.setEditorFileWatch(owner, root, paths),
  submitDraft: (path, text) => props.submitDraft ? props.submitDraft(path, text) : store.insertUiDraft(path, text),
  saveSource: async (content, previous) => {
    if (props.saveSource) await props.saveSource(content, previous)
    else {
      store.updateTabContent(props.tab.id, content)
      await store.saveTab(props.tab.id)
    }
  },
}
</script>

<template>
  <SuperhighUiDocument :tab="tab" :host="host" />
</template>
