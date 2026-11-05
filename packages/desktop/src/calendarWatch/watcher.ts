import { MAX_EVENTS, type CalendarClient, type CalendarEvent } from '../connectors/calendar/client'
import { addMinutesLocal, minutesBetween } from '../connectors/dates'
import type { Ledger } from './ledger'
import { candidatesFor, type Candidate } from './rules'
import type { CalendarSuggestionStore } from './store'

export const WATCH_INTERVAL_MS = 15 * 60_000
export const MAX_PER_DAY = 3
export const WINDOW_DAYS = 30
/** One read returns at most 30 events, so the window is read in slices to keep a busy week from hiding an exam. */
export const SLICE_DAYS = 7
/** The window starts this far back so an event that just ended can still get its follow-up. */
const LOOK_BACK_DAYS = 1
const MINUTES_PER_DAY = 1440

export interface WatcherDeps {
  readonly client: Pick<CalendarClient, 'status' | 'calendars' | 'events'>
  readonly ledger: Ledger
  readonly store: CalendarSuggestionStore
  /** The switch is on, Ultron is not paused or asleep. Nothing is read otherwise. */
  readonly isActive: () => boolean
  readonly now: () => number
  readonly newId: () => string
  readonly setTimer: (fn: () => void, ms: number) => unknown
  readonly clearTimer: (handle: unknown) => void
}

export interface Watcher {
  start(): void
  stop(): void
  /** One read of the calendar, applying the rules. Never throws. */
  readNow(): Promise<void>
  /** What is queued behind the waiting suggestion, soonest event first (for tests and diagnostics). */
  pending(): readonly Candidate[]
}

const two = (n: number): string => String(n).padStart(2, '0')
function localValue(ms: number): string {
  const d = new Date(ms)
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}T${two(d.getHours())}:${two(d.getMinutes())}`
}

interface Collected {
  readonly events: CalendarEvent[]
  complete: boolean
}

/** Reads one slice. A slice that comes back full (the helper caps a call at 30) is split until nothing is cut. */
async function readSlice(deps: WatcherDeps, calendarId: string, from: string, to: string, out: Collected): Promise<void> {
  const result = await deps.client.events({ from, to, calendarId })
  if (!result.ok) {
    out.complete = false
    return
  }
  const full = result.events.length >= MAX_EVENTS
  const span = minutesBetween(from, to) ?? 0
  if (full && span > MINUTES_PER_DAY) {
    const middle = addMinutesLocal(from, Math.floor(span / 2))
    if (middle !== undefined && middle > from && middle < to) {
      await readSlice(deps, calendarId, from, middle, out)
      await readSlice(deps, calendarId, middle, to, out)
      return
    }
  }
  if (full) out.complete = false // a single day that is still full: some events are out of sight
  out.events.push(...result.events)
}

async function readEvents(deps: WatcherDeps, calendarIds: readonly string[], nowLocal: string): Promise<Collected> {
  const out: Collected = { events: [], complete: true }
  const start = addMinutesLocal(nowLocal, -LOOK_BACK_DAYS * MINUTES_PER_DAY)
  const stop = addMinutesLocal(nowLocal, WINDOW_DAYS * MINUTES_PER_DAY)
  if (start === undefined || stop === undefined) return { events: [], complete: false }
  for (const calendarId of calendarIds) {
    for (let from = start; from < stop; ) {
      const next = addMinutesLocal(from, SLICE_DAYS * MINUTES_PER_DAY) ?? stop
      const to = next < stop ? next : stop
      await readSlice(deps, calendarId, from, to, out)
      from = to
    }
  }
  return out
}

const byEventThenDue = (a: Candidate, b: Candidate): number =>
  a.eventStart.localeCompare(b.eventStart) || a.dueLocal.localeCompare(b.dueLocal)

export function createWatcher(deps: WatcherDeps): Watcher {
  let timer: unknown
  let reading = false
  /** Suggestions waiting their turn. Only one at a time is ever put in the store, and only when the day's allowance has room. */
  let queue: readonly Candidate[] = []

  const isFresh = (candidate: Candidate): boolean => !deps.ledger.wasOffered(candidate) && deps.ledger.mutedUntil(candidate) === undefined

  /** Puts the next suggestion in the store if none is waiting, Ultron is active and today's allowance is not used up. */
  function admit(): void {
    if (deps.store.shown() !== undefined || !deps.isActive()) return
    while (queue.length > 0 && deps.ledger.shownToday() < MAX_PER_DAY) {
      const [next, ...rest] = queue
      queue = rest
      if (next === undefined || !isFresh(next)) continue
      deps.ledger.record(next, 'shown')
      deps.store.replaceAll([{ id: deps.newId(), candidate: next, createdAt: deps.now() }])
      return
    }
  }
  deps.store.subscribe(admit) // an answered suggestion makes room for the next one at once

  async function read(): Promise<void> {
    // not active (off, paused, a locked or sleeping Mac) or no access: leave everything as it is; nothing is read
    if (!deps.isActive()) return
    const status = await deps.client.status()
    if (!status.ok || status.status !== 'granted') return
    const calendars = await deps.client.calendars()
    if (!calendars.ok) return
    const writable = calendars.calendars.filter((c) => c.writable).map((c) => c.id)
    const { events, complete } = await readEvents(deps, writable, localValue(deps.now()))

    // one candidate per key, however many slices returned the same event
    const fresh = new Map<string, Candidate>()
    for (const event of events) {
      for (const candidate of candidatesFor(event, localValue(deps.now()))) fresh.set(deps.ledger.key(candidate), candidate)
    }
    const waiting = deps.store.shown()
    const waitingKey = waiting === undefined ? undefined : deps.ledger.key(waiting.candidate)
    queue = [...fresh.entries()]
      .filter(([key, candidate]) => key !== waitingKey && isFresh(candidate))
      .map(([, candidate]) => candidate)
      .sort(byEventThenDue)
    // the waiting one goes only when a complete read proves its event moved, went or its time passed
    if (waiting !== undefined && waitingKey !== undefined && complete && !fresh.has(waitingKey)) deps.store.remove(waiting.id)
    admit()
  }

  async function readNow(): Promise<void> {
    if (reading) return
    reading = true
    try {
      await read()
    } catch (error) {
      console.error('[ultron] Calendar watcher failed', error instanceof Error ? error.name : 'unknown')
    } finally {
      reading = false
    }
  }

  return {
    start() {
      if (timer !== undefined) return
      void readNow()
      timer = deps.setTimer(() => void readNow(), WATCH_INTERVAL_MS)
    },
    stop() {
      if (timer !== undefined) deps.clearTimer(timer)
      timer = undefined
    },
    readNow,
    pending: () => queue,
  }
}
