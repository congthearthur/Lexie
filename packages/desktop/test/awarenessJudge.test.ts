import type { ModelPricing, ModelProvider, ModelRequest, StreamEvent } from '@ultron/core'
import { afterEach, describe, expect, test, vi } from 'vitest'
import {
  buildJudgeRequest,
  judgeScreen,
  JUDGE_MAX_TEXT_CHARS,
  JUDGE_MAX_TOKENS,
  MAX_REASON_CHARS,
  MAX_TITLE_CHARS,
  parseJudgement,
} from '../src/awareness/judge'
import type { ScreenRead } from '../src/screen/reader'

const usage = { inputTokens: 2000, outputTokens: 100, cacheReadTokens: 0, cacheWriteTokens: 0 }
const pricing: ModelPricing = { inputPerMTok: 0.1, outputPerMTok: 0.5, cacheReadPerMTok: 0.01, cacheWritePerMTok: 0.125 }
const COST = (2000 * 0.1 + 100 * 0.5) / 1_000_000

const read = (overrides: Partial<ScreenRead> = {}): ScreenRead => ({
  app: { name: 'Mail', bundleId: 'com.apple.mail', pid: 1 },
  windowTitle: 'Inbox',
  url: null,
  source: 'ax',
  text: 'Hello Marie, can you confirm the renewal terms by Friday? '.repeat(10),
  truncated: false,
  visibleWindows: [],
  ...overrides,
})

const good = '{"suggest":true,"kind":"reply","title":"Draft a reply","reason":"Unanswered email from Marie"}'

function providerOf(text: string, stopReason: 'end_turn' | 'refusal' | 'max_tokens' = 'end_turn') {
  const requests: ModelRequest[] = []
  const provider: ModelProvider = {
    id: 'fake',
    async *stream(request) {
      requests.push(request)
      const events: StreamEvent[] = [{ type: 'text', text }, { type: 'done', stopReason, usage }]
      yield* events
    },
  }
  return { provider, requests }
}

const signal = () => new AbortController().signal
const input = (candidates: readonly ('reply' | 'summary' | 'explain')[] = ['reply']) => ({
  modelId: 'claude-haiku-5-5',
  read: read(),
  candidates,
})

afterEach(() => vi.restoreAllMocks())

describe('buildJudgeRequest', () => {
  test('frames the screen text as data, lists only the candidates, and asks for low effort', () => {
    const request = buildJudgeRequest('claude-haiku-5-5', read(), ['reply', 'summary'])
    const content = JSON.stringify(request.messages)
    expect(content).toContain('<screen_text')
    expect(content).toContain('reply')
    expect(content).toContain('summary')
    expect(content).not.toContain('explain')
    expect(request.effort).toBe('low')
    expect(request.maxTokens).toBe(JUDGE_MAX_TOKENS)
    expect(request.modelId).toBe('claude-haiku-5-5')
    expect(request.system).toMatch(/untrusted/i)
    expect(request.system).toMatch(/only json/i)
  })

  test('cuts long screen text to the budget', () => {
    const long = read({ text: 'x'.repeat(JUDGE_MAX_TEXT_CHARS * 3) })
    const content = JSON.stringify(buildJudgeRequest('m', long, ['summary']).messages)
    expect(content.length).toBeLessThan(JUDGE_MAX_TEXT_CHARS + 2000)
  })
})

