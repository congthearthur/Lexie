import { MAX_JUNK_PER_CARD, type MailChat } from './chat'
import type { Level } from './heuristics'
import type { SummaryTap } from './summaryTap'
import type { SortedItem } from './types'

export const SUMMARY_LINES = 10
const SUBJECT_CHARS = 80
const GROUPS: readonly { readonly level: Level; readonly title: string }[] = [
  { level: 'priority', title: 'Priority' },
  { level: 'important', title: 'Important' },
  { level: 'not_urgent', title: 'Not urgent' },
]

const who = (item: SortedItem): string => (item.fromName.trim() === '' ? item.fromAddress : item.fromName.trim())
const cut = (text: string): string => (text.length > SUBJECT_CHARS ? `${text.slice(0, SUBJECT_CHARS - 1).trimEnd()}…` : text)
const tag = (item: SortedItem): string => (item.kind === 'other' ? '' : ` · ${item.kind}`)
const lineOf = (item: SortedItem): string => `• ${who(item)}: ${cut(item.subject.trim())}${tag(item)}${item.failed ? " (couldn't sort)" : ''}`

export interface Summary {
  readonly text: string
  /** The spam that was counted, for the Move to Junk card. */
  readonly spamIds: readonly string[]
}

/**
 * The mail since the last summary: priority that did not get its own tap, then important, then not urgent.
 * Spam is counted, not listed. Nothing to list (or only spam) means no message.
 */
export function buildSummary(items: readonly SortedItem[], label: string): Summary | undefined {
  const spamIds = items.filter((item) => item.level === 'spam').map((item) => item.id)
  const groups = GROUPS.map((group) => ({ ...group, items: items.filter((item) => item.level === group.level) })).filter((group) => group.items.length > 0)
  if (groups.length === 0) return undefined
  const counts = groups.map((group) => `${group.items.length} ${group.title.toLowerCase()}`).join(', ')
  const lines: string[] = [`${label} mail: ${counts}.`]
  let budget = SUMMARY_LINES
  for (const group of groups) {
    const shown = group.items.slice(0, budget)
    if (shown.length === 0) continue
    lines.push(group.title, ...shown.map(lineOf))
    budget -= shown.length
  }
  const more = groups.reduce((sum, group) => sum + group.items.length, 0) - SUMMARY_LINES
  if (more > 0) lines.push(`and ${more} more`)
  if (spamIds.length > 0) lines.push(spamIds.length > MAX_JUNK_PER_CARD ? `${spamIds.length} spam (I can move ${MAX_JUNK_PER_CARD} at once)` : `${spamIds.length} spam`)
  return { text: lines.join('\n'), spamIds }
}

export interface SummaryDeliveryDeps {
  /** The switch is on and Ultron is not paused or asleep. */
  readonly isActive: () => boolean
  /** Hands over the sorted mail not yet summarised and forgets it. */
  readonly take: () => readonly SortedItem[]
  readonly chat: Pick<MailChat, 'postSummary'>
  readonly tap: SummaryTap
  /** "Morning" or "Evening", from the slot key. */
  readonly label: (key: string) => string
}

export interface SummaryDelivery {
  /** True when the slot is used up (a summary was posted, or there was nothing to say); false when it cannot be shown now. */
  deliver(key: string): boolean
}

export function createSummaryDelivery(deps: SummaryDeliveryDeps): SummaryDelivery {
  return {
    deliver(key) {
      if (!deps.isActive()) return false
      const summary = buildSummary(deps.take(), deps.label(key))
      if (summary === undefined) return true
      deps.chat.postSummary(summary.text, summary.spamIds)
      deps.tap.raise()
      return true
    },
  }
}
