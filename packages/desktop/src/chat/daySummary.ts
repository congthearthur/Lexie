import { dayKey } from './thread'

export interface DayEntry {
  /** Epoch milliseconds. */
  readonly at: number
  readonly text: string
}

export interface DaySummary {
  readonly entries: readonly DayEntry[]
  readonly spentUsd: number
}

export const MAX_DAY_ENTRIES = 30

const SUGGESTED = { summary: 'a summary', reply: 'a reply', explain: 'an explanation' } as const
const ACTION = {
  send: { base: 'send', past: 'Sent' },
  write: { base: 'save', past: 'Saved' },
  delete: { base: 'delete', past: 'Deleted' },
  pay: { base: 'pay', past: 'Paid' },
} as const

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

function approvalText(record: Record<string, unknown>): string | undefined {
  const verb = (ACTION as Record<string, { base: string; past: string }>)[String(record.kind)] ?? { base: 'do', past: 'Did' }
  if (record.outcome === 'denied') return 'You said not now'
  if (record.result === 'failed') return `Tried to ${verb.base} something you approved, but it failed`
  if (record.outcome === 'edited_then_approved') return `${verb.past} something after your edits`
  if (record.outcome === 'approved') return `${verb.past} something you approved`
  return undefined
}

function sortedText(counts: unknown): string | undefined {
  if (!isRecord(counts)) return undefined
  const total = ['priority', 'important', 'not_urgent', 'spam'].reduce((sum, key) => sum + (typeof counts[key] === 'number' ? (counts[key] as number) : 0), 0)
  return total > 0 ? `Sorted ${total} email${total === 1 ? '' : 's'}` : undefined
}

function entryText(record: Record<string, unknown>): string | undefined {
  switch (record.type) {
    case 'awareness': {
      const kind = SUGGESTED[record.kind as keyof typeof SUGGESTED]
      return record.outcome === 'suggested' && kind ? `Suggested ${kind}` : undefined
    }
    case 'ask':
      // rewriting a draft, or a later round of one request, is not a question of its own; its cost still counts
      if (record.purpose === 'revise' || record.purpose === 'tool') return undefined
      if (record.outcome === 'done') return 'Answered a question'
      return record.outcome === 'blocked' ? 'Stopped by the spending cap' : undefined
    case 'approval':
      return approvalText(record)
    case 'calsuggest':
      return record.outcome === 'shown' ? 'Suggested a reminder' : undefined
    case 'mailsort':
      return record.outcome === 'sorted' ? sortedText(record.counts) : undefined
    default:
      return undefined
  }
}

/**
 * Today's activity from the audit lines: kinds, outcomes, times and costs only. Lines are read
 * through a whitelist, so nothing else that might be on one can ever reach the screen.
 */
export function summariseDay(lines: readonly string[], now: number): DaySummary {
  const today = dayKey(now)
  const entries: DayEntry[] = []
  let spentUsd = 0
  for (const raw of lines) {
    let record: unknown
    try {
      record = JSON.parse(raw)
    } catch {
      continue
    }
    if (!isRecord(record) || typeof record.ts !== 'string') continue
    const at = Date.parse(record.ts)
    if (Number.isNaN(at) || dayKey(at) !== today) continue
    if (typeof record.costUsd === 'number' && (record.type === 'ask' || record.type === 'awareness' || record.type === 'mailsort')) spentUsd += record.costUsd
    const text = entryText(record)
    if (text !== undefined) entries.push({ at, text })
  }
  entries.sort((a, b) => b.at - a.at)
  return { entries: entries.slice(0, MAX_DAY_ENTRIES), spentUsd }
}

/** What the Home view gets: today's summary and when the user's pause ends. An unreadable audit file is an empty day, never a crash. */
export function buildDayReply(
  readLines: () => readonly string[],
  now: number,
  pausedUntil: number | undefined,
): DaySummary & { readonly pausedUntil: number | null } {
  try {
    return { ...summariseDay(readLines(), now), pausedUntil: pausedUntil ?? null }
  } catch (error) {
    console.error('[ultron] Could not read the audit file', error instanceof Error ? error.name : 'unknown')
    return { entries: [], spentUsd: 0, pausedUntil: pausedUntil ?? null }
  }
}
