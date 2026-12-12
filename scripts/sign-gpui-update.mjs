import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdtempSync, readFileSync, renameSync, rmdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { homedir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { releaseNotes, updateManifest } from './publish-local-release.mjs'

const workspace = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const asset = 'superhigh-gpui-preview-setup.exe'

export function signGpuiUpdate(installer, { publicKey, privateKeyPath, version, notes }) {
  installer = resolve(installer)
  privateKeyPath = resolve(privateKeyPath)
  if (basename(installer) !== asset) throw new Error(`Use the packaged ${asset}.`)
  const packageInfo = statSync(installer)
  if (!packageInfo.isFile() || packageInfo.size < 1 || packageInfo.size > 512 * 1024 * 1024) {
    throw new Error('Installer size is outside the GPUI updater limit.')
  }
  const staged = mkdtempSync(join(dirname(installer), '.gpui-sign-'))
  try {
    const input = join(staged, asset)
    copyFileSync(installer, input)
    const signer = join(workspace, 'node_modules/@tauri-apps/cli/tauri.js')
    const env = { ...process.env }
    delete env.TAURI_SIGNING_PRIVATE_KEY
    delete env.TAURI_SIGNING_PRIVATE_KEY_PATH
    env.TAURI_SIGNING_PRIVATE_KEY_PASSWORD ??= ''
    const result = spawnSync(process.execPath, [signer, 'signer', 'sign', '--private-key-path', privateKeyPath, input], {
      cwd: workspace, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, timeout: 120_000,
    })
    if (result.error || result.status !== 0) {
      throw new Error('Tauri signer failed. Check the key file and TAURI_SIGNING_PRIVATE_KEY_PASSWORD.', { cause: result.error })
    }
    const signature = readFileSync(`${input}.sig`, 'utf8').trim()
    const decodeRecord = value => Buffer.from(Buffer.from(value, 'base64').toString('utf8').split(/\r?\n/)[1] ?? '', 'base64')
    const keyRecord = decodeRecord(publicKey)
    const signatureRecord = decodeRecord(signature)
    if (keyRecord.length !== 42 || signatureRecord.length !== 74 || !keyRecord.subarray(2, 10).equals(signatureRecord.subarray(2, 10))) {
      throw new Error('Installer signature does not match the updater public key ID.')
    }
    const { platforms, ...metadata } = updateManifest(version, notes, asset, signature, new Date().toISOString())
    const output = join(staged, 'gpui-latest.json')
    writeFileSync(output, `${JSON.stringify({ ...metadata, platforms: { 'windows-x86_64': platforms['windows-x86_64'] } }, null, 2)}\n`)
    const destination = join(dirname(installer), 'gpui-latest.json')
    renameSync(`${input}.sig`, `${installer}.sig`)
    renameSync(output, destination)
    return destination
  } finally {
    // Known files in the directory allocated above; never remove an input tree.
    for (const name of [asset, `${asset}.sig`, 'gpui-latest.json']) rmSync(join(staged, name), { force: true })
    rmdirSync(staged)
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [, , installer, privateKeyPath = join(homedir(), '.tauri/super-high-updater.key')] = process.argv
  if (!installer || process.argv.length > 4 || installer === '--help') {
    console.log('Usage: node scripts/sign-gpui-update.mjs <superhigh-gpui-preview-setup.exe> [private-key-file]')
    process.exit(installer === '--help' ? 0 : 1)
  }
  const cargo = readFileSync(join(workspace, 'src-gpui/Cargo.toml'), 'utf8')
  const version = cargo.split(/\r?\n\[/, 2)[0].match(/^version\s*=\s*"([^"]+)"/m)?.[1]
  const notes = releaseNotes(readFileSync(join(workspace, 'CHANGELOG.md'), 'utf8'), version)
  const config = JSON.parse(readFileSync(join(workspace, 'src-tauri/tauri.conf.json'), 'utf8'))
  console.log(signGpuiUpdate(resolve(installer), { publicKey: config.plugins.updater.pubkey, privateKeyPath: resolve(privateKeyPath), version, notes }))
}
