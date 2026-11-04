import type { ModelPricing, ModelProvider } from '@ultron/core'
import { matchExclusion, readBlockReason } from '../screen/exclusions'
import type { ScreenRead } from '../screen/reader'
import type { ScreenReader } from '../screen/readerProcess'
import type { AwarenessAuditEntry } from '../store/audit'
import { findCandidates } from './filter'
import { judgeScreen, type JudgeResult } from './judge'
import { contentKey, frontKey, itemKey } from './keys'
import { AWARENESS_CAP_FRACTION, type CallLimiter } from './limits'
import type { SuggestionStore } from './store'
import type { SuggestionKind } from './types'

export const FRONT_POLL_MS = 2000
/** A window must stay in front this long before it is read, so quick switching reads nothing. */
export const SETTLE_MS = 1500
/** An unchanged window is read again this often, to notice changes inside the page. */
export const HEARTBEAT_MS = 3 * 60_000

export type JudgeSetup =
  | {
      readonly ok: true
      readonly provider: ModelProvider
      readonly modelId: string
      readonly pricing: ModelPricing
    }
  | { readonly ok: false }

export interface AwarenessLoopDeps {
  readonly reader: ScreenReader
  readonly isEnabled: () => boolean
  /** No keyboard or mouse input for a while. */
  readonly isIdle: () => boolean
  /** A quick ask is in flight. */
  readonly isBusy: () => boolean
  readonly userRules: () => readonly string[]
  readonly isOverCapFraction: (fraction: number) => boolean
  readonly judgeSetup: () => JudgeSetup
  readonly record: (entry: AwarenessAuditEntry) => void
  readonly store: SuggestionStore
  readonly limiter: CallLimiter
  /** Ultron's own process id, so his windows are never read as "the screen". */
  readonly ignorePid: number
  readonly newId: () => string
}

export interface AwarenessStats {
  readonly lastReadAt: number | undefined
  readonly modelCalls: number
  readonly spentUsd: number
  readonly pausedUntil: number | undefined
  /** True while a judge call to the model is in flight. */
  readonly judging: boolean
  /** When the spending cap began blocking awareness, if it currently does. */
  readonly cappedSince: number | undefined
}

export interface AwarenessLoop {
  /** One step of the loop; call it every FRONT_POLL_MS. Never throws. */
  tick(now: number): Promise<void>
  /** Stops reading until `untilMs` (use Infinity for "until resumed"); aborts a call in flight and forgets suggestions. */
  pause(untilMs: number): void
  resume(): void
  /** Switched off: aborts a call in flight and forgets suggestions. */
  stop(): void
  stats(): AwarenessStats
}

