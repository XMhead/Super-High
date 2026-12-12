<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { ArrowUp, Square } from 'lucide-vue-next'

defineProps<{
  placeholder: string
  readonly?: boolean
  interruptible?: boolean
  interruptDisabled?: boolean
  sendDisabled: boolean
  sendTitle?: string
  interruptTitle?: string
}>()
defineEmits<{
  keydown: [event: KeyboardEvent]
  paste: [event: ClipboardEvent]
  send: []
  interrupt: []
}>()
const draft = defineModel<string>({ required: true })
const input = ref<HTMLTextAreaElement | null>(null)
defineExpose({ input })

function fit() {
  const el = input.value
  if (!el) return
  el.style.height = '0px'
  el.style.height = el.scrollHeight + 'px'
}
watch(draft, fit, { flush: 'post' })
onMounted(() => {
  fit()
  window.addEventListener('resize', fit)
})
onBeforeUnmount(() => window.removeEventListener('resize', fit))
</script>

<template>
  <div class="cli-chat-composer">
    <slot name="before" />
    <textarea ref="input" v-model="draft" class="cli-chat-input" aria-label="消息" rows="1"
      :readonly="readonly" :placeholder="placeholder" @keydown="$emit('keydown', $event)" @paste="$emit('paste', $event)" />
    <slot name="status" />
    <div class="cli-chat-composer-bar">
      <slot />
      <button v-if="interruptible" class="cli-chat-send" type="button" aria-label="中断" :title="interruptTitle ?? '中断（Esc）'" :disabled="interruptDisabled" @click="$emit('interrupt')">
        <Square :size="12" />
      </button>
      <button v-else class="cli-chat-send" type="button" aria-label="发送" :title="sendTitle ?? '发送（Enter）'" :disabled="sendDisabled" @click="$emit('send')">
        <ArrowUp :size="14" />
      </button>
    </div>
  </div>
</template>

<style scoped>
.cli-chat-composer { position: relative; display: flex; flex-direction: column; padding: 6px; border: 1px solid var(--color-border); border-radius: 12px; background: var(--color-bg-primary); }
.cli-chat-input { box-sizing: border-box; width: 100%; min-height: 48px; max-height: 200px; padding: 4px 8px; border: 0; outline: none; resize: none; background: transparent; color: var(--color-text-primary); font: inherit; font-size: 13px; line-height: 20px; }
.cli-chat-input::placeholder { color: var(--color-text-muted); }
.cli-chat-composer-bar { display: flex; align-items: center; gap: 6px; min-width: 0; min-height: 34px; padding-top: 2px; overflow-x: auto; }
.cli-chat-composer :deep(.chat-controls) { flex-shrink: 1; border: 0; padding: 0; background: transparent; }
.cli-chat-composer :deep(.cli-attachment-picker) { border-color: transparent; }
.cli-chat-send { display: grid; place-items: center; flex: 0 0 auto; width: 32px; height: 32px; padding: 0; border: 0; border-radius: 50%; background: var(--color-text-primary); color: var(--color-bg-primary); cursor: pointer; }
.cli-chat-send:disabled { background: var(--color-text-secondary); color: var(--color-bg-primary); cursor: default; }
.cli-chat-composer :deep(.skill-completion-popup) { width: 100%; box-shadow: none; }
</style>
