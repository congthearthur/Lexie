import type { WatchersState } from '../../automations/service'
import type { WatchersBridge, WatchersReply } from '../../ipc'
import type { Rule } from '../../automations/rule'
import { renderEditor } from './editor'
import { renderNoticed, type UndoBatch } from './noticed'
import { renderRules } from './rules'
import { renderWatcherSettings } from './watcherSettings'

const TABS = ['rules', 'noticed', 'settings'] as const
type Tab = (typeof TABS)[number]

export interface WatchersPage {
  /** Shows the page and loads its state. */
  show(): void
  hide(): void
  /** Opens one noticed item's detail (the notch's Open chip). */
  openNoticed(id: string): void
}

/** The Watchers page: three tabs over one state, re-drawn whole after every change, with focus kept where it was. */
export function mountWatchers(bridge: WatchersBridge, root: HTMLElement): WatchersPage {
  const byId = <T extends HTMLElement>(id: string): T => {
    const element = document.getElementById(id)
    if (!element) throw new Error(`Missing element #${id}`)
    return element as T
  }
  const notice = byId<HTMLParagraphElement>('watchers-notice')
  const panels: Record<Tab, HTMLElement> = { rules: byId('tabpanel-rules'), noticed: byId('tabpanel-noticed'), settings: byId('tabpanel-settings') }
  const tabs: Record<Tab, HTMLButtonElement> = { rules: byId('tab-rules'), noticed: byId('tab-noticed'), settings: byId('tab-settings') }

  let state: WatchersState | undefined
  let active: Tab = 'rules'
  let confirming: string | undefined
  let selected: string | undefined
  let detail: Awaited<ReturnType<WatchersBridge['noticedDetail']>> | null | undefined
  let undoBatches: readonly UndoBatch[] = []
  let confirmingClear = false
  /** The rule form is open: for a new rule (`initial` absent) or an edit. `token` makes each opening a fresh draw. */
  let editing: { readonly initial?: Rule; readonly review?: { readonly note: string }; readonly token: number } | undefined
  let editorToken = 0
  let message: string | undefined
  /** What each tab was last drawn from: a tab is drawn again only when its own data changed, so typing is never wiped by an unrelated change. */
  const drawnFrom: Partial<Record<Tab, string>> = {}
  const redraw = (tab: Tab, from: unknown, drawIt: () => void): void => {
    const key = JSON.stringify(from)
    if (drawnFrom[tab] === key) return
    drawnFrom[tab] = key
    drawIt()
    panels[tab].dataset.rev = String(Number(panels[tab].dataset.rev ?? '0') + 1)
  }

  const say = (text: string, isError: boolean): void => {
    notice.textContent = text
    notice.hidden = false
    notice.classList.toggle('is-error', isError)
  }
  const clearNotice = (): void => {
    notice.hidden = true
  }

  function selectTab(next: Tab, focus = false): void {
    active = next
    for (const tab of TABS) {
      const selected = tab === next
      tabs[tab].setAttribute('aria-selected', String(selected))
      tabs[tab].tabIndex = selected ? 0 : -1
      panels[tab].hidden = !selected
    }
    if (focus) tabs[next].focus()
  }

  function draw(): void {
    if (!state) return
    const focused = document.activeElement instanceof HTMLElement ? document.activeElement.dataset.focus : undefined
    redraw('rules', editing === undefined ? { rules: state.rules, templates: state.templates, builtIns: state.builtIns, confirming } : { editing: editing.token }, () =>
      editing !== undefined ? renderEditor(panels.rules, { state: state!, ...(editing.initial === undefined ? {} : { initial: editing.initial }), ...(editing.review === undefined ? {} : { review: editing.review }), save: (rule) => bridge.saveRule(rule), close: (saved) => {
        editing = undefined
        if (saved) {
          state = saved.state
          say('Rule saved.', false)
        }
        draw()
      } }) : renderRules(panels.rules, state!, {
        draftFromSentence: async (sentence) => {
          const reply = await bridge.draftFromSentence(sentence)
          if (!reply.ok) return reply.reason
          editing = { initial: { ...(reply.rule as unknown as Rule), id: '', createdAt: 0 }, review: { note: `Here is what I understood: ${reply.plain}` }, token: ++editorToken }
          draw()
          return undefined
        },
        newRule: () => {
          editing = { token: ++editorToken }
          draw()
        },
        edit: (id) => {
          const stored = state?.rules.find((item) => item.id === id)
          if (stored === undefined) return
          editing = { initial: stored.rule, token: ++editorToken }
          draw()
        },
        addTemplate: (id) => void apply(bridge.addTemplate(id), 'Added.'),
        setEnabled: (id, enabled) => void apply(bridge.setEnabled(id, enabled)),
        askDelete: (id) => {
          confirming = id
          draw()
        },
        confirmDelete: (id) => {
          confirming = undefined
          void apply(bridge.removeRule(id), 'Rule deleted.')
        },
        keepRule: () => {
          confirming = undefined
          draw()
        },
        confirming,
      }),
    )
    redraw('noticed', { noticed: state.noticed, selected, detail, undoBatches, confirmingClear, message }, () =>
      renderNoticed(panels.noticed, state!, { selected, detail, undo: undoBatches, confirmingClear, message }, {
        open: (id) => void openDetail(id),
        back: () => {
          selected = undefined
          detail = undefined
          message = undefined
          draw()
        },
        setStatus: (id, status) => void apply(bridge.setNoticedStatus(id, status)),
        run: (id) => void runPlan(id),
        askClear: () => {
          confirmingClear = true
          draw()
        },
        confirmClear: () => {
          confirmingClear = false
          selected = undefined
          void apply(bridge.clearNoticed(), 'Cleared.')
        },
        keepAll: () => {
          confirmingClear = false
          draw()
        },
        undo: (batchId) => void undoBatch(batchId),
      }),
    )
    redraw('settings', { taps: state.dailyTaps, quiet: state.quietHours, folders: state.folders }, () =>
      renderWatcherSettings(panels.settings, state!, {
        saveTaps: (taps) => void apply(bridge.saveSettings({ dailyTaps: taps }), 'Saved.'),
        saveQuiet: (quiet) => void apply(bridge.saveSettings({ quietHours: quiet }), 'Saved.'),
        addFolder: () => void apply(bridge.addFolder()),
        removeFolder: (path) => void apply(bridge.removeFolder(path), 'Folder removed.'),
      }),
    )
    if (focused !== undefined) panels[active].querySelector<HTMLElement>(`[data-focus="${CSS.escape(focused)}"]`)?.focus()
  }

  async function openDetail(id: string): Promise<void> {
    selected = id
    detail = undefined
    message = undefined
    draw()
    detail = (await bridge.noticedDetail(id)) ?? null
    draw()
  }

  async function refreshUndo(): Promise<void> {
    undoBatches = await bridge.undoList()
  }

  async function runPlan(id: string): Promise<void> {
    const result = await bridge.runProposal(id)
    const says = { done: 'Done.', denied: 'Okay, nothing was changed.', failed: "That didn't go through.", gone: 'That plan is no longer available. Lexie forgets plans when she restarts.' } as const
    message = says[result]
    state = await bridge.state()
    await refreshUndo()
    draw()
  }

  async function undoBatch(batchId: string): Promise<void> {
    const result = await bridge.undo(batchId)
    message = `Restored ${result.restored}, skipped ${result.skipped}.`
    await refreshUndo()
    draw()
  }

  async function apply(pending: Promise<WatchersReply>, success?: string): Promise<void> {
    const reply = await pending
    if (!reply.ok) {
      say(reply.reason, true)
      return
    }
    state = reply.state
    if (success === undefined) clearNotice()
    else say(success, false)
    draw()
  }

  for (const tab of TABS) {
    tabs[tab].addEventListener('click', () => selectTab(tab))
    tabs[tab].addEventListener('keydown', (event) => {
      const at = TABS.indexOf(tab)
      const moves: Record<string, number> = { ArrowRight: (at + 1) % TABS.length, ArrowLeft: (at + TABS.length - 1) % TABS.length, Home: 0, End: TABS.length - 1 }
      const next = moves[event.key]
      if (next === undefined) return
      event.preventDefault()
      selectTab(TABS[next]!, true)
    })
  }
  selectTab('rules')

  return {
    show() {
      root.hidden = false
      clearNotice()
      void Promise.all([bridge.state(), bridge.undoList()]).then(([fresh, batches]) => {
        state = fresh
        undoBatches = batches
        draw()
      })
    },
    hide() {
      root.hidden = true
    },
    openNoticed(id) {
      root.hidden = false
      selectTab('noticed')
      void Promise.all([bridge.state(), bridge.undoList()]).then(([fresh, batches]) => {
        state = fresh
        undoBatches = batches
        void openDetail(id)
      })
    },
  }
}
