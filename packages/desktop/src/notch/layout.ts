import type { Cutout, NotchMode } from './view'

export interface Rect {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

/** The camera cutout, in points from the display's left edge. It has no pixels. */
export interface Notch {
  readonly left: number
  readonly width: number
  readonly height: number
}

export interface DisplayGeometry {
  readonly bounds: Rect
  readonly workArea: Rect
  readonly notch: Notch | null
}

/** Visible black ear right of the notch that holds the ember. */
export const EAR_WIDTH = 26
/** The window starts this far inside the cutout so the ear looks attached to the notch. */
export const EAR_OVERLAP = 12
/** Visible black on each side of the notch in pill mode. */
export const WING_WIDTH = 75
export const OFF_NOTCH_EMBER = { width: 28, inset: 4 } as const
export const OFF_NOTCH_PILL_WIDTH = 220
const FALLBACK_MENU_BAR = 24

export interface NotchLayout {
  readonly rect: Rect
  readonly cutout: Cutout | null
}

const menuBarHeight = (display: DisplayGeometry): number => {
  const height = display.workArea.y - display.bounds.y
  return height > 0 ? height : FALLBACK_MENU_BAR
}

/** Keeps a rect inside the display and on whole points. */
function clampRect(rect: Rect, bounds: Rect): Rect {
  const width = Math.min(Math.round(rect.width), bounds.width)
  const x = Math.min(Math.max(Math.round(rect.x), bounds.x), bounds.x + bounds.width - width)
  return { x, y: Math.round(rect.y), width, height: Math.round(rect.height) }
}

function notchedLayout(mode: Exclude<NotchMode, 'hidden'>, display: DisplayGeometry, notch: Notch): NotchLayout {
  const left = Math.round(notch.left)
  const width = Math.round(notch.width)
  const height = Math.round(notch.height)
  const { bounds } = display
  if (mode === 'pill') {
    const rect = clampRect({ x: bounds.x + left - WING_WIDTH, y: bounds.y, width: width + 2 * WING_WIDTH, height }, bounds)
    return { rect, cutout: { left: bounds.x + left - rect.x, width, height } }
  }
  const rect = clampRect({ x: bounds.x + left + width - EAR_OVERLAP, y: bounds.y, width: EAR_OVERLAP + EAR_WIDTH, height }, bounds)
  return { rect, cutout: { left: 0, width: EAR_OVERLAP, height } }
}

function plainLayout(mode: Exclude<NotchMode, 'hidden'>, display: DisplayGeometry): NotchLayout {
  const { bounds } = display
  const bar = menuBarHeight(display)
  const centre = bounds.x + bounds.width / 2
  if (mode === 'pill') {
    const rect = clampRect({ x: centre - OFF_NOTCH_PILL_WIDTH / 2, y: bounds.y, width: OFF_NOTCH_PILL_WIDTH, height: bar }, bounds)
    return { rect, cutout: null }
  }
  const { width, inset } = OFF_NOTCH_EMBER
  const rect = clampRect({ x: centre - width / 2, y: bounds.y + inset, width, height: bar - 2 * inset }, bounds)
  return { rect, cutout: null }
}

/** Where the notch window goes for a mode. Nothing is ever placed over the camera cutout. */
export function computeNotchLayout(mode: Exclude<NotchMode, 'hidden'>, display: DisplayGeometry): NotchLayout {
  return display.notch ? notchedLayout(mode, display, display.notch) : plainLayout(mode, display)
}

/** Matches the head size and position on the notch page (renderer/notch.ts). */
const OFF_NOTCH_HEAD_LEFT = 8
const HEAD_WIDTH = (25 * 144) / 82

/** Where Ultron's head is on screen, so the pointer can be measured from it. */
export function headCentre(layout: NotchLayout): { readonly x: number; readonly y: number } {
  const { rect, cutout } = layout
  const x = cutout ? rect.x + cutout.left / 2 : rect.x + OFF_NOTCH_HEAD_LEFT + HEAD_WIDTH / 2
  return { x, y: rect.y + rect.height / 2 }
}

