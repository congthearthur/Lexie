import type { NotchMode } from './view'

export function notchMode(input: {
  readonly awarenessOn: boolean
  readonly paused: boolean
  readonly suggestionCount: number
}): NotchMode {
  if (!input.awarenessOn) return 'hidden'
  if (input.suggestionCount > 0) return 'pill'
  return input.paused ? 'paused' : 'ember'
}
