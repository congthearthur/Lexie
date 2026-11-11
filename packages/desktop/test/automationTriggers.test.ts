import { createRegistry, type ToolContext, type Trigger } from '@ultron/core'
import { describe, expect, test } from 'vitest'
import { createCalendarConnector } from '../src/connectors/calendar/connector'
import type { CalendarClient, CalendarEvent } from '../src/connectors/calendar/client'
import { createCalendarTriggers } from '../src/connectors/calendar/triggers'
import { createMailConnector } from '../src/connectors/mail/connector'
import type { MailClient, MailHeader } from '../src/connectors/mail/client'
import { createMailTriggers } from '../src/connectors/mail/triggers'
import { createRemindersConnector } from '../src/connectors/reminders/connector'
import type { RemindersClient, ReminderItem } from '../src/connectors/reminders/client'
import { createReminderTriggers } from '../src/connectors/reminders/triggers'

// 2026-11-12 11:00 in Paris
const ctx: ToolContext = { now: new Date('2026-11-12T10:00:00Z'), timeZone: 'Europe/Paris' }
const find = (triggers: readonly Trigger[], name: string): Trigger => triggers.find((t) => t.name === name)!

const reminder = (id: string, title: string, due: string | null, completed = false): ReminderItem => ({ id, title, notes: '', due, list: 'Work', completed })
function remindersClient(reminders: ReminderItem[], fail = false): RemindersClient & { calls: unknown[] } {
  const calls: unknown[] = []
  return { calls, list: async (args: unknown) => { calls.push(args); return fail ? { ok: false, reason: 'denied' } : { ok: true, reminders } } } as unknown as RemindersClient & { calls: unknown[] }
}

describe('reminder_overdue', () => {
  test('notices open reminders whose date has passed, not future ones, undated ones or done ones', async () => {
    const client = remindersClient([reminder('a', 'Call Marie', '2026-11-12T09:00'), reminder('b', 'Later', '2026-11-13T09:00'), reminder('c', 'Someday', null), reminder('d', 'Done', '2026-11-10T09:00', true)])
    const hits = await find(createReminderTriggers(client), 'reminder_overdue').check({}, ctx)
    expect(hits).toHaveLength(1)
    expect(hits[0]).toMatchObject({ key: 'reminder|a|2026-11-12T09:00', title: 'Overdue: Call Marie', data: { title: 'Call Marie', list: 'Work' } })
    expect(hits[0]!.detail).toContain('Thu 12 Nov, 9:00')
  })

  test('asks only for what is due before now, and at most ten are noticed at once', async () => {
    const many = Array.from({ length: 15 }, (_, i) => reminder(`r${i}`, `T${i}`, '2026-11-01T09:00'))
    const client = remindersClient(many)
    const hits = await find(createReminderTriggers(client), 'reminder_overdue').check({}, ctx)
    expect(hits).toHaveLength(10)
    expect(client.calls[0]).toEqual({ to: '2026-11-12T11:00' })
  })

  test('a Reminders failure notices nothing', async () => {
    expect(await find(createReminderTriggers(remindersClient([], true)), 'reminder_overdue').check({}, ctx)).toEqual([])
  })
})

const event = (id: string, title: string, start: string, allDay = false): CalendarEvent => ({ id, title, start, end: start, allDay, calendar: 'Home', calendarId: 'c1', location: '', recurring: false, hasGuests: false, organizedByOthers: false })
function calendarClient(events: CalendarEvent[], fail = false): CalendarClient & { calls: unknown[] } {
  const calls: unknown[] = []
  return { calls, events: async (args: unknown) => { calls.push(args); return fail ? { ok: false, reason: 'denied' } : { ok: true, events } } } as unknown as CalendarClient & { calls: unknown[] }
}

