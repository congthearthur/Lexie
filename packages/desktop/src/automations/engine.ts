import type { ConnectorRegistry, ToolContext, TriggerHit } from '@ultron/core'
import type { AuditEntry } from '../store/audit'
import type { AutomationLedger } from './ledger'
import type { NoticedStore } from './noticed'
import { fill, type Rule } from './rule'
import type { RuleStore } from './ruleStore'

export const AUTOMATION_CHECK_MS = 5 * 60_000
/** A trigger that has not answered by now is given up on, so one slow connector never holds the others. */
export const TRIGGER_BUDGET_MS = 30_000

/** What one noticing hands to the notch: the words, and the filled proposal if the rule has a do step. */
export interface Surfaced {
  readonly noticedId: string
  readonly ruleId: string
  readonly itemKey: string
  readonly title: string
  readonly detail: string
  readonly proposal?: { readonly connector: string; readonly tool: string; readonly input: Readonly<Record<string, string>> }
}

export interface QuietHours {
  readonly start: string
  readonly end: string
}

export interface AutomationEngine {
  start(): void
  stop(): void
  /** Looks at every active rule now. Overlapping calls share one run. */
  checkNow(): Promise<void>
}

export interface AutomationEngineDeps {
  readonly rules: RuleStore
  readonly registry: () => ConnectorRegistry
  readonly ledger: AutomationLedger
  readonly noticed: NoticedStore
  /** Hands one item to the notch queue (which shows one at a time). */
  readonly surface: (item: Surfaced) => void
  /** Told about every noticed item, tapped or not, so the app can offer its plan from the Noticed list. */
  readonly onNoticed?: (item: Surfaced) => void
  readonly settings: () => { readonly dailyTaps: number; readonly quietHours: QuietHours | null }
  /** The engine is on and Lexie is not paused or asleep. Nothing is checked otherwise. */
  readonly isActive: () => boolean
  readonly audit: (entry: AuditEntry) => void
  readonly now: () => number
  readonly newId: () => string
  readonly setTimer: (fn: () => void, ms: number) => unknown
  readonly clearTimer: (timer: unknown) => void
  readonly context: () => ToolContext
}

const minutesOf = (time: string): number => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5))

/** Is `at` inside quiet hours? A window that ends before it starts runs through midnight. */
export function inQuietHours(at: number, quiet: QuietHours | null): boolean {
  if (quiet === null) return false
  const date = new Date(at)
  const minute = date.getHours() * 60 + date.getMinutes()
  const [start, end] = [minutesOf(quiet.start), minutesOf(quiet.end)]
  if (start === end) return false
  return start < end ? minute >= start && minute < end : minute >= start || minute < end
}

export function createAutomationEngine(deps: AutomationEngineDeps): AutomationEngine {
  let timer: unknown
  let inflight: Promise<void> | undefined

  function auditRun(rule: Rule, outcome: 'noticed' | 'failed'): void {
    deps.audit({ type: 'automation', id: deps.newId(), ruleId: rule.id, trigger: `${rule.trigger.connector}.${rule.trigger.name}`, outcome })
  }

  /** The trigger's answer, or a failure if it throws or has not answered within the budget. */
  function checkWithBudget(rule: Rule): Promise<readonly TriggerHit[]> {
    const found = deps.registry().findTrigger(rule.trigger.connector, rule.trigger.name)
    if (!found) return Promise.reject(new Error('missing trigger'))
    return new Promise((resolve, reject) => {
      const budget = deps.setTimer(() => reject(new Error('trigger budget')), TRIGGER_BUDGET_MS)
      found.trigger
        .check({ ...rule.trigger.params }, deps.context())
        .then(resolve, reject)
        .finally(() => deps.clearTimer(budget))
    })
  }

  function describe(rule: Rule, hit: TriggerHit): { title: string; detail: string; proposal?: NonNullable<Surfaced['proposal']> } {
    const tell = rule.steps.find((step) => step.type === 'tell')
    const action = rule.steps.find((step) => step.type === 'do')
    const title = tell?.type === 'tell' ? fill(tell.title, hit) : hit.title
    const detail = tell?.type === 'tell' ? fill(tell.detail, hit) : hit.detail
    const input = action?.type === 'do' ? Object.fromEntries(Object.entries(action.input).map(([key, value]) => [key, fill(value, hit)])) : undefined
    return { title, detail, ...(action?.type === 'do' && input ? { proposal: { connector: action.connector, tool: action.tool, input } } : {}) }
  }

  function handle(rule: Rule, hit: TriggerHit): void {
    const words = describe(rule, hit)
    const item = deps.noticed.add({ ruleId: rule.id, title: words.title, detail: words.detail })
    const { dailyTaps, quietHours } = deps.settings()
    const mayTap = deps.ledger.tappedToday() < dailyTaps && !inQuietHours(deps.now(), quietHours)
    deps.ledger.record(rule.id, hit.key, mayTap)
    auditRun(rule, 'noticed')
    const surfaced: Surfaced = { noticedId: item.id, ruleId: rule.id, itemKey: hit.key, ...words }
    try {
      deps.onNoticed?.(surfaced)
      if (mayTap) deps.surface(surfaced)
    } catch (error) {
      console.error('[ultron] Automation surface failed', error instanceof Error ? error.name : 'unknown')
    }
  }

  async function runRule(rule: Rule): Promise<void> {
    let hits: readonly TriggerHit[]
    try {
      hits = await checkWithBudget(rule)
    } catch (error) {
      console.error('[ultron] Automation trigger failed', error instanceof Error ? error.name : 'unknown')
      auditRun(rule, 'failed')
      return
    }
    let handled = deps.ledger.ranToday(rule.id)
    for (const hit of hits) {
      if (handled >= rule.perDay) return
      if (deps.ledger.handled(rule.id, hit.key)) continue
      handle(rule, hit)
      handled += 1
    }
  }

  async function check(): Promise<void> {
    if (!deps.isActive()) return
    for (const rule of deps.rules.active()) {
      if (!deps.isActive()) break
      // written as each item is handled, so quitting in the middle of a slow check never forgets what was already noticed
      await runRule(rule)
    }
  }

  function checkNow(): Promise<void> {
    if (inflight) return inflight
    inflight = check()
      .catch((error: unknown) => console.error('[ultron] Automation check failed', error instanceof Error ? error.name : 'unknown'))
      .finally(() => {
        inflight = undefined
      })
    return inflight
  }

  return {
    start() {
      if (timer !== undefined) return
      void checkNow()
      timer = deps.setTimer(() => void checkNow(), AUTOMATION_CHECK_MS)
    },
    stop() {
      if (timer !== undefined) deps.clearTimer(timer)
      timer = undefined
    },
    checkNow,
  }
}
