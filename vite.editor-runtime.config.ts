import { fileURLToPath, URL } from 'node:url'
import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import { pdfResources } from './vite.pdf-resources'

export default defineConfig({
  plugins: [vue(), pdfResources()],
  base: './',
  publicDir: false,
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
      '@wraith-terminal/xterm-base': fileURLToPath(new URL('./node_modules/@xterm/xterm', import.meta.url)),
    },
  },
  build: {
    rollupOptions: {
      input: {
        editor: fileURLToPath(new URL('./editor-ui-runtime.html', import.meta.url)),
        document: fileURLToPath(new URL('./iui-document-runtime.html', import.meta.url)),
        project: fileURLToPath(new URL('./project-editor-runtime.html', import.meta.url)),
        filePreview: fileURLToPath(new URL('./file-preview-runtime.html', import.meta.url)),
        scriptTool: fileURLToPath(new URL('./script-tool-runtime.html', import.meta.url)),
        plugin: fileURLToPath(new URL('./plugin-editor-runtime.html', import.meta.url)),
      },
    },
  },
})
