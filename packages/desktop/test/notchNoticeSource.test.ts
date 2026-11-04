import { describe, expect, test } from 'vitest'
import type { NotchSource } from '../src/notch/controller'
import { NOTICE_PEEK, withNotice } from '../src/notch/noticeSource'

type Base = Omit<NotchSource, 'approval' | 'approvalDoneAt'>
function base(extra: Partial<{ on: boolean; paused: boolean; count: number; title: string }> = {}): Base {
  const state = { on: true, paused: false, count: 0, title: undefined as string | undefined, ...extra }
  return {
    on: () => state.on,
    paused: () => state.paused,
    count: () => state.count,
    judging: () => false,
    cappedSince: () => undefined,
    peekTitle: () => state.title,
    calm: () => false,
    subscribe: () => () => {},
  }
}
const notice = (pending: boolean) => ({ pending: () => pending, subscribe: () => () => {} })

describe('withNotice', () => {
  test('a pending hello shows the notch even with awareness off, counts as one and is never dimmed', () => {
    const source = withNotice(base({ on: false, paused: true, count: 2 }), notice(true))
    expect(source.on()).toBe(true)
    expect(source.count()).toBe(3)
    expect(source.paused()).toBe(false)
  })

  test('the peek line says Ultron has a quick hello', () => {
    expect(withNotice(base({ title: 'Summarise this' }), notice(true)).peekTitle()).toBe(NOTICE_PEEK)
    expect(NOTICE_PEEK).toBe('Ultron has a quick hello')
  })

  test('while the hello is pending he is calm: nothing is being read yet', () => {
    expect(withNotice(base(), notice(true)).calm()).toBe(true)
    expect(withNotice(base(), notice(false)).calm()).toBe(false)
  })

  test('with nothing pending it is the plain awareness source', () => {
    const source = withNotice(base({ on: false, count: 2, title: 'Summarise this' }), notice(false))
    expect(source.on()).toBe(false)
    expect(source.count()).toBe(2)
    expect(source.peekTitle()).toBe('Summarise this')
  })

  test('it passes the other signals through and keeps both subscriptions', () => {
    let fireAwareness = (): void => {}
    let fireNotice = (): void => {}
    const inner: Base = { ...base(), subscribe: (l) => ((fireAwareness = l), () => {}) }
    const source = withNotice(inner, { pending: () => true, subscribe: (l) => ((fireNotice = l), () => {}) })
    let calls = 0
    const stop = source.subscribe(() => (calls += 1))
    fireAwareness()
    fireNotice()
    expect(calls).toBe(2)
    stop()
  })
})
