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
