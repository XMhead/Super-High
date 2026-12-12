import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'

const project = fileURLToPath(new URL('../', import.meta.url))

test('local Windows release builds enable incremental compilation in the Cargo environment', {
  skip: process.platform !== 'win32',
}, t => {
  const tmpPath = join(project, '.agent', 'tmp')
  mkdirSync(tmpPath, { recursive: true })
  const tmp = realpathSync(tmpPath)
  const fixture = mkdtempSync(join(tmp, 'desktop-build-mode-'))
  t.after(() => {
    assert.equal(dirname(realpathSync(fixture)), tmp)
    rmSync(fixture, { recursive: true })
  })

  const scripts = join(fixture, 'scripts')
  const cli = join(fixture, 'node_modules', '@tauri-apps', 'cli')
  mkdirSync(scripts)
  mkdirSync(cli, { recursive: true })
  const entry = join(scripts, 'build-desktop.mjs')
  copyFileSync(join(project, 'scripts', 'build-desktop.mjs'), entry)
  writeFileSync(join(scripts, 'prepare-native-media.mjs'), 'export async function prepareNativeMedia() {}\n')
  writeFileSync(join(scripts, 'patch-wraithterm.mjs'), 'export function patchTerminalDependencies() {}\n')
  writeFileSync(join(scripts, 'retain-build-cache.ps1'), '')
  writeFileSync(join(cli, 'tauri.js'), `
console.log('tauri-env:' + JSON.stringify({
  args: process.argv.slice(2),
  incremental: process.env.CARGO_PROFILE_RELEASE_INCREMENTAL,
  sccache: process.env.SCCACHE_ALLOW_INCREMENTAL,
}))
`)

  const env = { ...process.env }
  for (const key of ['CARGO_TARGET_DIR', 'CARGO_INCREMENTAL', 'CARGO_PROFILE_RELEASE_INCREMENTAL', 'SCCACHE_ALLOW_INCREMENTAL']) {
    delete env[key]
  }
  function run(args, extraEnv = {}) {
    const child = spawnSync(process.execPath, [entry, ...args], {
      cwd: fixture,
      env: { ...env, ...extraEnv },
      encoding: 'utf8',
      timeout: 15000,
      windowsHide: true,
    })
    assert.equal(child.status, 0, child.stderr)
    const line = child.stdout.split(/\r?\n/).find(item => item.startsWith('tauri-env:'))
    assert.ok(line, child.stdout)
    const { args: forwarded, ...settings } = JSON.parse(line.slice('tauri-env:'.length))
    assert.deepEqual(forwarded, ['build', ...args])
    return settings
  }

  assert.deepEqual(run(['--no-bundle']), { incremental: 'true', sccache: '1' })
  assert.deepEqual(run(['--no-bundle'], {
    CARGO_PROFILE_RELEASE_INCREMENTAL: 'false',
    SCCACHE_ALLOW_INCREMENTAL: 'cache',
  }), { incremental: 'false', sccache: 'cache' })
  assert.deepEqual(run(['--no-bundle'], { CARGO_INCREMENTAL: '0' }), { sccache: '1' })
  assert.deepEqual(run(['--bundles', 'nsis', '--ci']), {})
  assert.deepEqual(run(['--no-bundle', '--debug']), {})
  assert.deepEqual(run(['--no-bundle', '--', '--timings']), {})
  assert.deepEqual(run(['--no-bundle'], { CARGO_TARGET_DIR: join(fixture, 'isolated-target') }), {})
})
