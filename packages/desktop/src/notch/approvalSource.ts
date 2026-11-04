import { proposalMood, type ApprovalState } from '@ultron/core/policy'
import type { NotchSource } from './controller'

export const WAITING_FOR_OK = 'Waiting for your OK'

export interface ApprovalSignals {
  /** Called with every state the approval gate publishes. */
  onPublish(state: ApprovalState): void
  readonly current: () => ApprovalState | undefined
  /** When an approval last finished successfully (epoch ms). A denial or a failure does not count. */
  doneAt(): number | undefined
  subscribe(listener: () => void): () => void
}

export function createApprovalSignals(deps: {
  readonly current: () => ApprovalState | undefined
  readonly now: () => number
}): ApprovalSignals {
  let doneAt: number | undefined
  const listeners = new Set<() => void>()
  return {
    onPublish(state) {
      if (state.phase === 'done') doneAt = deps.now()
      for (const listener of listeners) {
        try {
          listener()
        } catch (error) {
          console.error('[ultron] Approval listener failed', error instanceof Error ? error.name : 'unknown')
        }
      }
    },
    current: deps.current,
    doneAt: () => doneAt,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}

type AwarenessSource = Omit<NotchSource, 'approval' | 'approvalDoneAt'>

/**
 * The notch's view of the world: awareness plus the approval waiting in the chat. A waiting approval
 * must never be missed, so it shows even with awareness off, counts as one, and is never dimmed.
 */
export function withApprovals(awareness: AwarenessSource, approvals: ApprovalSignals): NotchSource {
  const phase = (): 'review' | 'working' | undefined => {
    const state = approvals.current()
    if (!state) return undefined
    return state.phase === 'proposed' || state.phase === 'editing' ? 'review' : state.phase === 'approved' || state.phase === 'working' ? 'working' : undefined
  }
  const waiting = (): boolean => phase() === 'review'
  return {
    on: () => awareness.on() || phase() !== undefined,
    paused: () => awareness.paused() && phase() === undefined,
    count: () => awareness.count() + (waiting() ? 1 : 0),
    judging: () => awareness.judging() || phase() === 'working',
    cappedSince: awareness.cappedSince,
    calm: () => awareness.calm() && phase() === undefined, // a waiting approval needs him awake
    peekTitle: () => (waiting() ? WAITING_FOR_OK : awareness.peekTitle()),
    approval() {
      const state = approvals.current()
      const current = phase()
      return state && current ? { phase: current, risky: proposalMood(state.proposal) === 'careful', editing: state.phase === 'editing' } : undefined
    },
    approvalDoneAt: approvals.doneAt,
    subscribe(listener) {
      const stopAwareness = awareness.subscribe(listener)
      const stopApprovals = approvals.subscribe(listener)
      return () => {
        stopAwareness()
        stopApprovals()
      }
    },
  }
}
