import type { RunHelper } from '../screen/readerProcess'

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** `--flag value` pairs; a pair whose value is undefined or empty is left out. */
export const optionalArgs = (pairs: readonly (readonly [string, string | undefined])[]): string[] =>
  pairs.flatMap(([flag, value]) => (value === undefined || value === '' ? [] : [flag, value]))

/** Parses an array of untrusted items, cutting at `max`; undefined if it is not an array or any item is malformed. */
export function parseAll<T>(raw: unknown, parse: (item: unknown) => T | undefined, max: number): T[] | undefined {
  if (!Array.isArray(raw)) return undefined
  const parsed = raw.slice(0, max).map(parse)
  return parsed.every((item) => item !== undefined) ? (parsed as T[]) : undefined
}

export type HelperResult<T, Reason extends string> = ({ readonly ok: true } & T) | { readonly ok: false; readonly reason: Reason }

/**
 * Runs a helper command and checks its output. The helper is a separate process: its output is untrusted.
 * A reason that is not in `knownReasons` becomes 'failed'; nothing here throws.
 */
export async function callHelper<T, Reason extends string>(
  run: RunHelper,
  args: readonly string[],
  parse: (parsed: Record<string, unknown>) => T | undefined,
  knownReasons: ReadonlySet<string>,
  label: string,
  /** Sent on standard input; text that must never appear in the argument list goes here. */
  stdin?: Buffer,
): Promise<HelperResult<T, Reason | 'failed'>> {
  const failed = { ok: false, reason: 'failed' } as const
  try {
    const { stdout, exitCode } = await run(args, stdin)
    if (exitCode !== 0) return failed
    const parsed: unknown = JSON.parse(stdout)
    if (!isRecord(parsed)) return failed
    if (parsed.ok === false) {
      const reason = typeof parsed.reason === 'string' && knownReasons.has(parsed.reason) ? parsed.reason : 'failed'
      return { ok: false, reason: reason as Reason }
    }
    if (parsed.ok !== true) return failed
    const value = parse(parsed)
    return value === undefined ? failed : { ok: true, ...value }
  } catch (error) {
    console.error(`[ultron] ${label} helper failed`, error instanceof Error ? error.name : 'unknown')
    return failed
  }
}
