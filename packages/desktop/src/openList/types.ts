import type { Kind } from '../mailSort/heuristics'

/**
 * One thread that waits: on the owner (`me`) or on someone else (`them`). Titles are kept on this Mac so the lists
 * make sense; there is never a body or a reference number here (a sender with no name is listed by address).
 */
export interface OpenItem {
  /** A hash of the thread (see `threadKey`), so the same thread is never listed twice. */
  readonly key: string
  readonly side: 'me' | 'them'
  /** The name shown for the person, kept short. */
  readonly who: string
  readonly subject: string
  readonly kind: Kind
  /** The Mail id of the message that started the wait, for "read it" and "reply". */
  readonly messageId: string
  /** Epoch milliseconds when the wait began. */
  readonly since: number
  readonly nudgedAt?: number
  readonly mutedUntil?: number
  readonly doneAt?: number
}
