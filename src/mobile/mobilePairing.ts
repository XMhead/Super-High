export type PairedComputer = { hostId: string; key: string; deviceId: string }

type PairingBridge = {
  scan(id: string): void
  discover(id: string, hostId: string): void
  remember(id: string, address: string): void
  forget(): void
}

export type PairingFailureStage = 'host' | 'identity' | 'authorization'

export class PairingFailure extends Error {
  constructor(readonly stage: PairingFailureStage, message: string) { super(message) }
}

export function pairingBridge() {
  return (window as Window & { SuperHighPairing?: PairingBridge }).SuperHighPairing
}
const RESULT = 'superhigh:pairing-result'

function fromNative<T>(request: (id: string) => void, timeout: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const id = crypto.randomUUID()
    const timer = setTimeout(() => {
      window.removeEventListener(RESULT, receive)
      reject(new Error('手机操作超时，请重试'))
    }, timeout)
    function receive(event: Event) {
      const [requestId, result] = (event as CustomEvent<[string, T]>).detail
      if (requestId !== id) return
      clearTimeout(timer)
      window.removeEventListener(RESULT, receive)
      resolve(result)
    }
    window.addEventListener(RESULT, receive)
    request(id)
  })
}

export function scanPairingCode() {
  return fromNative<string | null>(id => pairingBridge()!.scan(id), 120_000)
}

export async function discoverPairedComputer(hostId: string): Promise<string[]> {
  const bridge = pairingBridge()
  if (!bridge) return []
  return fromNative<string[]>(id => bridge.discover(id, hostId), 3500).catch(() => [])
}

export function rememberPairedAddress(address: string) {
  return fromNative<boolean>(id => pairingBridge()!.remember(id, address), 3000)
}

function decode(value: string) {
  return Uint8Array.from(atob(value.replace(/-/g, '+').replace(/_/g, '/')), char => char.charCodeAt(0))
}

function hex(bytes: Uint8Array) {
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
}

async function requestPairing(baseUrl: string, path: string, body: object): Promise<Response> {
  try {
    return await fetch(new URL(`/api/mobile/pair${path}`, baseUrl), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.timeout(2200),
    })
  } catch {
    throw new PairingFailure('host', '无法访问电脑，请检查两端是否在同一局域网')
  }
}

export async function verifyPairedComputer(baseUrl: string, computer: Pick<PairedComputer, 'key'> & { deviceId?: string }) {
  const nonce = hex(crypto.getRandomValues(new Uint8Array(16)))
  const response = await requestPairing(baseUrl, '/proof', { nonce, deviceId: computer.deviceId })
  let proofValid = false
  let authorized = false
  if (response.ok) {
    try {
      const proof = await response.json() as { authorized: boolean; signature: string }
      const key = await crypto.subtle.importKey('raw', decode(computer.key), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify'])
      const bytes = new TextEncoder().encode(`superhigh-pair-proof-v1:${new URL(baseUrl).host}:${nonce}:${computer.deviceId ?? ''}:${proof.authorized ? '1' : '0'}`)
      proofValid = typeof proof.authorized === 'boolean'
        && await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, decode(proof.signature), bytes)
      authorized = proof.authorized
    } catch { /* A valid proof must come from the paired computer. */ }
  }
  if (!proofValid) throw new PairingFailure('identity', '电脑已响应，身份与配对记录不符')
  if (!authorized) throw new PairingFailure('authorization', '手机授权已失效，请重新扫码配对')
}

export async function redeemPairingCode(input: string) {
  let baseUrl: string
  let key: string
  let code: string
  try {
    const text = input.trim()
    const prefix = 'superhigh://pair?'
    // Android WebView can parse a custom scheme as an opaque path.
    if (!text.startsWith(prefix) || text.length > 512) throw new Error()
    const params = new URLSearchParams(text.slice(prefix.length))
    const address = new URL(params.get('host') ?? '')
    key = params.get('key') ?? ''
    code = params.get('code') ?? ''
    if (!['http:', 'https:'].includes(address.protocol) || address.username || address.password
      || address.pathname !== '/' || address.hash || address.search
      || !/^[A-Za-z0-9_-]{87}$/.test(key) || !/^[a-f0-9]{32}$/.test(code)) throw new Error()
    baseUrl = address.origin
  } catch {
    throw new Error('请扫描电脑上生成的 Super High 配对二维码')
  }
  const digest = await crypto.subtle.digest('SHA-256', decode(key))
  const hostId = hex(new Uint8Array(digest).subarray(0, 16))
  await verifyPairedComputer(baseUrl, { key })
  const response = await requestPairing(baseUrl, '', { hostId, code, label: 'Android 手机' })
  if (!response.ok) throw new Error('配对码已失效，请在电脑生成新的二维码')
  const grant = await response.json() as { deviceId: string; token: string }
  if (!/^[a-f0-9]{32}$/.test(grant.deviceId) || !/^shp_[a-f0-9]{64}$/.test(grant.token)) {
    throw new Error('电脑返回的配对信息无效')
  }
  return { baseUrl, token: grant.token, computer: { hostId, key, deviceId: grant.deviceId } }
}
