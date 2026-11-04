import { computeNotchLayout, headCentre, type DisplayGeometry, type NotchLayout, type Rect } from './layout'
import { notchMode } from './mode'
import type { Cutout, NotchMode, NotchView } from './view'

/** How often the pointer is checked while the pill shows. */
export const POINTER_SAMPLE_MS = 50
/** A new suggestion makes Ultron look happy for this long. */
export const JUST_SUGGESTED_MS = 3000
/** The spending cap starting to block him makes him angry for this long. */
export const CAPPED_ANGRY_MS = 2500
const RELOAD_GAP_MS = 10_000
const POINTER_RANGE = { x: 260, y: 200 }

/** What the notch needs to know about awareness. Never any suggestion text. */
export interface NotchSource {
  readonly on: () => boolean
  readonly paused: () => boolean
  readonly count: () => number
  readonly judging: () => boolean
  readonly cappedSince: () => number | undefined
  /** Store changes, settings changes, and a slow tick while awareness is on. */
  readonly subscribe: (listener: () => void) => () => void
}

/** The parts of the notch window the controller uses, so it can be tested without Electron. */
export interface NotchWindowPort {
  setBounds(rect: Rect): void
  showInactive(): void
  hide(): void
  send(view: NotchView): void
  sendPointer(offset: { readonly dx: number; readonly dy: number } | null): void
  reload(): void
}

export interface NotchControllerDeps {
  readonly source: NotchSource
  readonly window: NotchWindowPort
  readonly displayAtPointer: () => DisplayGeometry
  readonly cursor: () => { readonly x: number; readonly y: number }
  readonly reducedMotion: () => boolean
  readonly now: () => number
  readonly setTimer: (fn: () => void, ms: number) => unknown
  readonly clearTimer: (handle: unknown) => void
}

export interface NotchController {
  update(): void
  pageReady(): void
  pageGone(): void
  displaysChanged(): void
  dispose(): void
}

export interface ViewInput {
  readonly mode: NotchMode
  readonly count: number
  readonly judging: boolean
  readonly msSinceNewSuggestion: number | undefined
  readonly msSinceCapped: number | undefined
  readonly cutout: Cutout | null
}

/** Real states drive the face; otherwise the page runs its own personality cycle. */
export function buildNotchView(input: ViewInput): NotchView {
  const recent = (ms: number | undefined, limit: number): boolean => ms !== undefined && ms < limit
  const expression = input.judging
    ? 'thinking'
    : recent(input.msSinceCapped, CAPPED_ANGRY_MS)
      ? 'angry'
      : recent(input.msSinceNewSuggestion, JUST_SUGGESTED_MS)
        ? 'happy'
        : 'auto'
  return { mode: input.mode, count: input.count, expression, cutout: input.cutout }
}

const sameView = (a: NotchView | undefined, b: NotchView): boolean => JSON.stringify(a) === JSON.stringify(b)
const clamp1 = (value: number): number => Math.min(1, Math.max(-1, value))
const round = (value: number): number => Math.round(value * 100) / 100

export function createNotchController(deps: NotchControllerDeps): NotchController {
  let mode: NotchMode = 'hidden'
  let layout: NotchLayout | undefined
  let layoutDirty = true
  let shown = false
  let lastView: NotchView | undefined
  let lastCount = 0
  let newSuggestionAt: number | undefined
  let lastPointer: string | undefined
  let lastReload = -Infinity
  let reloadPending = false
  let sampler: unknown
  const expiryTimers = new Set<unknown>()

  const later = (ms: number): void => {
    const handle = deps.setTimer(() => {
      expiryTimers.delete(handle)
      update()
    }, ms)
    expiryTimers.add(handle)
  }

  function samplePointer(): void {
    sampler = undefined
    if (mode !== 'pill' || !layout) return
    const head = headCentre(layout)
    const at = deps.cursor()
    const offset = { dx: round(clamp1((at.x - head.x) / POINTER_RANGE.x)), dy: round(clamp1((at.y - head.y) / POINTER_RANGE.y)) }
    const key = `${offset.dx},${offset.dy}`
    if (key !== lastPointer) {
      lastPointer = key
      deps.window.sendPointer(offset)
    }
    sampler = deps.setTimer(samplePointer, POINTER_SAMPLE_MS)
  }

  function syncSampling(): void {
    const wanted = mode === 'pill' && !deps.reducedMotion()
    if (wanted && sampler === undefined) sampler = deps.setTimer(samplePointer, POINTER_SAMPLE_MS)
    if (!wanted && sampler !== undefined) {
      deps.clearTimer(sampler)
      sampler = undefined
      lastPointer = undefined
    }
  }

  function trackCount(count: number, now: number): void {
    if (count > lastCount) {
      newSuggestionAt = now
      later(JUST_SUGGESTED_MS)
    }
    lastCount = count
  }

  function msSinceCapped(now: number): number | undefined {
    const since = deps.source.cappedSince()
    if (since === undefined) return undefined
    const elapsed = now - since
    if (elapsed < CAPPED_ANGRY_MS && lastView?.expression !== 'angry') later(CAPPED_ANGRY_MS - elapsed)
    return elapsed
  }

  function show(next: Exclude<NotchMode, 'hidden'>): void {
    if (next !== mode || layoutDirty || !layout) {
      layout = computeNotchLayout(next, deps.displayAtPointer())
      layoutDirty = false
      deps.window.setBounds(layout.rect)
    }
    if (!shown) {
      deps.window.showInactive()
      shown = true
    }
  }

  function reload(): void {
    lastReload = deps.now()
    deps.window.reload()
  }

  function update(): void {
    const now = deps.now()
    const count = deps.source.count()
    const next = notchMode({ awarenessOn: deps.source.on(), paused: deps.source.paused(), suggestionCount: count })
    trackCount(count, now)
    if (next === 'hidden') {
      if (shown) {
        // tell the page first, so it stops animating and never flashes a stale frame when shown again
        deps.window.send({ mode: 'hidden', count: 0, expression: 'auto', cutout: null })
        deps.window.hide()
      }
      shown = false
      mode = next
      lastView = undefined
      syncSampling()
      return
    }
    show(next)
    mode = next
    const view = buildNotchView({
      mode,
      count,
      judging: deps.source.judging(),
      msSinceNewSuggestion: newSuggestionAt === undefined ? undefined : now - newSuggestionAt,
      msSinceCapped: msSinceCapped(now),
      cutout: layout?.cutout ?? null,
    })
    if (!sameView(lastView, view)) {
      lastView = view
      deps.window.send(view)
    }
    syncSampling()
  }

  return {
    update,
    pageReady() {
      if (shown && lastView) deps.window.send(lastView)
    },
    pageGone() {
      lastPointer = undefined // the new page needs the pointer again
      if (reloadPending) return
      const wait = lastReload + RELOAD_GAP_MS - deps.now()
      if (wait <= 0) return reload()
      // never drop a crash: reload as soon as the gap allows
      reloadPending = true
      const handle = deps.setTimer(() => {
        expiryTimers.delete(handle)
        reloadPending = false
        reload()
      }, wait)
      expiryTimers.add(handle)
    },
    displaysChanged() {
      layoutDirty = true
      update()
    },
    dispose() {
      for (const handle of expiryTimers) deps.clearTimer(handle)
      expiryTimers.clear()
      if (sampler !== undefined) deps.clearTimer(sampler)
      sampler = undefined
    },
  }
}
