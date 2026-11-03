import { afterEach, describe, expect, test, vi } from 'vitest'
import { createScreenReader, type RunHelper } from '../src/screen/readerProcess'

const success = JSON.stringify({
  ok: true,
  app: { name: 'Mail', bundleId: 'com.apple.mail', pid: 7 },
  windowTitle: 'Inbox',
  url: null,
  source: 'ax',
  text: 'Hello',
  truncated: false,
  hasSecureField: false,
  visibleWindows: [],
})

afterEach(() => vi.restoreAllMocks())

describe('createScreenReader', () => {
  test('reads with the pid to ignore and returns the parsed result', async () => {
    const run = vi.fn<RunHelper>(async () => ({ stdout: success, exitCode: 0 }))
    const result = await createScreenReader(run).read({ ignorePid: 4242 })
    expect(run).toHaveBeenCalledWith(['read', '--ignore-pid', '4242'], undefined)
    expect(result.ok && result.read.text).toBe('Hello')
  })

  test('sends image bytes on stdin for text recognition', async () => {
    const run = vi.fn<RunHelper>(async () => ({
      stdout: success.replace('"ax"', '"ocr"'),
      exitCode: 0,
    }))
    const image = Buffer.from([1, 2, 3])
    const result = await createScreenReader(run).ocr(image)
    expect(run).toHaveBeenCalledWith(['ocr'], image)
    expect(result.ok && result.read.source).toBe('ocr')
  })

  test('treats a rejected run (timeout, overflow, spawn error) as a failed read and logs without output', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const run: RunHelper = async () => {
      throw new Error('timed out')
    }
    expect(await createScreenReader(run).read({ ignorePid: 1 })).toEqual({ ok: false, reason: 'failed' })
    expect(log).toHaveBeenCalled()
  })

  test('treats a non-zero exit code or garbage output as a failed read', async () => {
    const crashed: RunHelper = async () => ({ stdout: success, exitCode: 1 })
    const garbage: RunHelper = async () => ({ stdout: 'not json', exitCode: 0 })
    expect(await createScreenReader(crashed).read({ ignorePid: 1 })).toEqual({ ok: false, reason: 'failed' })
    expect(await createScreenReader(garbage).read({ ignorePid: 1 })).toEqual({ ok: false, reason: 'failed' })
  })

  test('is unavailable when there is no helper on this platform', async () => {
    const reader = createScreenReader(undefined)
    expect(await reader.read({ ignorePid: 1 })).toEqual({ ok: false, reason: 'unavailable' })
    expect(await reader.ocr(Buffer.alloc(1))).toEqual({ ok: false, reason: 'unavailable' })
  })

  test.each([0, -3, 1.5, Number.NaN])('rejects the invalid ignore pid %s without running anything', async (pid) => {
    const run = vi.fn<RunHelper>()
    expect(await createScreenReader(run).read({ ignorePid: pid })).toEqual({ ok: false, reason: 'failed' })
    expect(run).not.toHaveBeenCalled()
  })

  test('reads the front window with the pid to ignore', async () => {
    const run = vi.fn<RunHelper>(async () => ({
      stdout: JSON.stringify({ ok: true, app: { name: 'Mail', bundleId: 'com.apple.mail', pid: 7 }, windowTitle: 'Inbox', secureInput: false }),
      exitCode: 0,
    }))
    const result = await createScreenReader(run).front({ ignorePid: 4242 })
    expect(run).toHaveBeenCalledWith(['front', '--ignore-pid', '4242'], undefined)
    expect(result.ok && result.front.windowTitle).toBe('Inbox')
  })

  test.each([0, -1, 1.5])('front rejects the invalid ignore pid %s without running anything', async (pid) => {
    const run = vi.fn<RunHelper>()
    expect(await createScreenReader(run).front({ ignorePid: pid })).toEqual({ ok: false, reason: 'failed' })
    expect(run).not.toHaveBeenCalled()
  })

  test('front fails on a crash or garbage and is unavailable without a helper', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const crashed: RunHelper = async () => {
      throw new Error('timed out')
    }
    expect(await createScreenReader(crashed).front({ ignorePid: 1 })).toEqual({ ok: false, reason: 'failed' })
    const garbage: RunHelper = async () => ({ stdout: 'x', exitCode: 0 })
    expect(await createScreenReader(garbage).front({ ignorePid: 1 })).toEqual({ ok: false, reason: 'failed' })
    expect(await createScreenReader(undefined).front({ ignorePid: 1 })).toEqual({ ok: false, reason: 'unavailable' })
    expect(log).toHaveBeenCalled()
  })
})
