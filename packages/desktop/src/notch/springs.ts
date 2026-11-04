/** A damped spring: every moving part of the face settles with a small overshoot. */
export interface Spring {
  readonly x: number
  readonly v: number
  readonly target: number
  readonly stiffness: number
  readonly damping: number
}

const SUB_STEPS = 3
/** A long frame gap is treated as one 30 fps frame, so a stall never explodes the motion. */
const MAX_DT = 1 / 30

export function createSpring(value: number, stiffness: number, damping: number): Spring {
  return { x: value, v: 0, target: value, stiffness, damping }
}

/** Advances a spring by `dt` seconds (semi-implicit Euler). Returns a new spring. */
export function stepSpring(spring: Spring, dt: number): Spring {
  const step = Math.min(Math.max(dt, 0), MAX_DT) / SUB_STEPS
  let { x, v } = spring
  for (let i = 0; i < SUB_STEPS; i++) {
    v += (-spring.stiffness * (x - spring.target) - spring.damping * v) * step
    x += v * step
  }
  return { ...spring, x, v }
}

/** Jumps the value (the squash on a big glance); the spring then settles back to its target. */
export function kickSpring(spring: Spring, value: number): Spring {
  return { ...spring, x: value }
}
