import { describe, expect, test } from 'vitest'
import { createSummaryClock, dueSlot } from '../src/mailSort/summaryClock'

const SLOTS = ['08:00', '18:00']

describe('dueSlot', () => {
  test('nothing is due before the first slot of the day', () => {
    expect(dueSlot('2026-11-05T07:59', SLOTS, undefined)).toBeUndefined()
  })

  test('the slot that has just passed is due once', () => {
    expect(dueSlot('2026-11-05T08:05', SLOTS, undefined)).toEqual({ key: '2026-11-05@08:00', slot: '08:00' })
    expect(dueSlot('2026-11-05T08:05', SLOTS, '2026-11-05@08:00')).toBeUndefined()
  })

  test('a missed morning slot is skipped when the evening one is already due: only the latest is caught up', () => {
    expect(dueSlot('2026-11-05T19:00', SLOTS, '2026-11-04@18:00')).toEqual({ key: '2026-11-05@18:00', slot: '18:00' })
  })

  test('after delivering the evening summary nothing is due until the next morning', () => {
    expect(dueSlot('2026-11-05T23:00', SLOTS, '2026-11-05@18:00')).toBeUndefined()
    expect(dueSlot('2026-11-06T07:00', SLOTS, '2026-11-05@18:00')).toBeUndefined()
    expect(dueSlot('2026-11-06T08:00', SLOTS, '2026-11-05@18:00')).toEqual({ key: '2026-11-06@08:00', slot: '08:00' })
  })

  test('moving a slot earlier never delivers a summary that was already delivered', () => {
    expect(dueSlot('2026-11-05T10:00', ['07:00', '18:00'], '2026-11-05@08:00')).toBeUndefined()
  })

  test('no slots means no summaries', () => {
    expect(dueSlot('2026-11-05T12:00', [], undefined)).toBeUndefined()
  })
})

describe('createSummaryClock', () => {
  function setup(now: string, delivered: boolean = true) {
    let last: string | undefined
    const calls: string[] = []
    const state = { now, delivered }
    const clock = createSummaryClock({
      slots: () => SLOTS,
      nowLocal: () => state.now,
      load: () => last,
      save: (key) => { last = key },
      deliver: (key) => { calls.push(key); return state.delivered },
    })
    return { clock, calls, state, last: () => last }
  }

  test('isDue says whether a slot is waiting, without delivering it', () => {
    const { clock, calls, state } = setup('2026-11-05T07:00')
    expect(clock.isDue()).toBe(false)
    state.now = '2026-11-05T09:30'
    expect(clock.isDue()).toBe(true)
    expect(calls).toEqual([])
    clock.tick()
    expect(clock.isDue()).toBe(false)
  })

  test('delivers a due slot once and remembers it', () => {
    const { clock, calls, last } = setup('2026-11-05T09:30')
    clock.tick()
    clock.tick()
    expect(calls).toEqual(['2026-11-05@08:00'])
    expect(last()).toBe('2026-11-05@08:00')
  })

  test('a delivery that is not possible (paused, switch off) does not use the slot up', () => {
    const { clock, calls, state, last } = setup('2026-11-05T09:30', false)
    clock.tick()
    expect(last()).toBeUndefined()
    state.delivered = true
    clock.tick()
    expect(calls).toEqual(['2026-11-05@08:00', '2026-11-05@08:00'])
    expect(last()).toBe('2026-11-05@08:00')
  })
})
