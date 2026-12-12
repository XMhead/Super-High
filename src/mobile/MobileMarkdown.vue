<script setup lang="ts">
import { computed, inject, ref, watch } from 'vue'
import { findMarkdownHeading } from '@/lib/markdown'
import { renderWorkspaceMarkdown } from '@/lib/workspacePathLinks'
import { normalizePath } from '@/lib/path'
import { mobilePreviewLink, type MobileFileTarget } from './mobilePreviewLinks'
import { mobileTableActionKey, vMobileTables } from './mobileTables'

const props = defineProps<{ file: MobileFileTarget; content: string }>()
const emit = defineEmits<{ openFile: [target: MobileFileTarget] }>()
const action = inject(mobileTableActionKey, undefined)
const preview = ref<HTMLElement | null>(null)
const directory = computed(() => normalizePath(props.file.path).replace(/\/[^/]*$/, ''))
const html = computed(() => renderWorkspaceMarkdown(props.content, directory.value, { sourceLines: true }))

function reveal(anchor?: string, line?: number) {
  const element = preview.value
  if (!element) return
  const heading = anchor ? findMarkdownHeading(props.content, anchor) : undefined
  if (heading) {
    element.querySelector(`[data-md-heading-id="${heading.anchorId}"]`)?.scrollIntoView?.({ block: 'start' })
    return
  }
  if (!line) return
  const blocks = [...element.querySelectorAll<HTMLElement>('[data-md-source-line]')]
  const target = blocks.reverse().find(block => Number(block.dataset.mdSourceLine) <= line)
  ;(target?.closest('.mobile-table') ?? target)?.scrollIntoView?.({ block: 'center' })
}

function navigate(event: MouseEvent) {
  const anchor = event.target instanceof Element ? event.target.closest('a[href]') : null
  const href = anchor?.getAttribute('href')
  if (href?.startsWith('#')) {
    event.preventDefault()
    reveal(href)
    return
  }
  const target = mobilePreviewLink(event, directory.value)
  if (target) emit('openFile', target)
}

watch(() => [preview.value, html.value, props.file], () => reveal(props.file.anchor, props.file.lineNumber), { flush: 'post' })
</script>

<template>
  <div ref="preview" class="mobile-markdown-rendered markdown-body" v-mobile-tables="{ html, action }" v-html="html" @click="navigate" />
</template>
