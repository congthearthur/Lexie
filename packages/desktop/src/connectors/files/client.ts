import fs from 'node:fs'
import path from 'node:path'

const fsp = fs.promises

export const MAX_ENTRIES = 20_000
export const SCAN_BUDGET_MS = 5_000
const MAX_NAME_TRIES = 200

export type FileKind = 'screenshot' | 'installer' | 'document' | 'image' | 'archive' | 'other'

export interface FileEntry {
  readonly path: string
  readonly name: string
  readonly bytes: number
  /** Epoch milliseconds. */
  readonly modifiedAt: number
  readonly kind: FileKind
}

export type MoveResult = { readonly ok: true; readonly to: string } | { readonly ok: false; readonly reason: 'gone' | 'outside' | 'exists' | 'failed' }
/** `trashedTo` is only known when we put the file in the Trash folder ourselves; the system Trash does not say where it went (Put Back still works). */
export type TrashResult = { readonly ok: true; readonly trashedTo?: string } | { readonly ok: false; readonly reason: 'gone' | 'outside' | 'other_drive' | 'failed' }

export interface FilesClient {
  /** The chosen folders that are safe to use (never the whole disk, the home folder or a system place). */
  roots(): readonly string[]
  /** The files at the top of a folder inside a root. Empty (never an error) when it is missing, unreadable or not allowed. */
  list(folder: string): Promise<{ entries: readonly FileEntry[]; truncated: boolean }>
  /** The size of everything below a folder inside a root, links not followed. */
  scanSize(folder: string): Promise<{ bytes: number; files: number; truncated: boolean }>
  diskUsage(): Promise<{ usedFraction: number }>
  /** Moves a file into a folder inside a root (made if needed). Never overwrites: a taken name gets " (2)". */
  move(from: string, toDir: string): Promise<MoveResult>
  /** Moves a file into the Trash folder. Never deletes anything for good. */
  trash(from: string): Promise<TrashResult>
  /** Puts a file back at `to` from the Trash or from where a tidy put it. Never overwrites. */
  restore(from: string, to: string): Promise<MoveResult>
}

export interface FilesClientDeps {
  readonly roots: () => readonly string[]
  readonly trashDir: string
  readonly home: string
  readonly maxEntries?: number
  readonly budgetMs?: number
  readonly now?: () => number
  readonly usage?: () => Promise<{ usedFraction: number }>
  /** Moves a file to the system Trash (Electron's shell.trashItem). macOS lets only the system touch the Trash folder, so this is the way in the app; without it the Trash folder is written directly (tests). */
  readonly trashItem?: (path: string) => Promise<void>
  /** Makes a second name for a file; fails if the name is taken. Injectable so a drive change can be tested. */
  readonly link?: (from: string, to: string) => Promise<void>
}

const SYSTEM_PREFIXES = ['/System', '/Library', '/usr', '/bin', '/sbin', '/etc', '/private/etc', '/Applications', '/dev', '/cores', '/opt', '/private/var/db', '/private/var/root']
const IMAGE = /\.(png|jpe?g|gif|heic|webp|tiff?|bmp|svg)$/i
const SCREENSHOT = /^(Screenshot|Screen Shot|Capture d.écran)\b.*\.(png|jpe?g|heic)$/i
const INSTALLER = /\.(dmg|pkg|msi|exe)$/i
const ARCHIVE = /\.(zip|tar|gz|tgz|bz2|rar|7z|xz)$/i
const DOCUMENT = /\.(pdf|docx?|xlsx?|pptx?|txt|md|rtf|pages|numbers|key|csv|epub)$/i

function kindOf(name: string): FileKind {
  if (SCREENSHOT.test(name)) return 'screenshot'
  if (INSTALLER.test(name)) return 'installer'
  if (ARCHIVE.test(name)) return 'archive'
  if (IMAGE.test(name)) return 'image'
  if (DOCUMENT.test(name)) return 'document'
  return 'other'
}

const inside = (child: string, parent: string): boolean => child === parent || child.startsWith(parent + path.sep)
const isHiddenOrBundle = (part: string): boolean => part.startsWith('.') || /\.app$/i.test(part)
const real = (p: string): Promise<string | undefined> => fsp.realpath(p).catch(() => undefined)
const code = (error: unknown): string | undefined => (error as NodeJS.ErrnoException | undefined)?.code

type Scope = { readonly kind: 'ok'; readonly target: string } | { readonly kind: 'gone' } | { readonly kind: 'outside' }

