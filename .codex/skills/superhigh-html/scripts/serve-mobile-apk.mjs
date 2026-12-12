import { createHash, randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { createServer } from 'node:http'
import { isIPv4 } from 'node:net'
import { basename, extname, resolve } from 'node:path'
import { parseArgs } from 'node:util'

const { values } = parseArgs({ options: {
  apk: { type: 'string' },
  bind: { type: 'string' },
  check: { type: 'boolean' },
  help: { type: 'boolean' },
} })
if (values.help) {
  console.log('Usage: node serve-mobile-apk.mjs --apk <signed.apk> --bind <local IPv4> | --apk <signed.apk> --check')
  process.exit(0)
}

const address = values.check ? '127.0.0.1' : values.bind
if (!values.apk || !address || !isIPv4(address) || address === '0.0.0.0') {
  throw new Error('Specify an APK and one local IPv4 address. Use --help for usage.')
}
const apk = resolve(values.apk)
const file = await stat(apk)
if (extname(apk).toLowerCase() !== '.apk' || !file.isFile() || !file.size) {
  throw new Error('The APK must be a non-empty file.')
}

async function digest(chunks) {
  const hash = createHash('sha256')
  for await (const chunk of chunks) hash.update(chunk)
  return hash.digest('hex')
}

const sha256 = await digest(createReadStream(apk))
const pagePath = '/' + randomUUID()
const filename = encodeURIComponent(basename(apk)).replace(/['()*]/g, char => '%' + char.charCodeAt(0).toString(16))
const downloadPath = `${pagePath}/${filename}`
const page = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Super High APK</title><main style="padding:1rem">
<a href="${downloadPath}" download>下载 Super High 更新 APK</a></main>`

const server = createServer((request, response) => {
  if (request.method !== 'GET' && request.method !== 'HEAD') { response.writeHead(405).end(); return }
  response.setHeader('Cache-Control', 'no-store')
  if (request.url === pagePath) {
    response.setHeader('Content-Type', 'text/html; charset=utf-8')
    response.end(page)
    return
  }
  if (request.url !== downloadPath) { response.writeHead(404).end(); return }
  response.setHeader('Content-Type', 'application/vnd.android.package-archive')
  response.setHeader('Content-Disposition', `attachment; filename="SuperHigh-android.apk"; filename*=UTF-8''${filename}`)
  response.setHeader('Content-Length', file.size)
  if (request.method === 'HEAD') { response.end(); return }
  const stream = createReadStream(apk)
  stream.on('error', error => response.destroy(error))
  response.on('close', () => stream.destroy())
  response.on('finish', () => { if (!values.check) console.log(JSON.stringify({ transferred: file.size })) })
  stream.pipe(response)
})

await new Promise((accept, reject) => {
  server.once('error', reject)
  server.listen(0, address, accept)
})
const origin = `http://${address}:${server.address().port}`
const url = origin + pagePath
function close() {
  server.close()
  server.closeAllConnections()
}

if (values.check) {
  try {
    const [landing, download, denied] = await Promise.all([fetch(url), fetch(origin + downloadPath), fetch(origin + '/missing')])
    if (!landing.ok || !(await landing.text()).includes(downloadPath) || !download.ok ||
        download.headers.get('content-type') !== 'application/vnd.android.package-archive' ||
        await digest(download.body) !== sha256 || denied.status !== 404) {
      throw new Error('APK download check failed.')
    }
    console.log(JSON.stringify({ ok: true, bytes: file.size, sha256 }))
  } finally { close() }
} else {
  const expiresInSeconds = 900
  setTimeout(close, expiresInSeconds * 1000).unref()
  process.once('SIGINT', close)
  process.once('SIGTERM', close)
  console.log(JSON.stringify({ url, pid: process.pid, bytes: file.size, sha256, expiresInSeconds }))
}
