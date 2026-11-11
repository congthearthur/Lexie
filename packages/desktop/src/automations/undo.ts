import type { FilesClient } from '../connectors/files/client'
import type { FileIo } from '../store/secrets'

const DAY_MS = 86_400_000
/** A tidy can be undone for this long. */
export const UNDO_TTL_MS = 7 * DAY_MS

interface Batch {
  readonly id: string
  readonly label: string
  readonly at: number
  readonly moves: readonly { readonly from: string; readonly to: string }[]
}

export interface UndoLog {
  /** Remembers what a tidy moved. These paths are the only ones Lexie ever writes to disk, and they are cleared after 7 days. */
  record(batch: { readonly label: string; readonly moves: readonly { readonly from: string; readonly to: string }[] }): string
  /** Puts every file of a batch back. A file whose old place is taken, or that has gone, is skipped and counted. */
  undo(id: string): Promise<{ restored: number; skipped: number }>
  list(): readonly { readonly id: string; readonly label: string; readonly at: number; readonly count: number }[]
}

export interface UndoLogDeps {
  readonly io: FileIo
  readonly client: Pick<FilesClient, 'restore'>
  readonly now: () => number
  readonly newId: () => string
}

const isBatch = (item: unknown): item is Batch =>
  typeof item === 'object' && item !== null && typeof (item as Batch).id === 'string' && typeof (item as Batch).label === 'string' &&
  Number.isFinite((item as Batch).at) && Array.isArray((item as Batch).moves) &&
  (item as Batch).moves.every((move) => typeof move?.from === 'string' && typeof move?.to === 'string')

function load(io: FileIo): Batch[] {
  try {
    const content = io.read()
    const raw: unknown = content === null || content === '' ? [] : JSON.parse(content)
    return Array.isArray(raw) ? raw.filter(isBatch) : []
  } catch {
    return []
  }
}

export function createUndoLog(deps: UndoLogDeps): UndoLog {
  let batches: readonly Batch[] = load(deps.io)
  const fresh = (): readonly Batch[] => batches.filter((batch) => deps.now() - batch.at < UNDO_TTL_MS)
  const commit = (next: readonly Batch[]): void => {
    batches = next
    try {
      deps.io.write(JSON.stringify(batches))
    } catch (error) {
      console.error('[ultron] Could not save the undo list', error instanceof Error ? error.name : 'unknown')
    }
  }

  return {
    record({ label, moves }) {
      const id = deps.newId()
      commit([...fresh(), { id, label, at: deps.now(), moves }])
      return id
    },
    async undo(id) {
      const batch = fresh().find((item) => item.id === id)
      if (batch === undefined) return { restored: 0, skipped: 0 }
      let [restored, skipped] = [0, 0]
      for (const move of batch.moves) {
        const result = await deps.client.restore(move.to, move.from)
        if (result.ok) restored += 1
        else skipped += 1
      }
      commit(fresh().filter((item) => item.id !== id))
      return { restored, skipped }
    },
    list: () => fresh().map((batch) => ({ id: batch.id, label: batch.label, at: batch.at, count: batch.moves.length })),
  }
}
