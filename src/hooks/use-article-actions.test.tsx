import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, waitFor, act } from '@testing-library/react'
import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router-dom'
import useSWR, { SWRConfig } from 'swr'
import type { ArticleDetail } from '../../shared/types'

const { mockFetcher, mockApiPatch } = vi.hoisted(() => ({ mockFetcher: vi.fn(), mockApiPatch: vi.fn() }))
vi.mock('../lib/fetcher', () => ({ fetcher: mockFetcher, apiPatch: mockApiPatch, apiPost: vi.fn(), apiDelete: vi.fn() }))

import { useArticleActions } from './use-article-actions'

const KEY = '/api/articles/by-url?url=a'
let nextId = 1
let server: ArticleDetail
let online: boolean
/** The PATCH requests waiting for an answer */
let patches: { answer: (ok: boolean) => Promise<void> }[]

const wrapper = ({ children }: { children: ReactNode }) => (
  <MemoryRouter>
    <SWRConfig value={{ provider: () => new Map(), revalidateIfStale: false, revalidateOnFocus: false, shouldRetryOnError: false, dedupingInterval: 0 }}>{children}</SWRConfig>
  </MemoryRouter>
)

/** `savedCopy` is shown while SWR has no article, as when the page was opened offline */
function render(savedCopy?: ArticleDetail) {
  return renderHook(() => {
    const { data } = useSWR<ArticleDetail>(KEY, mockFetcher)
    return { data, ...useArticleActions(data ?? savedCopy, KEY) }
  }, { wrapper })
}

beforeEach(() => {
  server = { id: nextId++, feed_id: 1, url: 'a', bookmarked_at: null, liked_at: null } as ArticleDetail
  online = true
  patches = []
  mockFetcher.mockReset().mockImplementation(async () => {
    if (!online) throw new TypeError('Failed to fetch')
    return { ...server }
  })
  mockApiPatch.mockReset().mockImplementation((url: string, body: Record<string, boolean>) => new Promise<void>((resolve, reject) => {
    patches.push({
      answer: (ok) => act(async () => {
        if (!ok) return reject(new TypeError('Failed to fetch'))
        const field = url.endsWith('/like') ? 'liked_at' : 'bookmarked_at'
        server = { ...server, [field]: Object.values(body)[0] ? '2026-01-01T00:00:00.000Z' : null }
        resolve()
      }),
    })
  }))
})

describe.each([
  ['toggleBookmark', 'isBookmarked', 'bookmarked_at'],
  ['toggleLike', 'isLiked', 'liked_at'],
] as const)('useArticleActions %s', (toggle, isOn, field) => {
  it('goes back when neither the change nor the refetch reaches the server', async () => {
    const { result } = render()
    await waitFor(() => expect(result.current.data).toBeDefined())
    online = false
    act(() => { void result.current[toggle]() })
    expect(result.current[isOn]).toBe(true)
    await patches[0].answer(false)
    expect(result.current[isOn]).toBe(false)
    expect(result.current.data?.[field]).toBeNull()
  })

  it.each([
    [false, false, false],
    [true, false, true],
    [false, true, false],
    [true, true, false],
  ])('shows what the server has after two taps (first: %s, second: %s) without a refetch', async (firstOk, secondOk, expected) => {
    const { result } = render()
    await waitFor(() => expect(result.current.data).toBeDefined())
    online = false
    act(() => { void result.current[toggle]() })
    act(() => { void result.current[toggle]() })
    expect(result.current[isOn]).toBe(false)
    await patches[0].answer(firstOk)
    expect(result.current[isOn]).toBe(false) // the last tap, until its answer
    await patches[1].answer(secondOk)
    expect(result.current[isOn]).toBe(expected)
    expect(!!server[field]).toBe(expected)
  })

  it('shows what the server has when only a saved copy of the article is there', async () => {
    online = false
    const { result } = render({ ...server })
    act(() => { void result.current[toggle]() })
    act(() => { void result.current[toggle]() })
    await patches[0].answer(true)
    await patches[1].answer(false)
    expect(result.current.data).toBeUndefined()
    expect(result.current[isOn]).toBe(true)
    // The next tap starts from what is shown, not from the saved copy
    act(() => { void result.current[toggle]() })
    await patches[2].answer(false)
    expect(result.current[isOn]).toBe(true)
  })

  it('takes over the answer of the server when it had saved a change that seemed to fail', async () => {
    const { result } = render()
    await waitFor(() => expect(result.current.data).toBeDefined())
    act(() => { void result.current[toggle]() })
    server = { ...server, [field]: '2026-01-01T00:00:00.000Z' }
    await patches[0].answer(false)
    await waitFor(() => expect(result.current[isOn]).toBe(true))
  })
})
