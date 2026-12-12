import type { backend } from './tauri'

export interface MediaViewerHost extends Pick<typeof backend,
  'listDirectory' | 'readMediaPreview' | 'saveImageDataUrl' | 'pickPngExportPath' | 'openPath' |
  'copyFilesToClipboard' | 'mediaFileMissing' | 'nativeVideoSupported'> {
  setTitle(title: string): Promise<void>
  minimize(): Promise<void>
  setFullscreen(fullscreen: boolean): Promise<boolean>
  startDragging(): Promise<void>
  writeText(text: string): Promise<void>
  writePng(dataUrl: string): Promise<void>
  openWithApp(): Promise<void>
}
