import type { ApprovalState } from '@ultron/core/policy'
import { approvalCardFromState } from './approvalCard'
import { addMessage, replaceMessage, type ThreadMessage, type ThreadStore } from './thread'

export interface ApprovalThread {
  /** Shows the state of an approval as one message in the chat: added the first time, updated in place after. */
  publish(state: ApprovalState): void
}

export function createApprovalThread(deps: {
  readonly thread: ThreadStore
  readonly newId: () => string
  readonly now: () => number
}): ApprovalThread {
  return {
    publish(state) {
      const approval = approvalCardFromState(state)
      const existing = deps.thread.get().messages.find((message) => message.approval?.proposalId === approval.proposalId)
      const id = existing?.id ?? deps.newId()
      const message: ThreadMessage = { id, from: 'ultron', text: '', at: existing?.at ?? deps.now(), chips: [], streaming: false, approval }
      deps.thread.apply((thread) => (existing ? replaceMessage(thread, id, message) : addMessage(thread, message, deps.now())))
    },
  }
}
