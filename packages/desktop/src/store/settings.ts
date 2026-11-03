export interface Settings {
  readonly hotkey: string
  readonly monthlyCapUsd: number
}

export type Result<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly reason: string }

export type HotkeyCheck = { readonly ok: true } | { readonly ok: false; readonly reason: string }

export const MAX_MONTHLY_CAP_USD = 10_000

const MODIFIERS: ReadonlySet<string> = new Set([
  'Command',
  'Control',
  'Alt',
  'Option',
  'Shift',
  'CommandOrControl',
])
const PRIMARY_MODIFIERS: ReadonlySet<string> = new Set([
  'Command',
  'Control',
  'Alt',
  'Option',
  'CommandOrControl',
])
const KEY_PATTERN = /^([A-Za-z0-9]|Space|F([1-9]|1[0-9]|2[0-4]))$/

const bad = (reason: string): HotkeyCheck => ({ ok: false, reason })

export function validateHotkey(hotkey: string): HotkeyCheck {
  const parts = hotkey.split('+')
  const key = parts.at(-1) ?? ''
  const modifiers = parts.slice(0, -1)
  if (modifiers.length === 0) return bad('Add at least one modifier key (Command, Control, Alt).')
  if (modifiers.some((m) => !MODIFIERS.has(m))) return bad('Unknown modifier key.')
  if (!modifiers.some((m) => PRIMARY_MODIFIERS.has(m))) {
    return bad('Use Command, Control or Alt, not Shift alone.')
  }
  if (MODIFIERS.has(key)) return bad('Add a letter, number, Space or function key.')
  if (!KEY_PATTERN.test(key)) {
    return bad('Punctuation keys move between keyboard layouts; use a letter, number, Space or F-key.')
  }
  return { ok: true }
}

const isValidCap = (value: unknown): value is number =>
  typeof value === 'number' &&
  Number.isFinite(value) &&
  value >= 0 &&
  value <= MAX_MONTHLY_CAP_USD

/** Lenient: used when loading from disk. Invalid fields fall back to defaults. */
export function parseSettings(raw: unknown, defaults: Settings): Settings {
  if (typeof raw !== 'object' || raw === null) return defaults
  const { hotkey, monthlyCapUsd } = raw as Record<string, unknown>
  return {
    hotkey:
      typeof hotkey === 'string' && validateHotkey(hotkey).ok ? hotkey : defaults.hotkey,
    monthlyCapUsd: isValidCap(monthlyCapUsd) ? monthlyCapUsd : defaults.monthlyCapUsd,
  }
}

/** Strict: used for user input. Returns a new object, never mutates `current`. */
export function applySettingsPatch(
  current: Settings,
  patch: Partial<Settings>,
): Result<Settings> {
  const hotkey = patch.hotkey ?? current.hotkey
  const monthlyCapUsd = patch.monthlyCapUsd ?? current.monthlyCapUsd
  const hotkeyCheck = validateHotkey(hotkey)
  if (!hotkeyCheck.ok) return hotkeyCheck
  if (!isValidCap(monthlyCapUsd)) {
    return { ok: false, reason: `Monthly cap must be between 0 and ${MAX_MONTHLY_CAP_USD}.` }
  }
  return { ok: true, value: { hotkey, monthlyCapUsd } }
}
