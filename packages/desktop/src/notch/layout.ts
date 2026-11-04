import type { Cutout, NotchMode, Surface } from './view'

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
/** The black flares this far into the top edge of the screen, with an inward curve, like the real notch. */
export const SHOULDER = 16
/** The peek is the pill with this much more wing on each side. */
export const PEEK_EXTRA_WING = 25
export const PEEK_HEIGHT = 58
/** Off the notch, the peek reaches this far below the menu bar. */
const OFF_NOTCH_PEEK_DROP = 26
export const PANEL_SIZE = { width: 400, height: 470 } as const
/** Where the head sits from the top of the open panel (matches the panel page). */
const PANEL_HEAD_Y = 34

export interface NotchLayout {
  readonly surface: Surface
  /** Includes the shoulders. */
  readonly rect: Rect
  readonly cutout: Cutout | null
  readonly shoulders: { readonly left: boolean; readonly right: boolean }
}

type Shown = Exclude<NotchMode, 'hidden'>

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

/** Adds a shoulder to each side that has one and keeps the rect inside the display. */
function withShoulders(
  visible: Rect,
  shoulders: NotchLayout['shoulders'],
  bounds: Rect,
): { readonly rect: Rect; readonly leftInset: number } {
  const left = shoulders.left ? SHOULDER : 0
  const right = shoulders.right ? SHOULDER : 0
  const rect = clampRect({ ...visible, x: visible.x - left, width: visible.width + left + right }, bounds)
  return { rect, leftInset: left }
}

function notchedLayout(mode: Shown, surface: Surface, display: DisplayGeometry, notch: Notch): NotchLayout {
  const left = Math.round(notch.left)
  const width = Math.round(notch.width)
  const height = Math.round(notch.height)
  const { bounds } = display
  const edge = { y: bounds.y }
  if (surface === 'open') {
    const shoulders = { left: true, right: true }
    const visible = { x: bounds.x + Math.round(left + width / 2 - PANEL_SIZE.width / 2), ...edge, ...PANEL_SIZE }
    const { rect } = withShoulders(visible, shoulders, bounds)
    return { surface, rect, cutout: { left: bounds.x + left - rect.x, width, height }, shoulders }
  }
  if (surface === 'peek' || mode === 'pill') {
    const wing = surface === 'peek' ? WING_WIDTH + PEEK_EXTRA_WING : WING_WIDTH
    const shoulders = { left: true, right: true }
    const visible = { x: bounds.x + left - wing, ...edge, width: width + 2 * wing, height: surface === 'peek' ? PEEK_HEIGHT : height }
    const { rect } = withShoulders(visible, shoulders, bounds)
    return { surface, rect, cutout: { left: bounds.x + left - rect.x, width, height }, shoulders }
  }
  const shoulders = { left: false, right: true }
  const visible = { x: bounds.x + left + width - EAR_OVERLAP, ...edge, width: EAR_OVERLAP + EAR_WIDTH, height }
  const { rect } = withShoulders(visible, shoulders, bounds)
  return { surface, rect, cutout: { left: 0, width: EAR_OVERLAP, height }, shoulders }
}

function plainLayout(mode: Shown, surface: Surface, display: DisplayGeometry): NotchLayout {
  const { bounds } = display
  const bar = menuBarHeight(display)
  const centre = bounds.x + bounds.width / 2
  const hung = surface !== 'rest'
  const shoulders = { left: hung, right: hung }
  if (hung) {
    const width = surface === 'open' ? PANEL_SIZE.width : OFF_NOTCH_PILL_WIDTH + 2 * PEEK_EXTRA_WING
    const height = surface === 'open' ? PANEL_SIZE.height : bar + OFF_NOTCH_PEEK_DROP
    const { rect } = withShoulders({ x: centre - width / 2, y: bounds.y, width, height }, shoulders, bounds)
    return { surface, rect, cutout: null, shoulders }
  }
  if (mode === 'pill') {
    const rect = clampRect({ x: centre - OFF_NOTCH_PILL_WIDTH / 2, y: bounds.y, width: OFF_NOTCH_PILL_WIDTH, height: bar }, bounds)
    return { surface, rect, cutout: null, shoulders }
  }
  const { width, inset } = OFF_NOTCH_EMBER
  const rect = clampRect({ x: centre - width / 2, y: bounds.y + inset, width, height: bar - 2 * inset }, bounds)
  return { surface, rect, cutout: null, shoulders }
}

/** Where the notch window goes for a mode and surface. Nothing is ever placed over the camera cutout. */
export function computeNotchLayout(mode: Shown, display: DisplayGeometry, surface: Surface = 'rest'): NotchLayout {
  return display.notch ? notchedLayout(mode, surface, display, display.notch) : plainLayout(mode, surface, display)
}

/** Matches the head size and position on the notch page (renderer/notch.ts). */
const OFF_NOTCH_HEAD_LEFT = 8
const HEAD_WIDTH = (25 * 144) / 82

/** Where Ultron's head is on screen, so the pointer can be measured from it. */
export function headCentre(layout: NotchLayout): { readonly x: number; readonly y: number } {
  const { rect, cutout, surface, shoulders } = layout
  if (surface === 'open') return { x: rect.x + rect.width / 2, y: rect.y + PANEL_HEAD_Y }
  const inset = shoulders.left ? SHOULDER : 0
  const x = cutout ? rect.x + (inset + cutout.left) / 2 : rect.x + inset + OFF_NOTCH_HEAD_LEFT + HEAD_WIDTH / 2
  return { x, y: rect.y + (surface === 'peek' ? PEEK_HEIGHT : rect.height) / 2 }
}

