import { describe, expect, test } from 'vitest'
import { AUTO_ORDER, EXPRESSIONS } from '../src/notch/expressions'

const NAMES = ['idle', 'thinking', 'happy', 'annoyed', 'angry', 'sleepy'] as const
const EMOTIONS = ['idle', 'thinking', 'happy', 'annoyed', 'angry'] as const // sleep is a state, not a mood

describe('EXPRESSIONS', () => {
  test('has all six expressions with finite values', () => {
    for (const name of NAMES) {
      const e = EXPRESSIONS[name]
      for (const value of Object.values(e).flat()) expect(Number.isFinite(value)).toBe(true)
      expect(e.color).toHaveLength(3)
    }
  })

  test('carries each expression mainly in the eyes', () => {
    expect(EXPRESSIONS.happy.happy).toBe(1)
    expect(EXPRESSIONS.thinking.rings).toBe(1)
    const slants = EMOTIONS.map((n) => EXPRESSIONS[n].slantL)
    expect(EXPRESSIONS.angry.slantL).toBe(Math.max(...slants))
    const opens = EMOTIONS.map((n) => Math.min(EXPRESSIONS[n].openL, EXPRESSIONS[n].openR))
    expect(Math.min(EXPRESSIONS.annoyed.openL, EXPRESSIONS.annoyed.openR)).toBe(Math.min(...opens))
    expect(EXPRESSIONS.angry.shake).toBe(1)
  })

  test('the values match the approved mockup', () => {
    expect(EXPRESSIONS.angry).toMatchObject({ openL: 0.78, slantL: 26, browYL: 2.2, glow: 2, color: [255, 40, 25] })
    expect(EXPRESSIONS.thinking).toMatchObject({ openR: 0.58, browYR: -3.8, headRoll: 7, gazeBiasX: 4, gazeBiasY: -3 })
  })
})

describe('sleepy', () => {
  test('is the owner-chosen "nodding off": heavy half-lids, a drooping tilted head, dim and quiet', () => {
    const e = EXPRESSIONS.sleepy
    expect(e.openL).toBeGreaterThan(0.1)
    expect(e.openL).toBeLessThan(0.5)
    expect(e.openR).toBe(e.openL)
    expect(e.headRoll).toBeLessThan(-3)
    expect(e.headY).toBeGreaterThan(1.5)
    expect(e.glow).toBeLessThan(EXPRESSIONS.idle.glow)
    expect(e.rings).toBe(0)
    expect(e.shake).toBe(0)
    expect(e.gazeAmplitude).toBe(0)
  })

  test('is never part of the personality cycle', () => {
    expect(AUTO_ORDER).not.toContain('sleepy')
  })
})

describe('AUTO_ORDER', () => {
  test('cycles idle, happy and annoyed only, as the owner chose', () => {
    expect(AUTO_ORDER).toEqual(['idle', 'happy', 'idle', 'annoyed'])
    expect(AUTO_ORDER).not.toContain('thinking')
    expect(AUTO_ORDER).not.toContain('angry')
  })
})
