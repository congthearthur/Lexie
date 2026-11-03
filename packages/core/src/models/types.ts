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

export type ContentPart = TextPart | ImagePart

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
}

export interface Usage {
  readonly inputTokens: number
  readonly outputTokens: number
  readonly cacheReadTokens: number
  readonly cacheWriteTokens: number
}

export type StopReason = 'end_turn' | 'max_tokens' | 'refusal' | 'other'

export type StreamEvent =
  | { readonly type: 'text'; readonly text: string }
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
