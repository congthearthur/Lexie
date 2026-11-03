export const MAX_SCREEN_TEXT_CHARS = 20000
const MAX_VISIBLE_WINDOWS = 80

export interface VisibleApp {
  readonly name: string
  readonly bundleId: string | null
}

export interface VisibleWindow extends VisibleApp {
  readonly title: string
}

export interface ScreenRead {
  readonly app: VisibleApp & { readonly pid: number }
  readonly windowTitle: string
  readonly url: string | null
  readonly source: 'ax' | 'ocr'
  readonly text: string
  readonly truncated: boolean
  readonly visibleWindows: readonly VisibleWindow[]
}

export type ReaderFailure =
  | 'accessibility_denied'
  | 'screen_denied'
  | 'no_window'
  | 'unavailable'
  | 'failed'

export type ReadResult =
  | { readonly ok: true; readonly read: ScreenRead }
  | { readonly ok: false; readonly reason: ReaderFailure }

const FAILED: ReadResult = { ok: false, reason: 'failed' }
const KNOWN_FAILURES: ReadonlySet<string> = new Set([
  'accessibility_denied',
  'screen_denied',
  'no_window',
  'unavailable',
])
// Keeps tab (\x09) and newline (\x0A); strips every other control character.
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u0008\u000B-\u001F\u007F]/g

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const clean = (value: string): string => value.replace(CONTROL_CHARS, '')

function parseApp(value: unknown): VisibleApp | undefined {
  if (!isRecord(value) || typeof value.name !== 'string') return undefined
  const bundleId = typeof value.bundleId === 'string' ? value.bundleId : null
  return { name: clean(value.name), bundleId }
}

function parseWindow(value: unknown): VisibleWindow | undefined {
  const app = parseApp(value)
  if (!app || !isRecord(value)) return undefined
  return { ...app, title: typeof value.title === 'string' ? clean(value.title) : '' }
}

function parseVisibleWindows(value: unknown): readonly VisibleWindow[] {
  if (!Array.isArray(value)) return []
  return value
    .map(parseWindow)
    .filter((window): window is VisibleWindow => window !== undefined)
    .slice(0, MAX_VISIBLE_WINDOWS)
}

function parseSuccess(raw: Record<string, unknown>): ReadResult {
  const app = parseApp(raw.app)
  const pid = isRecord(raw.app) ? raw.app.pid : undefined
  if (!app || typeof pid !== 'number' || !Number.isInteger(pid)) return FAILED
  if (raw.source !== 'ax' && raw.source !== 'ocr') return FAILED
  if (typeof raw.text !== 'string' || typeof raw.windowTitle !== 'string') return FAILED
  const text = clean(raw.text)
  const isTooLong = text.length > MAX_SCREEN_TEXT_CHARS
  return {
    ok: true,
    read: {
      app: { ...app, pid },
      windowTitle: clean(raw.windowTitle),
      url: typeof raw.url === 'string' ? raw.url : null,
      source: raw.source,
      text: isTooLong ? text.slice(0, MAX_SCREEN_TEXT_CHARS) : text,
      truncated: isTooLong || raw.truncated === true,
      visibleWindows: parseVisibleWindows(raw.visibleWindows),
    },
  }
}

export interface FrontRead {
  readonly app: VisibleApp & { readonly pid: number }
  readonly windowTitle: string
  /** True while a password (or other secure input) is being typed anywhere on the Mac. */
  readonly secureInput: boolean
}

export type FrontResult =
  | { readonly ok: true; readonly front: FrontRead }
  | { readonly ok: false; readonly reason: ReaderFailure }

const FRONT_FAILED: FrontResult = { ok: false, reason: 'failed' }

function parseFront(raw: Record<string, unknown>): FrontResult {
  const app = parseApp(raw.app)
  const pid = isRecord(raw.app) ? raw.app.pid : undefined
  if (!app || typeof pid !== 'number' || !Number.isInteger(pid)) return FRONT_FAILED
  if (typeof raw.windowTitle !== 'string' || typeof raw.secureInput !== 'boolean') return FRONT_FAILED
  return {
    ok: true,
    front: { app: { ...app, pid }, windowTitle: clean(raw.windowTitle), secureInput: raw.secureInput },
  }
}

/** Validates the helper's `front` output: which window is in front, with no screen text. */
export function parseFrontOutput(raw: string): FrontResult {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return FRONT_FAILED
  }
  if (!isRecord(parsed)) return FRONT_FAILED
  if (parsed.ok === true) return parseFront(parsed)
  if (parsed.ok === false && typeof parsed.reason === 'string' && KNOWN_FAILURES.has(parsed.reason)) {
    return { ok: false, reason: parsed.reason as ReaderFailure }
  }
  return FRONT_FAILED
}

/** Validates the helper's JSON output. The helper is a separate process, so its output is untrusted. */
export function parseReaderOutput(raw: string): ReadResult {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return FAILED
  }
  if (!isRecord(parsed)) return FAILED
  if (parsed.ok === true) return parseSuccess(parsed)
  if (parsed.ok === false && typeof parsed.reason === 'string' && KNOWN_FAILURES.has(parsed.reason)) {
    return { ok: false, reason: parsed.reason as ReaderFailure }
  }
  return FAILED
}