describe('event_starts_soon', () => {
  test('notices a timed event that starts within the chosen minutes, with a key from its id and start', async () => {
    const client = calendarClient([event('e1', 'Lunch with Marie', '2026-11-12T11:08'), event('e2', 'Later', '2026-11-12T12:30'), event('e3', 'Holiday', '2026-11-12', true), event('e4', 'Started', '2026-11-12T10:55')])
    const hits = await find(createCalendarTriggers(client), 'event_starts_soon').check({ minutes: 10 }, ctx)
    expect(hits).toHaveLength(1)
    expect(hits[0]).toMatchObject({ key: 'event|e1|2026-11-12T11:08', title: 'Lunch with Marie starts in 8 min', data: { title: 'Lunch with Marie', start: '2026-11-12T11:08', minutes: '8' } })
    expect(client.calls[0]).toEqual({ from: '2026-11-12T11:00', to: '2026-11-12T11:10' })
  })

  test('the minutes are held between 1 and 120, and a failing calendar notices nothing', async () => {
    const client = calendarClient([])
    await find(createCalendarTriggers(client), 'event_starts_soon').check({ minutes: 9999 }, ctx)
    expect(client.calls[0]).toEqual({ from: '2026-11-12T11:00', to: '2026-11-12T13:00' })
    expect(await find(createCalendarTriggers(calendarClient([], true)), 'event_starts_soon').check({ minutes: 10 }, ctx)).toEqual([])
  })
})

const mail = (id: string, name: string, address: string, subject = 'Hello'): MailHeader => ({ id, account: 'Gmail', accountId: 'a', fromName: name, fromAddress: address, replyTo: '', subject, date: '2026-11-12T10:40', unread: true, snippet: 'x', bulk: false, junk: false, replied: false })
function mailClient(messages: MailHeader[], opts: { status?: 'granted' | 'denied'; running?: boolean; fail?: boolean } = {}): MailClient & { calls: { inbox: unknown[]; message: number } } {
  const calls = { inbox: [] as unknown[], message: 0 }
  return {
    calls,
    status: async () => ({ ok: true, status: opts.status ?? 'granted', running: opts.running ?? true }),
    inbox: async (args: unknown) => { calls.inbox.push(args); return opts.fail ? { ok: false, reason: 'failed' } : { ok: true, messages, truncated: false } },
    message: async () => { calls.message += 1; return { ok: false, reason: 'failed' } },
  } as unknown as MailClient & { calls: { inbox: unknown[]; message: number } }
}

describe('mail_from_sender', () => {
  test('notices recent email from a sender, matching name or address in any case, without reading any body', async () => {
    const client = mailClient([mail('a|1', 'Prof. Martin', 'martin@uni.edu', 'Exam date'), mail('a|2', 'Shop', 'news@shop.com'), mail('a|3', '', 'MARTIN2@uni.edu', 'Other')])
    const hits = await find(createMailTriggers(client), 'mail_from_sender').check({ sender: 'martin' }, ctx)
    expect(hits.map((h) => h.key)).toEqual(['a|1', 'a|3'])
    expect(hits[0]).toMatchObject({ title: 'Email from Prof. Martin', detail: 'Exam date', data: { from: 'Prof. Martin', subject: 'Exam date' } })
    expect(client.calls.message).toBe(0)
    expect((client.calls.inbox[0] as { since: string }).since).toBe('2026-11-12T10:00')
  })

  test('at most ten are noticed at once', async () => {
    const many = Array.from({ length: 15 }, (_, i) => mail(`a|${i}`, 'Prof. Martin', 'martin@uni.edu'))
    expect(await find(createMailTriggers(mailClient(many)), 'mail_from_sender').check({ sender: 'martin' }, ctx)).toHaveLength(10)
  })

  test('with Mail closed, access denied or the read failing, nothing is noticed and Mail is not asked', async () => {
    for (const opts of [{ running: false }, { status: 'denied' as const }, { fail: true }]) {
      const client = mailClient([mail('a|1', 'Prof. Martin', 'martin@uni.edu')], opts)
      expect(await find(createMailTriggers(client), 'mail_from_sender').check({ sender: 'martin' }, ctx)).toEqual([])
      if ('running' in opts || 'status' in opts) expect(client.calls.inbox).toEqual([])
    }
  })

  test('an empty sender matches nothing', async () => {
    expect(await find(createMailTriggers(mailClient([mail('a|1', 'X', 'x@y.com')])), 'mail_from_sender').check({ sender: '  ' }, ctx)).toEqual([])
  })
})

test('the three connectors offer their triggers, and the registry accepts them all next to each other', () => {
  const connectors = [
    createRemindersConnector(remindersClient([])),
    createCalendarConnector(calendarClient([])),
    createMailConnector(mailClient([]), { draftReply: async () => '' }),
  ]
  const registry = createRegistry(connectors)
  expect(registry.triggers().map((t) => `${t.connector}.${t.trigger.name}`)).toEqual(['reminders.reminder_overdue', 'calendar.event_starts_soon', 'mail.mail_from_sender'])
})
