import path from 'node:path'
import { ToolError, validateInput, type ActionProposal, type Connector, type ConnectorRegistry, type GatedTool, type ToolContext } from '@ultron/core'
import type { GateResult } from '../approval/gate'
import type { ThreadStore } from '../chat/thread'
import { createFilesClient } from '../connectors/files/client'
import { createFilesConnector } from '../connectors/files/connector'
import type { NotchSource } from '../notch/controller'
import type { AuditEntry } from '../store/audit'
import type { FileIo } from '../store/secrets'
import type { Result, Settings } from '../store/settings'
import { createAutomationChat, type AutomationChat } from './chat'
import { createAutomationsConnector } from './connector'
import { describeRule } from './describe'
import { createAutomationEngine, type AutomationEngine } from './engine'
import { createAutomationLedger } from './ledger'
import { createNoticedStore } from './noticed'
import { createFolderOffers } from './offers'
import { isGatedKind, type ProposalRequest } from './proposal'
import { createSentenceDrafter, type SentenceModel } from './ruleFromSentence'
import { createRuleStore } from './ruleStore'
import { createAutomationService, type AutomationService } from './service'
import { createAutomationSuggestions, withAutomationSuggestions, type AutomationSuggestions } from './suggestions'
import { createUndoLog } from './undo'

export interface AutomationsDeps {
  readonly userDataDir: string
  readonly homeDir: string
  /** Owner-only file with atomic replace (fsFileIo in the app). */
  readonly io: (file: string) => FileIo
  readonly hash: (text: string) => string
  readonly now: () => number
  readonly newId: () => string
  /** The registry the agent uses, which includes this module's connectors. Read lazily: it exists after `createAutomations` returns. */
  readonly registry: () => ConnectorRegistry
  readonly settings: { readonly get: () => Settings; readonly update: (patch: Partial<Settings>) => Result<Settings> }
  /** Lexie is paused or asleep: nothing is checked. */
  readonly isPaused: () => boolean
  readonly thread: ThreadStore
  readonly audit: (entry: AuditEntry) => void
  /** The approval gate: shows the card and runs `execute` only with what was approved. */
  readonly request: (proposal: ActionProposal, execute: (approved: ActionProposal) => Promise<void>) => Promise<GateResult>
  /** Brings the app forward on one noticed item. */
  readonly openInApp: (noticedId: string) => void
  /** Brings the notch panel up (an offer was posted in the chat). */
  readonly showChat?: () => void
  readonly sentenceModel: () => SentenceModel | undefined
  readonly isOverCap: () => boolean
  readonly isDirectory: (path: string) => boolean
  /** Moves a file to the system Trash (Electron's shell.trashItem). */
  readonly trashItem?: (path: string) => Promise<void>
  readonly setTimer: (fn: () => void, ms: number) => unknown
  readonly clearTimer: (timer: unknown) => void
  readonly context: () => ToolContext
  /** False where there is no Files connector (not macOS): no connectors, and the engine never starts. */
  readonly enabled?: boolean
}

export interface Automations {
  /** Connectors to add to the agent's registry. */
  readonly connectors: readonly Connector[]
  readonly service: AutomationService
  readonly chat: AutomationChat
  readonly suggestions: AutomationSuggestions
  readonly engine: AutomationEngine
  readonly drafter: { draft(sentence: string): ReturnType<ReturnType<typeof createSentenceDrafter>['draft']> }
  /** Starts the engine when a rule is on, stops it when none is. Call once the registry exists; it follows the rules after that. */
  apply(): void
  dispose(): void
  /** Wraps the notch's source so a waiting item shows the notch. */
  source(plain: Omit<NotchSource, 'approval' | 'approvalDoneAt'>): Omit<NotchSource, 'approval' | 'approvalDoneAt'>
}

const FILE = {
  rules: 'automations.json',
  ledger: 'automations-ledger.json',
  noticed: 'automations-noticed.json',
  undo: 'automations-undo.json',
} as const

