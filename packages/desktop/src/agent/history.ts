import type { ChatMessage } from '@ultron/core'
import type { ThreadMessage } from '../chat/thread'

export const HISTORY_MESSAGES = 20

/**
 * The chat so far as plain text for the model. Cards, empty messages and anything that came from reading the
 * screen are left out (screen text can carry someone else's instructions, so it never meets tools), same-side
 * neighbours are joined so the roles alternate, and the first message is always the user's.
 */
export function buildHistory(messages: readonly ThreadMessage[]): readonly ChatMessage[] {
  const spoken = messages.filter((message) => message.approval === undefined && message.fromScreen !== true && message.text.trim() !== '').slice(-HISTORY_MESSAGES)
  const merged: { role: 'user' | 'assistant'; content: string }[] = []
  for (const message of spoken) {
    const role = message.from === 'me' ? 'user' : 'assistant'
    const last = merged.at(-1)
    if (last?.role === role) merged[merged.length - 1] = { role, content: `${last.content}\n\n${message.text.trim()}` }
    else merged.push({ role, content: message.text.trim() })
  }
  const firstUser = merged.findIndex((message) => message.role === 'user')
  return firstUser === -1 ? [] : merged.slice(firstUser)
}
