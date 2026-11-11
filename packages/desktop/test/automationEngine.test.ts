import { createRegistry, type Connector, type GatedTool, type ImmediateTool, type Trigger, type TriggerHit } from '@ultron/core'
import { describe, expect, test } from 'vitest'
import { AUTOMATION_CHECK_MS, createAutomationEngine, TRIGGER_BUDGET_MS, type Surfaced } from '../src/automations/engine'
import { createAutomationLedger } from '../src/automations/ledger'
import { createNoticedStore } from '../src/automations/noticed'
import type { Rule } from '../src/automations/rule'
import { createRuleStore } from '../src/automations/ruleStore'
import type { AuditEntry } from '../src/store/audit'

const NOW = new Date(2026, 10, 11, 12, 0).getTime()
const hash = (text: string): string => `h${[...text].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 1_000_003, 7)}`
const schema = (properties: Record<string, { type: 'string' | 'number' | 'boolean' }> = {}) => ({ type: 'object' as const, properties, required: [] as string[] })
const list: ImmediateTool = { name: 'list', description: 'List', dataClass: 'work', kind: 'read', input: schema(), run: async () => ({ ok: true, text: '' }) }
const trash: GatedTool = { name: 'trash', description: 'Trash', dataClass: 'work', kind: 'delete', input: schema({ root: { type: 'string' } }), propose: () => ({ question: 'q', primaryLabel: 'p', doneMessage: 'd', external: false, fields: [] }), commit: async () => ({ ok: true, text: '' }) }

const hits = (n: number, prefix = 'k'): TriggerHit[] => Array.from({ length: n }, (_, i) => ({ key: `${prefix}${i}`, title: `Item ${i}`, detail: `Detail ${i}`, data: { folder: `/Users/me/F${i}` } }))

function setup(opts: { checks?: Record<string, () => Promise<readonly TriggerHit[]>>; active?: boolean; dailyTaps?: number; quiet?: { start: string; end: string } | null; hold?: boolean } = {}) {
  const checks = opts.checks ?? { big: async () => hits(1) }
  const triggers: Trigger[] = Object.keys(checks).map((name) => ({ name, description: name, input: schema(), check: () => checks[name]!() }))
  const registry = createRegistry([{ id: 'files', name: 'Files', tools: [list, trash], triggers } as Connector])
  let ruleFile: string | null = null
  let ledgerFile: string | undefined
  let noticedFile: string | null = null
  let clock = NOW
  let n = 0
  const surfaced: Surfaced[] = []
  const everything: Surfaced[] = []
  const audit: AuditEntry[] = []
  const timers: { fn: () => void; ms: number; id: number }[] = []
  let timerId = 0
  const state = { active: opts.active ?? true, dailyTaps: opts.dailyTaps ?? 5, quiet: opts.quiet ?? null }
  const rules = createRuleStore({ io: { read: () => ruleFile, write: (t) => { ruleFile = t } }, registry: () => registry, keepCopy: () => {} })
  const build = () => {
    const ledger = createAutomationLedger({ load: () => ledgerFile, save: (t) => { ledgerFile = t }, now: () => clock, hash })
    const noticed = createNoticedStore({ io: { read: () => noticedFile, write: (t) => { noticedFile = t } }, now: () => clock, newId: () => `n${++n}` })
    const engine = createAutomationEngine({
      rules, registry: () => registry, ledger, noticed,
      surface: (item) => { surfaced.push(item) },
      onNoticed: (item) => { everything.push(item) },
      settings: () => ({ dailyTaps: state.dailyTaps, quietHours: state.quiet }),
      isActive: () => state.active, audit: (e) => audit.push(e), now: () => clock, newId: () => `a${++n}`,
      setTimer: (fn, ms) => { const id = ++timerId; timers.push({ fn, ms, id }); return id },
      clearTimer: (id) => { const i = timers.findIndex((t) => t.id === id); if (i >= 0) timers.splice(i, 1) },
      context: () => ({ now: new Date(clock), timeZone: 'Europe/Paris' }),
    })
    return { engine, ledger, noticed }
  }
  const made = build()
  const addRule = (id: string, trigger: string, patch: Partial<Rule> = {}): void => {
    const saved = rules.save({
      id, name: `Rule ${id}`, enabled: true, origin: 'user', perDay: 20, createdAt: 1,
      trigger: { connector: 'files', name: trigger, params: {} },
      steps: [{ type: 'tell', title: '{{title}}', detail: '{{detail}}' }], ...patch,
    })
    if (!saved.ok) throw new Error(saved.reason)
  }
  return { ...made, everything, registry, rebuild: build, rules, addRule, surfaced, audit, timers, state, advance: (ms: number) => { clock += ms }, setClock: (ms: number) => { clock = ms } }
}

