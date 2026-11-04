import { describe, expect, test, vi } from 'vitest'
import type { NotchSource } from '../src/notch/controller'
import { buildNotchView, createNotchController, POINTER_SAMPLE_MS, type NotchWindowPort } from '../src/notch/controller'
import type { DisplayGeometry } from '../src/notch/layout'
import type { NotchView } from '../src/notch/view'

const macbook: DisplayGeometry = {
  bounds: { x: 0, y: 0, width: 1470, height: 956 },
  workArea: { x: 0, y: 33, width: 1470, height: 864 },
  notch: { left: 646, width: 179, height: 32 },
}
const external: DisplayGeometry = {
  bounds: { x: 1470, y: 0, width: 1920, height: 1080 },
  workArea: { x: 1470, y: 25, width: 1920, height: 1055 },
  notch: null,
}

function setup(start: Partial<Record<'on' | 'paused' | 'judging', boolean>> & { count?: number; reduced?: boolean } = {}) {
  const state = { on: true, paused: false, judging: false, count: 0, cappedSince: undefined as number | undefined, ...start }
  let clock = 0
  let display = macbook
  let cursor = { x: 700, y: 400 }
  const timers = new Map<number, { at: number; fn: () => void }>()
  let nextId = 1
  const window: NotchWindowPort & { sent: NotchView[]; pointers: unknown[]; calls: string[] } = {
    sent: [],
    pointers: [],
    calls: [],
    setBounds: vi.fn((rect) => window.calls.push(`bounds ${rect.x},${rect.width}`)),
    showInactive: vi.fn(() => window.calls.push('showInactive')),
    hide: vi.fn(() => window.calls.push('hide')),
    send: vi.fn((view) => window.sent.push(view)),
    sendPointer: vi.fn((offset) => window.pointers.push(offset)),
    reload: vi.fn(() => window.calls.push('reload')),
  }
  const source: NotchSource = {
    on: () => state.on,
    paused: () => state.paused,
    count: () => state.count,
    judging: () => state.judging,
    cappedSince: () => state.cappedSince,
    subscribe: () => () => {},
  }
  const controller = createNotchController({
    source,
    window,
    displayAtPointer: () => display,
    cursor: () => cursor,
    reducedMotion: () => start.reduced ?? false,
    now: () => clock,
    setTimer: (fn, ms) => {
      const id = nextId++
      timers.set(id, { at: clock + ms, fn })
      return id
    },
    clearTimer: (handle) => timers.delete(handle as number),
  })
  const advance = (ms: number) => {
    const end = clock + ms
    for (;;) {
      const due = [...timers].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0]
      if (!due) break
      timers.delete(due[0])
      clock = due[1].at
      due[1].fn()
    }
    clock = end
  }
  return {
    state,
    controller,
    window,
    advance,
    moveCursor: (x: number, y: number) => (cursor = { x, y }),
    setDisplay: (d: DisplayGeometry) => (display = d),
    pendingTimers: () => timers.size,
  }
}

describe('the indicator tells the truth', () => {
  test('awareness off: the window stays hidden and nothing is sent', () => {
    const { controller, window } = setup({ on: false })
    controller.update()
    expect(window.showInactive).not.toHaveBeenCalled()
    expect(window.sent).toHaveLength(0)
  })

  test('awareness on: the ember shows without ever activating the app', () => {
    const { controller, window } = setup()
    controller.update()
    expect(window.calls).toEqual(['bounds 813,54', 'showInactive'])
    expect(window.sent.at(-1)).toMatchObject({ mode: 'ember', count: 0, expression: 'auto' })
  })

  test('turning awareness off tells the page first, then hides the window', () => {
    const { controller, window, state } = setup()
    controller.update()
    state.on = false
    controller.update()
    expect(window.calls.at(-1)).toBe('hide')
    expect(window.sent.at(-1)?.mode).toBe('hidden')
  })

  test('coming back after being hidden sends a fresh view', () => {
    const { controller, window, state } = setup()
    controller.update()
    state.on = false
    controller.update()
    state.on = true
    controller.update()
    expect(window.sent.at(-1)?.mode).toBe('ember')
  })

  test('paused shows the dim ember', () => {
    const { controller, window } = setup({ paused: true })
    controller.update()
    expect(window.sent.at(-1)?.mode).toBe('paused')
  })
})

describe('only what changed is sent', () => {
  test('a second update with nothing new sends and moves nothing', () => {
    const { controller, window } = setup()
    controller.update()
    const before = [window.calls.length, window.sent.length]
    controller.update()
    expect([window.calls.length, window.sent.length]).toEqual(before)
  })

  test('shows once per appearance, never repeatedly', () => {
    const { controller, window, state } = setup()
    controller.update()
    state.count = 1
    controller.update()
    expect(window.calls.filter((c) => c === 'showInactive')).toHaveLength(1)
  })
})

describe('which display', () => {
  test('stays on its display while the pointer wanders in ember mode', () => {
    const { controller, window, setDisplay } = setup()
    controller.update()
    setDisplay(external)
    controller.update()
    expect(window.calls.filter((c) => c.startsWith('bounds'))).toHaveLength(1)
  })

  test('moves to the display the user is on when the mode changes', () => {
    const { controller, window, state, setDisplay } = setup()
    controller.update()
    setDisplay(external)
    state.count = 1
    controller.update()
    expect(window.calls.filter((c) => c.startsWith('bounds')).at(-1)).toBe(`bounds ${1470 + (1920 - 220) / 2},220`)
  })

  test('lays out again when displays change', () => {
    const { controller, window, setDisplay } = setup()
    controller.update()
    setDisplay(external)
    controller.displaysChanged()
    expect(window.calls.filter((c) => c.startsWith('bounds'))).toHaveLength(2)
  })
})

