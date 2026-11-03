import { describe, expect, test } from 'vitest'
import { selectModel, type ModelRoute } from '../src/models'

const routes: readonly ModelRoute[] = [
  {
    tier: 'deep',
    modelId: 'deep-us',
    provider: { id: 'us', region: 'us', zeroRetention: true, hasDpa: true },
  },
  {
    tier: 'deep',
    modelId: 'deep-eu',
    provider: { id: 'eu', region: 'eu', zeroRetention: true, hasDpa: true },
  },
  {
    tier: 'light',
    modelId: 'light-us',
    provider: { id: 'us', region: 'us', zeroRetention: false, hasDpa: false },
  },
]

describe('selectModel', () => {
  test('returns the first route for the tier that policy allows', () => {
    const result = selectModel(routes, 'deep', 'personal')
    expect(result.ok && result.route.modelId).toBe('deep-us')
  })

  test('skips routes the policy blocks and falls back in order', () => {
    const result = selectModel(routes, 'deep', 'confidential')
    expect(result.ok && result.route.modelId).toBe('deep-eu')
  })

  test('fails with the reasons when no route is allowed', () => {
    const result = selectModel(routes, 'light', 'work')
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.reasons.length).toBeGreaterThan(0)
    }
  })

  test('fails when the tier has no routes', () => {
    const result = selectModel(routes, 'standard', 'personal')
    expect(result.ok).toBe(false)
  })

  test('does not mutate the routes it is given', () => {
    const snapshot = JSON.stringify(routes)
    selectModel(routes, 'deep', 'confidential')
    expect(JSON.stringify(routes)).toBe(snapshot)
  })
})
