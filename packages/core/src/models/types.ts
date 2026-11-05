export type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max'

export interface TextPart {
  readonly type: 'text'
  readonly text: string
}

export interface ImagePart {
  readonly type: 'image'
  readonly mediaType: 'image/png' | 'image/jpeg'
  readonly dataBase64: string
}

/** A tool the model may call. Names use only letters, digits, underscore and hyphen (Anthropic's rule). */
export interface JsonSchemaObject {
  readonly type: 'object'
  readonly properties: Readonly<
    Record<
      string,
      {
        readonly type: 'string' | 'number' | 'boolean'
        readonly description?: string
        readonly enum?: readonly string[]
      }
    >
  >
  readonly required?: readonly string[]
}

export interface ToolDefinition {
  readonly name: string
  readonly description: string
  readonly inputSchema: JsonSchemaObject
}

/** The model asked to call a tool (it appears in the assistant message that is sent back with the result). */
export interface ToolUsePart {
  readonly type: 'tool_use'
  readonly id: string
  readonly name: string
  readonly input: unknown
}

export interface ToolResultPart {
  readonly type: 'tool_result'
  readonly toolUseId: string
  readonly content: string
  readonly isError?: boolean
}

export type ContentPart = TextPart | ImagePart | ToolUsePart | ToolResultPart

export interface ChatMessage {
  readonly role: 'user' | 'assistant'
  readonly content: string | readonly ContentPart[]
}

export interface ModelRequest {
  readonly modelId: string
  readonly system?: string
  readonly messages: readonly ChatMessage[]
  readonly maxTokens: number
  readonly effort?: Effort
  /** Tools the model may call. When it does, the stream carries `tool_use` events and ends with stopReason 'tool_use'. */
  readonly tools?: readonly ToolDefinition[]
  /**
   * Cancels the request itself, not just the caller's wait. When it aborts, the stream ends with
   * a `done` event (stopReason 'other') carrying the usage seen so far, so spend can still be counted.
   */
  readonly signal?: AbortSignal
}

export interface Usage {
  readonly inputTokens: number
  readonly outputTokens: number
  readonly cacheReadTokens: number
  readonly cacheWriteTokens: number
}

export type StopReason = 'end_turn' | 'max_tokens' | 'refusal' | 'tool_use' | 'other'

export type StreamEvent =
  | { readonly type: 'text'; readonly text: string }
  /** One tool call, emitted after the text and before `done`. `input` is always an object. */
  | { readonly type: 'tool_use'; readonly id: string; readonly name: string; readonly input: unknown }
  | {
      readonly type: 'done'
      readonly stopReason: StopReason
      readonly usage: Usage
      readonly refusalCategory?: string
    }

/** Provider-neutral streaming interface. Adapters live next to this file. */
export interface ModelProvider {
  readonly id: string
  stream(request: ModelRequest): AsyncIterable<StreamEvent>
}
