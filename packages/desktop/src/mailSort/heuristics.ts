import type { MailHeader } from '../connectors/mail/client'

export type Level = 'priority' | 'important' | 'not_urgent' | 'spam'
export type Kind = 'client' | 'court' | 'lawyer' | 'admin' | 'noise' | 'other'

export interface Sorted {
  readonly level: Level
  readonly kind: Kind
  /** One plain line for "Why?". Never repeats the sender or the subject. */
  readonly reason: string
}

export const LEVELS: readonly Level[] = ['priority', 'important', 'not_urgent', 'spam']
export const KINDS: readonly Kind[] = ['client', 'court', 'lawyer', 'admin', 'noise', 'other']

/**
 * The checks that need no model. Mail's own junk verdict is kept, but a message the owner has already
 * answered is settled and never counts as spam. Everything else is left to the model.
 */
export function quickSort(header: MailHeader): Sorted | undefined {
  if (header.replied) return { level: 'not_urgent', kind: 'other', reason: 'You already replied to this one' }
  if (header.junk) return { level: 'spam', kind: 'other', reason: 'Mail marked this as junk' }
  return undefined
}

/** Bulk mail (an unsubscribe link, Precedence: bulk) can matter, but it is never a reason to tap the owner. */
export function capForBulk(header: MailHeader, sorted: Sorted): Sorted {
  return header.bulk && sorted.level === 'priority' ? { ...sorted, level: 'important' } : sorted
}
