<script setup lang="ts">
import { nextTick, ref, watch } from 'vue'
import { ArrowUp, LoaderCircle } from 'lucide-vue-next'
import { backend } from '@/lib/tauri'
import { chatUserMessage, cleanCliChatText } from '@/lib/cliChatText'
import { fileLinkArguments, targetFromAnchor } from '@/lib/linkTargets'
import { useSideChats, type SideTab } from '@/stores/sideChats'
import { useWorkspaceStore } from '@/stores/workspace'
import CliChatContent from './CliChatContent.vue'
import CliChatUserMessage from './CliChatUserMessage.vue'

const props = defineProps<{ sessionId: string; tab: SideTab; composer: boolean }>()
const sides = useSideChats()
const store = useWorkspaceStore()
const scroll = ref<HTMLElement>()
const input = ref<HTMLTextAreaElement>()
const cwd = () => store.activeCliTerminalSession?.cwd ?? ''
const canSend = () => props.composer && store.settings.cliViewMode === 'chat'
  && store.activeCliSessionId === props.sessionId && sides.selected[props.sessionId] === props.tab.id

function send() {
  void sides.send(props.sessionId, props.tab, canSend)
}
function keydown(event: KeyboardEvent) {
  if (event.isComposing || event.key !== 'Enter' || event.shiftKey) return
  event.preventDefault()
  send()
}
async function answerClick(event: MouseEvent) {
  const anchor = (event.target as Element | null)?.closest?.('a[href]')
  if (!anchor) return
  event.preventDefault()
  const target = targetFromAnchor(anchor, cwd())
  if (!target) return
  try {
    if (target.kind === 'url') await backend.openUrl(target.url)
    else {
      const resolved = await backend.resolveTerminalPath(target.path)
      if (!resolved) throw new Error(`未找到路径：${target.path}`)
      if (resolved.isFile) {
        await store.openTerminalFileLink(...fileLinkArguments({ ...target, path: resolved.path }))
      } else await store.openPath(resolved.path)
    }
  } catch (error) {
    store.showErrorMessage(error instanceof Error ? error.message : String(error))
  }
}

watch(() => [props.tab.turns, props.tab.question, props.tab.answer], async () => {
  const el = scroll.value
  if (!el || el.scrollHeight - el.scrollTop - el.clientHeight > 48) return
  await nextTick()
  if (scroll.value === el) el.scrollTop = el.scrollHeight
})
watch(() => props.composer, async composer => {
  if (!composer || props.tab.running) return
  await nextTick()
  input.value?.focus()
}, { immediate: true })
</script>

<template>
  <section class="side-chat-pane" :aria-label="tab.provider === 'codex' ? 'Codex 旁支对话' : 'Claude 临时提问'">
    <div ref="scroll" class="side-chat-scroll">
      <template v-if="tab.provider === 'codex'">
        <article v-for="turn in tab.turns" :key="turn.id" class="side-chat-turn">
          <template v-if="turn.userMessages?.length">
            <CliChatUserMessage v-for="message in turn.userMessages" :key="message.id" v-bind="chatUserMessage(message.text)" :cwd="cwd()" @answer-click="answerClick" />
          </template>
          <CliChatUserMessage v-else-if="turn.prompt" v-bind="chatUserMessage(turn.prompt)" :cwd="cwd()" @answer-click="answerClick" />
          <CliChatContent v-for="(step, index) in turn.steps.filter(step => step.kind === 'text')" :key="step.callId || index"
            class="markdown-body side-chat-progress" :text="cleanCliChatText(step.detail)" :cwd="cwd()" format="markdown" :streaming="turn.completedAt == null" @click="answerClick" />
          <CliChatContent v-if="turn.answer" class="markdown-body" :text="cleanCliChatText(turn.answer)" :cwd="cwd()" format="markdown" :streaming="turn.completedAt == null" @click="answerClick" />
        </article>
      </template>
      <article v-else-if="tab.question" class="side-chat-turn">
        <CliChatUserMessage :text="tab.question" :cwd="cwd()" @answer-click="answerClick" />
        <CliChatContent v-if="tab.answer" class="side-chat-terminal-text" :text="tab.answer" :cwd="cwd()" @click="answerClick" />
      </article>
      <p v-if="tab.running" class="side-chat-status" role="status"><LoaderCircle :size="14" />正在回答…</p>
      <p v-if="tab.error" class="side-chat-error" role="alert">{{ tab.error }}</p>
    </div>
    <form v-if="composer" class="side-chat-input" @submit.prevent="send">
      <textarea ref="input" v-model="tab.draft" :aria-label="tab.provider === 'codex' ? '旁支对话输入' : '临时提问输入'"
        :placeholder="tab.provider === 'codex' ? '在旁支对话中提问' : '向 Claude 临时提问'" rows="2" @keydown="keydown" />
      <button class="icon-button" type="submit" :disabled="tab.sending || tab.running || tab.nativeOpen || !tab.draft.trim()"
        :aria-label="tab.provider === 'codex' ? '发送旁支消息' : '发送临时提问'" title="发送（Enter）"><ArrowUp :size="15" /></button>
      <button v-if="tab.provider === 'claude' && tab.nativeOpen" class="ghost-button" type="button" :disabled="tab.closing"
        @click="sides.dismissClaude(sessionId, tab, canSend)">关闭浮层</button>
    </form>
  </section>
</template>

<style scoped>
.side-chat-pane { flex: 1; min-height: 0; min-width: 0; display: flex; flex-direction: column; overflow: hidden; background: var(--color-bg-secondary-solid); color: var(--color-text-primary); font: inherit; }
.side-chat-scroll { flex: 1; min-height: 0; overflow: auto; padding: 12px; scrollbar-gutter: stable; }
.side-chat-turn { display: grid; min-width: 0; gap: 10px; margin-bottom: 16px; }
.side-chat-progress, .side-chat-status { color: var(--color-text-secondary); }
.side-chat-status { display: flex; align-items: center; gap: 6px; }
.side-chat-error { color: var(--color-accent-red); }
.side-chat-terminal-text { white-space: pre-wrap; overflow-wrap: anywhere; font-family: var(--font-content); }
.side-chat-input { display: flex; align-items: flex-end; gap: 8px; padding: 8px; border-top: 1px solid var(--color-border); }
.side-chat-input textarea { flex: 1; min-width: 0; padding: 6px 8px; resize: vertical; max-height: 25vh; border: 1px solid var(--color-border); border-radius: 4px; background: var(--color-bg-primary); color: var(--color-text-primary); font: inherit; }
.side-chat-input button { flex: 0 0 auto; }
</style>
