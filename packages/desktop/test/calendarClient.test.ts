import { describe, expect, test } from 'vitest'
import { createCalendarClient, MAX_EVENTS, type CalendarEvent } from '../src/connectors/calendar/client'
import type { RunHelper } from '../src/screen/readerProcess'

function runner(stdout: string, exitCode = 0) {
  const calls: (readonly string[])[] = []
  const run: RunHelper = async (args) => {
    calls.push(args)
    return { stdout, exitCode }
  }
  return { run, calls }
}
const json = (value: unknown) => JSON.stringify(value)

const event = (extra: Partial<CalendarEvent> = {}): CalendarEvent => ({
  id: 'e1', title: 'Lunch', start: '2026-11-10T12:00', end: '2026-11-10T13:00', allDay: false,
  calendar: 'Home', calendarId: 'c1', location: 'Cafe', recurring: false, hasGuests: false, organizedByOthers: false, ...extra,
})

describe('createCalendarClient', () => {
  test('status parses each known value and rejects others', async () => {
    for (const status of ['granted', 'denied', 'not-determined', 'restricted']) {
      expect(await createCalendarClient(runner(json({ ok: true, status })).run).status()).toEqual({ ok: true, status })
    }
    expect(await createCalendarClient(runner(json({ ok: true, status: 'weird' })).run).status()).toEqual({ ok: false, reason: 'failed' })
  })

  test('calendars parses id, name, source, default and writable', async () => {
    const cal = { id: 'c1', name: 'Home', source: 'iCloud', isDefault: true, writable: true }
    const { run, calls } = runner(json({ ok: true, calendars: [cal] }))
    expect(await createCalendarClient(run).calendars()).toEqual({ ok: true, calendars: [cal] })
    expect(calls[0]).toEqual(['calendar-calendars'])
  })

  test('events passes the window and calendar as separate arguments and parses events', async () => {
    const { run, calls } = runner(json({ ok: true, events: [event()] }))
    const result = await createCalendarClient(run).events({ from: '2026-11-10T00:00', to: '2026-11-11T00:00', calendarId: 'c1' })
    expect(result).toEqual({ ok: true, events: [event()] })
    expect(calls[0]).toEqual(['calendar-events', '--from', '2026-11-10T00:00', '--to', '2026-11-11T00:00', '--calendar-id', 'c1'])
  })

  test('events cuts the result at the maximum and accepts all-day dates', async () => {
    const many = Array.from({ length: MAX_EVENTS + 5 }, (_, i) => event({ id: `e${i}`, allDay: true, start: '2026-11-10', end: '2026-11-10' }))
    const result = await createCalendarClient(runner(json({ ok: true, events: many })).run).events({ from: '2026-11-10T00:00', to: '2026-11-11T00:00' })
    expect(result.ok && result.events.length).toBe(MAX_EVENTS)
  })

  test('events rejects a malformed event and an unreadable time in it', async () => {
    const bad = (extra: object) => runner(json({ ok: true, events: [{ ...event(), ...extra }] })).run
    const options = { from: '2026-11-10T00:00', to: '2026-11-11T00:00' }
    expect(await createCalendarClient(bad({ id: 5 })).events(options)).toEqual({ ok: false, reason: 'failed' })
    expect(await createCalendarClient(bad({ start: 'soon' })).events(options)).toEqual({ ok: false, reason: 'failed' })
    expect(await createCalendarClient(bad({ recurring: 'no' })).events(options)).toEqual({ ok: false, reason: 'failed' })
  })

  test('events refuses a bad or too-long window before spawning anything', async () => {
    const { run, calls } = runner(json({ ok: true, events: [] }))
    const client = createCalendarClient(run)
    expect(await client.events({ from: '2026-11-10T00:00', to: '2026-11-10T00:00' })).toEqual({ ok: false, reason: 'invalid' })
    expect(await client.events({ from: '2026-11-10T00:00', to: '2026-12-12T00:01' })).toEqual({ ok: false, reason: 'invalid' })
    expect(await client.events({ from: 'tomorrow', to: '2026-11-11T00:00' })).toEqual({ ok: false, reason: 'invalid' })
    expect(await client.events({ from: '2026-11-10T00:00', to: '2026-12-11T00:00' })).toMatchObject({ ok: true })
    expect(calls).toHaveLength(1)
  })

  test('get parses one event with its notes', async () => {
    const full = event({ notes: 'Bring the contract' })
    const { run, calls } = runner(json({ ok: true, event: full }))
    expect(await createCalendarClient(run).get('e1')).toEqual({ ok: true, event: full })
    expect(calls[0]).toEqual(['calendar-get', '--id', 'e1'])
  })

  test('create passes tricky text as single arguments and returns the id', async () => {
    const { run, calls } = runner(json({ ok: true, id: 'new1' }))
    const title = '--end "quoted"\nnew line 🎉'
    const result = await createCalendarClient(run).create({ title, start: '2026-11-10T12:00', end: '2026-11-10T13:00', calendarId: 'c1', location: '$(rm -rf)', notes: 'n' })
    expect(result).toEqual({ ok: true, id: 'new1' })
    expect(calls[0]).toEqual([
      'calendar-create', '--title', title, '--start', '2026-11-10T12:00', '--end', '2026-11-10T13:00',
      '--calendar-id', 'c1', '--location', '$(rm -rf)', '--notes', 'n',
    ])
  })

  test('create leaves out optional arguments that are absent', async () => {
    const { run, calls } = runner(json({ ok: true, id: 'x' }))
    await createCalendarClient(run).create({ title: 'Hi', start: '2026-11-10T12:00', end: '2026-11-10T13:00' })
    expect(calls[0]).toEqual(['calendar-create', '--title', 'Hi', '--start', '2026-11-10T12:00', '--end', '2026-11-10T13:00'])
  })

  test('create refuses invalid input before spawning anything', async () => {
    const { run, calls } = runner(json({ ok: true, id: 'x' }))
    const client = createCalendarClient(run)
    const ok = { title: 'Hi', start: '2026-11-10T12:00', end: '2026-11-10T13:00' }
    for (const bad of [
      { ...ok, title: '   ' },
      { ...ok, title: 'x'.repeat(201) },
      { ...ok, start: 'tomorrow' },
      { ...ok, end: '2026-11-10T12:00' },
      { ...ok, end: '2026-11-10T11:00' },
      { ...ok, notes: 'n'.repeat(2001) },
    ]) {
      expect(await client.create(bad)).toEqual({ ok: false, reason: 'invalid' })
    }
    expect(calls).toEqual([])
  })

  test('update passes only the given changes, and an empty location or notes clears it', async () => {
    const { run, calls } = runner(json({ ok: true }))
    const client = createCalendarClient(run)
    await client.update('e1', { start: '2026-11-10T13:00', end: '2026-11-10T14:00' })
    expect(calls[0]).toEqual(['calendar-update', '--id', 'e1', '--start', '2026-11-10T13:00', '--end', '2026-11-10T14:00'])
    await client.update('e1', { location: '', notes: '' })
    expect(calls[1]).toEqual(['calendar-update', '--id', 'e1', '--location', '', '--notes', ''])
  })

  test('update refuses nothing-to-change and invalid changes before spawning', async () => {
    const { run, calls } = runner(json({ ok: true }))
    const client = createCalendarClient(run)
    expect(await client.update('e1', {})).toEqual({ ok: false, reason: 'invalid' })
    expect(await client.update('', { title: 'x' })).toEqual({ ok: false, reason: 'invalid' })
    expect(await client.update('e1', { title: '' })).toEqual({ ok: false, reason: 'invalid' })
    expect(await client.update('e1', { start: 'soon' })).toEqual({ ok: false, reason: 'invalid' })
    expect(calls).toEqual([])
  })

  test('delete passes the id', async () => {
    const { run, calls } = runner(json({ ok: true }))
    expect(await createCalendarClient(run).delete('e1')).toEqual({ ok: true })
    expect(calls[0]).toEqual(['calendar-delete', '--id', 'e1'])
  })

  test.each(['denied', 'not_found', 'unknown_calendar', 'recurring', 'guests', 'all_day', 'read_only', 'failed'])('maps the failure reason %s', async (reason) => {
    expect(await createCalendarClient(runner(json({ ok: false, reason })).run).delete('e1')).toEqual({ ok: false, reason })
  })

  test('an unknown reason, bad JSON, a non-zero exit and a throwing runner all become failed', async () => {
    expect(await createCalendarClient(runner(json({ ok: false, reason: 'boom' })).run).delete('a')).toEqual({ ok: false, reason: 'failed' })
    expect(await createCalendarClient(runner('not json').run).delete('a')).toEqual({ ok: false, reason: 'failed' })
    expect(await createCalendarClient(runner(json({ ok: true }), 1).run).delete('a')).toEqual({ ok: false, reason: 'failed' })
    const throwing: RunHelper = async () => { throw new Error('spawn') }
    expect(await createCalendarClient(throwing).delete('a')).toEqual({ ok: false, reason: 'failed' })
  })

  test('without a runner every call is unavailable', async () => {
    const client = createCalendarClient(undefined)
    const unavailable = { ok: false, reason: 'unavailable' }
    expect(await client.status()).toEqual(unavailable)
    expect(await client.calendars()).toEqual(unavailable)
    expect(await client.events({ from: '2026-11-10T00:00', to: '2026-11-11T00:00' })).toEqual(unavailable)
    expect(await client.get('a')).toEqual(unavailable)
    expect(await client.create({ title: 'a', start: '2026-11-10T12:00', end: '2026-11-10T13:00' })).toEqual(unavailable)
    expect(await client.update('a', { title: 'b' })).toEqual(unavailable)
    expect(await client.delete('a')).toEqual(unavailable)
  })
})
