<script setup lang="ts">
import { onBeforeUnmount, ref } from 'vue'
import { Plus } from 'lucide-vue-next'
import { backend } from '@/lib/tauri'
import { useWorkspaceStore } from '@/stores/workspace'

const props = defineProps<{ directory?: string; disabled?: boolean }>()
const emit = defineEmits<{ select: [paths: string[]] }>()
const store = useWorkspaceStore()
const picking = ref(false)
let disposed = false
onBeforeUnmount(() => { disposed = true })

async function pick() {
  if (picking.value || props.disabled) return
  picking.value = true
  try {
    const paths = await backend.selectFiles(store.workspace?.rootPath || props.directory || undefined)
    if (!disposed && paths.length) emit('select', [...new Set(paths)])
  } catch (error) {
    if (!disposed) store.showErrorMessage(`选择附件失败：${String(error)}`)
  } finally { picking.value = false }
}
</script>

<template>
  <button type="button" class="cli-attachment-picker" title="附加文件" aria-label="附加文件" :disabled="disabled || picking" @click="pick"><Plus :size="16" /></button>
</template>

<style scoped>
.cli-attachment-picker { display: inline-flex; align-items: center; justify-content: center; flex: none; width: 28px; height: 28px; padding: 0; border: 1px solid var(--color-border); border-radius: 4px; background: transparent; color: var(--color-text-secondary); cursor: pointer; font: inherit; }
.cli-attachment-picker:hover { background: var(--color-bg-hover); color: var(--color-text-primary); }
.cli-attachment-picker:disabled { opacity: .55; cursor: default; }
</style>
