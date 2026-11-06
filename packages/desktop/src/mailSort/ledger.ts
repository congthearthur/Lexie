import { LEVELS, type Level } from './heuristics'

const DAY_MS = 86_400_000
/** Entries are forgotten after this long. */
export const MAIL_LEDGER_TTL_MS = 45 * DAY_MS
/** "Not now" quietens a message for this long. */
export const MAIL_NOT_NOW_MS = DAY_MS

interface Entry {
  readonly key: string
  readonly level: Level
  /** The owner was tapped on the shoulder for it (counts toward the daily limit). */
  readonly tapped: boolean
  readonly at: number
  readonly expiresAt: number
  readonly muteUntil?: number
  /** Tapped and not answered yet: it is offered again if Ultron restarts first. */
  readonly open?: boolean
}

export interface MailLedgerDeps {
  readonly load: () => string | undefined
  readonly save: (text: string) => void
  readonly now: () => number
  /** A one-way hash, so the file never holds a message id. */
  readonly hash: (text: string) => string
}

export interface MailLedger {
  /** Has this message been sorted already (also across restarts)? */
  has(id: string): boolean
  levelOf(id: string): Level | undefined
  record(id: string, level: Level, tapped: boolean): void
  /** Was it offered and left unanswered (so a restart offers it again)? */
  unanswered(id: string): boolean
  /** The owner dealt with the offer (a chip, Not now, or dismissing it). */
  answered(id: string): void
  muted(id: string): boolean
  notNow(id: string): void
  /** How many messages tapped the owner on the current local day. */
  tappedToday(): number
  /** Records made between hold and release are written to disk once, at the release (one check, one write). */
  hold(): void
  release(): void
}

const isEntry = (item: unknown): item is Entry =>
  typeof item === 'object' && item !== null && typeof (item as Entry).key === 'string' &&
  (LEVELS as readonly string[]).includes((item as Entry).level) && typeof (item as Entry).tapped === 'boolean' &&
  Number.isFinite((item as Entry).at) && Number.isFinite((item as Entry).expiresAt) &&
  ((item as Entry).muteUntil === undefined || Number.isFinite((item as Entry).muteUntil)) &&
  ((item as Entry).open === undefined || typeof (item as Entry).open === 'boolean')

function parse(text: string | undefined): Entry[] {
  if (text === undefined || text === '') return []
  try {
    const raw: unknown = JSON.parse(text)
    return Array.isArray(raw) ? raw.filter(isEntry) : []
  } catch {
    return []
  }
}

const sameLocalDay = (a: number, b: number): boolean => new Date(a).toDateString() === new Date(b).toDateString()

/** What was sorted, as hashed ids with a level and times only. Never a sender, subject, body or reason. */
export function createMailLedger(deps: MailLedgerDeps): MailLedger {
  let entries = parse(deps.load())
  let held = 0
  let dirty = false
  const live = (): Entry[] => entries.filter((item) => item.expiresAt > deps.now())
  const keyOf = (id: string): string => deps.hash(`mail|${id}`)
  const find = (id: string): Entry | undefined => live().find((item) => item.key === keyOf(id))
  const store = (next: Entry): void => {
    entries = [...live().filter((item) => item.key !== next.key), next]
    dirty = true
    if (held === 0) write()
  }
  const write = (): void => {
    dirty = false
    try {
      deps.save(JSON.stringify(entries))
    } catch (error) {
      console.error('[ultron] Could not save the mail memory', error instanceof Error ? error.name : 'unknown')
    }
  }

  return {
    has: (id) => find(id) !== undefined,
    levelOf: (id) => find(id)?.level,
    record(id, level, tapped) {
      const now = deps.now()
      const before = find(id)
      store({ key: keyOf(id), level, tapped: tapped || before?.tapped === true, at: tapped && before?.tapped !== true ? now : (before?.at ?? now), expiresAt: now + MAIL_LEDGER_TTL_MS, ...(tapped ? { open: true } : {}), ...(before?.muteUntil === undefined ? {} : { muteUntil: before.muteUntil }) })
    },
    unanswered: (id) => find(id)?.open === true,
    answered(id) {
      const before = find(id)
      if (before?.open !== true) return
      const { open: _open, ...rest } = before
      store(rest)
    },
    muted: (id) => (find(id)?.muteUntil ?? 0) > deps.now(),
    notNow(id) {
      const now = deps.now()
      const before = find(id) ?? { key: keyOf(id), level: 'priority' as const, tapped: true, at: now, expiresAt: now + MAIL_LEDGER_TTL_MS }
      const { open: _open, ...rest } = before as Entry
      store({ ...rest, muteUntil: now + MAIL_NOT_NOW_MS })
    },
    hold() {
      held += 1
    },
    release() {
      held = Math.max(0, held - 1)
      if (held === 0 && dirty) write()
    },
    tappedToday: () => live().filter((item) => item.tapped && sameLocalDay(item.at, deps.now())).length,
  }
}