export function createFilesClient(deps: FilesClientDeps): FilesClient {
  const maxEntries = deps.maxEntries ?? MAX_ENTRIES
  const budgetMs = deps.budgetMs ?? SCAN_BUDGET_MS
  const now = deps.now ?? Date.now
  const link = deps.link ?? ((from: string, to: string) => fsp.link(from, to))
  const isSystem = (p: string): boolean =>
    p === path.parse(p).root || inside(deps.home, p) || inside(p, path.join(deps.home, 'Library')) || SYSTEM_PREFIXES.some((prefix) => inside(p, prefix) || inside(prefix, p))
  const safeRoots = (): string[] => deps.roots().filter((root) => path.isAbsolute(root)).map((root) => path.resolve(root)).filter((root) => !isSystem(root))

  async function realRoots(): Promise<string[]> {
    const found = await Promise.all(safeRoots().map(real))
    return found.filter((root): root is string => root !== undefined && !isSystem(root))
  }

  /** Where a path really is, and whether it sits inside a chosen folder (hidden folders, app bundles and the Trash never count). */
  async function scope(p: string, opts: { dir: boolean; inTrash?: boolean }): Promise<Scope> {
    const resolved = path.resolve(p)
    const parent = opts.dir ? undefined : await real(path.dirname(resolved))
    const target = opts.dir ? await real(resolved) : parent === undefined ? undefined : path.join(parent, path.basename(resolved))
    if (target === undefined) return { kind: 'gone' }
    const trash = await real(deps.trashDir)
    if (opts.inTrash === true && trash !== undefined && inside(target, trash) && target !== trash) return { kind: 'ok', target }
    if (trash !== undefined && inside(target, trash)) return { kind: 'outside' }
    for (const root of await realRoots()) {
      if (!inside(target, root) || (!opts.dir && target === root)) continue
      const relative = path.relative(root, target)
      if (relative !== '' && relative.split(path.sep).some(isHiddenOrBundle)) return { kind: 'outside' }
      if (isSystem(target)) return { kind: 'outside' }
      return { kind: 'ok', target }
    }
    return { kind: 'outside' }
  }

  async function* walk(folder: string): AsyncGenerator<fs.Dirent> {
    let dir: fs.Dir
    try {
      dir = await fsp.opendir(folder)
    } catch {
      return // an unreadable folder is skipped, never an error
    }
    try {
      for await (const entry of dir) yield entry
    } catch {
      // a folder that fails halfway just ends its listing
    }
  }

  async function list(folder: string) {
    const where = await scope(folder, { dir: true })
    if (where.kind !== 'ok') return { entries: [], truncated: false }
    const started = now()
    const entries: FileEntry[] = []
    let seen = 0
    try {
      for await (const entry of walk(where.target)) {
        seen += 1
        if (seen > maxEntries || now() - started > budgetMs) return { entries, truncated: true }
        if (!entry.isFile() || isHiddenOrBundle(entry.name)) continue
        const file = path.join(where.target, entry.name)
        const stat = await fsp.lstat(file).catch(() => undefined)
        if (stat?.isFile()) entries.push({ path: file, name: entry.name, bytes: stat.size, modifiedAt: stat.mtimeMs, kind: kindOf(entry.name) })
      }
    } catch {
      return { entries, truncated: false }
    }
    return { entries, truncated: false }
  }

  async function scanSize(folder: string) {
    const where = await scope(folder, { dir: true })
    if (where.kind !== 'ok') return { bytes: 0, files: 0, truncated: false }
    const started = now()
    const stack = [where.target]
    let [bytes, files, seen] = [0, 0, 0]
    while (stack.length > 0) {
      const current = stack.pop()!
      for await (const entry of walk(current)) {
        seen += 1
        if (seen > maxEntries || now() - started > budgetMs) return { bytes, files, truncated: true }
        const full = path.join(current, entry.name)
        if (isHiddenOrBundle(entry.name)) continue
        if (entry.isDirectory()) stack.push(full)
        else if (entry.isFile()) {
          const stat = await fsp.lstat(full).catch(() => undefined)
          if (stat) {
            bytes += stat.size
            files += 1
          }
        }
      }
    }
    return { bytes, files, truncated: false }
  }

  /** Gives `from` a new name in `toDir` without ever replacing anything there, then removes the old name. */
  async function place(from: string, toDir: string, name: string, allowSuffix: boolean): Promise<{ ok: true; to: string } | { ok: false; reason: 'gone' | 'exists' | 'drive' | 'failed' }> {
    const ext = path.extname(name)
    const stem = name.slice(0, name.length - ext.length)
    for (let attempt = 1; attempt <= MAX_NAME_TRIES; attempt++) {
      const to = path.join(toDir, attempt === 1 ? name : `${stem} (${attempt})${ext}`)
      try {
        await link(from, to)
      } catch (error) {
        if (code(error) === 'EEXIST') {
          if (allowSuffix) continue
          return { ok: false, reason: 'exists' }
        }
        if (code(error) === 'ENOENT') return { ok: false, reason: 'gone' }
        return { ok: false, reason: code(error) === 'EXDEV' ? 'drive' : 'failed' }
      }
      try {
        await fsp.unlink(from)
      } catch {
        await fsp.unlink(to).catch(() => undefined) // put things back as they were: one name only
        return { ok: false, reason: 'failed' }
      }
      return { ok: true, to }
    }
    return { ok: false, reason: 'failed' }
  }

  /** A real file (not a folder or a link) at a path that is allowed, or the reason it is not. */
  async function sourceFile(from: string, inTrash = false): Promise<{ ok: true; file: string } | { ok: false; reason: 'gone' | 'outside' | 'failed' }> {
    const where = await scope(from, { dir: false, inTrash })
    if (where.kind !== 'ok') return { ok: false, reason: where.kind }
    const stat = await fsp.lstat(where.target).catch(() => undefined)
    if (stat === undefined) return { ok: false, reason: 'gone' }
    return stat.isFile() ? { ok: true, file: where.target } : { ok: false, reason: 'failed' }
  }

  /** The real folder to put a file in: inside a root, made if it is new and its parent is allowed. */
  async function targetDir(toDir: string): Promise<{ ok: true; dir: string } | { ok: false; reason: 'outside' | 'gone' | 'failed' }> {
    const resolved = path.resolve(toDir)
    if (isHiddenOrBundle(path.basename(resolved))) return { ok: false, reason: 'outside' }
    const exists = await fsp.lstat(resolved).then(() => true, () => false)
    if (!exists) {
      const parent = await scope(path.dirname(resolved), { dir: true })
      if (parent.kind !== 'ok') return { ok: false, reason: parent.kind }
      await fsp.mkdir(resolved).catch((error: unknown) => {
        if (code(error) !== 'EEXIST') throw error
      }).catch(() => undefined)
    }
    const where = await scope(resolved, { dir: true })
    if (where.kind !== 'ok') return { ok: false, reason: where.kind }
    const stat = await fsp.stat(where.target).catch(() => undefined)
    return stat?.isDirectory() ? { ok: true, dir: where.target } : { ok: false, reason: 'failed' }
  }

  const failure = (reason: 'gone' | 'exists' | 'drive' | 'failed'): { ok: false; reason: 'gone' | 'exists' | 'failed' } => ({ ok: false, reason: reason === 'drive' ? 'failed' : reason })

  return {
    roots: safeRoots,
    list,
    scanSize,
    async diskUsage() {
      try {
        if (deps.usage) return await deps.usage()
        const stats = await fsp.statfs(deps.home)
        return { usedFraction: stats.blocks === 0 ? 0 : 1 - stats.bavail / stats.blocks }
      } catch {
        return { usedFraction: 0 }
      }
    },
    async move(from, toDir) {
      const source = await sourceFile(from)
      if (!source.ok) return source
      const dir = await targetDir(toDir)
      if (!dir.ok) return dir
      const placed = await place(source.file, dir.dir, path.basename(source.file), true)
      return placed.ok ? placed : failure(placed.reason)
    },
    async trash(from) {
      const source = await sourceFile(from)
      if (!source.ok) return source
      if (deps.trashItem) {
        try {
          await deps.trashItem(source.file)
          return { ok: true }
        } catch (error) {
          console.error('[ultron] Moving to the Trash failed', error instanceof Error ? error.name : 'unknown')
          return { ok: false, reason: 'failed' }
        }
      }
      await fsp.mkdir(deps.trashDir, { recursive: true }).catch(() => undefined)
      const trash = await real(deps.trashDir)
      if (trash === undefined) return { ok: false, reason: 'failed' }
      const placed = await place(source.file, trash, path.basename(source.file), true)
      if (placed.ok) return { ok: true, trashedTo: placed.to }
      return placed.reason === 'drive' ? { ok: false, reason: 'other_drive' } : { ok: false, reason: placed.reason === 'exists' ? 'failed' : placed.reason }
    },
    async restore(from, to) {
      const source = await sourceFile(from, true)
      if (!source.ok) return source
      const parent = await scope(path.dirname(path.resolve(to)), { dir: true })
      if (parent.kind !== 'ok') return { ok: false, reason: parent.kind }
      const name = path.basename(path.resolve(to))
      if (isHiddenOrBundle(name)) return { ok: false, reason: 'outside' }
      const placed = await place(source.file, parent.target, name, false)
      return placed.ok ? placed : failure(placed.reason)
    },
  }
}
