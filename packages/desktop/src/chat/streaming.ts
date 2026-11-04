import type { AskMessage } from '../ask/controller'
import { appendText, finishMessage, type ThreadStore } from './thread'

/**
 * Turns the ask service's messages into text growing in one thread message.
 * An answer that broke off keeps what arrived and shows the error under it, so it never looks complete.
 */
export function streamIntoMessage(
  thread: ThreadStore,
  id: string,
  onDone?: (stopReason: Extract<AskMessage, { type: 'done' }>['stopReason']) => void,
): (message: AskMessage) => void {
  return (message) => {
    if (message.type === 'delta') return thread.apply((t) => appendText(t, id, message.text))
    if (message.type === 'done') {
      thread.apply((t) => finishMessage(t, id))
      return onDone?.(message.stopReason)
    }
    const partial = thread.get().messages.find((item) => item.id === id)?.text ?? ''
    if (message.type === 'error' && partial !== '') thread.apply((t) => appendText(t, id, `\n\n${message.message}`))
    thread.apply((t) => finishMessage(t, id, message.type === 'error' ? message.message : 'Cancelled.'))
  }
}
