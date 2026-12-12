import { createReadStream } from 'node:fs'
import { readFile, readdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Plugin } from 'vite'

const root = fileURLToPath(new URL('./node_modules/pdfjs-dist/', import.meta.url))
const folders = ['cmaps', 'standard_fonts', 'wasm']

export function pdfResources(): Plugin {
  return {
    name: 'local-pdf-resources',
    configureServer(server) {
      server.middlewares.use('/pdfjs/', (request, response, next) => {
        const path = (request.url ?? '').split('?')[0]
        if (!/^(cmaps|standard_fonts|wasm)\/[\w.-]+$/.test(path)) return next()
        response.setHeader('Content-Type', path.endsWith('.wasm') ? 'application/wasm' : 'application/octet-stream')
        const stream = createReadStream(resolve(root, path))
        stream.on('error', () => { response.statusCode = 404; response.end() })
        stream.pipe(response)
      })
    },
    async generateBundle() {
      for (const folder of folders) {
        const directory = resolve(root, folder)
        this.addWatchFile(directory)
        for (const entry of await readdir(directory, { withFileTypes: true })) {
          if (!entry.isFile()) continue
          const path = resolve(directory, entry.name)
          this.addWatchFile(path)
          this.emitFile({ type: 'asset', fileName: `pdfjs/${folder}/${entry.name}`, source: await readFile(path) })
        }
      }
    },
  }
}
