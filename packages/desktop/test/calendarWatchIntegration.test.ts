import type { ActionProposal, ToolResult } from '@ultron/core'
import { describe, expect, test } from 'vitest'
import { createCalendarChat } from '../src/calendarWatch/chat'
import { createLedger } from '../src/calendarWatch/ledger'
import { createCalendarSuggestionStore } from '../src/calendarWatch/store'
import { createWatcher, MAX_PER_DAY } from '../src/calendarWatch/watcher'
import { MAX_EVENTS, type CalendarClient, type CalendarEvent } from '../src/connectors/calendar/client'
import { createThreadStore } from '../src/chat/thread'
import type { AuditEntry } from '../src/store/audit'

const NOW = new Date(2026, 10, 5, 12, 0)
const two = (n: number) => String(n).padStart(2, '0')
const local = (days: number, hhmm: string): string => {
  const d = new Date(NOW.getTime() + days * 86_400_000)
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}T${hhmm}`
}
const event = (id: string, title: string, days: number, extra: Partial<CalendarEvent> = {}): CalendarEvent => ({
  id, title, start: local(days, '10:00'), end: local(days, '11:00'), allDay: false, calendar: 'Home', calendarId: 'c1',
  location: '', recurring: false, hasGuests: false, organizedByOthers: false, ...extra,
})

interface Options {
  verdict?: 'done' | 'failed' | 'denied'
  commitOk?: boolean
}
function setup(initial: CalendarEvent[], options: Options = {}) {
  let events = initial
  let clock = NOW.getTime()
  let active = true
  const audit: AuditEntry[] = []
  const eventCalls: unknown[] = []
  // like EventKit: returns every event that OVERLAPS the slice, capped at 30
  const client: Pick<CalendarClient, 'status' | 'calendars' | 'events'> = {
    status: async () => ({ ok: true, status: 'granted' }),
    calendars: async () => ({ ok: true, calendars: [{ id: 'c1', name: 'Home', source: 'iCloud', isDefault: true, writable: true }] }),
    events: async (args) => {
      eventCalls.push(args)
      return { ok: true, events: events.filter((e) => e.start < args.to && e.end > args.from).slice(0, MAX_EVENTS) }
    },
  }
  let saved: string | undefined
  const ledger = createLedger({ load: () => saved, save: (t) => { saved = t }, now: () => clock, hash: (t) => t })
  const store = createCalendarSuggestionStore()
  const thread = createThreadStore({ now: () => clock })
  let ids = 0
  const watcher = createWatcher({
    client, ledger, store, isActive: () => active, now: () => clock, newId: () => `w${++ids}`,
    setTimer: () => 1, clearTimer: () => {},
  })
  const commits: Record<string, string>[] = []
  const chat = createCalendarChat({
    thread, store, ledger, audit: (e) => audit.push(e), now: () => clock, newId: () => `c${++ids}`,
    reminder: {
      propose: async (c) => ({ question: 'Add this reminder?', primaryLabel: 'Add it', doneMessage: 'd', external: false, fields: [{ key: 'title', label: 'Reminder', value: c.reminderTitle, editable: 'text' }, { key: 'due', label: 'When', value: c.dueLocal, editable: 'datetime' }] }),
      commit: async (values): Promise<ToolResult> => { commits.push({ ...values }); return options.commitOk === false ? { ok: false, text: '' } : { ok: true, text: '' } },
    },
    request: async (proposal: ActionProposal, execute) => {
      if (options.verdict === 'denied') return 'denied'
      try { await execute(proposal); return options.verdict ?? 'done' } catch { return 'failed' }
    },
  })
  store.subscribe(chat.sync) // exactly as main.ts wires it
  const offers = () => thread.get().messages.filter((m) => m.chips.length > 0)
  const outcomes = () => audit.filter((e) => e.type === 'calsuggest').map((e) => (e as { outcome: string }).outcome)
  return {
    watcher, store, chat, ledger, thread, audit, commits, offers, outcomes, eventCalls,
    setEvents: (next: CalendarEvent[]) => { events = next },
    setActive: (next: boolean) => { active = next },
    advance: (ms: number) => { clock += ms },
    answer: async (chip: 'action' | 'notNow' | 'why') => chat.chip(offers()[0]!.id, chip),
  }
}

describe('Not now', () => {
  test('is written down as not_now (a 24 h mute), never as expired, and adds no spurious audit line', async () => {
    const t = setup([event('e1', 'Maths exam', 10)])
    await t.watcher.readNow()
    const waiting = t.store.shown()!
    await t.answer('notNow')
    expect(t.ledger.mutedUntil(waiting.candidate)).toBeDefined()
    expect(t.ledger.wasOffered(waiting.candidate)).toBe(false)
    expect(t.outcomes().filter((o) => o === 'expired')).toEqual([])
    expect(t.outcomes()[0]).toBe('shown')
    expect(t.outcomes()).toContain('not_now')
  })

  test('does not hand the day\'s allowance back: five exams give at most 3 offers in a day', async () => {
    const t = setup([1, 2, 3, 4, 5].map((i) => event(`e${i}`, `Exam ${i}`, 10 + i)))
    await t.watcher.readNow()
    for (let i = 0; i < 12; i += 1) {
      if (t.offers().length > 0) await t.answer('notNow')
      await t.watcher.readNow()
    }
    expect(t.outcomes().filter((o) => o === 'shown')).toHaveLength(MAX_PER_DAY)
  })
})

describe('the daily limit', () => {
  test('beyond 3 a day nothing is posted at all: no flash, no retired offer, no burned suggestion', async () => {
    const t = setup([1, 2, 3, 4].map((i) => event(`e${i}`, `Exam ${i}`, 10 + i)))
    await t.watcher.readNow()
    for (let i = 0; i < MAX_PER_DAY; i += 1) await t.answer('action')
    const before = t.thread.get().messages.length
    for (let i = 0; i < 4; i += 1) await t.watcher.readNow()
    expect(t.thread.get().messages.length).toBe(before)
    expect(t.outcomes().filter((o) => o === 'shown')).toHaveLength(MAX_PER_DAY)
    expect(t.outcomes()).not.toContain('expired')
    expect(t.store.shown()).toBeUndefined()
  })

  test('the next suggestion appears as soon as the previous one is answered', async () => {
    const t = setup([event('e1', 'Maths exam', 10)])
    await t.watcher.readNow()
    await t.answer('action')
    expect(t.offers()).toHaveLength(1) // the day-before heads-up, straight away
    expect(t.store.shown()?.candidate.rule).toBe('day_before')
  })
})

describe('one waiting at a time', () => {
  test('a new sooner candidate does not displace the offer that is already waiting', async () => {
    const t = setup([event('far', 'Exam in twenty days', 20)])
    await t.watcher.readNow()
    const first = t.store.shown()!
    t.setEvents([event('far', 'Exam in twenty days', 20), event('soon', 'Interview tomorrow', 1)])
    await t.watcher.readNow()
    expect(t.store.shown()?.id).toBe(first.id)
    expect(t.offers()).toHaveLength(1)
  })
})

describe('being away', () => {
  test('locking the screen (or pausing, or the switch off) keeps the waiting offer; it is not expired', async () => {
    const t = setup([event('e1', 'Maths exam', 10)])
    await t.watcher.readNow()
    t.setActive(false)
    await t.watcher.readNow()
    await t.watcher.readNow()
    expect(t.offers()).toHaveLength(1)
    expect(t.outcomes()).not.toContain('expired')
    t.setActive(true)
    await t.watcher.readNow()
    expect(t.offers()).toHaveLength(1)
  })
})

describe('a failed creation', () => {
  test('keeps the offer alive so it can be tried again, instead of jamming the queue', async () => {
    const t = setup([event('e1', 'Maths exam', 10)], { commitOk: false })
    await t.watcher.readNow()
    await t.answer('action')
    expect(t.offers()).toHaveLength(1)
    expect(t.offers()[0]?.chips.map((c) => c.id)).toContain('action')
    expect(t.outcomes()).not.toContain('accepted')
  })
})

describe('reading the calendar', () => {
  test('an event that spans a slice boundary is suggested once, and not again after it is accepted', async () => {
    const t = setup([event('long', 'Interview', 6, { start: local(6, '09:00'), end: local(6, '17:00') })])
    await t.watcher.readNow()
    await t.answer('action')
    await t.watcher.readNow()
    await t.watcher.readNow()
    const rules = t.outcomes().filter((o) => o === 'shown')
    expect(rules).toHaveLength(1) // day_before only (6 days out: no halfway), shown once
    expect(t.offers()).toHaveLength(0)
  })

  test('a busy week does not hide an exam: a full slice is split until everything is seen', async () => {
    // 40 lectures over five days: a 7-day slice comes back full, but no single day does
    const busy = Array.from({ length: 40 }, (_, i) => event(`l${i}`, `Lecture ${i}`, 7 + (i % 5), { start: local(7 + (i % 5), `${two(8 + Math.floor(i / 5))}:00`), end: local(7 + (i % 5), `${two(8 + Math.floor(i / 5))}:30`), recurring: true }))
    const t = setup([...busy, event('exam', 'Chemistry exam', 9, { start: local(9, '20:30'), end: local(9, '21:30') })])
    await t.watcher.readNow()
    expect(t.store.shown()?.candidate.eventId).toBe('exam')
    expect(t.eventCalls.length).toBeGreaterThan(5) // split further than the 5 plain slices
  })

  test('a busy single day that stays full is treated as an incomplete read, so waiting suggestions are not thrown away', async () => {
    const t = setup([event('e1', 'Maths exam', 10)])
    await t.watcher.readNow()
    const crowded = Array.from({ length: 40 }, (_, i) => event(`d${i}`, `Meeting ${i}`, 10, { start: local(10, '09:00'), end: local(10, '12:30') }))
    t.setEvents(crowded) // the exam is no longer visible, but the read cannot be trusted: 30 per call, every call full
    await t.watcher.readNow()
    expect(t.store.shown()).toBeDefined()
    expect(t.outcomes()).not.toContain('expired')
  })
})
