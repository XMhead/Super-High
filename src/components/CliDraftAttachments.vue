<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { X } from 'lucide-vue-next'
import { backend } from '@/lib/tauri'
import { fileIconComponents, fileIconTone } from '@/lib/fileIcons'
import { formatAttachmentSize } from '@/lib/cliAttachments'
import type { CliImageAttachment } from '@/lib/cliImagePaste'
import type { CliTextAttachment } from '@/lib/cliTextPaste'
import { useWorkspaceStore } from '@/stores/workspace'

const props = defineProps<{ images: CliImageAttachment[]; files: CliTextAttachment[]; disabled?: boolean }>()
const emit = defineEmits<{ removeImage: [id: string]; removeFile: [id: string] }>()
const store = useWorkspaceStore()
const sizes = ref<Record<string, number | null>>({})
const previews = ref<Record<string, string>>({})
const groups = computed(() => [
  { kind: 'text', items: props.files, label: '文件' },
  { kind: 'image', items: props.images, label: '图片' },
])
let generation = 0
let disposed = false
onBeforeUnmount(() => { generation++; disposed = true })
watch(() => [...props.files, ...props.images].map(item => item.path), async paths => {
  const ticket = ++generation
  const missing = [...new Set(paths)].filter(path => !(path in sizes.value))
  if (!missing.length) return
  try {
    const values = await backend.fileSizes(missing)
    if (ticket === generation) missing.forEach((path, index) => { sizes.value[path] = values[index] ?? null })
  } catch {
    if (ticket === generation) missing.forEach(path => { sizes.value[path] = null })
  }
}, { immediate: true })
watch(() => props.images.map(item => [item.path, item.previewUrl]), async () => {
  await Promise.all(props.images.filter(item => !item.previewUrl && !previews.value[item.path]).map(async item => {
    try {
      const preview = await backend.readImageAsDataUrl(item.path)
      if (!disposed) previews.value[item.path] = preview
    } catch { /* The shared file icon remains available without a thumbnail. */ }
  }))
}, { immediate: true })
function sizeLabel(path: string) {
  const size = sizes.value[path]
  return size === undefined ? '读取大小…' : size === null ? '大小不可用' : formatAttachmentSize(size)
}
function fileType(path: string) { return path.match(/\.([^./\\]+)$/)?.[1]?.toUpperCase() || '文件' }
async function open(path: string) {
  try { await store.openTerminalFileLink(path) }
  catch (error) { store.showErrorMessage(`打开附件失败：${String(error)}`) }
}
</script>

<template>
  <template v-for="group in groups" :key="group.kind">
    <div v-if="group.items.length" class="cli-image-attachments" :data-testid="`terminal-${group.kind}-attachments`" :aria-label="`${group.label}附件`">
      <div v-for="attachment in group.items" :key="attachment.id" class="cli-image-chip" :title="attachment.path">
        <button type="button" class="cli-image-preview" :class="{ 'cli-text-preview': group.kind === 'text' }"
          :title="`查看${group.label}：${attachment.path}`" :aria-label="`查看${group.label}：${attachment.fileName}`" @click="open(attachment.path)">
          <img v-if="group.kind === 'image' && (('previewUrl' in attachment && typeof attachment.previewUrl === 'string' && attachment.previewUrl) || previews[attachment.path])" :src="('previewUrl' in attachment && typeof attachment.previewUrl === 'string' && attachment.previewUrl) || previews[attachment.path]" :alt="attachment.fileName" class="cli-image-thumb" />
          <component :is="fileIconComponents[fileIconTone(attachment.path)]" v-else :size="22" class="tree-kind-icon" :class="fileIconTone(attachment.path)" />
          <span class="cli-attachment-details"><span class="cli-attachment-name">{{ attachment.fileName }}</span><span class="cli-attachment-meta">{{ fileType(attachment.path) }} · {{ sizeLabel(attachment.path) }}</span></span>
        </button>
        <button type="button" class="cli-image-remove" :title="`移除${group.label}`" :aria-label="`移除${group.label}：${attachment.fileName}`" :disabled="disabled"
          @click="group.kind === 'image' ? emit('removeImage', attachment.id) : emit('removeFile', attachment.id)"><X :size="12" /></button>
      </div>
    </div>
  </template>
</template>
