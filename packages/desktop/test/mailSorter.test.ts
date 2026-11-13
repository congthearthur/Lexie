import type { ModelPricing, ModelProvider, StreamEvent } from '@ultron/core'
import { describe, expect, test } from 'vitest'
import type { MailHeader } from '../src/connectors/mail/client'
import { createSorter } from '../src/mailSort/sorter'

const usage = { inputTokens: 1000, outputTokens: 50, cacheReadTokens: 0, cacheWriteTokens: 0 }
const pricing: ModelPricing = { inputPerMTok: 0.1, outputPerMTok: 0.5, cacheReadPerMTok: 0.01, cacheWritePerMTok: 0.125 }
const header: MailHeader = { id: 'a|1', account: 'G', accountId: 'a', fromName: 'M', fromAddress: 'm@x.com', replyTo: '', subject: 'S', date: '2026-11-05T09:00', unread: true, snippet: '', bulk: false, junk: false, replied: false }
const provider: ModelProvider = {
  id: 'fake',
  async *stream() {
    const events: StreamEvent[] = [{ type: 'text', text: '{"level":"important","kind":"client","reason":"from your uni"}' }, { type: 'done', stopReason: 'end_turn', usage }]
    yield* events
  },
}

describe('createSorter', () => {
  test('without a model the email is counted as not urgent and flagged as failed, at no cost', async () => {
    const result = await createSorter(() => undefined)(header, 'body')
    expect(result).toMatchObject({ sorted: { level: 'not_urgent' }, failed: true, costUsd: 0 })
  })

  test('with a model it sorts through the classifier', async () => {
    const result = await createSorter(() => ({ provider, modelId: 'm', pricing }))(header, 'body')
    expect(result).toMatchObject({ sorted: { level: 'important', kind: 'client' }, failed: false })
    expect(result.costUsd).toBeGreaterThan(0)
  })
})
