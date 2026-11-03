import type { ActionKind, DataClass } from './index'

export type EditableKind = 'text' | 'multiline' | 'addresses'

export interface ProposalField {
  readonly key: string
  readonly label: string
  readonly value: string
  readonly editable?: EditableKind
}

/** One thing Ultron wants to do, shown to the user before it happens. */
export interface ActionProposal {
  readonly id: string
  readonly version: number
  readonly kind: ActionKind
  readonly dataClass: DataClass
  readonly question: string
  readonly primaryLabel: string
  readonly doneMessage: string
  readonly external: boolean
  readonly fields: readonly ProposalField[]
}

export type Mood = 'asking' | 'careful' | 'working' | 'done'

export type ApprovalPhase =
  | 'proposed'
  | 'editing'
  | 'approved'
  | 'working'
  | 'done'
  | 'failed'
  | 'denied'

export interface ApprovalState {
  readonly phase: ApprovalPhase
  readonly proposal: ActionProposal
  readonly edited: boolean
}

export type ApprovalEvent =
  | { readonly type: 'startEdit' }
  | { readonly type: 'cancelEdit' }
  | { readonly type: 'applyEdits'; readonly values: Readonly<Record<string, string>> }
  | { readonly type: 'approve'; readonly version: number }
  | { readonly type: 'deny' }
  | { readonly type: 'started' }
  | { readonly type: 'finished'; readonly ok: boolean }

const TERMINAL_PHASES: ReadonlySet<ApprovalPhase> = new Set(['done', 'failed', 'denied'])

export function isTerminal(phase: ApprovalPhase): boolean {
  return TERMINAL_PHASES.has(phase)
}

export function proposalMood(
  proposal: Pick<ActionProposal, 'kind' | 'external'>,
): 'asking' | 'careful' {
  const isRisky = proposal.kind === 'delete' || proposal.kind === 'pay' || proposal.external
  return isRisky ? 'careful' : 'asking'
}

export function startApproval(proposal: ActionProposal): ApprovalState {
  return { phase: 'proposed', proposal, edited: false }
}

export function approvalMood(state: ApprovalState): Mood {
  if (state.phase === 'working') return 'working'
  if (state.phase === 'done') return 'done'
  return proposalMood(state.proposal)
}

function applyEdits(
  state: ApprovalState,
  values: Readonly<Record<string, string>>,
): ApprovalState {
  let changed = false
  const fields = state.proposal.fields.map((field) => {
    const next = values[field.key]
    if (field.editable === undefined || next === undefined || next === field.value) return field
    changed = true
    return { ...field, value: next }
  })
  if (!changed) return { ...state, phase: 'proposed' }
  return {
    phase: 'proposed',
    edited: true,
    proposal: { ...state.proposal, version: state.proposal.version + 1, fields },
  }
}

/** Pure transition function. Illegal transitions return the same state object. */
export function reduceApproval(state: ApprovalState, event: ApprovalEvent): ApprovalState {
  switch (event.type) {
    case 'startEdit':
      return state.phase === 'proposed' ? { ...state, phase: 'editing' } : state
    case 'cancelEdit':
      return state.phase === 'editing' ? { ...state, phase: 'proposed' } : state
    case 'applyEdits':
      return state.phase === 'editing' ? applyEdits(state, event.values) : state
    case 'approve':
      if (state.phase !== 'proposed' || event.version !== state.proposal.version) return state
      return { ...state, phase: 'approved' }
    case 'deny':
      return state.phase === 'proposed' || state.phase === 'editing'
        ? { ...state, phase: 'denied' }
        : state
    case 'started':
      return state.phase === 'approved' ? { ...state, phase: 'working' } : state
    case 'finished':
      if (state.phase !== 'working') return state
      return { ...state, phase: event.ok ? 'done' : 'failed' }
  }
}
