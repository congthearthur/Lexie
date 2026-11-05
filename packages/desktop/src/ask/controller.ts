import {
  computeCostUsd,
  ProviderError,
  type ModelPricing,
  type ModelProvider,
  type ModelRequest,
  type StopReason,
} from '@ultron/core'

export type AskMessage =
  | { readonly id: string; readonly type: 'delta'; readonly text: string }
  | {
      readonly id: string
      readonly type: 'done'
      readonly stopReason: StopReason
      readonly costUsd?: number
      readonly refusalCategory?: string
    }
  | {
      readonly id: string
      readonly type: 'error'
      readonly message: string
      readonly retryable: boolean
    }
  | { readonly id: string; readonly type: 'cancelled' }

export interface RunAskOptions {
  readonly id: string
  readonly provider: ModelProvider
  readonly request: ModelRequest
  readonly pricing: ModelPricing | undefined
  readonly signal: AbortSignal
  readonly emit: (message: AskMessage) => void
}

const GENERIC_ERROR = 'Something went wrong while asking the model.'

/** Streams one question and reports progress as renderer-safe messages. */
export async function runAsk(options: RunAskOptions): Promise<void> {
  const { id, provider, request, pricing, signal, emit } = options
  try {
    for await (const event of provider.stream(request)) {
      if (signal.aborted) {
        emit({ id, type: 'cancelled' })
        return
      }
      if (event.type === 'text') {
        emit({ id, type: 'delta', text: event.text })
        continue
      }
      if (event.type === 'tool_use') continue // no tools are offered here
      emit({
        id,
        type: 'done',
        stopReason: event.stopReason,
        ...(pricing === undefined
          ? {}
          : { costUsd: computeCostUsd(event.usage, pricing) }),
        ...(event.refusalCategory === undefined
          ? {}
          : { refusalCategory: event.refusalCategory }),
      })
    }
    if (signal.aborted) emit({ id, type: 'cancelled' })
  } catch (error) {
    if (signal.aborted) {
      emit({ id, type: 'cancelled' })
      return
    }
    emit(
      error instanceof ProviderError
        ? { id, type: 'error', message: error.message, retryable: error.retryable }
        : { id, type: 'error', message: GENERIC_ERROR, retryable: false },
    )
  }
}
