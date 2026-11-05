import Anthropic from '@anthropic-ai/sdk'
import { createClaudeProvider, fromSdkClient, getPricing, selectModel, type ModelPricing, type ModelProvider, type ModelTier } from '@ultron/core'
import { MODEL_ROUTES } from '../ask/config'

export interface MailModel {
  readonly provider: ModelProvider
  readonly modelId: string
  readonly pricing: ModelPricing
}

/**
 * A model for mail work, built from the current API key on every call so a changed or removed key applies at
 * once. Undefined when there is no key, no route for the tier or no price (fail closed: nothing is sent).
 */
export function createMailModelSetup(deps: { readonly apiKey: () => { readonly key: string } | undefined }, tier: ModelTier): () => MailModel | undefined {
  return () => {
    const selection = selectModel(MODEL_ROUTES, tier, 'personal')
    if (!selection.ok) return undefined
    const { modelId } = selection.route
    const pricing = getPricing(modelId)
    const credentials = deps.apiKey()
    if (pricing === undefined || !credentials) return undefined
    try {
      return { provider: createClaudeProvider(fromSdkClient(new Anthropic({ apiKey: credentials.key })), { refusalFallback: false }), modelId, pricing }
    } catch (error) {
      console.error('[ultron] Mail could not set up the model', error instanceof Error ? error.name : 'unknown')
      return undefined
    }
  }
}
