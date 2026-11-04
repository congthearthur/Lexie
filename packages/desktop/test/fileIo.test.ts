import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, test } from 'vitest'
import { readTailLines } from '../src/fileIo'

const dirs: string[] = []
const tmp = (): string => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ultron-io-'))
  dirs.push(dir)
  return path.join(dir, 'audit.jsonl')
}
afterEach(() => dirs.splice(0).forEach((dir) => fs.rmSync(dir, { recursive: true, force: true })))

describe('readTailLines', () => {
  test('a missing file is no lines', () => {
    expect(readTailLines(tmp(), 1000)).toEqual([])
  })

  test('a small file is every line', () => {
    const file = tmp()
    fs.writeFileSync(file, 'one\ntwo\nthree\n')
    expect(readTailLines(file, 1000)).toEqual(['one', 'two', 'three'])
  })

  test('a big file gives only whole lines from the end', () => {
    const file = tmp()
    fs.writeFileSync(file, Array.from({ length: 100 }, (_, i) => `line-${i}`).join('\n') + '\n')
    const lines = readTailLines(file, 60)
    expect(lines.at(-1)).toBe('line-99')
    expect(lines.length).toBeLessThan(100)
    expect(lines.every((l) => /^line-\d+$/.test(l))).toBe(true) // the cut-off first line is dropped
  })
})
