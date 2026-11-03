import {
  canSendToProvider,
  type DataClass,
  type PolicyOptions,
  type ProviderProfile,
} from '../policy'

export type ModelTier = 'deep' | 'standard' | 'light'

export interface ModelRoute {
  readonly tier: ModelTier
  readonly modelId: string
  readonly provider: ProviderProfile
}

export type ModelSelection =
  | { readonly ok: true; readonly route: ModelRoute }
  | { readonly ok: false; readonly reasons: readonly string[] }

/**
 * Picks the first route for `tier`, in configured fallback order, whose
 * provider the data-class policy allows. Pure: never mutates `routes`.
 */
export function selectModel(
  routes: readonly ModelRoute[],
  tier: ModelTier,
  dataClass: DataClass,
  options: Partial<PolicyOptions> = {},
): ModelSelection {
  const candidates = routes.filter((route) => route.tier === tier)
  if (candidates.length === 0) {
    return { ok: false, reasons: [`No model configured for tier "${tier}"`] }
  }

  const reasons: string[] = []
  for (const route of candidates) {
    const decision = canSendToProvider(dataClass, route.provider, options)
    if (decision.allowed) return { ok: true, route }
    reasons.push(`${route.provider.id}/${route.modelId}: ${decision.reason}`)
  }
  return { ok: false, reasons }
}
