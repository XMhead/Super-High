<script setup lang="ts" generic="Id extends string | number">
defineProps<{ entries: readonly { id: Id; label: string }[] }>()
defineEmits<{ jump: [id: Id] }>()
</script>

<template>
  <nav v-if="entries.length" class="conversation-outline" aria-label="对话目录">
    <button v-for="entry in entries" :key="entry.id" type="button" :title="entry.label" @click="$emit('jump', entry.id)">
      <span>{{ entry.label }}</span>
    </button>
  </nav>
</template>

<style scoped>
.conversation-outline { position: absolute; right: 16px; bottom: var(--conversation-outline-bottom, 16px); z-index: 1; box-sizing: border-box; width: min(184px, 38%); max-height: min(224px, 35%); overflow-y: auto; overscroll-behavior: contain; padding: 4px; border: 1px solid var(--color-border); border-radius: 4px; background: var(--color-bg-secondary-solid); }
.conversation-outline button { display: block; width: 100%; padding: 6px 8px; border: 0; border-radius: 2px; background: transparent; color: var(--color-text-secondary); text-align: left; font: inherit; font-size: 12px; line-height: 1.5; cursor: pointer; }
.conversation-outline button:hover { color: var(--color-text-primary); background: var(--color-bg-hover); }
.conversation-outline span { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
</style>
