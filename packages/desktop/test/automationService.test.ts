import { createRegistry, type Connector, type GatedTool, type ImmediateTool, type Trigger } from '@ultron/core'
import { describe, expect, test } from 'vitest'
import { createNoticedStore } from '../src/automations/noticed'
import { createRuleStore } from '../src/automations/ruleStore'
import { createAutomationService } from '../src/automations/service'
import { createUndoLog } from '../src/automations/undo'
import { TEMPLATES } from '../src/automations/templates'
import { applySettingsPatch, type Settings } from '../src/store/settings'

const NOW = new Date(2026, 10, 11, 12, 0).getTime()
const schema = (properties: Record<string, { type: 'string' | 'number' | 'boolean' }> = {}) => ({ type: 'object' as const, properties, required: [] as string[] })
const list: ImmediateTool = { name: 'list', description: 'List files', dataClass: 'work', kind: 'read', input: schema(), run: async () => ({ ok: true, text: '' }) }
const move: GatedTool = { name: 'move', description: 'Tidy', dataClass: 'work', kind: 'write', input: schema({ root: { type: 'string' } }), propose: () => ({ question: 'q', primaryLabel: 'p', doneMessage: 'd', external: false, fields: [] }), commit: async () => ({ ok: true, text: '' }) }
const trig = (name: string, props: Record<string, { type: 'string' | 'number' | 'boolean' }> = {}): Trigger => ({ name, description: `Notice ${name}`, input: schema(props), check: async () => [] })
const files: Connector = { id: 'files', name: 'Files', tools: [list, move], triggers: [trig('folder_size_over', { folder: { type: 'string' }, gigabytes: { type: 'number' } }), trig('file_count_over', { folder: { type: 'string' }, count: { type: 'number' }, kind: { type: 'string' } }), trig('disk_nearly_full', { percent: { type: 'number' } })] }

const BASE: Settings = {
  hotkey: 'Alt+Space', monthlyCapUsd: 10, screenExclusions: [], awarenessChoice: 'unset', awarenessNoticeSeen: false, calendarSuggestions: true, mailSorting: false,
  summaryTimes: ['08:00', '13:00'], recapOvernightFrom: '19:00', recapWhere: 'auto', alertWhere: 'both', whatsappEnabled: false, whatsappContent: 'safe', whatsappOwner: '', waitOthersDays: 3, mailAccountsOff: [], automationDailyTaps: 5, automationQuietHours: null, fileFolders: [],
}

function setup(opts: { dirs?: string[]; verdict?: 'done' | 'failed' | 'denied'; ruleFile?: string } = {}) {
  const registry = createRegistry([files])
  let settings = BASE
  let n = 0
  const rules = createRuleStore({ io: { read: () => opts.ruleFile ?? null, write: () => {} }, registry: () => registry, keepCopy: () => {} })
  const noticed = createNoticedStore({ io: { read: () => null, write: () => {} }, now: () => NOW, newId: () => `n${++n}` })
  const undo = createUndoLog({ io: { read: () => null, write: () => {} }, client: { restore: async (_f, to) => ({ ok: true, to }) }, now: () => NOW, newId: () => `u${++n}` })
  const ran: unknown[] = []
  const added: string[] = []
  const service = createAutomationService({
    rules, noticed, registry: () => registry, undo, now: () => NOW, newId: () => `id${++n}`,
    getSettings: () => settings,
    updateSettings: (patch) => { const next = applySettingsPatch(settings, patch); if (next.ok) settings = next.value; return next },
    runProposal: async (p) => { ran.push(p); return opts.verdict ?? 'done' },
    isDirectory: (p) => (opts.dirs ?? ['/Users/me/Desktop', '/Users/me/Downloads']).includes(p),
    onFolderAdded: (p) => { added.push(p) },
  })
  return { service, rules, noticed, undo, ran, added, settings: () => settings }
}
const item = (noticed: ReturnType<typeof setup>['noticed'], title = 'Big folder', detail = 'details') => noticed.add({ ruleId: 'r1', title, detail })
const goodRule = (patch: Record<string, unknown> = {}) => ({ name: 'Big Downloads', enabled: true, perDay: 2, trigger: { connector: 'files', name: 'folder_size_over', params: { folder: 'Downloads', gigabytes: 3 } }, steps: [{ type: 'tell', title: '{{title}}', detail: '{{detail}}' }], ...patch })

