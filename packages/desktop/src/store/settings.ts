export type AwarenessChoice = 'unset' | 'on' | 'off'

/** What 'unset' means once the first-start notice has been shown. Before that, nothing is read. */
export const AWARENESS_DEFAULT_ON = true

export interface Settings {
  readonly hotkey: string
  readonly monthlyCapUsd: number
  /** Apps (name or bundle id) and sites (host) Lexie must never read. Stored trimmed and lower case. */
  readonly screenExclusions: readonly string[]
  /** The user's own choice about continuous screen awareness; 'unset' until they decide. */
  readonly awarenessChoice: AwarenessChoice
  /** Whether Lexie's first hello (what he reads, and "Turn off") has been shown. Until it has, 'unset' is off. */
  readonly awarenessNoticeSeen: boolean
  /** Whether Lexie may read the calendar in the background to suggest reminders. Off until the user turns it on. */
  readonly calendarSuggestions: boolean
  /** Whether Lexie may read the inbox and sort it (the email text goes to the model). Off until the user turns it on. */
  readonly mailSorting: boolean
  /** When the mail summaries come, local `HH:mm`, in order. */
  readonly summaryTimes: readonly string[]
  /** The overnight recap covers everything received since this local time (`HH:mm`) the evening before. */
  readonly recapOvernightFrom: string
  /** Where recaps go: `auto` is WhatsApp when it is connected, the notch when it is not. */
  readonly recapWhere: RecapWhere
  /** Where mail alerts go. */
  readonly alertWhere: AlertWhere
  /** Whether Lexie may use WhatsApp at all (needs pairing). */
  readonly whatsappEnabled: boolean
  /** What WhatsApp may carry: `safe` is counts and kinds only; `full` includes names and subjects and passes through Meta. */
  readonly whatsappContent: WhatsappContent
  /** The WhatsApp number that speaks for the owner (`+` and digits), empty while unpaired. */
  readonly whatsappOwner: string
  /** A sent mail that asked something and got no answer after this many days waits on someone else. */
  readonly waitOthersDays: number
  /** Mail accounts (by id) that are switched off for sorting. */
  readonly mailAccountsOff: readonly string[]
  /** How many times a day automations may tap the owner on the shoulder (the rest wait in the Noticed list). */
  readonly automationDailyTaps: number
  /** No automation taps between these local times (`HH:mm`); null means never quiet. */
  readonly automationQuietHours: QuietHoursSetting | null
  /** The folders Lexie may look at and tidy, as absolute paths chosen by the owner. */
  readonly fileFolders: readonly string[]
}

export type RecapWhere = 'auto' | 'notch' | 'whatsapp' | 'both'
export type AlertWhere = 'notch' | 'whatsapp' | 'both'
export type WhatsappContent = 'safe' | 'full'
export const RECAP_WHERE: readonly RecapWhere[] = ['auto', 'notch', 'whatsapp', 'both']
export const ALERT_WHERE: readonly AlertWhere[] = ['notch', 'whatsapp', 'both']
export const MIN_WAIT_DAYS = 1
export const MAX_WAIT_DAYS = 30
const OWNER_NUMBER = /^\+\d{8,15}$/

export interface QuietHoursSetting {
  readonly start: string
  readonly end: string
}

export const DEFAULT_SUMMARY_TIMES: readonly string[] = ['08:00', '13:00']
export const DEFAULT_RECAP_OVERNIGHT_FROM = '19:00'
export const MAX_SUMMARY_TIMES = 4
export const MAX_MAIL_ACCOUNTS_OFF = 50
export const MIN_DAILY_TAPS = 1
export const MAX_DAILY_TAPS = 20
export const DEFAULT_DAILY_TAPS = 5
export const MAX_FILE_FOLDERS = 20
export const MAX_FOLDER_LENGTH = 500
const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/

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

/** Someone who has not chosen and has not yet been told what Lexie reads: the first hello is due. */
export const isNoticePending = (settings: AwarenessSettings): boolean =>
  settings.awarenessChoice === 'unset' && !settings.awarenessNoticeSeen

function isStringList(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.every((entry) => typeof entry === 'string')
}

function checkSummaryTimes(raw: unknown): Result<readonly string[]> {
  if (!isStringList(raw) || raw.length < 1 || raw.length > MAX_SUMMARY_TIMES || raw.some((time) => !TIME_PATTERN.test(time)) || new Set(raw).size !== raw.length) {
    return { ok: false, reason: `Give between 1 and ${MAX_SUMMARY_TIMES} different times, like 08:00.` }
  }
  return { ok: true, value: [...raw].sort() }
}

