export const PAUSE_OPTIONS = ['15 minutes', '1 hour', 'Until tomorrow'] as const
export type PauseOption = (typeof PAUSE_OPTIONS)[number]

/** "Until tomorrow" ends at this hour of the next morning (or this morning, if it is still night). */
export const TOMORROW_HOUR = 7
const MINUTE_MS = 60_000

export function isPauseOption(value: unknown): value is PauseOption {
  return typeof value === 'string' && (PAUSE_OPTIONS as readonly string[]).includes(value)
}

/** When a chosen pause ends, as epoch milliseconds. */
export function pauseUntil(option: PauseOption, now: Date): number {
  if (option === '15 minutes') return now.getTime() + 15 * MINUTE_MS
  if (option === '1 hour') return now.getTime() + 60 * MINUTE_MS
  const morning = new Date(now)
  morning.setHours(TOMORROW_HOUR, 0, 0, 0)
  if (morning.getTime() <= now.getTime()) morning.setDate(morning.getDate() + 1)
  return morning.getTime()
}

export interface PauseControl {
  /** The user chose a pause. It replaces an earlier one. */
  pauseFor(option: PauseOption): void
  /** The user pressed Resume. */
  resume(): void
  /** The screen locked or the Mac slept (true) or came back (false). */
  setPowerPaused(paused: boolean): void
  /** The end of the pause the user chose, if it is still running. */
  userPausedUntil(): number | undefined
}

/**
 * The screen lock and the user's own pause both pause awareness. They are kept apart so that
 * unlocking the screen never cancels a pause the user chose, and Resume never wakes a locked Mac.
 */
export function createPauseControl(deps: {
  readonly loop: { readonly pause: (untilMs: number) => void; readonly resume: () => void }
  readonly now: () => number
  readonly notify: () => void
}): PauseControl {
  let powerPaused = false
  let userUntil: number | undefined

  const running = (): number | undefined => (userUntil !== undefined && userUntil > deps.now() ? userUntil : undefined)

  function apply(): void {
    const until = running()
    if (until === undefined) userUntil = undefined
    if (powerPaused) deps.loop.pause(Infinity)
    else if (until !== undefined) deps.loop.pause(until)
    else deps.loop.resume()
    deps.notify()
  }

  return {
    pauseFor(option) {
      userUntil = pauseUntil(option, new Date(deps.now()))
      apply()
    },
    resume() {
      userUntil = undefined
      apply()
    },
    setPowerPaused(paused) {
      powerPaused = paused
      apply()
    },
    userPausedUntil: running,
  }
}
