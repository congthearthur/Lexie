import type { CaptureResult } from '../capture/screen'
import type { ScreenImage } from '../capture/image'
import { chooseScreenInput, MIN_SCREEN_TEXT_CHARS, type ChooseOptions } from './choose'
import type { ReadResult } from './reader'
import type { ScreenReader } from './readerProcess'

export const SCREEN_PERMISSION_MESSAGE =
  'Screen Recording permission is needed. Open Ultron Settings > Permissions to grant it.'
export const SCREEN_UNAVAILABLE_MESSAGE = 'Could not capture the screen. Try again without it.'

export type ScreenInput =
  | { readonly kind: 'text'; readonly content: string }
  | { readonly kind: 'image'; readonly image: ScreenImage }
  | { readonly kind: 'failed'; readonly message: string }

export interface ResolveDeps {
  readonly reader: ScreenReader
  readonly captureImage: () => Promise<CaptureResult>
  readonly ignorePid: number
  readonly userRules: readonly string[]
}

const captureMessage = (reason: 'permission' | 'unavailable'): string =>
  reason === 'permission' ? SCREEN_PERMISSION_MESSAGE : SCREEN_UNAVAILABLE_MESSAGE

/** Text from the screenshot, merged into the read it came from so exclusions already apply. */
function withRecognisedText(first: ReadResult, ocr: ReadResult): ReadResult | undefined {
  if (!first.ok || !ocr.ok || ocr.read.text.length < MIN_SCREEN_TEXT_CHARS) return undefined
  return {
    ok: true,
    read: { ...first.read, source: 'ocr', text: ocr.read.text, truncated: ocr.read.truncated },
  }
}

/**
 * Turns a screen question into what the model receives: text first, a recognised-text
 * fallback for text-poor windows, and a picture only when nothing better exists.
 * Nothing is captured until the exclusion rules have allowed it.
 */
export async function resolveScreenInput(
  deps: ResolveDeps,
  question: string,
  forcePicture: boolean,
): Promise<ScreenInput> {
  const options: ChooseOptions = { forcePicture, userRules: deps.userRules }
  const read = await deps.reader.read({ ignorePid: deps.ignorePid })
  const choice = chooseScreenInput(read, question, options)
  if (choice.kind === 'blocked') return { kind: 'failed', message: choice.message }
  if (choice.kind === 'text') return { kind: 'text', content: choice.content }

  const captured = await deps.captureImage()
  if (!captured.ok) return { kind: 'failed', message: captureMessage(captured.reason) }
  if (!forcePicture && read.ok) {
    const ocr = await deps.reader.ocr(Buffer.from(captured.image.dataBase64, 'base64'))
    const merged = withRecognisedText(read, ocr)
    const recognised = merged && chooseScreenInput(merged, question, options)
    if (recognised?.kind === 'text') return { kind: 'text', content: recognised.content }
  }
  return { kind: 'image', image: captured.image }
}
