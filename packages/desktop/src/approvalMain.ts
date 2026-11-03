import { isTerminal, type ActionProposal } from '@ultron/core'
import { getPricing, selectModel, type ModelProvider } from '@ultron/core'
import { ipcMain } from 'electron'
import { createApprovalGate, type GateResult } from './approval/gate'
import { parseReviseRequest } from './approval/input'
import { reviseMessage } from './approval/revise'
import { APPROVAL_LINGER_MS } from './approval/timing'
import { MODEL_ROUTES, QUICK_ASK_TIER } from './ask/config'
import { CHANNELS, type ReviseReply } from './ipc'
import type { OverlayEvent, OverlayState } from './overlay/state'
import type { Services } from './services'

export interface ApprovalMainDeps {
  readonly isFromOverlay: (senderId: number) => boolean
  readonly sendToOverlay: (channel: string, payload: unknown) => void
  readonly dispatchOverlay: (event: OverlayEvent) => void
  readonly getOverlayState: () => OverlayState
  readonly services: () => Services
  /** A ready provider, or a user-facing reason there is none (no key, spending cap reached). */
  readonly getProvider: () => { readonly ok: true; readonly provider: ModelProvider } | { readonly ok: false; readonly reason: string }
}

export interface ApprovalMain {
  /** The entry point connectors call before any gated action. */
  readonly requestApproval: (proposal: ActionProposal, execute: () => Promise<void>) => Promise<GateResult>
  /** Returns true when Escape was handled here and the overlay must stay as it is. */
  readonly handleEscape: () => boolean
}

export function registerApproval(deps: ApprovalMainDeps): ApprovalMain {
  let isHolding = false
  let wasPinned = false

  function hold(): void {
    if (isHolding) return
    isHolding = true
    wasPinned = deps.getOverlayState().pinned
    deps.dispatchOverlay({ type: 'setPinned', pinned: true })
    deps.dispatchOverlay({ type: 'show' })
  }

  function releaseLater(): void {
    setTimeout(() => {
      if (gate.hasPending() || !isHolding) return
      isHolding = false
      deps.dispatchOverlay({ type: 'setPinned', pinned: wasPinned })
      deps.dispatchOverlay({ type: 'escape' })
    }, APPROVAL_LINGER_MS)
  }

  const gate = createApprovalGate({
    publish: (state) => {
      if (isTerminal(state.phase)) releaseLater()
      else hold()
      deps.sendToOverlay(CHANNELS.approvalState, state)
    },
    record: (entry) => deps.services().recordAudit(entry),
  })

  ipcMain.on(CHANNELS.approvalEvent, (event, payload) => {
    if (deps.isFromOverlay(event.sender.id)) gate.handle(payload)
  })

  ipcMain.handle(CHANNELS.approvalRevise, (event, payload): Promise<ReviseReply> | ReviseReply => {
    if (!deps.isFromOverlay(event.sender.id)) return { ok: false, reason: 'Not allowed.' }
    return revise(payload)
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
      ...(result.ok && result.costUsd !== undefined ? { costUsd: result.costUsd } : {}),
    })
    return result.ok ? { ok: true, text: result.text } : result
  }

  return {
    requestApproval: gate.request,
    handleEscape(): boolean {
      if (gate.isWorking()) return true
      const proposal = gate.currentProposal()
      if (!proposal) return false
      gate.handle({ id: proposal.id, event: { type: 'deny' } })
      return true
    },
  }
}
