import { describe, expect, test } from 'vitest'
import {
  approvalMood,
  isTerminal,
  proposalMood,
  reduceApproval,
  startApproval,
  type ActionProposal,
  type ApprovalState,
} from '../src/policy'

function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value)
    Object.values(value).forEach(deepFreeze)
  }
  return value
}

function proposal(overrides: Partial<ActionProposal> = {}): ActionProposal {
  return deepFreeze({
    id: 'p1',
    version: 1,
    kind: 'send',
    dataClass: 'personal',
    question: 'May I send this for you?',
    primaryLabel: 'Send it',
    doneMessage: 'Email sent',
    external: true,
    fields: [
      { key: 'to', label: 'To', value: 'marie@acme.com', editable: 'addresses' },
      { key: 'subject', label: 'Subject', value: 'Re: Contract', editable: 'text' },
      { key: 'message', label: 'Message', value: 'Hi Marie', editable: 'multiline' },
      { key: 'account', label: 'From', value: 'me@work.com' },
    ],
    ...overrides,
  })
}

const stateIn = (phase: ApprovalState['phase'], p = proposal()): ApprovalState =>
  deepFreeze({ phase, proposal: p, edited: false })

describe('proposalMood', () => {
  test.each(['delete', 'pay'] as const)('is careful for %s', (kind) => {
    expect(proposalMood({ kind, external: false })).toBe('careful')
  })

  test('is careful for an external send', () => {
    expect(proposalMood({ kind: 'send', external: true })).toBe('careful')
  })

  test('is asking for an internal send or write', () => {
    expect(proposalMood({ kind: 'send', external: false })).toBe('asking')
    expect(proposalMood({ kind: 'write', external: false })).toBe('asking')
  })
})

describe('startApproval', () => {
  test('begins in the proposed phase, unedited', () => {
    const p = proposal()
    expect(startApproval(p)).toEqual({ phase: 'proposed', proposal: p, edited: false })
  })
})

describe('approve', () => {
  test('moves a proposed action to approved at the current version', () => {
    const next = reduceApproval(stateIn('proposed'), { type: 'approve', version: 1 })
    expect(next.phase).toBe('approved')
  })

  test('ignores an approve for a version that is no longer on screen', () => {
    const state = stateIn('proposed', proposal({ version: 2 }))
    expect(reduceApproval(state, { type: 'approve', version: 1 })).toBe(state)
  })

  test.each(['editing', 'denied', 'done', 'failed', 'approved', 'working'] as const)(
    'ignores approve from %s',
    (phase) => {
      const state = stateIn(phase)
      expect(reduceApproval(state, { type: 'approve', version: 1 })).toBe(state)
    },
  )
})

describe('editing', () => {
  test('startEdit moves proposed to editing', () => {
    expect(reduceApproval(stateIn('proposed'), { type: 'startEdit' }).phase).toBe('editing')
  })

  test.each(['approved', 'working', 'done', 'failed', 'denied'] as const)(
    'startEdit is ignored from %s',
    (phase) => {
      const state = stateIn(phase)
      expect(reduceApproval(state, { type: 'startEdit' })).toBe(state)
    },
  )

  test('applyEdits replaces editable values, bumps the version and marks edited', () => {
    const next = reduceApproval(stateIn('editing'), {
      type: 'applyEdits',
      values: { message: 'Hi Marie, warm regards' },
    })
    expect(next.phase).toBe('proposed')
    expect(next.proposal.version).toBe(2)
    expect(next.edited).toBe(true)
    expect(next.proposal.fields.find((f) => f.key === 'message')?.value).toBe('Hi Marie, warm regards')
    expect(next.proposal.fields.find((f) => f.key === 'to')?.value).toBe('marie@acme.com')
  })

  test('applyEdits ignores non-editable and unknown fields without bumping the version', () => {
    const next = reduceApproval(stateIn('editing'), {
      type: 'applyEdits',
      values: { account: 'attacker@evil.com', nope: 'x' },
    })
    expect(next.phase).toBe('proposed')
    expect(next.proposal.version).toBe(1)
    expect(next.edited).toBe(false)
    expect(next.proposal.fields.find((f) => f.key === 'account')?.value).toBe('me@work.com')
  })

  test('applyEdits with identical values returns to proposed without a new version', () => {
    const next = reduceApproval(stateIn('editing'), {
      type: 'applyEdits',
      values: { message: 'Hi Marie' },
    })
    expect(next.phase).toBe('proposed')
    expect(next.proposal.version).toBe(1)
    expect(next.edited).toBe(false)
  })

  test('applyEdits is ignored outside editing', () => {
    const state = stateIn('proposed')
    expect(reduceApproval(state, { type: 'applyEdits', values: { message: 'x' } })).toBe(state)
  })

  test('cancelEdit returns editing to proposed unchanged', () => {
    const state = stateIn('editing')
    const next = reduceApproval(state, { type: 'cancelEdit' })
    expect(next.phase).toBe('proposed')
    expect(next.proposal).toBe(state.proposal)
  })
})

describe('deny and execution', () => {
  test.each(['proposed', 'editing'] as const)('deny from %s is final', (phase) => {
    expect(reduceApproval(stateIn(phase), { type: 'deny' }).phase).toBe('denied')
  })

  test.each(['approved', 'working', 'done'] as const)('deny is ignored from %s', (phase) => {
    const state = stateIn(phase)
    expect(reduceApproval(state, { type: 'deny' })).toBe(state)
  })

  test('started moves approved to working, and only from approved', () => {
    expect(reduceApproval(stateIn('approved'), { type: 'started' }).phase).toBe('working')
    const proposed = stateIn('proposed')
    expect(reduceApproval(proposed, { type: 'started' })).toBe(proposed)
  })

  test('finished ends a working action as done or failed, and only from working', () => {
    expect(reduceApproval(stateIn('working'), { type: 'finished', ok: true }).phase).toBe('done')
    expect(reduceApproval(stateIn('working'), { type: 'finished', ok: false }).phase).toBe('failed')
    const approved = stateIn('approved')
    expect(reduceApproval(approved, { type: 'finished', ok: true })).toBe(approved)
  })
})

describe('approvalMood and isTerminal', () => {
  test('shows working and done moods in those phases', () => {
    expect(approvalMood(stateIn('working'))).toBe('working')
    expect(approvalMood(stateIn('done'))).toBe('done')
  })

  test('otherwise follows the proposal', () => {
    expect(approvalMood(stateIn('proposed'))).toBe('careful')
    expect(approvalMood(stateIn('proposed', proposal({ external: false })))).toBe('asking')
  })

  test('done, failed and denied are terminal', () => {
    expect(['done', 'failed', 'denied'].every((p) => isTerminal(p as never))).toBe(true)
    expect(['proposed', 'editing', 'approved', 'working'].some((p) => isTerminal(p as never))).toBe(false)
  })
})
