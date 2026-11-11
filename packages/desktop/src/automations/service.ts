import type { ConnectorRegistry } from '@ultron/core'
import type { GateResult } from '../approval/gate'
import type { Result, Settings } from '../store/settings'
import { describeRule } from './describe'
import type { Surfaced } from './engine'
import type { NoticedStatus, NoticedStore } from './noticed'
import { isGatedKind, type ProposalRequest } from './proposal'
import type { Rule, RuleCheck } from './rule'
import type { RuleStore } from './ruleStore'
import { builtIns, ruleFromTemplate, TEMPLATES, type BuiltIn } from './templates'
import type { UndoLog } from './undo'

export interface WatchersState {
  readonly rules: readonly { readonly id: string; readonly name: string; readonly summary: string; readonly enabled: boolean; readonly origin: 'template' | 'user'; readonly problem?: string; readonly lastRun?: number; /** The rule itself, for the editor. */ readonly rule: Rule }[]
  readonly templates: readonly { readonly id: string; readonly name: string; readonly summary: string }[]
  readonly builtIns: readonly BuiltIn[]
  readonly noticed: readonly { readonly id: string; readonly ruleId: string; readonly title: string; readonly status: NoticedStatus; readonly at: number; readonly hasDetail: boolean; readonly hasProposal: boolean }[]
  readonly triggers: readonly { readonly connector: string; readonly name: string; readonly description: string; readonly fields: readonly { readonly key: string; readonly type: 'string' | 'number' | 'boolean' }[] }[]
  readonly tools: readonly { readonly connector: string; readonly tool: string; readonly description: string; readonly gated: boolean; readonly fields: readonly { readonly key: string; readonly type: 'string' | 'number' | 'boolean' }[] }[]
  readonly folders: readonly string[]
  readonly dailyTaps: number
  readonly quietHours: { readonly start: string; readonly end: string } | null
}

export interface NoticedDetail {
  readonly title: string
  readonly detail?: string
  readonly ruleName?: string
  readonly hasProposal: boolean
}

export interface AutomationService {
  state(): WatchersState
  addTemplate(id: string): RuleCheck
  /** A new rule (no id) or an edit (the id of an existing one). The owner's rule; templates keep their origin on edit. */
  saveRule(raw: unknown): RuleCheck
  setEnabled(id: string, enabled: boolean): void
  removeRule(id: string): void
  /** Remembers what a noticed item would do, so the app can offer its plan. Called for every noticed item. */
  registerNoticed(item: Surfaced): void
  noticedDetail(id: string): NoticedDetail | undefined
  setNoticedStatus(id: string, status: NoticedStatus): void
  clearNoticed(): void
  /** Opens the real approval card for a noticed item's plan. 'gone' when there is no plan any more (for example after a restart). */
  runProposal(noticedId: string): Promise<GateResult | 'gone'>
  undoList(): ReturnType<UndoLog['list']>
  undo(id: string): ReturnType<UndoLog['undo']>
  setSettings(patch: { readonly dailyTaps?: number; readonly quietHours?: { readonly start: string; readonly end: string } | null }): Result<void>
  addFolder(path: string): Result<void>
  removeFolder(path: string): void
}

