import type { NotchMode } from './view'

export function notchMode(input: {
  readonly awarenessOn: boolean
  readonly paused: boolean
  readonly suggestionCount: number
}): NotchMode {
  // awareness off no longer hides the notch: the bar stays and he sleeps
  if (!input.awarenessOn) return 'asleep'
  if (input.suggestionCount > 0) return 'pill'
  return input.paused ? 'paused' : 'ember'
}
