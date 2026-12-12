<script setup lang="ts">
import { ref, watch } from 'vue'
import { escapeCode, highlightCode } from '@/lib/codeHighlight'
import type { FileLinkPosition } from '@/lib/linkTargets'

const props = defineProps<{ content: string; language: string; position?: FileLinkPosition }>()
const html = ref('')
const code = ref<HTMLElement | null>(null)
watch(() => [props.content, props.language], async (_, __, onCleanup) => {
  let current = true
  onCleanup(() => { current = false })
  html.value = escapeCode(props.content)
  try {
    const highlighted = await highlightCode(props.content, props.language)
    if (current) html.value = highlighted
  } catch {
    // Keep the original text readable if a language module cannot be loaded.
  }
}, { immediate: true })
watch(() => [code.value, html.value, props.position], () => {
  const element = code.value
  const line = props.position?.lineNumber
  if (!element || !line) return
  const style = getComputedStyle(element)
  element.scrollTop = (line - 1) * parseFloat(style.lineHeight) - element.clientHeight / 3
  if (props.position?.column) element.scrollLeft = (props.position.column - 1) * parseFloat(style.fontSize) * 0.6 - element.clientWidth / 2
}, { flush: 'post' })
</script>

<template>
  <pre ref="code" class="mobile-code"><code v-html="html" /></pre>
</template>
