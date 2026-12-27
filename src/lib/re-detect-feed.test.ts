import { describe, it, expect, vi, afterEach } from 'vitest'
import { reDetectFeed } from './re-detect-feed'

function stubSSE(events: unknown[]) {
  const body = events.map(e => `data: ${JSON.stringify(e)}\n\n`).join('')
  const fetchMock = vi.fn().mockResolvedValue(new Response(body, { headers: { 'Content-Type': 'text/event-stream' } }))
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

describe('reDetectFeed', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('reports each stage and resolves to found', async () => {
    const fetchMock = stubSSE([
      { type: 'stage', stage: 'discovery' },
      { type: 'stage-done', stage: 'discovery', found: false },
      { type: 'stage', stage: 'bridge' },
      { type: 'stage-done', stage: 'bridge', found: true },
      { type: 'done', rss_url: null, rss_bridge_url: 'http://bridge/' },
    ])
    const onStage = vi.fn()

    await expect(reDetectFeed(6, onStage)).resolves.toBe('found')

    expect(fetchMock).toHaveBeenCalledWith('/api/feeds/6/re-detect', expect.objectContaining({ method: 'POST' }))
    expect(onStage.mock.calls).toEqual([['discovery'], ['bridge']])
  })

  it('resolves to not-found when no URL was detected', async () => {
    stubSSE([{ type: 'done', rss_url: null, rss_bridge_url: null }])
    await expect(reDetectFeed(6)).resolves.toBe('not-found')
  })

  it('resolves to error on an error event', async () => {
    stubSSE([{ type: 'stage', stage: 'discovery' }, { type: 'error', error: 'Blocked URL: private IP' }])
    await expect(reDetectFeed(6)).resolves.toBe('error')
  })

  it('resolves to error when the stream ends without done', async () => {
    stubSSE([{ type: 'stage', stage: 'discovery' }])
    await expect(reDetectFeed(6)).resolves.toBe('error')
  })

  it('rejects on an HTTP error', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{"error":"Feed not found"}', { status: 404 })))
    await expect(reDetectFeed(6)).rejects.toThrow('Feed not found')
  })
})
