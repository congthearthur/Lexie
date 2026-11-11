import path from 'node:path'
import type { FileEntry } from './client'

export interface TidyMove {
  readonly from: string
  readonly toFolder: string
}

const MAX_DISPLAY = 120
const FOLDER_FOR: Readonly<Partial<Record<FileEntry['kind'], string>>> = { screenshot: 'Screenshots', installer: 'Installers' }

/** The plain rule-based plan: screenshots and installers into their own folders inside the root. Nothing else moves. No model is involved. */
export function planTidy(entries: readonly FileEntry[], root: string): readonly TidyMove[] {
  return [...entries]
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    .flatMap((file) => {
      const folder = FOLDER_FOR[file.kind]
      return folder === undefined ? [] : [{ from: file.path, toFolder: path.join(root, folder) }]
    })
}

/** A file name on one line, for display only: line breaks become "␊", control characters go, long names are cut. */
export function displayName(name: string): string {
  return name
    .replace(/\r\n|[\r\n\u2028\u2029]/g, '␊')
    .replace(/\t/g, ' ')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .slice(0, MAX_DISPLAY)
}

/** One unique single-line text per item, in order. Two items that would read the same get " [2]", " [3]". Real paths are never parsed back from these lines. */
export function lineList<T>(items: readonly T[], render: (item: T) => string): readonly string[] {
  const seen = new Map<string, number>()
  return items.map((item) => {
    const line = render(item)
    const count = (seen.get(line) ?? 0) + 1
    seen.set(line, count)
    return count === 1 ? line : `${line} [${count}]`
  })
}
