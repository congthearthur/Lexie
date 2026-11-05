import {
  isTerminal,
  reduceApproval,
  startApproval,
  type ActionProposal,
  type ApprovalEvent,
  type ApprovalState,
} from '@ultron/core'
import type { ApprovalAuditEntry } from '../store/audit'
import { parseApprovalEvent } from './input'
import { APPROVE_ARM_MS } from './timing'

export type GateResult = 'done' | 'failed' | 'denied'

export interface ApprovalGateDeps {
  readonly publish: (state: ApprovalState) => void
  readonly record: (entry: ApprovalAuditEntry) => void
  readonly now?: () => number
  readonly armMs?: number
}

export interface ApprovalGate {
  /**
   * Shows a proposal (after any earlier ones) and runs `execute` only if the user approves it.
   * `execute` receives the exact version the user approved, edits included: act only on that.
   * Errors it throws are logged as-is, so connectors must keep message content, recipients and
   * file contents out of the errors they throw.
   */
  request(
    proposal: ActionProposal,
    execute: (approved: ActionProposal) => Promise<void>,
    /** When it aborts before the card is shown (or while it is queued) the request is dropped and answered 'denied'. */
    signal?: AbortSignal,
  ): Promise<GateResult>
  /** Handles an untrusted renderer event. Invalid or stale events are ignored. */
  handle(rawPayload: unknown): void
  hasPending(): boolean
  isWorking(): boolean
  currentProposal(): ActionProposal | undefined
  /** Answers the open card with "Not now" if the user has not approved it yet. A card being carried out is left to finish. */
  denyCurrent(): void
  /** The state currently on screen, for resending to a card that reloaded. */
  currentState(): ApprovalState | undefined
}

interface Active {
  state: ApprovalState
  readonly execute: (approved: ActionProposal) => Promise<void>
  readonly settle: (result: GateResult) => void
  readonly shownAt: number
}

export function createApprovalGate(deps: ApprovalGateDeps): ApprovalGate {
  const now = deps.now ?? Date.now
  const armMs = deps.armMs ?? APPROVE_ARM_MS
  let active: Active | undefined
  const waiting: Array<() => void> = []

  function apply(current: Active, event: ApprovalEvent): boolean {
    const next = reduceApproval(current.state, event)
    if (next === current.state) return false
    current.state = next
    deps.publish(next)
    return true
  }

  function finish(current: Active, result: GateResult, audit: ApprovalAuditEntry): void {
    deps.record(audit)
    current.settle(result)
    waiting.shift()?.()
  }

  function auditBase(state: ApprovalState) {
    return { type: 'approval', id: state.proposal.id, kind: state.proposal.kind } as const
  }

  async function runApproved(current: Active): Promise<void> {
    apply(current, { type: 'started' })
    let ok = true
    try {
      await current.execute(current.state.proposal)
    } catch (error) {
      console.error('[ultron] Approved action failed', error)
      ok = false
    }
    apply(current, { type: 'finished', ok })
    const { state } = current
    finish(current, ok ? 'done' : 'failed', {
      ...auditBase(state),
      outcome: state.edited ? 'edited_then_approved' : 'approved',
      result: ok ? 'done' : 'failed',
    })
  }

  function start(proposal: ActionProposal, execute: (approved: ActionProposal) => Promise<void>): Promise<GateResult> {
    return new Promise((settle) => {
      const current: Active = { state: startApproval(proposal), execute, settle, shownAt: now() }
      active = current
      deps.publish(current.state)
    })
  }

  return {
    request(proposal, execute, signal) {
      if (signal?.aborted) return Promise.resolve('denied')
      if (active === undefined || isTerminal(active.state.phase)) {
        return start(proposal, execute)
      }
      return new Promise((resolve) => {
        const turn = (): void => {
          signal?.removeEventListener('abort', drop)
          resolve(start(proposal, execute))
        }
        const drop = (): void => {
          const index = waiting.indexOf(turn)
          if (index >= 0) waiting.splice(index, 1)
          resolve('denied')
        }
        waiting.push(turn)
        signal?.addEventListener('abort', drop, { once: true })
      })
    },

    handle(rawPayload) {
      const parsed = parseApprovalEvent(rawPayload)
      if (!parsed.ok) {
        console.error(`[ultron] Rejected approval event: ${parsed.reason}`)
        return
      }
      const current = active
      if (!current || isTerminal(current.state.phase) || current.state.proposal.id !== parsed.value.id) {
        return
      }
      const isTooEarly = parsed.value.event.type === 'approve' && now() - current.shownAt < armMs
      if (isTooEarly || !apply(current, parsed.value.event)) return
      if (current.state.phase === 'approved') void runApproved(current)
      if (current.state.phase === 'denied') {
        finish(current, 'denied', { ...auditBase(current.state), outcome: 'denied' })
      }
    },

    denyCurrent() {
      const current = active
      if (!current || isTerminal(current.state.phase) || !apply(current, { type: 'deny' })) return
      finish(current, 'denied', { ...auditBase(current.state), outcome: 'denied' })
    },

    hasPending: () => active !== undefined && !isTerminal(active.state.phase),
    isWorking: () => active?.state.phase === 'working' || active?.state.phase === 'approved',
    currentState: () => (active && !isTerminal(active.state.phase) ? active.state : undefined),
    currentProposal: () =>
      active && !isTerminal(active.state.phase) ? active.state.proposal : undefined,
  }
}
