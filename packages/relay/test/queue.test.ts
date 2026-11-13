import { describe, expect, test } from 'vitest'
import { createQueue, MAX_QUEUED_PER_DEVICE } from '../src/queue'

function setup(ttlMs = 600_000) {
  const clock = { now: 1_000 }
  return { clock, queue: createQueue<string>({ now: () => clock.now, ttlMs }) }
}

describe('queue', () => {
  test('hands over what was pushed once, in order, and keeps nothing after', () => {
    const { queue } = setup()
    queue.push('d1', 'a')
    queue.push('d1', 'b')
    expect(queue.take('d1', 10)).toEqual(['a', 'b'])
    expect(queue.take('d1', 10)).toEqual([])
  })

  test('keeps devices apart', () => {
    const { queue } = setup()
    queue.push('d1', 'a')
    expect(queue.take('d2', 10)).toEqual([])
    expect(queue.take('d1', 10)).toEqual(['a'])
  })

  test('items older than the expiry are never returned', () => {
    const { queue, clock } = setup(600_000)
    queue.push('d1', 'old')
    clock.now += 600_001
    queue.push('d1', 'new')
    expect(queue.take('d1', 10)).toEqual(['new'])
  })

  test('take respects the maximum and leaves the rest', () => {
    const { queue } = setup()
    for (const item of ['a', 'b', 'c']) queue.push('d1', item)
    expect(queue.take('d1', 2)).toEqual(['a', 'b'])
    expect(queue.take('d1', 2)).toEqual(['c'])
  })

  test('a device that never collects cannot grow the queue without end', () => {
    const { queue } = setup()
    for (let n = 0; n < MAX_QUEUED_PER_DEVICE + 10; n += 1) queue.push('d1', String(n))
    const all = queue.take('d1', 10_000)
    expect(all).toHaveLength(MAX_QUEUED_PER_DEVICE)
    expect(all[0]).toBe('10')
  })

  test('a waiter is told when something arrives for its device', async () => {
    const { queue } = setup()
    const waiting = queue.waitFor('d1', 5_000)
    queue.push('d1', 'x')
    await expect(waiting).resolves.toBe(true)
    await expect(queue.waitFor('d1', 5)).resolves.toBe(false)
  })
})
