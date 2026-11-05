import type { CalendarClient, CalendarEvent } from '../connectors/calendar/client'
import { addMinutesLocal } from '../connectors/dates'
import type { Ledger } from './ledger'
import { candidatesFor, type Candidate } from './rules'
import type { CalendarSuggestion, CalendarSuggestionStore } from './store'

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
}

const two = (n: number): string => String(n).padStart(2, '0')
function localValue(ms: number): string {
  const d = new Date(ms)
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}T${two(d.getHours())}:${two(d.getMinutes())}`
}

async function readEvents(deps: WatcherDeps, calendarIds: readonly string[], nowLocal: string): Promise<{ events: CalendarEvent[]; complete: boolean }> {
  const events: CalendarEvent[] = []
  let complete = true
  const start = addMinutesLocal(nowLocal, -LOOK_BACK_DAYS * MINUTES_PER_DAY)
  const stop = addMinutesLocal(nowLocal, WINDOW_DAYS * MINUTES_PER_DAY)
  if (start === undefined || stop === undefined) return { events, complete: false }
  for (const calendarId of calendarIds) {
    for (let from = start; from < stop; ) {
      const next = addMinutesLocal(from, SLICE_DAYS * MINUTES_PER_DAY) ?? stop
      const to = next < stop ? next : stop
      const result = await deps.client.events({ from, to, calendarId })
      if (result.ok) events.push(...result.events)
      else complete = false
      from = to
    }
  }
  return { events, complete }
}

export function createWatcher(deps: WatcherDeps): Watcher {
  let timer: unknown
  let reading = false
  /** Suggestions already counted as shown, by id. */
  const announced = new Set<string>()

  const clearAll = (): void => {
    announced.clear()
    deps.store.replaceAll([])
  }

  async function read(): Promise<void> {
    if (!deps.isActive()) return clearAll()
    const status = await deps.client.status()
    if (!status.ok || status.status !== 'granted') return clearAll()
    const calendars = await deps.client.calendars()
    if (!calendars.ok) return
    const writable = calendars.calendars.filter((c) => c.writable).map((c) => c.id)
    const nowLocal = localValue(deps.now())
    const { events, complete } = await readEvents(deps, writable, nowLocal)

    const fresh: Candidate[] = events.flatMap((event) => [...candidatesFor(event, nowLocal)])
    const freshKeys = new Set(fresh.map((candidate) => deps.ledger.key(candidate)))
    const existing = new Map(deps.store.list().map((item) => [deps.ledger.key(item.candidate), item] as const))

    // what is already waiting stays (unless its event moved, went or its time passed); anything missing from an incomplete read stays too
    const kept: CalendarSuggestion[] = [...existing.entries()]
      .filter(([key]) => freshKeys.has(key) || !complete)
      .map(([, item]) => item)
    const added: CalendarSuggestion[] = fresh
      .filter((candidate) => !existing.has(deps.ledger.key(candidate)))
      .filter((candidate) => !deps.ledger.wasOffered(candidate) && deps.ledger.mutedUntil(candidate) === undefined)
      .map((candidate) => ({ id: deps.newId(), candidate, createdAt: deps.now() }))
    let next = [...kept, ...added]
    deps.store.replaceAll(next)

    const waiting = deps.store.shown()
    if (waiting && !announced.has(waiting.id)) {
      if (deps.ledger.shownToday() >= MAX_PER_DAY) {
        next = []
        deps.store.replaceAll(next)
      } else {
        deps.ledger.record(waiting.candidate, 'shown')
        announced.add(waiting.id)
      }
    }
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
      clearAll()
    },
    readNow,
  }
}
