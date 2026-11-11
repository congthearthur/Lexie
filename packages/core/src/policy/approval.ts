import type { ActionKind, DataClass } from './index'

export type EditableKind = 'text' | 'multiline' | 'addresses' | 'datetime' | 'list' | 'checklist'

export interface ProposalField {
  readonly key: string
  readonly label: string
  readonly value: string
  readonly editable?: EditableKind
  /** The allowed values of a `list` field, or every item of a `checklist` (whose value is the ticked ones, one per line). */
  readonly options?: readonly string[]
}

/** One thing Lexie wants to do, shown to the user before it happens. */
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

const DATETIME_PATTERN = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/

/** True for a local `YYYY-MM-DDTHH:mm` that is a real calendar date and a real time. */
export function isValidDatetimeValue(value: string): boolean {
  const match = DATETIME_PATTERN.exec(value)
  if (!match) return false
  const [year, month, day, hour, minute] = match.slice(1).map(Number) as [number, number, number, number, number]
  if (hour > 23 || minute > 59) return false
  const date = new Date(Date.UTC(year, month - 1, day))
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
}

/** The ticked items of a checklist, in the order of its options; undefined when the edit is not acceptable (nothing ticked, or an item that is not an option). */
function checklistValue(field: ProposalField, next: string): string | undefined {
  const options = field.options ?? []
  const ticked = new Set(next.split('\n'))
  if (next === '' || [...ticked].some((line) => !options.includes(line))) return undefined
  return options.filter((option) => ticked.has(option)).join('\n')
}

/** The value an edit would store, or undefined when the edit is not acceptable. */
function acceptedValue(field: ProposalField, next: string): string | undefined {
  if (field.editable === 'datetime') return isValidDatetimeValue(next) ? next : undefined
  if (field.editable === 'list') return field.options?.includes(next) ? next : undefined
  if (field.editable === 'checklist') return checklistValue(field, next)
  return next
}

function applyEdits(
  state: ApprovalState,
  values: Readonly<Record<string, string>>,
): ApprovalState {
  let changed = false
  const fields = state.proposal.fields.map((field) => {
    const next = values[field.key]
    if (field.editable === undefined || next === undefined) return field
    const value = acceptedValue(field, next)
    if (value === undefined || value === field.value) return field
    changed = true
    return { ...field, value }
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
