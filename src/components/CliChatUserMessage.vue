<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref } from 'vue'
import { Check, Copy, LoaderCircle, Pencil } from 'lucide-vue-next'
import CliChatContent from './CliChatContent.vue'
import CliChatAsyncReply from './CliChatAsyncReply.vue'
import type { CliQuestionReply } from '@/lib/cliChatText'
import { useWorkspaceStore } from '@/stores/workspace'

const props = defineProps<{ text: string; replies?: CliQuestionReply[]; cwd: string; resend?: (text: string) => Promise<boolean>; disabled?: boolean }>()
const emit = defineEmits<{ 'answer-click': [event: MouseEvent] }>()
const store = useWorkspaceStore()
const editing = ref(false)
const draft = ref('')
const sending = ref(false)
const copiedText = ref<string | null>(null)
const input = ref<HTMLTextAreaElement | null>(null)
let copyTimer: ReturnType<typeof setTimeout> | undefined
onBeforeUnmount(() => { clearTimeout(copyTimer) })
async function copy() {
  try {
    await navigator.clipboard.writeText(props.text)
    copiedText.value = props.text
    clearTimeout(copyTimer)
    copyTimer = setTimeout(() => { copiedText.value = null }, 1200)
  }
  catch (error) { store.showErrorMessage(`复制失败：${String(error)}`) }
}
function fitInput() {
  const element = input.value
  if (!element) return
  element.style.height = '0px'
  element.style.height = `${Math.min(Math.max(element.scrollHeight, 72), 360)}px`
}
async function edit() {
  draft.value = props.text
  editing.value = true
  await nextTick()
  fitInput()
  input.value?.focus()
}
async function send() {
  if (!props.resend || sending.value || props.disabled || !draft.value.trim()) return
  sending.value = true
  try { if (await props.resend(draft.value)) editing.value = false }
  catch (error) { store.showErrorMessage(`发送失败：${String(error)}`) }
  finally { sending.value = false }
}
function keydown(event: KeyboardEvent) {
  event.stopPropagation()
  if (event.isComposing) return
  if (event.key === 'Escape' && !sending.value) { event.preventDefault(); editing.value = false }
  else if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); void send() }
}
</script>

<template>
  <div class="cli-chat-user">
    <div v-if="editing" class="cli-chat-message-editor" :aria-busy="sending">
      <textarea ref="input" v-model="draft" aria-label="编辑历史消息" :readonly="sending" @input="fitInput" @keydown="keydown" />
      <div class="cli-chat-message-editor-actions">
        <button type="button" :disabled="sending" @click="editing = false">取消</button>
        <button type="button" class="cli-chat-message-submit" :disabled="sending || disabled || !draft.trim()" @click="send"><LoaderCircle v-if="sending" :size="14" />{{ sending ? '发送中…' : '发送' }}</button>
      </div>
    </div>
    <template v-else>
      <CliChatAsyncReply v-if="replies" :replies="replies" :cwd="cwd" @click="emit('answer-click', $event)" />
      <CliChatContent v-else class="cli-chat-user-bubble chat-user-bubble" :text="text" :cwd="cwd" @click="emit('answer-click', $event)" />
      <div class="cli-chat-message-actions">
        <button type="button" title="复制消息" aria-label="复制消息" @click="copy"><Check v-if="copiedText === text" :size="16" /><Copy v-else :size="16" /></button>
        <button v-if="resend" type="button" title="编辑消息" aria-label="编辑消息" :disabled="disabled" @click="edit"><Pencil :size="16" /></button>
      </div>
    </template>
  </div>
</template>

<style scoped>
.cli-chat-user { display: flex; flex-direction: column; align-items: flex-end; gap: 5px; min-width: 0; padding-bottom: 10px; }
.cli-chat-user-bubble { max-width: min(88%, 760px); padding: 12px 16px; border: 1px solid var(--color-border); border-radius: 8px; background: var(--color-bg-tertiary); color: var(--color-text-primary); }
.cli-chat-message-actions { display: flex; gap: 4px; padding-right: 2px; }
.cli-chat-user:has(> .cli-async-reply) { position: relative; container-type: inline-size; }
@container (min-width: 220px) {
  .cli-async-reply { --reply-actions-space: 68px; }
  .cli-async-reply + .cli-chat-message-actions { position: absolute; inset: 8px 8px auto auto; }
}
.cli-chat-message-actions button { display: grid; place-items: center; width: 28px; height: 28px; padding: 0; border: 0; border-radius: 4px; background: transparent; color: var(--color-text-secondary); cursor: pointer; }
.cli-chat-message-actions button:hover { background: var(--color-bg-hover); color: var(--color-text-primary); }
.cli-chat-message-editor { display: flex; flex-direction: column; gap: 8px; width: 100%; min-width: 0; padding: 12px; border: 1px solid var(--color-accent-blue); border-radius: 8px; background: var(--color-bg-secondary); }
.cli-chat-message-editor textarea { width: 100%; min-height: 72px; max-height: 360px; padding: 0; border: 0; resize: vertical; background: transparent; color: var(--color-text-primary); font-family: var(--font-chat-user, var(--font-ui)); font-size: 18px; font-weight: var(--sh-weight-chat-user); line-height: 1.55; }
.cli-chat-message-editor-actions { display: flex; justify-content: flex-end; gap: 8px; }
.cli-chat-message-editor-actions button { display: inline-flex; align-items: center; justify-content: center; gap: 6px; min-height: 30px; padding: 4px 14px; border: 1px solid var(--color-border); border-radius: 4px; background: var(--color-bg-tertiary); color: var(--color-text-primary); font: inherit; cursor: pointer; }
.cli-chat-message-editor-actions .cli-chat-message-submit { background: var(--surface-accent-blue-strong); border-color: var(--color-accent-blue); }
button:disabled { opacity: .5; cursor: default; }
@container (max-width: 500px) { .cli-chat-user-bubble { max-width: 96%; } }
</style>
