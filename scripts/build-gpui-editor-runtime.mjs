import { readFileSync, statSync, writeFileSync, renameSync } from 'node:fs'
import { relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'vite'
import { environment, fileHashes, filesUnder } from './desktop-build-cache.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const outDir = process.argv[2]
if (!outDir || process.argv.length !== 3) throw new Error('Usage: build-gpui-editor-runtime.mjs <output directory>')
const output = resolve(root, outDir)
const stamp = `${output}-inputs.json`
const fixed = [
  'vite.editor-runtime.config.ts', 'vite.pdf-resources.ts', 'tsconfig.json', 'tsconfig.node.json',
  'package.json', 'package-lock.json', 'scripts/build-gpui-editor-runtime.mjs',
  'scripts/desktop-build-cache.mjs', '.env', '.env.local', '.env.production', '.env.production.local',
]
const entries = [
  'editor-ui-runtime.html', 'file-preview-runtime.html', 'iui-document-runtime.html',
  'project-editor-runtime.html', 'script-tool-runtime.html', 'plugin-editor-runtime.html',
]
const outputDirectory = relative(root, output)
const snapshot = modules => ({
  inputs: fileHashes(root, [...fixed, ...entries, ...modules, ...['cmaps', 'standard_fonts', 'wasm']
    .flatMap(folder => filesUnder(root, `node_modules/pdfjs-dist/${folder}`))]),
  outputs: fileHashes(root, filesUnder(root, outputDirectory)),
  environment: environment(process.env),
  node: process.version,
})

let previous
try {
  previous = JSON.parse(readFileSync(stamp, 'utf8'))
} catch (error) {
  if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error
}
if (previous?.version === 1 && Array.isArray(previous.modules)
  && entries.every(name => previous.state?.outputs?.[`${outputDirectory.replaceAll('\\', '/')}/${name}`])
  && JSON.stringify(snapshot(previous.modules)) === JSON.stringify(previous.state)) {
  console.log('GPUI 预览资源未变化，复用已有构建。')
} else {
  const modules = new Set()
  await build({
    root,
    configFile: resolve(root, 'vite.editor-runtime.config.ts'),
    build: { outDir: output, emptyOutDir: true },
    plugins: [{
      name: 'superhigh-gpui-runtime-inputs',
      generateBundle() {
        for (const id of [...this.getModuleIds(), ...this.getWatchFiles()]) {
          const path = id.split('?')[0]
          if (!path.startsWith('\0') && statSync(path, { throwIfNoEntry: false })?.isFile()) {
            modules.add(relative(root, path).replaceAll('\\', '/'))
          }
        }
      },
    }],
  })
  const inputs = [...modules].sort()
  const temporary = `${stamp}.${process.pid}.tmp`
  writeFileSync(temporary, JSON.stringify({ version: 1, modules: inputs, state: snapshot(inputs) }))
  renameSync(temporary, stamp)
}
