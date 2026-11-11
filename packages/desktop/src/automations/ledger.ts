const DAY_MS = 86_400_000
/** Entries are forgotten after this long. */
export const AUTOMATION_LEDGER_TTL_MS = 45 * DAY_MS
/** "Not now" quietens an item for this long. */
export const AUTOMATION_NOT_NOW_MS = DAY_MS

interface Entry {
  readonly key: string
  readonly ruleKey: string
  /** The owner was tapped on the shoulder for it (counts toward the daily limit). */
  readonly tapped: boolean
  readonly at: number
  readonly expiresAt: number
  readonly muteUntil?: number
}

export interface AutomationLedgerDeps {
  readonly load: () => string | undefined
  readonly save: (text: string) => void
  readonly now: () => number
  /** A one-way hash, so the file never holds a rule id or an item key (which can be a path or a message id). */
  readonly hash: (text: string) => string
}

export interface AutomationLedger {
  /** Has this rule already dealt with this item (also across restarts)? */
  handled(ruleId: string, itemKey: string): boolean
  record(ruleId: string, itemKey: string, tapped: boolean): void
  muted(ruleId: string, itemKey: string): boolean
  notNow(ruleId: string, itemKey: string): void
  /** How many items tapped the owner on the current local day, across all rules. */
  tappedToday(): number
  /** How many items one rule dealt with on the current local day. */
  ranToday(ruleId: string): number
  /** Records made between hold and release are written to disk once, at the release. */
  hold(): void
  release(): void
}

const isEntry = (item: unknown): item is Entry =>
  typeof item === 'object' && item !== null && typeof (item as Entry).key === 'string' && typeof (item as Entry).ruleKey === 'string' &&
  typeof (item as Entry).tapped === 'boolean' && Number.isFinite((item as Entry).at) && Number.isFinite((item as Entry).expiresAt) &&
  ((item as Entry).muteUntil === undefined || Number.isFinite((item as Entry).muteUntil))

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

/** What the rules dealt with, as hashed keys with flags and times only. Never a rule id, item key, title or path. */
export function createAutomationLedger(deps: AutomationLedgerDeps): AutomationLedger {
  let entries = parse(deps.load())
  let held = 0
  let dirty = false
  const live = (): Entry[] => entries.filter((item) => item.expiresAt > deps.now())
  const keyOf = (ruleId: string, itemKey: string): string => deps.hash(`automation|${ruleId}|${itemKey}`)
  const ruleKeyOf = (ruleId: string): string => deps.hash(`automation-rule|${ruleId}`)
  const find = (ruleId: string, itemKey: string): Entry | undefined => live().find((item) => item.key === keyOf(ruleId, itemKey))
  const write = (): void => {
    dirty = false
    try {
      deps.save(JSON.stringify(entries))
    } catch (error) {
      console.error('[ultron] Could not save the automation memory', error instanceof Error ? error.name : 'unknown')
    }
  }
  const store = (next: Entry): void => {
    entries = [...live().filter((item) => item.key !== next.key), next]
    dirty = true
    if (held === 0) write()
  }

  return {
    handled: (ruleId, itemKey) => find(ruleId, itemKey) !== undefined,
    record(ruleId, itemKey, tapped) {
      const now = deps.now()
      const before = find(ruleId, itemKey)
      store({
        key: keyOf(ruleId, itemKey),
        ruleKey: ruleKeyOf(ruleId),
        tapped: tapped || before?.tapped === true,
        at: tapped && before?.tapped !== true ? now : (before?.at ?? now),
        expiresAt: now + AUTOMATION_LEDGER_TTL_MS,
        ...(before?.muteUntil === undefined ? {} : { muteUntil: before.muteUntil }),
      })
    },
    muted: (ruleId, itemKey) => (find(ruleId, itemKey)?.muteUntil ?? 0) > deps.now(),
    notNow(ruleId, itemKey) {
      const now = deps.now()
      const before = find(ruleId, itemKey) ?? { key: keyOf(ruleId, itemKey), ruleKey: ruleKeyOf(ruleId), tapped: true, at: now, expiresAt: now + AUTOMATION_LEDGER_TTL_MS }
      store({ ...before, muteUntil: now + AUTOMATION_NOT_NOW_MS })
    },
    tappedToday: () => live().filter((item) => item.tapped && sameLocalDay(item.at, deps.now())).length,
    ranToday: (ruleId) => live().filter((item) => item.ruleKey === ruleKeyOf(ruleId) && sameLocalDay(item.at, deps.now())).length,
    hold() {
      held += 1
    },
    release() {
      held = Math.max(0, held - 1)
      if (held === 0 && dirty) write()
    },
  }
}
