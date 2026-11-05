import { describe, expect, test, vi } from 'vitest'
import type { NotchSource } from '../src/notch/controller'
import { buildNotchView, createNotchController, HOVER_SAMPLE_MS, PEEK_DWELL_MS, OPEN_DWELL_MS, PANEL_LEAVE_GRACE_MS, PEEK_GRACE_MS, POINTER_SAMPLE_MS, type NotchWindowPort } from '../src/notch/controller'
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

function setup(start: Partial<Record<'on' | 'paused' | 'judging', boolean>> & { count?: number; reduced?: boolean; title?: string } = {}) {
  const state = { on: true, paused: false, judging: false, count: 0, cappedSince: undefined as number | undefined, title: start.title, approval: undefined as { phase: 'review' | 'working'; risky: boolean; editing: boolean } | undefined, approvalDoneAt: undefined as number | undefined, calm: false, ...start }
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
    setFocusable: vi.fn((on) => window.calls.push(`focusable ${on}`)),
    focus: vi.fn(() => window.calls.push('focus')),
  }
  const source: NotchSource = {
    on: () => state.on,
    paused: () => state.paused,
    count: () => state.count,
    judging: () => state.judging,
    cappedSince: () => state.cappedSince,
    peekTitle: () => state.title,
    approval: () => state.approval,
    approvalDoneAt: () => state.approvalDoneAt,
    calm: () => state.calm,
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
  test('awareness off: the bar stays and he is asleep: a calm, sleepy face', () => {
    const { controller, window } = setup({ on: false })
    controller.update()
    expect(window.calls).toEqual(['bounds 555,361', 'showInactive'])
    expect(window.sent.at(-1)).toMatchObject({ mode: 'asleep', calm: true, expression: 'sleepy', surface: 'rest', count: 0 })
  })

  test('awareness on: the ember shows without ever activating the app', () => {
    const { controller, window } = setup()
    controller.update()
    expect(window.calls).toEqual(['bounds 555,361', 'showInactive'])
    expect(window.sent.at(-1)).toMatchObject({ mode: 'ember', count: 0, expression: 'auto' })
  })

  test('turning awareness off keeps the window and puts him to sleep, without hiding anything', () => {
    const { controller, window, state } = setup()
    controller.update()
    state.on = false
    controller.update()
    expect(window.calls).not.toContain('hide')
    expect(window.sent.at(-1)).toMatchObject({ mode: 'asleep', expression: 'sleepy' })
  })

  test('turning awareness back on wakes him', () => {
    const { controller, window, state } = setup()
    controller.update()
    state.on = false
    controller.update()
    state.on = true
    controller.update()
    expect(window.sent.at(-1)).toMatchObject({ mode: 'ember', calm: false })
    expect(window.sent.at(-1)?.expression).not.toBe('sleepy')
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
  test('follows the pointer whenever he is on screen, and sends only changes', () => {
    const { controller, window, advance, moveCursor } = setup()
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

  test('does not follow the pointer while paused', () => {
    const { controller, window, advance } = setup({ paused: true })
    controller.update()
    advance(2000)
    expect(window.pointers).toHaveLength(0)
  })

  test('stops following when awareness turns off', () => {
    const { controller, window, state, advance, moveCursor } = setup({ count: 1 })
    controller.update()
    advance(POINTER_SAMPLE_MS)
    state.on = false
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
  const base = { mode: 'pill' as const, count: 1, judging: false, calm: false, asleep: false, careful: false, msSincePoked: undefined, msSinceNewSuggestion: undefined, msSinceApprovalDone: undefined, msSinceCapped: undefined, cutout: null, surface: 'rest' as const, pinned: false, peekText: null, focusInput: 0, shoulders: { left: false, right: true } }
  test('careful (a risky approval waiting) sits between angry and happy', () => {
    expect(buildNotchView({ ...base, careful: true }).expression).toBe('annoyed')
    expect(buildNotchView({ ...base, careful: true, msSinceNewSuggestion: 0 }).expression).toBe('annoyed')
    expect(buildNotchView({ ...base, careful: true, msSinceCapped: 100 }).expression).toBe('angry')
    expect(buildNotchView({ ...base, careful: true, judging: true }).expression).toBe('thinking')
  })

  test('a poke makes him angry for 2.5 seconds, and thinking still wins', () => {
    expect(buildNotchView({ ...base, msSincePoked: 100 }).expression).toBe('angry')
    expect(buildNotchView({ ...base, msSincePoked: 2500 }).expression).toBe('auto')
    expect(buildNotchView({ ...base, msSincePoked: 100, judging: true }).expression).toBe('thinking')
    expect(buildNotchView({ ...base, msSincePoked: 100, careful: true }).expression).toBe('angry')
  })

  test('a finished approval looks happy for 3 seconds', () => {
    expect(buildNotchView({ ...base, msSinceApprovalDone: 2999 }).expression).toBe('happy')
    expect(buildNotchView({ ...base, msSinceApprovalDone: 3000 }).expression).toBe('auto')
  })

  test('thinking beats angry beats happy beats auto', () => {
    expect(buildNotchView({ ...base, judging: true, msSinceCapped: 0, msSinceNewSuggestion: 0 }).expression).toBe('thinking')
    expect(buildNotchView({ ...base, msSinceCapped: 100, msSinceNewSuggestion: 0 }).expression).toBe('angry')
    expect(buildNotchView({ ...base, msSinceNewSuggestion: 2999 }).expression).toBe('happy')
    expect(buildNotchView({ ...base, msSinceNewSuggestion: 3000 }).expression).toBe('auto')
    expect(buildNotchView({ ...base, msSinceCapped: 2500 }).expression).toBe('auto')
  })

  test('carries only mode, count, expression, cutout and the surface state, never suggestion text beyond the peek line', () => {
    expect(Object.keys(buildNotchView(base)).sort()).toEqual(['calm', 'count', 'cutout', 'expression', 'focusInput', 'mode', 'peekText', 'pinned', 'shoulders', 'surface'])
  })
})

describe('the peek', () => {
  const pillAt = { x: 700, y: 10 } // inside the pill, over the left wing
  const earAt = { x: 840, y: 10 }

  test('resting on the pill shows the peek with the newest suggestion title', () => {
    const { controller, window, moveCursor, advance } = setup({ count: 1, title: 'Summarise this document' })
    controller.update()
    moveCursor(pillAt.x, pillAt.y)
    advance(PEEK_DWELL_MS + POINTER_SAMPLE_MS * 2)
    expect(window.calls.filter((c) => c.startsWith('bounds')).at(-1)).toBe('bounds 530,411')
    expect(window.sent.at(-1)).toMatchObject({ surface: 'peek', peekText: 'Summarise this document' })
  })

  test('passing over quickly does nothing', () => {
    const { controller, window, moveCursor, advance } = setup({ count: 1, title: 'x' })
    controller.update()
    const before = window.calls.length
    moveCursor(pillAt.x, pillAt.y)
    advance(200)
    moveCursor(700, 400)
    advance(1000)
    expect(window.calls).toHaveLength(before)
  })

  test('with nothing waiting the peek has no title (the page says Click to talk)', () => {
    const { controller, window, moveCursor, advance } = setup()
    controller.update()
    moveCursor(earAt.x, earAt.y)
    advance(PEEK_DWELL_MS + HOVER_SAMPLE_MS * 2)
    expect(window.sent.at(-1)).toMatchObject({ surface: 'peek', peekText: null })
  })

  test('leaving folds it back after a short grace', () => {
    const { controller, window, moveCursor, advance } = setup({ count: 1, title: 'x' })
    controller.update()
    moveCursor(pillAt.x, pillAt.y)
    advance(PEEK_DWELL_MS + POINTER_SAMPLE_MS * 2)
    moveCursor(700, 400)
    advance(PEEK_GRACE_MS - POINTER_SAMPLE_MS * 2)
    expect(window.sent.at(-1)?.surface).toBe('peek')
    advance(POINTER_SAMPLE_MS * 4)
    expect(window.sent.at(-1)?.surface).toBe('rest')
    expect(window.calls.filter((c) => c.startsWith('bounds')).at(-1)).toBe('bounds 555,361')
  })

  test('the pointer is followed while peeking even with no suggestions', () => {
    const { controller, window, moveCursor, advance } = setup()
    controller.update()
    moveCursor(earAt.x, earAt.y)
    advance(PEEK_DWELL_MS + HOVER_SAMPLE_MS * 2)
    moveCursor(850, 14)
    advance(POINTER_SAMPLE_MS * 2)
    expect(window.pointers.length).toBeGreaterThan(0)
  })

  test('the view says which shoulders to draw', () => {
    const { controller, window } = setup()
    controller.update()
    expect(window.sent.at(-1)?.shoulders).toEqual({ left: true, right: true })
    controller.surfaceEvent({ type: 'click' })
    expect(window.sent.at(-1)?.shoulders).toEqual({ left: true, right: true })
  })

  test('staying on him once he has woken opens the panel, and leaving closes it', () => {
    const { controller, window, moveCursor, advance } = setup({ count: 1, title: 'x' })
    controller.update()
    moveCursor(pillAt.x, pillAt.y)
    advance(PEEK_DWELL_MS + POINTER_SAMPLE_MS * 2)
    expect(window.sent.at(-1)?.surface).toBe('peek')
    advance(OPEN_DWELL_MS + POINTER_SAMPLE_MS * 4)
    expect(window.sent.at(-1)?.surface).toBe('open')
    moveCursor(100, 700)
    advance(PANEL_LEAVE_GRACE_MS + POINTER_SAMPLE_MS * 2)
    expect(window.sent.at(-1)?.surface).toBe('rest')
  })

  test('hovering only wakes him: it does not take focus before the panel opens', () => {
    const { controller, window, moveCursor, advance } = setup({ count: 1, title: 'x' })
    controller.update()
    moveCursor(pillAt.x, pillAt.y)
    advance(PEEK_DWELL_MS + POINTER_SAMPLE_MS * 2)
    expect(window.calls.some((c) => c.startsWith('focus'))).toBe(false)
  })
})

describe('the open panel follows the pointer', () => {
  const onPanel = { x: 700, y: 100 }
  const away = { x: 100, y: 700 }
  const openIt = () => {
    const t = setup()
    t.controller.update()
    t.controller.surfaceEvent({ type: 'click' })
    return t
  }

  test('closes as soon as the pointer has left the panel', () => {
    const { window, moveCursor, advance } = openIt()
    moveCursor(onPanel.x, onPanel.y)
    advance(POINTER_SAMPLE_MS * 4)
    expect(window.sent.at(-1)?.surface).toBe('open')
    moveCursor(away.x, away.y)
    advance(PANEL_LEAVE_GRACE_MS + POINTER_SAMPLE_MS * 2)
    expect(window.sent.at(-1)?.surface).toBe('rest')
  })

  test('a quick slip off the edge and back does not close it', () => {
    const { window, moveCursor, advance } = openIt()
    moveCursor(onPanel.x, onPanel.y)
    advance(POINTER_SAMPLE_MS * 4)
    moveCursor(away.x, away.y)
    advance(POINTER_SAMPLE_MS)
    moveCursor(onPanel.x, onPanel.y)
    advance(PANEL_LEAVE_GRACE_MS * 3)
    expect(window.sent.at(-1)?.surface).toBe('open')
  })

  test('opened by the hotkey with the pointer elsewhere, it stays until the pointer has been on it', () => {
    const { window, moveCursor, advance } = openIt()
    moveCursor(away.x, away.y)
    advance(PANEL_LEAVE_GRACE_MS * 10)
    expect(window.sent.at(-1)?.surface).toBe('open')
    moveCursor(onPanel.x, onPanel.y)
    advance(POINTER_SAMPLE_MS * 4)
    moveCursor(away.x, away.y)
    advance(PANEL_LEAVE_GRACE_MS + POINTER_SAMPLE_MS * 2)
    expect(window.sent.at(-1)?.surface).toBe('rest')
  })

  test('a pinned panel stays open when the pointer leaves', () => {
    const { controller, window, moveCursor, advance } = openIt()
    controller.surfaceEvent({ type: 'togglePin' })
    moveCursor(onPanel.x, onPanel.y)
    advance(POINTER_SAMPLE_MS * 4)
    moveCursor(away.x, away.y)
    advance(PANEL_LEAVE_GRACE_MS * 4)
    expect(window.sent.at(-1)).toMatchObject({ surface: 'open', pinned: true })
  })

  test('a draft being edited on a card is never thrown away by the pointer leaving', () => {
    const { state, window, moveCursor, advance } = openIt()
    state.approval = { phase: 'review', risky: false, editing: true }
    moveCursor(onPanel.x, onPanel.y)
    advance(POINTER_SAMPLE_MS * 4)
    moveCursor(away.x, away.y)
    advance(PANEL_LEAVE_GRACE_MS * 4)
    expect(window.sent.at(-1)?.surface).toBe('open')
  })
})

describe('the open panel', () => {
  test('a click opens it, makes the window focusable and focuses it', () => {
    const { controller, window } = setup()
    controller.update()
    controller.surfaceEvent({ type: 'click' })
    expect(window.calls.slice(-3)).toEqual(['bounds 520,432', 'focusable true', 'focus'])
    expect(window.sent.at(-1)).toMatchObject({ surface: 'open' })
  })

  test('closing makes the window unfocusable again and returns to the ear', () => {
    const { controller, window } = setup()
    controller.update()
    controller.surfaceEvent({ type: 'click' })
    controller.surfaceEvent({ type: 'escape' })
    expect(window.calls).toContain('focusable false')
    expect(window.calls.filter((c) => c.startsWith('bounds')).at(-1)).toBe('bounds 555,361')
    expect(window.sent.at(-1)?.surface).toBe('rest')
  })

  test('the hotkey opens it while awareness is off, he is awake while it is open, and closing lets him sleep again with the bar still there', () => {
    const { controller, window } = setup({ on: false })
    controller.update()
    controller.surfaceEvent({ type: 'hotkey' })
    expect(window.calls).toEqual(['bounds 555,361', 'showInactive', 'bounds 520,432', 'focusable true', 'focus'])
    expect(window.sent.at(-1)).toMatchObject({ mode: 'asleep', surface: 'open', calm: false, expression: 'auto' }) // awake while the chat is open
    controller.surfaceEvent({ type: 'hotkey' })
    expect(window.sent.at(-1)).toMatchObject({ mode: 'asleep', surface: 'rest', expression: 'sleepy' })
    expect(window.calls.slice(-2)).toEqual(['bounds 555,361', 'focusable false'])
    expect(window.calls).not.toContain('hide')
  })

  test('the hotkey raises focusInput by one each time it opens', () => {
    const { controller, window } = setup()
    controller.update()
    controller.surfaceEvent({ type: 'hotkey' })
    expect(window.sent.at(-1)?.focusInput).toBe(1)
    controller.surfaceEvent({ type: 'hotkey' })
    controller.surfaceEvent({ type: 'hotkey' })
    expect(window.sent.at(-1)?.focusInput).toBe(2)
  })

  test('blur closes it unless it is pinned', () => {
    const { controller, window } = setup()
    controller.update()
    controller.surfaceEvent({ type: 'click' })
    controller.surfaceEvent({ type: 'togglePin' })
    controller.surfaceEvent({ type: 'blur' })
    expect(window.sent.at(-1)).toMatchObject({ surface: 'open', pinned: true })
    controller.surfaceEvent({ type: 'togglePin' })
    controller.surfaceEvent({ type: 'blur' })
    expect(window.sent.at(-1)).toMatchObject({ surface: 'rest', pinned: false })
  })

  test('a new suggestion while open keeps the panel open', () => {
    const { controller, window, state } = setup()
    controller.update()
    controller.surfaceEvent({ type: 'click' })
    state.count = 1
    controller.update()
    expect(window.sent.at(-1)).toMatchObject({ surface: 'open', mode: 'pill', count: 1 })
    expect(window.calls.filter((c) => c.startsWith('bounds')).at(-1)).toBe('bounds 520,432')
  })

  test('awareness turning off while peeking keeps the peek; he is only asleep once the pointer has gone', () => {
    const { controller, window, state, moveCursor, advance } = setup()
    controller.update()
    moveCursor(840, 10)
    advance(PEEK_DWELL_MS + HOVER_SAMPLE_MS * 2)
    state.on = false
    controller.update()
    expect(window.sent.at(-1)).toMatchObject({ mode: 'asleep', surface: 'peek' })
    moveCursor(700, 400)
    advance(PEEK_GRACE_MS + HOVER_SAMPLE_MS * 3)
    expect(window.sent.at(-1)).toMatchObject({ mode: 'asleep', surface: 'rest', expression: 'sleepy' })
  })
})

describe('approvals on the notch', () => {
  test('a waiting risky approval looks careful, a safe one does not', () => {
    const risky = setup()
    risky.state.approval = { phase: 'review', risky: true, editing: false }
    risky.controller.update()
    expect(risky.window.sent.at(-1)?.expression).toBe('annoyed')
    const safe = setup()
    safe.state.approval = { phase: 'review', risky: false, editing: false }
    safe.controller.update()
    expect(safe.window.sent.at(-1)?.expression).toBe('auto')
  })

  test('a waiting approval never opens the panel by itself', () => {
    const { controller, window, state } = setup()
    controller.update()
    state.count = 1
    state.approval = { phase: 'review', risky: true, editing: false }
    controller.update()
    expect(window.sent.at(-1)).toMatchObject({ surface: 'rest', mode: 'pill', count: 1 })
    expect(window.calls.some((c) => c.startsWith('focus'))).toBe(false)
  })

  test('a finished approval looks happy for 3 seconds, then back to auto', () => {
    const { controller, window, state, advance } = setup()
    advance(10_000)
    state.approvalDoneAt = 10_000
    controller.update()
    expect(window.sent.at(-1)?.expression).toBe('happy')
    advance(3000)
    expect(window.sent.at(-1)?.expression).toBe('auto')
  })
})

describe('poking him', () => {
  test('makes him angry, then back to auto after 2.5 seconds', () => {
    const { controller, window, advance } = setup()
    advance(5000)
    controller.update()
    controller.surfaceEvent({ type: 'click' })
    controller.poke()
    expect(window.sent.at(-1)?.expression).toBe('angry')
    advance(2499)
    expect(window.sent.at(-1)?.expression).toBe('angry')
    advance(1)
    expect(window.sent.at(-1)?.expression).toBe('auto')
  })

  test('a poke while he is thinking does not interrupt the thinking', () => {
    const { controller, window, state } = setup()
    state.judging = true
    controller.update()
    controller.surfaceEvent({ type: 'click' })
    controller.poke()
    expect(window.sent.at(-1)?.expression).toBe('thinking')
  })

  test('a poke while he is only resting or peeking does nothing (only the open panel can poke him)', () => {
    const { controller, window } = setup()
    controller.update()
    controller.poke()
    expect(window.sent.at(-1)?.expression).toBe('auto')
  })

  test('a poke while paused does nothing', () => {
    const { controller, window } = setup({ paused: true })
    controller.update()
    controller.surfaceEvent({ type: 'click' })
    controller.poke()
    expect(window.sent.at(-1)?.expression).toBe('idle') // calm and neutral while paused, not angry
  })

  test('poking twice restarts the 2.5 seconds', () => {
    const { controller, window, advance } = setup()
    advance(5000)
    controller.update()
    controller.surfaceEvent({ type: 'click' })
    controller.poke()
    advance(2000)
    controller.poke()
    advance(2000)
    expect(window.sent.at(-1)?.expression).toBe('angry')
    advance(600)
    expect(window.sent.at(-1)?.expression).toBe('auto')
  })
})

describe('editing a draft', () => {
  test('a click outside does not close the panel while a draft is being edited, so typing is not lost', () => {
    const { controller, window, state } = setup()
    controller.update()
    controller.surfaceEvent({ type: 'click' })
    state.approval = { phase: 'review', risky: true, editing: true }
    controller.update()
    controller.surfaceEvent({ type: 'blur' })
    expect(window.sent.at(-1)?.surface).toBe('open')
  })

  test('once the editing is over a click outside closes it again', () => {
    const { controller, window, state } = setup()
    controller.update()
    controller.surfaceEvent({ type: 'click' })
    state.approval = { phase: 'review', risky: true, editing: false }
    controller.update()
    controller.surfaceEvent({ type: 'blur' })
    expect(window.sent.at(-1)?.surface).toBe('rest')
  })

  test('Esc and a second click on the notch still close it while editing', () => {
    const { controller, window, state } = setup()
    controller.update()
    controller.surfaceEvent({ type: 'click' })
    state.approval = { phase: 'review', risky: true, editing: true }
    controller.update()
    controller.surfaceEvent({ type: 'escape' })
    expect(window.sent.at(-1)?.surface).toBe('rest')
  })
})

describe('calm: nothing is being read yet (the first hello is pending) or he is paused', () => {
  test('a calm notch shows a fixed neutral face, and says calm to the page', () => {
    const { controller, window, state, advance } = setup({ count: 1 })
    state.calm = true
    advance(10_000) // past the "new suggestion" happy moment
    controller.update()
    expect(window.sent.at(-1)).toMatchObject({ calm: true, expression: 'idle', surface: 'rest' })
  })

  test('a calm notch does not follow the pointer at rest, but does once he is peeked at or opened', () => {
    const { controller, window, state, advance, moveCursor } = setup({ count: 1 })
    state.calm = true
    controller.update()
    moveCursor(1200, 300)
    advance(1000)
    expect(window.pointers).toHaveLength(0)
    controller.surfaceEvent({ type: 'click' })
    moveCursor(1000, 200)
    advance(POINTER_SAMPLE_MS * 2)
    expect(window.pointers.length).toBeGreaterThan(0)
  })

  test('paused is calm too', () => {
    const { controller, window } = setup({ paused: true })
    controller.update()
    expect(window.sent.at(-1)).toMatchObject({ calm: true, expression: 'idle' })
  })

  test('thinking, angry and careful still win over calm', () => {
    const { controller, window, state } = setup()
    state.calm = true
    state.judging = true
    controller.update()
    expect(window.sent.at(-1)?.expression).toBe('thinking')
    state.judging = false
    state.approval = { phase: 'review', risky: true, editing: false }
    controller.update()
    expect(window.sent.at(-1)?.expression).toBe('annoyed')
  })

  test('not calm is unchanged: alive and following the pointer', () => {
    const { controller, window, advance } = setup()
    controller.update()
    advance(POINTER_SAMPLE_MS)
    expect(window.sent.at(-1)).toMatchObject({ calm: false, expression: 'auto' })
    expect(window.pointers.length).toBeGreaterThan(0)
  })
})

describe('asleep', () => {
  test('he does not follow the pointer or count while asleep at rest', () => {
    const { controller, window, advance, moveCursor } = setup({ on: false })
    controller.update()
    moveCursor(1200, 300)
    advance(2000)
    expect(window.pointers).toHaveLength(0)
  })

  test('hovering wakes him (a normal face that follows the pointer) and moving away lets him sleep', () => {
    const { controller, window, advance, moveCursor } = setup({ on: false })
    controller.update()
    moveCursor(840, 10)
    advance(PEEK_DWELL_MS + HOVER_SAMPLE_MS * 2)
    expect(window.sent.at(-1)).toMatchObject({ mode: 'asleep', surface: 'peek', calm: false, expression: 'auto' })
    moveCursor(850, 14)
    advance(POINTER_SAMPLE_MS * 3)
    expect(window.pointers.length).toBeGreaterThan(0)
    moveCursor(700, 400)
    advance(PEEK_GRACE_MS + HOVER_SAMPLE_MS * 3)
    expect(window.sent.at(-1)).toMatchObject({ surface: 'rest', expression: 'sleepy' })
  })

  test('a poke at rest does nothing to a sleeping him', () => {
    const { controller, window } = setup({ on: false })
    controller.update()
    controller.poke()
    expect(window.sent.at(-1)?.expression).toBe('sleepy')
  })

  test('the first hello pending is not sleep: he is calm but awake-looking and counts one', () => {
    const { controller, window, state } = setup({ on: true })
    state.calm = true
    state.count = 1
    controller.update()
    expect(window.sent.at(-1)).toMatchObject({ mode: 'pill', calm: true, count: 1 })
    expect(window.sent.at(-1)?.expression).not.toBe('sleepy')
  })

  test('thinking and a waiting approval still win over sleep', () => {
    const { controller, window, state } = setup({ on: false })
    state.judging = true
    controller.update()
    expect(window.sent.at(-1)?.expression).toBe('thinking')
  })

  test('sleeping costs no pointer sampling beyond the hover check', () => {
    const { controller, pendingTimers } = setup({ on: false })
    controller.update()
    expect(pendingTimers()).toBeLessThanOrEqual(1)
  })
})
