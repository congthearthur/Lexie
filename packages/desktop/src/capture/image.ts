import type { ContentPart } from '@ultron/core'

export interface ScreenImage {
  readonly mediaType: 'image/png' | 'image/jpeg'
  readonly dataBase64: string
}

export interface PixelSize {
  readonly width: number
  readonly height: number
}

/** Scales down (never up) so the long edge is at most `maxEdge`, keeping the ratio. */
export function fitWithin(width: number, height: number, maxEdge: number): PixelSize {
  if (!(width > 0) || !(height > 0) || !Number.isFinite(width) || !Number.isFinite(height)) {
    throw new RangeError('Image size must be positive and finite')
  }
  const scale = Math.min(1, maxEdge / Math.max(width, height))
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  }
}

/** The screenshot goes before the question, as Claude's vision guidance recommends. */
export function buildUserContent(
  text: string,
  screenshot: ScreenImage | undefined,
): string | readonly ContentPart[] {
  if (screenshot === undefined) return text
  return [
    { type: 'image', mediaType: screenshot.mediaType, dataBase64: screenshot.dataBase64 },
    { type: 'text', text },
  ]
}
