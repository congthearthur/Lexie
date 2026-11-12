import type { Channel, Inbound, Outbound } from '../types'
import type { RelayClient, RelayItem } from './relayClient'

const WINDOW_MS = 24 * 3_600_000
const MIN_DELAY_MS = 500
const MAX_DELAY_MS = 60_000
const digits = (number: string): string => number.replace(/\D/g, '')

export interface WhatsAppChannelDeps {
  readonly relay: RelayClient
  /** The one number whose words count, or undefined while nothing is paired. */
  readonly ownerNumber: () => string | undefined
  readonly isEnabled: () => boolean
  /** Pre-approved template names for messages Lexie starts. */
  readonly templates: { readonly recap: string; readonly alert: string }
  /** Only a kind of failure, never text or a number. */
  readonly onError: (kind: 'poll' | 'send') => void
  /** The relay says this number has just paired. */
  readonly onPaired: (number: string) => void
  readonly now: () => number
  readonly setTimer?: (fn: () => void, ms: number) => unknown
  readonly clearTimer?: (handle: unknown) => void
}

export interface WhatsAppChannel extends Channel {
  /** One round with the relay. Exposed for the loop and for tests. */
  pollOnce(): Promise<void>
  startPolling(): void
  stop(): void
}

/** Template parameters may not hold line breaks, tabs or long runs of spaces. */
const forTemplate = (text: string): string => text.split(/\n+/).map((line) => line.trim()).filter(Boolean).join(' | ').replace(/ {2,}/g, ' ')

export function createWhatsAppChannel(deps: WhatsAppChannelDeps): WhatsAppChannel {
  const handlers = new Set<(message: Inbound) => void>()
  let reachable = false
  let lastFromOwner: number | undefined
  let timer: unknown
  let running = false
  let failures = 0
  const setTimer = deps.setTimer ?? ((fn, ms) => setTimeout(fn, ms))
  const clearTimer = deps.clearTimer ?? ((handle) => clearTimeout(handle as ReturnType<typeof setTimeout>))
  const isOwner = (from: string): boolean => {
    const owner = deps.ownerNumber()
    return owner !== undefined && digits(owner) === digits(from)
  }
  const isReady = (): boolean => deps.isEnabled() && deps.ownerNumber() !== undefined && reachable

  function handle(item: RelayItem): void {
    if (item.event === 'paired') return deps.onPaired(item.from)
    if (!isOwner(item.from)) return // the relay only forwards the paired number; this is the second lock
    lastFromOwner = item.at
    for (const handler of handlers) handler({ channel: 'whatsapp', from: item.from, text: item.text, at: item.at })
  }

  async function pollOnce(): Promise<void> {
    if (!deps.isEnabled()) return
    try {
      for (const item of await deps.relay.poll()) handle(item)
      reachable = true
      failures = 0
    } catch {
      reachable = false
      failures += 1
      deps.onError('poll')
    }
  }

  return {
    id: 'whatsapp',
    isReady,
    async deliver(message: Outbound, content) {
      const owner = deps.ownerNumber()
      if (!isReady() || owner === undefined) return false
      const text = content === 'full' ? message.full : message.safe
      const inWindow = lastFromOwner !== undefined && deps.now() - lastFromOwner < WINDOW_MS
      let ok = false
      if (inWindow) ok = await deps.relay.send(owner, text)
      else if (message.kind === 'recap' || message.kind === 'alert') {
        ok = await deps.relay.sendTemplate(owner, message.kind === 'recap' ? deps.templates.recap : deps.templates.alert, [forTemplate(text)])
      }
      if (!ok) deps.onError('send')
      return ok
    },
    onInbound(handler) {
      handlers.add(handler)
      return () => handlers.delete(handler)
    },
    pollOnce,
    startPolling() {
      if (running) return
      running = true
      const loop = (): void => {
        void pollOnce().finally(() => {
          if (!running) return
          const delay = failures === 0 ? MIN_DELAY_MS : Math.min(MAX_DELAY_MS, 3_000 * 2 ** Math.min(failures - 1, 5))
          timer = setTimer(loop, delay)
        })
      }
      loop()
    },
    stop() {
      running = false
      if (timer !== undefined) clearTimer(timer)
      timer = undefined
    },
  }
}
