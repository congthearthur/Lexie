import { describe, expect, test } from 'vitest'
import { createLedger } from '../src/calendarWatch/ledger'
import type { Candidate } from '../src/calendarWatch/rules'

const DAY = 86_400_000
const NOW = new Date(2026, 10, 5, 12, 0).getTime()

const candidate = (extra: Partial<Candidate> = {}): Candidate => ({
  rule: 'halfway', kind: 'exam', dueLocal: '2026-11-10T09:00', reminderTitle: 'Coming up: SECRET-TITLE',
  why: 'why', eventId: 'event-123', eventStart: '2026-11-15T10:00', ...extra,
})

function setup(initial?: string) {
  let saved = initial
  let clock = NOW
  const ledger = createLedger({
    load: () => saved,
    save: (text) => { saved = text },
    now: () => clock,
    hash: (text) => `h(${text.length}:${[...text].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 1_000_003, 7)})`,
  })
  const reload = () => createLedger({ load: () => saved, save: (t) => { saved = t }, now: () => clock, hash: (text) => `h(${text.length}:${[...text].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 1_000_003, 7)})` })
  return { ledger, reload, text: () => saved, advance: (ms: number) => { clock += ms } }
}

describe('createLedger', () => {
  test('a recorded candidate was offered, also after a restart', () => {
    const { ledger, reload } = setup()
    expect(ledger.wasOffered(candidate())).toBe(false)
    ledger.record(candidate(), 'shown')
    expect(ledger.wasOffered(candidate())).toBe(true)
    expect(reload().wasOffered(candidate())).toBe(true)
  })

  test('a moved event is new, a renamed one is the same', () => {
    const { ledger } = setup()
    ledger.record(candidate(), 'shown')
    expect(ledger.wasOffered(candidate({ eventStart: '2026-11-16T10:00' }))).toBe(false)
    expect(ledger.wasOffered(candidate({ reminderTitle: 'Coming up: Renamed' }))).toBe(true)
    expect(ledger.wasOffered(candidate({ rule: 'day_before' }))).toBe(false)
  })

  test('shownToday counts shown, accepted and not-now records from the current local day, not expired ones', () => {
    const { ledger, advance } = setup()
    ledger.record(candidate(), 'shown')
    ledger.record(candidate({ eventId: 'b' }), 'accepted')
    ledger.record(candidate({ eventId: 'c' }), 'not_now')
    ledger.record(candidate({ eventId: 'd' }), 'expired')
    expect(ledger.shownToday()).toBe(3)
    advance(DAY)
    expect(ledger.shownToday()).toBe(0)
  })

  test('Not now mutes that suggestion for 24 hours, then it can come back', () => {
    const { ledger, advance } = setup()
    ledger.record(candidate(), 'not_now')
    expect(ledger.mutedUntil(candidate())).toBe(NOW + DAY)
    expect(ledger.wasOffered(candidate())).toBe(false) // muting is separate: it can return once the day is over
    advance(DAY + 1)
    expect(ledger.mutedUntil(candidate())).toBeUndefined()
  })

  test('accepted and expired suggestions are never offered again until the record expires', () => {
    const { ledger, advance } = setup()
    ledger.record(candidate(), 'accepted')
    ledger.record(candidate({ eventId: 'x' }), 'expired')
    expect(ledger.wasOffered(candidate())).toBe(true)
    expect(ledger.wasOffered(candidate({ eventId: 'x' }))).toBe(true)
    advance(46 * DAY)
    expect(ledger.wasOffered(candidate())).toBe(false)
  })

  test('a corrupt, missing or wrongly shaped file loads as empty and never throws', () => {
    for (const bad of [undefined, '', 'not json', '{"a":1}', '[1,2,3]', '[{"key":5}]']) {
      expect(setup(bad).ledger.wasOffered(candidate())).toBe(false)
    }
  })

  test('the saved text holds only hashed keys, rules, outcomes and times: no titles, ids or dates', () => {
    const { ledger, text } = setup()
    ledger.record(candidate(), 'shown')
    const saved = text() ?? ''
    expect(saved).not.toContain('SECRET-TITLE')
    expect(saved).not.toContain('event-123')
    expect(saved).not.toContain('2026-11-15')
    expect(saved).not.toContain('2026-11-10')
    const records = JSON.parse(saved) as Record<string, unknown>[]
    expect(Object.keys(records[0] ?? {}).sort()).toEqual(['at', 'expiresAt', 'key', 'outcome', 'rule'])
  })

  test('an outcome recorded later replaces the earlier one for the same suggestion', () => {
    const { ledger } = setup()
    ledger.record(candidate(), 'shown')
    ledger.record(candidate(), 'accepted')
    expect(ledger.shownToday()).toBe(1) // answering does not hand the day's allowance back
    expect(ledger.wasOffered(candidate())).toBe(true)
  })
})