function checkRecapOvernightFrom(raw: unknown): Result<string> {
  if (typeof raw !== 'string' || !TIME_PATTERN.test(raw)) return { ok: false, reason: 'Give a time like 19:00.' }
  return { ok: true, value: raw }
}

const isOneOf = <T extends string>(list: readonly T[], value: unknown): value is T => typeof value === 'string' && (list as readonly string[]).includes(value)

function checkWaitDays(raw: unknown): Result<number> {
  if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < MIN_WAIT_DAYS || raw > MAX_WAIT_DAYS) {
    return { ok: false, reason: `Days must be a whole number from ${MIN_WAIT_DAYS} to ${MAX_WAIT_DAYS}.` }
  }
  return { ok: true, value: raw }
}

function checkAccountsOff(raw: unknown): Result<readonly string[]> {
  if (!isStringList(raw) || raw.length > MAX_MAIL_ACCOUNTS_OFF || raw.some((id) => id === '' || id.length > MAX_EXCLUSION_LENGTH * 2)) {
    return { ok: false, reason: 'The list of switched-off mail accounts is not valid.' }
  }
  return { ok: true, value: [...raw] }
}

function checkDailyTaps(raw: unknown): Result<number> {
  if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < MIN_DAILY_TAPS || raw > MAX_DAILY_TAPS) {
    return { ok: false, reason: `Taps a day must be a whole number from ${MIN_DAILY_TAPS} to ${MAX_DAILY_TAPS}.` }
  }
  return { ok: true, value: raw }
}

function checkQuietHours(raw: unknown): Result<QuietHoursSetting | null> {
  if (raw === null) return { ok: true, value: null }
  const { start, end } = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>
  if (typeof start !== 'string' || typeof end !== 'string' || !TIME_PATTERN.test(start) || !TIME_PATTERN.test(end) || start === end) {
    return { ok: false, reason: 'Quiet hours need two different times, like 22:00 and 07:00.' }
  }
  return { ok: true, value: { start, end } }
}

const ABSOLUTE_PATH = /^(\/|[A-Za-z]:[\\/])/

function tidyFolder(raw: string): string {
  const trimmed = raw.trim()
  return trimmed.length > 1 ? trimmed.replace(/[\\/]+$/, '') : trimmed
}

