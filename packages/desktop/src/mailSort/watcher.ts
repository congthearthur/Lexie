import { MAX_INBOX_READ, type MailClient, type MailHeader } from '../connectors/mail/client'
import type { AuditEntry } from '../store/audit'
import { SORT_BODY_CHARS, type SortOutcome } from './classify'
import { quickSort } from './heuristics'
import type { MailLedger } from './ledger'
import type { MailSuggestionStore } from './store'
import type { SortedItem } from './types'

export const MAIL_CHECK_MS = 5 * 60_000
export const FIRST_LOOK_BACK_HOURS = 24
export const MAX_PRIORITY_PER_DAY = 5
/** A read starts a little before the last one ended, so nothing that arrived during it is missed (the ledger removes repeats). */
const OVERLAP_MINUTES = 5
const MAX_REMEMBERED_ITEMS = 500
/** A busy stretch is read in windows: each starts as the whole span and halves while Mail has more than one read can return. */
const MIN_WINDOW_MS = 15 * 60_000
const MAX_WINDOWS_PER_CHECK = 24
/** Windows overlap by this much, so a message on a boundary is never missed (the ledger removes repeats). */
const WINDOW_OVERLAP_MS = 60_000
const MINUTE_MS = 60_000
const HOUR_MS = 3_600_000

export interface MailWatcherDeps {
  readonly client: Pick<MailClient, 'status' | 'inbox' | 'message' | 'accounts'>
  readonly ledger: MailLedger
  readonly store: MailSuggestionStore
  /** Sorts one email: the cheap checks, then one no-tools model call. Never throws. */
  readonly sort: (header: MailHeader, bodyStart: string) => Promise<SortOutcome>
  /** The monthly spending cap is reached: sorting waits. */
  readonly isOverCap: () => boolean
  /** Called once when the monthly cap first stops the sorter (and again only after it has been lifted). */
  readonly onCapped?: () => void
  /** False for a mail account the owner switched off: its mail is not read or sorted. */
  readonly isAccountOn?: (accountId: string) => boolean
  /** A priority mail has just been put in front of the owner (the notch shows it; other doors can say it too). */
  readonly onAlert?: (item: SortedItem) => void
  /** Called with the mail sorted in one check, once the check has read what it could. */
  readonly onSorted?: (items: readonly SortedItem[]) => void
  /** Runs after each check that reached Mail (the open list refreshes there). A failure is logged, never thrown. */
  readonly afterLook?: () => Promise<void>
  /** The switch is on and Lexie is not paused or asleep. Nothing is read otherwise. */
  readonly isActive: () => boolean
  readonly audit: (entry: AuditEntry) => void
  readonly now: () => number
  readonly newId: () => string
  readonly setTimer: (fn: () => void, ms: number) => unknown
  readonly clearTimer: (handle: unknown) => void
}

export interface MailWatcher {
  start(): void
  stop(): void
  /** One look at the inbox: sorts what is new. Never throws. */
  readNow(): Promise<void>
  /** Sorted today and not shown to the owner as a suggestion: what the next summary covers. Newest first. */
  pendingSummary(): readonly SortedItem[]
  /** A complete read has finished recently, so a summary now covers what has arrived. */
  caughtUp(): boolean
  /** Hands over what the next summary covers (newest first) and forgets it. */
  takeSummary(): readonly SortedItem[]
  /** Forgets exactly these items: they have been summarised. */
  forgetSummary(ids: readonly string[]): void
}

