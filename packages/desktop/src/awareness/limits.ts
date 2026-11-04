export const MIN_CALL_INTERVAL_MS = 60_000
export const MAX_CALLS_PER_HOUR = 12
export const COOLDOWN_MS = 30 * 60_000
/** Awareness stops at this share of the monthly cap so quick ask keeps working. */
export const AWARENESS_CAP_FRACTION = 0.8

const HOUR_MS = 60 * 60_000

export interface CallLimiter {
  canCallNow(now: number): 'ok' | 'too_soon' | 'hourly_limit'
  isCoolingDown(key: string, now: number): boolean
  /** Records one model call and starts a cooldown for each key. */
  record(keys: readonly string[], now: number): void
  /** Starts a cooldown for one key without counting a model call (the user said "Not now"). */
  coolDown(key: string, now: number): void
}

/** Bounds how often the model is asked. Checking never records; only `record` does. */
export function createCallLimiter(): CallLimiter {
  let calls: readonly number[] = []
  const coolUntil = new Map<string, number>()

  const prune = (now: number): void => {
    calls = calls.filter((at) => now - at < HOUR_MS)
    for (const [key, until] of coolUntil) if (until <= now) coolUntil.delete(key)
  }

  return {
    canCallNow(now) {
      prune(now)
      const last = calls.at(-1)
      if (last !== undefined && now - last < MIN_CALL_INTERVAL_MS) return 'too_soon'
      return calls.length >= MAX_CALLS_PER_HOUR ? 'hourly_limit' : 'ok'
    },

    isCoolingDown(key, now) {
      prune(now)
      return (coolUntil.get(key) ?? 0) > now
    },

    record(keys, now) {
      prune(now)
      calls = [...calls, now]
      for (const key of keys) coolUntil.set(key, now + COOLDOWN_MS)
    },

    coolDown(key, now) {
      prune(now)
      coolUntil.set(key, now + COOLDOWN_MS)
    },
  }
}