describe('the page', () => {
  test('gets the current view again once it is ready', () => {
    const { controller, window } = setup()
    controller.update()
    const sent = window.sent.length
    controller.pageReady()
    expect(window.sent).toHaveLength(sent + 1)
    expect(window.sent.at(-1)).toEqual(window.sent.at(-2))
  })

  test('is reloaded after a crash, at most once every 10 seconds', () => {
    const { controller, window } = setup()
    controller.update()
    controller.pageGone()
    controller.pageGone()
    expect(window.calls.filter((c) => c === 'reload')).toHaveLength(1)
  })

  test('a second crash soon after is not dropped: the reload waits, then happens', () => {
    const { controller, window, advance } = setup()
    controller.update()
    controller.pageGone()
    advance(3000)
    controller.pageGone()
    expect(window.calls.filter((c) => c === 'reload')).toHaveLength(1)
    advance(7000)
    expect(window.calls.filter((c) => c === 'reload')).toHaveLength(2)
  })

  test('after a reload the pointer is sent again even if it did not move', () => {
    const { controller, window, advance } = setup({ count: 1 })
    controller.update()
    advance(POINTER_SAMPLE_MS)
    const before = window.pointers.length
    controller.pageGone()
    advance(POINTER_SAMPLE_MS)
    expect(window.pointers.length).toBe(before + 1)
  })
})

describe('pointer following', () => {
  test('samples the pointer only in pill mode and sends only changes', () => {
    const { controller, window, state, advance, moveCursor } = setup()
    controller.update()
    advance(500)
    expect(window.pointers).toHaveLength(0)
    state.count = 1
    controller.update()
    advance(POINTER_SAMPLE_MS)
    expect(window.pointers).toHaveLength(1)
    advance(POINTER_SAMPLE_MS * 4)
    expect(window.pointers).toHaveLength(1) // pointer did not move
    moveCursor(1200, 300)
    advance(POINTER_SAMPLE_MS)
    expect(window.pointers).toHaveLength(2)
    const last = window.pointers.at(-1) as { dx: number; dy: number }
    expect(last.dx).toBeGreaterThan(0)
    expect(Math.abs(last.dx)).toBeLessThanOrEqual(1)
  })

  test('stops sampling when the pill goes away', () => {
    const { controller, window, state, advance, moveCursor } = setup({ count: 1 })
    controller.update()
    advance(POINTER_SAMPLE_MS)
    state.count = 0
    controller.update()
    const count = window.pointers.length
    moveCursor(10, 10)
    advance(2000)
    expect(window.pointers).toHaveLength(count)
  })

  test('never samples under reduced motion', () => {
    const { controller, window, advance } = setup({ count: 1, reduced: true })
    controller.update()
    advance(2000)
    expect(window.pointers).toHaveLength(0)
  })
})

describe('expressions from real states', () => {
  test('a new suggestion looks happy for 3 seconds, then back to auto', () => {
    const { controller, window, state, advance } = setup()
    controller.update()
    state.count = 1
    controller.update()
    expect(window.sent.at(-1)?.expression).toBe('happy')
    advance(3000)
    expect(window.sent.at(-1)?.expression).toBe('auto')
  })

  test('the model at work looks thinking', () => {
    const { controller, window, state } = setup({ count: 1 })
    controller.update()
    state.judging = true
    controller.update()
    expect(window.sent.at(-1)?.expression).toBe('thinking')
  })

  test('the spending cap starting to block looks angry for 2.5 seconds', () => {
    const { controller, window, state, advance } = setup()
    controller.update()
    state.cappedSince = 0
    controller.update()
    expect(window.sent.at(-1)?.expression).toBe('angry')
    advance(2500)
    expect(window.sent.at(-1)?.expression).toBe('auto')
  })

  test('dispose clears every timer', () => {
    const { controller, state, pendingTimers } = setup({ count: 1 })
    controller.update()
    state.count = 2
    controller.update()
    expect(pendingTimers()).toBeGreaterThan(0)
    controller.dispose()
    expect(pendingTimers()).toBe(0)
  })
})

describe('buildNotchView', () => {
  const base = { mode: 'pill' as const, count: 1, judging: false, msSinceNewSuggestion: undefined, msSinceCapped: undefined, cutout: null }
  test('thinking beats angry beats happy beats auto', () => {
    expect(buildNotchView({ ...base, judging: true, msSinceCapped: 0, msSinceNewSuggestion: 0 }).expression).toBe('thinking')
    expect(buildNotchView({ ...base, msSinceCapped: 100, msSinceNewSuggestion: 0 }).expression).toBe('angry')
    expect(buildNotchView({ ...base, msSinceNewSuggestion: 2999 }).expression).toBe('happy')
    expect(buildNotchView({ ...base, msSinceNewSuggestion: 3000 }).expression).toBe('auto')
    expect(buildNotchView({ ...base, msSinceCapped: 2500 }).expression).toBe('auto')
  })

  test('carries only mode, count, expression and cutout', () => {
    expect(Object.keys(buildNotchView(base)).sort()).toEqual(['count', 'cutout', 'expression', 'mode'])
  })
})
