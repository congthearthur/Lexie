export interface PowerGateDeps {
  readonly pause: (untilMs: number) => void
  readonly resume: () => void
}

export interface PowerGate {
  lock(): void
  unlock(): void
  suspend(): void
  wake(): void
}

/**
 * Awareness may run only when the screen is unlocked AND the Mac is awake. A Mac that locks on
 * sleep reports `wake` before `unlock`, so each condition is tracked on its own: waking up
 * must not end the pause while the login screen is still showing.
 */
export function createPowerGate(deps: PowerGateDeps): PowerGate {
  let locked = false
  let asleep = false

  const apply = (): void => {
    if (locked || asleep) deps.pause(Infinity)
    else deps.resume()
  }

  return {
    lock() {
      locked = true
      apply()
    },
    unlock() {
      const was = locked
      locked = false
      if (was) apply()
    },
    suspend() {
      asleep = true
      apply()
    },
    wake() {
      const was = asleep
      asleep = false
      if (was) apply()
    },
  }
}
