import type { NotchSource } from '../notch/controller'
import type { CalendarSuggestionStore } from './store'

export const CALENDAR_PEEK = 'A reminder idea'

type PlainSource = Omit<NotchSource, 'approval' | 'approvalDoneAt'>

/**
 * A calendar suggestion that is waiting shows the notch (even with screen awareness off), adds one to the
 * count and, if nothing else has a peek line, offers its own. While paused it shows nothing.
 */
export function withCalendarSuggestions(source: PlainSource, store: CalendarSuggestionStore, isOn: () => boolean): PlainSource {
  const waiting = (): boolean => isOn() && !source.paused() && store.shown() !== undefined
  return {
    on: () => source.on() || waiting(),
    paused: source.paused,
    count: () => source.count() + (waiting() ? 1 : 0),
    judging: source.judging,
    calm: source.calm,
    cappedSince: source.cappedSince,
    peekTitle: () => source.peekTitle() ?? (waiting() ? CALENDAR_PEEK : undefined),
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