describe('the automation service: state', () => {
  test('describes the page: rules in plain words, templates, built-ins, noticed items, what can be watched and done, folders and settings', () => {
    const t = setup()
    t.service.saveRule(goodRule())
    const entry = item(t.noticed)
    const state = t.service.state()
    expect(state.rules).toHaveLength(1)
    expect(state.rules[0]).toMatchObject({ name: 'Big Downloads', enabled: true, origin: 'user' })
    expect(state.rules[0]!.summary).toBe("When Downloads grows past 3 GB, I'll tell you. At most 2 times a day.")
    expect(state.templates.map((x) => x.id)).toEqual(TEMPLATES.map((x) => x.id))
    expect(state.builtIns.map((b) => [b.id, b.on])).toEqual([['calendar-suggestions', true], ['mail-sorting', false]])
    expect(state.noticed[0]).toMatchObject({ id: entry.id, title: 'Big folder', status: 'open', hasDetail: true })
    expect(state.triggers.find((x) => x.name === 'folder_size_over')).toMatchObject({ connector: 'files', fields: [{ key: 'folder', type: 'string' }, { key: 'gigabytes', type: 'number' }] })
    expect(state.tools).toEqual([{ connector: 'files', tool: 'list', description: 'List files', gated: false, fields: [] }, { connector: 'files', tool: 'move', description: 'Tidy', gated: true, fields: [{ key: 'root', type: 'string' }] }])
    expect(state.rules[0]!.rule).toMatchObject({ name: 'Big Downloads', perDay: 2, trigger: { connector: 'files', name: 'folder_size_over', params: { folder: 'Downloads', gigabytes: 3 } }, steps: [{ type: 'tell', title: '{{title}}', detail: '{{detail}}' }] })
    expect(state).toMatchObject({ folders: [], dailyTaps: 5, quietHours: null })
  })

  test('a rule that no longer fits what the connectors offer is listed with its problem in place of its summary', () => {
    const stale = { id: 'x', name: 'Old rule', enabled: true, origin: 'user', perDay: 1, createdAt: 1, trigger: { connector: 'gone', name: 'nothing', params: {} }, steps: [{ type: 'tell', title: 'a', detail: 'b' }] }
    const t = setup({ ruleFile: JSON.stringify([stale]) })
    const [rule] = t.service.state().rules
    expect(rule).toMatchObject({ id: 'x', name: 'Old rule' })
    expect(rule!.problem).toMatch(/not one Lexie can watch/)
    expect(rule!.summary).toBe(rule!.problem)
  })
})

describe('the automation service: rules', () => {
  test('a template is added once, as an enabled template rule; the second time is refused', () => {
    const t = setup()
    expect(t.service.addTemplate('disk-almost-full').ok).toBe(true)
    expect(t.service.state().rules[0]).toMatchObject({ name: 'Disk almost full (90%)', origin: 'template', enabled: true })
    expect(t.service.addTemplate('disk-almost-full')).toEqual({ ok: false, reason: 'You already added that one.' })
    expect(t.service.addTemplate('nope')).toEqual({ ok: false, reason: 'There is no such template.' })
  })

  test('a new rule gets an id and a time and is the owner\'s; editing keeps the origin and the creation time', () => {
    const t = setup()
    const first = t.service.saveRule(goodRule())
    expect(first.ok && first.rule).toMatchObject({ origin: 'user', createdAt: NOW })
    const id = first.ok ? first.rule.id : ''
    t.service.addTemplate('disk-almost-full')
    const template = t.service.state().rules.find((r) => r.origin === 'template')!
    const edited = t.service.saveRule({ ...goodRule({ name: 'Disk at 95' }), id: template.id, trigger: { connector: 'files', name: 'disk_nearly_full', params: { percent: 95 } }, origin: 'user', createdAt: 5 })
    expect(edited.ok && edited.rule).toMatchObject({ id: template.id, origin: 'template', name: 'Disk at 95' })
    expect(edited.ok && edited.rule.createdAt).toBe(NOW)
    expect(t.service.state().rules.map((r) => r.id)).toContain(id)
  })

  test('an invalid rule is refused with the reason', () => {
    const t = setup()
    const bad = t.service.saveRule(goodRule({ perDay: 99 }))
    expect(bad.ok).toBe(false)
    expect(t.service.state().rules).toEqual([])
    expect(t.service.saveRule('nonsense' as unknown).ok).toBe(false)
  })

  test('switching on and off, and deleting', () => {
    const t = setup()
    const saved = t.service.saveRule(goodRule())
    const id = saved.ok ? saved.rule.id : ''
    t.service.setEnabled(id, false)
    expect(t.service.state().rules[0]!.enabled).toBe(false)
    t.service.removeRule(id)
    expect(t.service.state().rules).toEqual([])
  })
})

