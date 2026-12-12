<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { Download, Maximize, Pause, Play, Share2 } from 'lucide-vue-next'
import type { MobileHostApi } from '@/lib/hostApi'

const props = defineProps<{ api: MobileHostApi; path: string; name: string; kind: 'image' | 'video' }>()
type ShareBridge = { postMessage: (request: string) => void; onmessage: ((event: MessageEvent<string>) => void) | null }
const nativeShare = (window as Window & { SuperHighMediaShare?: ShareBridge }).SuperHighMediaShare
const abort = new AbortController()
const source = ref('')
const loading = ref(true)
const error = ref('')
const sharing = ref(false)
const shareError = ref('')
let shareFile: File | undefined
let shareId = ''

onMounted(async () => {
  try {
    const blob = await props.api.readMediaFile(props.path, abort.signal)
    if (abort.signal.aborted) return
    shareFile = new File([blob], props.name, { type: blob.type })
    source.value = URL.createObjectURL(shareFile)
  } catch (cause) {
    if (!abort.signal.aborted) error.value = cause instanceof Error ? cause.message : '读取媒体失败'
  } finally {
    if (!abort.signal.aborted) loading.value = false
  }
})
onBeforeUnmount(() => {
  abort.abort()
  if (nativeShare && nativeShare.onmessage === shareResult) nativeShare.onmessage = null
  if (source.value) URL.revokeObjectURL(source.value)
})

const canShare = computed(() => !!source.value && (!!nativeShare || !!navigator.canShare?.({ files: [shareFile!] })))
function shareResult(event: MessageEvent<string>) {
  const result = JSON.parse(event.data) as { id: string; error: string }
  if (result.id !== shareId) return
  sharing.value = false
  shareError.value = result.error
}
async function share() {
  if (!shareFile || sharing.value) return
  shareError.value = ''
  sharing.value = true
  try {
    if (nativeShare) {
      nativeShare.onmessage = shareResult
      shareId = crypto.getRandomValues(new Uint32Array(2)).join('-')
      nativeShare.postMessage(JSON.stringify({ ...props.api.mediaShareSource(props.path), name: props.name, id: shareId }))
      return
    }
    await navigator.share({ files: [shareFile] })
  } catch (cause) {
    if (!(cause instanceof DOMException && cause.name === 'AbortError')) shareError.value = '无法分享此文件'
  }
  sharing.value = false
}

const video = ref<HTMLVideoElement | null>(null)
const playing = ref(false)
const elapsed = ref(0)
const duration = ref(0)
const rate = ref(1)
const rates = [0.5, 0.75, 1, 1.25, 1.5, 2]
function readPlayback(event: Event) {
  const player = event.currentTarget as HTMLVideoElement
  elapsed.value = player.currentTime
  duration.value = Number.isFinite(player.duration) ? player.duration : 0
  playing.value = !player.paused && !player.ended
  rate.value = player.playbackRate
}
async function togglePlayback() {
  const player = video.value
  if (!player) return
  if (!player.paused) { player.pause(); return }
  try { await player.play() } catch { error.value = '无法开始播放此视频' }
}
function seek(event: Event) {
  if (video.value) video.value.currentTime = Number((event.target as HTMLInputElement).value)
}
function changeRate(event: Event) {
  if (video.value) video.value.playbackRate = Number((event.target as HTMLSelectElement).value)
}
function timeLabel(seconds: number) {
  const time = Math.floor(seconds)
  const minutes = Math.floor(time / 60)
  return `${minutes}:${String(time % 60).padStart(2, '0')}`
}

type Point = { x: number; y: number }
const image = ref<HTMLImageElement | null>(null)
const scale = ref(1)
const offset = ref<Point>({ x: 0, y: 0 })
const pointers = new Map<number, Point>()
function midpoint(a: Point, b: Point) { return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } }
function distance(a: Point, b: Point) { return Math.hypot(a.x - b.x, a.y - b.y) }
function imagePoint(event: MouseEvent) {
  const box = (event.currentTarget as HTMLElement).getBoundingClientRect()
  return { x: event.clientX - box.left - box.width / 2, y: event.clientY - box.top - box.height / 2 }
}
function transform(next: number, from: Point, to = from) {
  const element = image.value
  const stage = element?.parentElement
  if (!element || !stage) return
  const nextScale = Math.max(1, Math.min(8, next))
  const ratio = nextScale / scale.value
  const clamp = (value: number, size: number, viewport: number) => {
    const limit = Math.max(0, (size * nextScale - viewport) / 2)
    return Math.max(-limit, Math.min(limit, value))
  }
  offset.value = {
    x: clamp(to.x - (from.x - offset.value.x) * ratio, element.clientWidth, stage.clientWidth),
    y: clamp(to.y - (from.y - offset.value.y) * ratio, element.clientHeight, stage.clientHeight),
  }
  scale.value = nextScale
}
function beginGesture(event: PointerEvent) {
  if (!image.value || event.button !== 0 || pointers.size >= 2) return
  const stage = event.currentTarget as HTMLElement
  stage.setPointerCapture(event.pointerId)
  pointers.set(event.pointerId, imagePoint(event))
}
function moveGesture(event: PointerEvent) {
  const previous = pointers.get(event.pointerId)
  if (!previous) return
  const point = imagePoint(event)
  const other = [...pointers].find(([id]) => id !== event.pointerId)?.[1]
  if (other) {
    transform(scale.value * distance(point, other) / Math.max(1, distance(previous, other)), midpoint(previous, other), midpoint(point, other))
  } else {
    transform(scale.value, previous, point)
  }
  pointers.set(event.pointerId, point)
}
function endGesture(event: PointerEvent) { pointers.delete(event.pointerId) }
function resetZoom() { scale.value = 1; offset.value = { x: 0, y: 0 } }
</script>

