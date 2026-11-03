export interface Rect {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

export interface Size {
  readonly width: number
  readonly height: number
}

/**
 * Places the overlay at the top-centre of a display's work area.
 * The overlay shrinks to the display width if the display is narrower.
 */
export function computeOverlayBounds(
  workArea: Rect,
  size: Size,
  topMargin: number,
): Rect {
  const width = Math.min(size.width, workArea.width)
  return {
    x: workArea.x + Math.round((workArea.width - width) / 2),
    y: workArea.y + topMargin,
    width,
    height: size.height,
  }
}

export const OVERLAY_MIN_HEIGHT = 196
export const OVERLAY_MAX_HEIGHT = 720

/** Keeps a renderer-requested height within what the overlay may occupy. */
export function clampOverlayHeight(requested: number): number {
  if (!Number.isFinite(requested)) return OVERLAY_MIN_HEIGHT
  return Math.min(OVERLAY_MAX_HEIGHT, Math.max(OVERLAY_MIN_HEIGHT, Math.round(requested)))
}
