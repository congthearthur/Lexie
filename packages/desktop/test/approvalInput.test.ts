import { describe, expect, test } from 'vitest'
import {
  MAX_FIELD_VALUE_LENGTH,
  parseApprovalEvent,
  parseReviseRequest,
} from '../src/approval/input'

describe('parseApprovalEvent', () => {
  test.each([
    [{ type: 'startEdit' }],
    [{ type: 'cancelEdit' }],
    [{ type: 'deny' }],
    [{ type: 'approve', version: 3 }],
    [{ type: 'applyEdits', values: { message: 'Hi' } }],
  ])('accepts %j', (event) => {
    const parsed = parseApprovalEvent({ id: 'p1', event })
    expect(parsed).toEqual({ ok: true, value: { id: 'p1', event } })
  })

  test.each([{ type: 'started' }, { type: 'finished', ok: true }, { type: 'nope' }])(
    'rejects %j, which only the main process may produce',
    (event) => {
      expect(parseApprovalEvent({ id: 'p1', event }).ok).toBe(false)
    },
  )

  test.each([null, 'x', 5, [], {}, { id: 'p1' }, { event: { type: 'deny' } }])(
    'rejects malformed payload %j',
    (payload) => {
      expect(parseApprovalEvent(payload).ok).toBe(false)
    },
  )

  test('rejects empty and oversize ids', () => {
    expect(parseApprovalEvent({ id: '', event: { type: 'deny' } }).ok).toBe(false)
    expect(parseApprovalEvent({ id: 'x'.repeat(65), event: { type: 'deny' } }).ok).toBe(false)
  })

  test('requires an integer version on approve', () => {
    expect(parseApprovalEvent({ id: 'p', event: { type: 'approve' } }).ok).toBe(false)
    expect(parseApprovalEvent({ id: 'p', event: { type: 'approve', version: 1.5 } }).ok).toBe(false)
    expect(parseApprovalEvent({ id: 'p', event: { type: 'approve', version: '1' } }).ok).toBe(false)
  })

  test('rejects edits with non-string values', () => {
    const event = { type: 'applyEdits', values: { message: 42 } }
    expect(parseApprovalEvent({ id: 'p', event }).ok).toBe(false)
  })

  test('rejects edits with too many keys, long keys or oversize values', () => {
    const many = Object.fromEntries(Array.from({ length: 41 }, (_, i) => [`k${i}`, 'v']))
    expect(parseApprovalEvent({ id: 'p', event: { type: 'applyEdits', values: many } }).ok).toBe(false)
    const longKey = { ['k'.repeat(65)]: 'v' }
    expect(parseApprovalEvent({ id: 'p', event: { type: 'applyEdits', values: longKey } }).ok).toBe(false)
    const big = { message: 'x'.repeat(MAX_FIELD_VALUE_LENGTH + 1) }
    expect(parseApprovalEvent({ id: 'p', event: { type: 'applyEdits', values: big } }).ok).toBe(false)
  })
})

describe('parseReviseRequest', () => {
  test('accepts an instruction-only request', () => {
    const parsed = parseReviseRequest({ id: 'p1', message: 'Hi', instruction: 'shorter please' })
    expect(parsed).toEqual({ ok: true, value: { id: 'p1', message: 'Hi', instruction: 'shorter please' } })
  })

  test('accepts a tone-only request', () => {
    const parsed = parseReviseRequest({ id: 'p1', message: 'Hi', tone: 'warmer' })
    expect(parsed).toEqual({ ok: true, value: { id: 'p1', message: 'Hi', tone: 'warmer' } })
  })

  test('rejects an empty or oversize message', () => {
    expect(parseReviseRequest({ id: 'p1', message: '  ', tone: 'warmer' }).ok).toBe(false)
    const message = 'x'.repeat(MAX_FIELD_VALUE_LENGTH + 1)
    expect(parseReviseRequest({ id: 'p1', message, tone: 'warmer' }).ok).toBe(false)
  })

  test('rejects an instruction over 500 characters and an unknown tone', () => {
    expect(parseReviseRequest({ id: 'p1', message: 'Hi', instruction: 'x'.repeat(501) }).ok).toBe(false)
    expect(parseReviseRequest({ id: 'p1', message: 'Hi', tone: 'angry' }).ok).toBe(false)
  })

  test('rejects a request with neither instruction nor tone', () => {
    expect(parseReviseRequest({ id: 'p1', message: 'Hi' }).ok).toBe(false)
  })

  test('rejects non-objects and bad ids', () => {
    expect(parseReviseRequest(null).ok).toBe(false)
    expect(parseReviseRequest({ id: '', message: 'Hi', tone: 'warmer' }).ok).toBe(false)
  })
})