export function createAutomations(deps: AutomationsDeps): Automations {
  const enabled = deps.enabled ?? true
  const file = (name: string): string => path.join(deps.userDataDir, name)
  const ledgerIo = deps.io(file(FILE.ledger))

  const filesClient = createFilesClient({ roots: () => deps.settings.get().fileFolders, trashDir: path.join(deps.homeDir, '.Trash'), home: deps.homeDir, ...(deps.trashItem === undefined ? {} : { trashItem: deps.trashItem }) })
  const undo = createUndoLog({ io: deps.io(file(FILE.undo)), client: filesClient, now: deps.now, newId: deps.newId })
  const rules = createRuleStore({ io: deps.io(file(FILE.rules)), registry: deps.registry, keepCopy: (text) => deps.io(file(`${FILE.rules}.bad`)).write(text) })
  const connectors: readonly Connector[] = enabled ? [createFilesConnector(filesClient, undo, { now: deps.now }), createAutomationsConnector({ rules, registry: deps.registry, newId: deps.newId, now: deps.now })] : []
  const noticed = createNoticedStore({ io: deps.io(file(FILE.noticed)), now: deps.now, newId: deps.newId })
  const ledger = createAutomationLedger({ load: () => ledgerIo.read() ?? undefined, save: (text) => ledgerIo.write(text), now: deps.now, hash: deps.hash })
  const suggestions = createAutomationSuggestions({ now: deps.now })

  /** Shows the owner's card for one tool call from a rule's do step and carries it out only if approved. */
  async function runProposal(request: ProposalRequest): Promise<GateResult | 'gone'> {
    const found = deps.registry().find(`${request.connector}_${request.tool}`)
    if (!found || !isGatedKind(found.tool.kind)) return 'gone'
    const checked = validateInput(found.tool.input, request.input)
    if (!checked.ok) return 'gone'
    const tool = found.tool as GatedTool
    const context = deps.context()
    let proposal: ActionProposal
    try {
      proposal = { ...(await tool.propose(checked.value, context)), id: deps.newId(), version: 1, kind: tool.kind, dataClass: tool.dataClass }
    } catch (error) {
      if (error instanceof ToolError) return 'gone' // for example: there is nothing left to tidy
      console.error('[ultron] Automation plan failed', error instanceof Error ? error.name : 'unknown')
      return 'failed'
    }
    const verdict = await deps.request(proposal, async (approved) => {
      const values = Object.fromEntries(approved.fields.map((field) => [field.key, field.value]))
      const result = await tool.commit(values, context, checked.value)
      if (!result.ok) throw new Error('commit failed')
    })
    deps.audit({ type: 'tool', id: deps.newId(), connector: request.connector, tool: request.tool, kind: tool.kind, outcome: verdict === 'done' ? 'approved' : verdict === 'denied' ? 'denied' : 'failed' })
    return verdict
  }

  let offers: ReturnType<typeof createFolderOffers> | undefined
  const service = createAutomationService({
    onFolderAdded: (folder) => offers?.folderAdded(folder),
    rules, noticed, registry: deps.registry, undo, now: deps.now, newId: deps.newId,
    getSettings: deps.settings.get, updateSettings: deps.settings.update, runProposal, isDirectory: deps.isDirectory,
  })
  const engine = createAutomationEngine({
    rules, registry: deps.registry, ledger, noticed,
    surface: (item) => suggestions.enqueue(item),
    onNoticed: (item) => service.registerNoticed(item),
    settings: () => ({ dailyTaps: deps.settings.get().automationDailyTaps, quietHours: deps.settings.get().automationQuietHours }),
    isActive: () => enabled && !deps.isPaused(),
    audit: deps.audit, now: deps.now, newId: deps.newId, setTimer: deps.setTimer, clearTimer: deps.clearTimer, context: deps.context,
  })
  const chat = createAutomationChat({
    thread: deps.thread, store: suggestions, noticed, ledger, now: deps.now, newId: deps.newId, openInApp: deps.openInApp,
    explain: (ruleId) => {
      const stored = rules.get(ruleId)
      if (!stored) return 'One of your rules noticed this.'
      const words = (connector: string, name: string): string | undefined => deps.registry().findTrigger(connector, name)?.trigger.description
      return `Your rule “${stored.rule.name}” noticed this. ${stored.problem === undefined ? describeRule(stored.rule, words) : ''}`.trim()
    },
  })
  offers = createFolderOffers({
    thread: deps.thread, now: deps.now, newId: deps.newId, ...(deps.showChat === undefined ? {} : { onOffered: deps.showChat }),
    isWatched: (name) => rules.list().some(({ rule }) => rule.trigger.params.folder === name),
    propose: runProposal,
  })
  const folderOffers = offers
  suggestions.subscribe(chat.sync)
  const drafter = createSentenceDrafter({ model: deps.sentenceModel, registry: deps.registry, newId: deps.newId, isOverCap: deps.isOverCap, audit: deps.audit })

  const apply = (): void => {
    if (enabled && rules.active().length > 0) engine.start()
    else engine.stop()
  }
  const stopFollowing = rules.subscribe(apply)

  return {
    connectors, service, chat: { sync: chat.sync, chip: async (messageId, which) => (await chat.chip(messageId, which)) || folderOffers.chip(messageId, which) }, suggestions, engine, drafter, apply,
    dispose() {
      stopFollowing()
      engine.stop()
    },
    source: (plain) => withAutomationSuggestions(plain, suggestions, () => enabled),
  }
}
