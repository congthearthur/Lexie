import type { DisplayGeometry, Notch, Rect } from './layout'

/** Used when macOS could not tell us the notch: a little wider than any real MacBook notch, centred. */
export const FALLBACK_NOTCH_WIDTH = 185
const FALLBACK_MENU_BAR = 24

export interface DisplayLike {
  readonly id: number
  readonly internal: boolean
  readonly bounds: Rect
  readonly workArea: Rect
}

/**
 * Geometry for a display. `known` is the last successful read from macOS, or undefined when it
 * failed. "Unknown" is not "no notch": the built-in screen then gets a safe fallback, so nothing is
 * ever drawn on the camera where it could not be seen.
 */
export function geometryFor(display: DisplayLike, known: ReadonlyMap<number, Notch | undefined> | undefined): DisplayGeometry {
  const base = { bounds: display.bounds, workArea: display.workArea }
  if (known?.has(display.id)) return { ...base, notch: known.get(display.id) ?? null }
  if (!display.internal) return { ...base, notch: null }
  const menuBar = display.workArea.y - display.bounds.y
  return {
    ...base,
    notch: {
      left: Math.round((display.bounds.width - FALLBACK_NOTCH_WIDTH) / 2),
      width: FALLBACK_NOTCH_WIDTH,
      height: menuBar > 0 ? menuBar : FALLBACK_MENU_BAR,
    },
  }
}
