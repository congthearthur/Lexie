import { describe, expect, test } from 'vitest'
import {
  createRemindersClient,
  MAX_REMINDERS,
  MAX_TITLE_CHARS,
} from '../src/connectors/reminders/client'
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

describe('createRemindersClient', () => {
  test('status parses each known value', async () => {
    for (const status of ['granted', 'denied', 'not-determined', 'restricted']) {
      const { run } = runner(json({ ok: true, status }))
      expect(await createRemindersClient(run).status()).toEqual({ ok: true, status })
    }
  })

  test('status with an unknown value is a failure, never a throw', async () => {
    const { run } = runner(json({ ok: true, status: 'weird' }))
    expect(await createRemindersClient(run).status()).toEqual({ ok: false, reason: 'failed' })
  })

  test('lists parses ids and names', async () => {
    const { run, calls } = runner(json({ ok: true, lists: [{ id: 'a', name: 'Reminders', source: 'iCloud', isDefault: true }, { id: 'b', name: 'Work' }] }))
    expect(await createRemindersClient(run).lists()).toEqual({
      ok: true,
      lists: [{ id: 'a', name: 'Reminders', source: 'iCloud', isDefault: true }, { id: 'b', name: 'Work', source: '', isDefault: false }],
    })
    expect(calls[0]).toEqual(['reminders-lists'])
  })

  test('list passes the filters as separate arguments and parses reminders', async () => {
    const item = { id: 'r1', title: 'Call', notes: '', due: '2026-11-13T09:00', list: 'Work', completed: false }
    const { run, calls } = runner(json({ ok: true, reminders: [item] }))
    const result = await createRemindersClient(run).list({ list: 'Work', from: '2026-11-13T00:00', to: '2026-11-14T00:00' })
    expect(result).toEqual({ ok: true, reminders: [item] })
    expect(calls[0]).toEqual(['reminders-list', '--list', 'Work', '--from', '2026-11-13T00:00', '--to', '2026-11-14T00:00'])
  })

  test('list cuts the result at the maximum', async () => {
    const many = Array.from({ length: MAX_REMINDERS + 20 }, (_, i) => ({
      id: `r${i}`, title: 't', notes: '', due: null, list: 'L', completed: false,
    }))
    const { run } = runner(json({ ok: true, reminders: many }))
    const result = await createRemindersClient(run).list({})
    expect(result.ok && result.reminders.length).toBe(MAX_REMINDERS)
  })

  test('list rejects a malformed reminder', async () => {
    const { run } = runner(json({ ok: true, reminders: [{ id: 1 }] }))
    expect(await createRemindersClient(run).list({})).toEqual({ ok: false, reason: 'failed' })
  })

  test('create passes tricky text as single arguments and returns the id', async () => {
    const { run, calls } = runner(json({ ok: true, id: 'new1' }))
    const title = '--due "quoted"\nnew line 🎉'
    const result = await createRemindersClient(run).create({ title, notes: '$(rm -rf)', due: '2026-11-13T09:00', listId: 'list-7' })
    expect(result).toEqual({ ok: true, id: 'new1' })
    expect(calls[0]).toEqual([
      'reminders-create', '--title', title, '--notes', '$(rm -rf)', '--due', '2026-11-13T09:00', '--list-id', 'list-7',
    ])
  })

  test('create leaves out optional arguments that are absent', async () => {
    const { run, calls } = runner(json({ ok: true, id: 'x' }))
    await createRemindersClient(run).create({ title: 'Hi' })
    expect(calls[0]).toEqual(['reminders-create', '--title', 'Hi'])
  })

  test('create refuses an oversized or empty title before spawning anything', async () => {
    const { run, calls } = runner(json({ ok: true, id: 'x' }))
    const client = createRemindersClient(run)
    expect(await client.create({ title: 'x'.repeat(MAX_TITLE_CHARS + 1) })).toEqual({ ok: false, reason: 'invalid' })
    expect(await client.create({ title: '   ' })).toEqual({ ok: false, reason: 'invalid' })
    expect(await client.create({ title: 'ok', due: 'tomorrow' })).toEqual({ ok: false, reason: 'invalid' })
    expect(calls).toEqual([])
  })

  test('get fetches one reminder by id, open or not', async () => {
    const item = { id: 'r9', title: 'Renew passport', notes: '', due: null, list: 'Home', completed: false }
    const { run, calls } = runner(json({ ok: true, reminder: item }))
    expect(await createRemindersClient(run).get('r9')).toEqual({ ok: true, reminder: item })
    expect(calls[0]).toEqual(['reminders-get', '--id', 'r9'])
  })

  test('get rejects a malformed reminder and maps not_found', async () => {
    expect(await createRemindersClient(runner(json({ ok: true, reminder: { id: 1 } })).run).get('a')).toEqual({ ok: false, reason: 'failed' })
    expect(await createRemindersClient(runner(json({ ok: false, reason: 'not_found' })).run).get('a')).toEqual({ ok: false, reason: 'not_found' })
  })

  test('complete passes the id', async () => {
    const { run, calls } = runner(json({ ok: true }))
    expect(await createRemindersClient(run).complete('abc')).toEqual({ ok: true })
    expect(calls[0]).toEqual(['reminders-complete', '--id', 'abc'])
  })

  test.each(['denied', 'not_found', 'unknown_list', 'failed'])('maps the failure reason %s', async (reason) => {
    const { run } = runner(json({ ok: false, reason }))
    expect(await createRemindersClient(run).complete('a')).toEqual({ ok: false, reason })
  })

  test('an unknown failure reason, bad JSON, non-zero exit and a throwing runner all become failed', async () => {
    expect(await createRemindersClient(runner(json({ ok: false, reason: 'boom' })).run).complete('a')).toEqual({ ok: false, reason: 'failed' })
    expect(await createRemindersClient(runner('not json').run).complete('a')).toEqual({ ok: false, reason: 'failed' })
    expect(await createRemindersClient(runner(json({ ok: true }), 1).run).complete('a')).toEqual({ ok: false, reason: 'failed' })
    const throwing: RunHelper = async () => { throw new Error('spawn') }
    expect(await createRemindersClient(throwing).complete('a')).toEqual({ ok: false, reason: 'failed' })
  })

  test('without a runner every call is unavailable', async () => {
    const client = createRemindersClient(undefined)
    const unavailable = { ok: false, reason: 'unavailable' }
    expect(await client.status()).toEqual(unavailable)
    expect(await client.lists()).toEqual(unavailable)
    expect(await client.list({})).toEqual(unavailable)
    expect(await client.create({ title: 'a' })).toEqual(unavailable)
    expect(await client.complete('a')).toEqual(unavailable)
    expect(await client.get('a')).toEqual(unavailable)
  })
})
