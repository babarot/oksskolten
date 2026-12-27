import type Anthropic from '@anthropic-ai/sdk'
import type { ContentBlock, Message } from './types.js'
import { anthropic } from '../providers/llm/anthropic.js'
import { resolveMaxOutputTokens, thinksByDefault } from '../providers/llm/anthropic-limits.js'
import { getSetting } from '../db.js'
import { toAnthropicTools } from './tools.js'
import type { ChatTurnParams, RunChatTurnResult } from './adapter.js'
import { runToolLoop, CHAT_MAX_TOKENS } from './tool-loop.js'

function toAnthropicMessages(messages: Message[]): Anthropic.MessageParam[] {
  return messages.map(msg => ({
    role: msg.role,
    content: msg.content as Anthropic.MessageParam['content'],
  }))
}

function toNeutralContent(blocks: Anthropic.ContentBlock[]): ContentBlock[] {
  const result: ContentBlock[] = []
  for (const block of blocks) {
    if (block.type === 'text') {
      result.push({ type: 'text' as const, text: block.text })
    } else if (block.type === 'tool_use') {
      result.push({
        type: 'tool_use' as const,
        id: block.id,
        name: block.name,
        input: block.input as Record<string, unknown>,
      })
    } else if (block.type === 'thinking') {
      result.push({ type: 'thinking' as const, thinking: block.thinking, signature: block.signature })
    } else if (block.type === 'redacted_thinking') {
      result.push({ type: 'redacted_thinking' as const, data: block.data })
    }
    // Skip unsupported block types
  }
  return result
}

function dropThinking(messages: Message[]): Message[] {
  return messages.map(msg => Array.isArray(msg.content)
    ? { ...msg, content: msg.content.filter(b => b.type !== 'thinking' && b.type !== 'redacted_thinking') }
    : msg)
}

function hasAnswer(content: ContentBlock[]): boolean {
  return content.some(b => b.type === 'tool_use' || (b.type === 'text' && b.text.trim() !== ''))
}

export async function runAnthropicTurn(params: ChatTurnParams): Promise<RunChatTurnResult> {
  if (!getSetting('api_key.anthropic')) {
    throw new Error('ANTHROPIC_KEY_NOT_SET')
  }

  const { system, model } = params
  const tools = toAnthropicTools()

  const result = await runToolLoop(params, async (allMessages, onEvent) => {
    const apiMessages = toAnthropicMessages(allMessages)
    const stream = anthropic.messages.stream({
      model,
      max_tokens: resolveMaxOutputTokens(model, CHAT_MAX_TOKENS),
      system,
      tools,
      messages: apiMessages,
    })

    stream.on('contentBlock', (block: Anthropic.ContentBlock) => {
      if (block.type === 'tool_use') {
        onEvent({ type: 'tool_use_start', name: block.name, tool_use_id: block.id })
      }
    })

    stream.on('text', (delta: string) => {
      onEvent({ type: 'text_delta', text: delta })
    })

    const finalMessage = await stream.finalMessage()
    const neutral = toNeutralContent(finalMessage.content)

    // Only include tool_use blocks when stop_reason indicates tool execution
    const content = finalMessage.stop_reason === 'tool_use'
      ? neutral
      : neutral.filter(b => b.type !== 'tool_use')

    // Without this, an answer cut off while thinking would be stored as an empty
    // message, which the API rejects on every later turn of the conversation.
    if (thinksByDefault(model) && !hasAnswer(content)) {
      throw new Error(`The model returned no answer (stop_reason: ${finalMessage.stop_reason})`)
    }

    return { content, usage: finalMessage.usage }
  })

  return { ...result, allMessages: dropThinking(result.allMessages) }
}