export function createAwarenessLoop(deps: AwarenessLoopDeps): AwarenessLoop {
  let running = false
  let wasActive = false
  let pausedUntil: number | undefined
  let controller: AbortController | undefined
  let lastFrontKey: string | undefined
  let changedAt = 0
  let pendingRead = false
  let lastFullAt: number | undefined
  let lastReadAt: number | undefined
  let modelCalls = 0
  let spentUsd = 0
  let judging = false
  let cappedSince: number | undefined

  const isPaused = (now: number): boolean => pausedUntil !== undefined && now < pausedUntil
  const isActive = (now: number): boolean => deps.isEnabled() && !isPaused(now)

  function forget(): void {
    controller?.abort()
    controller = undefined
    lastFrontKey = undefined
    pendingRead = false
    lastFullAt = undefined
    deps.store.clear()
  }

  /** Looks at which window is in front. Returns false when nothing more should happen this tick. */
  async function watchFront(now: number): Promise<boolean> {
    const result = await deps.reader.front({ ignorePid: deps.ignorePid })
    if (!isActive(now) || !result.ok) return false
    const { front } = result
    const excluded = matchExclusion({ app: front.app, windowTitle: front.windowTitle, url: null }, deps.userRules())
    if (front.secureInput || excluded) {
      lastFrontKey = undefined
      return false
    }
    const key = frontKey(front)
    if (key !== lastFrontKey) {
      lastFrontKey = key
      changedAt = now
      pendingRead = true
    }
    return true
  }

  function isReadDue(now: number): boolean {
    const settled = pendingRead && now - changedAt >= SETTLE_MS
    const heartbeat = lastFullAt !== undefined && now - lastFullAt >= HEARTBEAT_MS
    return settled || heartbeat
  }

  /** Candidates that are not already showing or cooling down, with their keys. */
  function freshCandidates(read: ScreenRead, now: number): readonly { kind: SuggestionKind; key: string }[] {
    return findCandidates(read)
      .map((kind) => ({ kind, key: itemKey(read, kind) }))
      .filter(({ key }) => !deps.limiter.isCoolingDown(key, now) && !deps.store.has(key, now))
  }

  function auditOf(setupModel: string, result: JudgeResult): AwarenessAuditEntry {
    const outcome = !result.ok ? 'error' : result.judgement === 'none' ? 'none' : 'suggested'
    return {
      type: 'awareness',
      id: deps.newId(),
      modelId: setupModel,
      outcome,
      ...(result.ok && result.judgement !== 'none' ? { kind: result.judgement.kind } : {}),
      ...(result.costUsd === undefined ? {} : { costUsd: result.costUsd }),
    }
  }

  async function readAndJudge(now: number, setup: Extract<JudgeSetup, { ok: true }>): Promise<void> {
    const result = await deps.reader.read({ ignorePid: deps.ignorePid })
    if (!isActive(now) || !result.ok) return
    const { read } = result
    lastReadAt = now
    if (readBlockReason(read, deps.userRules())) return
    const candidates = freshCandidates(read, now)
    const content = contentKey(read)
    if (candidates.length === 0 || deps.limiter.isCoolingDown(content, now)) return
    deps.limiter.record([content, ...candidates.map(({ key }) => key)], now)
    const call = new AbortController()
    controller = call
    judging = true
    const judged = await judgeScreen(
      { provider: setup.provider, pricing: setup.pricing, signal: call.signal },
      { modelId: setup.modelId, read, candidates: candidates.map(({ kind }) => kind) },
    )
    judging = false
    if (controller === call) controller = undefined
    modelCalls += 1
    spentUsd += judged.costUsd ?? 0
    deps.record(auditOf(setup.modelId, judged))
    if (!judged.ok || judged.judgement === 'none' || call.signal.aborted || !isActive(now)) return
    deps.store.add({
      id: deps.newId(),
      itemKey: itemKey(read, judged.judgement.kind),
      kind: judged.judgement.kind,
      title: judged.judgement.title,
      reason: judged.judgement.reason,
      app: read.app.name,
      windowTitle: read.windowTitle,
      createdAt: now,
    })
  }

  async function step(now: number): Promise<void> {
    if (!deps.isEnabled()) {
      if (wasActive) forget()
      wasActive = false
      return
    }
    wasActive = true
    if (isPaused(now) || deps.isIdle() || deps.isBusy()) return
    if (!(await watchFront(now))) return
    if (deps.isOverCapFraction(AWARENESS_CAP_FRACTION)) {
      cappedSince ??= now
      return
    }
    cappedSince = undefined
    if (deps.limiter.canCallNow(now) !== 'ok') return
    if (!isReadDue(now)) return
    // No point reading text that can never be sent (no key, no price): check before reading.
    const setup = deps.judgeSetup()
    if (!setup.ok) return
    pendingRead = false
    lastFullAt = now
    await readAndJudge(now, setup)
  }

  return {
    async tick(now) {
      if (running) return
      running = true
      try {
        await step(now)
      } catch (error) {
        console.error('[ultron] Awareness tick failed', error instanceof Error ? error.name : 'unknown')
      } finally {
        running = false
      }
    },

    pause(untilMs) {
      pausedUntil = untilMs
      forget()
    },

    resume() {
      pausedUntil = undefined
    },

    stop() {
      forget()
      wasActive = false
    },

    stats: () => ({ lastReadAt, modelCalls, spentUsd, pausedUntil, judging, cappedSince }),
  }
}