const two = (n: number): string => String(n).padStart(2, '0')
function localValue(ms: number): string {
  const d = new Date(ms)
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}T${two(d.getHours())}:${two(d.getMinutes())}`
}

interface Counts { priority: number; important: number; not_urgent: number; spam: number; failed: number }
const emptyCounts = (): Counts => ({ priority: 0, important: 0, not_urgent: 0, spam: 0, failed: 0 })

export function createMailWatcher(deps: MailWatcherDeps): MailWatcher {
  let timer: unknown
  let inflight: Promise<void> | undefined
  /** The macOS prompt has been asked for since the switch was last turned on. */
  let asked = false
  let capSaid = false
  /** Epoch ms of the last read that covered everything. */
  let lastCheck: number | undefined
  /** Priority mail waiting its turn. Only one suggestion at a time is ever in the store. */
  let queue: readonly SortedItem[] = []
  /** Everything sorted and not yet summarised, newest last. Memory only. */
  const items = new Map<string, { readonly item: SortedItem; tapped: boolean }>()

  function admit(): void {
    if (deps.store.shown() !== undefined || !deps.isActive()) return
    while (queue.length > 0) {
      if (deps.ledger.tappedToday() >= MAX_PRIORITY_PER_DAY) {
        for (const left of queue) deps.ledger.record(left.id, left.level, false) // the rest wait for the summary
        queue = []
        return
      }
      const [next, ...rest] = queue
      queue = rest
      if (next === undefined) continue
      if (deps.ledger.muted(next.id)) {
        deps.ledger.record(next.id, next.level, false)
        continue
      }
      deps.ledger.record(next.id, next.level, true)
      const entry = items.get(next.id)
      if (entry) entry.tapped = true
      deps.store.replaceAll([{ id: deps.newId(), item: next, createdAt: deps.now() }])
      try {
        deps.onAlert?.(next)
      } catch (error) {
        console.error('[ultron] Alert hook failed', error instanceof Error ? error.name : 'unknown')
      }
      return
    }
  }
  /** The offer on screen; once it leaves the store the owner has dealt with it. */
  let shownId: string | undefined
  deps.store.subscribe(() => {
    const gone = shownId
    if (gone !== undefined && !deps.store.list().some((s) => s.item.id === gone)) deps.ledger.answered(gone)
    admit() // an answered suggestion makes room for the next one at once
    shownId = deps.store.shown()?.item.id
  })

  async function bodyStartOf(header: MailHeader): Promise<string> {
    if (header.lead !== undefined) return header.lead.slice(0, SORT_BODY_CHARS)
    const full = await deps.client.message(header.id)
    return (full.ok ? full.message.body : header.snippet).slice(0, SORT_BODY_CHARS)
  }

  async function sortOne(header: MailHeader): Promise<SortOutcome> {
    const quick = quickSort(header)
    if (quick !== undefined) return { sorted: quick, costUsd: 0, failed: false }
    return deps.sort(header, await bodyStartOf(header))
  }

  function remember(header: MailHeader, outcome: SortOutcome): SortedItem {
    const { level, kind, reason } = outcome.sorted
    const item: SortedItem = { id: header.id, level, kind, reason, fromName: header.fromName, fromAddress: header.fromAddress, subject: header.subject, account: header.account, failed: outcome.failed, date: header.date, bulk: header.bulk, replied: header.replied }
    // a priority mail that will get its tap is remembered when it is tapped (or turned into summary), not before:
    // if Lexie quits while it waits, it is sorted again and shown after the restart instead of being lost
    if (!(level === 'priority' && !outcome.failed)) deps.ledger.record(header.id, level, false)
    items.set(header.id, { item, tapped: false })
    for (const oldest of [...items.keys()].slice(0, Math.max(0, items.size - MAX_REMEMBERED_ITEMS))) items.delete(oldest)
    return item
  }

  async function read(): Promise<void> {
    deps.ledger.hold()
    try {
      await look()
    } finally {
      deps.ledger.release()
    }
  }

  async function look(): Promise<void> {
    if (!deps.isActive()) return
    const status = await deps.client.status()
    if (status.ok && status.running && status.status === 'not-determined' && !asked) {
      // only a command that touches Mail makes macOS show its prompt; the status check never does
      asked = true
      await deps.client.accounts()
      return
    }
    if (!status.ok || status.status !== 'granted' || !status.running) return
    if (!deps.isOverCap()) capSaid = false
    const startedAt = deps.now()
    const sinceMs = lastCheck === undefined ? startedAt - FIRST_LOOK_BACK_HOURS * HOUR_MS : lastCheck - OVERLAP_MINUTES * MINUTE_MS
    const counts = emptyCounts()
    let costUsd = 0
    let sorted = 0
    let complete = true
    const sortedNow: SortedItem[] = []
    let from = sinceMs
    let reachedEnd = false
    let step = Math.max(startedAt - sinceMs, MIN_WINDOW_MS)
    for (let windows = 0; from < startedAt && windows < MAX_WINDOWS_PER_CHECK; windows++) {
      const to = Math.min(from + step, startedAt)
      const found = await deps.client.inbox({
        since: localValue(from),
        ...(to >= startedAt ? {} : { before: localValue(to) }),
        limit: MAX_INBOX_READ,
      })
      if (!found.ok) {
        complete = false
        break
      }
      if (found.truncated && step > MIN_WINDOW_MS) {
        step = Math.max(Math.floor(step / 2), MIN_WINDOW_MS) // more mail than one read shows: read less at a time
        windows -= 1
        continue
      }
      const fresh = found.messages.filter((header) => (deps.isAccountOn?.(header.accountId) ?? true) && (!deps.ledger.has(header.id) || deps.ledger.unanswered(header.id)) && !items.has(header.id)).sort((a, b) => a.date.localeCompare(b.date))
      for (const header of fresh) {
        // stopped partway (paused, switched off, over the cap): what is left is read again next time
        if (!deps.isActive() || deps.isOverCap()) {
          if (deps.isActive() && !capSaid) {
            capSaid = true
            deps.onCapped?.()
          }
          complete = false
          break
        }
        const outcome = await sortOne(header)
        costUsd += outcome.costUsd
        sorted += 1
        counts[outcome.sorted.level] += 1
        if (outcome.failed) counts.failed += 1
        const item = remember(header, outcome)
        sortedNow.push(item)
        if (item.level === 'priority' && !outcome.failed) queue = [...queue, item]
      }
      if (!complete) break
      if (to >= startedAt) {
        reachedEnd = true
        break
      }
      from = to - WINDOW_OVERLAP_MS
    }
    // ran out of windows before the end: the last check is not moved, so the next one carries on from the same place
    if (!reachedEnd) complete = false
    if (complete) lastCheck = startedAt
    if (sorted > 0) deps.audit({ type: 'mailsort', id: deps.newId(), outcome: 'sorted', counts, ...(costUsd > 0 ? { costUsd } : {}) })
    if (sortedNow.length > 0) deps.onSorted?.(sortedNow)
    admit()
    try {
      await deps.afterLook?.()
    } catch (error) {
      console.error('[ultron] After-check step failed', error instanceof Error ? error.name : 'unknown')
    }
  }

  /** Not shown as a suggestion and not waiting for its turn as one (that one will tap, so it is not also summarised). */
  const pendingSummary = (): readonly SortedItem[] => {
    const waiting = new Set([...queue.map((item) => item.id), ...(deps.store.shown() ? [deps.store.shown()!.item.id] : [])])
    return [...items.values()].filter((entry) => !entry.tapped && !waiting.has(entry.item.id)).map((entry) => entry.item).reverse()
  }

  function readNow(): Promise<void> {
    // a look already under way is waited for, not skipped: a summary that asks for a fresh read gets it
    if (inflight) return inflight
    inflight = read()
      .catch((error: unknown) => {
        console.error('[ultron] Mail watcher failed', error instanceof Error ? error.name : 'unknown')
      })
      .finally(() => {
        inflight = undefined
      })
    return inflight
  }

  return {
    start() {
      if (timer !== undefined) return
      void readNow()
      timer = deps.setTimer(() => void readNow(), MAIL_CHECK_MS)
    },
    stop() {
      if (timer !== undefined) deps.clearTimer(timer)
      timer = undefined
      asked = false
    },
    readNow,
    caughtUp: () => lastCheck !== undefined && deps.now() - lastCheck <= 2 * MAIL_CHECK_MS,
    pendingSummary,
    forgetSummary(ids) {
      for (const id of ids) items.delete(id)
    },
    takeSummary() {
      const taken = pendingSummary()
      for (const entry of taken) items.delete(entry.id)
      return taken
    },
  }
}
