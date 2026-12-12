<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type * as MonacoTypes from 'monaco-editor'

import { loadMonaco, MONACO_UNICODE_HIGHLIGHT } from '@/lib/monaco'
import { inferLanguage } from '@/lib/path'
import { applyEditorTheme, EDITOR_THEME_ID } from '@/lib/editorTheme'
import { useWorkspaceStore } from '@/stores/workspace'

const props = withDefaults(defineProps<{
  path: string
  oldText: string
  newText: string
  chatReview?: boolean
  initialLine?: number
}>(), { chatReview: false })

const emit = defineEmits<{ 'change-count': [count: number] }>()

const store = useWorkspaceStore()
const host = ref<HTMLDivElement | null>(null)
let monaco: Awaited<ReturnType<typeof loadMonaco>> | null = null
let diffEditor: MonacoTypes.editor.IStandaloneDiffEditor | null = null
let originalModel: MonacoTypes.editor.ITextModel | null = null
let modifiedModel: MonacoTypes.editor.ITextModel | null = null
let pendingReveal = false
let disposed = false

function monoFontFamily() {
  return getComputedStyle(document.documentElement).getPropertyValue('--font-mono').trim()
}

function monoFontWeight() {
  return getComputedStyle(document.documentElement).getPropertyValue('--font-mono-weight').trim() || 'normal'
}

// 切换文件时复用同一对模型，只替换内容和语言，避免反复销毁重建编辑器状态。
function applyModels() {
  if (!monaco || !diffEditor) return
  const language = inferLanguage(props.path)
  if (!originalModel || !modifiedModel) {
    originalModel = monaco.editor.createModel(props.oldText, language)
    modifiedModel = monaco.editor.createModel(props.newText, language)
    diffEditor.setModel({ original: originalModel, modified: modifiedModel })
  } else {
    if (originalModel.getLanguageId() !== language) monaco.editor.setModelLanguage(originalModel, language)
    if (modifiedModel.getLanguageId() !== language) monaco.editor.setModelLanguage(modifiedModel, language)
    if (originalModel.getValue() !== props.oldText) originalModel.setValue(props.oldText)
    if (modifiedModel.getValue() !== props.newText) modifiedModel.setValue(props.newText)
  }
  pendingReveal = true
  diffEditor.getModifiedEditor().setScrollTop(0)
}

function syncTheme() {
  if (monaco) applyEditorTheme(monaco, store.currentThemeId)
}

defineExpose({
  goToDiff: (direction: 'previous' | 'next') => diffEditor?.goToDiff(direction),
  currentLine: () => diffEditor?.getModifiedEditor().getPosition()?.lineNumber,
})

onMounted(async () => {
  monaco = await loadMonaco()
  if (disposed || !host.value) return
  syncTheme()
  diffEditor = monaco.editor.createDiffEditor(host.value, {
    theme: EDITOR_THEME_ID,
    readOnly: true,
    originalEditable: false,
    automaticLayout: true,
    renderSideBySide: false,
    enableSplitViewResizing: false,
    minimap: { enabled: false },
    scrollBeyondLastLine: false,
    stickyScroll: { enabled: false },
    unicodeHighlight: MONACO_UNICODE_HIGHLIGHT,
    glyphMargin: false,
    folding: false,
    // 聊天按当前文件的行号连续阅读。增删标记独占装饰栏，不能挤进行号或代码。
    compactMode: props.chatReview,
    // 空模型也有第一行。仅在从空文件新增时内联这条空行，避免虚假的红色删除行。
    experimental: { useTrueInlineView: props.chatReview && !props.oldText },
    lineNumbersMinChars: props.chatReview ? 3 : 5,
    lineDecorationsWidth: 24,
    renderLineHighlight: 'none',
    hideUnchangedRegions: { enabled: !props.chatReview, contextLineCount: 3, minimumLineCount: 6, revealLineCount: 20 },
    maxComputationTime: 3000,
    fontFamily: monoFontFamily(),
    fontWeight: monoFontWeight(),
    fontSize: 13,
    lineHeight: 20,
    renderOverviewRuler: false,
    renderMarginRevertIcon: false,
    ignoreTrimWhitespace: false,
    diffWordWrap: 'off',
  })
  diffEditor.onDidUpdateDiff(() => {
    if (props.chatReview) emit('change-count', diffEditor?.getLineChanges()?.length ?? 0)
    if (!pendingReveal) return
    pendingReveal = false
    if (props.initialLine && diffEditor) {
      const editor = diffEditor.getModifiedEditor()
      editor.setPosition({ lineNumber: props.initialLine, column: 1 })
      editor.revealLineInCenter(props.initialLine)
    } else diffEditor?.revealFirstDiff()
  })
  applyModels()
})

watch(() => [props.path, props.oldText, props.newText] as const, applyModels)
watch(() => store.currentThemeId, syncTheme)
watch(() => store.settings.fontStyleId, () => {
  diffEditor?.updateOptions({ fontFamily: monoFontFamily(), fontWeight: monoFontWeight() })
})

onBeforeUnmount(() => {
  disposed = true
  diffEditor?.setModel(null)
  diffEditor?.dispose()
  originalModel?.dispose()
  modifiedModel?.dispose()
  diffEditor = null
  monaco = null
})
</script>

<template>
  <div ref="host" class="git-diff-viewer" />
</template>

<style scoped>
.git-diff-viewer {
  width: 100%;
  height: 100%;
  min-height: 0;
  background: var(--color-bg-primary);
}
.git-diff-viewer :deep(.insert-sign),
.git-diff-viewer :deep(.delete-sign) {
  justify-content: center;
}
.git-diff-viewer :deep(.monaco-diff-editor .monaco-editor) {
  outline: none;
}
.git-diff-viewer:focus-within {
  outline: 1px solid var(--color-accent-blue);
  outline-offset: -1px;
}
</style>
