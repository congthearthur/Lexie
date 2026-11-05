export interface DueSlot {
  /** `YYYY-MM-DD@HH:mm`: one delivery per day and slot. */
  readonly key: string
  readonly slot: string
}

/**
 * The summary slot that is due now, or undefined. Only the latest slot that has passed today counts, so a Mac that
 * slept through 08:00 and wakes at 09:30 gets one summary, and one that wakes at 19:00 gets the 18:00 one (not both).
 * A slot at or before the last delivered one is never delivered again.
 */
export function dueSlot(nowLocal: string, slots: readonly string[], lastKey: string | undefined): DueSlot | undefined {
  const day = nowLocal.slice(0, 10)
  const time = nowLocal.slice(11, 16)
  const passed = [...slots].sort().filter((slot) => slot <= time)
  const slot = passed.at(-1)
  if (slot === undefined) return undefined
  const key = `${day}@${slot}`
  return lastKey !== undefined && lastKey >= key ? undefined : { key, slot }
}

export interface SummaryClockDeps {
  readonly slots: () => readonly string[]
  readonly nowLocal: () => string
  /** The last delivered key, kept across restarts (a slot name and a day, no content). */
  readonly load: () => string | undefined
  readonly save: (key: string) => void
  /** Posts the summary. False when it cannot be shown now (paused, switched off): the slot is then not used up. */
  readonly deliver: (key: string) => boolean
}

export interface SummaryClock {
  /** A slot has passed and has not been delivered. */
  isDue(): boolean
  tick(): void
}

export function createSummaryClock(deps: SummaryClockDeps): SummaryClock {
  return {
    isDue: () => dueSlot(deps.nowLocal(), deps.slots(), deps.load()) !== undefined,
    tick() {
      const due = dueSlot(deps.nowLocal(), deps.slots(), deps.load())
      if (due === undefined) return
      if (deps.deliver(due.key)) deps.save(due.key)
    },
  }
}
