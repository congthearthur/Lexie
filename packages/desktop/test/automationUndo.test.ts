import { describe, expect, test } from 'vitest'
import { createUndoLog, UNDO_TTL_MS } from '../src/automations/undo'

const DAY = 86_400_000
function setup(restore: (from: string, to: string) => Promise<{ ok: true; to: string } | { ok: false; reason: 'exists' | 'gone' | 'outside' | 'failed' }> = async (_f, to) => ({ ok: true, to })) {
  let file: string | null = null
  let clock = new Date(2026, 10, 11, 12, 0).getTime()
  let n = 0
  const calls: [string, string][] = []
  const make = () => createUndoLog({ io: { read: () => file, write: (t) => { file = t } }, client: { restore: async (f, t) => { calls.push([f, t]); return restore(f, t) } }, now: () => clock, newId: () => `u${++n}` })
  return { log: make(), reload: make, calls, file: () => file, advance: (ms: number) => { clock += ms } }
}

describe('the undo log', () => {
  test('a recorded batch is listed with its label, time and count, also after a restart', () => {
    const t = setup()
    const id = t.log.record({ label: 'Tidied Desktop', moves: [{ from: '/a/x.png', to: '/a/Screenshots/x.png' }, { from: '/a/y.png', to: '/a/Screenshots/y.png' }] })
    expect(t.reload().list()).toEqual([{ id, label: 'Tidied Desktop', at: expect.any(Number), count: 2 }])
  })

  test('undo moves every file back (to, from) and the batch is gone afterwards', async () => {
    const t = setup()
    const id = t.log.record({ label: 'L', moves: [{ from: '/a/x.png', to: '/a/S/x.png' }, { from: '/a/y.png', to: '/a/S/y.png' }] })
    expect(await t.log.undo(id)).toEqual({ restored: 2, skipped: 0 })
    expect(t.calls).toEqual([['/a/S/x.png', '/a/x.png'], ['/a/S/y.png', '/a/y.png']])
    expect(t.log.list()).toEqual([])
    expect(await t.log.undo(id)).toEqual({ restored: 0, skipped: 0 })
  })

  test('a file whose old spot is taken or that has gone is skipped and counted, the rest are restored', async () => {
    const t = setup(async (from, to) => (from.includes('y') ? { ok: false, reason: 'exists' } : { ok: true, to }))
    const id = t.log.record({ label: 'L', moves: [{ from: '/a/x.png', to: '/a/S/x.png' }, { from: '/a/y.png', to: '/a/S/y.png' }] })
    expect(await t.log.undo(id)).toEqual({ restored: 1, skipped: 1 })
  })

  test('batches are forgotten after 7 days', () => {
    const t = setup()
    t.log.record({ label: 'L', moves: [{ from: '/a/x', to: '/a/S/x' }] })
    t.advance(UNDO_TTL_MS - 1000)
    expect(t.log.list()).toHaveLength(1)
    t.advance(2000)
    expect(t.log.list()).toEqual([])
    expect(t.reload().list()).toEqual([])
    expect(UNDO_TTL_MS).toBe(7 * DAY)
  })

  test('an unreadable file starts empty', () => {
    let file: string | null = '{bad'
    const log = createUndoLog({ io: { read: () => file, write: (t) => { file = t } }, client: { restore: async (_f, to) => ({ ok: true, to }) }, now: () => 0, newId: () => 'u' })
    expect(log.list()).toEqual([])
  })
})
