export interface RelayItem {
  readonly from: string
  readonly text: string
  readonly at: number
  /** Set once, when the owner's number has just paired. */
  readonly event?: 'paired'
}

export interface RelayCredentials {
  readonly deviceId: string
  readonly token: string
}

export interface RelayClient {
  /** A new device on the relay. Undefined when the relay cannot be reached. */
  register(): Promise<RelayCredentials | undefined>
  /** A one-time code the owner sends from their WhatsApp number to Lexie's number. */
  startPairing(): Promise<{ readonly code: string } | undefined>
  unpair(): Promise<boolean>
  /** Waits for messages (the relay holds the call open for a while). Throws when the relay cannot be reached or refuses. */
  poll(): Promise<readonly RelayItem[]>
  send(to: string, text: string): Promise<boolean>
  sendTemplate(to: string, name: string, params: readonly string[]): Promise<boolean>
}

export interface RelayClientDeps {
  /** The relay's address, or undefined while none is configured. */
  readonly baseUrl: () => string | undefined
  readonly credentials: () => RelayCredentials | undefined
  readonly fetch: typeof fetch
}

const isItem = (value: unknown): value is RelayItem => {
  if (typeof value !== 'object' || value === null) return false
  const item = value as Record<string, unknown>
  return typeof item.from === 'string' && typeof item.text === 'string' && Number.isFinite(item.at) && (item.event === undefined || item.event === 'paired')
}

const POLL_TIMEOUT_MS = 35_000
const CALL_TIMEOUT_MS = 15_000

export function createRelayClient(deps: RelayClientDeps): RelayClient {
  const headers = (credentials: RelayCredentials): Record<string, string> => ({
    authorization: `Bearer ${credentials.token}`, 'x-device': credentials.deviceId, 'content-type': 'application/json',
  })

  async function call(method: 'GET' | 'POST', path: string, body?: unknown, timeoutMs = CALL_TIMEOUT_MS): Promise<Response | undefined> {
    const base = deps.baseUrl()
    const credentials = deps.credentials()
    if (base === undefined) return undefined
    if (credentials === undefined && path !== '/register') return undefined
    return deps.fetch(`${base}${path}`, {
      method,
      signal: AbortSignal.timeout(timeoutMs),
      headers: credentials === undefined ? { 'content-type': 'application/json' } : headers(credentials),
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
  }
  async function attempt<T>(run: () => Promise<T | undefined>): Promise<T | undefined> {
    try {
      return await run()
    } catch {
      return undefined
    }
  }
  async function ok(path: string, body: unknown): Promise<boolean> {
    const response = await attempt(() => call('POST', path, body))
    return response?.ok === true
  }

  return {
    register: () =>
      attempt(async () => {
        const response = await call('POST', '/register', {})
        if (response?.ok !== true) return undefined
        const value = (await response.json()) as Partial<RelayCredentials>
        return typeof value.deviceId === 'string' && typeof value.token === 'string' ? { deviceId: value.deviceId, token: value.token } : undefined
      }),
    startPairing: () =>
      attempt(async () => {
        const response = await call('POST', '/pair/start', {})
        if (response?.ok !== true) return undefined
        const value = (await response.json()) as { code?: unknown }
        return typeof value.code === 'string' ? { code: value.code } : undefined
      }),
    unpair: () => ok('/unpair', {}),
    async poll() {
      const credentials = deps.credentials()
      const response = await call('GET', `/poll?device=${encodeURIComponent(credentials?.deviceId ?? '')}`, undefined, POLL_TIMEOUT_MS)
      if (response === undefined) throw new Error('relay not configured')
      if (!response.ok) throw new Error(`relay answered ${response.status}`)
      const value = (await response.json()) as { items?: unknown }
      return Array.isArray(value.items) ? value.items.filter(isItem) : []
    },
    send: (to, text) => ok('/send', { to, text }),
    sendTemplate: (to, name, params) => ok('/send', { to, template: name, params }),
  }
}
