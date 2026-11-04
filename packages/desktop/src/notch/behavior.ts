import { AUTO_ORDER, EXPRESSIONS } from './expressions'
import type { Expression } from './view'

export type BehaviorEvent =
  /** The eyes move now. `big` means the head should squash a little. */
  | { readonly type: 'gaze'; readonly x: number; readonly y: number; readonly big: boolean }
  /** The head follows its gaze 130 ms later. */
  | { readonly type: 'head'; readonly x: number; readonly y: number; readonly roll: number }
  | { readonly type: 'blinkClose' }
  | { readonly type: 'blinkOpen' }
  | { readonly type: 'expression'; readonly name: Expression }

export interface Behavior {
  /** Everything that should happen up to `now` (seconds). Call once per frame. */
  tick(now: number): readonly BehaviorEvent[]
  /** A real state ('thinking', 'happy'...) pauses the personality cycle; 'auto' resumes it. */
  drive(name: Expression | 'auto', now: number): void
  /** Where the pointer is relative to the head, in -1..1; null when it is lost. */
  pointer(offset: { readonly dx: number; readonly dy: number } | null, now: number): void
}

export interface BehaviorDeps {
  readonly random: () => number
  readonly reducedMotion: boolean
}

const GAZE_X = 6.2
const GAZE_Y = 3.6
const HEAD_DELAY = 0.13
const BIG_JUMP = 5
const BLINK_MS = 0.095
const LONG_BLINK_MS = 0.27
const DOUBLE_BLINK_GAP = 0.26
const DOUBLE_BLINK_CHANCE = 0.16
const ANGRY_SKIP_CHANCE = 0.7
const POINTER_QUIET = 2.4
const ROLL_STEP = 0.15
const ROLL_SETTLE = 0.12
const FIRST_ROLL = 1.2
const ROLL_PATH: readonly (readonly [number, number])[] = [[5, -3], [0, -3.4], [-5.5, -2], [-5, 1.5], [0, 2.4]]

const clamp = (value: number, max: number): number => Math.min(max, Math.max(-max, value))

interface Scheduled { readonly at: number; readonly seq: number; readonly run: () => readonly BehaviorEvent[] }

