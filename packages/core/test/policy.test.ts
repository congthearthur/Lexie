import { describe, expect, test } from 'vitest'
import {
  canSendToProvider,
  requiresApproval,
  type ProviderProfile,
} from '../src/policy'

const euZeroRetention: ProviderProfile = {
  id: 'eu-zdr',
  region: 'eu',
  zeroRetention: true,
  hasDpa: true,
}
const usNoDpa: ProviderProfile = {
  id: 'us-basic',
  region: 'us',
  zeroRetention: false,
  hasDpa: false,
}
const usZeroRetentionDpa: ProviderProfile = {
  id: 'us-zdr',
  region: 'us',
  zeroRetention: true,
  hasDpa: true,
}
const localModel: ProviderProfile = {
  id: 'local',
  region: 'local',
  zeroRetention: true,
  hasDpa: false,
}

describe('canSendToProvider', () => {
  test('allows personal data to any provider', () => {
    expect(canSendToProvider('personal', usNoDpa).allowed).toBe(true)
  })

  test('allows work data to a provider with a DPA', () => {
    expect(canSendToProvider('work', usZeroRetentionDpa).allowed).toBe(true)
  })

  test('blocks work data when the provider has no DPA', () => {
    const decision = canSendToProvider('work', usNoDpa)
    expect(decision.allowed).toBe(false)
    expect(decision.reason).toMatch(/DPA/i)
  })

  test('allows confidential data to an EU zero-retention provider with a DPA', () => {
    expect(canSendToProvider('confidential', euZeroRetention).allowed).toBe(true)
  })

  test('blocks confidential data to a non-EU provider by default', () => {
    const decision = canSendToProvider('confidential', usZeroRetentionDpa)
    expect(decision.allowed).toBe(false)
    expect(decision.reason).toMatch(/EU/)
  })

  test('allows confidential data to a non-EU provider when EU is not required', () => {
    const decision = canSendToProvider('confidential', usZeroRetentionDpa, {
      requireEuForConfidential: false,
    })
    expect(decision.allowed).toBe(true)
  })

  test('blocks confidential data when the provider retains data', () => {
    const retaining: ProviderProfile = { ...euZeroRetention, zeroRetention: false }
    const decision = canSendToProvider('confidential', retaining)
    expect(decision.allowed).toBe(false)
    expect(decision.reason).toMatch(/retention/i)
  })

  test('always allows confidential data to a local model', () => {
    expect(canSendToProvider('confidential', localModel).allowed).toBe(true)
  })
})

describe('requiresApproval', () => {
  test.each(['read', 'draft'] as const)('does not gate %s actions', (kind) => {
    expect(requiresApproval(kind)).toBe(false)
  })

  test.each(['write', 'send', 'delete', 'pay'] as const)(
    'gates %s actions by default',
    (kind) => {
      expect(requiresApproval(kind)).toBe(true)
    },
  )

  test('never lets an override disable approval for pay or delete', () => {
    expect(requiresApproval('pay', { write: false, pay: false })).toBe(true)
    expect(requiresApproval('delete', { delete: false })).toBe(true)
  })

  test('lets a user relax approval for write actions', () => {
    expect(requiresApproval('write', { write: false })).toBe(false)
  })
})
