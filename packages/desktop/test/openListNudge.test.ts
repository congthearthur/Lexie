import { describe, expect, test } from 'vitest'
import type { Outbound } from '../src/channels/types'
import { createNudger } from '../src/openList/nudge'
import { createOpenListStore } from '../src/openList/store'
import type { OpenItem } from '../src/openList/types'

const DAY = 86_400_000
const NOW = new Date('2026-11-13T10:00').getTime()
const item = (n: number, daysAgo: number, extra: Partial<OpenItem> = {}): OpenItem => ({
  key: `k${n}`, side: 'me', who: `SECRET-WHO ${n}`, subject: `SECRET-SUBJECT ${n}`, kind: 'client', messageId: `acc1|${n}`, since: NOW - daysAgo * DAY, ...extra,
})

function setup(items: OpenItem[], opts: { quiet?: boolean; sendOk?: boolean } = {}) {
  let file: string | undefined
  const store = createOpenListStore({ load: () => file, save: (t) => { file = t }, now: () => NOW })
  for (const entry of items) store.add(entry)
  const sent: Outbound[] = []
  const nudger = createNudger({
    store, afterDays: () => 2, now: () => NOW, newId: () => 'n1', isQuiet: () => opts.quiet ?? false,
    send: async (message) => { sent.push(message); return opts.sendOk ?? true },
  })
  return { nudger, store, sent }
}

describe('nudges', () => {
  test('an item that has waited longer than the limit is nudged once; a second tick says nothing', async () => {
    const t = setup([item(1, 3)])
    await t.nudger.tick()
    await t.nudger.tick()
    expect(t.sent).toHaveLength(1)
    expect(t.sent[0]!.full).toContain('SECRET-WHO 1: SECRET-SUBJECT 1')
    expect(t.sent[0]!.full).toContain('3 days')
  })

  test('items that have not waited long enough, are muted, finished or on the other side are left alone', async () => {
    const t = setup([item(1, 1), item(2, 5, { mutedUntil: NOW + DAY }), item(3, 5, { doneAt: NOW }), item(4, 5, { side: 'them' })])
    await t.nudger.tick()
    expect(t.sent).toEqual([])
  })

  test('several due items go out as one message, oldest first', async () => {
    const t = setup([item(1, 3), item(2, 6)])
    await t.nudger.tick()
    expect(t.sent).toHaveLength(1)
    expect(t.sent[0]!.full.indexOf('SECRET-WHO 2')).toBeLessThan(t.sent[0]!.full.indexOf('SECRET-WHO 1'))
  })

  test('the safe text holds a count and a wait, never a name or a subject', async () => {
    const t = setup([item(1, 3), item(2, 4)])
    await t.nudger.tick()
    expect(t.sent[0]!.safe).toBe('2 emails have been waiting on you for more than 2 days.')
    expect(t.sent[0]!.safe).not.toContain('SECRET')
  })

  test('quiet hours or a pause send nothing and leave the items due', async () => {
    const t = setup([item(1, 3)], { quiet: true })
    await t.nudger.tick()
    expect(t.sent).toEqual([])
    expect(t.store.all()[0]!.nudgedAt).toBeUndefined()
  })

  test('a send that fails leaves them unnudged so the next tick tries again', async () => {
    const t = setup([item(1, 3)], { sendOk: false })
    await t.nudger.tick()
    expect(t.store.all()[0]!.nudgedAt).toBeUndefined()
  })
})
