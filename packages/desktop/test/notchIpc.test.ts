import { describe, expect, test } from 'vitest'
import { parseChipPayload, parsePausePayload } from '../src/notchIpc'

describe('parseChipPayload', () => {
  test('accepts a message id and a known chip', () => {
    expect(parseChipPayload({ messageId: 'm1', chip: 'why' })).toEqual({ ok: true, messageId: 'm1', chip: 'why' })
    for (const chip of ['action', 'notNow', 'why', 'copy', 'turnOff', 'open']) {
      expect(parseChipPayload({ messageId: 'm1', chip })).toMatchObject({ ok: true, chip })
    }
  })

  test('rejects anything that is not an object with the right types', () => {
    for (const payload of [null, undefined, 'why', 3, [], { messageId: 4, chip: 'why' }, { messageId: 'm1', chip: 7 }, { chip: 'why' }]) {
      expect(parseChipPayload(payload)).toEqual({ ok: false })
    }
  })

  test('rejects an unknown chip', () => {
    expect(parseChipPayload({ messageId: 'm1', chip: 'deleteEverything' })).toEqual({ ok: false })
  })

  test('rejects an empty or too-long message id', () => {
    expect(parseChipPayload({ messageId: '', chip: 'why' })).toEqual({ ok: false })
    expect(parseChipPayload({ messageId: 'x'.repeat(65), chip: 'why' })).toEqual({ ok: false })
    expect(parseChipPayload({ messageId: 'x'.repeat(64), chip: 'why' })).toMatchObject({ ok: true })
  })
})

describe('parsePausePayload', () => {
  test('accepts exactly the three options', () => {
    for (const option of ['15 minutes', '1 hour', 'Until tomorrow']) expect(parsePausePayload({ option })).toBe(option)
  })

  test('rejects anything else', () => {
    for (const payload of [null, undefined, 'Until tomorrow', 3, [], {}, { option: 'forever' }, { option: 15 }, { option: '1 HOUR' }]) {
      expect(parsePausePayload(payload)).toBeUndefined()
    }
  })
})
