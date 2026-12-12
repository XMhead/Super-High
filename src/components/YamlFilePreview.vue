<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { buildYamlColorPreviewLines } from '@/lib/yamlColorPreview'

const props = defineProps<{ source: string }>()
const lines = computed(() => buildYamlColorPreviewLines(props.source, { hideColorCodes: true }))
const code = ref<HTMLElement | null>(null)
const targetLine = ref<number | null>(null)

watch(() => props.source, () => { targetLine.value = null })

function scrollToSourceLine(line: number) {
  targetLine.value = Math.min(Math.max(1, line), lines.value.length)
  const row = code.value?.children[targetLine.value - 1]
  row?.scrollIntoView?.({ block: 'center', inline: 'nearest' })
}

defineExpose({ scrollToSourceLine })
</script>

<template>
  <div class="yaml-file-preview markdown-body" aria-label="YAML 只读预览" tabindex="0">
    <pre><code ref="code" class="sh-code-highlight-yaml"><span
      v-for="line in lines"
      :key="line.lineNumber"
      :data-source-line="line.lineNumber"
      :data-target-line="line.lineNumber === targetLine ? 'true' : undefined"
    ><span
        v-for="(segment, index) in line.segments"
        :key="index"
        :class="`sh-code-token-${segment.kind}`"
        :style="{ color: segment.color }"
      >{{ segment.text }}</span>{{ line.lineNumber < lines.length ? '\n' : '' }}</span></code></pre>
  </div>
</template>

<style scoped>
.yaml-file-preview {
  flex: 1;
  min-width: 0;
  overflow: auto;
  background: var(--color-bg-primary);
}

.yaml-file-preview pre {
  width: max-content;
  min-width: 100%;
  margin: 0;
  box-sizing: border-box;
  overflow: visible;
  border: 0;
  border-radius: 0;
}

.yaml-file-preview [data-target-line] {
  background: var(--color-bg-hover);
}
</style>
