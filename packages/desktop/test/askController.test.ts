import {
  ProviderError,
  type ModelProvider,
  type ModelRequest,
  type StreamEvent,
} from '@ultron/core'
import { describe, expect, test } from 'vitest'
import { runAsk, type AskMessage } from '../src/ask/controller'

const usage = { inputTokens: 1000, outputTokens: 500, cacheReadTokens: 0, cacheWriteTokens: 0 }
const pricing = {
  inputPerMTok: 4,
  outputPerMTok: 20,
  cacheReadPerMTok: 0.2,
  cacheWritePerMTok: 5,
}

function providerOf(events: readonly StreamEvent[], failWith?: unknown): ModelProvider {
  return {
    id: 'fake',
    async *stream(): AsyncGenerator<StreamEvent> {
      for (const event of events) yield event
      if (failWith) throw failWith
    },
  }
}

const request: ModelRequest = {
  modelId: 'claude-opus-5-5',
  messages: [{ role: 'user', content: 'hi' }],
  maxTokens: 512,
}

async function run(provider: ModelProvider, signal = new AbortController().signal) {
  const messages: AskMessage[] = []
  await runAsk({
    id: 'q1',
    provider,
    request,
    pricing,
    signal,
    emit: (message) => messages.push(message),
  })
  return messages
}

describe('runAsk', () => {
  test('forwards text deltas tagged with the ask id', async () => {
    const messages = await run(
      providerOf([
        { type: 'text', text: 'Hel' },
        { type: 'text', text: 'lo' },
        { type: 'done', stopReason: 'end_turn', usage },
      ]),
    )
    expect(messages.slice(0, 2)).toEqual([
      { id: 'q1', type: 'delta', text: 'Hel' },
      { id: 'q1', type: 'delta', text: 'lo' },
    ])
  })

  test('ends with a done message that includes the cost', async () => {
    const messages = await run(
      providerOf([{ type: 'done', stopReason: 'end_turn', usage }]),
    )
    const done = messages.at(-1)
    expect(done).toMatchObject({ id: 'q1', type: 'done', stopReason: 'end_turn' })
    expect(done?.type === 'done' && done.costUsd).toBeCloseTo(0.014, 10)
  })

  test('omits the cost when pricing is unknown', async () => {
    const messages: AskMessage[] = []
    await runAsk({
      id: 'q1',
      provider: providerOf([{ type: 'done', stopReason: 'end_turn', usage }]),
      request,
      pricing: undefined,
      signal: new AbortController().signal,
      emit: (m) => messages.push(m),
    })
    expect(messages.at(-1)).not.toHaveProperty('costUsd')
  })

  test('passes the refusal category through', async () => {
    const messages = await run(
      providerOf([
        { type: 'done', stopReason: 'refusal', usage, refusalCategory: 'cyber' },
      ]),
    )
    expect(messages.at(-1)).toMatchObject({ stopReason: 'refusal', refusalCategory: 'cyber' })
  })

  test('reports a ProviderError with its friendly message and retry flag', async () => {
    const error = new ProviderError('rate_limit', 'Rate limited. Try again shortly.', {
      retryable: true,
    })
    const messages = await run(providerOf([], error))
    expect(messages.at(-1)).toEqual({
      id: 'q1',
      type: 'error',
      message: 'Rate limited. Try again shortly.',
      retryable: true,
    })
  })

  test('hides the details of an unexpected error', async () => {
    const messages = await run(providerOf([], new Error('secret internal detail')))
    const last = messages.at(-1)
    expect(last).toMatchObject({ type: 'error', retryable: false })
    expect(JSON.stringify(last)).not.toContain('secret internal detail')
  })

  test('stops emitting once the signal is aborted and sends no done message', async () => {
    const controller = new AbortController()
    const messages: AskMessage[] = []
    const provider: ModelProvider = {
      id: 'fake',
      async *stream() {
        yield { type: 'text', text: 'one' } as const
        controller.abort()
        yield { type: 'text', text: 'two' } as const
        yield { type: 'done', stopReason: 'end_turn', usage } as const
      },
    }
    await runAsk({
      id: 'q1',
      provider,
      request,
      pricing,
      signal: controller.signal,
      emit: (m) => messages.push(m),
    })
    expect(messages).toEqual([
      { id: 'q1', type: 'delta', text: 'one' },
      { id: 'q1', type: 'cancelled' },
    ])
  })
})
