import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

// The SDK is the only thing mocked, so these tests cover the route, the history
// in the database, the tool loop and the adapter together.
const { mockStream, mockCreate } = vi.hoisted(() => ({ mockStream: vi.fn(), mockCreate: vi.fn() }))

vi.mock('@anthropic-ai/sdk', () => ({
  default: class MockAnthropic {
    messages = { create: mockCreate, stream: mockStream }
  },
}))

import { setupTestDb } from '../__tests__/helpers/testDb.js'
import { buildApp } from '../__tests__/helpers/buildApp.js'
import { getChatMessages, upsertSetting } from '../db.js'

type Block = Record<string, unknown> & { type: string }

const thinking = { type: 'thinking', thinking: '', signature: 'sig-1' }
const summarized = { type: 'thinking', thinking: 'Compare the feeds.', signature: 'sig-2' }
const redacted = { type: 'redacted_thinking', data: 'enc-1' }
const toolUse = { type: 'tool_use', id: 'toolu_1', name: 'get_categories', input: {} }
const text = (t: string) => ({ type: 'text', text: t })

let requests: Array<{ model: string; max_tokens: number; messages: Array<{ role: string; content: Block[] }> }>
let app: Awaited<ReturnType<typeof buildApp>>
let savedAuthDisabled: string | undefined

function respondWith(...responses: Array<{ content: Block[]; stop_reason: string }>) {
  for (const response of responses) {
    mockStream.mockImplementationOnce((request) => {
      requests.push(structuredClone(request))
      return {
        on: vi.fn(),
        finalMessage: async () => ({ ...response, usage: { input_tokens: 1, output_tokens: 1 } }),
      }
    })
  }
}

async function chat(message: string, conversationId?: string) {
  const res = await app.inject({
    method: 'POST',
    url: '/api/chat',
    headers: { 'content-type': 'application/json' },
    payload: { message, ...(conversationId ? { conversation_id: conversationId } : {}) },
  })
  const events = res.body.split('\n').filter(l => l.startsWith('data: ')).map(l => JSON.parse(l.slice(6)))
  const id = events.find(e => e.type === 'conversation_id').conversation_id as string
  return { events, id, stored: getChatMessages(id).map(m => ({ role: m.role, content: JSON.parse(m.content) as Block[] })) }
}

beforeEach(async () => {
  setupTestDb()
  requests = []
  mockStream.mockReset()
  mockCreate.mockReset().mockResolvedValue({ content: [text('A short title')], usage: { input_tokens: 1, output_tokens: 1 } })
  savedAuthDisabled = process.env.AUTH_DISABLED
  process.env.AUTH_DISABLED = '1'
  app = await buildApp()
  upsertSetting('api_key.anthropic', 'test-key')
  upsertSetting('chat.provider', 'anthropic')
  upsertSetting('chat.model', 'claude-opus-5-6')
})

afterEach(async () => {
  await app.close()
  if (savedAuthDisabled === undefined) delete process.env.AUTH_DISABLED
  else process.env.AUTH_DISABLED = savedAuthDisabled
})

describe('chat with a model that thinks by default', () => {
  it('returns every thinking block of the turn unchanged and in order with the tool result', async () => {
    const first = [thinking, redacted, summarized, text('Let me look.'), toolUse]
    const second = [thinking, { ...toolUse, id: 'toolu_2' }]
    respondWith(
      { content: first, stop_reason: 'tool_use' },
      { content: second, stop_reason: 'tool_use' },
      { content: [redacted, text('Done.')], stop_reason: 'end_turn' },
    )

    const { events } = await chat('Which categories do I have?')

    expect(events.some(e => e.type === 'error')).toBe(false)
    expect(requests).toHaveLength(3)
    expect(requests[2].messages.filter(m => m.role === 'assistant').map(m => m.content)).toEqual([first, second])
  })

  it('stores no thinking, so the conversation resumes on any model', async () => {
    respondWith(
      { content: [thinking, redacted, toolUse], stop_reason: 'tool_use' },
      { content: [thinking, text('One.')], stop_reason: 'end_turn' },
      { content: [text('Two.')], stop_reason: 'end_turn' },
      { content: [thinking, text('Three.')], stop_reason: 'end_turn' },
    )

    const { id, stored } = await chat('First')
    expect(stored.map(m => m.content.map(b => b.type))).toEqual([['text'], ['tool_use'], ['tool_result'], ['text']])

    upsertSetting('chat.model', 'claude-haiku-4-5-20251001')
    await chat('Second', id)
    upsertSetting('chat.model', 'claude-sonnet-5-6')
    const last = await chat('Third', id)

    expect(last.events.some(e => e.type === 'error')).toBe(false)
    expect(requests.map(r => r.model)).toEqual([
      'claude-opus-5-6', 'claude-opus-5-6', 'claude-haiku-4-5-20251001', 'claude-sonnet-5-6',
    ])
    for (const request of requests.slice(2)) {
      expect(JSON.stringify(request.messages)).not.toContain('thinking')
    }
  })

  it.each([
    ['only thinking', [thinking], 'max_tokens'],
    ['an empty text', [thinking, text('')], 'max_tokens'],
    ['a blank text', [thinking, text('\n')], 'max_tokens'],
    ['a tool call cut off by the limit', [thinking, toolUse], 'max_tokens'],
    ['a refusal without output', [], 'refusal'],
  ])('reports an error instead of storing an empty answer: %s', async (_name, content, stopReason) => {
    respondWith({ content, stop_reason: stopReason })

    const { events, stored } = await chat('Hello')

    expect(events.find(e => e.type === 'error')?.error).toContain(stopReason)
    expect(events.some(e => e.type === 'done')).toBe(false)
    expect(stored).toEqual([])
  })

  it('adds room for thinking to the output limit only for these models', async () => {
    respondWith(
      { content: [text('One.')], stop_reason: 'end_turn' },
      { content: [text('Two.')], stop_reason: 'end_turn' },
    )
    const { id } = await chat('First')
    upsertSetting('chat.model', 'claude-sonnet-4-6')
    await chat('Second', id)
    expect(requests.map(r => r.max_tokens)).toEqual([4096 + 16384, 4096])
  })

  it('keeps an empty answer from a 4.x model as it was', async () => {
    upsertSetting('chat.model', 'claude-haiku-4-5-20251001')
    respondWith({ content: [], stop_reason: 'end_turn' })
    const { events } = await chat('Hello')
    expect(events.some(e => e.type === 'error')).toBe(false)
    expect(events.some(e => e.type === 'done')).toBe(true)
  })
})