describe('the automation service: noticed items', () => {
  test('detail comes back while it is in memory; status changes; clear empties everything', () => {
    const t = setup()
    const a = item(t.noticed, 'A', 'detail A')
    expect(t.service.noticedDetail(a.id)).toMatchObject({ title: 'A', detail: 'detail A', hasProposal: false })
    expect(t.service.noticedDetail('nope')).toBeUndefined()
    t.service.setNoticedStatus(a.id, 'snoozed')
    expect(t.service.state().noticed[0]!.status).toBe('snoozed')
    t.service.clearNoticed()
    expect(t.service.state().noticed).toEqual([])
  })

  test('a plan is offered only for items registered with one; approving marks the item done, a denial or failure leaves it open', async () => {
    for (const [verdict, status] of [['done', 'done'], ['denied', 'open'], ['failed', 'open']] as const) {
      const t = setup({ verdict })
      const a = item(t.noticed)
      t.service.registerNoticed({ noticedId: a.id, ruleId: 'r1', itemKey: 'k', title: 'Big folder', detail: 'd', proposal: { connector: 'files', tool: 'move', input: { root: 'Desktop' } } })
      expect(t.service.noticedDetail(a.id)!.hasProposal).toBe(true)
      expect(await t.service.runProposal(a.id)).toBe(verdict)
      expect(t.ran).toEqual([{ connector: 'files', tool: 'move', input: { root: 'Desktop' } }])
      expect(t.service.state().noticed[0]!.status).toBe(status)
    }
    const t = setup()
    expect(await t.service.runProposal('nope')).toBe('gone')
  })

  test('clearing the list forgets the plans too', async () => {
    const t = setup()
    const a = item(t.noticed)
    t.service.registerNoticed({ noticedId: a.id, ruleId: 'r1', itemKey: 'k', title: 't', detail: 'd', proposal: { connector: 'files', tool: 'move', input: {} } })
    t.service.clearNoticed()
    expect(await t.service.runProposal(a.id)).toBe('gone')
  })
})

describe('the automation service: undo, settings and folders', () => {
  test('the undo list and undo go straight to the undo log', async () => {
    const t = setup()
    const id = t.undo.record({ label: 'Tidied Desktop', moves: [{ from: '/a/x', to: '/a/S/x' }] })
    expect(t.service.undoList()).toEqual([{ id, label: 'Tidied Desktop', at: NOW, count: 1 }])
    expect(await t.service.undo(id)).toEqual({ restored: 1, skipped: 0 })
  })

  test('taps and quiet hours are checked and saved; bad values are refused with a reason', () => {
    const t = setup()
    expect(t.service.setSettings({ dailyTaps: 8, quietHours: { start: '22:00', end: '07:00' } })).toEqual({ ok: true, value: undefined })
    expect(t.service.state()).toMatchObject({ dailyTaps: 8, quietHours: { start: '22:00', end: '07:00' } })
    expect(t.service.setSettings({ dailyTaps: 0 }).ok).toBe(false)
    expect(t.service.setSettings({ quietHours: { start: '22:00', end: '22:00' } }).ok).toBe(false)
    expect(t.service.setSettings({ quietHours: null }).ok).toBe(true)
    expect(t.service.state().quietHours).toBeNull()
  })

  test('a folder is added only if it is a real folder, once, and removed again', () => {
    const t = setup()
    expect(t.service.addFolder('/Users/me/Desktop')).toEqual({ ok: true, value: undefined })
    expect(t.service.addFolder('/Users/me/Desktop').ok).toBe(true)
    expect(t.service.state().folders).toEqual(['/Users/me/Desktop'])
    expect(t.service.addFolder('/Users/me/NotAFolder')).toEqual({ ok: false, reason: 'That is not a folder on this Mac.' })
    expect(t.service.addFolder('/')).toMatchObject({ ok: false })
    expect(t.added).toEqual(['/Users/me/Desktop']) // told once, not again for the repeat
    t.service.removeFolder('/Users/me/Desktop')
    expect(t.service.state().folders).toEqual([])
  })
})
