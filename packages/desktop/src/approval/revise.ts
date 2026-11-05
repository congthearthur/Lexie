import {
  computeCostUsd,
  type ModelPricing,
  type ModelProvider,
  type ModelRequest,
} from '@ultron/core'
import { MAX_FIELD_VALUE_LENGTH, type Tone } from './input'

export const MAX_REVISE_TOKENS = 1024

const REVISE_SYSTEM_PROMPT =
  'You rewrite a draft message exactly as the user asks. ' +
  'Return only the rewritten message text: no preface, no quotes, no explanation.'

const GENERIC_FAILURE = 'Ultron could not revise the draft. Your text is unchanged.'

export const TONE_INSTRUCTIONS: Readonly<Record<Tone, string>> = {
  shorter: 'Make it shorter while keeping every fact and request.',
  warmer: 'Make the tone warmer and friendlier without adding new facts.',
  more_formal: 'Make the tone more formal and professional.',
  fix_typos: 'Fix spelling, grammar and punctuation only. Do not change the wording otherwise.',
}

export interface ReviseInput {
  readonly modelId: string
  readonly message: string
  readonly instruction?: string
  readonly tone?: Tone
}

export type CleanResult =
  | { readonly ok: true; readonly text: string }
  | { readonly ok: false; readonly reason: string }

export type ReviseResult =
  | { readonly ok: true; readonly text: string; readonly costUsd?: number }
  | { readonly ok: false; readonly reason: string; readonly costUsd?: number }

export function buildReviseRequest(input: ReviseInput): ModelRequest {
  const instructions = [
    input.tone === undefined ? undefined : TONE_INSTRUCTIONS[input.tone],
    input.instruction,
  ].filter((line): line is string => line !== undefined)
  return {
    modelId: input.modelId,
    system: REVISE_SYSTEM_PROMPT,
    messages: [
      {
        role: 'user',
        content: `Instructions:\n${instructions.join('\n')}\n\nDraft:\n${input.message}`,
      },
    ],
    maxTokens: MAX_REVISE_TOKENS,
    effort: 'low',
  }
}

export function cleanRevision(raw: string): CleanResult {
  const text = raw.trim()
  if (text.length === 0) return { ok: false, reason: 'Ultron returned an empty draft. Your text is unchanged.' }
  if (text.length > MAX_FIELD_VALUE_LENGTH) {
    return { ok: false, reason: 'The revised draft is too long. Your text is unchanged.' }
  }
  return { ok: true, text }
}

export interface ReviseDeps {
  readonly provider: ModelProvider
  readonly pricing: ModelPricing | undefined
  readonly signal: AbortSignal
}

/** Streams one revision. Never throws; provider details are logged, not returned. */
export async function reviseMessage(deps: ReviseDeps, input: ReviseInput): Promise<ReviseResult> {
  let text = ''
  try {
    for await (const event of deps.provider.stream(buildReviseRequest(input))) {
      if (deps.signal.aborted) return { ok: false, reason: 'Revision cancelled.' }
      if (event.type === 'text') {
        text += event.text
        continue
      }
      if (event.type === 'tool_use') continue // no tools are offered here
      const costUsd = deps.pricing === undefined ? undefined : computeCostUsd(event.usage, deps.pricing)
      const withCost = costUsd === undefined ? {} : { costUsd }
      if (event.stopReason === 'refusal') {
        return { ok: false, reason: 'The model declined to revise this draft.', ...withCost }
      }
      if (event.stopReason === 'max_tokens') {
        return { ok: false, reason: 'The revision was cut off. Your text is unchanged.', ...withCost }
      }
      const cleaned = cleanRevision(text)
      return { ...cleaned, ...withCost }
    }
    return deps.signal.aborted
      ? { ok: false, reason: 'Revision cancelled.' }
      : { ok: false, reason: GENERIC_FAILURE }
  } catch (error) {
    console.error('[ultron] Revise failed', error)
    return { ok: false, reason: GENERIC_FAILURE }
  }
}
