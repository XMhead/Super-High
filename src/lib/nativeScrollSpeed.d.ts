export {}

declare global {
  var superhighNativeScrollSpeed: {
    SCROLL_SPEED_STEPS: readonly [100, 125, 150, 175, 200, 225, 250]
    normalizeScrollSpeed(value: unknown): number
    scrollSpeedMultiplier(value: unknown): number
    installNativeScrollSpeed(readPercent: () => number, root?: Document): () => void
  }
}
