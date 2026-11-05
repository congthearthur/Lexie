import { describe, expect, test } from 'vitest'
import type { CalendarEvent } from '../src/connectors/calendar/client'
import { candidatesFor } from '../src/calendarWatch/rules'
import { kindOf } from '../src/calendarWatch/kinds'

const NOW = '2026-11-05T12:00'
const event = (extra: Partial<CalendarEvent> = {}): CalendarEvent => ({
  id: 'e1', title: 'Maths exam', start: '2026-11-15T10:00', end: '2026-11-15T12:00', allDay: false,
  calendar: 'Home', calendarId: 'c1', location: '', recurring: false, hasGuests: false, organizedByOthers: false, ...extra,
})
const rules = (e: CalendarEvent, now = NOW) => candidatesFor(e, now).map((c) => c.rule)

describe('kindOf', () => {
  test.each([
    ['Maths exam', 'exam'], ['Examen de maths', 'exam'], ['Partiel de droit', 'exam'], ['MIDTERM', 'exam'],
    ['Dentist', 'health'], ['RDV dentiste', 'health'], ['Rendez-vous médecin', 'health'], ['Doctor appointment', 'health'],
    ['Interview with Acme', 'interview'], ['Entretien Acme', 'interview'],
    ['Flight to Paris', 'travel'], ['Vol Paris', 'travel'], ['Train 8h', 'travel'],
    ['Report deadline', 'deadline'], ['Rendu du dossier', 'deadline'],
    ['Lunch with Marie', 'other'], ['', 'other'],
  ] as const)('%j is %s', (title, kind) => {
    expect(kindOf(title)).toBe(kind)
  })

  test('does not match a keyword inside a longer word', () => {
    expect(kindOf('Contest planning')).toBe('other')
    expect(kindOf('Brevity')).toBe('other')
  })
})

describe('candidatesFor: before the event', () => {
  test('an exam 10 days out gets halfway (09:00) and a day-before heads-up (18:00)', () => {
    const found = candidatesFor(event(), NOW)
    expect(found.map((c) => [c.rule, c.dueLocal])).toEqual([['halfway', '2026-11-10T09:00'], ['day_before', '2026-11-14T18:00']])
    expect(found.every((c) => c.kind === 'exam' && c.eventId === 'e1' && c.eventStart === '2026-11-15T10:00')).toBe(true)
  })

  test('a plain one-off 8 days out gets only the halfway reminder', () => {
    expect(rules(event({ title: 'Lunch', start: '2026-11-13T12:00', end: '2026-11-13T13:00' }))).toEqual(['halfway'])
  })

  test('nothing for a plain event under 7 days away', () => {
    expect(rules(event({ title: 'Lunch', start: '2026-11-11T12:00', end: '2026-11-11T13:00' }))).toEqual([])
  })

  test('under 7 days there is no halfway, but an important kind keeps its day-before', () => {
    const e = event({ start: '2026-11-13T10:00', end: '2026-11-13T11:00' }) // 8 days out
    expect(rules(e)).toEqual(['halfway', 'day_before'])
    expect(rules(event({ start: '2026-11-12T10:00', end: '2026-11-12T11:00' }))).toEqual(['day_before']) // under 7 days: no halfway
    const near = event({ start: '2026-11-08T10:00', end: '2026-11-08T11:00' }) // 3 days out
    expect(rules(near)).toEqual(['day_before'])
  })

  test('a day-before whose time has already passed gives nothing', () => {
    expect(rules(event({ start: '2026-11-06T10:00', end: '2026-11-06T11:00' }), '2026-11-05T19:00')).toEqual([])
  })

  test('health and travel and deadline kinds get a day-before too; other kinds do not', () => {
    for (const title of ['Dentist', 'Flight', 'Report deadline']) {
      expect(rules(event({ title, start: '2026-11-09T10:00', end: '2026-11-09T11:00' }))).toContain('day_before')
    }
    expect(rules(event({ title: 'Lunch', start: '2026-11-09T10:00', end: '2026-11-09T11:00' }))).not.toContain('day_before')
  })
})

describe('candidatesFor: after the event', () => {
  test('an interview that ended 10 minutes ago gets a follow-up 30 minutes after the end', () => {
    const e = event({ title: 'Interview Acme', start: '2026-11-05T10:30', end: '2026-11-05T11:50' })
    const found = candidatesFor(e, NOW)
    expect(found.map((c) => [c.rule, c.dueLocal])).toEqual([['follow_up', '2026-11-05T12:20']])
  })

  test('an event ending after 19:30 follows up the next morning at 09:00', () => {
    const e = event({ title: 'Interview Acme', start: '2026-11-05T20:00', end: '2026-11-05T21:00' })
    expect(candidatesFor(e, '2026-11-05T21:10').map((c) => c.dueLocal)).toEqual(['2026-11-06T09:00'])
  })

  test('a health appointment gets a follow-up; a plain event does not', () => {
    expect(rules(event({ title: 'Dentist', start: '2026-11-05T10:30', end: '2026-11-05T11:45' }))).toEqual(['follow_up'])
    expect(rules(event({ title: 'Lunch', start: '2026-11-05T10:00', end: '2026-11-05T11:00' }))).toEqual([])
  })

  test('no follow-up before the event has ended or long after it', () => {
    expect(rules(event({ title: 'Interview', start: '2026-11-05T11:00', end: '2026-11-05T13:00' }))).toEqual([])
    expect(rules(event({ title: 'Interview', start: '2026-11-03T11:00', end: '2026-11-03T12:00' }))).toEqual([])
  })
})

describe('candidatesFor: what gets nothing', () => {
  test('all-day events', () => {
    expect(rules(event({ allDay: true, start: '2026-11-15', end: '2026-11-15' }))).toEqual([])
  })

  test('repeating events, except an exam', () => {
    expect(rules(event({ title: 'Lecture', recurring: true, start: '2026-11-13T10:00', end: '2026-11-13T11:00' }))).toEqual([])
    expect(rules(event({ recurring: true }))).toEqual(['halfway', 'day_before'])
  })

  test('an event that has already started', () => {
    expect(rules(event({ start: '2026-11-05T11:00', end: '2026-11-05T14:00' }))).toEqual([])
  })
})

describe('candidatesFor: the words', () => {
  test('reminder titles are fixed templates and the why text never holds the event title or times', () => {
    const found = candidatesFor(event({ title: 'Maths exam SECRET' }), NOW)
    expect(found[0]?.reminderTitle).toContain('Maths exam SECRET')
    for (const c of found) {
      expect(c.why).not.toContain('SECRET')
      expect(c.why).not.toMatch(/\d{2}:\d{2}/)
      expect(c.why.length).toBeGreaterThan(10)
    }
  })

  test('the reminder title is capped so it always fits a reminder', () => {
    const long = candidatesFor(event({ title: 'x'.repeat(500) }), NOW)
    expect(long.every((c) => c.reminderTitle.length <= 200)).toBe(true)
  })
})
