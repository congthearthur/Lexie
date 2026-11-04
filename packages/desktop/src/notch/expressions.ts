import type { Expression } from './view'

/** What each part of the face aims for in an expression. Values come from the approved mockup. */
export interface ExpressionTargets {
  readonly openL: number
  readonly openR: number
  readonly tiltL: number
  readonly tiltR: number
  readonly eyeScale: number
  readonly slantL: number
  readonly slantR: number
  readonly browYL: number
  readonly browYR: number
  readonly happy: number
  readonly rings: number
  readonly shake: number
  readonly glow: number
  readonly headScale: number
  readonly headRoll: number
  readonly headY: number
  readonly gazeBiasX: number
  readonly gazeBiasY: number
  readonly gazeAmplitude: number
  readonly color: readonly [number, number, number]
}

export const EXPRESSIONS: Readonly<Record<Expression, ExpressionTargets>> = {
  idle: {
    openL: 1, openR: 1, tiltL: 0, tiltR: 0, eyeScale: 1, slantL: 4, slantR: 4, browYL: 0, browYR: 0,
    happy: 0, rings: 0, shake: 0, glow: 1, headScale: 1, headRoll: 0, headY: 0,
    gazeBiasX: 0, gazeBiasY: 0, gazeAmplitude: 1, color: [255, 90, 90],
  },
  annoyed: {
    openL: 0.5, openR: 0.5, tiltL: -3, tiltR: -3, eyeScale: 0.95, slantL: -3, slantR: -3, browYL: 1.6, browYR: 1.6,
    happy: 0, rings: 0, shake: 0, glow: 0.7, headScale: 0.98, headRoll: -3, headY: 1.5,
    gazeBiasX: 0, gazeBiasY: 0.8, gazeAmplitude: 0.5, color: [255, 128, 72],
  },
  angry: {
    openL: 0.78, openR: 0.78, tiltL: 13, tiltR: 13, eyeScale: 1.06, slantL: 26, slantR: 26, browYL: 2.2, browYR: 2.2,
    happy: 0, rings: 0, shake: 1, glow: 2, headScale: 1.05, headRoll: 0, headY: 1.2,
    gazeBiasX: 0, gazeBiasY: 0, gazeAmplitude: 0.1, color: [255, 40, 25],
  },
  happy: {
    openL: 1, openR: 1, tiltL: 0, tiltR: 0, eyeScale: 1, slantL: -5, slantR: -5, browYL: -2.5, browYR: -2.5,
    happy: 1, rings: 0, shake: 0, glow: 1.3, headScale: 1.02, headRoll: 0, headY: -1,
    gazeBiasX: 0, gazeBiasY: -0.5, gazeAmplitude: 0.5, color: [255, 150, 122],
  },
  // "nodding off" (owner's pick): heavy half-lids, a drooping tilted head, dim and quiet. Only ever driven, never in the cycle.
  sleepy: {
    openL: 0.3, openR: 0.3, tiltL: 0, tiltR: 0, eyeScale: 0.96, slantL: 0, slantR: 0, browYL: 1.6, browYR: 1.6,
    happy: 0, rings: 0, shake: 0, glow: 0.35, headScale: 0.98, headRoll: -6, headY: 3,
    gazeBiasX: 0, gazeBiasY: 0.8, gazeAmplitude: 0, color: [150, 55, 50],
  },
  thinking: {
    openL: 0.88, openR: 0.58, tiltL: 0, tiltR: 0, eyeScale: 1, slantL: 10, slantR: -8, browYL: 1.2, browYR: -3.8,
    happy: 0, rings: 1, shake: 0, glow: 1.15, headScale: 1, headRoll: 7, headY: -0.5,
    gazeBiasX: 4, gazeBiasY: -3, gazeAmplitude: 0.6, color: [255, 176, 88],
  },
}

/** The personality cycle when nothing real is happening (owner decision: never thinking or angry). */
export const AUTO_ORDER: readonly Expression[] = ['idle', 'happy', 'idle', 'annoyed']
