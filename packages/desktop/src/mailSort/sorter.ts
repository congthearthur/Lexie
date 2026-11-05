import type { MailHeader } from '../connectors/mail/client'
import { COULD_NOT_SORT, sortMessage, type SortOutcome } from './classify'
import type { MailModel } from './model'

/** Sorts one email with the light model. No key or no model means it is counted as not urgent (and shown in the next summary). */
export function createSorter(model: () => MailModel | undefined): (header: MailHeader, bodyStart: string) => Promise<SortOutcome> {
  return async (header, bodyStart) => {
    const current = model()
    if (!current) return { sorted: COULD_NOT_SORT, costUsd: 0, failed: true }
    return sortMessage({ provider: current.provider, pricing: current.pricing, signal: new AbortController().signal }, { modelId: current.modelId, header, bodyStart })
  }
}
