<script setup lang="ts">
import { computed, inject, ref, watch } from 'vue'
import { embeddedEditorHost } from './embeddedEditor'
import { mountNativeEditorFrame } from './nativeEditorFrame'

const props = defineProps<{ src: string; parameters?: Record<string, unknown>; height?: number }>()
const host = inject(embeddedEditorHost)!
const frame = ref<HTMLIFrameElement>()
const error = ref('')
const height = computed(() => `${Math.max(120, props.height || 400)}px`)
const mobilePreview = computed(() => props.src === 'http://127.0.0.1:1421/')
let mountedFrame: ReturnType<typeof mountNativeEditorFrame> | undefined

watch([() => props.src, frame], ([source, element], _, onCleanup) => {
  error.value = ''
  if (!element || mobilePreview.value) return
  mountedFrame = mountNativeEditorFrame(element, source, host, () => props.parameters ?? {}, message => {
    error.value = message
  })
  onCleanup(() => {
    mountedFrame?.dispose()
    mountedFrame = undefined
  })
}, { flush: 'post' })

watch(() => props.parameters, () => mountedFrame?.sendParameters(), { deep: true })
watch(host.theme, theme => mountedFrame?.send(theme))
</script>

<template>
  <div class="shui-editor" :style="{ height }">
    <iframe v-if="mobilePreview" src="http://127.0.0.1:1421/" title="手机实时预览" />
    <iframe v-else :key="src" ref="frame" sandbox="allow-scripts" title="SuperHigh HTML 预览" />
    <span v-if="error" class="shui-error" role="alert">{{ error }}</span>
  </div>
</template>

<style scoped>
.shui-editor { display: flex; flex-direction: column; min-width: 0; }
.shui-editor > iframe { display: block; flex: 1; width: 100%; min-height: 0; border: 0; }
</style>
