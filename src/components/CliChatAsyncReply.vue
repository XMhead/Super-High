<script setup lang="ts">
import { computed, ref } from 'vue'
import { ChevronRight, CornerDownRight, MessagesSquare } from 'lucide-vue-next'
import type { CliQuestionReply } from '@/lib/cliChatText'
import type { TerminalPathTarget } from '@/lib/terminalFileLinks'
import CliChatContent from './CliChatContent.vue'

const props = defineProps<{
  replies: CliQuestionReply[]
  cwd: string
  resolvePath?: (path: string) => TerminalPathTarget | null
}>()
const hasQuestions = computed(() => props.replies.some(pair => pair.question))
const expanded = ref(true)
</script>

<template>
  <section class="cli-async-reply" aria-label="异步回复">
    <button v-if="hasQuestions" class="reply-toggle" type="button" :aria-expanded="expanded"
      :title="expanded ? '收起原问题' : '展开原问题'" @click.stop="expanded = !expanded">
      <MessagesSquare :size="14" aria-hidden="true" />异步回复
      <ChevronRight class="reply-chevron" :size="13" aria-hidden="true" />
    </button>
    <span v-else class="reply-toggle"><MessagesSquare :size="14" aria-hidden="true" />异步回复</span>
    <div v-for="(pair, index) in replies" :key="index" class="reply-pair">
      <CliChatContent v-if="pair.question" v-show="expanded" class="reply-question markdown-body" :text="pair.question"
        :cwd="cwd" format="markdown" escape-raw-html :resolve-path="resolvePath" />
      <div class="reply-answer" role="group" aria-label="我的回答">
        <CornerDownRight :size="14" aria-hidden="true" />
        <CliChatContent :text="pair.answer" :cwd="cwd" :resolve-path="resolvePath" />
      </div>
    </div>
  </section>
</template>

<style scoped>
.cli-async-reply {
  --reply-accent: var(--color-accent-blue);
  box-sizing: border-box;
  width: fit-content;
  max-width: min(92%, 760px);
  min-width: 0;
  margin-inline-start: auto;
  padding: 8px 13px 10px;
  border-inline-start: 2px solid var(--reply-accent);
  border-radius: 2px 6px 6px 2px;
  background: color-mix(in srgb, var(--reply-accent) 7%, transparent);
  color: var(--color-text-primary);
  font: inherit;
  line-height: 1.55;
  overflow-wrap: anywhere;
}
.reply-toggle { display: inline-flex; align-items: center; gap: 5px; min-height: 24px; margin-inline-end: var(--reply-actions-space, 0); padding: 0; background: none; border: 0; color: var(--reply-accent); font: inherit; font-size: 12px; font-weight: var(--sh-weight-emphasis); }
button.reply-toggle { cursor: pointer; }
button.reply-toggle:hover { color: var(--color-text-primary); }
.reply-toggle[aria-expanded="true"] .reply-chevron { transform: rotate(90deg); }
.reply-pair + .reply-pair { margin-top: 8px; padding-top: 6px; border-top: 1px solid var(--color-border); }
.reply-question.markdown-body { margin: 3px 0 5px; color: var(--color-text-secondary); font: inherit; }
.reply-answer { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 6px; white-space: pre-wrap; font-family: var(--font-chat-user, var(--font-ui)); font-weight: var(--sh-weight-chat-user); }
.reply-answer > svg { margin-top: .25em; color: var(--reply-accent); }
@media (prefers-reduced-motion: no-preference) { .reply-chevron { transition: transform 150ms ease; } }
@container (max-width: 500px) { .cli-async-reply { max-width: 100%; padding-inline: 10px; } }
</style>
