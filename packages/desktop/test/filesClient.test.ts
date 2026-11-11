import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import { createFilesClient, MAX_ENTRIES, SCAN_BUDGET_MS, type FilesClient } from '../src/connectors/files/client'

let base: string
let home: string
let root: string
let trash: string
let outside: string

const write = (file: string, bytes = 10): string => {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, Buffer.alloc(bytes, 1))
  return file
}
const make = (extra: Partial<Parameters<typeof createFilesClient>[0]> = {}): FilesClient => createFilesClient({ roots: () => [root], trashDir: trash, home, ...extra })

beforeEach(() => {
  base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'lexie-files-')))
  home = path.join(base, 'home')
  root = path.join(home, 'Downloads')
  trash = path.join(home, '.Trash')
  outside = path.join(base, 'elsewhere')
  fs.mkdirSync(root, { recursive: true })
  fs.mkdirSync(trash, { recursive: true })
  fs.mkdirSync(outside, { recursive: true })
})
afterEach(() => fs.rmSync(base, { recursive: true, force: true }))

describe('list', () => {
  test('lists the files at the top of a root with their size, date and kind; skips folders, hidden files, links and app bundles', async () => {
    write(path.join(root, 'Screenshot 2026-11-11 at 09.00.00.png'), 100)
    write(path.join(root, 'Setup.dmg'), 200)
    write(path.join(root, 'notes.pdf'), 50)
    write(path.join(root, 'photo.jpg'))
    write(path.join(root, 'bundle.zip'))
    write(path.join(root, 'misc.bin'))
    write(path.join(root, '.hidden'))
    write(path.join(root, 'Sub', 'inner.txt'))
    fs.mkdirSync(path.join(root, 'Thing.app'))
    fs.symlinkSync(path.join(outside, 'x'), path.join(root, 'link.txt'))
    const { entries, truncated } = await make().list(root)
    expect(truncated).toBe(false)
    const byName = Object.fromEntries(entries.map((e) => [e.name, e.kind]))
    expect(byName).toEqual({ 'Screenshot 2026-11-11 at 09.00.00.png': 'screenshot', 'Setup.dmg': 'installer', 'notes.pdf': 'document', 'photo.jpg': 'image', 'bundle.zip': 'archive', 'misc.bin': 'other' })
    const shot = entries.find((e) => e.kind === 'screenshot')!
    expect(shot).toMatchObject({ bytes: 100, path: path.join(root, 'Screenshot 2026-11-11 at 09.00.00.png') })
    expect(shot.modifiedAt).toBeGreaterThan(0)
  })

  test('a big folder is cut at the entry limit and says so, well inside the time budget', async () => {
    for (let i = 0; i < 120; i++) write(path.join(root, `f${i}.txt`), 1)
    const started = Date.now()
    const { entries, truncated } = await make({ maxEntries: 50 }).list(root)
    expect(entries).toHaveLength(50)
    expect(truncated).toBe(true)
    expect(Date.now() - started).toBeLessThan(SCAN_BUDGET_MS)
    expect(MAX_ENTRIES).toBe(20_000)
  })

  test('a root that is missing, unreadable or not one of the chosen folders gives nothing and never throws', async () => {
    const client = make()
    expect(await client.list(path.join(home, 'Nope'))).toEqual({ entries: [], truncated: false })
    expect(await client.list(outside)).toEqual({ entries: [], truncated: false })
    expect(await make({ roots: () => [path.join(home, 'Gone')] }).list(path.join(home, 'Gone'))).toEqual({ entries: [], truncated: false })
  })

  test('a root that is a system place is ignored: the whole disk, the home folder, /System, /Library', async () => {
    for (const bad of ['/', home, '/System', '/Library', '/usr/bin', path.join(home, 'Library')]) {
      const client = make({ roots: () => [bad] })
      expect(client.roots()).toEqual([])
    }
    expect(make().roots()).toEqual([root])
  })
})

describe('scanSize', () => {
  test('adds up files below a root, counting links as links and never following them out', async () => {
    write(path.join(root, 'a.bin'), 1000)
    write(path.join(root, 'Sub', 'b.bin'), 500)
    write(path.join(outside, 'huge.bin'), 99_999)
    fs.symlinkSync(outside, path.join(root, 'out'))
    const scanned = await make().scanSize(root)
    expect(scanned.files).toBeGreaterThanOrEqual(2)
    expect(scanned.bytes).toBeGreaterThanOrEqual(1500)
    expect(scanned.bytes).toBeLessThan(99_000)
    expect(scanned.truncated).toBe(false)
  })

  test('stops at the entry limit and says so', async () => {
    for (let i = 0; i < 60; i++) write(path.join(root, `d${i % 3}`, `f${i}.txt`), 1)
    const scanned = await make({ maxEntries: 20 }).scanSize(root)
    expect(scanned.truncated).toBe(true)
    expect(scanned.files).toBeLessThanOrEqual(20)
  })

  test('a missing folder is empty, not an error', async () => {
    expect(await make().scanSize(path.join(home, 'Nope'))).toEqual({ bytes: 0, files: 0, truncated: false })
  })
})

