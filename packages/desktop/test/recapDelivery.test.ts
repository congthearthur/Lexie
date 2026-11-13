import { describe, expect, test, vi } from 'vitest'
import type { Outbound } from '../src/channels/types'
import type { SortedItem } from '../src/mailSort/types'
import { createRecapClock } from '../src/recap/clock'
import { createRecapDelivery } from '../src/recap/delivery'

const item = (n: number, extra: Partial<SortedItem> = {}): SortedItem => ({
  id: `acc1|${n}`, level: 'important', kind: 'client', reason: 'r', fromName: `Sender ${n}`, fromAddress: `s${n}@example.com`,
  subject: `Subject ${n}`, account: 'Gmail', failed: false, date: '2026-11-12T20:00', ...extra,
})

function setup(opts: { items?: SortedItem[]; active?: boolean; sendOk?: boolean } = {}) {
  let pending = opts.items ?? [item(1)]
  const state = { active: opts.active ?? true, sendOk: opts.sendOk ?? true }
  const sent: Outbound[] = []
  const forgotten: string[][] = []
  const delivery = createRecapDelivery({
    isActive: () => state.active,
    peek: () => pending,
    forget: (ids) => { forgotten.push([...ids]); pending = pending.filter((entry) => !ids.includes(entry.id)) },
    waiting: () => [],
    slots: () => ['08:00', '13:00'],
    overnightFrom: () => '19:00',
    now: () => new Date('2026-11-13T08:00').getTime(),
    newId: () => 'r1',
    send: async (message) => { sent.push(message); return state.sendOk },
  })
  return { delivery, sent, forgotten, state }
}

describe('recap delivery', () => {
  test('sends one recap with a full and a safe text, then forgets exactly the items it covered', async () => {
    const t = setup({ items: [item(1), item(2, { date: '2026-11-12T15:00' })] })
    expect(await t.delivery.deliver('2026-11-13@08:00')).toBe(true)
    expect(t.sent).toHaveLength(1)
    expect(t.sent[0]).toMatchObject({ id: 'r1', kind: 'recap' })
    expect(t.sent[0]!.full).toContain('Subject 1')
    expect(t.sent[0]!.safe).not.toContain('Subject')
    expect(t.forgotten).toEqual([['acc1|1', 'acc1|2']])
  })

  test('nothing to say uses the slot up without sending', async () => {
    const t = setup({ items: [] })
    expect(await t.delivery.deliver('2026-11-13@08:00')).toBe(true)
    expect(t.sent).toEqual([])
  })

  test('paused or switched off: not delivered and the slot is not used up', async () => {
    const t = setup({ active: false })
    expect(await t.delivery.deliver('2026-11-13@08:00')).toBe(false)
    expect(t.sent).toEqual([])
  })

  test('a channel that could not send keeps the mail for the next try', async () => {
    const t = setup({ sendOk: false })
    expect(await t.delivery.deliver('2026-11-13@08:00')).toBe(false)
    expect(t.forgotten).toEqual([])
  })

  test('the spam it counted travels with the recap for the Move to Junk chip', async () => {
    const t = setup({ items: [item(1), item(2, { level: 'spam' })] })
    await t.delivery.deliver('2026-11-13@08:00')
    expect(t.sent[0]!.spamIds).toEqual(['acc1|2'])
  })
})

describe('recap clock', () => {
  function clockSetup(nowLocal: string, last?: string) {
    let saved = last
    const deliver = vi.fn(async () => true)
    const clock = createRecapClock({ slots: () => ['08:00', '13:00'], nowLocal: () => nowLocal, load: () => saved, save: (key) => { saved = key }, deliver })
    return { clock, deliver, saved: () => saved }
  }

  test('a Mac that slept through 08:00 and wakes at 09:30 gets one recap, and not again', async () => {
    const t = clockSetup('2026-11-13T09:30')
    await t.clock.tick()
    await t.clock.tick()
    expect(t.deliver).toHaveBeenCalledTimes(1)
    expect(t.deliver).toHaveBeenCalledWith('2026-11-13@08:00')
    expect(t.saved()).toBe('2026-11-13@08:00')
  })

  test('after a restart the saved key stops a second recap for the same slot', async () => {
    const t = clockSetup('2026-11-13T09:30', '2026-11-13@08:00')
    await t.clock.tick()
    expect(t.deliver).not.toHaveBeenCalled()
    expect(t.clock.isDue()).toBe(false)
  })

  test('a recap that cannot be shown leaves the slot due', async () => {
    let saved: string | undefined
    const clock = createRecapClock({ slots: () => ['08:00'], nowLocal: () => '2026-11-13T08:05', load: () => saved, save: (k) => { saved = k }, deliver: async () => false })
    await clock.tick()
    expect(saved).toBeUndefined()
    expect(clock.isDue()).toBe(true)
  })
})