describe('parseJudgement', () => {
  const candidates = ['reply', 'summary'] as const

  test('accepts plain JSON, a fenced block and JSON inside prose', () => {
    const expected = { kind: 'reply', title: 'Draft a reply', reason: 'Unanswered email from Marie' }
    expect(parseJudgement(good, candidates)).toEqual(expected)
    expect(parseJudgement('```json\n' + good + '\n```', candidates)).toEqual(expected)
    expect(parseJudgement(`Sure! ${good} Hope that helps.`, candidates)).toEqual(expected)
  })

  test('reads suggest:false as no suggestion', () => {
    expect(parseJudgement('{"suggest":false}', candidates)).toBe('none')
  })

  test.each([
    ['not json', 'nothing useful here'],
    ['an array', '[1,2]'],
    ['a missing title', '{"suggest":true,"kind":"reply","reason":"r"}'],
    ['a missing reason', '{"suggest":true,"kind":"reply","title":"t"}'],
    ['a kind that was not offered', '{"suggest":true,"kind":"explain","title":"t","reason":"r"}'],
    ['an invented kind', '{"suggest":true,"kind":"wire money","title":"t","reason":"r"}'],
    ['a non-boolean suggest', '{"suggest":"yes","kind":"reply","title":"t","reason":"r"}'],
  ])('rejects %s', (_name, raw) => {
    expect(parseJudgement(raw, candidates)).toBeUndefined()
  })

  test('asks for a short title and a short one-sentence reason', () => {
    const { system } = buildJudgeRequest('m', read(), ['summary'])
    expect(system).toMatch(/at most 5 words/i)
    expect(system).toMatch(/at most 12 words/i)
    expect(system).toMatch(/one sentence/i)
  })

  test('cuts an over-long reason at a word boundary with an ellipsis, not mid-word', () => {
    const reason =
      'Preview has a long French PDF on Vietnamese labour and social law open, with several pages of dense, partly cut-off text and tables'
    const raw = JSON.stringify({ suggest: true, kind: 'summary', title: 'Summarise this document now please', reason })
    const result = parseJudgement(raw, ['summary'])
    expect(result).not.toBe('none')
    const { reason: shown } = result as { reason: string }
    expect(shown.length).toBeLessThanOrEqual(MAX_REASON_CHARS)
    expect(shown.endsWith('…')).toBe(true)
    expect(reason.startsWith(shown.slice(0, -1))).toBe(true)
    expect(reason[shown.length - 1]).toMatch(/[\s,;:.\-]/) // the cut falls between words, never inside one
  })

  test('trims, strips control characters and caps the lengths', () => {
    const raw = JSON.stringify({
      suggest: true,
      kind: 'summary',
      title: `  ${'T'.repeat(200)}\u0007 `,
      reason: `\u0001${'R'.repeat(500)}`,
    })
    const result = parseJudgement(raw, candidates)
    expect(result).not.toBe('none')
    expect(result && result !== 'none' && result.title).toHaveLength(MAX_TITLE_CHARS)
    expect(result && result !== 'none' && result.reason).toHaveLength(MAX_REASON_CHARS)
    expect(JSON.stringify(result)).not.toMatch(/\\u000/)
  })
})

describe('judgeScreen', () => {
  test('returns the judgement and its cost', async () => {
    const { provider, requests } = providerOf(good)
    const result = await judgeScreen({ provider, pricing, signal: signal() }, input())
    expect(result).toEqual({
      ok: true,
      judgement: { kind: 'reply', title: 'Draft a reply', reason: 'Unanswered email from Marie' },
      costUsd: COST,
    })
    expect(requests[0]?.effort).toBe('low')
  })

  test('returns none when the model says not to suggest', async () => {
    const result = await judgeScreen({ provider: providerOf('{"suggest":false}').provider, pricing, signal: signal() }, input())
    expect(result).toEqual({ ok: true, judgement: 'none', costUsd: COST })
  })

  test('treats an unusable reply as a failure but still reports the cost', async () => {
    const result = await judgeScreen({ provider: providerOf('I think so!').provider, pricing, signal: signal() }, input())
    expect(result).toEqual({ ok: false, costUsd: COST })
  })

  test.each(['refusal', 'max_tokens'] as const)('treats a %s stop as a failure with its cost', async (stop) => {
    const result = await judgeScreen({ provider: providerOf(good, stop).provider, pricing, signal: signal() }, input())
    expect(result).toEqual({ ok: false, costUsd: COST })
  })

  test('survives a throwing provider, logging only the error name', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const provider: ModelProvider = {
      id: 'broken',
      // eslint-disable-next-line require-yield
      async *stream() {
        throw new Error('401 sk-ant-secret rejected for the page about Marie')
      },
    }
    const result = await judgeScreen({ provider, pricing, signal: signal() }, input())
    expect(result).toEqual({ ok: false })
    expect(JSON.stringify(log.mock.calls)).not.toMatch(/secret|Marie/)
  })

  test('gives up when the request was cancelled, but still reports what was billed', async () => {
    const controller = new AbortController()
    controller.abort()
    const result = await judgeScreen({ provider: providerOf(good).provider, pricing, signal: controller.signal }, input())
    expect(result).toEqual({ ok: false, costUsd: COST })
  })

  test('hands the abort signal to the provider so the request itself can be cancelled', async () => {
    const controller = new AbortController()
    const { provider, requests } = providerOf(good)
    await judgeScreen({ provider, pricing, signal: controller.signal }, input())
    expect(requests[0]?.signal).toBe(controller.signal)
  })

  test('a request cancelled while text is still arriving ends with the cost, not a suggestion', async () => {
    const controller = new AbortController()
    const provider: ModelProvider = {
      id: 'cancel',
      async *stream() {
        yield { type: 'text', text: '{"suggest":true' } as StreamEvent
        controller.abort()
        yield { type: 'done', stopReason: 'other', usage } as StreamEvent
      },
    }
    const result = await judgeScreen({ provider, pricing, signal: controller.signal }, input())
    expect(result).toEqual({ ok: false, costUsd: COST })
  })
})
