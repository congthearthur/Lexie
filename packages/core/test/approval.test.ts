import { describe, expect, test } from 'vitest'
import {
  approvalMood,
  isTerminal,
  isValidDatetimeValue,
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

describe('datetime and list fields', () => {
  const when = proposal({
    fields: [
      { key: 'due', label: 'When', value: '2026-11-13T09:00', editable: 'datetime' },
      { key: 'list', label: 'List', value: 'Reminders', editable: 'list', options: ['Reminders', 'Work'] },
      { key: 'title', label: 'Title', value: 'Call Marie', editable: 'text' },
    ],
  })
  const edit = (values: Record<string, string>) =>
    reduceApproval(stateIn('editing', when), { type: 'applyEdits', values })

  test('a valid datetime edit changes the value, bumps the version and marks edited', () => {
    const next = edit({ due: '2026-11-14T10:30' })
    expect(next.proposal.fields[0]?.value).toBe('2026-11-14T10:30')
    expect(next.proposal.version).toBe(2)
    expect(next.edited).toBe(true)
  })

  test.each(['2026-02-30T09:00', '2026-11-13 09:00', '', '2026-11-13T25:00', '2026-11-13T09:60', 'tomorrow'])(
    'a datetime edit to %j is ignored',
    (bad) => {
      const next = edit({ due: bad })
      expect(next.proposal.fields).toBe(when.fields)
      expect(next.proposal.version).toBe(1)
      expect(next.edited).toBe(false)
      expect(next.phase).toBe('proposed')
    },
  )

  test('a list edit to one of the options is applied, to anything else ignored', () => {
    expect(edit({ list: 'Work' }).proposal.fields[1]?.value).toBe('Work')
    const bad = edit({ list: 'Secret' })
    expect(bad.proposal.fields).toBe(when.fields)
    expect(bad.edited).toBe(false)
  })

  test('a valid edit still applies when another edit in the same batch is invalid', () => {
    const next = edit({ due: 'nonsense', title: 'Call Marie today' })
    expect(next.proposal.fields[0]?.value).toBe('2026-11-13T09:00')
    expect(next.proposal.fields[2]?.value).toBe('Call Marie today')
  })

  test('isValidDatetimeValue accepts real local times only', () => {
    expect(isValidDatetimeValue('2028-02-29T23:59')).toBe(true)
    expect(isValidDatetimeValue('2027-02-29T09:00')).toBe(false)
    expect(isValidDatetimeValue('2026-11-13T09:00:00')).toBe(false)
  })
})

describe('checklist fields', () => {
  const files = proposal({
    fields: [{ key: 'files', label: 'Move', value: 'a.png\nb.png\nc.png', editable: 'checklist', options: ['a.png', 'b.png', 'c.png'] }],
  })
  const edit = (value: string) => reduceApproval(stateIn('editing', files), { type: 'applyEdits', values: { files: value } })

  test('ticking a subset is applied, in the order of the options, and bumps the version', () => {
    const next = edit('c.png\na.png')
    expect(next.proposal.fields[0]?.value).toBe('a.png\nc.png')
    expect(next.proposal.version).toBe(2)
    expect(next.edited).toBe(true)
  })

  test('a duplicate line is counted once', () => {
    expect(edit('a.png\na.png').proposal.fields[0]?.value).toBe('a.png')
  })

  test('a line that is not one of the options makes the whole edit ignored', () => {
    const bad = edit('a.png\nsecret.txt')
    expect(bad.proposal.fields).toBe(files.fields)
    expect(bad.edited).toBe(false)
    expect(bad.phase).toBe('proposed')
  })

  test('nothing ticked is ignored: the owner says Not now instead', () => {
    expect(edit('').proposal.fields).toBe(files.fields)
    expect(edit('').edited).toBe(false)
  })

  test('selecting everything leaves the proposal as it was', () => {
    const same = edit('a.png\nb.png\nc.png')
    expect(same.proposal.version).toBe(1)
    expect(same.edited).toBe(false)
  })
})
