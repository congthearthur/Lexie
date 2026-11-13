import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRegistry, type ActionProposal, type ConnectorRegistry } from '@ultron/core'
import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import { createAutomations, type AutomationsDeps } from '../src/automations/wiring'
import { fsFileIo } from '../src/fileIo'
import { createThreadStore } from '../src/chat/thread'
import { applySettingsPatch, type Settings } from '../src/store/settings'
import type { AuditEntry } from '../src/store/audit'

const BASE: Settings = {
  hotkey: 'Alt+Space', monthlyCapUsd: 10, screenExclusions: [], awarenessChoice: 'unset', awarenessNoticeSeen: false, calendarSuggestions: false, mailSorting: false,
  summaryTimes: ['08:00', '13:00'], recapOvernightFrom: '19:00', recapWhere: 'auto', alertWhere: 'both', whatsappEnabled: false, whatsappContent: 'safe', whatsappOwner: '', waitOthersDays: 3, mailAccountsOff: [], automationDailyTaps: 5, automationQuietHours: null, fileFolders: [],
}

let base: string
let userData: string
let home: string
let downloads: string
let settings: Settings
let paused: boolean
let clock: number
let ids: number

beforeEach(() => {
  base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'lexie-wiring-')))
  userData = path.join(base, 'userData')
  home = path.join(base, 'home')
  downloads = path.join(home, 'Downloads')
  fs.mkdirSync(downloads, { recursive: true })
  fs.mkdirSync(path.join(home, '.Trash'), { recursive: true })
  settings = { ...BASE, fileFolders: [downloads] }
  paused = false
  clock = new Date(2026, 10, 11, 12, 0).getTime()
  ids = 0
})
afterEach(() => fs.rmSync(base, { recursive: true, force: true }))

function build(extra: Partial<AutomationsDeps> = {}) {
  const thread = createThreadStore({ now: () => clock })
  const audit: AuditEntry[] = []
  const requests: ActionProposal[] = []
  const opened: string[] = []
  const timers: { fn: () => void; ms: number; id: number }[] = []
  let timerId = 0
  let registry: ConnectorRegistry
  const automations = createAutomations({
    userDataDir: userData, homeDir: home, io: fsFileIo, hash: (t) => createHash('sha256').update(t).digest('hex').slice(0, 24),
    now: () => clock, newId: () => `id${++ids}`, registry: () => registry,
    settings: { get: () => settings, update: (patch) => { const next = applySettingsPatch(settings, patch); if (next.ok) settings = next.value; return next } },
    isPaused: () => paused, thread, audit: (e) => audit.push(e),
    request: async (proposal, execute) => { requests.push(proposal); await execute(proposal); return 'done' },
    openInApp: (id) => opened.push(id),
    sentenceModel: () => undefined, isOverCap: () => false,
    isDirectory: (p) => fs.existsSync(p) && fs.statSync(p).isDirectory(),
    setTimer: (fn, ms) => { const id = ++timerId; timers.push({ fn, ms, id }); return id },
    clearTimer: (id) => { const i = timers.findIndex((t) => t.id === id); if (i >= 0) timers.splice(i, 1) },
    context: () => ({ now: new Date(clock), timeZone: 'Europe/Paris' }),
    ...extra,
  })
  registry = createRegistry(automations.connectors)
  return { automations, thread, audit, requests, opened, timers }
}
const bigRule = (patch: Record<string, unknown> = {}) => ({
  name: 'Tiny limit', perDay: 3, trigger: { connector: 'files', name: 'folder_size_over', params: { folder: 'Downloads', gigabytes: 0.000001 } },
  steps: [{ type: 'tell', title: '{{title}}', detail: '{{detail}}' }], ...patch,
})
const bigFile = (name = 'big.bin', bytes = 20_000): void => void fs.writeFileSync(path.join(downloads, name), Buffer.alloc(bytes, 1))

