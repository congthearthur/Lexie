import {
  computeCostUsd,
  getPricing,
  runAgentTurn,
  selectModel,
  type ActionProposal,
  type AgentEvent,
  type ConnectorRegistry,
} from '@ultron/core'
import type { ApprovalMain } from '../approvalMain'
import { MODEL_ROUTES, QUICK_ASK_EFFORT, QUICK_ASK_MAX_TOKENS, QUICK_ASK_TIER } from '../ask/config'
import type { AskMessage } from '../ask/controller'
import type { AskInput } from '../ask/input'
import { OVER_CAP_MESSAGE, type ReadyProvider } from '../ask/service'
import type { ThreadStore } from '../chat/thread'
import type { Services } from '../services'
import type { AuditEntry } from '../store/audit'
import { buildHistory } from './history'
import { buildAgentSystemPrompt } from './prompt'

export interface AgentServiceDeps {
  readonly services: () => Services
  /** A ready provider, or a user-facing reason there is none. The same one the quick ask uses. */
  readonly provider: () => ReadyProvider
  readonly registry: ConnectorRegistry
  readonly approvals: Pick<ApprovalMain, 'requestApproval' | 'denyPending'>
  readonly thread: ThreadStore
  readonly now: () => Date
  readonly timeZone: () => string
  readonly newId: () => string
}

export interface AgentService {
  /** Runs one typed request with tools. A new start (or cancel) first answers any open card with "Not now". */
  start(input: AskInput, emit: (message: AskMessage) => void): Promise<void>
  cancel(): void
  isBusy(): boolean
}

type AskEnd = Extract<AgentEvent, { type: 'end' }>['reason']

const OUTCOME_OF: Readonly<Record<AskEnd, 'done' | 'refused' | 'error' | 'cancelled'>> = {
  done: 'done',
  rounds: 'done',
  refusal: 'refused',
  error: 'error',
  cancelled: 'cancelled',
}

const GENERIC_ERROR = 'Something went wrong while asking the model.'

export function createAgentService(deps: AgentServiceDeps): AgentService {
  let current: { readonly id: string; readonly controller: AbortController } | null = null

  const cancel = (): void => {
    current?.controller.abort() // the turn's abort handler answers any open card with "Not now"
    current = null
  }

  async function start(input: AskInput, emit: (message: AskMessage) => void): Promise<void> {
    const { id, includeScreen } = input
    cancel()
    const svc = deps.services()
    const fail = (message: string): void => emit({ id, type: 'error', message, retryable: false })

    const selection = selectModel(MODEL_ROUTES, QUICK_ASK_TIER, 'personal')
    if (!selection.ok) {
      console.error(`[ultron] No allowed model: ${selection.reasons.join('; ')}`)
      return fail('No model is allowed for this request.')
    }
    const { modelId } = selection.route

    const ready = deps.provider()
    if (!ready.ok) {
      if (ready.reason === OVER_CAP_MESSAGE) svc.recordAudit({ type: 'ask', id, modelId, outcome: 'blocked', usedScreen: includeScreen })
      return fail(ready.reason)
    }

    const controller = new AbortController()
    current = { id, controller }
    const pricing = getPricing(modelId)
    let firstRoundCost: number | undefined
    let totalCost = 0
    let hasText = false
    let breakBeforeText = false

    const onEvent = (event: AgentEvent): void => {
      if (event.type === 'text') {
        if (breakBeforeText && hasText) emit({ id, type: 'delta', text: '\n\n' })
        breakBeforeText = false
        hasText = true
        return emit({ id, type: 'delta', text: event.text })
      }
      if (event.type === 'round') {
        const costUsd = pricing === undefined ? 0 : computeCostUsd(event.usage, pricing)
        totalCost += costUsd
        breakBeforeText = true
        if (event.round === 1) {
          firstRoundCost = costUsd
          return
        }
        return svc.recordAudit({ type: 'ask', id: deps.newId(), modelId, outcome: 'done', purpose: 'tool', costUsd })
      }
      if (event.type === 'end') finish(event)
    }

    const finish = (end: Extract<AgentEvent, { type: 'end' }>): void => {
      const outcome = OUTCOME_OF[end.reason]
      const entry: AuditEntry = {
        type: 'ask',
        id,
        modelId,
        outcome,
        usedScreen: false,
        ...(firstRoundCost === undefined ? {} : { costUsd: firstRoundCost }),
      }
      svc.recordAudit(entry)
      if (end.reason === 'cancelled') return emit({ id, type: 'cancelled' })
      if (end.reason === 'error') return emit({ id, type: 'error', message: end.message ?? GENERIC_ERROR, retryable: false })
      emit({
        id,
        type: 'done',
        stopReason: end.reason === 'refusal' ? 'refusal' : 'end_turn',
        ...(pricing === undefined ? {} : { costUsd: totalCost }),
      })
    }

    void runAgentTurn({
      provider: ready.provider,
      modelId,
      system: buildAgentSystemPrompt(deps.now(), deps.timeZone()),
      history: buildHistory(deps.thread.get().messages),
      registry: deps.registry,
      ctx: { now: deps.now(), timeZone: deps.timeZone() },
      maxTokens: QUICK_ASK_MAX_TOKENS,
      effort: QUICK_ASK_EFFORT,
      requestApproval: (proposal: ActionProposal, execute, signal) => deps.approvals.requestApproval(proposal, execute, signal),
      cancelPending: () => deps.approvals.denyPending(),
      newId: deps.newId,
      emit: onEvent,
      audit: (entry) => svc.recordAudit({ type: 'tool', id: deps.newId(), ...entry }),
      signal: controller.signal,
    })
      .catch((error: unknown) => {
        console.error('[ultron] Agent turn failed', error instanceof Error ? error.name : 'unknown')
        fail(GENERIC_ERROR)
      })
      .finally(() => {
        if (current?.id === id) current = null
      })
  }

  return { start, cancel, isBusy: () => current !== null }
}
