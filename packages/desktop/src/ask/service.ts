import { getPricing, selectModel, type ModelProvider } from '@ultron/core'
import { buildUserContent } from '../capture/image'
import type { CaptureResult } from '../capture/screen'
import { SCREEN_TEXT_PROMPT_ADDENDUM } from '../screen/choose'
import type { ScreenReader } from '../screen/readerProcess'
import { resolveScreenInput, type ScreenInput } from '../screen/resolve'
import type { Services } from '../services'
import type { AuditEntry } from '../store/audit'
import {
  MODEL_ROUTES,
  QUICK_ASK_EFFORT,
  QUICK_ASK_MAX_TOKENS,
  QUICK_ASK_SYSTEM_PROMPT,
  QUICK_ASK_TIER,
  SCREEN_PROMPT_ADDENDUM,
} from './config'
import { runAsk, type AskMessage } from './controller'
import type { AskInput } from './input'

export const NO_KEY_MESSAGE = 'No API key yet. Open Ultron and add your Anthropic key in Settings.'
export const OVER_CAP_MESSAGE = 'Monthly spending cap reached. Raise it in Ultron Settings to continue.'
export const KEY_ERROR_MESSAGE = 'Could not read the stored API key. Re-enter it in Ultron Settings.'

export type ReadyProvider =
  | { readonly ok: true; readonly provider: ModelProvider }
  | { readonly ok: false; readonly reason: string }

export interface AskServiceDeps {
  readonly services: () => Services
  readonly reader: ScreenReader
  readonly captureImage: () => Promise<CaptureResult>
  readonly ignorePid: number
  readonly makeProvider: (apiKey: string) => ModelProvider
}

export interface AskService {
  /** Asks one question and reports every step to `emit`. A new start cancels the one before it. */
  start(input: AskInput, emit: (message: AskMessage) => void, options?: { readonly system?: string }): Promise<void>
  cancel(): void
  isBusy(): boolean
  /** A ready provider, or a user-facing reason there is none (no key, spending cap reached). */
  provider(): ReadyProvider
  /** Forget the provider, e.g. after the key changed. */
  resetProvider(): void
}

function auditOutcome(
  modelId: string,
  usedScreen: boolean,
  screenSource: 'text' | 'image' | undefined,
  message: AskMessage,
): AuditEntry | null {
  const base = {
    type: 'ask',
    id: message.id,
    modelId,
    usedScreen,
    ...(screenSource === undefined ? {} : { screenSource }),
  } as const
  switch (message.type) {
    case 'done':
      return {
        ...base,
        outcome: message.stopReason === 'refusal' ? 'refused' : 'done',
        ...(message.costUsd === undefined ? {} : { costUsd: message.costUsd }),
      }
    case 'error':
      return { ...base, outcome: 'error' }
    case 'cancelled':
      return { ...base, outcome: 'cancelled' }
    case 'delta':
      return null
  }
}

function systemPromptFor(source: 'text' | 'image' | undefined): string {
  if (source === 'text') return `${QUICK_ASK_SYSTEM_PROMPT} ${SCREEN_TEXT_PROMPT_ADDENDUM}`
  if (source === 'image') return `${QUICK_ASK_SYSTEM_PROMPT} ${SCREEN_PROMPT_ADDENDUM}`
  return QUICK_ASK_SYSTEM_PROMPT
}

function userContentFor(text: string, input: ScreenInput | undefined) {
  if (input?.kind === 'text') return input.content
  return buildUserContent(text, input?.kind === 'image' ? input.image : undefined)
}

export function createAskService(deps: AskServiceDeps): AskService {
  let provider: ModelProvider | null = null
  let current: { readonly id: string; readonly controller: AbortController } | null = null

  const cancel = (): void => {
    current?.controller.abort()
    current = null
  }

  /** The stored key, or the reason there is none. Never logs the key. */
  function credentials(): { readonly ok: true; readonly key: string } | { readonly ok: false; readonly reason: string } {
    try {
      const found = deps.services().apiKey()
      return found ? { ok: true, key: found.key } : { ok: false, reason: NO_KEY_MESSAGE }
    } catch (error) {
      console.error('[ultron] Could not read the API key', error instanceof Error ? error.name : 'unknown')
      return { ok: false, reason: KEY_ERROR_MESSAGE }
    }
  }

  function readyProvider(): ReadyProvider {
    const found = credentials()
    if (!found.ok) return found
    if (deps.services().isOverCap()) return { ok: false, reason: OVER_CAP_MESSAGE }
    provider ??= deps.makeProvider(found.key)
    return { ok: true, provider }
  }

  async function start(input: AskInput, emit: (message: AskMessage) => void, options: { readonly system?: string } = {}): Promise<void> {
    const { id, text, includeScreen, forcePicture } = input
    cancel()
    const svc = deps.services()
    const fail = (message: string): void => emit({ id, type: 'error', message, retryable: false })

    const selection = selectModel(MODEL_ROUTES, QUICK_ASK_TIER, 'personal')
    if (!selection.ok) {
      console.error(`[ultron] No allowed model: ${selection.reasons.join('; ')}`)
      return fail('No model is allowed for this request.')
    }
    const { modelId } = selection.route

    const found = credentials()
    if (!found.ok) return fail(found.reason)
    if (svc.isOverCap()) {
      svc.recordAudit({ type: 'ask', id, modelId, outcome: 'blocked', usedScreen: includeScreen })
      return fail(OVER_CAP_MESSAGE)
    }

    const controller = new AbortController()
    current = { id, controller }

    let screenInput: ScreenInput | undefined
    if (includeScreen) {
      screenInput = await resolveScreenInput(
        { reader: deps.reader, captureImage: deps.captureImage, ignorePid: deps.ignorePid, userRules: svc.getSettings().screenExclusions },
        text,
        forcePicture,
      )
      if (controller.signal.aborted) {
        // a newer ask (or Esc) arrived while the screen was read: the caller still needs its ending
        svc.recordAudit({ type: 'ask', id, modelId, outcome: 'cancelled', usedScreen: true })
        return emit({ id, type: 'cancelled' })
      }
      if (screenInput.kind === 'failed') {
        current = null
        svc.recordAudit({ type: 'ask', id, modelId, outcome: 'blocked', usedScreen: true })
        return fail(screenInput.message)
      }
    }
    const screenSource = screenInput?.kind === 'failed' ? undefined : screenInput?.kind

    provider ??= deps.makeProvider(found.key)
    void runAsk({
      id,
      provider,
      request: {
        modelId,
        system: options.system ?? systemPromptFor(screenSource),
        messages: [{ role: 'user', content: userContentFor(text, screenInput) }],
        maxTokens: QUICK_ASK_MAX_TOKENS,
        effort: QUICK_ASK_EFFORT,
      },
      pricing: getPricing(modelId),
      signal: controller.signal,
      emit: (message) => {
        emit(message)
        const entry = auditOutcome(modelId, includeScreen, screenSource, message)
        if (entry) svc.recordAudit(entry)
      },
    }).finally(() => {
      if (current?.id === id) current = null
    })
  }

  return {
    start,
    cancel,
    isBusy: () => current !== null,
    provider: readyProvider,
    resetProvider() {
      provider = null
    },
  }
}
