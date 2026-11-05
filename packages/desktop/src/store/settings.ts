export type AwarenessChoice = 'unset' | 'on' | 'off'

/** What 'unset' means once the first-start notice has been shown. Before that, nothing is read. */
export const AWARENESS_DEFAULT_ON = true

export interface Settings {
  readonly hotkey: string
  readonly monthlyCapUsd: number
  /** Apps (name or bundle id) and sites (host) Ultron must never read. Stored trimmed and lower case. */
  readonly screenExclusions: readonly string[]
  /** The user's own choice about continuous screen awareness; 'unset' until they decide. */
  readonly awarenessChoice: AwarenessChoice
  /** Whether Ultron's first hello (what he reads, and "Turn off") has been shown. Until it has, 'unset' is off. */
  readonly awarenessNoticeSeen: boolean
  /** Whether Ultron may read the calendar in the background to suggest reminders. Off until the user turns it on. */
  readonly calendarSuggestions: boolean
}

export type Result<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly reason: string }

export type HotkeyCheck = { readonly ok: true } | { readonly ok: false; readonly reason: string }

export const MAX_MONTHLY_CAP_USD = 10_000
export const MAX_SCREEN_EXCLUSIONS = 50
export const MAX_EXCLUSION_LENGTH = 100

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

const URL_SCHEME = /^[a-z][a-z0-9+.-]*:\/\//

/** A pasted address becomes its bare host (no scheme, path, port or www.); app names pass through. */
function normaliseRule(raw: string): string {
  const rule = raw.trim().toLowerCase()
  const looksLikeAddress = URL_SCHEME.test(rule) || (!rule.includes(' ') && /[./]/.test(rule))
  if (!looksLikeAddress) return rule
  let host = rule
  if (URL_SCHEME.test(rule)) {
    try {
      host = new URL(rule).hostname
    } catch {
      return rule
    }
  } else {
    host = (rule.split('/')[0] ?? '').replace(/:\d+$/, '')
  }
  return host.replace(/^www\./, '')
}

function normaliseExclusions(raw: readonly string[]): readonly string[] {
  const cleaned = raw.map(normaliseRule).filter((rule) => rule.length > 0)
  return [...new Set(cleaned)]
}

const AWARENESS_CHOICES: readonly AwarenessChoice[] = ['unset', 'on', 'off']
const isAwarenessChoice = (value: unknown): value is AwarenessChoice =>
  typeof value === 'string' && (AWARENESS_CHOICES as readonly string[]).includes(value)

type AwarenessSettings = Pick<Settings, 'awarenessChoice' | 'awarenessNoticeSeen'>

export const isAwarenessOn = (settings: AwarenessSettings): boolean =>
  settings.awarenessChoice === 'unset' ? AWARENESS_DEFAULT_ON && settings.awarenessNoticeSeen : settings.awarenessChoice === 'on'

/** Someone who has not chosen and has not yet been told what Ultron reads: the first hello is due. */
export const isNoticePending = (settings: AwarenessSettings): boolean =>
  settings.awarenessChoice === 'unset' && !settings.awarenessNoticeSeen

function isStringList(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.every((entry) => typeof entry === 'string')
}

function checkExclusions(raw: readonly string[]): Result<readonly string[]> {
  const rules = normaliseExclusions(raw)
  if (rules.length > MAX_SCREEN_EXCLUSIONS) {
    return { ok: false, reason: `Add at most ${MAX_SCREEN_EXCLUSIONS} apps or sites.` }
  }
  if (rules.some((rule) => rule.length > MAX_EXCLUSION_LENGTH)) {
    return { ok: false, reason: `Each app or site must be at most ${MAX_EXCLUSION_LENGTH} characters.` }
  }
  return { ok: true, value: rules }
}

/** Lenient: used when loading from disk. Invalid fields fall back to defaults. */
export function parseSettings(raw: unknown, defaults: Settings): Settings {
  if (typeof raw !== 'object' || raw === null) return defaults
  const { hotkey, monthlyCapUsd, screenExclusions, awarenessChoice, awarenessNoticeSeen, calendarSuggestions } = raw as Record<string, unknown>
  const exclusions = isStringList(screenExclusions) ? checkExclusions(screenExclusions) : undefined
  return {
    hotkey:
      typeof hotkey === 'string' && validateHotkey(hotkey).ok ? hotkey : defaults.hotkey,
    monthlyCapUsd: isValidCap(monthlyCapUsd) ? monthlyCapUsd : defaults.monthlyCapUsd,
    screenExclusions: exclusions?.ok ? exclusions.value : [],
    awarenessChoice: isAwarenessChoice(awarenessChoice) ? awarenessChoice : defaults.awarenessChoice,
    awarenessNoticeSeen: typeof awarenessNoticeSeen === 'boolean' ? awarenessNoticeSeen : defaults.awarenessNoticeSeen,
    calendarSuggestions: typeof calendarSuggestions === 'boolean' ? calendarSuggestions : defaults.calendarSuggestions,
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
  const exclusions = checkExclusions(patch.screenExclusions ?? current.screenExclusions)
  if (!exclusions.ok) return exclusions
  const awarenessChoice = patch.awarenessChoice ?? current.awarenessChoice
  if (!isAwarenessChoice(awarenessChoice)) return { ok: false, reason: 'Unknown awareness choice.' }
  const awarenessNoticeSeen = patch.awarenessNoticeSeen ?? current.awarenessNoticeSeen
  if (typeof awarenessNoticeSeen !== 'boolean') return { ok: false, reason: 'The notice flag must be yes or no.' }
  const calendarSuggestions = patch.calendarSuggestions ?? current.calendarSuggestions
  if (typeof calendarSuggestions !== 'boolean') return { ok: false, reason: 'The calendar switch must be on or off.' }
  return { ok: true, value: { hotkey, monthlyCapUsd, screenExclusions: exclusions.value, awarenessChoice, awarenessNoticeSeen, calendarSuggestions } }
}
