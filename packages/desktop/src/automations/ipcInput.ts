import type { NoticedStatus } from './noticed'

export type Parsed<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly reason: string }

const MAX_ID = 64
const MAX_PATH = 500
const MAX_RULE_JSON = 20_000
const STATUSES: readonly NoticedStatus[] = ['open', 'done', 'dismissed', 'snoozed']

const fail = (reason: string): { ok: false; reason: string } => ({ ok: false, reason })
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const onlyKeys = (value: Record<string, unknown>, keys: readonly string[]): boolean => Object.keys(value).every((key) => keys.includes(key))

/** What the app window may send about the Watchers page. Every value is checked again here, whatever the page's own code does. */
export function parseId(value: unknown): Parsed<string> {
  return typeof value === 'string' && value.length > 0 && value.length <= MAX_ID ? { ok: true, value } : fail('That id is not valid.')
}

export function parseEnabled(value: unknown): Parsed<{ id: string; enabled: boolean }> {
  if (!isRecord(value) || !onlyKeys(value, ['id', 'enabled']) || typeof value.enabled !== 'boolean') return fail('That change is not valid.')
  const id = parseId(value.id)
  return id.ok ? { ok: true, value: { id: id.value, enabled: value.enabled } } : id
}

export function parseStatus(value: unknown): Parsed<{ id: string; status: NoticedStatus }> {
  if (!isRecord(value) || !onlyKeys(value, ['id', 'status']) || !STATUSES.includes(value.status as NoticedStatus)) return fail('That change is not valid.')
  const id = parseId(value.id)
  return id.ok ? { ok: true, value: { id: id.value, status: value.status as NoticedStatus } } : id
}

export function parseSettingsPatch(value: unknown): Parsed<{ dailyTaps?: number; quietHours?: { start: string; end: string } | null }> {
  if (!isRecord(value) || !onlyKeys(value, ['dailyTaps', 'quietHours'])) return fail('Those settings are not valid.')
  const patch: { dailyTaps?: number; quietHours?: { start: string; end: string } | null } = {}
  if (value.dailyTaps !== undefined) {
    if (typeof value.dailyTaps !== 'number') return fail('Taps a day must be a number.')
    patch.dailyTaps = value.dailyTaps
  }
  if (value.quietHours !== undefined) {
    const quiet = value.quietHours
    if (quiet === null) patch.quietHours = null
    else if (isRecord(quiet) && onlyKeys(quiet, ['start', 'end']) && typeof quiet.start === 'string' && typeof quiet.end === 'string') patch.quietHours = { start: quiet.start, end: quiet.end }
    else return fail('Quiet hours need a start and an end.')
  }
  return { ok: true, value: patch }
}

export function parseFolderPath(value: unknown): Parsed<string> {
  return typeof value === 'string' && value.length > 0 && value.length <= MAX_PATH ? { ok: true, value } : fail('That folder is not valid.')
}

export function parseRulePayload(value: unknown): Parsed<Record<string, unknown>> {
  if (!isRecord(value)) return fail('A rule must be an object.')
  let size = 0
  try {
    size = JSON.stringify(value).length
  } catch {
    return fail('That rule cannot be read.')
  }
  return size <= MAX_RULE_JSON ? { ok: true, value } : fail('That rule is too long.')
}

const MAX_TELL = 400

/** What the owner types into "Tell Lexie": plain text, trimmed, 1 to 400 characters. */
export function parseTell(value: unknown): Parsed<string> {
  const text = typeof value === 'string' ? value.trim() : ''
  return text.length > 0 && text.length <= MAX_TELL ? { ok: true, value: text } : fail(`Say it in up to ${MAX_TELL} characters.`)
}
