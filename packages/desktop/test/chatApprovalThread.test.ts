import { reduceApproval, startApproval } from '@ultron/core'
import { describe, expect, test } from 'vitest'
import { createSampleProposal } from '../src/approval/sample'
import { createApprovalThread } from '../src/chat/approvalThread'
import { addMessage, createThreadStore } from '../src/chat/thread'

const NOW = new Date(2026, 10, 5, 9, 0).getTime()

function setup() {
  let ids = 0
  const thread = createThreadStore({ now: () => NOW })
  const approvals = createApprovalThread({ thread, newId: () => `a${++ids}`, now: () => NOW })
  return { thread, approvals, cards: () => thread.get().messages.filter((m) => m.approval) }
}

describe('createApprovalThread', () => {
  test('the first state adds one message and later states replace its card in place', () => {
    const { approvals, cards } = setup()
    const first = startApproval(createSampleProposal('p1'))
    approvals.publish(first)
    expect(cards()).toHaveLength(1)
    const id = cards()[0]!.id
    approvals.publish(reduceApproval(first, { type: 'startEdit' }))
    expect(cards()).toHaveLength(1)
    expect(cards()[0]).toMatchObject({ id, text: '', from: 'ultron', approval: { mode: 'edit' } })
  })

  test('two proposals make two messages, in order, each updated on its own', () => {
    const { approvals, cards } = setup()
    const a = startApproval(createSampleProposal('p1'))
    const b = startApproval(createSampleProposal('p2'))
    approvals.publish(a)
    approvals.publish(b)
    approvals.publish(reduceApproval(a, { type: 'deny' }))
    expect(cards().map((m) => [m.approval?.proposalId, m.approval?.phase])).toEqual([
      ['p1', 'denied'],
      ['p2', 'proposed'],
    ])
  })

  test('a finished approval keeps its message with the final card', () => {
    const { approvals, cards } = setup()
    const state = reduceApproval(startApproval(createSampleProposal('p1')), { type: 'deny' })
    approvals.publish(state)
    expect(cards()[0]?.approval).toMatchObject({ mode: 'status', phase: 'denied' })
  })

  test('a state for a message that is no longer in the thread adds it again', () => {
    const { approvals, thread, cards } = setup()
    const state = startApproval(createSampleProposal('p1'))
    approvals.publish(state)
    thread.apply((t) => ({ ...t, messages: [] }))
    approvals.publish(reduceApproval(state, { type: 'startEdit' }))
    expect(cards()).toHaveLength(1)
    expect(cards()[0]?.approval?.mode).toBe('edit')
  })

  test('chat messages around it are left alone', () => {
    const { approvals, thread, cards } = setup()
    thread.apply((t) => addMessage(t, { id: 'x', from: 'me', text: 'hi', at: NOW, chips: [], streaming: false }, NOW))
    approvals.publish(startApproval(createSampleProposal('p1')))
    expect(thread.get().messages.map((m) => m.id)).toEqual(['x', cards()[0]!.id])
  })
})