describe('automations wired together', () => {
  test('an enabled rule notices a folder over its limit once: one noticed item, one notch offer, one chat message with Open, and an audit line without content', async () => {
    bigFile()
    const t = build()
    expect(t.automations.service.saveRule(bigRule()).ok).toBe(true)
    await t.automations.engine.checkNow()
    const state = t.automations.service.state()
    expect(state.noticed).toHaveLength(1)
    expect(state.noticed[0]!.title).toMatch(/^Downloads is using /)
    expect(t.automations.suggestions.list()).toHaveLength(1)
    t.automations.chat.sync()
    const message = t.thread.get().messages.find((m) => m.chips.some((c) => c.id === 'open'))
    expect(message?.text).toContain('Downloads is using')
    await t.automations.chat.chip(message!.id, 'open')
    expect(t.opened).toEqual([state.noticed[0]!.id])
    expect(JSON.stringify(t.audit)).not.toContain('Downloads')
    expect(t.audit.some((e) => e.type === 'automation' && e.outcome === 'noticed')).toBe(true)
  })

  test('a second start of the app with the same files does not surface the same item again', async () => {
    bigFile()
    const first = build()
    first.automations.service.saveRule(bigRule())
    await first.automations.engine.checkNow()
    const second = build()
    await second.automations.engine.checkNow()
    expect(second.automations.suggestions.list()).toEqual([])
    expect(second.automations.service.state().noticed).toHaveLength(1) // the noticed list survived the restart (titles only)
  })

  test('the engine runs only while a rule is on: switching one on starts it, off stops it', async () => {
    const t = build()
    t.automations.apply()
    expect(t.timers).toHaveLength(0)
    const saved = t.automations.service.saveRule(bigRule())
    await t.automations.engine.checkNow() // the first check starts with the engine
    expect(t.timers.filter((x) => x.ms === 5 * 60_000)).toHaveLength(1)
    const id = saved.ok ? saved.rule.id : ''
    t.automations.service.setEnabled(id, false)
    expect(t.timers).toHaveLength(0)
    t.automations.service.setEnabled(id, true)
    await t.automations.engine.checkNow()
    expect(t.timers).toHaveLength(1)
    t.automations.dispose()
    expect(t.timers).toHaveLength(0)
  })

  test('while Lexie is paused nothing is checked', async () => {
    bigFile()
    paused = true
    const t = build()
    t.automations.service.saveRule(bigRule())
    await t.automations.engine.checkNow()
    expect(t.automations.service.state().noticed).toEqual([])
    paused = false
    await t.automations.engine.checkNow()
    expect(t.automations.service.state().noticed).toHaveLength(1)
  })

  test('a rule with a do step offers its plan from the Noticed list: approving moves exactly the files on the card, and Undo puts them back', async () => {
    for (const name of ['Screenshot 1.png', 'Screenshot 2.png']) bigFile(name, 100)
    const t = build()
    t.automations.service.saveRule({
      name: 'Screenshots', perDay: 1, trigger: { connector: 'files', name: 'file_count_over', params: { folder: 'Downloads', count: 1, kind: 'screenshot' } },
      steps: [{ type: 'tell', title: '{{title}}', detail: '{{detail}}' }, { type: 'do', connector: 'files', tool: 'move', input: { root: '{{data.folder}}' } }],
    })
    await t.automations.engine.checkNow()
    const item = t.automations.service.state().noticed[0]!
    expect(item.hasProposal).toBe(true)
    expect(await t.automations.service.runProposal(item.id)).toBe('done')
    expect(t.requests).toHaveLength(1)
    expect(t.requests[0]).toMatchObject({ kind: 'write', question: 'Tidy Downloads?' })
    expect(fs.readdirSync(path.join(downloads, 'Screenshots')).sort()).toEqual(['Screenshot 1.png', 'Screenshot 2.png'])
    expect(t.automations.service.state().noticed[0]!.status).toBe('done')
    const [batch] = t.automations.service.undoList()
    expect(batch!.count).toBe(2)
    expect(await t.automations.service.undo(batch!.id)).toEqual({ restored: 2, skipped: 0 })
    expect(fs.existsSync(path.join(downloads, 'Screenshot 1.png'))).toBe(true)
    expect(t.audit.some((e) => e.type === 'tool' && e.connector === 'files' && e.tool === 'move' && e.outcome === 'approved')).toBe(true)
  })

  test('a plan whose tool says there is nothing left to do is reported as gone, not as a failure', async () => {
    bigFile('Screenshot 1.png', 100)
    const t = build()
    t.automations.service.saveRule({
      name: 'Screenshots', perDay: 1, trigger: { connector: 'files', name: 'file_count_over', params: { folder: 'Downloads', count: 1, kind: 'screenshot' } },
      steps: [{ type: 'do', connector: 'files', tool: 'move', input: { root: '{{data.folder}}' } }],
    })
    await t.automations.engine.checkNow()
    fs.rmSync(path.join(downloads, 'Screenshot 1.png'))
    const item = t.automations.service.state().noticed[0]!
    expect(await t.automations.service.runProposal(item.id)).toBe('gone')
    expect(t.requests).toEqual([])
  })

  test('the files connector is what the agent registry gets, and templates are valid against it', () => {
    const t = build()
    expect(t.automations.connectors.map((c) => c.id)).toEqual(['files', 'automations'])
    for (const id of ['downloads-over-2gb', 'screenshot-pile', 'disk-almost-full']) expect(t.automations.service.addTemplate(id).ok, id).toBe(true)
  })

  test('on a platform without the Files connector there are no connectors and the engine never starts', () => {
    const t = build({ enabled: false })
    expect(t.automations.connectors).toEqual([])
    t.automations.apply()
    expect(t.timers).toEqual([])
  })
})

