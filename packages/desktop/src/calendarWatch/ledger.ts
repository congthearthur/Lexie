import type { Candidate, RuleName } from './rules'

export type Outcome = 'shown' | 'accepted' | 'not_now' | 'expired'

const DAY_MS = 86_400_000
/** Records are forgotten after this long. */
export const LEDGER_TTL_MS = 45 * DAY_MS
/** "Not now" quietens a suggestion for this long. */
export const NOT_NOW_MS = DAY_MS

interface Record_ {
  readonly key: string
  readonly rule: RuleName
  readonly outcome: Outcome
  readonly at: number
  readonly expiresAt: number
}

export interface LedgerDeps {
  readonly load: () => string | undefined
  readonly save: (text: string) => void
  readonly now: () => number
  /** A one-way hash, so the file never holds an event id. */
  readonly hash: (text: string) => string
}

export interface Ledger {
  /** A hash of this event's id, the rule and the event's start: a move is new, a rename is not. */
  key(candidate: Candidate): string
  wasOffered(candidate: Candidate): boolean
  record(candidate: Candidate, outcome: Outcome): void
  /** How many suggestions were shown (or answered) on the current local day. */
  shownToday(): number
  /** When a "Not now" on this suggestion ends, or undefined if it is not muted. */
  mutedUntil(candidate: Candidate): number | undefined
}

const OUTCOMES: ReadonlySet<string> = new Set(['shown', 'accepted', 'not_now', 'expired'])
const RULES: ReadonlySet<string> = new Set(['halfway', 'day_before', 'follow_up'])

function parse(text: string | undefined): Record_[] {
  if (text === undefined || text === '') return []
  try {
    const raw: unknown = JSON.parse(text)
    if (!Array.isArray(raw)) return []
    return raw.filter(
      (item): item is Record_ =>
        typeof item === 'object' && item !== null && typeof item.key === 'string' && RULES.has(item.rule) &&
        OUTCOMES.has(item.outcome) && Number.isFinite(item.at) && Number.isFinite(item.expiresAt),
    )
  } catch {
    return []
  }
}

const sameLocalDay = (a: number, b: number): boolean => new Date(a).toDateString() === new Date(b).toDateString()

export function createLedger(deps: LedgerDeps): Ledger {
  let records = parse(deps.load())
  const live = (): Record_[] => records.filter((item) => item.expiresAt > deps.now())
  const key = (c: Candidate): string => deps.hash(`${c.eventId}|${c.rule}|${c.eventStart}`)

  return {
    key,
    // a "Not now" is a mute (see mutedUntil), not a settled offer: it may come back after a day
    wasOffered: (candidate) => live().some((item) => item.key === key(candidate) && item.outcome !== 'not_now'),
    record(candidate, outcome) {
      const now = deps.now()
      const k = key(candidate)
      // an answer already given is never downgraded to "expired"
      if (outcome === 'expired' && live().some((item) => item.key === k && (item.outcome === 'accepted' || item.outcome === 'not_now'))) return
      records = [...live().filter((item) => item.key !== k), { key: k, rule: candidate.rule, outcome, at: now, expiresAt: now + LEDGER_TTL_MS }]
      try {
        deps.save(JSON.stringify(records))
      } catch (error) {
        console.error('[ultron] Could not save the calendar suggestions memory', error instanceof Error ? error.name : 'unknown')
      }
    },
    // shown, accepted and not-now all count: answering a suggestion must not hand the day's allowance back
    shownToday: () => live().filter((item) => item.outcome !== 'expired' && sameLocalDay(item.at, deps.now())).length,
    mutedUntil(candidate) {
      const found = live().find((item) => item.key === key(candidate) && item.outcome === 'not_now')
      const until = found === undefined ? undefined : found.at + NOT_NOW_MS
      return until !== undefined && until > deps.now() ? until : undefined
    },
  }
}
