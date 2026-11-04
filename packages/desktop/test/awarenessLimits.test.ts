import { describe, expect, test } from 'vitest'
import {
  AWARENESS_CAP_FRACTION,
  COOLDOWN_MS,
  createCallLimiter,
  MAX_CALLS_PER_HOUR,
  MIN_CALL_INTERVAL_MS,
} from '../src/awareness/limits'

const HOUR = 60 * 60_000

describe('createCallLimiter', () => {
  test('allows the first call', () => {
    expect(createCallLimiter().canCallNow(0)).toBe('ok')
  })

  test('asks the caller to wait inside the minimum interval, then allows again', () => {
    const limiter = createCallLimiter()
    limiter.record(['a'], 0)
    expect(limiter.canCallNow(MIN_CALL_INTERVAL_MS - 1)).toBe('too_soon')
    expect(limiter.canCallNow(MIN_CALL_INTERVAL_MS)).toBe('ok')
  })

  test('stops after the hourly maximum and lets old calls age out', () => {
    const limiter = createCallLimiter()
    for (let i = 0; i < MAX_CALLS_PER_HOUR; i++) limiter.record([`k${i}`], i * MIN_CALL_INTERVAL_MS)
    const now = MAX_CALLS_PER_HOUR * MIN_CALL_INTERVAL_MS
    expect(limiter.canCallNow(now)).toBe('hourly_limit')
    expect(limiter.canCallNow(HOUR + MIN_CALL_INTERVAL_MS)).toBe('ok')
  })

  test('cools a key down for 30 minutes after it was recorded', () => {
    const limiter = createCallLimiter()
    limiter.record(['page'], 0)
    expect(limiter.isCoolingDown('page', COOLDOWN_MS - 1)).toBe(true)
    expect(limiter.isCoolingDown('page', COOLDOWN_MS)).toBe(false)
    expect(limiter.isCoolingDown('other', 1)).toBe(false)
  })

  test('starts a cooldown for every key recorded in one call', () => {
    const limiter = createCallLimiter()
    limiter.record(['content', 'item-reply', 'item-summary'], 0)
    for (const key of ['content', 'item-reply', 'item-summary']) {
      expect(limiter.isCoolingDown(key, 1000)).toBe(true)
    }
  })

  test('counts a multi-key record as one call', () => {
    const limiter = createCallLimiter()
    for (let i = 0; i < MAX_CALLS_PER_HOUR - 1; i++) limiter.record(['a', 'b', 'c'], i * MIN_CALL_INTERVAL_MS)
    expect(limiter.canCallNow((MAX_CALLS_PER_HOUR - 1) * MIN_CALL_INTERVAL_MS)).toBe('ok')
  })

  test('checking never records anything', () => {
    const limiter = createCallLimiter()
    limiter.canCallNow(0)
    limiter.isCoolingDown('x', 0)
    expect(limiter.canCallNow(1)).toBe('ok')
  })
})

test('awareness stops at 80% of the monthly cap', () => {
  expect(AWARENESS_CAP_FRACTION).toBe(0.8)
})

describe('coolDown', () => {
  test('starts a cooldown for one key without counting as a model call', () => {
    const limiter = createCallLimiter()
    limiter.coolDown('a', 0)
    expect(limiter.isCoolingDown('a', 1)).toBe(true)
    expect(limiter.isCoolingDown('b', 1)).toBe(false)
    expect(limiter.isCoolingDown('a', COOLDOWN_MS)).toBe(false)
    expect(limiter.canCallNow(1)).toBe('ok')
  })
})
