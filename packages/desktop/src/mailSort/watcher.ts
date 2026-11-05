import { MAX_INBOX_READ, type MailClient, type MailHeader } from '../connectors/mail/client'
import type { AuditEntry } from '../store/audit'
import { SORT_BODY_CHARS, type SortOutcome } from './classify'
import { quickSort } from './heuristics'
import type { MailLedger } from './ledger'
import type { MailSuggestionStore } from './store'
import type { SortedItem } from './types'

export const MAIL_CHECK_MS = 10 * 60_000
export const FIRST_LOOK_BACK_HOURS = 24
export const MAX_PRIORITY_PER_DAY = 5
/** A read starts a little before the last one ended, so nothing that arrived during it is missed (the ledger removes repeats). */
const OVERLAP_MINUTES = 5
const MAX_REMEMBERED_ITEMS = 500
const MINUTE_MS = 60_000
const HOUR_MS = 3_600_000

export interface MailWatcherDeps {
  readonly client: Pick<MailClient, 'status' | 'inbox' | 'message'>
  readonly ledger: MailLedger
  readonly store: MailSuggestionStore
  /** Sorts one email: the cheap checks, then one no-tools model call. Never throws. */
  readonly sort: (header: MailHeader, bodyStart: string) => Promise<SortOutcome>
  /** The monthly spending cap is reached: sorting waits. */
  readonly isOverCap: () => boolean
  /** False for a mail account the owner switched off: its mail is not read or sorted. */
  readonly isAccountOn?: (accountId: string) => boolean
  /** The switch is on and Ultron is not paused or asleep. Nothing is read otherwise. */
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
  /** Hands over what the next summary covers (newest first) and forgets it. */
  takeSummary(): readonly SortedItem[]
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
  let reading = false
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
        queue = [] // the rest wait for the summary
        return
      }
      const [next, ...rest] = queue
      queue = rest
      if (next === undefined || deps.ledger.muted(next.id)) continue
      deps.ledger.record(next.id, next.level, true)
      const entry = items.get(next.id)
      if (entry) entry.tapped = true
      deps.store.replaceAll([{ id: deps.newId(), item: next, createdAt: deps.now() }])
      return
    }
  }
  deps.store.subscribe(admit) // an answered suggestion makes room for the next one at once

  async function bodyStartOf(header: MailHeader): Promise<string> {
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
    const item: SortedItem = { id: header.id, level, kind, reason, fromName: header.fromName, fromAddress: header.fromAddress, subject: header.subject, account: header.account, failed: outcome.failed, date: header.date }
    deps.ledger.record(header.id, level, false)
    items.set(header.id, { item, tapped: false })
    for (const oldest of [...items.keys()].slice(0, Math.max(0, items.size - MAX_REMEMBERED_ITEMS))) items.delete(oldest)
    return item
  }

  async function read(): Promise<void> {
    if (!deps.isActive()) return
    const status = await deps.client.status()
    if (!status.ok || status.status !== 'granted' || !status.running) return
    const startedAt = deps.now()
    const sinceMs = lastCheck === undefined ? startedAt - FIRST_LOOK_BACK_HOURS * HOUR_MS : lastCheck - OVERLAP_MINUTES * MINUTE_MS
    const found = await deps.client.inbox({ since: localValue(sinceMs), limit: MAX_INBOX_READ })
    if (!found.ok) return
    const fresh = found.messages.filter((header) => (deps.isAccountOn?.(header.accountId) ?? true) && !deps.ledger.has(header.id)).sort((a, b) => a.date.localeCompare(b.date))
    const counts = emptyCounts()
    let costUsd = 0
    let sorted = 0
    let complete = true
    for (const header of fresh) {
      // stopped partway (paused, switched off, over the cap): what is left is read again next time
      if (!deps.isActive() || deps.isOverCap()) {
        complete = false
        break
      }
      const outcome = await sortOne(header)
      costUsd += outcome.costUsd
      sorted += 1
      counts[outcome.sorted.level] += 1
      if (outcome.failed) counts.failed += 1
      const item = remember(header, outcome)
      if (item.level === 'priority' && !outcome.failed) queue = [...queue, item]
    }
    if (complete) lastCheck = startedAt
    if (sorted > 0) deps.audit({ type: 'mailsort', id: deps.newId(), outcome: 'sorted', counts, ...(costUsd > 0 ? { costUsd } : {}) })
    admit()
  }

  const pendingSummary = (): readonly SortedItem[] => [...items.values()].filter((entry) => !entry.tapped).map((entry) => entry.item).reverse()

  async function readNow(): Promise<void> {
    if (reading) return
    reading = true
    try {
      await read()
    } catch (error) {
      console.error('[ultron] Mail watcher failed', error instanceof Error ? error.name : 'unknown')
    } finally {
      reading = false
    }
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
    },
    readNow,
    pendingSummary,
    takeSummary() {
      const taken = pendingSummary()
      for (const entry of taken) items.delete(entry.id)
      return taken
    },
  }
}
