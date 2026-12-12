<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch, type CSSProperties } from 'vue'

const props = defineProps<{ name: string; source: string }>()
const emit = defineEmits<{ error: [] }>()

const imageZoom = ref(1)
const imageNaturalSize = ref<{ width: number; height: number } | null>(null)
const imagePreviewStage = ref<HTMLDivElement | null>(null)
const imagePreviewDragging = ref(false)
let imagePreviewDrag: { pointerId: number; startX: number; startY: number; scrollLeft: number; scrollTop: number } | null = null
const imageZoomPresets = [0.25, 0.5, 0.75, 1, 2, 4]

const imageStyle = computed<CSSProperties>(() => {
  const size = imageNaturalSize.value
  if (!size) {
    return {
      maxWidth: '100%',
      maxHeight: '100%',
      imageRendering: 'pixelated',
    }
  }
  const width = Math.max(1, Math.round(size.width * imageZoom.value))
  const height = Math.max(1, Math.round(size.height * imageZoom.value))
  return {
    width: `${width}px`,
    height: `${height}px`,
    maxWidth: 'none',
    maxHeight: 'none',
    imageRendering: 'pixelated',
  }
})

function onImageLoad(event: Event) {
  const image = event.currentTarget as HTMLImageElement
  imageNaturalSize.value = {
    width: image.naturalWidth || image.width,
    height: image.naturalHeight || image.height,
  }
}

function setImageZoom(zoom: number) {
  imageZoom.value = zoom
}

function onImagePreviewWheel(event: WheelEvent) {
  if (!imageNaturalSize.value) return
  event.preventDefault()
  const factor = event.deltaY < 0 ? 1.1 : 1 / 1.1
  setImageZoom(Math.min(8, Math.max(0.25, imageZoom.value * factor)))
}

function startImagePreviewDrag(event: PointerEvent) {
  if (event.button !== 0 || !imagePreviewStage.value) return
  event.preventDefault()
  imagePreviewDrag = {
    pointerId: event.pointerId,
    startX: event.clientX,
    startY: event.clientY,
    scrollLeft: imagePreviewStage.value.scrollLeft,
    scrollTop: imagePreviewStage.value.scrollTop,
  }
  imagePreviewDragging.value = true
  window.addEventListener('pointermove', moveImagePreviewDrag)
  window.addEventListener('pointerup', stopImagePreviewDrag)
  window.addEventListener('pointercancel', stopImagePreviewDrag)
  window.addEventListener('blur', stopImagePreviewDrag)
}

function moveImagePreviewDrag(event: PointerEvent) {
  const drag = imagePreviewDrag
  const stage = imagePreviewStage.value
  if (!drag || !stage || event.pointerId !== drag.pointerId) return
  event.preventDefault()
  stage.scrollLeft = drag.scrollLeft - (event.clientX - drag.startX)
  stage.scrollTop = drag.scrollTop - (event.clientY - drag.startY)
}

function stopImagePreviewDrag() {
  imagePreviewDrag = null
  imagePreviewDragging.value = false
  window.removeEventListener('pointermove', moveImagePreviewDrag)
  window.removeEventListener('pointerup', stopImagePreviewDrag)
  window.removeEventListener('pointercancel', stopImagePreviewDrag)
  window.removeEventListener('blur', stopImagePreviewDrag)
}


watch(() => props.source, () => {
  stopImagePreviewDrag()
  imageZoom.value = 1
  imageNaturalSize.value = null
})
onBeforeUnmount(stopImagePreviewDrag)
</script>

<template>
  <div class="image-preview-shell">
    <div class="image-preview-toolbar">
      <button
        v-for="zoom in imageZoomPresets"
        :key="zoom"
        class="image-zoom-button"
        :class="{ active: imageZoom === zoom }"
          :aria-pressed="imageZoom === zoom"
        type="button"
        @click="setImageZoom(zoom)"
      >
        {{ Math.round(zoom * 100) }}%
      </button>
      <span v-if="imageNaturalSize" class="image-size-label">
        {{ imageNaturalSize.width }} × {{ imageNaturalSize.height }}
      </span>
    </div>
    <div
      ref="imagePreviewStage"
      class="image-preview-stage"
      :class="{ dragging: imagePreviewDragging }"
      @wheel="onImagePreviewWheel"
    >
      <img
        :src="source"
        :alt="name"
        class="image-preview-img"
        :style="imageStyle"
        draggable="false"
        @load="onImageLoad"
        @error="emit('error')"
        @pointerdown="startImagePreviewDrag"
      />
    </div>
  </div>
</template>
