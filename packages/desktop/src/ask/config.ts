import type { Effort, ModelRoute, ModelTier } from '@ultron/core'
import type { SuggestionKind } from '../awareness/types'

export const QUICK_ASK_TIER: ModelTier = 'deep'
export const AWARENESS_TIER: ModelTier = 'light'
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
  {
    tier: 'light',
    modelId: 'claude-haiku-5-5',
    provider: { id: 'anthropic', region: 'us', zeroRetention: false, hasDpa: false },
  },
]

export const SCREEN_PROMPT_ADDENDUM =
  'The user attached a screenshot of their screen. Answer about what is visible, ' +
  'and say so if something is too small or unclear to read. Do not guess hidden content.'

/** What Ultron is asked when the user presses a suggestion's action. The screen text is attached by the ask service. */
export const ACTION_PROMPTS: Record<SuggestionKind, string> = {
  summary: 'Summarise what is on my screen in 3 to 5 short bullet points. Start each with "• ". No introduction.',
  reply:
    'Draft a short reply to what is on my screen, in my voice. Give only the reply text. ' +
    'Never say or imply that it was sent: I will review it first.',
  explain: 'Explain what is on my screen in plain language, in a few short sentences. No introduction.',
}
