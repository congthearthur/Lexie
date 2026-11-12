const GRAPH_VERSION = 'v21.0'
const MAX_TEXT_CHARS = 4096

export interface MetaClientDeps {
  /** The permanent token of the WhatsApp business app. Never logged. */
  readonly token: string
  /** The id of the business phone number messages are sent from. */
  readonly phoneId: string
  readonly fetch: typeof fetch
}

export interface MetaClient {
  /** Free-form text: only accepted by WhatsApp inside the 24 hours after the owner last wrote. */
  sendText(to: string, text: string): Promise<boolean>
  /** A pre-approved template with body parameters: allowed at any time. */
  sendTemplate(to: string, name: string, params: readonly string[]): Promise<boolean>
}

const digits = (number: string): string => number.replace(/\D/g, '')

export function createMetaClient(deps: MetaClientDeps): MetaClient {
  async function post(body: Record<string, unknown>): Promise<boolean> {
    try {
      const response = await deps.fetch(`https://graph.facebook.com/${GRAPH_VERSION}/${deps.phoneId}/messages`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${deps.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ messaging_product: 'whatsapp', ...body }),
      })
      return response.ok
    } catch {
      return false
    }
  }
  return {
    sendText: (to, text) => post({ to: digits(to), type: 'text', text: { body: text.slice(0, MAX_TEXT_CHARS) } }),
    sendTemplate: (to, name, params) =>
      post({
        to: digits(to), type: 'template',
        template: { name, language: { code: 'en' }, components: [{ type: 'body', parameters: params.map((text) => ({ type: 'text', text: text.slice(0, MAX_TEXT_CHARS) })) }] },
      }),
  }
}
