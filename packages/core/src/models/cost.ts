import type { Usage } from './types'

const TOKENS_PER_MTOK = 1_000_000

export interface ModelPricing {
  readonly inputPerMTok: number
  readonly outputPerMTok: number
  readonly cacheReadPerMTok: number
  readonly cacheWritePerMTok: number
}

export interface CostMeter {
  readonly runs: number
  readonly totalUsd: number
  readonly usage: Usage
}

const ZERO_USAGE: Usage = {
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
}

export const emptyMeter: CostMeter = { runs: 0, totalUsd: 0, usage: ZERO_USAGE }

export function computeCostUsd(usage: Usage, pricing: ModelPricing): number {
  return (
    (usage.inputTokens * pricing.inputPerMTok +
      usage.outputTokens * pricing.outputPerMTok +
      usage.cacheReadTokens * pricing.cacheReadPerMTok +
      usage.cacheWriteTokens * pricing.cacheWritePerMTok) /
    TOKENS_PER_MTOK
  )
}

export function addUsage(
  meter: CostMeter,
  usage: Usage,
  pricing: ModelPricing,
): CostMeter {
  return {
    runs: meter.runs + 1,
    totalUsd: meter.totalUsd + computeCostUsd(usage, pricing),
    usage: {
      inputTokens: meter.usage.inputTokens + usage.inputTokens,
      outputTokens: meter.usage.outputTokens + usage.outputTokens,
      cacheReadTokens: meter.usage.cacheReadTokens + usage.cacheReadTokens,
      cacheWriteTokens: meter.usage.cacheWriteTokens + usage.cacheWriteTokens,
    },
  }
}

export function isOverBudget(meter: CostMeter, capUsd: number): boolean {
  return meter.totalUsd >= capUsd
}
