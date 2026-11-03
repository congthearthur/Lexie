import Anthropic from '@anthropic-ai/sdk'
import { describe, expect, test } from 'vitest'
import {
  createClaudeProvider,
  ProviderError,
  type ClaudeClientLike,
  type ModelRequest,
  type StreamEvent,
} from '../src/models'

type Params = Record<string, unknown>

function fakeStream(events: readonly unknown[], final: unknown, failWith?: unknown) {
  return {
    async *[Symbol.asyncIterator]() {
      for (const event of events) yield event
      if (failWith) throw failWith
    },
    finalMessage: async () => final,
  }
}

function fakeClient(stream: ReturnType<typeof fakeStream>) {
  const calls: { surface: 'stable' | 'beta'; params: Params; options: { signal?: AbortSignal } | undefined }[] = []
  const client: ClaudeClientLike = {
    messages: {
      stream: (params, options) => {
        calls.push({ surface: 'stable', params, options })
        return stream
      },
    },
    beta: {
      messages: {
        stream: (params, options) => {
          calls.push({ surface: 'beta', params, options })
          return stream
        },
      },
    },
  }
  return { client, calls }
}

const textDelta = (text: string) => ({
  type: 'content_block_delta',
  index: 0,
  delta: { type: 'text_delta', text },
})

const finalMessage = (overrides: Record<string, unknown> = {}) => ({
  stop_reason: 'end_turn',
  stop_details: null,
  usage: {
    input_tokens: 100,
    output_tokens: 20,
    cache_read_input_tokens: 5,
    cache_creation_input_tokens: null,
  },
  ...overrides,
})

const request: ModelRequest = {
  modelId: 'claude-opus-5-5',
  system: 'You are Ultron.',
  messages: [{ role: 'user', content: 'Hi' }],
  maxTokens: 1024,
}

async function collect(iterable: AsyncIterable<StreamEvent>): Promise<StreamEvent[]> {
  const events: StreamEvent[] = []
  for await (const event of iterable) events.push(event)
  return events
}

