import { describe, expect, test } from 'vitest'
import {
  AWARENESS_TIER,
  MODEL_ROUTES,
  QUICK_ASK_EFFORT,
  QUICK_ASK_MAX_TOKENS,
  QUICK_ASK_SYSTEM_PROMPT,
  SCREEN_PROMPT_ADDENDUM,
} from '../src/ask/config'

describe('quick-ask config', () => {
  test('routes the deep tier to claude-opus-5-5', () => {
    expect(MODEL_ROUTES.find((route) => route.tier === 'deep')?.modelId).toBe('claude-opus-5-5')
  })

  test('keeps quick-ask answers bounded', () => {
    expect(QUICK_ASK_MAX_TOKENS).toBe(2048)
    expect(QUICK_ASK_EFFORT).toBe('low')
  })

  test('introduces itself as Ultron', () => {
    expect(QUICK_ASK_SYSTEM_PROMPT.startsWith('You are Ultron')).toBe(true)
  })

  test('tells the model not to guess hidden screen content', () => {
    expect(SCREEN_PROMPT_ADDENDUM).toContain('Do not guess')
  })

  test('routes the light tier to claude-haiku-5-5 for awareness', () => {
    expect(AWARENESS_TIER).toBe('light')
    expect(MODEL_ROUTES.find((route) => route.tier === 'light')?.modelId).toBe('claude-haiku-5-5')
  })
})
