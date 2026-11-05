import type { Rect } from './layout'

/** How long the window takes to grow into the panel or shrink back. */
export const BOUNDS_ANIMATION_MS = 450
/** Shrinking back is quicker: it should feel like letting go, not like waiting. */
export const BOUNDS_CLOSE_MS = 340
/** One frame, about 60 per second. */
export const BOUNDS_FRAME_MS = 16

export interface BoundsAnimatorDeps {
  readonly setBounds: (rect: Rect) => void
  readonly now: () => number
  readonly reducedMotion: () => boolean
  readonly setTimer: (fn: () => void, ms: number) => unknown
  readonly clearTimer: (handle: unknown) => void
}

export interface BoundsAnimator {
  /** The first placement and reduced motion are immediate; every other move glides. */
  moveTo(target: Rect): void
  stop(): void
}

/** Gentle at both ends, so neither opening nor closing starts or stops with a jolt. */
const easeInOutCubic = (t: number): number => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2)
/** Growing overshoots by this share of the distance once, near the end, and settles back. */
const OVERSHOOT = 0.045
const BOUNCE_FROM = 0.65
const bounce = (t: number): number => OVERSHOOT * Math.sin(Math.PI * Math.min(Math.max((t - BOUNCE_FROM) / (1 - BOUNCE_FROM), 0), 1))
const lerp = (a: number, b: number, t: number): number => Math.round(a + (b - a) * t)
/** A move to another screen is a jump, never a slide across the desk. */
const SAME_SCREEN_CENTRE_PX = 60
const area = (r: Rect): number => r.width * r.height
const centre = (r: Rect): number => r.x + r.width / 2
const same = (a: Rect, b: Rect): boolean => a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height

/** Moves the notch window from where it is to where the layout says, so opening and closing glide instead of jumping. */
export function createBoundsAnimator(deps: BoundsAnimatorDeps): BoundsAnimator {
  let current: Rect | undefined
  let target: Rect | undefined
  let timer: unknown

  function stop(): void {
    if (timer !== undefined) deps.clearTimer(timer)
    timer = undefined
  }

  function place(rect: Rect): void {
    current = rect
    deps.setBounds(rect)
  }

  function glide(from: Rect, to: Rect): void {
    const startedAt = deps.now()
    const growing = area(to) >= area(from)
    const duration = growing ? BOUNDS_ANIMATION_MS : BOUNDS_CLOSE_MS
    const frame = (): void => {
      const t = Math.min((deps.now() - startedAt) / duration, 1)
      if (t >= 1) {
        timer = undefined
        place(to)
        return
      }
      const k = easeInOutCubic(t) + (growing ? bounce(t) : 0)
      place({ x: lerp(from.x, to.x, k), y: lerp(from.y, to.y, k), width: lerp(from.width, to.width, k), height: lerp(from.height, to.height, k) })
      timer = deps.setTimer(frame, BOUNDS_FRAME_MS)
    }
    frame()
  }

  return {
    moveTo(next) {
      if (target && same(target, next)) return
      target = next
      stop()
      if (!current || deps.reducedMotion() || Math.abs(centre(current) - centre(next)) > SAME_SCREEN_CENTRE_PX) return place(next)
      glide(current, next)
    },
    stop,
  }
}
