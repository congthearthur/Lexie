import Anthropic from '@anthropic-ai/sdk'
import { createClaudeProvider, fromSdkClient, getPricing, selectModel } from '@ultron/core'
import { powerMonitor } from 'electron'
import { createAwarenessLoop, FRONT_POLL_MS, type JudgeSetup } from './awareness/loop'
import { createCallLimiter, type CallLimiter } from './awareness/limits'
import { createPauseControl, type PauseOption } from './awareness/pause'
import { createPowerGate } from './awareness/power'
import { createSuggestionStore, type SuggestionStore } from './awareness/store'
import { buildAwarenessView, type AwarenessView } from './awareness/view'
import type { NotchSource } from './notch/controller'
import { AWARENESS_TIER, MODEL_ROUTES } from './ask/config'
import type { ScreenReader } from './screen/readerProcess'
import type { Services } from './services'
import { isAwarenessOn, type Settings } from './store/settings'

/** Awareness skips its turn when the user has not touched the Mac for this long. */
export const IDLE_SKIP_SECONDS = 120

export interface AwarenessMainDeps {
  readonly services: () => Services
  readonly reader: ScreenReader
  readonly isBusy: () => boolean
  /** Unpackaged builds show the suggestions list in Settings. */
  readonly debug: boolean
}

export interface AwarenessMain {
  readonly onSettingsChanged: (settings: Settings) => void
  readonly view: () => AwarenessView
  /** What the notch needs: state only, never suggestion text. */
  readonly notchSource: Omit<NotchSource, 'approval' | 'approvalDoneAt'>
  /** What the notch panel needs to turn suggestions into messages and answer them. */
  readonly suggestionStore: SuggestionStore
  readonly limiter: CallLimiter
  /** The user's own pause (Home): not cancelled by locking or unlocking the screen. */
  readonly pause: (option: PauseOption) => void
  readonly resume: () => void
  /** When the user's pause ends, or undefined if none is running. */
  readonly userPausedUntil: () => number | undefined
  /** Development builds only: adds one sample suggestion so the pill can be seen without waiting. */
  readonly addSample: () => void
  readonly dispose: () => void
}

/** While awareness is on, the notch is told this often (catches expiry, judging and pause ends). */
export const NOTCH_TICK_MS = 1000

export function registerAwareness(deps: AwarenessMainDeps): AwarenessMain {
  let settings = deps.services().getSettings()
  let timer: ReturnType<typeof setInterval> | undefined
  let notchTimer: ReturnType<typeof setInterval> | undefined
  const notchListeners = new Set<() => void>()
  const notify = (): void => {
    for (const listener of notchListeners) {
      try {
        listener()
      } catch (error) {
        console.error('[ultron] Notch listener failed', error instanceof Error ? error.name : 'unknown')
      }
    }
  }
  const store = createSuggestionStore()
  const limiter = createCallLimiter()
  store.subscribe(notify)

  // Each call builds its own client from the current key, so a changed or removed key applies at once.
  const judgeSetup = (): JudgeSetup => {
    const selection = selectModel(MODEL_ROUTES, AWARENESS_TIER, 'personal')
    if (!selection.ok) return { ok: false }
    const { modelId } = selection.route
    const pricing = getPricing(modelId)
    if (pricing === undefined) return { ok: false }
    try {
      const credentials = deps.services().apiKey()
      if (!credentials) return { ok: false }
      const client = fromSdkClient(new Anthropic({ apiKey: credentials.key }))
      return { ok: true, provider: createClaudeProvider(client, { refusalFallback: false }), modelId, pricing }
    } catch (error) {
      console.error('[ultron] Awareness could not set up the model', error instanceof Error ? error.name : 'unknown')
      return { ok: false }
    }
  }

  const loop = createAwarenessLoop({
    reader: deps.reader,
    isEnabled: () => isAwarenessOn(settings),
    isIdle: () => powerMonitor.getSystemIdleTime() >= IDLE_SKIP_SECONDS,
    isBusy: deps.isBusy,
    userRules: () => settings.screenExclusions,
    isOverCapFraction: (fraction) => deps.services().isOverCapFraction(fraction),
    judgeSetup,
    record: (entry) => deps.services().recordAudit(entry),
    store,
    limiter,
    ignorePid: process.pid,
    newId: () => crypto.randomUUID(),
  })

  /** The timer only runs while awareness is on, so "off" costs nothing at all. */
  const sync = (): void => {
    const on = isAwarenessOn(settings)
    if (on && timer === undefined) {
      timer = setInterval(() => {
        loop.tick(Date.now()).catch((error: unknown) => {
          console.error('[ultron] Awareness tick failed', error instanceof Error ? error.name : 'unknown')
        })
      }, FRONT_POLL_MS)
      notchTimer = setInterval(notify, NOTCH_TICK_MS)
    } else if (!on && timer !== undefined) {
      clearInterval(timer)
      clearInterval(notchTimer)
      timer = undefined
      notchTimer = undefined
      loop.stop()
    }
    notify()
  }

  const pauseControl = createPauseControl({ loop, now: () => Date.now(), notify })
  // locking the screen or sleeping pauses awareness, but never cancels a pause the user chose
  const power = createPowerGate({
    pause: () => pauseControl.setPowerPaused(true),
    resume: () => pauseControl.setPowerPaused(false),
  })
  const lock = (): void => power.lock()
  const unlock = (): void => power.unlock()
  const suspend = (): void => power.suspend()
  const wake = (): void => power.wake()
  powerMonitor.on('lock-screen', lock)
  powerMonitor.on('unlock-screen', unlock)
  powerMonitor.on('suspend', suspend)
  powerMonitor.on('resume', wake)
  sync()

  return {
    onSettingsChanged(next) {
      settings = next
      sync()
    },
    suggestionStore: store,
    limiter,
    pause: pauseControl.pauseFor,
    resume: pauseControl.resume,
    userPausedUntil: pauseControl.userPausedUntil,
    notchSource: {
      on: () => isAwarenessOn(settings),
      paused: () => {
        const until = loop.stats().pausedUntil
        return until !== undefined && Date.now() < until
      },
      count: () => store.list(Date.now()).length,
      judging: () => loop.stats().judging,
      cappedSince: () => loop.stats().cappedSince,
      calm: () => false,
      peekTitle: () => store.list(Date.now())[0]?.title,
      subscribe(listener) {
        notchListeners.add(listener)
        return () => notchListeners.delete(listener)
      },
    },
    addSample() {
      if (!deps.debug) return
      store.add({
        id: crypto.randomUUID(),
        itemKey: `sample-${Date.now()}`,
        kind: 'summary',
        title: 'Summarise this document',
        reason: 'A long PDF is open',
        app: 'Preview',
        windowTitle: 'Sample',
        createdAt: Date.now(),
      })
    },
    view: () => {
      const now = Date.now()
      return buildAwarenessView({
        on: isAwarenessOn(settings),
        stats: loop.stats(),
        suggestions: store.list(now),
        debug: deps.debug,
        now,
      })
    },
    dispose() {
      if (timer !== undefined) clearInterval(timer)
      if (notchTimer !== undefined) clearInterval(notchTimer)
      timer = undefined
      notchTimer = undefined
      notchListeners.clear()
      loop.stop()
      powerMonitor.off('lock-screen', lock)
      powerMonitor.off('unlock-screen', unlock)
      powerMonitor.off('suspend', suspend)
      powerMonitor.off('resume', wake)
    },
  }
}
