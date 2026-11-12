import { describe, expect, test } from 'vitest'
import type { SortedItem } from '../src/mailSort/types'
import type { OpenItem } from '../src/openList/types'
import { composeRecap, recapWindow, RECAP_LINES } from '../src/recap/compose'

const DAY = 86_400_000
const NOW = new Date('2026-11-13T08:00').getTime()
const item = (n: number, extra: Partial<SortedItem> = {}): SortedItem => ({
  id: `acc1|${n}`, level: 'important', kind: 'client', reason: 'r', fromName: `Sender ${n}`, fromAddress: `s${n}@example.com`,
  subject: `Subject ${n}`, account: 'Gmail', failed: false, date: '2026-11-12T20:00', ...extra,
})
const waiting = (n: number, daysAgo: number, extra: Partial<OpenItem> = {}): OpenItem => ({
  key: `k${n}`, side: 'me', who: `Waiter ${n}`, subject: `Wait ${n}`, kind: 'court', messageId: `acc1|w${n}`, since: NOW - daysAgo * DAY, ...extra,
})
const base = { label: 'Overnight' as const, sinceLocal: '2026-11-12T19:00', now: NOW }

describe('composeRecap', () => {
  test('nothing new and nothing waiting means no recap; only noise or spam means none either', () => {
    expect(composeRecap({ ...base, items: [], waiting: [] })).toBeUndefined()
    expect(composeRecap({ ...base, items: [item(1, { kind: 'noise' }), item(2, { level: 'spam' })], waiting: [] })).toBeUndefined()
  })

  test('a recap of only waiting items is still sent', () => {
    const recap = composeRecap({ ...base, items: [], waiting: [waiting(1, 3)] })!
    expect(recap.full).toContain('Still waiting on you')
    expect(recap.full).toContain('Waiter 1: Wait 1 · 3 days')
  })

  test('lists new mail with who and subject, then waiting oldest first, then counts noise and spam', () => {
    const recap = composeRecap({
      ...base,
      items: [item(1), item(2, { kind: 'court' }), item(3, { kind: 'noise' }), item(4, { level: 'spam' })],
      waiting: [waiting(1, 1), waiting(2, 5)],
    })!
    expect(recap.full.split('\n')[0]).toBe('Overnight recap: 2 new, 2 still waiting on you.')
    expect(recap.full).toContain('• Sender 1: Subject 1 · client')
    expect(recap.full).toContain('• Sender 2: Subject 2 · court')
    expect(recap.full).not.toContain('Subject 3')
    expect(recap.full.indexOf('Waiter 2')).toBeLessThan(recap.full.indexOf('Waiter 1'))
    expect(recap.full).toContain('1 noise, 1 spam')
    expect(recap.spamIds).toEqual(['acc1|4'])
  })

  test('mail from before the window is not listed one by one, but is counted so nothing is lost', () => {
    const recap = composeRecap({ ...base, items: [item(1, { date: '2026-11-12T15:00' }), item(2)], waiting: [] })!
    expect(recap.full).toContain('Subject 2')
    expect(recap.full).not.toContain('Subject 1')
    expect(recap.full).toContain('1 earlier, before 19:00')
    expect(recap.safe).toContain('1 earlier')
  })

  test('a mail from before the window that could not be sorted is still listed', () => {
    const recap = composeRecap({ ...base, items: [item(1, { date: '2026-11-12T15:00', failed: true, kind: 'other', level: 'not_urgent' })], waiting: [] })!
    expect(recap.full).toContain("(couldn't sort)")
  })

  test('only earlier mail still gives a recap, so it is never silently forgotten', () => {
    expect(composeRecap({ ...base, items: [item(1, { date: '2026-11-12T15:00' })], waiting: [] })).toBeDefined()
  })

  test('a mail that could not be sorted is listed as such and counted in the safe text', () => {
    const recap = composeRecap({ ...base, items: [item(1, { failed: true, level: 'not_urgent', kind: 'other' })], waiting: [] })!
    expect(recap.full).toContain("(couldn't sort)")
    expect(recap.safe).toMatch(/1 couldn.t be sorted/)
  })

  test('at most ten lines of new mail, then "and N more"', () => {
    const recap = composeRecap({ ...base, items: Array.from({ length: RECAP_LINES + 3 }, (_, n) => item(n + 1)), waiting: [] })!
    expect(recap.full.match(/^• /gm)).toHaveLength(RECAP_LINES)
    expect(recap.full).toContain('and 3 more')
  })

  test('the safe text holds counts and kinds only: no subject, name or address', () => {
    const recap = composeRecap({
      ...base,
      items: [item(1, { subject: 'SECRET-SUBJECT', fromName: 'SECRET-NAME', fromAddress: 'secret@client.fr', kind: 'court' }), item(2, { kind: 'client' })],
      waiting: [waiting(1, 3, { who: 'SECRET-WHO', subject: 'SECRET-WAIT' })],
    })!
    for (const secret of ['SECRET', 'secret@', 'Subject 2', 'Sender 2']) expect(recap.safe).not.toContain(secret)
    expect(recap.safe).toBe('Overnight recap: 2 new (1 court, 1 client). 1 still waiting on you, the oldest for 3 days.')
  })

  test('itemCount counts what is listed', () => {
    expect(composeRecap({ ...base, items: [item(1), item(2)], waiting: [waiting(1, 1)] })!.itemCount).toBe(3)
  })
})

describe('recapWindow', () => {
  const slots = ['08:00', '13:00']
  test('the first slot of the day is the overnight recap, since the evening before', () => {
    expect(recapWindow('08:00', slots, '19:00', '2026-11-13')).toEqual({ label: 'Overnight', sinceLocal: '2026-11-12T19:00' })
  })
  test('a later slot is the midday recap, since the slot before it today', () => {
    expect(recapWindow('13:00', slots, '19:00', '2026-11-13')).toEqual({ label: 'Midday', sinceLocal: '2026-11-13T08:00' })
  })
  test('works across a month start', () => {
    expect(recapWindow('08:00', slots, '19:00', '2026-12-01').sinceLocal).toBe('2026-11-30T19:00')
  })
})