describe('the automation engine', () => {
  test('a hit is noticed and surfaced once: not again on the next check, nor after a restart', async () => {
    const t = setup()
    t.addRule('r1', 'big')
    await t.engine.checkNow()
    expect(t.surfaced.map((s) => s.title)).toEqual(['Item 0'])
    expect(t.noticed.list()).toHaveLength(1)
    t.advance(AUTOMATION_CHECK_MS)
    await t.engine.checkNow()
    expect(t.surfaced).toHaveLength(1)
    const again = t.rebuild()
    await again.engine.checkNow()
    expect(t.surfaced).toHaveLength(1)
  })

  test('ten hits at once with five taps a day: five are surfaced, all ten are noticed', async () => {
    const t = setup({ checks: { big: async () => hits(10) } })
    t.addRule('r1', 'big')
    await t.engine.checkNow()
    expect(t.surfaced).toHaveLength(5)
    expect(t.noticed.list()).toHaveLength(10)
    expect(t.ledger.tappedToday()).toBe(5)
  })

  test('every noticed item is reported to onNoticed, also the ones that were too many to tap about', async () => {
    const t = setup({ dailyTaps: 1, checks: { big: async () => hits(3) } })
    t.addRule('r1', 'big')
    await t.engine.checkNow()
    expect(t.surfaced).toHaveLength(1)
    expect(t.everything.map((i) => i.noticedId).sort()).toEqual(t.noticed.list().map((i) => i.id).sort())
    expect(t.everything).toHaveLength(3)
  })

  test('quiet hours keep the notch silent (also across midnight) but the item is still noticed', async () => {
    const t = setup({ quiet: { start: '22:00', end: '07:00' } })
    t.addRule('r1', 'big')
    await t.engine.checkNow() // 12:00: not quiet
    expect(t.surfaced).toHaveLength(1)
    const quiet = setup({ quiet: { start: '22:00', end: '07:00' }, checks: { big: async () => hits(1, 'q') } })
    quiet.addRule('r1', 'big')
    quiet.setClock(new Date(2026, 10, 11, 23, 30).getTime())
    await quiet.engine.checkNow()
    expect(quiet.surfaced).toHaveLength(0)
    expect(quiet.noticed.list()).toHaveLength(1)
    const early = setup({ quiet: { start: '22:00', end: '07:00' } })
    early.addRule('r1', 'big')
    early.setClock(new Date(2026, 10, 11, 6, 30).getTime())
    await early.engine.checkNow()
    expect(early.surfaced).toHaveLength(0)
  })

  test('a trigger that throws does not stop another rule, and is audited as failed', async () => {
    const t = setup({ checks: { bad: async () => { throw new Error('boom SECRET-PATH') }, big: async () => hits(1) } })
    t.addRule('r1', 'bad')
    t.addRule('r2', 'big')
    await t.engine.checkNow()
    expect(t.surfaced.map((s) => s.ruleId)).toEqual(['r2'])
    expect(t.audit.filter((e) => e.type === 'automation' && e.outcome === 'failed').map((e) => (e as { ruleId: string }).ruleId)).toEqual(['r1'])
    expect(JSON.stringify(t.audit)).not.toContain('SECRET')
  })

  test('a trigger that never answers is given up on after the budget, and the others still run', async () => {
    const t = setup({ checks: { slow: () => new Promise<readonly TriggerHit[]>(() => {}), big: async () => hits(1) } })
    t.addRule('r1', 'slow')
    t.addRule('r2', 'big')
    const run = t.engine.checkNow()
    await Promise.resolve()
    await new Promise((r) => setImmediate(r))
    const budget = t.timers.find((x) => x.ms === TRIGGER_BUDGET_MS)
    expect(budget).toBeDefined()
    budget!.fn()
    await run
    expect(t.surfaced.map((s) => s.ruleId)).toEqual(['r2'])
    expect(t.audit.some((e) => e.type === 'automation' && e.outcome === 'failed' && e.ruleId === 'r1')).toBe(true)
  })

  test('two rules with the same hit each handle it once', async () => {
    const t = setup()
    t.addRule('r1', 'big')
    t.addRule('r2', 'big')
    await t.engine.checkNow()
    await t.engine.checkNow()
    expect(t.noticed.list().map((i) => i.ruleId).sort()).toEqual(['r1', 'r2'])
  })

  test('a rule handles at most perDay items a day', async () => {
    const t = setup({ checks: { big: async () => hits(5) } })
    t.addRule('r1', 'big', { perDay: 2 })
    await t.engine.checkNow()
    expect(t.noticed.list()).toHaveLength(2)
    await t.engine.checkNow()
    expect(t.noticed.list()).toHaveLength(2)
  })

  test('nothing is checked while paused or off, and rules that are off or have a problem are skipped', async () => {
    const calls: string[] = []
    const t = setup({ active: false, checks: { big: async () => { calls.push('big'); return hits(1) } } })
    t.addRule('r1', 'big')
    await t.engine.checkNow()
    expect(calls).toEqual([])
    t.state.active = true
    t.rules.setEnabled('r1', false)
    await t.engine.checkNow()
    expect(calls).toEqual([])
  })

  test('the clock jumping backwards does not surface a handled item again', async () => {
    const t = setup()
    t.addRule('r1', 'big')
    await t.engine.checkNow()
    t.setClock(NOW - 2 * 86_400_000)
    await t.engine.checkNow()
    expect(t.surfaced).toHaveLength(1)
  })

  test('tell steps fill the title and detail from the hit; a do step comes along as a filled proposal', async () => {
    const t = setup()
    t.addRule('r1', 'big', {
      steps: [{ type: 'tell', title: 'Big: {{title}}', detail: 'In {{data.folder}} ({{detail}})' }, { type: 'do', connector: 'files', tool: 'trash', input: { root: '{{data.folder}}' } }],
    })
    await t.engine.checkNow()
    expect(t.surfaced[0]).toMatchObject({ ruleId: 'r1', title: 'Big: Item 0', detail: 'In /Users/me/F0 (Detail 0)', proposal: { connector: 'files', tool: 'trash', input: { root: '/Users/me/F0' } } })
    expect(t.surfaced[0]!.noticedId).toBe(t.noticed.list()[0]!.id)
  })

  test('audit lines carry the rule, the trigger and the outcome only', async () => {
    const t = setup()
    t.addRule('r1', 'big')
    await t.engine.checkNow()
    const line = t.audit.find((e) => e.type === 'automation')!
    expect(line).toMatchObject({ type: 'automation', ruleId: 'r1', trigger: 'files.big', outcome: 'noticed' })
    expect(JSON.stringify(t.audit)).not.toContain('Item 0')
  })

  test('start checks at once and then every five minutes; stop ends it; overlapping checks share one run', async () => {
    let calls = 0
    const t = setup({ checks: { big: async () => { calls += 1; return [] } } })
    t.addRule('r1', 'big')
    t.engine.start()
    t.engine.start()
    await new Promise((r) => setImmediate(r))
    expect(calls).toBe(1)
    expect(t.timers.filter((x) => x.ms === AUTOMATION_CHECK_MS)).toHaveLength(1)
    await Promise.all([t.engine.checkNow(), t.engine.checkNow()])
    expect(calls).toBe(2)
    t.engine.stop()
    expect(t.timers.filter((x) => x.ms === AUTOMATION_CHECK_MS)).toHaveLength(0)
  })

  test('what a check recorded is on disk as soon as each item is handled, so a quit mid-check does not forget it', async () => {
    let release: () => void = () => {}
    const checks = { first: async () => hits(1, 'a'), slow: () => new Promise<readonly TriggerHit[]>((resolve) => { release = () => resolve([]) }) }
    const t = setup({ checks })
    t.addRule('r1', 'first')
    t.addRule('r2', 'slow')
    const run = t.engine.checkNow()
    await new Promise((r) => setImmediate(r))
    const restarted = t.rebuild() // as if the app quit now, while the slow trigger is still running
    expect(restarted.ledger.handled('r1', 'a0')).toBe(true)
    release()
    await run
  })

  test('a failing surface callback never stops the check', async () => {
    const t = setup({ checks: { big: async () => hits(2) } })
    t.addRule('r1', 'big')
    const failing = createAutomationEngine({
      rules: t.rules, registry: () => t.registry, ledger: t.ledger, noticed: t.noticed, surface: () => { throw new Error('x') },
      settings: () => ({ dailyTaps: 5, quietHours: null }), isActive: () => true, audit: () => {}, now: () => NOW, newId: () => 'z',
      setTimer: () => 1, clearTimer: () => {}, context: () => ({ now: new Date(NOW), timeZone: 'UTC' }),
    })
    await expect(failing.checkNow()).resolves.toBeUndefined()
    expect(t.noticed.list()).toHaveLength(2) // both items were still noticed and remembered
    expect(t.ledger.handled('r1', 'k1')).toBe(true)
  })
})
