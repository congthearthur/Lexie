import type { OverlayEvent } from '../overlay/state'

export interface OverlayHoldDeps {
  readonly dispatch: (event: OverlayEvent) => void
  readonly isPinned: () => boolean
  readonly hasPending: () => boolean
  readonly lingerMs: number
  readonly setTimer: (fn: () => void, ms: number) => unknown
  readonly clearTimer: (handle: unknown) => void
}

export interface OverlayHold {
  /** Keeps the overlay open and pinned while an approval is on screen. Safe to call repeatedly. */
  readonly hold: () => void
  /** Closes the overlay after the linger, unless another approval has taken over by then. */
  readonly releaseSoon: () => void
}

export function createOverlayHold(deps: OverlayHoldDeps): OverlayHold {
  let isHolding = false
  let wasPinned = false
  let releaseTimer: unknown

  const cancelRelease = (): void => {
    if (releaseTimer !== undefined) deps.clearTimer(releaseTimer)
    releaseTimer = undefined
  }

  return {
    hold() {
      cancelRelease()
      if (isHolding) return
      isHolding = true
      wasPinned = deps.isPinned()
      deps.dispatch({ type: 'setPinned', pinned: true })
      deps.dispatch({ type: 'show' })
    },

    releaseSoon() {
      cancelRelease()
      releaseTimer = deps.setTimer(() => {
        releaseTimer = undefined
        if (!isHolding || deps.hasPending()) return
        isHolding = false
        // While held the overlay is pinned, so an unpinned overlay now means the user turned it off.
        deps.dispatch({ type: 'setPinned', pinned: deps.isPinned() ? wasPinned : false })
        deps.dispatch({ type: 'escape' })
      }, deps.lingerMs)
    },
  }
}
