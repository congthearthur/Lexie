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
  /** Proposal id -> the message that shows it. */
  const messageIds = new Map<string, string>()

  return {
    publish(state) {
      const approval = approvalCardFromState(state)
      const existing = messageIds.get(approval.proposalId)
      const found = existing !== undefined && deps.thread.get().messages.some((message) => message.id === existing)
      const id = found ? existing : deps.newId()
      const message: ThreadMessage = { id, from: 'ultron', text: '', at: deps.now(), chips: [], streaming: false, approval }
      messageIds.set(approval.proposalId, id)
      deps.thread.apply((thread) => (found ? replaceMessage(thread, id, { ...message, at: thread.messages.find((m) => m.id === id)?.at ?? message.at }) : addMessage(thread, message, deps.now())))
    },
  }
}
