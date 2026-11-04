import type { Result, Settings } from './settings'

export interface SafeSaveDeps {
  readonly current: () => Settings
  /** Writes the change to disk. May throw when the file cannot be written. */
  readonly update: (patch: Partial<Settings>) => Result<Settings>
  /** Makes the new settings take effect now (starts or stops awareness). */
  readonly apply: (settings: Settings) => void
  readonly logError: (message: string, name: string) => void
}

/**
 * Saves a settings change and applies it. If the file cannot be written the change still applies for this
 * session, so "Turn off" always stops him at once; the caller is told it was not saved. Never throws.
 */
export function saveAndApply(deps: SafeSaveDeps, patch: Partial<Settings>): boolean {
  let next: Settings
  let saved = false
  try {
    const result = deps.update(patch)
    if (!result.ok) {
      deps.logError('Settings change refused', 'refused')
      return false // a refused change never applies
    }
    next = result.value
    saved = true
  } catch (error) {
    deps.logError('Could not save settings', error instanceof Error ? error.name : 'unknown')
    next = { ...deps.current(), ...patch }
  }
  try {
    deps.apply(next)
  } catch (error) {
    deps.logError('Could not apply settings', error instanceof Error ? error.name : 'unknown')
  }
  return saved
}
