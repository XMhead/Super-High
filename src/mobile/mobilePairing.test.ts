import { webcrypto } from 'node:crypto'
import { afterEach, expect, it, vi } from 'vitest'
import { redeemPairingCode, verifyPairedComputer } from './mobilePairing'

afterEach(() => vi.unstubAllGlobals())

it('redeems a generated pairing link only after verifying the desktop identity', async () => {
  vi.stubGlobal('crypto', webcrypto)
  vi.stubGlobal('URL', class AndroidWebViewURL extends URL {
    get hostname() { return this.protocol === 'superhigh:' ? '' : super.hostname }
  })
  const keys = await webcrypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
  const key = Buffer.from(await webcrypto.subtle.exportKey('raw', keys.publicKey)).toString('base64url')
  const host = 'http://192.0.2.8:10320'
  const deviceId = '1234567890abcdef1234567890abcdef'
  let authorized = true
  const fetchHost = vi.fn(async (url: URL, { body }: RequestInit) => {
    if (url.pathname === '/api/mobile/pair') {
      return Response.json({ deviceId, token: 'shp_' + 'a1'.repeat(32) })
    }
    const { nonce, deviceId: device = '' } = JSON.parse(String(body))
    const message = new TextEncoder().encode(`superhigh-pair-proof-v1:${new URL(host).host}:${nonce}:${device}:${authorized ? '1' : '0'}`)
    const signature = await webcrypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, keys.privateKey, message)
    return Response.json({ authorized, signature: Buffer.from(signature).toString('base64url') })
  })
  vi.stubGlobal('fetch', fetchHost)
  const link = 'superhigh://pair?' + new URLSearchParams({ host, key, code: '1'.repeat(32) })
  const result = await redeemPairingCode(link)
  expect(result.computer).toMatchObject({ deviceId, key })
  expect(fetchHost.mock.calls.map(([url]) => url.pathname)).toEqual(['/api/mobile/pair/proof', '/api/mobile/pair'])
  await expect(verifyPairedComputer('http://192.0.2.9:10320', result.computer)).rejects.toMatchObject({ stage: 'identity' })
  authorized = false
  await expect(verifyPairedComputer(host, result.computer)).rejects.toMatchObject({ stage: 'authorization' })
})
