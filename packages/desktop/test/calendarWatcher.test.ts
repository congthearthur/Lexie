import { describe, expect, test } from 'vitest'
import { createLedger } from '../src/calendarWatch/ledger'
import { createCalendarSuggestionStore } from '../src/calendarWatch/store'
import { createWatcher, MAX_PER_DAY, SLICE_DAYS, WATCH_INTERVAL_MS } from '../src/calendarWatch/watcher'
import type { CalendarClient, CalendarEvent, CalendarInfo } from '../src/connectors/calendar/client'

const NOW = new Date(2026, 10, 5, 12, 0) // Thu 5 Nov 2026, 12:00 local
const two = (n: number) => String(n).padStart(2, '0')
const local = (daysFromNow: number, hhmm: string): string => {
  const d = new Date(NOW.getTime() + daysFromNow * 86_400_000)
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}T${hhmm}`
}
const event = (id: string, title: string, daysFromNow: number, extra: Partial<CalendarEvent> = {}): CalendarEvent => ({
  id, title, start: local(daysFromNow, '10:00'), end: local(daysFromNow, '11:00'), allDay: false, calendar: 'Home', calendarId: 'c1',
  location: '', recurring: false, hasGuests: false, organizedByOthers: false, ...extra,
})
const CALS: CalendarInfo[] = [
  { id: 'c1', name: 'Home', source: 'iCloud', isDefault: true, writable: true },
  { id: 'c9', name: 'Holidays', source: 'Subscribed', isDefault: false, writable: false },
]

interface Setup {
  events?: () => CalendarEvent[]
  granted?: boolean
  active?: () => boolean
  failSlice?: number
}
function setup(options: Setup = {}) {
  const calls: { method: string; args?: Record<string, unknown> }[] = []
  let events = options.events ?? (() => [])
  let sliceIndex = 0
  const client: Pick<CalendarClient, 'status' | 'calendars' | 'events'> = {
    status: async () => { calls.push({ method: 'status' }); return { ok: true, status: options.granted === false ? 'not-determined' : 'granted' } },
    calendars: async () => { calls.push({ method: 'calendars' }); return { ok: true, calendars: CALS } },
    events: async (args) => {
      calls.push({ method: 'events', args: { ...args } })
      const index = sliceIndex++
      if (options.failSlice === index) return { ok: false, reason: 'failed' }
      const from = args.from
      const to = args.to
      return { ok: true, events: events().filter((e) => e.calendarId === args.calendarId && e.start >= from && e.start < to) }
    },
  }
  let saved: string | undefined
  let clock = NOW.getTime()
  const ledger = createLedger({ load: () => saved, save: (t) => { saved = t }, now: () => clock, hash: (t) => t })
  const store = createCalendarSuggestionStore()
  let ids = 0
  let timer: { fn: () => void; ms: number } | undefined
  let cleared = 0
  let active = options.active ?? (() => true)
  const watcher = createWatcher({
    client, ledger, store, isActive: () => active(), now: () => clock, newId: () => `s${++ids}`,
    setTimer: (fn, ms) => { timer = { fn, ms }; return 1 },
    clearTimer: () => { cleared += 1; timer = undefined },
  })
  return {
    watcher, store, ledger, calls, timer: () => timer, cleared: () => cleared,
    setEvents: (next: () => CalendarEvent[]) => { events = next; sliceIndex = 0 },
    resetSlices: () => { sliceIndex = 0 },
    setActive: (next: () => boolean) => { active = next },
    advance: (ms: number) => { clock += ms },
  }
}
const eventCalls = <T extends { method: string }>(calls: T[]): T[] => calls.filter((c) => c.method === 'events')

describe('what it reads', () => {
  test('when off, paused or asleep (not active) nothing at all is called', async () => {
    const t = setup({ active: () => false })
    await t.watcher.readNow()
    expect(t.calls).toEqual([])
  })

  test('when Calendar access is not granted only the status is asked, never anything that could prompt', async () => {
    const t = setup({ granted: false })
    await t.watcher.readNow()
    expect(t.calls.map((c) => c.method)).toEqual(['status'])
  })

  test('only writable calendars are read, in 7-day slices across 30 days', async () => {
    const t = setup()
    await t.watcher.readNow()
    const reads = eventCalls(t.calls)
    expect(reads.every((c) => c.args?.calendarId === 'c1')).toBe(true)
    expect(reads.length).toBe(Math.ceil(30 / SLICE_DAYS))
    expect(reads[0]?.args?.from).toBe(local(-1, '12:00')) // a day back, so an event that just ended can get its follow-up
  })

  test('a failing slice does not lose the others and does not throw', async () => {
    const t = setup({ events: () => [event('e1', 'Maths exam', 10)], failSlice: 0 })
    await expect(t.watcher.readNow()).resolves.toBeUndefined()
    expect(t.store.list().length).toBeGreaterThan(0)
  })
})

const seen = (t: ReturnType<typeof setup>) => [t.store.shown()?.candidate, ...t.watcher.pending()].filter((c) => c !== undefined)

describe('what it suggests', () => {
  test('an exam 10 days out queues halfway and day-before; only one is in the store, the other waits behind it', async () => {
    const t = setup({ events: () => [event('e1', 'Maths exam', 10)] })
    await t.watcher.readNow()
    expect(t.store.list().map((s) => s.candidate.rule)).toEqual(['halfway'])
    expect(t.watcher.pending().map((c) => c.rule)).toEqual(['day_before'])
    t.store.remove(t.store.shown()!.id) // answered: the next one is admitted at once
    expect(t.store.shown()?.candidate.rule).toBe('day_before')
  })

  test('at most MAX_PER_DAY are shown in a day', async () => {
    const t = setup({ events: () => [1, 2, 3, 4, 5].map((i) => event(`e${i}`, `Exam ${i}`, 10 + i)) })
    for (let i = 0; i < 10; i += 1) {
      await t.watcher.readNow()
      const waiting = t.store.shown()
      if (waiting) { t.ledger.record(waiting.candidate, 'accepted'); t.store.remove(waiting.id) }
    }
    expect(t.ledger.shownToday()).toBe(MAX_PER_DAY)
    expect(t.store.shown()).toBeUndefined()
  })

  test('repeating, all-day and read-only-calendar events give nothing; a repeating exam does', async () => {
    const t = setup({
      events: () => [
        event('r', 'Lecture', 10, { recurring: true }),
        event('a', 'Exam week', 10, { allDay: true, start: local(10, '00:00').slice(0, 10), end: local(10, '00:00').slice(0, 10) }),
        event('h', 'Exam on holiday calendar', 10, { calendarId: 'c9' }),
        event('x', 'Weekly exam', 12, { recurring: true }),
      ],
    })
    await t.watcher.readNow()
    expect(new Set(seen(t).map((c) => c.eventId))).toEqual(new Set(['x']))
  })

  test('a second read does not duplicate or re-show', async () => {
    const t = setup({ events: () => [event('e1', 'Maths exam', 10)] })
    await t.watcher.readNow()
    const first = t.store.list().map((s) => s.id)
    await t.watcher.readNow()
    expect(t.store.list().map((s) => s.id)).toEqual(first)
    expect(t.watcher.pending()).toHaveLength(1)
  })

  test('a settled suggestion and a muted one are never admitted', async () => {
    const t = setup({ events: () => [event('e1', 'Maths exam', 10)] })
    await t.watcher.readNow()
    const a = t.store.shown()!
    const b = t.watcher.pending()[0]!
    t.ledger.record(b, 'not_now')
    t.ledger.record(a.candidate, 'accepted')
    t.store.remove(a.id)
    expect(t.store.list()).toEqual([])
    await t.watcher.readNow()
    expect(t.store.list()).toEqual([])
  })

  test('a "Not now" comes back after a day', async () => {
    const t = setup({ events: () => [event('e1', 'Maths exam', 10)] })
    await t.watcher.readNow()
    const a = t.store.shown()!
    t.ledger.record(a.candidate, 'not_now')
    t.store.remove(a.id)
    t.advance(86_400_000 + 1000)
    await t.watcher.readNow()
    expect(seen(t).some((c) => c.rule === a.candidate.rule)).toBe(true)
  })

  test('shows the earliest event first', async () => {
    const t = setup({ events: () => [event('late', 'Exam B', 20), event('soon', 'Exam A', 9)] })
    await t.watcher.readNow()
    expect(t.store.shown()?.candidate.eventId).toBe('soon')
  })
})

describe('keeping up with the calendar', () => {
  test('a deleted event\'s suggestion disappears on the next complete read', async () => {
    const t = setup({ events: () => [event('e1', 'Maths exam', 10)] })
    await t.watcher.readNow()
    expect(t.store.list().length).toBe(1)
    t.setEvents(() => [])
    await t.watcher.readNow()
    expect(t.store.list()).toEqual([])
    expect(t.watcher.pending()).toEqual([])
  })

  test('a moved event replaces its old suggestions with fresh ones', async () => {
    const t = setup({ events: () => [event('e1', 'Maths exam', 10)] })
    await t.watcher.readNow()
    t.setEvents(() => [event('e1', 'Maths exam', 12)])
    await t.watcher.readNow()
    expect(new Set(seen(t).map((c) => c.eventStart))).toEqual(new Set([local(12, '10:00')]))
  })

  test('a suggestion whose reminder time has passed is gone', async () => {
    const t = setup({ events: () => [event('e1', 'Dentist', 3)] })
    await t.watcher.readNow()
    expect(seen(t).map((c) => c.rule)).toEqual(['day_before'])
    t.advance(3 * 86_400_000)
    t.setEvents(() => [event('e1', 'Dentist', 0)])
    await t.watcher.readNow()
    expect(seen(t).some((c) => c.rule === 'day_before')).toBe(false)
  })

  test('while not active nothing is read and what is waiting is kept (not dropped)', async () => {
    let on = true
    const t = setup({ events: () => [event('e1', 'Maths exam', 10)], active: () => on })
    await t.watcher.readNow()
    const calls = t.calls.length
    on = false
    await t.watcher.readNow()
    expect(t.calls.length).toBe(calls)
    expect(t.store.list().length).toBe(1)
  })
})

describe('the timer', () => {
  test('start reads once and then every interval; stop stops it', async () => {
    const t = setup()
    t.watcher.start()
    await new Promise((r) => setTimeout(r, 0))
    expect(eventCalls(t.calls).length).toBeGreaterThan(0)
    expect(t.timer()?.ms).toBe(WATCH_INTERVAL_MS)
    const before = eventCalls(t.calls).length
    t.timer()?.fn()
    await new Promise((r) => setTimeout(r, 0))
    expect(eventCalls(t.calls).length).toBeGreaterThan(before)
    t.watcher.stop()
    expect(t.cleared()).toBeGreaterThan(0)
  })
})
