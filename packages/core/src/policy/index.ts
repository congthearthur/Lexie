export type DataClass = 'personal' | 'work' | 'confidential'

export type ProviderRegion = 'eu' | 'us' | 'local' | 'other'

export interface ProviderProfile {
  readonly id: string
  readonly region: ProviderRegion
  readonly zeroRetention: boolean
  readonly hasDpa: boolean
}

export interface PolicyOptions {
  readonly requireEuForConfidential: boolean
}

export interface PolicyDecision {
  readonly allowed: boolean
  readonly reason: string
}

const DEFAULT_POLICY_OPTIONS: PolicyOptions = { requireEuForConfidential: true }

const allow = (reason: string): PolicyDecision => ({ allowed: true, reason })
const deny = (reason: string): PolicyDecision => ({ allowed: false, reason })

function checkConfidential(
  provider: ProviderProfile,
  options: PolicyOptions,
): PolicyDecision {
  if (provider.region === 'local') return allow('Local model keeps data on device')
  if (!provider.zeroRetention) return deny('Provider does not guarantee zero retention')
  if (!provider.hasDpa) return deny('Provider has no signed DPA')
  if (options.requireEuForConfidential && provider.region !== 'eu') {
    return deny('Confidential data must be processed in the EU')
  }
  return allow('Provider meets confidential-data requirements')
}

export function canSendToProvider(
  dataClass: DataClass,
  provider: ProviderProfile,
  options: Partial<PolicyOptions> = {},
): PolicyDecision {
  const merged: PolicyOptions = { ...DEFAULT_POLICY_OPTIONS, ...options }
  switch (dataClass) {
    case 'personal':
      return allow('Personal data has no provider restriction')
    case 'work':
      return provider.hasDpa || provider.region === 'local'
        ? allow('Provider has a DPA')
        : deny('Work data requires a provider with a signed DPA')
    case 'confidential':
      return checkConfidential(provider, merged)
  }
}

export type ActionKind = 'read' | 'draft' | 'write' | 'send' | 'delete' | 'pay'

export type ApprovalOverrides = Partial<Record<ActionKind, boolean>>

const ALWAYS_GATED: ReadonlySet<ActionKind> = new Set(['delete', 'pay'])
const NEVER_GATED: ReadonlySet<ActionKind> = new Set(['read', 'draft'])

export function requiresApproval(
  kind: ActionKind,
  overrides: ApprovalOverrides = {},
): boolean {
  if (ALWAYS_GATED.has(kind)) return true
  if (NEVER_GATED.has(kind)) return false
  return overrides[kind] ?? true
}
export * from './approval'
