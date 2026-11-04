import type { NotchSource } from './controller'

export const NOTICE_PEEK = 'Ultron has a quick hello'

type AwarenessSource = Omit<NotchSource, 'approval' | 'approvalDoneAt'>

/**
 * While Ultron's first hello is due, the notch shows even though awareness is still off: a count of one
 * and a peek line. The panel does not open by itself; the person opens it when they are ready.
 */
export function withNotice(
  awareness: AwarenessSource,
  notice: { readonly pending: () => boolean; readonly subscribe: (listener: () => void) => () => void },
): AwarenessSource {
  return {
    on: () => awareness.on() || notice.pending(),
    paused: () => awareness.paused() && !notice.pending(),
    count: () => awareness.count() + (notice.pending() ? 1 : 0),
    judging: awareness.judging,
    // nothing is being read yet, so he should look calm rather than awake
    calm: () => awareness.calm() || notice.pending(),
    cappedSince: awareness.cappedSince,
    peekTitle: () => (notice.pending() ? NOTICE_PEEK : awareness.peekTitle()),
    subscribe(listener) {
      const stopAwareness = awareness.subscribe(listener)
      const stopNotice = notice.subscribe(listener)
      return () => {
        stopAwareness()
        stopNotice()
      }
    },
  }
}
