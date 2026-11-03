import type { ActionProposal, ApprovalPhase, ApprovalState } from '@ultron/core'
import { describe, expect, test } from 'vitest'
import { createSampleProposal } from '../src/approval/sample'
import { buildApprovalView } from '../src/approval/viewModel'

const base: ActionProposal = {
  id: 'p1',
  version: 1,
  kind: 'write',
  dataClass: 'personal',
  question: 'May I save this file?',
  primaryLabel: 'Save it',
  doneMessage: 'File saved',
  external: false,
  fields: [{ key: 'body', label: 'Contents', value: 'x', editable: 'multiline' }],
}

const external: ActionProposal = { ...base, kind: 'send', external: true, primaryLabel: 'Send it' }

const stateOf = (phase: ApprovalPhase, proposal: ActionProposal = base): ApprovalState => ({
  phase,
  proposal,
  edited: false,
})

describe('buildApprovalView', () => {
  test('asks calmly about an internal action', () => {
    expect(buildApprovalView(stateOf('proposed'))).toEqual({
      moodSymbol: 'm-ask',
      eyebrow: 'Ultron asks',
      title: 'May I save this file?',
      mode: 'review',
      primaryLabel: 'Save it',
      canEdit: true,
      canDeny: true,
      announcement: '',
    })
  })

  test('looks careful for an external action', () => {
    const view = buildApprovalView(stateOf('proposed', external))
    expect(view.moodSymbol).toBe('m-worried')
    expect(view.eyebrow).toBe('Needs your care')
    expect(view.primaryLabel).toBe('Send it')
  })

  test('offers Review instead of the action while editing', () => {
    expect(buildApprovalView(stateOf('editing'))).toMatchObject({
      mode: 'edit',
      eyebrow: 'Editing draft',
      title: 'Make it yours',
      primaryLabel: 'Review',
      canEdit: false,
      canDeny: true,
    })
  })

  test('cannot edit when no field is editable', () => {
    const readOnly = { ...base, fields: [{ key: 'a', label: 'A', value: 'x' }] }
    expect(buildApprovalView(stateOf('proposed', readOnly)).canEdit).toBe(false)
  })

  test('shows the working mood, hides every control, and announces it', () => {
    expect(buildApprovalView(stateOf('working'))).toMatchObject({
      moodSymbol: 'm-work',
      eyebrow: 'Ultron is working',
      mode: 'status',
      primaryLabel: null,
      canEdit: false,
      canDeny: false,
      announcement: 'Ultron is working',
    })
  })

  test('shows the done mood with the proposal’s own message', () => {
    expect(buildApprovalView(stateOf('done'))).toMatchObject({
      moodSymbol: 'm-happy',
      eyebrow: 'All done',
      title: 'File saved',
      announcement: 'File saved',
    })
  })

  test('shows a failure in a careful mood', () => {
    expect(buildApprovalView(stateOf('failed'))).toMatchObject({
      moodSymbol: 'm-worried',
      eyebrow: "That didn't go through",
      announcement: 'The action failed',
      mode: 'status',
    })
  })

  test.each(['approved', 'denied'] as const)('treats %s as a quiet status view', (phase) => {
    const view = buildApprovalView(stateOf(phase))
    expect(view).toMatchObject({ mode: 'status', primaryLabel: null, canEdit: false, canDeny: false })
  })
})

describe('createSampleProposal', () => {
  test('is an external email draft the user can edit', () => {
    const sample = createSampleProposal('x')
    expect(sample).toMatchObject({ id: 'x', version: 1, kind: 'send', external: true, dataClass: 'personal' })
    const editable = sample.fields.filter((f) => f.editable !== undefined).map((f) => f.key)
    expect(editable).toEqual(['to', 'subject', 'message'])
    expect(sample.question).not.toBe('')
    expect(sample.primaryLabel).not.toBe('')
    expect(sample.doneMessage).not.toBe('')
  })
})
