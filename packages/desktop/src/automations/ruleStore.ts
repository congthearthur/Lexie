import type { ConnectorRegistry } from '@ultron/core'
import type { FileIo } from '../store/secrets'
import { MAX_RULE_NAME, validateRule, type Rule, type RuleCheck } from './rule'

export const MAX_RULES = 100

/** A rule as the page shows it. `problem` is set when it no longer fits what the connectors offer; it is then never run. */
export interface StoredRule {
  readonly rule: Rule
  readonly problem?: string
}

export interface RuleStore {
  list(): readonly StoredRule[]
  get(id: string): StoredRule | undefined
  /** The rules the engine may run: on, and valid right now. */
  active(): readonly Rule[]
  save(rule: Rule): RuleCheck
  setEnabled(id: string, enabled: boolean): void
  remove(id: string): void
  subscribe(listener: () => void): () => void
}

export interface RuleStoreDeps {
  readonly io: FileIo
  /** Read on every call: connectors can come and go, and a rule is checked against what is offered now. */
  readonly registry: () => ConnectorRegistry
  /** Keeps the old text of a file that could not be read in full, before anything overwrites it. */
  readonly keepCopy: (text: string) => void
}

type Raw = Readonly<Record<string, unknown>>
const isRaw = (value: unknown): value is Raw => typeof value === 'object' && value !== null && !Array.isArray(value) && typeof (value as Raw).id === 'string' && (value as Raw).id !== ''
const text = (value: unknown, fallback: string): string => (typeof value === 'string' ? value : fallback)

/** What the page can show for a rule that does not validate any more: its name and switch, no steps. */
function fallbackRule(raw: Raw): Rule {
  const trigger = (raw.trigger ?? {}) as Record<string, unknown>
  return {
    id: raw.id as string,
    name: text(raw.name, 'Unnamed rule').slice(0, MAX_RULE_NAME),
    enabled: raw.enabled === true,
    origin: raw.origin === 'template' ? 'template' : 'user',
    trigger: { connector: text(trigger.connector, ''), name: text(trigger.name, ''), params: {} },
    steps: [],
    perDay: 1,
    createdAt: typeof raw.createdAt === 'number' && Number.isFinite(raw.createdAt) ? raw.createdAt : 0,
  }
}

function load(deps: RuleStoreDeps): readonly Raw[] {
  const content = deps.io.read()
  if (content === null || content === '') return []
  let parsed: unknown
  try {
    parsed = JSON.parse(content)
  } catch {
    parsed = undefined
  }
  if (!Array.isArray(parsed)) {
    deps.keepCopy(content)
    return []
  }
  const seen = new Set<string>()
  const kept = parsed.filter((item): item is Raw => {
    if (!isRaw(item) || seen.has(item.id as string)) return false
    seen.add(item.id as string)
    return true
  })
  if (kept.length !== parsed.length) deps.keepCopy(content)
  return kept
}

export function createRuleStore(deps: RuleStoreDeps): RuleStore {
  let raws: readonly Raw[] = load(deps)
  const listeners = new Set<() => void>()

  const toStored = (raw: Raw): StoredRule => {
    const checked = validateRule(raw, deps.registry())
    return checked.ok ? { rule: checked.rule } : { rule: fallbackRule(raw), problem: checked.reason }
  }
  const commit = (next: readonly Raw[]): void => {
    raws = next
    try {
      deps.io.write(JSON.stringify(raws))
    } catch (error) {
      console.error('[ultron] Could not save the automation rules', error instanceof Error ? error.name : 'unknown')
    }
    for (const listener of listeners) {
      try {
        listener()
      } catch (error) {
        console.error('[ultron] Automation rule listener failed', error instanceof Error ? error.name : 'unknown')
      }
    }
  }

  return {
    list: () => raws.map(toStored),
    get: (id) => {
      const raw = raws.find((item) => item.id === id)
      return raw === undefined ? undefined : toStored(raw)
    },
    active: () => raws.map(toStored).filter((stored) => stored.problem === undefined && stored.rule.enabled).map((stored) => stored.rule),
    save(rule) {
      const checked = validateRule(rule, deps.registry())
      if (!checked.ok) return checked
      const exists = raws.some((raw) => raw.id === rule.id)
      if (!exists && raws.length >= MAX_RULES) return { ok: false, reason: `You can keep up to ${MAX_RULES} rules.` }
      const stored = checked.rule as unknown as Raw
      commit(exists ? raws.map((raw) => (raw.id === rule.id ? stored : raw)) : [...raws, stored])
      return checked
    },
    setEnabled(id, enabled) {
      if (!raws.some((raw) => raw.id === id && raw.enabled !== enabled)) return
      commit(raws.map((raw) => (raw.id === id ? { ...raw, enabled } : raw)))
    },
    remove(id) {
      if (raws.some((raw) => raw.id === id)) commit(raws.filter((raw) => raw.id !== id))
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}
