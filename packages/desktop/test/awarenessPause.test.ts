import { describe, expect, test, vi } from 'vitest'
import { createPauseControl, pauseUntil, PAUSE_OPTIONS, TOMORROW_HOUR } from '../src/awareness/pause'

const at = (day: number, hour: number, minute = 0): Date => new Date(2026, 10, day, hour, minute)

describe('pauseUntil', () => {
  test('15 minutes and 1 hour add to now', () => {
    expect(pauseUntil('15 minutes', at(5, 9))).toBe(at(5, 9, 15).getTime())
    expect(pauseUntil('1 hour', at(5, 9))).toBe(at(5, 10).getTime())
  })

  test('until tomorrow is 07:00 the next day', () => {
    expect(TOMORROW_HOUR).toBe(7)
    expect(pauseUntil('Until tomorrow', at(5, 22, 30))).toBe(at(6, 7).getTime())
    expect(pauseUntil('Until tomorrow', at(5, 7, 0))).toBe(at(6, 7).getTime())
  })

  test('after midnight, tomorrow morning is the same morning', () => {
    expect(pauseUntil('Until tomorrow', at(6, 0, 30))).toBe(at(6, 7).getTime())
    expect(pauseUntil('Until tomorrow', at(6, 6, 59))).toBe(at(6, 7).getTime())
  })

  test('the options are exactly the three offered', () => {
    expect(PAUSE_OPTIONS).toEqual(['15 minutes', '1 hour', 'Until tomorrow'])
  })
})

function setup() {
  let clock = at(5, 9).getTime()
  const loop = { pause: vi.fn(), resume: vi.fn() }
  const notify = vi.fn()
  const control = createPauseControl({ loop, now: () => clock, notify })
  return { control, loop, notify, tick: (ms: number) => (clock += ms), clock: () => clock }
}

describe('createPauseControl', () => {
  test('a pause chosen by the user pauses the loop until then and tells the notch', () => {
    const { control, loop, notify, clock } = setup()
    control.pauseFor('1 hour')
    expect(loop.pause).toHaveBeenLastCalledWith(clock() + 60 * 60_000)
    expect(control.userPausedUntil()).toBe(clock() + 60 * 60_000)
    expect(notify).toHaveBeenCalled()
  })

  test('resume ends it', () => {
    const { control, loop } = setup()
    control.pauseFor('1 hour')
    control.resume()
    expect(loop.resume).toHaveBeenCalled()
    expect(control.userPausedUntil()).toBeUndefined()
  })

  test('a second pause replaces the first', () => {
    const { control, loop, clock } = setup()
    control.pauseFor('Until tomorrow')
    control.pauseFor('15 minutes')
    expect(loop.pause).toHaveBeenLastCalledWith(clock() + 15 * 60_000)
  })

  test('locking the screen pauses for good, and unlocking returns to the pause the user chose, not to running', () => {
    const { control, loop, clock } = setup()
    control.pauseFor('1 hour')
    control.setPowerPaused(true)
    expect(loop.pause).toHaveBeenLastCalledWith(Infinity)
    control.setPowerPaused(false)
    expect(loop.pause).toHaveBeenLastCalledWith(clock() + 60 * 60_000)
    expect(loop.resume).not.toHaveBeenCalled()
  })

  test('unlocking with no user pause resumes', () => {
    const { control, loop } = setup()
    control.setPowerPaused(true)
    control.setPowerPaused(false)
    expect(loop.resume).toHaveBeenCalledOnce()
  })

  test('resuming while the screen is locked stays paused until unlock', () => {
    const { control, loop } = setup()
    control.pauseFor('1 hour')
    control.setPowerPaused(true)
    control.resume()
    expect(loop.resume).not.toHaveBeenCalled()
    control.setPowerPaused(false)
    expect(loop.resume).toHaveBeenCalledOnce()
  })

  test('a pause that ran out while the screen was locked is over at unlock', () => {
    const { control, loop, tick } = setup()
    control.pauseFor('15 minutes')
    control.setPowerPaused(true)
    tick(20 * 60_000)
    control.setPowerPaused(false)
    expect(loop.resume).toHaveBeenCalledOnce()
    expect(control.userPausedUntil()).toBeUndefined()
  })

  test('userPausedUntil is undefined once the time has passed', () => {
    const { control, tick } = setup()
    control.pauseFor('15 minutes')
    tick(16 * 60_000)
    expect(control.userPausedUntil()).toBeUndefined()
  })
})
