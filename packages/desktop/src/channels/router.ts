import type { Channel, ChannelId, Inbound, Outbound, Where } from './types'

export interface ChannelRouterDeps {
  readonly channels: readonly Channel[]
  readonly where: (kind: Outbound['kind']) => Where
  /** What WhatsApp may carry: the safe text (counts and kinds) or the full text. */
  readonly whatsappContent: () => 'full' | 'safe'
  /** The switch is on and Lexie is not paused or asleep. */
  readonly isActive: () => boolean
}

export interface ChannelRouter {
  /** True when at least one wanted channel delivered. */
  send(message: Outbound): Promise<boolean>
  onInbound(handler: (message: Inbound) => void): () => void
}

export function createChannelRouter(deps: ChannelRouterDeps): ChannelRouter {
  const byId = (id: ChannelId): Channel | undefined => deps.channels.find((channel) => channel.id === id)
  const wanted = (kind: Outbound['kind']): readonly ChannelId[] => {
    const where = deps.where(kind)
    if (where === 'both') return ['notch', 'whatsapp']
    if (where === 'auto') return byId('whatsapp')?.isReady() === true ? ['whatsapp'] : ['notch']
    return [where]
  }
  async function deliverTo(channel: Channel, message: Outbound): Promise<boolean> {
    if (!channel.isReady()) return false
    const content = channel.id === 'whatsapp' ? deps.whatsappContent() : 'full'
    try {
      return await channel.deliver(message, content)
    } catch (error) {
      console.error('[ultron] A channel failed to deliver', channel.id, error instanceof Error ? error.name : 'unknown')
      return false
    }
  }
  return {
    async send(message) {
      if (!deps.isActive()) return false
      const channels = wanted(message.kind).map(byId).filter((channel): channel is Channel => channel !== undefined)
      const results = await Promise.all(channels.map((channel) => deliverTo(channel, message)))
      return results.some(Boolean)
    },
    onInbound(handler) {
      const stops = deps.channels.map((channel) => channel.onInbound(handler))
      return () => stops.forEach((stop) => stop())
    },
  }
}
