import type { NotchSource } from '../notch/controller'
import type { MailSuggestionStore } from './store'
import type { SummaryTap } from './summaryTap'

export const MAIL_PEEK = 'A priority email'
export const MAIL_SUMMARY_PEEK = 'Your mail summary'

type PlainSource = Omit<NotchSource, 'approval' | 'approvalDoneAt'>

/**
 * A priority email that is waiting shows the notch (even with screen awareness off), adds one to the count and, if
 * nothing else has a peek line, offers its own. While paused it shows nothing. Never any sender or subject.
 */
export function withMailSuggestions(source: PlainSource, store: MailSuggestionStore, isOn: () => boolean, summary?: SummaryTap): PlainSource {
  const active = (): boolean => isOn() && !source.paused()
  const waiting = (): boolean => active() && store.shown() !== undefined
  const summaryWaiting = (): boolean => active() && summary?.pending() === true
  return {
    on: () => source.on() || waiting() || summaryWaiting(),
    paused: source.paused,
    count: () => source.count() + (waiting() ? 1 : 0) + (summaryWaiting() ? 1 : 0),
    judging: source.judging,
    calm: source.calm,
    cappedSince: source.cappedSince,
    peekTitle: () => source.peekTitle() ?? (waiting() ? MAIL_PEEK : summaryWaiting() ? MAIL_SUMMARY_PEEK : undefined),
    subscribe(listener) {
      const stops = [source.subscribe(listener), store.subscribe(listener), ...(summary ? [summary.subscribe(listener)] : [])]
      return () => stops.forEach((stop) => stop())
    },
  }
}
