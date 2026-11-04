import { reduceApproval, startApproval, type ApprovalState } from '@ultron/core'
import { describe, expect, test } from 'vitest'
import { createSampleProposal } from '../src/approval/sample'
import type { NotchSource } from '../src/notch/controller'
import { createApprovalSignals, withApprovals, WAITING_FOR_OK } from '../src/notch/approvalSource'

const proposed = startApproval(createSampleProposal('p1'))
const working = reduceApproval(reduceApproval(proposed, { type: 'approve', version: 1 }), { type: 'started' })
const done = reduceApproval(working, { type: 'finished', ok: true })
const safe = startApproval({ ...createSampleProposal('p2'), kind: 'write', external: false })

type Base = Omit<NotchSource, 'approval' | 'approvalDoneAt'>
function base(extra: Partial<{ on: boolean; paused: boolean; count: number; judging: boolean; title: string }> = {}): Base {
  const state = { on: true, paused: false, count: 0, judging: false, title: undefined as string | undefined, ...extra }
  return {
    on: () => state.on,
    paused: () => state.paused,
    count: () => state.count,
    judging: () => state.judging,
    cappedSince: () => undefined,
    peekTitle: () => state.title,
    calm: () => false,
    subscribe: () => () => {},
  }
}

function signals(initial?: ApprovalState) {
  let current = initial
  let clock = 1000
  const s = createApprovalSignals({ current: () => current, now: () => clock })
  return { s, set: (next: ApprovalState | undefined) => (current = next), tick: (ms: number) => (clock += ms) }
}

describe('withApprovals', () => {
  test('a waiting approval counts as one, shows even with awareness off, and is never dimmed', () => {
    const { s } = signals(proposed)
    const source = withApprovals(base({ on: false, paused: true, count: 2 }), s)
    expect(source.on()).toBe(true)
    expect(source.paused()).toBe(false)
    expect(source.count()).toBe(3)
  })

  test('with nothing waiting the source is the plain awareness one', () => {
    const { s } = signals(undefined)
    const source = withApprovals(base({ on: false, count: 2 }), s)
    expect(source.on()).toBe(false)
    expect(source.count()).toBe(2)
    expect(source.approval()).toBeUndefined()
  })

  test('the peek line says Waiting for your OK and wins over a suggestion title', () => {
    const { s } = signals(proposed)
    expect(withApprovals(base({ title: 'Summarise this document' }), s).peekTitle()).toBe(WAITING_FOR_OK)
    expect(withApprovals(base({ title: 'Summarise this document' }), signals().s).peekTitle()).toBe('Summarise this document')
  })

  test('review and editing are waiting; a risky one is flagged, a safe one is not', () => {
    expect(withApprovals(base(), signals(proposed).s).approval()).toEqual({ phase: 'review', risky: true, editing: false })
    expect(withApprovals(base(), signals(reduceApproval(proposed, { type: 'startEdit' })).s).approval()).toEqual({ phase: 'review', risky: true, editing: true })
    expect(withApprovals(base(), signals(safe).s).approval()).toEqual({ phase: 'review', risky: false, editing: false })
  })

  test('working makes him look busy (judging) and no longer counts as waiting', () => {
    const source = withApprovals(base(), signals(working).s)
    expect(source.approval()).toEqual({ phase: 'working', risky: true, editing: false })
    expect(source.judging()).toBe(true)
    expect(source.count()).toBe(0)
  })

  test('a finished approval is gone, but its finish time is kept for the happy look', () => {
    const { s, set, tick } = signals(proposed)
    const source = withApprovals(base(), s)
    set(undefined)
    s.onPublish(done)
    expect(source.approval()).toBeUndefined()
    expect(source.approvalDoneAt()).toBe(1000)
    tick(500)
    s.onPublish(reduceApproval(proposed, { type: 'deny' }))
    expect(source.approvalDoneAt()).toBe(1000) // a denial is not a happy moment
  })

  test('every published change tells the listeners, and unsubscribing stops it', () => {
    const { s } = signals(proposed)
    const source = withApprovals(base(), s)
    let calls = 0
    const stop = source.subscribe(() => (calls += 1))
    s.onPublish(proposed)
    s.onPublish(working)
    expect(calls).toBe(2)
    stop()
    s.onPublish(done)
    expect(calls).toBe(2)
  })

  test('calm passes through, except that a waiting approval wakes him up', () => {
    const calmBase: Base = { ...base(), calm: () => true }
    expect(withApprovals(calmBase, signals(undefined).s).calm()).toBe(true)
    expect(withApprovals(calmBase, signals(proposed).s).calm()).toBe(false)
  })

  test('it keeps hearing the awareness source too', () => {
    let fire = (): void => {}
    const inner: Base = { ...base(), subscribe: (l) => ((fire = l), () => {}) }
    const source = withApprovals(inner, signals().s)
    let calls = 0
    source.subscribe(() => (calls += 1))
    fire()
    expect(calls).toBe(1)
  })
})
