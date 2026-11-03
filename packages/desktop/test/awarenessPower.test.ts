import { describe, expect, test, vi } from 'vitest'
import { createPowerGate } from '../src/awareness/power'

function setup() {
  const pause = vi.fn()
  const resume = vi.fn()
  return { gate: createPowerGate({ pause, resume }), pause, resume }
}

describe('createPowerGate', () => {
  test('pauses on lock and resumes on unlock', () => {
    const { gate, pause, resume } = setup()
    gate.lock()
    expect(pause).toHaveBeenLastCalledWith(Infinity)
    gate.unlock()
    expect(resume).toHaveBeenCalledTimes(1)
  })

  test('pauses on suspend and resumes on wake', () => {
    const { gate, pause, resume } = setup()
    gate.suspend()
    expect(pause).toHaveBeenLastCalledWith(Infinity)
    gate.wake()
    expect(resume).toHaveBeenCalledTimes(1)
  })

  test('waking from sleep while the screen is still locked stays paused', () => {
    const { gate, pause, resume } = setup()
    gate.lock()
    gate.suspend()
    gate.wake()
    expect(resume).not.toHaveBeenCalled()
    expect(pause).toHaveBeenLastCalledWith(Infinity)
    gate.unlock()
    expect(resume).toHaveBeenCalledTimes(1)
  })

  test('unlocking while the Mac is still asleep stays paused', () => {
    const { gate, resume } = setup()
    gate.suspend()
    gate.lock()
    gate.unlock()
    expect(resume).not.toHaveBeenCalled()
    gate.wake()
    expect(resume).toHaveBeenCalledTimes(1)
  })

  test('a wake or unlock that was never preceded by a lock does not resume twice', () => {
    const { gate, resume } = setup()
    gate.wake()
    gate.unlock()
    expect(resume).not.toHaveBeenCalled()
  })
})
