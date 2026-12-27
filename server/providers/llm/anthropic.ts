import Anthropic from '@anthropic-ai/sdk'
import { getSetting } from '../../db.js'
import { resolveMaxOutputTokens, thinksByDefault } from './anthropic-limits.js'
import type { LLMProvider, LLMMessageParams, LLMStreamResult } from './provider.js'

// --- Cached client (moved from server/anthropic.ts) ---

let cachedKey = ''
let cachedClient: Anthropic | null = null

export function getAnthropicClient(): Anthropic {
  const key = getSetting('api_key.anthropic') || ''
  if (cachedClient && key === cachedKey) return cachedClient
  cachedKey = key
  cachedClient = new Anthropic({ apiKey: key })
  return cachedClient
}

export const anthropic = new Proxy({} as Anthropic, {
  get(_target, prop: string | symbol) {
    return getAnthropicClient()[prop as keyof Anthropic]
  },
})

// --- LLMProvider implementation ---

function toRequest(params: LLMMessageParams): Anthropic.MessageCreateParamsNonStreaming {
  return {
    model: params.model,
    max_tokens: resolveMaxOutputTokens(params.model, params.maxTokens),
    ...(params.systemInstruction ? { system: params.systemInstruction } : {}),
    messages: params.messages.map(m => ({
      role: m.role as 'user' | 'assistant',
      content: m.content,
    })),
  }
}

/** Thinking blocks can come before the text, so the text is found by type and not by position. */
function toResult(message: Anthropic.Message): LLMStreamResult {
  const texts = message.content.filter((b): b is Anthropic.TextBlock => b.type === 'text')
  if (texts.length === 0) {
    throw new Error(`Unexpected response type (stop_reason: ${message.stop_reason})`)
  }
  return {
    text: texts.map(b => b.text).join(''),
    inputTokens: message.usage.input_tokens,
    outputTokens: message.usage.output_tokens,
  }
}

export const anthropicProvider: LLMProvider = {
  name: 'anthropic',

  requireKey() {
    if (!getSetting('api_key.anthropic')) {
      throw new Error('ANTHROPIC_KEY_NOT_SET')
    }
  },

  async createMessage(params: LLMMessageParams): Promise<LLMStreamResult> {
    const request = toRequest(params)
    // The room for thinking can take max_tokens past what the SDK accepts without streaming.
    return toResult(thinksByDefault(params.model)
      ? await anthropic.messages.stream(request).finalMessage()
      : await anthropic.messages.create(request))
  },

  async streamMessage(params: LLMMessageParams, onText: (delta: string) => void): Promise<LLMStreamResult> {
    const stream = anthropic.messages.stream(toRequest(params))
    stream.on('text', (delta) => onText(delta))
    return toResult(await stream.finalMessage())
  },
}
