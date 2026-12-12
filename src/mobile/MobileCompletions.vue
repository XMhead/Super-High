<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import SkillCompletionPopup from '@/components/SkillCompletionPopup.vue'
import type { MobileHostApi } from '@/lib/hostApi'
import { readSkillUsage, saveSkillUsage } from '@/lib/skillCompletionUsage'
import {
  addSkillInvocation, completionCandidates, filterPromptHistory, promptCommand, skillInvocationFromCandidate,
  skillStableId, type SkillCategory, type SkillInvocationState,
} from '@/lib/skillsCompletion'
import type { CliConversationMessage, SkillCompletionItem, SkillScopeOrder } from '@/types'

const props = defineProps<{ api: MobileHostApi; root: string; query: string; skills: SkillInvocationState[] }>()
const emit = defineEmits<{ apply: [text: string, skills: SkillInvocationState[]]; close: [] }>()
const available = ref<SkillCompletionItem[]>([])
const order = ref<SkillScopeOrder>('globalLast')
const category = ref<SkillCategory>('all')
const selected = ref(0)
const status = ref('正在读取指令…')
const usage = readSkillUsage() ?? {}
const prompts = ref<CliConversationMessage[]>()
const search = ref('')
const candidates = computed(() => completionCandidates(available.value, props.skills, props.query, category.value, order.value, usage))
const filtered = computed(() => prompts.value && filterPromptHistory(prompts.value, search.value))
watch([category, search, () => props.query], () => { selected.value = 0 })

onMounted(async () => {
  try {
    const result = await props.api.completions(props.root)
    order.value = result.order
    available.value = [...result.skills, ...result.commands]
    if (!prompts.value) status.value = result.status
  } catch (error) {
    if (!prompts.value) status.value = `读取指令失败：${String(error)}`
  }
})

async function confirm(index: number) {
  if (filtered.value) {
    const entry = filtered.value[index]
    if (entry) emit('apply', entry.content, [])
    return
  }
  const candidate = candidates.value[index]
  if (!candidate) return
  const id = skillStableId(candidate)
  usage[id] = (usage[id] ?? 0) + 1
  saveSkillUsage(usage)
  if (candidate.path === promptCommand.path) {
    selected.value = 0
    prompts.value = []
    status.value = '正在读取提示词…'
    try {
      prompts.value = await props.api.promptHistory(props.root)
      status.value = ''
    } catch (error) { status.value = `读取提示词失败：${String(error)}` }
  } else if (candidate.commandId) {
    emit('apply', candidate.content ?? '', props.skills)
  } else {
    emit('apply', '', addSkillInvocation(props.skills, skillInvocationFromCandidate(candidate)))
  }
}
</script>

<template>
  <div class="mobile-completions">
    <SkillCompletionPopup :key="prompts ? 'history' : 'skills'" chat touch :candidates="candidates"
      :prompts="filtered" v-model:search="search" :status="status" :category="category" :selected-index="selected"
      @category="category = $event" @select="selected = $event" @confirm="confirm" @close="emit('close')" />
  </div>
</template>

<style scoped>
.mobile-completions { position: relative; flex: none; margin: 0 8px; container-type: inline-size; }
.mobile-completions :deep(.skill-completion-popup) {
  bottom: 0;
  max-height: min(360px, calc(var(--mobile-viewport-height, 100dvh) * .48));
  display: flex;
  flex-direction: column;
}
.mobile-completions :deep(.skill-completion-browser) { min-height: 0; overflow-y: auto; }
.mobile-completions :deep(.skill-completion-list) { max-height: none; }
.mobile-completions :deep(.skill-completion-categories) { flex: none; }
.mobile-completions :deep(button[aria-label="关闭补全"]) {
  display: grid; place-items: center; min-width: 32px; flex: none; height: 32px;
  background: transparent; color: inherit; border: 0;
}
</style>
