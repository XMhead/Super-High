<script setup lang="ts">
import type { PluginPanelCard } from '@/lib/pluginRuntime'

defineProps<{ card: PluginPanelCard }>()
defineEmits<{ run: [command: string] }>()
</script>

<template>
  <article class="script-tool-card superhigh-pet-official-card" :aria-label="card.title" :aria-busy="card.busy">
    <div class="superhigh-pet-card-heading">
      <strong>{{ card.title }}</strong>
      <button v-if="card.command" type="button" :disabled="card.busy" @click="$emit('run', card.command)">刷新</button>
    </div>
    <div>{{ card.status }}</div>
    <progress v-if="card.progress != null" :value="card.progress" max="100" :aria-label="card.title" />
    <ul v-if="card.rows?.length">
      <li v-for="(row, index) in card.rows" :key="index">{{ row }}</li>
    </ul>
  </article>
</template>
