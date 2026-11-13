import type { Kind, Level } from './heuristics'

/** One sorted email, in memory for the day only. Never written to disk. */
export interface SortedItem {
  /** The Mail id ("<account id>|<message id>"). */
  readonly id: string
  readonly level: Level
  readonly kind: Kind
  readonly reason: string
  readonly fromName: string
  readonly fromAddress: string
  readonly subject: string
  readonly account: string
  /** The model could not sort it: counted as not urgent. */
  readonly failed: boolean
  /** Received on, local `YYYY-MM-DDTHH:mm`. */
  readonly date: string
  /** From the mail's own headers: a bulk sender, and an answered flag. Carried so the open list can leave such mail out. */
  readonly bulk?: boolean
  readonly replied?: boolean
}

export interface MailSuggestion {
  readonly id: string
  readonly item: SortedItem
  /** Epoch milliseconds. */
  readonly createdAt: number
}
