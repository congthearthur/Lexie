import { execFile } from 'node:child_process'
import { READER_MAX_OUTPUT_BYTES, READER_TIMEOUT_MS, type RunHelper } from './readerProcess'

export interface HelperLimits {
  readonly timeoutMs?: number
  readonly maxOutputBytes?: number
}

/** Runs the compiled helper with a hard timeout and output cap. */
export function runHelperBinary(binaryPath: string, limits: HelperLimits = {}): RunHelper {
  return (args, stdin) =>
    new Promise((resolve, reject) => {
      const child = execFile(
        binaryPath,
        [...args],
        {
          timeout: limits.timeoutMs ?? READER_TIMEOUT_MS,
          maxBuffer: limits.maxOutputBytes ?? READER_MAX_OUTPUT_BYTES,
          killSignal: 'SIGKILL',
          encoding: 'utf8',
        },
        (error, stdout) => {
          if (error === null) return resolve({ stdout, exitCode: 0 })
          const code = (error as NodeJS.ErrnoException & { code?: unknown }).code
          if (typeof code === 'number') return resolve({ stdout, exitCode: code })
          reject(error)
        },
      )
      child.stdin?.on('error', () => {}) // the helper may exit before reading all of stdin
      child.stdin?.end(stdin)
    })
}
