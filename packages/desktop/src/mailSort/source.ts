import type { NotchSource } from '../notch/controller'
import type { MailSuggestionStore } from './store'

export const MAIL_PEEK = 'A priority email'

type PlainSource = Omit<NotchSource, 'approval' | 'approvalDoneAt'>

/**
 * A priority email that is waiting shows the notch (even with screen awareness off), adds one to the count and, if
 * nothing else has a peek line, offers its own. While paused it shows nothing. Never any sender or subject.
 */
export function withMailSuggestions(source: PlainSource, store: MailSuggestionStore, isOn: () => boolean): PlainSource {
  const waiting = (): boolean => isOn() && !source.paused() && store.shown() !== undefined
  return {
    on: () => source.on() || waiting(),
    paused: source.paused,
    count: () => source.count() + (waiting() ? 1 : 0),
    judging: source.judging,
    calm: source.calm,
    cappedSince: source.cappedSince,
    peekTitle: () => source.peekTitle() ?? (waiting() ? MAIL_PEEK : undefined),
    subscribe(listener) {
      const stopSource = source.subscribe(listener)
      const stopStore = store.subscribe(listener)
      return () => {
        stopSource()
        stopStore()
      }
    },
  }
}
