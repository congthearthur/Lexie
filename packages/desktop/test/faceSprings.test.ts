import { describe, expect, test } from 'vitest'
import { createSpring, kickSpring, stepSpring, type Spring } from '../src/notch/springs'

const run = (spring: Spring, seconds: number, dt = 1 / 60): Spring => {
  let s = spring
  for (let t = 0; t < seconds; t += dt) s = stepSpring(s, dt)
  return s
}

describe('springs', () => {
  test('settle on their target', () => {
    const s = run({ ...createSpring(0, 520, 30), target: 5 }, 2)
    expect(s.x).toBeCloseTo(5, 3)
    expect(Math.abs(s.v)).toBeLessThan(0.01)
  })

  test('overshoot when underdamped (the little bounce)', () => {
    let s = { ...createSpring(0, 70, 11), target: 1 }
    let peak = 0
    for (let i = 0; i < 240; i++) {
      s = stepSpring(s, 1 / 60)
      peak = Math.max(peak, s.x)
    }
    expect(peak).toBeGreaterThan(1.02)
  })

  test('stay finite for a huge frame gap', () => {
    const s = stepSpring({ ...createSpring(0, 900, 48), target: 10 }, 5)
    expect(Number.isFinite(s.x) && Number.isFinite(s.v)).toBe(true)
    expect(Math.abs(s.x)).toBeLessThan(100)
  })

  test('never change the spring they were given', () => {
    const before = Object.freeze({ ...createSpring(0, 260, 18), target: 1 })
    const after = stepSpring(before, 1 / 60)
    expect(after).not.toBe(before)
    expect(before.x).toBe(0)
  })

  test('a kick jumps the value but keeps the target', () => {
    const s = kickSpring({ ...createSpring(1, 260, 18), target: 1 }, 1.045)
    expect(s.x).toBe(1.045)
    expect(s.target).toBe(1)
    expect(run(s, 2).x).toBeCloseTo(1, 3)
  })
})
