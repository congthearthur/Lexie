import { describe, expect, test } from 'vitest'
import {
  addUsage,
  computeCostUsd,
  emptyMeter,
  isOverBudget,
  type ModelPricing,
  type Usage,
} from '../src/models'

const pricing: ModelPricing = {
  inputPerMTok: 4,
  outputPerMTok: 20,
  cacheReadPerMTok: 0.2,
  cacheWritePerMTok: 5,
}
const usage = (overrides: Partial<Usage> = {}): Usage => ({
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  ...overrides,
})

describe('computeCostUsd', () => {
  test('is zero for zero usage', () => {
    expect(computeCostUsd(usage(), pricing)).toBe(0)
  })

  test('prices input and output per million tokens', () => {
    const cost = computeCostUsd(
      usage({ inputTokens: 1_000_000, outputTokens: 1_000_000 }),
      pricing,
    )
    expect(cost).toBeCloseTo(24, 10)
  })

  test('prices cache reads and writes at their own rates', () => {
    const cost = computeCostUsd(
      usage({ cacheReadTokens: 1_000_000, cacheWriteTokens: 1_000_000 }),
      pricing,
    )
    expect(cost).toBeCloseTo(5.2, 10)
  })

  test('scales linearly for small token counts', () => {
    expect(computeCostUsd(usage({ outputTokens: 500 }), pricing)).toBeCloseTo(0.01, 10)
  })
})

describe('cost meter', () => {
  test('starts empty', () => {
    expect(emptyMeter).toEqual({ runs: 0, totalUsd: 0, usage: usage() })
  })

  test('adds a run without mutating the previous meter', () => {
    const before = emptyMeter
    const after = addUsage(before, usage({ inputTokens: 1_000_000 }), pricing)
    expect(after.runs).toBe(1)
    expect(after.totalUsd).toBeCloseTo(4, 10)
    expect(before).toEqual({ runs: 0, totalUsd: 0, usage: usage() })
  })

  test('accumulates token totals across runs', () => {
    const once = addUsage(emptyMeter, usage({ inputTokens: 10, outputTokens: 5 }), pricing)
    const twice = addUsage(once, usage({ inputTokens: 1, cacheReadTokens: 7 }), pricing)
    expect(twice.usage).toEqual(
      usage({ inputTokens: 11, outputTokens: 5, cacheReadTokens: 7 }),
    )
    expect(twice.runs).toBe(2)
  })

  test('reports when spend reaches the cap', () => {
    const meter = addUsage(emptyMeter, usage({ inputTokens: 1_000_000 }), pricing)
    expect(isOverBudget(meter, 5)).toBe(false)
    expect(isOverBudget(meter, 4)).toBe(true)
  })
})
