<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import { ArrowLeft, ArrowRight, BookOpen, Check, X } from 'lucide-vue-next'
import steps from '@/lib/desktopOnboarding.json'

const props = defineProps<{ manual?: boolean }>()
const storageKey = 'superhigh.desktop-onboarding.dismissed'
const dialog = ref<HTMLDialogElement | null>(null)
const stepIndex = ref(0)
const tutorialOpen = ref(false)
const step = computed(() => steps[stepIndex.value])
const lastStep = computed(() => stepIndex.value === steps.length - 1)

async function openTutorial() {
  stepIndex.value = 0
  tutorialOpen.value = true
  await nextTick()
  if (!dialog.value?.open) dialog.value?.showModal()
}

function closeTutorial() {
  // 主动关闭也视为已看过，避免每次启动打扰；设置入口始终可重放。
  if (!props.manual) {
    try { localStorage.setItem(storageKey, 'true') } catch { /* 存储不可用时仍允许关闭。 */ }
  }
  dialog.value?.close()
  tutorialOpen.value = false
}

function handleKeydown(event: KeyboardEvent) {
  if (!dialog.value?.open) return
  if (!['ArrowLeft', 'ArrowRight', 'Escape'].includes(event.key)) return
  event.preventDefault()
  event.stopImmediatePropagation()
  if (event.key === 'Escape') closeTutorial()
  else if (event.key === 'ArrowLeft') stepIndex.value = Math.max(0, stepIndex.value - 1)
  else stepIndex.value = Math.min(steps.length - 1, stepIndex.value + 1)
}

onMounted(() => {
  window.addEventListener('superhigh:replay-onboarding', openTutorial)
  window.addEventListener('keydown', handleKeydown, true)
  let dismissed = false
  try { dismissed = localStorage.getItem(storageKey) === 'true' } catch { /* 保留首次引导。 */ }
  if (!dismissed && !props.manual) void openTutorial()
})
onBeforeUnmount(() => {
  window.removeEventListener('superhigh:replay-onboarding', openTutorial)
  window.removeEventListener('keydown', handleKeydown, true)
  dialog.value?.close()
})
</script>

<template>
  <dialog ref="dialog" class="desktop-onboarding" aria-labelledby="onboarding-title" @cancel.prevent="closeTutorial" @close="tutorialOpen = false">
    <header class="onboarding-header">
      <span><BookOpen :size="16" /> Super High · 桌面版新手教程</span>
      <button class="ghost-button small" aria-label="关闭新手教程" @click="closeTutorial"><X :size="16" /></button>
    </header>
    <nav class="onboarding-steps" aria-label="教程章节">
      <button v-for="(item, index) in steps" :key="item.label" :class="{ active: index === stepIndex }"
        :aria-current="index === stepIndex ? 'step' : undefined" @click="stepIndex = index">
        {{ index + 1 }} {{ item.label }}
      </button>
    </nav>
    <main class="onboarding-body" aria-live="polite" aria-atomic="true">
      <div class="onboarding-count">日常使用 · {{ stepIndex + 1 }} / {{ steps.length }}</div>
      <h1 id="onboarding-title">{{ step.title }}</h1>
      <p>{{ step.description }}</p>
      <div class="onboarding-route" aria-label="操作顺序">
        <template v-for="(part, index) in step.route" :key="part">
          <ArrowRight v-if="index" :size="14" aria-hidden="true" />
          <span>{{ part }}</span>
        </template>
      </div>
      <ol><li v-for="action in step.actions" :key="action">{{ action }}</li></ol>
      <aside>{{ step.tip }}</aside>
    </main>
    <footer class="onboarding-footer">
      <span>← → 切换 · ESC 关闭</span>
      <div>
        <button class="ghost-button small" :disabled="stepIndex === 0" @click="stepIndex--"><ArrowLeft :size="14" />上一步</button>
        <button v-if="!lastStep" class="primary-button small" @click="stepIndex++">下一步<ArrowRight :size="14" /></button>
        <button v-else class="primary-button small" @click="closeTutorial"><Check :size="14" />完成教程</button>
      </div>
    </footer>
  </dialog>
</template>

<style scoped>
.desktop-onboarding { width: min(700px, calc(100vw - 32px)); max-height: calc(100dvh - 32px); padding: 0; border: 1px solid var(--color-border); border-radius: 8px; background: var(--color-bg-primary); color: var(--color-text-primary); box-shadow: none; overflow: auto; }
.desktop-onboarding::backdrop { background: var(--surface-overlay); }
.onboarding-header, .onboarding-footer { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 14px 20px; }
.onboarding-header { border-bottom: 1px solid var(--color-border); font-size: 13px; }
.onboarding-header > span, .onboarding-footer > div { display: flex; align-items: center; gap: 8px; }
.onboarding-steps { display: flex; gap: 4px; overflow-x: auto; padding: 16px 20px 0; }
.onboarding-steps button { flex: 1 0 auto; padding: 8px 10px; border: 1px solid var(--color-border); border-radius: 4px; background: var(--color-bg-secondary); color: var(--color-text-secondary); font: inherit; font-size: 12px; cursor: pointer; }
.onboarding-steps button.active { background: var(--surface-accent-blue-soft); color: var(--color-accent-blue); border-color: var(--color-accent-blue); }
.onboarding-body { padding: 24px 28px; min-height: 350px; }
.onboarding-count { color: var(--color-accent-blue); font-size: 12px; }
.onboarding-body h1 { margin: 10px 0 12px; font-size: 24px; line-height: 1.4; }
.onboarding-body p, .onboarding-body li { font-size: 14px; line-height: 1.8; }
.onboarding-body p { color: var(--color-text-secondary); margin: 0; }
.onboarding-route { display: flex; align-items: center; gap: 8px; margin: 20px 0; color: var(--color-accent-blue); }
.onboarding-route span { padding: 7px 10px; background: var(--color-bg-secondary); border: 1px solid var(--color-border); border-radius: 4px; font-size: 12px; }
.onboarding-route svg { flex-shrink: 0; }
.onboarding-body ol { padding-left: 20px; margin: 0 0 20px; }
.onboarding-body li + li { margin-top: 8px; }
.onboarding-body aside { padding: 12px; border-left: 2px solid var(--color-accent-blue); background: var(--color-bg-secondary); color: var(--color-text-secondary); font-size: 12px; line-height: 1.7; }
.onboarding-footer { border-top: 1px solid var(--color-border); }
.onboarding-footer > span { color: var(--color-text-secondary); font-size: 12px; }
.desktop-onboarding button:focus-visible { outline: 2px solid var(--color-accent-blue); outline-offset: 2px; box-shadow: none; }
@media (max-width: 520px) {
  .onboarding-header, .onboarding-footer { padding: 12px; }
  .onboarding-steps { padding: 12px 12px 0; }
  .onboarding-body { padding: 20px 16px; min-height: 0; }
  .onboarding-body h1 { font-size: 21px; }
  .onboarding-route { gap: 4px; }
  .onboarding-route span { padding: 6px; }
  .onboarding-footer { flex-wrap: wrap; }
}
</style>
