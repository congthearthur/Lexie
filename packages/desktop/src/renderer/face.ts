import { createBehavior, type BehaviorEvent } from '../notch/behavior'
import { EXPRESSIONS } from '../notch/expressions'
import { createSpring, kickSpring, stepSpring, type Spring } from '../notch/springs'
import type { Expression } from '../notch/view'
import { buildHead, drawHead, type Pose } from './faceDraw'

export interface Face {
  drive(name: Expression | 'auto'): void
  pointer(offset: { readonly dx: number; readonly dy: number } | null): void
  start(): void
  stop(): void
  isRunning(): boolean
  /** Follows a live change of the system's reduce-motion setting. */
  setReducedMotion(reduced: boolean): void
}

export interface FaceOptions {
  readonly reducedMotion: boolean
  readonly random?: () => number
  /** Milliseconds, like performance.now. */
  readonly now?: () => number
  readonly raf?: (cb: FrameRequestCallback) => number
  readonly caf?: (id: number) => void
  /** Shrinks the thinking rings' orbit at small sizes; 1 = the full mockup size. */
  readonly ringScale?: number
}

const FRAME_S = 1 / 30
/** Under reduced motion the behaviour is checked this often, and frames run only while a blink plays. */
const REDUCED_TICK_MS = 250
const BLINK_FRAMES_S = 0.4

// [initial, stiffness, damping], from the mockup
const SPRINGS: Readonly<Record<string, readonly [number, number, number]>> = {
  gx: [0, 520, 30], gy: [0, 520, 30], hx: [0, 70, 11], hy: [0, 70, 11], hr: [0, 60, 10],
  headScale: [1, 120, 14], sx: [1, 260, 18], sy: [1, 260, 18], openL: [1, 900, 48], openR: [1, 900, 48],
  tiltL: [0, 260, 22], tiltR: [0, 260, 22], eyeScale: [1, 260, 20], slantL: [4, 220, 20], slantR: [4, 220, 20],
  browYL: [0, 300, 24], browYR: [0, 300, 24], happy: [0, 200, 18], rings: [0, 60, 10], shake: [0, 120, 14],
  cr: [255, 90, 14], cg: [90, 90, 14], cb: [90, 90, 14], glow: [1, 90, 14],
}
const EXPRESSION_KEYS = ['openL', 'openR', 'tiltL', 'tiltR', 'eyeScale', 'slantL', 'slantR', 'browYL', 'browYR', 'happy', 'rings', 'shake', 'glow', 'headScale'] as const

export function createFace(svg: SVGSVGElement, options: FaceOptions): Face {
  const now = options.now ?? (() => performance.now())
  const raf = options.raf ?? ((cb) => requestAnimationFrame(cb))
  const caf = options.caf ?? ((id) => cancelAnimationFrame(id))
  const parts = buildHead(svg, options.ringScale ?? 1)
  const random = options.random ?? Math.random
  let reduced = options.reducedMotion
  let behavior = createBehavior({ random, reducedMotion: reduced })
  let driven: Expression | 'auto' = 'auto'
  let springs: Record<string, Spring> = Object.fromEntries(Object.entries(SPRINGS).map(([k, [v, s, d]]) => [k, createSpring(v, s, d)]))
  let expression: Expression = 'idle'
  let running = false
  let frame: number | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let lastDraw = -Infinity
  let blinkFramesUntil = -Infinity

  const seconds = (): number => now() / 1000
  const aim = (key: string, target: number): void => {
    springs = { ...springs, [key]: { ...springs[key]!, target } }
  }
  const snapAll = (): void => {
    springs = Object.fromEntries(Object.entries(springs).map(([k, s]) => [k, { ...s, x: s.target, v: 0 }]))
  }
  const pose = (): Pose => Object.fromEntries(Object.entries(springs).map(([k, s]) => [k, s.x]))

  function applyExpression(name: Expression): void {
    expression = name
    const e = EXPRESSIONS[name]
    for (const key of EXPRESSION_KEYS) aim(key, e[key])
    aim('cr', e.color[0])
    aim('cg', e.color[1])
    aim('cb', e.color[2])
  }

  function apply(event: BehaviorEvent): void {
    switch (event.type) {
      case 'gaze':
        aim('gx', event.x)
        aim('gy', event.y)
        if (event.big) springs = { ...springs, sx: kickSpring(springs.sx!, 1.045), sy: kickSpring(springs.sy!, 0.965) }
        if (reduced) snapAll() // the resting pose of an expression is set at once, never glided to
        return
      case 'head':
        aim('hx', event.x)
        aim('hy', event.y)
        aim('hr', event.roll)
        if (reduced) snapAll()
        return
      case 'blinkClose':
        aim('openL', 0)
        aim('openR', 0)
        aim('sy', 0.96)
        blinkFramesUntil = seconds() + BLINK_FRAMES_S
        return
      case 'blinkOpen':
        aim('openL', EXPRESSIONS[expression].openL)
        aim('openR', EXPRESSIONS[expression].openR)
        aim('sy', 1)
        return
      case 'expression':
        applyExpression(event.name)
        if (reduced) snapAll() // no gliding between expressions
    }
  }

  /** Under reduced motion the head neither breathes nor trembles: it only changes when something happens. */
  const draw = (t: number): void => drawHead(parts, pose(), t, reduced)

  function step(t: number, dt: number): void {
    for (const event of behavior.tick(t)) apply(event)
    springs = Object.fromEntries(Object.entries(springs).map(([k, s]) => [k, stepSpring(s, dt)]))
    draw(t)
  }

  /** Continuous animation, at most 30 frames a second. */
  function onFrame(): void {
    if (!running) return
    const t = seconds()
    if (t - lastDraw >= FRAME_S - 0.002) {
      step(t, Math.min(FRAME_S, t - lastDraw))
      lastDraw = t
    }
    if (!reduced || t < blinkFramesUntil) {
      frame = raf(onFrame)
      return
    }
    frame = undefined
    snapAll() // the blink is over: settle exactly, then stay still
    draw(t)
  }

  /** Reduced motion: a slow check for blinks; frames only while one plays. */
  function onReducedTick(): void {
    if (!running) return
    const t = seconds()
    const events = behavior.tick(t)
    for (const event of events) apply(event)
    if (t < blinkFramesUntil && frame === undefined) {
      lastDraw = t - FRAME_S
      frame = raf(onFrame)
    } else if (frame === undefined && events.length > 0) draw(t) // only when something changed
    timer = setTimeout(onReducedTick, REDUCED_TICK_MS)
  }

  applyExpression('idle')
  snapAll()
  draw(0)

  function begin(): void {
    lastDraw = seconds() - FRAME_S
    if (reduced) onReducedTick()
    else frame = raf(onFrame)
  }

  function halt(): void {
    if (frame !== undefined) caf(frame)
    if (timer !== undefined) clearTimeout(timer)
    frame = undefined
    timer = undefined
  }

  return {
    drive(name) {
      driven = name
      behavior.drive(name, seconds())
    },
    pointer(offset) {
      behavior.pointer(offset, seconds())
    },
    start() {
      if (running) return
      running = true
      begin()
    },
    stop() {
      running = false
      halt()
    },
    isRunning: () => running,
    setReducedMotion(next) {
      if (next === reduced) return
      halt()
      reduced = next
      behavior = createBehavior({ random, reducedMotion: reduced })
      behavior.drive(driven, seconds())
      if (reduced) snapAll()
      if (running) begin()
    },
  }
}
