import { onBeforeUnmount, onMounted } from 'vue'

import './nativeScrollSpeed.js'

export const { SCROLL_SPEED_STEPS, normalizeScrollSpeed, scrollSpeedMultiplier, installNativeScrollSpeed } = globalThis.superhighNativeScrollSpeed

export function useNativeScrollSpeed(readPercent: () => number): void {
  let dispose: (() => void) | undefined
  onMounted(() => { dispose = installNativeScrollSpeed(readPercent) })
  onBeforeUnmount(() => dispose?.())
}
