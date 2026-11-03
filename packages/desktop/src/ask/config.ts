import type { Effort, ModelRoute, ModelTier } from '@ultron/core'

export const QUICK_ASK_TIER: ModelTier = 'deep'
export const QUICK_ASK_EFFORT: Effort = 'low'
export const QUICK_ASK_MAX_TOKENS = 2048

export const QUICK_ASK_SYSTEM_PROMPT = [
  'You are Ultron, a desktop assistant that answers quickly and plainly.',
  'Keep answers short unless the user asks for depth.',
  'If you are unsure, say so instead of guessing.',
].join(' ')

/** Fallback order per tier. Confidential routing is added with the Lexvey plugin. */
export const MODEL_ROUTES: readonly ModelRoute[] = [
  {
    tier: 'deep',
    modelId: 'claude-opus-5-5',
    provider: { id: 'anthropic', region: 'us', zeroRetention: false, hasDpa: false },
  },
]
