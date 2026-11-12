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
