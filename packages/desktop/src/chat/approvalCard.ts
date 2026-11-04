import { approvalMood, type ApprovalPhase, type ApprovalState, type Mood, type ProposalField } from '@ultron/core/policy'
import { buildApprovalView } from '../approval/viewModel'

/** What the notch page needs to draw one approval request. Draft text is in here, so it lives in memory only. */
export interface ApprovalCard {
  readonly proposalId: string
  readonly version: number
  readonly phase: ApprovalPhase
  readonly mode: 'review' | 'edit' | 'status'
  readonly eyebrow: string
  readonly title: string
  readonly fields: readonly ProposalField[]
  readonly primaryLabel: string | null
  readonly canEdit: boolean
  readonly canDeny: boolean
  readonly mood: Mood
  readonly failed: boolean
}

export const DENIED_TITLE = 'Okay, I left it alone.'

export function approvalCardFromState(state: ApprovalState): ApprovalCard {
  const view = buildApprovalView(state)
  return {
    proposalId: state.proposal.id,
    version: state.proposal.version,
    phase: state.phase,
    mode: view.mode,
    eyebrow: view.eyebrow,
    // a finished "May I send this?" must not keep asking
    title: state.phase === 'denied' ? DENIED_TITLE : view.title,
    fields: state.proposal.fields,
    primaryLabel: view.primaryLabel,
    canEdit: view.canEdit,
    canDeny: view.canDeny,
    mood: approvalMood(state),
    failed: state.phase === 'failed',
  }
}
