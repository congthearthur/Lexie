import { dueSlot } from '../mailSort/summaryClock'

export interface RecapClockDeps {
  readonly slots: () => readonly string[]
  readonly nowLocal: () => string
  /** The last delivered key, kept across restarts (a slot and a day, no content). */
  readonly load: () => string | undefined
  readonly save: (key: string) => void
  /** Sends the recap. False when it cannot be shown now (paused, no channel): the slot is then not used up. */
  readonly deliver: (key: string) => Promise<boolean>
}

export interface RecapClock {
  /** A slot has passed and has not been delivered. */
  isDue(): boolean
  tick(): Promise<void>
}

/** Like the summary clock, but delivery waits for a channel to take the message. One recap per day and slot. */
export function createRecapClock(deps: RecapClockDeps): RecapClock {
  let busy = false
  return {
    isDue: () => dueSlot(deps.nowLocal(), deps.slots(), deps.load()) !== undefined,
    async tick() {
      if (busy) return
      const due = dueSlot(deps.nowLocal(), deps.slots(), deps.load())
      if (due === undefined) return
      busy = true
      try {
        if (await deps.deliver(due.key)) deps.save(due.key)
      } finally {
        busy = false
      }
    },
  }
}