describe('createClaudeProvider', () => {
  test('streams text deltas in order, then a done event with usage', async () => {
    const { client } = fakeClient(
      fakeStream([textDelta('Hel'), textDelta('lo')], finalMessage()),
    )
    const events = await collect(createClaudeProvider(client).stream(request))
    expect(events).toEqual([
      { type: 'text', text: 'Hel' },
      { type: 'text', text: 'lo' },
      {
        type: 'done',
        stopReason: 'end_turn',
        usage: { inputTokens: 100, outputTokens: 20, cacheReadTokens: 5, cacheWriteTokens: 0 },
      },
    ])
  })

  test('ignores thinking and other non-text deltas', async () => {
    const thinking = {
      type: 'content_block_delta',
      index: 0,
      delta: { type: 'thinking_delta', thinking: 'secret' },
    }
    const { client } = fakeClient(fakeStream([thinking, textDelta('ok')], finalMessage()))
    const events = await collect(createClaudeProvider(client).stream(request))
    expect(events.filter((e) => e.type === 'text')).toEqual([{ type: 'text', text: 'ok' }])
  })

  test('sends model, token cap, cached system prompt and messages', async () => {
    const { client, calls } = fakeClient(fakeStream([], finalMessage()))
    await collect(createClaudeProvider(client, { refusalFallback: false }).stream(request))
    expect(calls).toHaveLength(1)
    expect(calls[0]?.surface).toBe('stable')
    expect(calls[0]?.params).toMatchObject({
      model: 'claude-opus-5-5',
      max_tokens: 1024,
      messages: [{ role: 'user', content: 'Hi' }],
      system: [
        { type: 'text', text: 'You are Ultron.', cache_control: { type: 'ephemeral' } },
      ],
    })
  })

  test('sends text-only messages as strings and image messages as content blocks', async () => {
    const { client, calls } = fakeClient(fakeStream([], finalMessage()))
    await collect(
      createClaudeProvider(client).stream({
        ...request,
        messages: [
          { role: 'user', content: 'plain' },
          {
            role: 'user',
            content: [
              { type: 'image', mediaType: 'image/png', dataBase64: 'QUJD' },
              { type: 'text', text: 'What is this?' },
            ],
          },
        ],
      }),
    )
    expect(calls[0]?.params).toMatchObject({
      messages: [
        { role: 'user', content: 'plain' },
        {
          role: 'user',
          content: [
            { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'QUJD' } },
            { type: 'text', text: 'What is this?' },
          ],
        },
      ],
    })
  })

  test('never sends sampling params or disabled thinking', async () => {
    const { client, calls } = fakeClient(fakeStream([], finalMessage()))
    await collect(createClaudeProvider(client).stream(request))
    const params = calls[0]?.params ?? {}
    expect(params).not.toHaveProperty('temperature')
    expect(params).not.toHaveProperty('top_p')
    expect(params).not.toHaveProperty('thinking')
  })

  test('passes effort inside output_config when requested', async () => {
    const { client, calls } = fakeClient(fakeStream([], finalMessage()))
    await collect(createClaudeProvider(client).stream({ ...request, effort: 'low' }))
    expect(calls[0]?.params).toMatchObject({ output_config: { effort: 'low' } })
  })

  test('omits the system field when the request has none', async () => {
    const { client, calls } = fakeClient(fakeStream([], finalMessage()))
    const { system: _system, ...withoutSystem } = request
    await collect(createClaudeProvider(client).stream(withoutSystem))
    expect(calls[0]?.params).not.toHaveProperty('system')
  })

  test('enables server-side refusal fallback on the beta surface by default', async () => {
    const { client, calls } = fakeClient(fakeStream([], finalMessage()))
    await collect(createClaudeProvider(client).stream(request))
    expect(calls[0]?.surface).toBe('beta')
    expect(calls[0]?.params).toMatchObject({
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
    })
  })

  test('reports a refusal with its category', async () => {
    const { client } = fakeClient(
      fakeStream(
        [],
        finalMessage({ stop_reason: 'refusal', stop_details: { type: 'refusal', category: 'cyber' } }),
      ),
    )
    const events = await collect(createClaudeProvider(client).stream(request))
    expect(events.at(-1)).toMatchObject({
      type: 'done',
      stopReason: 'refusal',
      refusalCategory: 'cyber',
    })
  })

  test('maps a 429 to a retryable rate-limit ProviderError', async () => {
    const error = Anthropic.APIError.generate(429, {}, 'slow down', new Headers())
    const { client } = fakeClient(fakeStream([], finalMessage(), error))
    const failure = collect(createClaudeProvider(client).stream(request))
    await expect(failure).rejects.toMatchObject({
      name: 'ProviderError',
      kind: 'rate_limit',
      retryable: true,
    })
  })

  test('maps a 401 to a non-retryable auth ProviderError with a friendly message', async () => {
    const error = Anthropic.APIError.generate(401, {}, 'bad key', new Headers())
    const { client } = fakeClient(fakeStream([], finalMessage(), error))
    const failure = collect(createClaudeProvider(client).stream(request))
    await expect(failure).rejects.toMatchObject({ kind: 'auth', retryable: false })
    await expect(failure).rejects.toThrow(/API key/i)
  })

  test('maps a 500 to a retryable server ProviderError', async () => {
    const error = Anthropic.APIError.generate(500, {}, 'oops', new Headers())
    const { client } = fakeClient(fakeStream([], finalMessage(), error))
    await expect(collect(createClaudeProvider(client).stream(request))).rejects.toMatchObject({
      kind: 'server',
      retryable: true,
    })
  })

  test('maps a 400 to a non-retryable bad-request ProviderError', async () => {
    const error = Anthropic.APIError.generate(400, {}, 'invalid', new Headers())
    const { client } = fakeClient(fakeStream([], finalMessage(), error))
    await expect(collect(createClaudeProvider(client).stream(request))).rejects.toMatchObject({
      kind: 'bad_request',
      retryable: false,
    })
  })

  test('wraps unknown failures without losing the cause', async () => {
    const cause = new Error('socket hang up')
    const { client } = fakeClient(fakeStream([], finalMessage(), cause))
    const failure = collect(createClaudeProvider(client).stream(request))
    await expect(failure).rejects.toBeInstanceOf(ProviderError)
    await expect(failure).rejects.toMatchObject({ kind: 'unknown', cause })
  })

  describe('cancelling a request', () => {
    const messageStart = (usage: Record<string, unknown>) => ({ type: 'message_start', message: { usage } })
    const messageDelta = (outputTokens: number) => ({ type: 'message_delta', usage: { output_tokens: outputTokens } })

    test('passes the abort signal to the SDK stream, on both surfaces', async () => {
      const controller = new AbortController()
      const stable = fakeClient(fakeStream([], finalMessage()))
      await collect(createClaudeProvider(stable.client, { refusalFallback: false }).stream({ ...request, signal: controller.signal }))
      expect(stable.calls[0]?.options?.signal).toBe(controller.signal)
      const beta = fakeClient(fakeStream([], finalMessage()))
      await collect(createClaudeProvider(beta.client).stream({ ...request, signal: controller.signal }))
      expect(beta.calls[0]?.options?.signal).toBe(controller.signal)
    })

    test('passes no options when there is no signal', async () => {
      const { client, calls } = fakeClient(fakeStream([], finalMessage()))
      await collect(createClaudeProvider(client, { refusalFallback: false }).stream(request))
      expect(calls[0]?.options).toBeUndefined()
    })

    test('when cancelled mid-stream it reports the usage seen so far instead of throwing', async () => {
      const controller = new AbortController()
      const abortError = new Anthropic.APIUserAbortError()
      const events = [
        messageStart({ input_tokens: 1200, output_tokens: 1, cache_read_input_tokens: 10, cache_creation_input_tokens: 0 }),
        messageDelta(37),
      ]
      const stream = {
        async *[Symbol.asyncIterator]() {
          for (const event of events) yield event
          controller.abort()
          throw abortError
        },
        finalMessage: async () => {
          throw abortError
        },
      }
      const { client } = fakeClient(stream as ReturnType<typeof fakeStream>)
      const result = await collect(
        createClaudeProvider(client, { refusalFallback: false }).stream({ ...request, signal: controller.signal }),
      )
      expect(result).toEqual([
        {
          type: 'done',
          stopReason: 'other',
          usage: { inputTokens: 1200, outputTokens: 37, cacheReadTokens: 10, cacheWriteTokens: 0 },
        },
      ])
    })

    test('reports zero usage when cancelled before anything arrived', async () => {
      const controller = new AbortController()
      controller.abort()
      const stream = fakeStream([], finalMessage(), new Anthropic.APIUserAbortError())
      const { client } = fakeClient(stream)
      const result = await collect(
        createClaudeProvider(client, { refusalFallback: false }).stream({ ...request, signal: controller.signal }),
      )
      expect(result).toEqual([
        { type: 'done', stopReason: 'other', usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 } },
      ])
    })

    test('still throws for a real failure when a signal was given but not aborted', async () => {
      const controller = new AbortController()
      const stream = fakeStream([], finalMessage(), new Error('network down'))
      const { client } = fakeClient(stream)
      await expect(
        collect(createClaudeProvider(client, { refusalFallback: false }).stream({ ...request, signal: controller.signal })),
      ).rejects.toBeInstanceOf(ProviderError)
    })
  })
})
