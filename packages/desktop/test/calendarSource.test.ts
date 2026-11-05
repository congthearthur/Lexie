import { describe, expect, test, vi } from 'vitest'
import { withCalendarSuggestions, CALENDAR_PEEK } from '../src/calendarWatch/source'
import { createCalendarSuggestionStore } from '../src/calendarWatch/store'
import type { Candidate } from '../src/calendarWatch/rules'

const candidate: Candidate = { rule: 'halfway', kind: 'exam', dueLocal: '2026-11-10T09:00', reminderTitle: 'Coming up: Exam', why: 'w', eventId: 'e', eventStart: '2026-11-15T10:00' }
const base = (extra: Partial<Parameters<typeof withCalendarSuggestions>[0]> = {}) => ({
  on: () => false, paused: () => false, count: () => 0, judging: () => false, calm: () => false,
  cappedSince: () => undefined, peekTitle: () => undefined, subscribe: () => () => {}, ...extra,
})
const waiting = () => {
  const store = createCalendarSuggestionStore()
  store.replaceAll([{ id: 's1', candidate, createdAt: 1 }])
  return store
}

describe('withCalendarSuggestions', () => {
  test('a waiting suggestion shows the notch even with screen awareness off, adds one to the count and gives a peek line', () => {
    const source = withCalendarSuggestions(base(), waiting(), () => true)
    expect(source.on()).toBe(true)
    expect(source.count()).toBe(1)
    expect(source.peekTitle()).toBe(CALENDAR_PEEK)
  })

  test('adds to the count of other suggestions and keeps their peek line', () => {
    const source = withCalendarSuggestions(base({ on: () => true, count: () => 2, peekTitle: () => 'Summarise this' }), waiting(), () => true)
    expect(source.count()).toBe(3)
    expect(source.peekTitle()).toBe('Summarise this')
  })

  test('with the feature off, or nothing waiting, it is the plain source', () => {
    const off = withCalendarSuggestions(base(), waiting(), () => false)
    expect(off.on()).toBe(false)
    expect(off.count()).toBe(0)
    const empty = withCalendarSuggestions(base(), createCalendarSuggestionStore(), () => true)
    expect(empty.on()).toBe(false)
    expect(empty.count()).toBe(0)
  })

  test('a pause hides it', () => {
    const source = withCalendarSuggestions(base({ paused: () => true }), waiting(), () => true)
    expect(source.count()).toBe(0)
  })

  test('passes subscriptions through and fires when the store changes', () => {
    const store = waiting()
    const inner = vi.fn(() => () => {})
    const source = withCalendarSuggestions(base({ subscribe: inner }), store, () => true)
    const listener = vi.fn()
    const stop = source.subscribe(listener)
    expect(inner).toHaveBeenCalled()
    store.remove('s1')
    expect(listener).toHaveBeenCalledTimes(1)
    stop()
    store.replaceAll([{ id: 's2', candidate, createdAt: 2 }])
    expect(listener).toHaveBeenCalledTimes(1)
  })
})