function checkFileFolders(raw: unknown): Result<readonly string[]> {
  const bad = { ok: false, reason: 'Choose folders by their full path, up to 20 of them.' } as const
  if (!isStringList(raw) || raw.length > MAX_FILE_FOLDERS) return bad
  const folders = raw.map(tidyFolder)
  for (const folder of folders) {
    const parts = folder.split(/[\\/]/)
    if (!ABSOLUTE_PATH.test(folder) || folder === '/' || folder.length > MAX_FOLDER_LENGTH || folder.includes('\u0000') || parts.includes('..')) return bad
  }
  return { ok: true, value: [...new Set(folders)] }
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
  const { hotkey, monthlyCapUsd, screenExclusions, awarenessChoice, awarenessNoticeSeen, calendarSuggestions, mailSorting, summaryTimes, recapOvernightFrom, recapWhere, alertWhere, whatsappEnabled, whatsappContent, whatsappOwner, waitOthersDays, mailAccountsOff, automationDailyTaps, automationQuietHours, fileFolders } = raw as Record<string, unknown>
  const taps = checkDailyTaps(automationDailyTaps)
  const quiet = checkQuietHours(automationQuietHours ?? null)
  const folders = checkFileFolders(fileFolders ?? [])
  const exclusions = isStringList(screenExclusions) ? checkExclusions(screenExclusions) : undefined
  return {
    hotkey:
      typeof hotkey === 'string' && validateHotkey(hotkey).ok ? hotkey : defaults.hotkey,
    monthlyCapUsd: isValidCap(monthlyCapUsd) ? monthlyCapUsd : defaults.monthlyCapUsd,
    screenExclusions: exclusions?.ok ? exclusions.value : [],
    awarenessChoice: isAwarenessChoice(awarenessChoice) ? awarenessChoice : defaults.awarenessChoice,
    awarenessNoticeSeen: typeof awarenessNoticeSeen === 'boolean' ? awarenessNoticeSeen : defaults.awarenessNoticeSeen,
    calendarSuggestions: typeof calendarSuggestions === 'boolean' ? calendarSuggestions : defaults.calendarSuggestions,
    mailSorting: typeof mailSorting === 'boolean' ? mailSorting : defaults.mailSorting,
    summaryTimes: checkSummaryTimes(summaryTimes).ok ? [...(summaryTimes as string[])].sort() : defaults.summaryTimes,
    recapOvernightFrom: checkRecapOvernightFrom(recapOvernightFrom).ok ? (recapOvernightFrom as string) : defaults.recapOvernightFrom,
    recapWhere: isOneOf(RECAP_WHERE, recapWhere) ? recapWhere : defaults.recapWhere,
    alertWhere: isOneOf(ALERT_WHERE, alertWhere) ? alertWhere : defaults.alertWhere,
    whatsappEnabled: typeof whatsappEnabled === 'boolean' ? whatsappEnabled : defaults.whatsappEnabled,
    whatsappContent: whatsappContent === 'safe' || whatsappContent === 'full' ? whatsappContent : defaults.whatsappContent,
    whatsappOwner: typeof whatsappOwner === 'string' && (whatsappOwner === '' || OWNER_NUMBER.test(whatsappOwner)) ? whatsappOwner : defaults.whatsappOwner,
    waitOthersDays: checkWaitDays(waitOthersDays).ok ? (waitOthersDays as number) : defaults.waitOthersDays,
    mailAccountsOff: checkAccountsOff(mailAccountsOff).ok ? (mailAccountsOff as string[]) : defaults.mailAccountsOff,
    automationDailyTaps: taps.ok ? taps.value : defaults.automationDailyTaps,
    automationQuietHours: quiet.ok ? quiet.value : defaults.automationQuietHours,
    fileFolders: folders.ok ? folders.value : defaults.fileFolders,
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
  const mailSorting = patch.mailSorting ?? current.mailSorting
  if (typeof mailSorting !== 'boolean') return { ok: false, reason: 'The mail switch must be on or off.' }
  const summaryTimes = checkSummaryTimes(patch.summaryTimes ?? current.summaryTimes)
  if (!summaryTimes.ok) return summaryTimes
  const recapOvernightFrom = checkRecapOvernightFrom(patch.recapOvernightFrom ?? current.recapOvernightFrom)
  if (!recapOvernightFrom.ok) return recapOvernightFrom
  const recapWhere = patch.recapWhere ?? current.recapWhere
  if (!isOneOf(RECAP_WHERE, recapWhere)) return { ok: false, reason: 'Choose where recaps go: auto, notch, WhatsApp or both.' }
  const alertWhere = patch.alertWhere ?? current.alertWhere
  if (!isOneOf(ALERT_WHERE, alertWhere)) return { ok: false, reason: 'Choose where alerts go: notch, WhatsApp or both.' }
  const whatsappEnabled = patch.whatsappEnabled ?? current.whatsappEnabled
  if (typeof whatsappEnabled !== 'boolean') return { ok: false, reason: 'The WhatsApp switch must be on or off.' }
  const whatsappContent = patch.whatsappContent ?? current.whatsappContent
  if (whatsappContent !== 'safe' && whatsappContent !== 'full') return { ok: false, reason: 'WhatsApp content must be safe or full.' }
  const whatsappOwner = patch.whatsappOwner ?? current.whatsappOwner
  if (typeof whatsappOwner !== 'string' || (whatsappOwner !== '' && !OWNER_NUMBER.test(whatsappOwner))) return { ok: false, reason: 'Give the number with its country code, like +33611111111.' }
  const waitOthersDays = checkWaitDays(patch.waitOthersDays ?? current.waitOthersDays)
  if (!waitOthersDays.ok) return waitOthersDays
  const mailAccountsOff = checkAccountsOff(patch.mailAccountsOff ?? current.mailAccountsOff)
  if (!mailAccountsOff.ok) return mailAccountsOff
  const taps = checkDailyTaps(patch.automationDailyTaps ?? current.automationDailyTaps)
  if (!taps.ok) return taps
  const quiet = checkQuietHours(patch.automationQuietHours === undefined ? current.automationQuietHours : patch.automationQuietHours)
  if (!quiet.ok) return quiet
  const folders = checkFileFolders(patch.fileFolders ?? current.fileFolders)
  if (!folders.ok) return folders
  return {
    ok: true,
    value: { hotkey, monthlyCapUsd, screenExclusions: exclusions.value, awarenessChoice, awarenessNoticeSeen, calendarSuggestions, mailSorting, summaryTimes: summaryTimes.value, recapOvernightFrom: recapOvernightFrom.value, recapWhere, alertWhere, whatsappEnabled, whatsappContent, whatsappOwner, waitOthersDays: waitOthersDays.value, mailAccountsOff: mailAccountsOff.value, automationDailyTaps: taps.value, automationQuietHours: quiet.value, fileFolders: folders.value },
  }
}
