import type { Chip } from '../chat/thread'

export type ChannelId = 'notch' | 'whatsapp'

/** One message Lexie sends to the owner. `full` is for a place that stays on the Mac; `safe` holds counts and kinds only. */
export interface Outbound {
  readonly id: string
  readonly kind: 'recap' | 'alert' | 'draft' | 'note'
  readonly full: string
  readonly safe: string
  readonly chips: readonly Chip[]
  /** Spam a recap counted, for the Move to Junk chip (the notch only). */
  readonly spamIds?: readonly string[]
}

/** One message from the owner, by whatever door it came through. */
export interface Inbound {
  readonly channel: ChannelId
  readonly from: string
  readonly text: string
  /** Epoch milliseconds. */
  readonly at: number
}

/** What a channel does: say something to the owner, and tell us what the owner says back. */
export interface Channel {
  readonly id: ChannelId
  /** Able to carry a message right now (paired, switched on, reachable). */
  isReady(): boolean
  /** `full` or `safe` says which text the channel was given to show; a channel on this Mac may always show the full one. */
  deliver(message: Outbound, content: 'full' | 'safe'): Promise<boolean>
  /** Returns a function that stops listening. */
  onInbound(handler: (message: Inbound) => void): () => void
}

/** Where a kind of message goes. `auto` is WhatsApp when it is ready and the notch when it is not. */
export type Where = 'notch' | 'whatsapp' | 'both' | 'auto'
