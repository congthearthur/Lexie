import type { AskMessage } from '../ask/controller'
import type { AskInput } from '../ask/input'
import { addMessage, type ThreadStore } from '../chat/thread'
import { streamIntoMessage } from '../chat/streaming'
import type { AgentService } from '../agent/service'
import type { ChannelId, Inbound } from './types'

export const SAFE_ANSWER = "I answered on your Mac. To read answers here, switch on 'Names and subjects too' in Lexie's Settings."
const FAILED = "Sorry, I couldn't do that just now."
const MAX_INPUT_CHARS = 2000
const PREFIX: Readonly<Record<ChannelId, string>> = { whatsapp: 'From WhatsApp: ', notch: '' }

export interface ChannelConversationDeps {
  readonly thread: ThreadStore
  readonly agent: Pick<AgentService, 'start' | 'cancel'>
  readonly reply: (channel: ChannelId, text: string) => Promise<void>
  /** Whether the channel may carry the answer itself (names, subjects) or only a pointer to the Mac. */
  readonly content: () => 'full' | 'safe'
  readonly newId: () => string
  readonly now: () => number
  /** Marks which door the running turn came through (the reply tool needs to know), and clears it after. */
  readonly setOrigin: (channel: ChannelId | undefined) => void
}

export interface ChannelConversation {
  /** Runs one message from the owner as a normal turn (same chat, same tools, same cards) and sends the answer back. */
  handle(inbound: Inbound): Promise<void>
}

/** The caller has already checked the number: this only runs messages that came from the owner. */
export function createChannelConversation(deps: ChannelConversationDeps): ChannelConversation {
  return {
    async handle(inbound) {
      const text = `${PREFIX[inbound.channel]}${inbound.text}`.slice(0, MAX_INPUT_CHARS)
      const at = deps.now()
      const answerId = deps.newId()
      deps.thread.apply((t) => addMessage(t, { id: deps.newId(), from: 'me', text, at, chips: [], streaming: false }, at))
      deps.thread.apply((t) => addMessage(t, { id: answerId, from: 'ultron', text: '', at, chips: [], streaming: true }, at))
      deps.agent.cancel() // one request at a time: a new message ends the one before it
      const into = streamIntoMessage(deps.thread, answerId)
      let answer = ''
      let error: string | undefined
      const emit = (message: AskMessage): void => {
        if (message.type === 'delta') answer += message.text
        if (message.type === 'error') error = message.message
        into(message)
      }
      const input: AskInput = { id: deps.newId(), text, includeScreen: false, forcePicture: false }
      deps.setOrigin(inbound.channel)
      try {
        await deps.agent.start(input, emit, { answerId })
      } catch (thrown) {
        console.error('[ultron] A channel turn failed', thrown instanceof Error ? thrown.name : 'unknown')
        error = FAILED
      } finally {
        deps.setOrigin(undefined)
      }
      const said = error !== undefined ? (answer === '' ? error : FAILED) : answer.trim()
      if (said === '') return
      // an error text is ours (no mail in it); an answer may hold names and subjects, so it obeys the content switch
      await deps.reply(inbound.channel, error !== undefined ? said : deps.content() === 'full' ? said : SAFE_ANSWER)
    },
  }
}
