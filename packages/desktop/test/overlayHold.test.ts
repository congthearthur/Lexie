import { describe, expect, test } from 'vitest'
import { createOverlayHold } from '../src/approval/hold'
import type { OverlayEvent } from '../src/overlay/state'

function setup(options: { pinned?: boolean } = {}) {
  let pinned = options.pinned ?? false
  const events: OverlayEvent[] = []
  const timers = new Map<number, { at: number; fn: () => void }>()
  let nextId = 1
  let now = 0
  let pending = false
  const hold = createOverlayHold({
    dispatch: (event) => events.push(event),
    isPinned: () => pinned,
    hasPending: () => pending,
    lingerMs: 2000,
    setTimer: (fn, ms) => {
      const id = nextId++
      timers.set(id, { at: now + ms, fn })
      return id
    },
    clearTimer: (handle) => timers.delete(handle as number),
  })
  const advance = (ms: number) => {
    now += ms
    for (const [id, timer] of [...timers]) {
      if (timer.at <= now) {
        timers.delete(id)
        timer.fn()
      }
    }
  }
  return {
    hold,
    events,
    advance,
    setPending: (value: boolean) => (pending = value),
    setPinned: (value: boolean) => (pinned = value),
  }
}

describe('createOverlayHold', () => {
  test('pins and shows the overlay once, however often it is held', () => {
    const { hold, events } = setup()
    hold.hold()
    hold.hold()
    expect(events).toEqual([{ type: 'setPinned', pinned: true }, { type: 'show' }])
  })

  test('after the linger it restores the previous pin and hides the overlay', () => {
    const { hold, events, advance } = setup()
    hold.hold()
    hold.releaseSoon()
    advance(1999)
    expect(events).toHaveLength(2)
    advance(1)
    expect(events.slice(2)).toEqual([{ type: 'setPinned', pinned: false }, { type: 'escape' }])
  })

  test('keeps a pin the user had set before the approval', () => {
    const { hold, events, advance } = setup({ pinned: true })
    hold.hold()
    hold.releaseSoon()
    advance(2000)
    expect(events).toContainEqual({ type: 'setPinned', pinned: true })
  })

  test('respects a pin change the user makes while the approval is up', () => {
    const { hold, events, advance, setPinned } = setup({ pinned: true })
    hold.hold()
    setPinned(false) // the user unpins mid-approval
    hold.releaseSoon()
    advance(2000)
    expect(events).toContainEqual({ type: 'setPinned', pinned: false })
    expect(events.filter((e) => e.type === 'setPinned' && e.pinned)).toHaveLength(1)
  })

  test('an older release timer never hides the overlay during the next proposal', () => {
    const { hold, events, advance, setPending } = setup()
    hold.hold()
    hold.releaseSoon() // proposal A finished
    advance(1000)
    setPending(true)
    hold.hold() // proposal B appears
    setPending(false)
    hold.releaseSoon() // proposal B finished at t=1000
    advance(1000) // A's original deadline passes
    expect(events.some((e) => e.type === 'escape')).toBe(false)
    advance(1000) // B's own linger ends
    expect(events.filter((e) => e.type === 'escape')).toHaveLength(1)
  })

  test('does not hide while another proposal is still pending', () => {
    const { hold, events, advance, setPending } = setup()
    hold.hold()
    setPending(true)
    hold.releaseSoon()
    advance(5000)
    expect(events.some((e) => e.type === 'escape')).toBe(false)
  })
})
