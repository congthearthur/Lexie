import { approvalMood, type ApprovalState } from '@ultron/core/policy'

export type MoodSymbol = 'm-ask' | 'm-worried' | 'm-work' | 'm-happy'

export interface ApprovalView {
  readonly moodSymbol: MoodSymbol
  readonly eyebrow: string
  readonly title: string
  readonly mode: 'review' | 'edit' | 'status'
  /** Label of the primary button, or null when there is nothing to click. */
  readonly primaryLabel: string | null
  readonly canEdit: boolean
  readonly canDeny: boolean
  /** Text for the polite live region. Empty when nothing new needs announcing. */
  readonly announcement: string
}

const SYMBOL_BY_MOOD = {
  asking: 'm-ask',
  careful: 'm-worried',
  working: 'm-work',
  done: 'm-happy',
} as const satisfies Record<ReturnType<typeof approvalMood>, MoodSymbol>

const EYEBROW_BY_MOOD = {
  asking: 'Ultron asks',
  careful: 'Needs your care',
  working: 'Ultron is working',
  done: 'All done',
} as const

const STATUS_VIEW = { primaryLabel: null, canEdit: false, canDeny: false } as const

export function buildApprovalView(state: ApprovalState): ApprovalView {
  const { phase, proposal } = state
  const mood = approvalMood(state)
  const moodView = { moodSymbol: SYMBOL_BY_MOOD[mood], eyebrow: EYEBROW_BY_MOOD[mood] }

  switch (phase) {
    case 'proposed':
      return {
        ...moodView,
        title: proposal.question,
        mode: 'review',
        primaryLabel: proposal.primaryLabel,
        canEdit: proposal.fields.some((field) => field.editable !== undefined),
        canDeny: true,
        announcement: '',
      }
    case 'editing':
      return {
        ...moodView,
        eyebrow: 'Editing draft',
        title: 'Make it yours',
        mode: 'edit',
        primaryLabel: 'Review',
        canEdit: false,
        canDeny: true,
        announcement: '',
      }
    case 'working':
      return { ...moodView, title: proposal.question, mode: 'status', ...STATUS_VIEW, announcement: 'Ultron is working' }
    case 'done':
      return {
        ...moodView,
        title: proposal.doneMessage,
        mode: 'status',
        ...STATUS_VIEW,
        announcement: proposal.doneMessage,
      }
    case 'failed':
      return {
        moodSymbol: 'm-worried',
        eyebrow: "That didn't go through",
        title: proposal.question,
        mode: 'status',
        ...STATUS_VIEW,
        announcement: 'The action failed',
      }
    case 'approved':
    case 'denied':
      return { ...moodView, title: proposal.question, mode: 'status', ...STATUS_VIEW, announcement: '' }
  }
}
