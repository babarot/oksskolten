import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { renderHook, waitFor, act } from '@testing-library/react'
import type { ReactNode } from 'react'
import { SWRConfig } from 'swr'

const { mockFetcher } = vi.hoisted(() => ({ mockFetcher: vi.fn() }))
vi.mock('../lib/fetcher', async () => ({
  ...await vi.importActual<typeof import('../lib/fetcher')>('../lib/fetcher'),
  fetcher: mockFetcher,
}))

import { ApiError } from '../lib/fetcher'
import { ARTICLE_CACHE_NAME } from '../lib/service-worker-caching'
import { useArticleByUrl } from './use-article-by-url'

const KEY = '/api/articles/by-url?url=a'
const OTHER_KEY = '/api/articles/by-url?url=b'

/** What the service worker has saved */
let saved: Record<string, unknown>
let lookup: ReturnType<typeof vi.fn>

const wrapper = ({ children }: { children: ReactNode }) => (
  <SWRConfig value={{ provider: () => new Map(), revalidateIfStale: false, revalidateOnFocus: false, shouldRetryOnError: false }}>{children}</SWRConfig>
)
const render = (key = KEY) => renderHook(({ key }) => useArticleByUrl(key), { wrapper, initialProps: { key } })

function deferred<T>() {
  let resolve!: (value: T) => void, reject!: (error: unknown) => void
  const promise = new Promise<T>((ok, ng) => { resolve = ok; reject = ng })
  return { promise, resolve, reject }
}

beforeEach(() => {
  saved = { [KEY]: { id: 1, title: 'saved' } }
  lookup = vi.fn(async (key: string) => saved[key] && new Response(JSON.stringify(saved[key])))
  vi.stubGlobal('caches', { match: lookup })
  mockFetcher.mockReset()
})
afterEach(() => { vi.unstubAllGlobals() })

describe('useArticleByUrl', () => {
  it('shows the saved article until the server answers, then the answer', async () => {
    const answer = deferred<unknown>()
    mockFetcher.mockReturnValue(answer.promise)
    const { result } = render()
    await waitFor(() => expect(result.current.article?.title).toBe('saved'))
    expect(lookup).toHaveBeenCalledWith(KEY, { cacheName: ARTICLE_CACHE_NAME, ignoreVary: true })

    await act(async () => { answer.resolve({ id: 1, title: 'new' }) })
    expect(result.current.article?.title).toBe('new')
  })

  it('keeps the saved article when the server cannot be reached', async () => {
    mockFetcher.mockRejectedValue(new TypeError('Failed to fetch'))
    const { result } = render()
    await waitFor(() => expect(result.current.article?.title).toBe('saved'))
    expect(result.current.error).toBeUndefined()
  })

  it('reports the error only after the lookup found nothing', async () => {
    const found = deferred<undefined>()
    lookup.mockReturnValue(found.promise)
    mockFetcher.mockRejectedValue(new TypeError('Failed to fetch'))
    const { result } = render()
    await act(async () => {})
    expect(mockFetcher).toHaveBeenCalled()
    expect(result.current.error).toBeUndefined()

    await act(async () => { found.resolve(undefined) })
    expect(result.current.article).toBeUndefined()
    expect(result.current.error).toBeInstanceOf(TypeError)
  })

  it('reports the error when the lookup fails or there is no Cache API', async () => {
    mockFetcher.mockRejectedValue(new TypeError('Failed to fetch'))
    lookup.mockRejectedValue(new Error('SecurityError'))
    const failed = render()
    await waitFor(() => expect(failed.result.current.error).toBeInstanceOf(TypeError))

    vi.unstubAllGlobals()
    expect('caches' in window).toBe(false)
    const missing = render()
    await waitFor(() => expect(missing.result.current.error).toBeInstanceOf(TypeError))
  })

  it('does not show a saved article that the server no longer has', async () => {
    mockFetcher.mockRejectedValue(new ApiError('Article not found', 404, {}))
    const { result } = render()
    await waitFor(() => expect(result.current.error).toBeInstanceOf(ApiError))
    expect(result.current.article).toBeUndefined()
  })

  it('never goes back to the saved article once the server has answered', async () => {
    mockFetcher.mockResolvedValueOnce({ id: 1, title: 'new' })
    const { result } = render()
    await waitFor(() => expect(result.current.article?.title).toBe('new'))
    mockFetcher.mockRejectedValue(new TypeError('Failed to fetch'))
    await act(async () => { await result.current.mutate().catch(() => {}) })
    expect(result.current.article?.title).toBe('new')
    expect(result.current.error).toBeUndefined()
  })

  it('does not show the saved article of the URL before', async () => {
    mockFetcher.mockReturnValue(new Promise(() => {}))
    const { result, rerender } = render()
    await waitFor(() => expect(result.current.article?.title).toBe('saved'))
    rerender({ key: OTHER_KEY })
    expect(result.current.article).toBeUndefined()
    await act(async () => {})
    expect(result.current.article).toBeUndefined()
  })
})
