import { describe, expect, test, vi } from 'vitest'
import { createMetaClient } from '../src/meta'

function setup(status = 200) {
  const fetchFn = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => new Response('{}', { status }))
  const client = createMetaClient({ token: 'TOKEN', phoneId: '123', fetch: fetchFn as unknown as typeof fetch })
  return { client, fetchFn }
}

describe('meta client', () => {
  test('sends text to the business phone number with the bearer token', async () => {
    const { client, fetchFn } = setup()
    expect(await client.sendText('+33611111111', 'Hello')).toBe(true)
    const [url, init] = fetchFn.mock.calls[0]!
    expect(String(url)).toMatch(/^https:\/\/graph\.facebook\.com\/v[\d.]+\/123\/messages$/)
    expect((init!.headers as Record<string, string>).Authorization).toBe('Bearer TOKEN')
    expect(JSON.parse(String(init!.body))).toEqual({ messaging_product: 'whatsapp', to: '33611111111', type: 'text', text: { body: 'Hello' } })
  })

  test('sends a template with its body parameters', async () => {
    const { client, fetchFn } = setup()
    await client.sendTemplate('+33611111111', 'recap', ['Overnight recap: 2 new.'])
    expect(JSON.parse(String(fetchFn.mock.calls[0]![1]!.body))).toEqual({
      messaging_product: 'whatsapp', to: '33611111111', type: 'template',
      template: { name: 'recap', language: { code: 'en' }, components: [{ type: 'body', parameters: [{ type: 'text', text: 'Overnight recap: 2 new.' }] }] },
    })
  })

  test('an error status or a thrown error is false, never a throw', async () => {
    expect(await setup(400).client.sendText('+33611111111', 'x')).toBe(false)
    const client = createMetaClient({ token: 't', phoneId: '1', fetch: (async () => { throw new Error('net') }) as unknown as typeof fetch })
    expect(await client.sendText('+33611111111', 'x')).toBe(false)
  })

  test('text is cut to the length WhatsApp accepts', async () => {
    const { client, fetchFn } = setup()
    await client.sendText('+33611111111', 'x'.repeat(5000))
    expect(JSON.parse(String(fetchFn.mock.calls[0]![1]!.body)).text.body.length).toBeLessThanOrEqual(4096)
  })
})
