import type { Outbound } from '../channels/types'
import { MAX_JUNK_PER_CARD } from '../mailSort/chat'
import type { SortedItem } from '../mailSort/types'
import type { OpenItem } from '../openList/types'
import { composeRecap, recapWindow } from './compose'

export interface RecapDeliveryDeps {
  /** The switch is on and Lexie is not paused or asleep. */
  readonly isActive: () => boolean
  /** The sorted mail not yet recapped, newest first, without removing it. */
  readonly peek: () => readonly SortedItem[]
  /** Forgets exactly these items (they have been recapped). */
  readonly forget: (ids: readonly string[]) => void
  readonly waiting: () => readonly OpenItem[]
  readonly slots: () => readonly string[]
  readonly overnightFrom: () => string
  readonly now: () => number
  readonly newId: () => string
  /** Hands the recap to the channels. False when none could take it. */
  readonly send: (message: Outbound) => Promise<boolean>
}

export interface RecapDelivery {
  /** True when the slot is used up (a recap went out, or there was nothing to say); false when it cannot be shown now. */
  deliver(key: string): Promise<boolean>
}

export function createRecapDelivery(deps: RecapDeliveryDeps): RecapDelivery {
  return {
    async deliver(key) {
      if (!deps.isActive()) return false
      const window = recapWindow(key.slice(11), deps.slots(), deps.overnightFrom(), key.slice(0, 10))
      const items = deps.peek()
      const recap = composeRecap({ ...window, items, waiting: deps.waiting(), now: deps.now() })
      if (recap === undefined) {
        deps.forget(items.map((item) => item.id))
        return true
      }
      const ok = await deps.send({
        id: deps.newId(), kind: 'recap', full: recap.full, safe: recap.safe, chips: [],
        ...(recap.spamIds.length > 0 ? { spamIds: recap.spamIds.slice(0, MAX_JUNK_PER_CARD) } : {}),
      })
      if (!ok) return false
      deps.forget(items.map((item) => item.id))
      return true
    },
  }
}
