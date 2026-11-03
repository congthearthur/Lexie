import { describe, expect, test, vi } from 'vitest'
import type { CaptureResult } from '../src/capture/screen'
import { resolveScreenInput } from '../src/screen/resolve'
import type { ReadResult, ScreenRead } from '../src/screen/reader'
import type { ScreenReader } from '../src/screen/readerProcess'

const longText = 'Quarterly report. '.repeat(30)
const image = { mediaType: 'image/jpeg' as const, dataBase64: Buffer.from('jpeg-bytes').toString('base64') }

const read = (overrides: Partial<ScreenRead> = {}): ScreenRead => ({
  app: { name: 'Mail', bundleId: 'com.apple.mail', pid: 10 },
  windowTitle: 'Inbox',
  url: null,
  source: 'ax',
  text: longText,
  truncated: false,
  visibleWindows: [{ name: 'Mail', bundleId: 'com.apple.mail', title: '' }],
  ...overrides,
})

function setup(options: { read?: ReadResult; ocr?: ReadResult; capture?: CaptureResult } = {}) {
  const reader: ScreenReader = {
    read: vi.fn(async (): Promise<ReadResult> => options.read ?? { ok: true, read: read() }),
    ocr: vi.fn(async (): Promise<ReadResult> => options.ocr ?? { ok: false, reason: 'failed' }),
    front: vi.fn(async () => ({ ok: false as const, reason: 'unavailable' as const })),
  }
  const captureImage = vi.fn(async (): Promise<CaptureResult> => options.capture ?? { ok: true, image })
  const resolve = (forcePicture = false, userRules: readonly string[] = []) =>
    resolveScreenInput({ reader, captureImage, ignorePid: 99, userRules }, 'what is this?', forcePicture)
  return { reader, captureImage, resolve }
}

describe('resolveScreenInput', () => {
  test('answers from text without capturing anything when the window has enough text', async () => {
    const { resolve, captureImage, reader } = setup()
    const result = await resolve()
    expect(result.kind).toBe('text')
    expect(reader.read).toHaveBeenCalledWith({ ignorePid: 99 })
    expect(captureImage).not.toHaveBeenCalled()
  })

  test('never captures when the window is excluded, and says why', async () => {
    const secret: ReadResult = { ok: true, read: read({ app: { name: '1Password', bundleId: 'com.1password.1password', pid: 3 } }) }
    const { resolve, captureImage } = setup({ read: secret })
    const result = await resolve(true)
    expect(result).toMatchObject({ kind: 'failed' })
    expect(result.kind === 'failed' && result.message).toMatch(/password manager/i)
    expect(captureImage).not.toHaveBeenCalled()
  })

  test('sends the picture when the user asks for it', async () => {
    const { resolve, reader } = setup()
    expect(await resolve(true)).toEqual({ kind: 'image', image })
    expect(reader.ocr).not.toHaveBeenCalled()
  })

  test('recognises text in the screenshot when the window text is thin and uses it if it is enough', async () => {
    const ocr: ReadResult = { ok: true, read: read({ source: 'ocr', text: longText }) }
    const { resolve, reader } = setup({ read: { ok: true, read: read({ text: 'tiny' }) }, ocr })
    const result = await resolve()
    expect(reader.ocr).toHaveBeenCalledWith(Buffer.from('jpeg-bytes'))
    expect(result.kind).toBe('text')
    expect(result.kind === 'text' && result.content).toContain('source="ocr"')
  })

  test('falls back to the picture when recognition finds too little text', async () => {
    const ocr: ReadResult = { ok: true, read: read({ source: 'ocr', text: 'x' }) }
    const { resolve } = setup({ read: { ok: true, read: read({ text: 'tiny' }) }, ocr })
    expect(await resolve()).toEqual({ kind: 'image', image })
  })

  test('falls back to the picture when recognition fails', async () => {
    const { resolve } = setup({ read: { ok: true, read: read({ text: 'tiny' }) } })
    expect(await resolve()).toEqual({ kind: 'image', image })
  })

  test('does not recognise text from a screenshot that includes an excluded visible app', async () => {
    const beside = read({ text: 'tiny', visibleWindows: [{ name: 'Bitwarden', bundleId: 'com.bitwarden.desktop', title: '' }] })
    const { resolve, captureImage } = setup({ read: { ok: true, read: beside } })
    expect((await resolve()).kind).toBe('failed')
    expect(captureImage).not.toHaveBeenCalled()
  })

  test('explains a capture failure', async () => {
    const thin: ReadResult = { ok: true, read: read({ text: 'tiny' }) }
    const denied = await setup({ read: thin, capture: { ok: false, reason: 'permission' } }).resolve()
    expect(denied.kind === 'failed' && denied.message).toMatch(/screen recording/i)
    const gone = await setup({ read: thin, capture: { ok: false, reason: 'unavailable' } }).resolve()
    expect(gone.kind === 'failed' && gone.message).toMatch(/could not capture/i)
  })

  test('uses the picture directly on a platform without a reader', async () => {
    const { resolve, reader } = setup({ read: { ok: false, reason: 'unavailable' } })
    expect(await resolve()).toEqual({ kind: 'image', image })
    expect(reader.ocr).not.toHaveBeenCalled()
  })

  test('passes the user rules through', async () => {
    const { resolve } = setup()
    expect((await resolve(false, ['mail'])).kind).toBe('failed')
  })
})
