import { KINDS } from '../mailSort/heuristics'
import type { OpenItem } from './types'

const DAY_MS = 86_400_000
/** A finished item is forgotten after this long. */
export const OPEN_LIST_DONE_TTL_MS = 45 * DAY_MS
export const MAX_OPEN_ITEMS = 500

export interface OpenListStoreDeps {
  readonly load: () => string | undefined
  readonly save: (text: string) => void
  readonly now: () => number
}

export interface OpenListStore {
  /** A thread already listed keeps its place and its earlier `since`. */
  add(item: OpenItem): void
  /** Oldest first; muted and finished items are left out. */
  waitingOn(side: 'me' | 'them', now: number): readonly OpenItem[]
  all(): readonly OpenItem[]
  markDone(key: string, now: number): void
  mute(key: string, until: number): void
  markNudged(key: string, now: number): void
  clear(): void
}

const isItem = (value: unknown): value is OpenItem => {
  if (typeof value !== 'object' || value === null) return false
  const item = value as Record<string, unknown>
  return typeof item.key === 'string' && (item.side === 'me' || item.side === 'them') && typeof item.who === 'string' &&
    typeof item.subject === 'string' && typeof item.messageId === 'string' && Number.isFinite(item.since) &&
    typeof item.kind === 'string' && (KINDS as readonly string[]).includes(item.kind) &&
    ['nudgedAt', 'mutedUntil', 'doneAt'].every((field) => item[field] === undefined || Number.isFinite(item[field]))
}

function parse(text: string | undefined): OpenItem[] {
  if (text === undefined || text === '') return []
  try {
    const raw: unknown = JSON.parse(text)
    return Array.isArray(raw) ? raw.filter(isItem) : []
  } catch {
    return []
  }
}

/** The threads that wait on the owner or on someone else. Local file, titles only, finished items expire. */
export function createOpenListStore(deps: OpenListStoreDeps): OpenListStore {
  let items = parse(deps.load())
  const fresh = (): OpenItem[] => items.filter((item) => item.doneAt === undefined || item.doneAt > deps.now() - OPEN_LIST_DONE_TTL_MS)
  const write = (next: OpenItem[]): void => {
    items = next
    try {
      deps.save(JSON.stringify(items))
    } catch (error) {
      console.error('[ultron] Could not save the open list', error instanceof Error ? error.name : 'unknown')
    }
  }
  const change = (key: string, patch: Partial<OpenItem>): void => {
    const current = fresh()
    if (!current.some((item) => item.key === key)) return
    write(current.map((item) => (item.key === key ? { ...item, ...patch } : item)))
  }
  const trimmed = (list: OpenItem[]): OpenItem[] => {
    if (list.length <= MAX_OPEN_ITEMS) return list
    const done = list.filter((item) => item.doneAt !== undefined).sort((a, b) => (a.doneAt ?? 0) - (b.doneAt ?? 0))
    const drop = new Set(done.slice(0, list.length - MAX_OPEN_ITEMS).map((item) => item.key))
    const kept = list.filter((item) => !drop.has(item.key))
    return kept.length <= MAX_OPEN_ITEMS ? kept : kept.slice(kept.length - MAX_OPEN_ITEMS)
  }

  return {
    add(item) {
      const current = fresh()
      const before = current.find((entry) => entry.key === item.key)
      if (before === undefined) return write(trimmed([...current, item]))
      if (before.side === item.side && before.doneAt === undefined) return
      write(current.map((entry) => (entry.key === item.key ? { ...item, since: before.side === item.side ? before.since : item.since } : entry)))
    },
    waitingOn: (side, now) =>
      fresh().filter((item) => item.side === side && item.doneAt === undefined && (item.mutedUntil ?? 0) <= now).sort((a, b) => a.since - b.since),
    all: () => fresh(),
    markDone: (key, now) => change(key, { doneAt: now }),
    mute: (key, until) => change(key, { mutedUntil: until }),
    markNudged: (key, now) => change(key, { nudgedAt: now }),
    clear: () => write([]),
  }
}