describe('review fixes', () => {
  test('scanSize skips a sub-folder it cannot read and keeps counting', async () => {
    write(path.join(root, 'a.txt'), 100)
    write(path.join(root, 'locked', 'b.txt'), 100)
    fs.chmodSync(path.join(root, 'locked'), 0o000)
    try {
      const scanned = await make().scanSize(root)
      expect(scanned.bytes).toBeGreaterThanOrEqual(100)
      expect(scanned.files).toBeGreaterThanOrEqual(1)
    } finally {
      fs.chmodSync(path.join(root, 'locked'), 0o755)
    }
  })

  test('scanSize does not descend into hidden folders or app bundles', async () => {
    write(path.join(root, 'a.txt'), 100)
    write(path.join(root, '.git', 'obj'), 5000)
    write(path.join(root, 'X.app', 'Contents', 'bin'), 5000)
    const scanned = await make().scanSize(root)
    expect(scanned.bytes).toBe(100)
  })

  test('a folder that contains the home folder or a system place is not a root (for example /Users), and targets inside system places are refused', async () => {
    expect(make({ roots: () => [path.dirname(home)] }).roots()).toEqual([])
    expect(make({ roots: () => ['/System/Library'] }).roots()).toEqual([])
    expect(make().roots()).toEqual([root])
  })
})

describe('diskUsage', () => {
  test('reports the used fraction from the system, or from an injected reader', async () => {
    const real = await make().diskUsage()
    expect(real.usedFraction).toBeGreaterThan(0)
    expect(real.usedFraction).toBeLessThanOrEqual(1)
    expect(await make({ usage: async () => ({ usedFraction: 0.93 }) }).diskUsage()).toEqual({ usedFraction: 0.93 })
  })
})

describe('move', () => {
  test('moves a file into a folder inside the root, creating the folder', async () => {
    const file = write(path.join(root, 'shot.png'))
    const moved = await make().move(file, path.join(root, 'Screenshots'))
    expect(moved).toEqual({ ok: true, to: path.join(root, 'Screenshots', 'shot.png') })
    expect(fs.existsSync(file)).toBe(false)
    expect(fs.existsSync(path.join(root, 'Screenshots', 'shot.png'))).toBe(true)
  })

  test('never overwrites: a taken name gets a numbered one, and the other file is untouched', async () => {
    const file = write(path.join(root, 'shot.png'), 7)
    write(path.join(root, 'Screenshots', 'shot.png'), 3)
    const moved = await make().move(file, path.join(root, 'Screenshots'))
    expect(moved).toEqual({ ok: true, to: path.join(root, 'Screenshots', 'shot (2).png') })
    expect(fs.statSync(path.join(root, 'Screenshots', 'shot.png')).size).toBe(3)
    expect(fs.statSync(path.join(root, 'Screenshots', 'shot (2).png')).size).toBe(7)
  })

  test('refuses anything outside the chosen folders, hidden, inside an app bundle, in the Trash, or not a file', async () => {
    const client = make()
    expect(await client.move(write(path.join(outside, 'a.txt')), path.join(root, 'X'))).toEqual({ ok: false, reason: 'outside' })
    const inRoot = write(path.join(root, 'ok.txt'))
    expect(await client.move(inRoot, outside)).toEqual({ ok: false, reason: 'outside' })
    expect(await client.move(inRoot, path.join(root, '..', 'elsewhere'))).toEqual({ ok: false, reason: 'outside' })
    expect(await client.move(write(path.join(root, '.secret', 'k.txt')), path.join(root, 'X'))).toEqual({ ok: false, reason: 'outside' })
    expect(await client.move(write(path.join(root, 'My.app', 'Contents', 'x')), path.join(root, 'X'))).toEqual({ ok: false, reason: 'outside' })
    expect(await client.move(write(path.join(trash, 'old.txt')), path.join(root, 'X'))).toEqual({ ok: false, reason: 'outside' })
    fs.mkdirSync(path.join(root, 'Folder'))
    expect(await client.move(path.join(root, 'Folder'), path.join(root, 'X'))).toEqual({ ok: false, reason: 'failed' })
    expect(fs.existsSync(inRoot)).toBe(true)
  })

  test('a link inside a root that points out of it cannot be used to reach files outside', async () => {
    write(path.join(outside, 'secret.txt'))
    fs.symlinkSync(outside, path.join(root, 'door'))
    expect(await make().move(path.join(root, 'door', 'secret.txt'), path.join(root, 'X'))).toEqual({ ok: false, reason: 'outside' })
    fs.mkdirSync(path.join(root, 'Real'))
    const file = write(path.join(root, 'f.txt'))
    expect(await make().move(file, path.join(root, 'door'))).toEqual({ ok: false, reason: 'outside' })
    expect(fs.existsSync(path.join(outside, 'f.txt'))).toBe(false)
  })

  test('a file that vanished is reported as gone, and a failed link across drives as failed', async () => {
    expect(await make().move(path.join(root, 'ghost.txt'), path.join(root, 'X'))).toEqual({ ok: false, reason: 'gone' })
    const file = write(path.join(root, 'a.txt'))
    const client = make({ link: async () => { throw Object.assign(new Error('x'), { code: 'EXDEV' }) } })
    expect(await client.move(file, path.join(root, 'X'))).toEqual({ ok: false, reason: 'failed' })
    expect(fs.existsSync(file)).toBe(true)
  })
})

