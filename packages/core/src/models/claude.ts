import Anthropic from '@anthropic-ai/sdk'
import { ProviderError } from './errors'
import type {
  ChatMessage,
  ModelProvider,
  ModelRequest,
  StopReason,
  StreamEvent,
  Usage,
} from './types'

const FALLBACK_BETA = 'server-side-fallback-2026-07-01'
const HTTP_UNAUTHORIZED = 401
const HTTP_FORBIDDEN = 403
const HTTP_RATE_LIMITED = 429
const HTTP_BAD_REQUEST_MIN = 400
const HTTP_SERVER_ERROR_MIN = 500

type StreamParams = Record<string, unknown>

/** The slice of the SDK stream we use; keeps the adapter testable with fakes. */
export interface StreamLike {
  [Symbol.asyncIterator](): AsyncIterator<unknown>
  finalMessage(): Promise<unknown>
}

export interface StreamOptions {
  readonly signal?: AbortSignal
}

export interface ClaudeClientLike {
  readonly messages: { stream(params: StreamParams, options?: StreamOptions): StreamLike }
  readonly beta: {
    readonly messages: { stream(params: StreamParams, options?: StreamOptions): StreamLike }
  }
}

export interface ClaudeProviderOptions {
  /** Re-run a policy-declined request on a fallback model server-side. */
  readonly refusalFallback?: boolean
}

/** Adapts the real SDK client to the narrow interface above. */
export function fromSdkClient(client: Anthropic): ClaudeClientLike {
  return client as unknown as ClaudeClientLike
}

function toContent(content: ChatMessage['content']): unknown {
  if (typeof content === 'string') return content
  return content.map((part) =>
    part.type === 'text'
      ? { type: 'text', text: part.text }
      : {
          type: 'image',
          source: { type: 'base64', media_type: part.mediaType, data: part.dataBase64 },
        },
  )
}

function buildParams(request: ModelRequest): StreamParams {
  return {
    model: request.modelId,
    max_tokens: request.maxTokens,
    messages: request.messages.map((m) => ({ role: m.role, content: toContent(m.content) })),
    ...(request.system === undefined
      ? {}
      : {
          system: [
            { type: 'text', text: request.system, cache_control: { type: 'ephemeral' } },
          ],
        }),
    ...(request.effort === undefined ? {} : { output_config: { effort: request.effort } }),
  }
}

const asRecord = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {}

const count = (value: unknown): number => (typeof value === 'number' ? value : 0)

function textFromEvent(event: unknown): string | null {
  const record = asRecord(event)
  if (record.type !== 'content_block_delta') return null
  const delta = asRecord(record.delta)
  return delta.type === 'text_delta' && typeof delta.text === 'string' ? delta.text : null
}

function toStopReason(value: unknown): StopReason {
  return value === 'end_turn' || value === 'max_tokens' || value === 'refusal'
    ? value
    : 'other'
}

function toUsage(raw: unknown): Usage {
  const usage = asRecord(raw)
  return {
    inputTokens: count(usage.input_tokens),
    outputTokens: count(usage.output_tokens),
    cacheReadTokens: count(usage.cache_read_input_tokens),
    cacheWriteTokens: count(usage.cache_creation_input_tokens),
  }
}

const NO_USAGE: Usage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }

/** Usage known so far: input and cache tokens arrive in `message_start`, output grows in `message_delta`. */
function foldUsage(current: Usage, event: unknown): Usage {
  const record = asRecord(event)
  if (record.type === 'message_start') return toUsage(asRecord(record.message).usage)
  if (record.type === 'message_delta') {
    const output = asRecord(record.usage).output_tokens
    return typeof output === 'number' ? { ...current, outputTokens: output } : current
  }
  return current
}

function toDoneEvent(message: unknown): StreamEvent {
  const record = asRecord(message)
  const stopReason = toStopReason(record.stop_reason)
  const category = asRecord(record.stop_details).category
  return {
    type: 'done',
    stopReason,
    usage: toUsage(record.usage),
    ...(stopReason === 'refusal' && typeof category === 'string'
      ? { refusalCategory: category }
      : {}),
  }
}

export function toProviderError(error: unknown): ProviderError {
  if (error instanceof ProviderError) return error
  if (!(error instanceof Anthropic.APIError) || typeof error.status !== 'number') {
    return new ProviderError('unknown', 'The model request failed unexpectedly.', {
      retryable: false,
      cause: error,
    })
  }
  const { status } = error
  if (status === HTTP_UNAUTHORIZED || status === HTTP_FORBIDDEN) {
    return new ProviderError(
      'auth',
      'Anthropic rejected the API key. Check ANTHROPIC_API_KEY.',
      { retryable: false, cause: error },
    )
  }
  if (status === HTTP_RATE_LIMITED) {
    return new ProviderError('rate_limit', 'Rate limited by Anthropic. Try again shortly.', {
      retryable: true,
      cause: error,
    })
  }
  if (status >= HTTP_SERVER_ERROR_MIN) {
    return new ProviderError('server', 'Anthropic had a temporary problem.', {
      retryable: true,
      cause: error,
    })
  }
  if (status >= HTTP_BAD_REQUEST_MIN) {
    return new ProviderError('bad_request', 'The request to the model was invalid.', {
      retryable: false,
      cause: error,
    })
  }
  return new ProviderError('unknown', 'The model request failed unexpectedly.', {
    retryable: false,
    cause: error,
  })
}

export function createClaudeProvider(
  client: ClaudeClientLike,
  options: ClaudeProviderOptions = {},
): ModelProvider {
  const refusalFallback = options.refusalFallback ?? true

  async function* stream(request: ModelRequest): AsyncGenerator<StreamEvent> {
    const params = buildParams(request)
    const options: StreamOptions | undefined =
      request.signal === undefined ? undefined : { signal: request.signal }
    let usage = NO_USAGE
    try {
      const live = refusalFallback
        ? client.beta.messages.stream(
            { ...params, betas: [FALLBACK_BETA], fallbacks: 'default' },
            options,
          )
        : client.messages.stream(params, options)

      for await (const event of live) {
        usage = foldUsage(usage, event)
        const text = textFromEvent(event)
        if (text !== null) yield { type: 'text', text }
      }
      yield toDoneEvent(await live.finalMessage())
    } catch (error) {
      // The caller cancelled on purpose: end normally and report what was already billed.
      if (request.signal?.aborted) {
        yield { type: 'done', stopReason: 'other', usage }
        return
      }
      throw toProviderError(error)
    }
  }

  return { id: 'anthropic', stream }
}
