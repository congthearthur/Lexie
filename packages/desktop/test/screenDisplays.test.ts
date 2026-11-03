import { afterEach, describe, expect, test, vi } from 'vitest'
import { createDisplayReader, parseDisplaysOutput } from '../src/screen/displays'
import type { RunHelper } from '../src/screen/readerProcess'

const output = (displays: unknown) => JSON.stringify({ ok: true, displays })

afterEach(() => vi.restoreAllMocks())

describe('parseDisplaysOutput', () => {
  test('reads each display id and its notch', () => {
    const raw = output([
      { id: 1, notch: { left: 640, width: 190, height: 33 } },
      { id: 724071823, notch: null },
    ])
    expect(parseDisplaysOutput(raw)).toEqual({
      ok: true,
      displays: [
        { id: 1, notch: { left: 640, width: 190, height: 33 } },
        { id: 724071823, notch: undefined },
      ],
    })
  })

  test.each([
    ['not json', 'nope'],
    ['a failure', JSON.stringify({ ok: false, reason: 'sparkles' })],
    ['a missing list', JSON.stringify({ ok: true })],
    ['a non-integer id', output([{ id: 1.5, notch: null }])],
    ['a negative id', output([{ id: -1, notch: null }])],
    ['a negative notch width', output([{ id: 1, notch: { left: 0, width: -3, height: 33 } }])],
    ['a non-number notch height', output([{ id: 1, notch: { left: 0, width: 190, height: 'tall' } }])],
  ])('treats %s as failed', (_name, raw) => {
    expect(parseDisplaysOutput(raw)).toEqual({ ok: false, reason: 'failed' })
  })

  test('keeps known failure reasons', () => {
    expect(parseDisplaysOutput(JSON.stringify({ ok: false, reason: 'unavailable' }))).toEqual({ ok: false, reason: 'unavailable' })
  })

  test('caps the list at 16 displays', () => {
    const many = Array.from({ length: 20 }, (_, i) => ({ id: i + 1, notch: null }))
    const result = parseDisplaysOutput(output(many))
    expect(result.ok && result.displays).toHaveLength(16)
  })
})

describe('createDisplayReader', () => {
  test('runs the displays command', async () => {
    const run = vi.fn<RunHelper>(async () => ({ stdout: output([{ id: 1, notch: null }]), exitCode: 0 }))
    const result = await createDisplayReader(run).displays()
    expect(run).toHaveBeenCalledWith(['displays'], undefined)
    expect(result.ok).toBe(true)
  })

  test('is unavailable without a helper', async () => {
    expect(await createDisplayReader(undefined).displays()).toEqual({ ok: false, reason: 'unavailable' })
  })

  test('fails cleanly on a crash, an exit code or garbage, logging only a name', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const crash: RunHelper = async () => {
      throw new Error('boom')
    }
    expect(await createDisplayReader(crash).displays()).toEqual({ ok: false, reason: 'failed' })
    expect(await createDisplayReader(async () => ({ stdout: 'x', exitCode: 0 })).displays()).toEqual({ ok: false, reason: 'failed' })
    expect(await createDisplayReader(async () => ({ stdout: output([]), exitCode: 2 })).displays()).toEqual({ ok: false, reason: 'failed' })
    expect(log).toHaveBeenCalled()
  })
})