<template>
  <div class="mobile-media">
    <div v-if="loading || error" class="mobile-media-stage mobile-media-status" :role="error ? 'alert' : 'status'">
      {{ error || '正在读取媒体…' }}
    </div>
    <div v-else-if="kind === 'image'" class="mobile-media-stage mobile-media-image"
      @pointerdown="beginGesture" @pointermove="moveGesture" @pointerup="endGesture" @pointercancel="endGesture" @lostpointercapture="endGesture"
      @wheel.prevent="transform(scale * ($event.deltaY < 0 ? 1.2 : 1 / 1.2), imagePoint($event))"
      @dblclick="scale === 1 ? transform(2, imagePoint($event)) : resetZoom()">
      <img ref="image" :src="source" :alt="name" draggable="false"
        :style="{ transform: `translate(${offset.x}px, ${offset.y}px) scale(${scale})` }" @error="error = '无法显示此图片'" />
    </div>
    <div v-else class="mobile-media-stage">
      <video ref="video" :src="source" :aria-label="name" playsinline preload="metadata" @click="togglePlayback"
        @loadedmetadata="readPlayback" @timeupdate="readPlayback" @play="readPlayback" @pause="readPlayback"
        @seeked="readPlayback" @ended="readPlayback" @ratechange="readPlayback" @error="error = '当前设备无法解码此视频'" />
    </div>
    <div class="mobile-media-controls">
      <div v-if="kind === 'video' && !loading && !error" class="mobile-media-transport">
        <button type="button" class="mobile-icon-button" :aria-label="playing ? '暂停' : '播放'" @click="togglePlayback">
          <Pause v-if="playing" :size="18" /><Play v-else :size="18" />
        </button>
        <input type="range" min="0" :max="duration" step="any" :value="elapsed" :disabled="!duration" aria-label="播放进度"
          :aria-valuetext="`${timeLabel(elapsed)} / ${timeLabel(duration)}`" @input="seek" />
        <span>{{ timeLabel(elapsed) }} / {{ timeLabel(duration) }}</span>
        <select class="mobile-file-type" aria-label="播放倍速" :value="rate" @change="changeRate">
          <option v-for="speed in rates" :key="speed" :value="speed">{{ speed }}×</option>
        </select>
      </div>
      <div v-if="source" class="mobile-media-actions">
        <button v-if="kind === 'image' && scale > 1 && !error" type="button" class="mobile-icon-button" aria-label="恢复适合屏幕" @click="resetZoom"><Maximize :size="18" /></button>
        <a v-if="!nativeShare" class="mobile-icon-button" :href="source" :download="name" aria-label="下载"><Download :size="18" /></a>
        <button v-if="canShare" type="button" class="mobile-icon-button" :disabled="sharing" :aria-label="sharing ? '正在准备分享' : '分享'" @click="share"><Share2 :size="18" /></button>
      </div>
      <div v-if="shareError" class="mobile-media-status" role="alert">{{ shareError }}</div>
    </div>
  </div>
</template>

<style scoped>
.mobile-media { display: grid; grid-template-rows: minmax(0, 1fr) auto; min-height: 0; background: #000; }
.mobile-media-stage { position: relative; display: grid; place-items: center; min-width: 0; min-height: 0; overflow: hidden; }
.mobile-media-stage :is(img, video) { position: absolute; inset: 0; margin: auto; max-width: 100%; max-height: 100%; object-fit: contain; }
.mobile-media-image { touch-action: none; user-select: none; }
.mobile-media-status { padding: 8px; text-align: center; color: var(--color-text-primary); background: var(--color-bg-secondary); }
.mobile-media-controls { display: grid; gap: 4px; background: var(--color-bg-secondary); padding: 4px 8px; }
.mobile-media-transport, .mobile-media-actions { display: flex; align-items: center; gap: 8px; }
.mobile-media-transport input { flex: 1; min-width: 0; margin: 0; accent-color: var(--color-accent-blue); }
.mobile-media-transport span { white-space: nowrap; font-variant-numeric: tabular-nums; font-size: 12px; }
.mobile-media-actions { justify-content: flex-end; }
</style>
