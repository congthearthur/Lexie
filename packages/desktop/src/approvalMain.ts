import { getPricing, selectModel, type ActionProposal, type ApprovalState, type ModelProvider } from '@ultron/core'
import { createApprovalGate, type GateResult } from './approval/gate'
import { parseReviseRequest } from './approval/input'
import { reviseMessage } from './approval/revise'
import { MODEL_ROUTES, QUICK_ASK_TIER } from './ask/config'
import type { ReviseReply } from './ipc'
import type { Services } from './services'

export interface ApprovalMainDeps {
  /** Every change of the approval on screen, to be shown as a card in the chat. */
  readonly publish: (state: ApprovalState) => void
  readonly services: () => Services
  /** A ready provider, or a user-facing reason there is none (no key, spending cap reached). */
  readonly getProvider: () => { readonly ok: true; readonly provider: ModelProvider } | { readonly ok: false; readonly reason: string }
}

export interface ApprovalMain {
  /** The entry point connectors call before any gated action. */
  readonly requestApproval: (
    proposal: ActionProposal,
    execute: (approved: ActionProposal) => Promise<void>,
    signal?: AbortSignal,
  ) => Promise<GateResult>
  readonly hasPending: () => boolean
  /** Denies the open card as "Not now" (Stop, or a new message). Nothing happens if none is open. */
  readonly denyPending: () => void
  /** The approval on screen, if one is waiting or being worked on. */
  readonly state: () => ApprovalState | undefined
  /** An untrusted answer from the notch page. Invalid, stale or too-early events are ignored by the gate. */
  readonly handleEvent: (payload: unknown) => void
  /** An untrusted Revise request from the notch page. */
  readonly revise: (payload: unknown) => Promise<ReviseReply>
}

export function registerApproval(deps: ApprovalMainDeps): ApprovalMain {
  const gate = createApprovalGate({
    publish: deps.publish,
    record: (entry) => deps.services().recordAudit(entry),
  })

  async function revise(payload: unknown): Promise<ReviseReply> {
    const parsed = parseReviseRequest(payload)
    if (!parsed.ok) return { ok: false, reason: parsed.reason }
    const proposal = gate.currentProposal()
    if (!proposal || proposal.id !== parsed.value.id) {
      return { ok: false, reason: 'This draft is no longer open.' }
    }
    const selection = selectModel(MODEL_ROUTES, QUICK_ASK_TIER, proposal.dataClass)
    if (!selection.ok) return { ok: false, reason: 'No model is allowed to revise this draft.' }
    const ready = deps.getProvider()
    if (!ready.ok) return { ok: false, reason: ready.reason }

    const { modelId } = selection.route
    const result = await reviseMessage(
      { provider: ready.provider, pricing: getPricing(modelId), signal: new AbortController().signal },
      { modelId, ...parsed.value },
    )
    deps.services().recordAudit({
      type: 'ask',
      id: crypto.randomUUID(),
      modelId,
      outcome: result.ok ? 'done' : 'error',
      purpose: 'revise',
      ...(result.costUsd === undefined ? {} : { costUsd: result.costUsd }),
    })
    return result.ok ? { ok: true, text: result.text } : { ok: false, reason: result.reason }
  }

  return {
    requestApproval: gate.request,
    hasPending: gate.hasPending,
    denyPending: gate.denyCurrent,
    state: gate.currentState,
    handleEvent: gate.handle,
    revise,
  }
}
