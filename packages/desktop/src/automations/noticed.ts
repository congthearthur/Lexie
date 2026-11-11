import type { FileIo } from '../store/secrets'

const DAY_MS = 86_400_000
export const NOTICED_TTL_MS = 45 * DAY_MS
export const MAX_NOTICED = 500
export const MAX_NOTICED_TITLE = 120

export type NoticedStatus = 'open' | 'done' | 'dismissed' | 'snoozed'
const STATUSES: readonly NoticedStatus[] = ['open', 'done', 'dismissed', 'snoozed']

export interface NoticedItem {
  readonly id: string
  readonly ruleId: string
  readonly title: string
  readonly status: NoticedStatus
  readonly at: number
  /** The longer text behind the title. Memory only: never written to disk, gone after a restart. */
  readonly detail?: string
}

export interface NoticedStore {
  /** Newest first. */
  list(): readonly NoticedItem[]
  add(item: { readonly ruleId: string; readonly title: string; readonly detail?: string }): NoticedItem
  setStatus(id: string, status: NoticedStatus): void
  clear(): void
  subscribe(listener: () => void): () => void
}

export interface NoticedStoreDeps {
  readonly io: FileIo
  readonly now: () => number
  readonly newId: () => string
}

type OnDisk = Omit<NoticedItem, 'detail'>
const isOnDisk = (item: unknown): item is OnDisk =>
  typeof item === 'object' && item !== null && typeof (item as OnDisk).id === 'string' && typeof (item as OnDisk).ruleId === 'string' &&
  typeof (item as OnDisk).title === 'string' && STATUSES.includes((item as OnDisk).status) && Number.isFinite((item as OnDisk).at)

function load(io: FileIo): NoticedItem[] {
  try {
    const content = io.read()
    const raw: unknown = content === null || content === '' ? [] : JSON.parse(content)
    return Array.isArray(raw) ? raw.filter(isOnDisk) : []
  } catch {
    return []
  }
}

/** What Lexie raised, for the app's Noticed tab. Titles and status last 45 days on disk; the detail lives in memory only. */
export function createNoticedStore(deps: NoticedStoreDeps): NoticedStore {
  let items: readonly NoticedItem[] = load(deps.io)
  const listeners = new Set<() => void>()
  const fresh = (): readonly NoticedItem[] => items.filter((item) => deps.now() - item.at < NOTICED_TTL_MS)
  const commit = (next: readonly NoticedItem[]): void => {
    items = next
    try {
      deps.io.write(JSON.stringify(items.map(({ detail: _detail, ...stored }) => stored)))
    } catch (error) {
      console.error('[ultron] Could not save the noticed list', error instanceof Error ? error.name : 'unknown')
    }
    for (const listener of listeners) {
      try {
        listener()
      } catch (error) {
        console.error('[ultron] Noticed listener failed', error instanceof Error ? error.name : 'unknown')
      }
    }
  }

  return {
    list: () => [...fresh()].sort((a, b) => b.at - a.at),
    add({ ruleId, title, detail }) {
      const item: NoticedItem = { id: deps.newId(), ruleId, title: title.slice(0, MAX_NOTICED_TITLE), status: 'open', at: deps.now(), ...(detail === undefined ? {} : { detail }) }
      commit([...fresh(), item].sort((a, b) => b.at - a.at).slice(0, MAX_NOTICED))
      return item
    },
    setStatus(id, status) {
      if (items.some((item) => item.id === id && item.status !== status)) commit(fresh().map((item) => (item.id === id ? { ...item, status } : item)))
    },
    clear() {
      commit([])
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}
