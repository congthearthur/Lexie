import type { AwarenessStats } from './loop'
import type { Suggestion } from './types'

/** What the Settings page is told about awareness. Suggestions are only included in debug builds. */
export interface AwarenessView {
  readonly on: boolean
  readonly paused: boolean
  readonly debug: boolean
  readonly stats: AwarenessStats
  readonly suggestions?: readonly Suggestion[]
}

export interface ViewInput {
  readonly on: boolean
  readonly stats: AwarenessStats
  readonly suggestions: readonly Suggestion[]
  readonly debug: boolean
  readonly now: number
}

export function buildAwarenessView(input: ViewInput): AwarenessView {
  const paused = input.stats.pausedUntil !== undefined && input.now < input.stats.pausedUntil
  const base = { on: input.on, paused, debug: input.debug, stats: input.stats }
  return input.debug ? { ...base, suggestions: input.suggestions } : base
}

const MINUTE_MS = 60_000
const HOUR_MINUTES = 60

/** One honest line so the user can always tell whether Ultron is looking. */
export function describeAwarenessStatus(
  view: Pick<AwarenessView, 'on' | 'paused' | 'stats'>,
  now: number,
): string {
  if (!view.on) return 'Off'
  if (view.paused) return 'Paused'
  const { lastReadAt } = view.stats
  if (lastReadAt === undefined) return 'On, nothing read yet'
  const minutes = Math.floor((now - lastReadAt) / MINUTE_MS)
  if (minutes < 1) return 'On, last read just now'
  if (minutes >= HOUR_MINUTES) return 'On, last read over an hour ago'
  return `On, last read ${minutes} min ago`
}
