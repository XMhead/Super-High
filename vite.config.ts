import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import { wraith } from 'wraithterm/vite'
import { fileURLToPath, URL } from 'node:url'
import { existsSync, statSync } from 'node:fs'
import { relative } from 'node:path'
import { pdfResources } from './vite.pdf-resources'

export default defineConfig({
  plugins: [vue(), wraith(), {
    name: 'desktop-build-inputs',
    apply: 'build',
    generateBundle() {
      const modules = [...this.getModuleIds(), ...this.getWatchFiles()]
        .map(id => id.split('?')[0])
        .filter(id => !id.startsWith('\0') && existsSync(id) && statSync(id).isFile())
        .map(id => relative(process.cwd(), id).replace(/\\/g, '/'))
      this.emitFile({ type: 'asset', fileName: '.desktop-build-inputs.json', source: JSON.stringify({ modules: [...new Set(modules)].sort() }) })
    },
    async writeBundle() {
      const { recordDesktopBuild } = await import('./scripts/desktop-build-cache.mjs')
      recordDesktopBuild(process.cwd())
    },
  }, pdfResources()],
  optimizeDeps: {
    include: ['lucide-vue-next', 'marked', 'pinia'],
  },
  build: {
    rollupOptions: {
      input: { main: fileURLToPath(new URL('./index.html', import.meta.url)), editorUi: fileURLToPath(new URL('./editor-ui-runtime.html', import.meta.url)) },
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined
          if (id.includes('monaco-editor')) return 'monaco-editor'
          if (id.includes('@xterm')) return 'xterm'
          if (id.includes('marked')) return 'markdown'
          return undefined
        },
      },
    },
  },
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
      '@wraith-terminal/xterm-base': fileURLToPath(new URL('./node_modules/@xterm/xterm', import.meta.url)),
    },
  },
  server: {
    cors: { origin: [/^https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?$/, 'null'] },
    port: 1420,
    strictPort: true,
    watch: {
      ignored: ['**/src-tauri/target*/**', '**/dist-mobile/**', '**/.agent/**', '**/.superhigh/cache/**'],
    },
  },
  clearScreen: false,
})
