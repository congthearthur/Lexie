import { desktopCapturer, systemPreferences, type Display } from 'electron'
import { fitWithin, type ScreenImage } from './image'

/** Claude's recommended maximum long edge for images; larger is just resized server-side. */
export const SCREENSHOT_MAX_EDGE = 1568
const JPEG_QUALITY = 85

export type CaptureResult =
  | { readonly ok: true; readonly image: ScreenImage }
  | { readonly ok: false; readonly reason: 'permission' | 'unavailable' }

/** Captures one display, already scaled down. Needs Screen Recording permission on macOS. */
export async function captureDisplay(display: Display): Promise<CaptureResult> {
  if (process.platform === 'darwin' && systemPreferences.getMediaAccessStatus('screen') !== 'granted') {
    // macOS only shows its permission prompt (and lists the app in Privacy settings)
    // once something actually tries to capture, so make one throwaway attempt.
    await desktopCapturer
      .getSources({ types: ['screen'], thumbnailSize: { width: 1, height: 1 } })
      .catch(() => [])
    return { ok: false, reason: 'permission' }
  }
  const target = fitWithin(
    display.size.width * display.scaleFactor,
    display.size.height * display.scaleFactor,
    SCREENSHOT_MAX_EDGE,
  )
  const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: target })
  const source = sources.find((s) => s.display_id === String(display.id)) ?? sources[0]
  if (!source || source.thumbnail.isEmpty()) return { ok: false, reason: 'unavailable' }
  return {
    ok: true,
    image: {
      mediaType: 'image/jpeg',
      dataBase64: source.thumbnail.toJPEG(JPEG_QUALITY).toString('base64'),
    },
  }
}
