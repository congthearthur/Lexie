import { describe, expect, test } from 'vitest'
import type { MailHeader } from '../src/connectors/mail/client'
import { capForBulk, quickSort } from '../src/mailSort/heuristics'

const header = (extra: Partial<MailHeader> = {}): MailHeader => ({
  id: 'a|1', account: 'Gmail', accountId: 'a', fromName: 'Marie', fromAddress: 'marie@example.com', replyTo: '',
  subject: 'Dinner?', date: '2026-11-05T09:30', unread: true, snippet: 'Are you free?', bulk: false, junk: false, replied: false, ...extra,
})

describe('quickSort', () => {
  test('keeps Mail\'s own junk verdict as spam without asking a model', () => {
    expect(quickSort(header({ junk: true }))).toMatchObject({ level: 'spam' })
  })

  test('a message the owner already answered is never spam', () => {
    expect(quickSort(header({ junk: true, replied: true }))).toMatchObject({ level: 'not_urgent' })
    expect(quickSort(header({ replied: true }))).toMatchObject({ level: 'not_urgent' })
  })

  test('an ordinary message is left to the model', () => {
    expect(quickSort(header())).toBeUndefined()
    expect(quickSort(header({ bulk: true }))).toBeUndefined()
  })

  test('the reason is plain words and never holds the sender or subject', () => {
    const sorted = quickSort(header({ junk: true, subject: 'WIN A PRIZE', fromName: 'Scammer' }))!
    expect(sorted.reason).not.toContain('WIN')
    expect(sorted.reason).not.toContain('Scammer')
  })
})

describe('capForBulk', () => {
  test('bulk mail is never priority', () => {
    expect(capForBulk(header({ bulk: true }), { level: 'priority', kind: 'company', reason: 'x' }).level).toBe('important')
    expect(capForBulk(header({ bulk: true }), { level: 'spam', kind: 'company', reason: 'x' }).level).toBe('spam')
    expect(capForBulk(header(), { level: 'priority', kind: 'lawyer', reason: 'x' }).level).toBe('priority')
  })
})
