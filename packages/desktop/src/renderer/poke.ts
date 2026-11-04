/** Three clicks on his head within this long make him angry. */
export const POKE_CLICKS = 3
export const POKE_WINDOW_MS = 1200

export interface PokeCounter {
  /** Records one click at `now` (ms). Returns true on the click that completes a poke, then starts over. */
  poke(now: number): boolean
}

export function createPokeCounter(options: { readonly clicks: number; readonly windowMs: number }): PokeCounter {
  let times: readonly number[] = []
  return {
    poke(now) {
      times = [...times.filter((at) => now - at < options.windowMs), now]
      if (times.length < options.clicks) return false
      times = []
      return true
    },
  }
}
