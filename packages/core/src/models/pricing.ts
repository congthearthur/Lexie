import type { ModelPricing } from './cost'

// USD per million tokens. Input/output and the Opus/Sonnet cache-read rates come
// from Anthropic's published pricing; cache writes are 1.25x input. Haiku's cache
// read rate (10% of input) is an assumption until confirmed - re-check before billing.
const PRICING: Readonly<Record<string, ModelPricing>> = {
  'claude-opus-5-5': {
    inputPerMTok: 4,
    outputPerMTok: 20,
    cacheReadPerMTok: 0.2,
    cacheWritePerMTok: 5,
  },
  'claude-sonnet-5-5': {
    inputPerMTok: 2,
    outputPerMTok: 10,
    cacheReadPerMTok: 0.2,
    cacheWritePerMTok: 2.5,
  },
  'claude-haiku-5-5': {
    inputPerMTok: 0.1,
    outputPerMTok: 0.5,
    cacheReadPerMTok: 0.01,
    cacheWritePerMTok: 0.125,
  },
}

export function getPricing(modelId: string): ModelPricing | undefined {
  return PRICING[modelId]
}
