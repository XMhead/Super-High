import { reactive } from 'vue'
import type { CliChatTurn } from './tauri'
import { cleanCliChatText } from './cliChatText'

export interface PendingCliMessage {
  id: string
  text: string
  at: number
  baseline: Set<string>
  uncertain: boolean
  native?: boolean
  turnId?: string | null
  endedBeforeReceipt?: boolean
}

export const CLI_MESSAGE_RECEIPT_TIMEOUT_MS = 15_000

// A delivery belongs to the native session, whose lifetime exceeds either view.
const deliveries = reactive(new Map<string, PendingCliMessage[]>())
const receipts = new Map<string, string[]>()

export function pendingCliMessages(sessionId: string): PendingCliMessage[] {
  return deliveries.get(sessionId) ?? []
}

export function createCliMessageId() {
  // The mobile Host also serves the composer over plain LAN HTTP.
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6]! & 0x0f) | 0x40
  bytes[8] = (bytes[8]! & 0x3f) | 0x80
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

export function queueCliMessage(sessionId: string, text: string, id: string = createCliMessageId(), at = Date.now(), native = false): PendingCliMessage {
  const message = { id, text, at, baseline: new Set(receipts.get(sessionId) ?? []), uncertain: false, native }
  deliveries.set(sessionId, [...pendingCliMessages(sessionId), message])
  return message
}

export function removePendingCliMessage(sessionId: string, id: string) {
  deliveries.set(sessionId, pendingCliMessages(sessionId).filter(message => message.id !== id))
}

export function confirmCliMessages(sessionId: string, turns: CliChatTurn[]) {
  const incoming = turns.flatMap(turn => turn.userMessages?.length
    ? turn.userMessages.map(message => ({ ...message, id: `${turn.id}:${message.id}` }))
    : turn.prompt ? [{ id: `${turn.id}:prompt`, text: turn.prompt, at: turn.startedAt }] : [])
  receipts.set(sessionId, incoming.map(receipt => receipt.id))
  const consumed = new Set<string>()
  const normalized = (text: string) => cleanCliChatText(text).replace(/\r\n?/g, '\n').trim()
  deliveries.set(sessionId, pendingCliMessages(sessionId).filter(message => {
    if (message.native) {
      if (incoming.some(receipt => 'clientId' in receipt && receipt.clientId === message.id)) return false
      if (message.turnId && turns.some(turn => turn.id === message.turnId && turn.completedAt !== null)) {
        message.endedBeforeReceipt = true
        message.uncertain = true
      }
      return true
    }
    const receipt = incoming.find(receipt => !message.baseline.has(receipt.id) && !consumed.has(receipt.id)
      && receipt.at >= message.at - 2000 && normalized(receipt.text) === normalized(message.text))
    if (receipt) consumed.add(receipt.id)
    return !receipt
  }))
  for (const message of pendingCliMessages(sessionId)) for (const id of consumed) message.baseline.add(id)
}

export function noteCodexSubmission(sessionId: string, id: string, turnId?: string | null) {
  const message = pendingCliMessages(sessionId).find(item => item.id === id)
  if (!message) return
  message.turnId = turnId
  message.uncertain = !turnId
}

export function forgetCliDelivery(sessionId: string) {
  deliveries.delete(sessionId)
  receipts.delete(sessionId)
}