export function createBehavior(deps: BehaviorDeps): Behavior {
  const rand = (a: number, b: number): number => a + deps.random() * (b - a)
  let started = false
  let current: Expression = 'idle'
  let autoOn = true
  let autoIndex = -1
  let nextAuto = 0
  let nextBlink = 0
  let nextGlance = 0
  let nextRoll = Infinity
  let rollingUntil = -Infinity
  let lastPointer = -Infinity
  let pendingPointer: { dx: number; dy: number } | undefined
  let gaze = { x: 0, y: 0 }
  let queue: readonly Scheduled[] = []
  let seq = 0

  const later = (at: number, run: Scheduled['run']): void => {
    queue = [...queue, { at, seq: seq++, run }]
  }
  const pointerActive = (now: number): boolean => now - lastPointer < POINTER_QUIET

  function start(now: number): void {
    if (started) return
    started = true
    nextAuto = now
    nextBlink = now + 2
    nextGlance = now + 1.5
  }

  function aim(x: number, y: number, now: number): BehaviorEvent {
    const e = EXPRESSIONS[current]
    const gx = clamp(x + e.gazeBiasX, GAZE_X)
    const gy = clamp(y + e.gazeBiasY, GAZE_Y)
    const big = Math.abs(gx - gaze.x) + Math.abs(gy - gaze.y) > BIG_JUMP
    gaze = { x: gx, y: gy }
    later(now + HEAD_DELAY, () => [{ type: 'head', x: gx * 0.42, y: e.headY + gy * 0.35, roll: e.headRoll + gx * 0.95 }])
    return { type: 'gaze', x: gx, y: gy, big }
  }

  function setExpression(name: Expression, now: number): readonly BehaviorEvent[] {
    current = name
    if (name === 'annoyed') nextRoll = now + FIRST_ROLL
    const events: BehaviorEvent[] = [{ type: 'expression', name }]
    // calm (reduced motion) keeps the expression's resting pose too: the page snaps it in, nothing glides
    if (deps.reducedMotion || !pointerActive(now)) events.push(aim(0, 0, now))
    return events
  }

  function blink(now: number, long: boolean): readonly BehaviorEvent[] {
    later(now + (long ? LONG_BLINK_MS : BLINK_MS), () => [{ type: 'blinkOpen' }])
    return [{ type: 'blinkClose' }]
  }

  function blinks(now: number): readonly BehaviorEvent[] {
    if (now < nextBlink) return []
    const long = current === 'annoyed'
    const skip = current === 'happy' || current === 'sleepy' || (current === 'angry' && deps.random() < ANGRY_SKIP_CHANCE)
    const events = skip ? [] : blink(now, long)
    if (!skip && !long && deps.random() < DOUBLE_BLINK_CHANCE) {
      later(now + DOUBLE_BLINK_GAP, () => blink(now + DOUBLE_BLINK_GAP, false))
    }
    nextBlink = now + (current === 'thinking' ? rand(3.5, 8) : long ? rand(3, 6.5) : rand(1.4, 5.2))
    return events
  }

  function glances(now: number): readonly BehaviorEvent[] {
    if (deps.reducedMotion || current === 'sleepy') return [] // asleep he looks at nothing
    if (pendingPointer) {
      const { dx, dy } = pendingPointer
      pendingPointer = undefined
      return [aim(clamp(dx, 1) * GAZE_X, clamp(dy, 1) * GAZE_Y, now)]
    }
    // an eye-roll plays through: no wandering glance may cut into it
    if (pointerActive(now) || now < nextGlance || now < rollingUntil) return []
    const roll = deps.random()
    const amp = EXPRESSIONS[current].gazeAmplitude
    const [rx, ry] = roll < 0.55 ? [2.4, 1.4] : roll < 0.85 ? [5, 2.6] : [6.2, 3.6]
    const event = aim((deps.random() * 2 - 1) * rx * amp, (deps.random() * 2 - 1) * ry * amp, now)
    nextGlance = now + (roll > 0.85 ? rand(1.6, 3) : rand(0.9, 3.8))
    return [event]
  }

  function eyeRoll(now: number): readonly BehaviorEvent[] {
    if (deps.reducedMotion || current !== 'annoyed' || now < nextRoll) return []
    nextRoll = now + rand(6, 11)
    ROLL_PATH.forEach(([x, y], i) => {
      if (i > 0) later(now + i * ROLL_STEP, () => (current === 'annoyed' ? [aim(x, y, now + i * ROLL_STEP)] : []))
    })
    const back = now + ROLL_PATH.length * ROLL_STEP + ROLL_SETTLE
    rollingUntil = back + 1e-6
    later(back, () => (current === 'annoyed' ? [aim(0, 0, back)] : []))
    const [x0, y0] = ROLL_PATH[0]!
    return [aim(x0, y0, now)]
  }

  function cycle(now: number): readonly BehaviorEvent[] {
    if (deps.reducedMotion || !autoOn || now < nextAuto) return []
    autoIndex = (autoIndex + 1) % AUTO_ORDER.length
    const name = AUTO_ORDER[autoIndex]!
    nextAuto = now + (name === 'idle' ? rand(2.5, 4) : rand(4.2, 6.5))
    return setExpression(name, now)
  }

  function due(now: number): readonly BehaviorEvent[] {
    const ready = queue.filter((item) => item.at <= now + 1e-9).sort((a, b) => a.at - b.at || a.seq - b.seq)
    if (ready.length === 0) return []
    queue = queue.filter((item) => !ready.includes(item))
    return ready.flatMap((item) => item.run())
  }

  return {
    tick(now) {
      start(now)
      return [...due(now), ...cycle(now), ...blinks(now), ...glances(now), ...eyeRoll(now)]
    },

    drive(name, now) {
      start(now)
      if (name === 'auto') {
        autoOn = true
        nextAuto = now
        return
      }
      autoOn = false
      if (name !== current || !started) later(now, () => setExpression(name, now))
      else later(now, () => [{ type: 'expression', name }])
    },

    pointer(offset, now) {
      start(now)
      if (offset === null) return
      lastPointer = now
      pendingPointer = offset
    },
  }
}
