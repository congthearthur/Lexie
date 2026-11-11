import type { ChatMessage } from '@ultron/core'
import type { ThreadMessage } from '../chat/thread'

export const HISTORY_MESSAGES = 20

const NOTE_PREFIX = 'What my tools showed last turn, for reference only:'

/**
 * The chat so far as plain text for the model. Cards, empty messages and anything that came from reading the
 * screen are left out (screen text can carry someone else's instructions, so it never meets tools),
 * same-side neighbours are joined so the roles alternate, and the first message is always the user's.
 * `notes` maps an Lexie message id to what its tools showed, so "move it to 1pm" can refer to an event.
 */
export function buildHistory(messages: readonly ThreadMessage[], notes: ReadonlyMap<string, string> = new Map()): readonly ChatMessage[] {
  const spoken = messages
    .filter((message) => message.approval === undefined && message.fromScreen !== true && message.fromMail !== true && message.fromAutomation !== true)
    .map((message) => {
      const note = message.from === 'ultron' ? notes.get(message.id) : undefined
      const text = message.text.trim()
      return { from: message.from, text: note === undefined ? text : `${text === '' ? '' : `${text}\n\n`}[${NOTE_PREFIX} ${note}]` }
    })
    .filter((message) => message.text !== '')
    .slice(-HISTORY_MESSAGES)
  const merged: { role: 'user' | 'assistant'; content: string }[] = []
  for (const message of spoken) {
    const role = message.from === 'me' ? 'user' : 'assistant'
    const last = merged.at(-1)
    if (last?.role === role) merged[merged.length - 1] = { role, content: `${last.content}\n\n${message.text}` }
    else merged.push({ role, content: message.text })
  }
  const firstUser = merged.findIndex((message) => message.role === 'user')
  return firstUser === -1 ? [] : merged.slice(firstUser)
}