export interface AutomationServiceDeps {
  readonly rules: RuleStore
  readonly noticed: NoticedStore
  readonly registry: () => ConnectorRegistry
  readonly undo: UndoLog
  readonly getSettings: () => Settings
  readonly updateSettings: (patch: Partial<Settings>) => Result<Settings>
  /** Shows the approval card for one tool call and carries it out if approved. */
  readonly runProposal: (request: ProposalRequest) => Promise<GateResult | 'gone'>
  readonly isDirectory: (path: string) => boolean
  /** A folder was added for the first time. */
  readonly onFolderAdded?: (path: string) => void
  readonly now: () => number
  readonly newId: () => string
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const okVoid = (checked: Result<unknown>): Result<void> => (checked.ok ? { ok: true, value: undefined } : checked)

export function createAutomationService(deps: AutomationServiceDeps): AutomationService {
  /** noticed id -> the plan it would run. Memory only. */
  const proposals = new Map<string, ProposalRequest>()
  const triggerWords = (connector: string, name: string): string | undefined => deps.registry().findTrigger(connector, name)?.trigger.description

  const state = (): WatchersState => {
    const settings = deps.getSettings()
    const noticed = deps.noticed.list()
    return {
      rules: deps.rules.list().map(({ rule, problem }) => {
        const last = noticed.filter((item) => item.ruleId === rule.id).reduce((latest, item) => Math.max(latest, item.at), 0)
        return {
          id: rule.id, name: rule.name, summary: problem === undefined ? describeRule(rule, triggerWords) : problem, enabled: rule.enabled, origin: rule.origin,
          ...(problem === undefined ? {} : { problem }), ...(last > 0 ? { lastRun: last } : {}), rule,
        }
      }),
      templates: TEMPLATES.map(({ id, name, summary }) => ({ id, name, summary })),
      builtIns: builtIns(settings),
      noticed: noticed.map((item) => ({ id: item.id, ruleId: item.ruleId, title: item.title, status: item.status, at: item.at, hasDetail: item.detail !== undefined, hasProposal: proposals.has(item.id) })),
      triggers: deps.registry().triggers().map(({ connector, trigger }) => ({
        connector, name: trigger.name, description: trigger.description,
        fields: Object.entries(trigger.input.properties).map(([key, field]) => ({ key, type: field.type })),
      })),
      tools: deps.registry().tools().map(({ connector, tool }) => ({ connector: connector.id, tool: tool.name, description: tool.description, gated: isGatedKind(tool.kind), fields: Object.entries(tool.input.properties).map(([key, field]) => ({ key, type: field.type })) })),
      folders: settings.fileFolders,
      dailyTaps: settings.automationDailyTaps,
      quietHours: settings.automationQuietHours,
    }
  }

  return {
    state,
    addTemplate(id) {
      const template = TEMPLATES.find((item) => item.id === id)
      if (!template) return { ok: false, reason: 'There is no such template.' }
      if (deps.rules.list().some(({ rule }) => rule.origin === 'template' && rule.name === template.name)) return { ok: false, reason: 'You already added that one.' }
      return deps.rules.save(ruleFromTemplate(template, deps.newId(), deps.now()))
    },
    saveRule(raw) {
      if (!isRecord(raw)) return { ok: false, reason: 'A rule must be an object.' }
      const existing = typeof raw.id === 'string' ? deps.rules.get(raw.id)?.rule : undefined
      const candidate = {
        ...raw,
        id: existing?.id ?? deps.newId(),
        origin: existing?.origin ?? 'user',
        createdAt: existing?.createdAt ?? deps.now(),
        ...(raw.enabled === undefined ? { enabled: true } : {}),
      }
      return deps.rules.save(candidate as unknown as Rule)
    },
    setEnabled: (id, enabled) => deps.rules.setEnabled(id, enabled),
    removeRule: (id) => deps.rules.remove(id),
    registerNoticed(item) {
      if (item.proposal !== undefined) proposals.set(item.noticedId, { connector: item.proposal.connector, tool: item.proposal.tool, input: item.proposal.input })
    },
    noticedDetail(id) {
      const item = deps.noticed.list().find((entry) => entry.id === id)
      if (!item) return undefined
      const ruleName = deps.rules.get(item.ruleId)?.rule.name
      return { title: item.title, ...(item.detail === undefined ? {} : { detail: item.detail }), ...(ruleName === undefined ? {} : { ruleName }), hasProposal: proposals.has(id) }
    },
    setNoticedStatus: (id, status) => deps.noticed.setStatus(id, status),
    clearNoticed() {
      deps.noticed.clear()
      proposals.clear()
    },
    async runProposal(noticedId) {
      const request = proposals.get(noticedId)
      if (!request) return 'gone'
      const result = await deps.runProposal(request)
      if (result === 'done' || result === 'gone') proposals.delete(noticedId)
      if (result === 'done') deps.noticed.setStatus(noticedId, 'done')
      return result
    },
    undoList: () => deps.undo.list(),
    undo: (id) => deps.undo.undo(id),
    setSettings(patch) {
      return okVoid(deps.updateSettings({
        ...(patch.dailyTaps === undefined ? {} : { automationDailyTaps: patch.dailyTaps }),
        ...(patch.quietHours === undefined ? {} : { automationQuietHours: patch.quietHours }),
      }))
    },
    addFolder(path) {
      const current = deps.getSettings().fileFolders
      if (current.includes(path)) return { ok: true, value: undefined }
      if (path !== '/' && !deps.isDirectory(path)) return { ok: false, reason: 'That is not a folder on this Mac.' }
      const added = okVoid(deps.updateSettings({ fileFolders: [...current, path] }))
      if (added.ok) deps.onFolderAdded?.(path)
      return added
    },
    removeFolder(path) {
      deps.updateSettings({ fileFolders: deps.getSettings().fileFolders.filter((folder) => folder !== path) })
    },
  }
}
