<script setup lang="ts">
import { X } from 'lucide-vue-next'
import { memoTitleColor } from '@/lib/theme'
import type { SkillInvocationState } from '@/lib/skillsCompletion'

defineProps<{ skills: SkillInvocationState[] }>()
defineEmits<{ remove: [index: number] }>()
</script>

<template>
  <div v-if="skills.length" class="skill-invocation-list">
    <div
      v-for="(skill, index) in skills"
      :key="skill.path || skill.name"
      class="skill-invocation-chip"
      :style="{ color: memoTitleColor(skill.path), borderColor: memoTitleColor(skill.path) }"
      data-testid="skill-invocation-chip"
      :title="skill.description || skill.path"
    >
      <span class="skill-invocation-command">/{{ skill.name }}</span>
      <button
        type="button"
        class="skill-invocation-remove"
        :title="`移除 ${skill.name}`"
        :aria-label="`移除 ${skill.name}`"
        @click="$emit('remove', index)"
      >
        <X :size="12" />
      </button>
    </div>
  </div>
</template>
