import type { ModelProvider, ModelPricing, StreamEvent } from '@ultron/core'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { MAX_FIELD_VALUE_LENGTH, TONES } from '../src/approval/input'
import {
  buildReviseRequest,
  cleanRevision,
  MAX_REVISE_TOKENS,
  reviseMessage,
  TONE_INSTRUCTIONS,
} from '../src/approval/revise'

const usage = { inputTokens: 1000, outputTokens: 500, cacheReadTokens: 0, cacheWriteTokens: 0 }
const pricing: ModelPricing = { inputPerMTok: 10, outputPerMTok: 20, cacheReadPerMTok: 1, cacheWritePerMTok: 12 }

function providerOf(events: readonly StreamEvent[]): ModelProvider {
  return {
    id: 'fake',
    async *stream() {
      yield* events
    },
  }
}

const done = (stopReason: 'end_turn' | 'refusal' | 'max_tokens' = 'end_turn'): StreamEvent => ({
  type: 'done',
  stopReason,
  usage,
})

const signal = () => new AbortController().signal

afterEach(() => vi.restoreAllMocks())

describe('TONE_INSTRUCTIONS', () => {
  test('has a non-empty instruction for every tone', () => {
    for (const tone of TONES) expect(TONE_INSTRUCTIONS[tone].length).toBeGreaterThan(5)
  })
})

describe('buildReviseRequest', () => {
  test('includes the message and the free-text instruction', () => {
    const request = buildReviseRequest({ modelId: 'm', message: 'Hi Marie', instruction: 'mention Friday' })
    const content = JSON.stringify(request.messages)
    expect(content).toContain('Hi Marie')
    expect(content).toContain('mention Friday')
    expect(request.modelId).toBe('m')
    expect(request.maxTokens).toBe(MAX_REVISE_TOKENS)
    expect(request.effort).toBe('low')
  })

  test('adds the tone instruction when a tone is chosen', () => {
    const request = buildReviseRequest({ modelId: 'm', message: 'Hi', tone: 'warmer' })
    expect(JSON.stringify(request.messages)).toContain(TONE_INSTRUCTIONS.warmer)
  })

  test('tells the model to return only the rewritten message', () => {
    const request = buildReviseRequest({ modelId: 'm', message: 'Hi', tone: 'shorter' })
    expect(request.system).toMatch(/only the rewritten message/i)
  })
})

describe('cleanRevision', () => {
  test('trims the model output', () => {
    expect(cleanRevision('  Hello there \n')).toEqual({ ok: true, text: 'Hello there' })
  })

  test('rejects blank output', () => {
    expect(cleanRevision('   \n').ok).toBe(false)
  })

  test('rejects output that is too long to put back in the draft', () => {
    expect(cleanRevision('x'.repeat(MAX_FIELD_VALUE_LENGTH + 1)).ok).toBe(false)
  })
})

describe('reviseMessage', () => {
  const input = { modelId: 'm', message: 'Hi', tone: 'warmer' as const }

  test('joins streamed text and reports the cost', async () => {
    const provider = providerOf([{ type: 'text', text: 'Hello ' }, { type: 'text', text: 'Marie' }, done()])
    const result = await reviseMessage({ provider, pricing, signal: signal() }, input)
    expect(result).toEqual({ ok: true, text: 'Hello Marie', costUsd: 0.02 })
  })

  test('omits the cost when pricing is unknown', async () => {
    const provider = providerOf([{ type: 'text', text: 'Hello' }, done()])
    const result = await reviseMessage({ provider, pricing: undefined, signal: signal() }, input)
    expect(result).toEqual({ ok: true, text: 'Hello' })
  })

  test('fails on blank output', async () => {
    const provider = providerOf([{ type: 'text', text: '  ' }, done()])
    expect((await reviseMessage({ provider, pricing, signal: signal() }, input)).ok).toBe(false)
  })

  test('says the model declined on a refusal', async () => {
    const provider = providerOf([done('refusal')])
    const result = await reviseMessage({ provider, pricing, signal: signal() }, input)
    expect(result).toMatchObject({ ok: false })
    expect(result.ok === false && result.reason).toMatch(/declined/i)
  })

  test('rejects a revision that was cut off at the token limit and still reports its cost', async () => {
    const provider = providerOf([{ type: 'text', text: 'Hi Marie, happy to conf' }, done('max_tokens')])
    const result = await reviseMessage({ provider, pricing, signal: signal() }, input)
    expect(result.ok).toBe(false)
    expect(result.ok === false && result.reason).toMatch(/cut off/i)
  })

  test('reports the cost of a failed revision so the spend cap stays honest', async () => {
    const provider = providerOf([done('refusal')])
    const result = await reviseMessage({ provider, pricing, signal: signal() }, input)
    expect(result).toMatchObject({ ok: false, costUsd: 0.02 })
  })

  test('hides provider error details from the reason and logs them', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const provider: ModelProvider = {
      id: 'broken',
      // eslint-disable-next-line require-yield
      async *stream() {
        throw new Error('401 key sk-ant-secret rejected')
      },
    }
    const result = await reviseMessage({ provider, pricing, signal: signal() }, input)
    expect(result.ok).toBe(false)
    expect(JSON.stringify(result)).not.toContain('sk-ant-secret')
    expect(log).toHaveBeenCalled()
  })

  test('fails when the request was cancelled', async () => {
    const controller = new AbortController()
    controller.abort()
    const provider = providerOf([{ type: 'text', text: 'Hello' }, done()])
    const result = await reviseMessage({ provider, pricing, signal: controller.signal }, input)
    expect(result.ok).toBe(false)
  })
})