test('a rule made through the automations tool starts the engine and is the owner\'s', async () => {
  const t = build()
  t.automations.apply()
  expect(t.timers).toHaveLength(0)
  const found = createRegistry(t.automations.connectors).find('automations_create')!
  const tool = found.tool as import('@ultron/core').GatedTool
  const input = { name: 'Tiny', watch: 'files.folder_size_over', details: '{"folder":"Downloads","gigabytes":0.000001}' }
  const result = await tool.commit({}, { now: new Date(clock), timeZone: 'UTC' }, input)
  expect(result.ok).toBe(true)
  expect(t.timers.filter((x) => x.ms === 5 * 60_000)).toHaveLength(1)
  expect(t.automations.service.state().rules[0]).toMatchObject({ name: 'Tiny', origin: 'user', enabled: true })
})

test('adding a folder offers to keep it tidy; Yes shows the owner a card, and approving it saves a rule that is the owner\'s and starts the engine', async () => {
  fs.mkdirSync(path.join(home, 'Desktop'), { recursive: true })
  const t = build()
  t.automations.apply()
  expect(t.automations.service.addFolder(path.join(home, 'Desktop')).ok).toBe(true)
  const offer = t.thread.get().messages.find((m) => m.chips.some((c) => c.id === 'yes'))!
  expect(offer.text).toContain('keep Desktop tidy')
  expect(await t.automations.chat.chip(offer.id, 'yes')).toBe(true)
  expect(t.requests).toHaveLength(1)
  expect(t.requests[0]).toMatchObject({ question: 'Set this up?', primaryLabel: 'Set it up' })
  expect(t.requests[0]!.fields.find((f) => f.key === 'rule')!.value).toBe("When Desktop has more than 30 screenshots, I'll tell you and offer to tidy them into a Screenshots folder. At most once a day.")
  expect(t.automations.service.state().rules[0]).toMatchObject({ name: 'Keep Desktop tidy', origin: 'user', enabled: true })
  expect(t.timers.filter((x) => x.ms === 5 * 60_000)).toHaveLength(1)
  t.automations.service.addFolder(path.join(home, 'Desktop'))
  expect(t.thread.get().messages.filter((m) => m.chips.some((c) => c.id === 'yes'))).toHaveLength(0) // not offered again (and already answered)
})

test('with the real approval gate: Yes on the folder offer publishes one card, and approving it saves the rule', async () => {
  const { createApprovalGate } = await import('../src/approval/gate')
  fs.mkdirSync(path.join(home, 'Desktop'), { recursive: true })
  const published: unknown[] = []
  const gate = createApprovalGate({ publish: (state) => published.push(state), record: () => {}, now: () => clock, armMs: 0 })
  const t = build({ request: (proposal, execute) => gate.request(proposal, execute) })
  t.automations.service.addFolder(path.join(home, 'Desktop'))
  const offer = t.thread.get().messages.find((m) => m.chips.some((c) => c.id === 'yes'))!
  const pending = t.automations.chat.chip(offer.id, 'yes')
  await new Promise((r) => setImmediate(r))
  expect(published).toHaveLength(1)
  const proposal = gate.currentProposal()!
  expect(proposal.question).toBe('Set this up?')
  gate.handle({ id: proposal.id, event: { type: 'approve', version: proposal.version } })
  await pending
  await new Promise((r) => setImmediate(r))
  expect(t.automations.service.state().rules.map((r) => r.name)).toEqual(['Keep Desktop tidy'])
})
