import { describe, expect, test } from 'vitest'
import { BOUNDS_ANIMATION_MS, BOUNDS_CLOSE_MS, BOUNDS_FRAME_MS, createBoundsAnimator } from '../src/notch/boundsAnimator'
import type { Rect } from '../src/notch/layout'

const rest: Rect = { x: 555, y: 0, width: 361, height: 32 }
const panel: Rect = { x: 520, y: 0, width: 432, height: 470 }

function setup(reduced = false) {
  let clock = 0
  const frames: Rect[] = []
  const timers = new Map<number, { at: number; fn: () => void }>()
  let nextId = 1
  const animator = createBoundsAnimator({
    setBounds: (rect) => frames.push(rect),
    now: () => clock,
    reducedMotion: () => reduced,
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
  return { animator, frames, advance, pending: () => timers.size }
}

describe('the notch window grows and shrinks smoothly', () => {
  test('the first placement is immediate', () => {
    const { animator, frames } = setup()
    animator.moveTo(rest)
    expect(frames).toEqual([rest])
  })

  test('a later move passes through in-between sizes and lands exactly on the target', () => {
    const { animator, frames, advance } = setup()
    animator.moveTo(rest)
    animator.moveTo(panel)
    advance(BOUNDS_ANIMATION_MS + BOUNDS_FRAME_MS * 2)
    expect(frames.length).toBeGreaterThan(5)
    const heights = frames.map((f) => f.height)
    expect(heights.some((h) => h > rest.height && h < panel.height)).toBe(true)
    const peak = heights.indexOf(Math.max(...heights))
    expect(heights.slice(0, peak + 1)).toEqual([...heights.slice(0, peak + 1)].sort((a, b) => a - b))
    expect(frames.at(-1)).toEqual(panel)
  })

  test('it eases in and out: gentle at the start, quicker in the middle, gentle at the end', () => {
    const { animator, frames, advance } = setup()
    animator.moveTo(rest)
    animator.moveTo(panel)
    advance(BOUNDS_ANIMATION_MS)
    const distance = panel.height - rest.height
    const grown = frames.map((f) => (f.height - rest.height) / distance)
    expect(grown[0]).toBeLessThan(0.02)
    expect(grown[Math.floor(grown.length / 2)]).toBeGreaterThan(0.4)
    expect(grown[Math.floor(grown.length / 2)]).toBeLessThan(0.6)
    const lastStep = grown.at(-1)! - grown.at(-3)!
    expect(lastStep).toBeLessThan(0.05)
  })

  test('a new target mid-way starts from where the window is now, never from the old target', () => {
    const { animator, frames, advance } = setup()
    animator.moveTo(rest)
    animator.moveTo(panel)
    advance(BOUNDS_ANIMATION_MS / 2)
    const midway = frames.at(-1)!
    animator.moveTo(rest)
    advance(BOUNDS_FRAME_MS)
    const next = frames.at(-1)!
    expect(next.height).toBeLessThanOrEqual(midway.height)
    expect(next.height).toBeGreaterThan(rest.height)
    advance(BOUNDS_ANIMATION_MS * 2)
    expect(frames.at(-1)).toEqual(rest)
  })

  test('opening overshoots a little and settles back; closing never dips below the resting size', () => {
    const { animator, frames, advance } = setup()
    animator.moveTo(rest)
    animator.moveTo(panel)
    advance(BOUNDS_ANIMATION_MS + BOUNDS_FRAME_MS * 2)
    const overshoot = Math.max(...frames.map((f) => f.height)) - panel.height
    expect(overshoot).toBeGreaterThan(5)
    expect(overshoot).toBeLessThan(panel.height * 0.08)
    expect(frames.at(-1)).toEqual(panel)
    const opened = frames.length
    animator.moveTo(rest)
    advance(BOUNDS_CLOSE_MS + BOUNDS_FRAME_MS * 2)
    expect(Math.min(...frames.slice(opened).map((f) => f.height))).toBeGreaterThanOrEqual(rest.height)
    expect(frames.at(-1)).toEqual(rest)
  })

  test('shrinking back is quicker than growing', () => {
    const { animator, frames, advance } = setup()
    animator.moveTo(panel)
    animator.moveTo(rest)
    advance(BOUNDS_CLOSE_MS + BOUNDS_FRAME_MS)
    expect(frames.at(-1)).toEqual(rest)
    expect(BOUNDS_CLOSE_MS).toBeLessThan(BOUNDS_ANIMATION_MS)
  })

  test('the same target again does nothing', () => {
    const { animator, frames } = setup()
    animator.moveTo(rest)
    animator.moveTo(rest)
    expect(frames).toHaveLength(1)
  })

  test('moving to another screen jumps', () => {
    const { animator, frames } = setup()
    animator.moveTo(rest)
    animator.moveTo({ ...rest, x: rest.x + 1470 })
    expect(frames).toHaveLength(2)
    expect(frames[1]!.x).toBe(rest.x + 1470)
  })

  test('reduced motion jumps straight there', () => {
    const { animator, frames, pending } = setup(true)
    animator.moveTo(rest)
    animator.moveTo(panel)
    expect(frames).toEqual([rest, panel])
    expect(pending()).toBe(0)
  })

  test('stop cancels the frames in flight', () => {
    const { animator, advance, pending } = setup()
    animator.moveTo(rest)
    animator.moveTo(panel)
    animator.stop()
    expect(pending()).toBe(0)
    advance(BOUNDS_ANIMATION_MS)
  })
})
