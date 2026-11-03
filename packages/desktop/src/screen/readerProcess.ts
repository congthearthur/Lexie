import { parseReaderOutput, type ReadResult } from './reader'

export const READER_TIMEOUT_MS = 5000
export const READER_MAX_OUTPUT_BYTES = 4 * 1024 * 1024

export type RunHelper = (
  args: readonly string[],
  stdin?: Buffer,
) => Promise<{ readonly stdout: string; readonly exitCode: number }>

export interface ScreenReader {
  /** Reads the top window that does not belong to `ignorePid` (Ultron's own process). */
  read(options: { readonly ignorePid: number }): Promise<ReadResult>
  /** Recognises text in image bytes. The bytes go over stdin and are never written to disk. */
  ocr(image: Buffer): Promise<ReadResult>
}

const FAILED: ReadResult = { ok: false, reason: 'failed' }
const UNAVAILABLE: ReadResult = { ok: false, reason: 'unavailable' }

async function runAndParse(
  run: RunHelper,
  args: readonly string[],
  stdin?: Buffer,
): Promise<ReadResult> {
  try {
    const { stdout, exitCode } = await run(args, stdin)
    return exitCode === 0 ? parseReaderOutput(stdout) : FAILED
  } catch (error) {
    // Log the failure kind only: the helper's output may contain screen text.
    console.error('[ultron] Screen reader failed', error instanceof Error ? error.name : 'unknown')
    return FAILED
  }
}

/** `run` is undefined on platforms without a helper; every call then reports `unavailable`. */
export function createScreenReader(run: RunHelper | undefined): ScreenReader {
  if (run === undefined) {
    return { read: async () => UNAVAILABLE, ocr: async () => UNAVAILABLE }
  }
  return {
    async read({ ignorePid }) {
      if (!Number.isInteger(ignorePid) || ignorePid <= 0) return FAILED
      return runAndParse(run, ['read', '--ignore-pid', String(ignorePid)], undefined)
    },
    ocr: (image) => runAndParse(run, ['ocr'], image),
  }
}
