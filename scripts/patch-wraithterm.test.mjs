import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import { build } from 'vite'
import { patchXtermRequestMode } from './patch-wraithterm.mjs'

const entry = fileURLToPath(new URL('../node_modules/@xterm/xterm/lib/xterm.mjs', import.meta.url))
// Reintroduce the exact upstream local enum even when postinstall has patched
// the installed package, so every test run exercises the original failure.
const enumInitializer = 'let r;(P=>(P[P.NOT_RECOGNIZED=0]="NOT_RECOGNIZED",P[P.SET=1]="SET",P[P.RESET=2]="RESET",P[P.PERMANENTLY_SET=3]="PERMANENTLY_SET",P[P.PERMANENTLY_RESET=4]="PERMANENTLY_RESET"))(r||={});'
const installed = readFileSync(entry, 'utf8')
const original = installed.includes(enumInitializer) ? installed
  : installed.replace('requestMode(e,i){', `requestMode(e,i){${enumInitializer}`)

test('mode-query patch is repeatable and rejects changed dependency contracts', () => {
  const patched = patchXtermRequestMode(original, '6.0.0')
  assert.notEqual(patched, original)
  assert.equal(patchXtermRequestMode(patched, '6.0.0'), patched)
  assert.throws(() => patchXtermRequestMode(original, '6.1.0'), /Review/)
  assert.throws(() => patchXtermRequestMode('requestMode changed', '6.0.0'), /requestMode changed/)
  assert.throws(() => patchXtermRequestMode(original + original, '6.0.0'), /requestMode changed/)
})

test('production-built xterm completes mode queries and subsequent writes', async t => {
  const result = await build({
    configFile: false,
    logLevel: 'silent',
    plugins: [{
      name: 'patched-terminal-fixture',
      load(id) { if (id === entry.replaceAll('\\', '/')) return patchXtermRequestMode(original, '6.0.0') },
    }],
    build: { write: false, rollupOptions: { input: entry, preserveEntrySignatures: 'strict' } },
  })
  const chunk = result.output.find(output => output.type === 'chunk' && output.isEntry)
  assert.ok(chunk)
  const { Terminal } = await import(`data:text/javascript;base64,${Buffer.from(chunk.code).toString('base64')}`)
  const terminal = new Terminal({ allowProposedApi: true })
  t.after(() => terminal.dispose())
  const replies = []
  terminal.onData(data => replies.push(data))
  const write = data => new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error('terminal write callback did not finish')), 1500)
    terminal.write(data, () => { clearTimeout(timer); resolve() })
  })
  await write('\x1b[?2004h\x1b[?2004$p\x1b[?9001$p\x1b[4h\x1b[4$p当前画面')
  assert.deepEqual(replies, ['\x1b[?2004;1$y', '\x1b[?9001;0$y', '\x1b[4;1$y'])
  await write('继续输出')
  assert.equal(terminal.buffer.active.getLine(0).translateToString(true), '当前画面继续输出')
})
