import { describe, expect, test } from 'vitest'
import { getPricing } from '../src/models'

describe('getPricing', () => {
  test('returns Opus 5.5 prices per million tokens', () => {
    expect(getPricing('claude-opus-5-5')).toEqual({
      inputPerMTok: 4,
      outputPerMTok: 20,
      cacheReadPerMTok: 0.2,
      cacheWritePerMTok: 5,
    })
  })

  test('returns Sonnet 5.5 prices', () => {
    expect(getPricing('claude-sonnet-5-5')).toMatchObject({
      inputPerMTok: 2,
      outputPerMTok: 10,
    })
  })

  test('returns Haiku 5.5 prices', () => {
    expect(getPricing('claude-haiku-5-5')).toMatchObject({
      inputPerMTok: 0.1,
      outputPerMTok: 0.5,
    })
  })

  test('returns undefined for an unknown model instead of guessing', () => {
    expect(getPricing('some-new-model')).toBeUndefined()
  })
})
