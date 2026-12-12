<script setup lang="ts">
import { memoTitleColor } from '@/lib/theme'
import { terminalSessionTitle } from '@/lib/terminalTitle'
import type { TerminalSession } from '@/types'
import CliProviderIcon from './icons/CliProviderIcon.vue'

defineProps<{ session: TerminalSession }>()

function startSessionTitleScroll(event: MouseEvent) {
  const label = (event.currentTarget as HTMLElement).querySelector<HTMLElement>('.terminal-tab-name')
  const text = label?.firstElementChild as HTMLElement | null
  if (!label || !text) return
  const distance = Math.max(0, text.scrollWidth - label.clientWidth)
  label.style.setProperty('--title-scroll-distance', `${distance}px`)
  label.style.setProperty('--title-scroll-duration', `${Math.max(2, distance / 30)}s`)
  label.classList.toggle('is-overflowing', distance > 0)
}

function stopSessionTitleScroll(event: MouseEvent) {
  (event.currentTarget as HTMLElement).querySelector('.terminal-tab-name')?.classList.remove('is-overflowing')
}
</script>

<template>
  <button
    type="button"
    class="terminal-tab-main"
    @mouseenter="startSessionTitleScroll"
    @mouseleave="stopSessionTitleScroll"
  >
    <CliProviderIcon :provider="session.providerKind" :size="14" class="terminal-tab-icon" />
    <span class="terminal-tab-name" :style="{ color: memoTitleColor(session.nativeConversationId || session.id) }"><span>{{ terminalSessionTitle(session) }}</span></span>
    <span v-if="session.readOnly" class="terminal-tab-state">只读</span>
  </button>
</template>
