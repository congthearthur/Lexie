export const MAX_QUEUED_PER_DEVICE = 100

export interface QueueDeps {
  readonly now: () => number
  /** An item nobody collected is dropped after this long. */
  readonly ttlMs: number
}

export interface Queue<T> {
  push(deviceId: string, item: T): void
  /** Hands over up to `max` items in order and forgets them. */
  take(deviceId: string, max: number): T[]
  /** Resolves true when something is pushed for the device, false after `ms`. */
  waitFor(deviceId: string, ms: number): Promise<boolean>
}

interface Entry<T> {
  readonly item: T
  readonly at: number
}

/** Memory only: a restart empties it, and nothing here is ever written anywhere. */
export function createQueue<T>(deps: QueueDeps): Queue<T> {
  const lists = new Map<string, Entry<T>[]>()
  const waiters = new Map<string, Set<() => void>>()
  const fresh = (id: string): Entry<T>[] => (lists.get(id) ?? []).filter((entry) => deps.now() - entry.at <= deps.ttlMs)
  return {
    push(deviceId, item) {
      const next = [...fresh(deviceId), { item, at: deps.now() }]
      lists.set(deviceId, next.slice(Math.max(0, next.length - MAX_QUEUED_PER_DEVICE)))
      for (const wake of waiters.get(deviceId) ?? []) wake()
    },
    take(deviceId, max) {
      const entries = fresh(deviceId)
      const taken = entries.slice(0, max)
      if (entries.length > taken.length) lists.set(deviceId, entries.slice(taken.length))
      else lists.delete(deviceId)
      return taken.map((entry) => entry.item)
    },
    waitFor(deviceId, ms) {
      return new Promise<boolean>((resolve) => {
        const set = waiters.get(deviceId) ?? new Set<() => void>()
        waiters.set(deviceId, set)
        const done = (value: boolean): void => {
          clearTimeout(timer)
          set.delete(wake)
          if (set.size === 0) waiters.delete(deviceId)
          resolve(value)
        }
        const wake = (): void => done(true)
        const timer = setTimeout(() => done(false), ms)
        set.add(wake)
      })
    },
  }
}
