import fs from 'node:fs'
import path from 'node:path'
import type { FileIo } from './store/secrets'

const DIR_MODE = 0o700
const FILE_MODE = 0o600

function ensureDir(file: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: DIR_MODE })
}

/** Owner-only file with atomic replace, so a crash never leaves half a file. */
export function fsFileIo(file: string): FileIo {
  return {
    read() {
      try {
        return fs.readFileSync(file, 'utf8')
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
        throw error
      }
    },
    write(content) {
      ensureDir(file)
      const temp = `${file}.tmp`
      fs.writeFileSync(temp, content, { mode: FILE_MODE })
      fs.renameSync(temp, file)
    },
  }
}

export function appendLineTo(file: string): (line: string) => void {
  return (line) => {
    ensureDir(file)
    fs.appendFileSync(file, line, { mode: FILE_MODE })
  }
}

/** The last whole lines of a text file, reading at most `maxBytes` from its end. A missing file has none. */
export function readTailLines(file: string, maxBytes: number): string[] {
  let handle: number
  try {
    handle = fs.openSync(file, 'r')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw error
  }
  try {
    const { size } = fs.fstatSync(handle)
    const start = Math.max(0, size - maxBytes)
    const buffer = Buffer.alloc(size - start)
    fs.readSync(handle, buffer, 0, buffer.length, start)
    const lines = buffer.toString('utf8').split('\n')
    if (start > 0) lines.shift() // the first piece starts mid-line
    return lines.filter((line) => line !== '')
  } finally {
    fs.closeSync(handle)
  }
}
