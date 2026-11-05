import type { ToolDefinition } from '../models/types'
import { ACTION_KINDS, type Connector, type Tool } from './types'

const NAME_PATTERN = /^[a-zA-Z0-9_-]+$/

export interface FoundTool {
  readonly connector: Connector
  readonly tool: Tool
}

export interface ConnectorRegistry {
  definitions(): readonly ToolDefinition[]
  find(modelName: string): FoundTool | undefined
}

const isGatedKind = (kind: string): boolean => ['write', 'send', 'delete', 'pay'].includes(kind)

function checkShape(label: string, tool: Tool): void {
  const loose = tool as unknown as Record<string, unknown>
  if (!ACTION_KINDS.includes(tool.kind)) throw new Error(`${label}: unknown kind "${String(tool.kind)}".`)
  const gated = isGatedKind(tool.kind)
  const hasRun = typeof loose.run === 'function'
  const hasPropose = typeof loose.propose === 'function'
  const hasCommit = typeof loose.commit === 'function'
  const ok = gated ? hasPropose && hasCommit && !hasRun : hasRun && !hasPropose && !hasCommit
  if (!ok) throw new Error(`${label}: its shape does not match its kind "${tool.kind}".`)
}

/** Builds the lookup the agent loop uses; refuses anything ambiguous or mis-shaped at start-up. */
export function createRegistry(connectors: readonly Connector[]): ConnectorRegistry {
  const found = new Map<string, FoundTool>()

  for (const connector of connectors) {
    if (!NAME_PATTERN.test(connector.id)) throw new Error(`Connector name "${connector.id}" has characters the model API does not allow.`)
    for (const tool of connector.tools) {
      const modelName = `${connector.id}_${tool.name}`
      if (!NAME_PATTERN.test(tool.name)) throw new Error(`Tool name "${modelName}" has characters the model API does not allow.`)
      if (found.has(modelName)) throw new Error(`Duplicate tool "${modelName}".`)
      checkShape(modelName, tool)
      found.set(modelName, { connector, tool })
    }
  }

  const list: readonly ToolDefinition[] = [...found.entries()].map(([name, { tool }]) => ({
    name,
    description: tool.description,
    inputSchema: tool.input,
  }))

  return {
    definitions: () => list,
    find: (modelName) => found.get(modelName),
  }
}
