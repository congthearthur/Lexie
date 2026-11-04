import type { Notch } from '../notch/layout'
import type { ReaderFailure } from './reader'
import type { RunHelper } from './readerProcess'

const MAX_DISPLAYS = 16
const KNOWN_FAILURES: ReadonlySet<string> = new Set(['accessibility_denied', 'screen_denied', 'no_window', 'unavailable'])

/** One screen and its camera cutout. `id` is NSScreenNumber, which equals Electron's display.id on macOS. */
export interface DisplayNotch {
  readonly id: number
  readonly notch: Notch | undefined
}

export type DisplaysResult =
  | { readonly ok: true; readonly displays: readonly DisplayNotch[] }
  | { readonly ok: false; readonly reason: ReaderFailure }

export interface DisplayReader {
  displays(): Promise<DisplaysResult>
}

const FAILED: DisplaysResult = { ok: false, reason: 'failed' }
const UNAVAILABLE: DisplaysResult = { ok: false, reason: 'unavailable' }

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const isSize = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0

function parseNotch(value: unknown): Notch | undefined | 'invalid' {
  if (value === null || value === undefined) return undefined
  if (!isRecord(value) || !isSize(value.left) || !isSize(value.width) || !isSize(value.height)) return 'invalid'
  return { left: value.left, width: value.width, height: value.height }
}

function parseDisplay(value: unknown): DisplayNotch | undefined {
  if (!isRecord(value) || typeof value.id !== 'number' || !Number.isInteger(value.id) || value.id < 0) return undefined
  const notch = parseNotch(value.notch)
  return notch === 'invalid' ? undefined : { id: value.id, notch }
}

/** Validates the helper's `displays` output. The helper is a separate process: its output is untrusted. */
export function parseDisplaysOutput(raw: string): DisplaysResult {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return FAILED
  }
  if (!isRecord(parsed)) return FAILED
  if (parsed.ok === false && typeof parsed.reason === 'string' && KNOWN_FAILURES.has(parsed.reason)) {
    return { ok: false, reason: parsed.reason as ReaderFailure }
  }
  if (parsed.ok !== true || !Array.isArray(parsed.displays)) return FAILED
  const displays = parsed.displays.slice(0, MAX_DISPLAYS).map(parseDisplay)
  if (displays.some((display) => display === undefined)) return FAILED
  return { ok: true, displays: displays as DisplayNotch[] }
}

/** Reads screen and notch geometry through the helper. No permissions needed. */
export function createDisplayReader(run: RunHelper | undefined): DisplayReader {
  if (run === undefined) return { displays: async () => UNAVAILABLE }
  return {
    async displays() {
      try {
        const { stdout, exitCode } = await run(['displays'], undefined)
        return exitCode === 0 ? parseDisplaysOutput(stdout) : FAILED
      } catch (error) {
        console.error('[ultron] Display reader failed', error instanceof Error ? error.name : 'unknown')
        return FAILED
      }
    },
  }
}
