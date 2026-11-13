import type { MailChat } from '../mailSort/chat'
import type { SummaryTap } from '../mailSort/summaryTap'
import type { Channel } from './types'

export interface NotchChannelDeps {
  readonly chat: Pick<MailChat, 'postSummary' | 'postNote'>
  readonly tap: Pick<SummaryTap, 'raise'>
}

/** The notch: on this Mac, so it may always show the full text. What the owner types there goes straight to the chat. */
export function createNotchChannel(deps: NotchChannelDeps): Channel {
  return {
    id: 'notch',
    isReady: () => true,
    async deliver(message) {
      if (message.kind === 'recap') {
        deps.chat.postSummary(message.full, message.spamIds ?? [])
        deps.tap.raise()
      } else if (message.kind !== 'alert') {
        // an alert is already on screen through the notch's own suggestion queue; saying it again would be a repeat
        deps.chat.postNote(message.full)
      }
      return true
    },
    onInbound: () => () => {},
  }
}
