import type { RelayClient, RelayCredentials } from './relayClient'

export interface WhatsAppPairingDeps {
  readonly relay: Pick<RelayClient, 'register' | 'startPairing' | 'unpair'>
  /** The device token lives in the secret store, never in settings or the audit. */
  readonly loadCredentials: () => RelayCredentials | undefined
  readonly saveCredentials: (credentials: RelayCredentials) => void
  readonly clearCredentials: () => void
  /** The number that speaks for the owner (kept in settings); undefined when unpaired. */
  readonly setOwner: (number: string | undefined) => void
  /** Starts listening to the relay (and switches WhatsApp on) so the "paired" event is not missed while the code is outstanding. */
  readonly ensureListening: () => void
}

export interface WhatsAppPairing {
  /** Registers this Mac with the relay (once) and returns the code to send from WhatsApp. Undefined when the relay cannot be reached. */
  begin(): Promise<{ readonly code: string } | undefined>
  /** The relay says this number sent the code. */
  paired(number: string): void
  /** Forgets the pairing here, and tells the relay when it can be reached. */
  unpair(): Promise<void>
}

export function createWhatsAppPairing(deps: WhatsAppPairingDeps): WhatsAppPairing {
  return {
    async begin() {
      deps.ensureListening()
      if (deps.loadCredentials() === undefined) {
        const created = await deps.relay.register()
        if (created === undefined) return undefined
        deps.saveCredentials(created)
      }
      return deps.relay.startPairing()
    },
    paired: (number) => deps.setOwner(number),
    async unpair() {
      try {
        await deps.relay.unpair()
      } catch (error) {
        console.error('[ultron] The relay could not be told about the unpairing', error instanceof Error ? error.name : 'unknown')
      }
      deps.clearCredentials()
      deps.setOwner(undefined)
    },
  }
}