describe('trash', () => {
  test('moves a file into the Trash folder, keeping a taken name safe', async () => {
    write(path.join(trash, 'a.txt'), 1)
    const file = write(path.join(root, 'a.txt'), 2)
    const result = await make().trash(file)
    expect(result).toEqual({ ok: true, trashedTo: path.join(trash, 'a (2).txt') })
    expect(fs.existsSync(file)).toBe(false)
    expect(fs.statSync(path.join(trash, 'a.txt')).size).toBe(1)
  })

  test('refuses anything outside the chosen folders, and reports a missing file and another drive', async () => {
    const client = make()
    expect(await client.trash(write(path.join(outside, 'x.txt')))).toEqual({ ok: false, reason: 'outside' })
    expect(await client.trash(path.join(root, 'ghost.txt'))).toEqual({ ok: false, reason: 'gone' })
    const file = write(path.join(root, 'd.txt'))
    const drives = make({ link: async () => { throw Object.assign(new Error('x'), { code: 'EXDEV' }) } })
    expect(await drives.trash(file)).toEqual({ ok: false, reason: 'other_drive' })
    expect(fs.existsSync(file)).toBe(true)
  })
})

describe('trash through the system (trashItem)', () => {
  test('hands the real file to the system Trash and reports success without a destination; our own code does not touch the file', async () => {
    const file = write(path.join(root, 'a.txt'))
    const seen: string[] = []
    const client = make({ trashItem: async (p) => { seen.push(p) } })
    expect(await client.trash(file)).toEqual({ ok: true })
    expect(seen).toEqual([file])
    expect(fs.existsSync(file)).toBe(true) // the fake does not move it; ours never removes it
  })

  test('a refusal from the system is reported as failed, and nothing outside the chosen folders is ever handed over', async () => {
    const seen: string[] = []
    const failing = make({ trashItem: async () => { throw new Error('EPERM') } })
    expect(await failing.trash(write(path.join(root, 'b.txt')))).toEqual({ ok: false, reason: 'failed' })
    const client = make({ trashItem: async (p) => { seen.push(p) } })
    expect(await client.trash(write(path.join(outside, 'x.txt')))).toEqual({ ok: false, reason: 'outside' })
    expect(await client.trash(path.join(root, 'ghost.txt'))).toEqual({ ok: false, reason: 'gone' })
    fs.mkdirSync(path.join(root, 'Folder'))
    expect(await client.trash(path.join(root, 'Folder'))).toEqual({ ok: false, reason: 'failed' })
    expect(seen).toEqual([])
  })
})

describe('restore', () => {
  test('puts a file back where it was, from the Trash or from a tidy folder', async () => {
    const client = make()
    const file = write(path.join(root, 'a.txt'))
    const trashed = await client.trash(file)
    if (!trashed.ok || trashed.trashedTo === undefined) throw new Error('no')
    expect(await client.restore(trashed.trashedTo, file)).toEqual({ ok: true, to: file })
    expect(fs.existsSync(file)).toBe(true)
  })

  test('does not overwrite: a taken original spot is reported as exists', async () => {
    const client = make()
    const file = write(path.join(root, 'a.txt'), 1)
    const trashed = await client.trash(file)
    if (!trashed.ok || trashed.trashedTo === undefined) throw new Error('no')
    write(file, 5)
    expect(await client.restore(trashed.trashedTo, file)).toEqual({ ok: false, reason: 'exists' })
    expect(fs.statSync(file).size).toBe(5)
    expect(fs.existsSync(trashed.trashedTo)).toBe(true)
  })

  test('refuses a destination outside the chosen folders and a source from anywhere else', async () => {
    const client = make()
    const inTrash = write(path.join(trash, 'z.txt'))
    expect(await client.restore(inTrash, path.join(outside, 'z.txt'))).toEqual({ ok: false, reason: 'outside' })
    expect(await client.restore(write(path.join(outside, 'q.txt')), path.join(root, 'q.txt'))).toEqual({ ok: false, reason: 'outside' })
  })
})

test('the files module never deletes: no unlink of user files except the second half of a link-then-remove move, no rm, no rmdir', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'connectors', 'files', 'client.ts'), 'utf8')
  expect(source).not.toMatch(/\.rm\(|rmSync|rmdir|\.rm\b|fs\.promises\.rm/)
  expect((source.match(/unlink/g) ?? []).length).toBeLessThanOrEqual(2)
})
