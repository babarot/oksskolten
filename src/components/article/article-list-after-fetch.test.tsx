import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, act, waitFor, fireEvent } from '@testing-library/react'
import { MemoryRouter, Routes, Route, Outlet, useNavigate } from 'react-router-dom'
import { SWRConfig } from 'swr'
import { LocaleContext } from '../../lib/i18n'
import { KeyboardNavigationProvider } from '../../contexts/keyboard-navigation-context'
import { FetchProgressProvider, useFetchProgressContext } from '../../contexts/fetch-progress-context'
import type { ArticleDetail, ArticleListItem } from '../../../shared/types'

// Unlike article-list.test.tsx, SWR and the fetch progress context are real here:
// what is tested is how the two work together once a feed fetch ends.

const server = vi.hoisted(() => ({
  articles: [] as ArticleListItem[],
  requests: [] as string[],
  /** When set, list requests wait for it */
  gate: null as Promise<void> | null,
  /** The same for requests for one article */
  articleGate: null as Promise<void> | null,
  /** Called with the articles of each list answer, after it is made */
  onAnswer: null as ((articles: ArticleListItem[]) => void) | null,
}))

/** The server's order: newest first, then by id */
const byDate = vi.hoisted(() => (a: Pick<ArticleListItem, 'id' | 'published_at'>, b: Pick<ArticleListItem, 'id' | 'published_at'>) =>
  (b.published_at ?? '').localeCompare(a.published_at ?? '') || a.id - b.id)

vi.mock('../../lib/fetcher', () => ({
  authHeaders: () => ({}),
  apiPatch: vi.fn(() => Promise.resolve()),
  apiPost: vi.fn(),
  apiDelete: vi.fn(),
  fetcher: vi.fn(async (url: string) => {
    const { pathname, searchParams: q } = new URL(url, 'http://localhost')
    if (pathname === '/api/articles/by-url') {
      const found = server.articles.find(a => a.url === q.get('url'))
      if (server.articleGate) await server.articleGate
      return { ...found }
    }
    if (pathname !== '/api/articles') return { feeds: [], clip_feed_id: null }
    server.requests.push(url)
    const matching = server.articles
      .filter(a => !q.get('feed_id') || a.feed_id === Number(q.get('feed_id')))
      .filter(a => q.get('unread') !== '1' || a.seen_at == null)
      .filter(a => q.get('bookmarked') !== '1' || a.bookmarked_at != null)
      .filter(a => q.get('liked') !== '1' || a.liked_at != null)
      .sort(byDate)
    const after = q.get('cursor') && JSON.parse(q.get('cursor')!)
    const rest = after ? matching.filter(a => byDate(a, after) > 0) : matching.slice(Number(q.get('offset')))
    const articles = rest.slice(0, Math.min(Number(q.get('limit')), 100))
    const last = articles[articles.length - 1]
    const has_more = articles.length < rest.length
    const response = {
      articles,
      total: matching.length,
      has_more,
      ...(has_more && q.get('liked') !== '1' ? { next_cursor: JSON.stringify({ id: last.id, published_at: last.published_at }) } : {}),
    }
    server.onAnswer?.(articles)
    if (server.gate) await server.gate
    return response
  }),
}))

vi.mock('../../lib/markSeenWithQueue', () => ({ markSeenOnServer: vi.fn(() => Promise.resolve()) }))
vi.mock('../../lib/readTracker', () => ({ trackRead: vi.fn(), isReadInSession: vi.fn(() => false) }))
vi.mock('../../hooks/use-is-touch-device', () => ({ useIsTouchDevice: () => false }))
vi.mock('../ui/mascot', () => ({ Mascot: () => null }))
// The article view opened over the list: it has the article under a key of its own, and its own button
vi.mock('./article-overlay', async () => {
  const { default: useSWR } = await import('swr')
  const { useArticleActions } = await import('../../hooks/use-article-actions')
  const { fetcher } = await import('../../lib/fetcher')
  return {
    ArticleOverlay: ({ articleUrl }: { articleUrl: string | null }) => {
      const key = `/api/articles/by-url?url=${encodeURIComponent(articleUrl ?? '')}`
      const { data } = useSWR<ArticleDetail>(articleUrl && key, fetcher)
      const { isBookmarked, toggleBookmark } = useArticleActions(data, key)
      return articleUrl && <button onClick={() => void toggleBookmark()}>overlay: {data ? `bookmarked ${isBookmarked}` : 'loading'}</button>
    },
  }
})
vi.mock('../feed/feed-error-banner', () => ({ FeedErrorBanner: () => null }))
vi.mock('./article-card', () => ({
  ArticleCard: ({ article }: { article: ArticleListItem }) => <span>{article.title}{article.bookmarked_at && ' (bookmarked)'}</span>,
}))

import { createRef } from 'react'
import { ArticleList, type ArticleListHandle } from './article-list'
import { apiPatch } from '../../lib/fetcher'
import { markSeenOnServer } from '../../lib/markSeenWithQueue'

/** Article `id`, published `id` minutes into the day: a higher id is newer. */
function article(id: number, overrides: Partial<ArticleListItem> = {}): ArticleListItem {
  return {
    id,
    feed_id: 1,
    feed_name: 'Feed',
    title: `Article ${id}`,
    url: `https://example.com/${id}`,
    published_at: new Date(Date.UTC(2026, 0, 1, 0, id)).toISOString(),
    lang: 'en',
    summary: null,
    excerpt: null,
    og_image: null,
    seen_at: null,
    read_at: null,
    bookmarked_at: null,
    liked_at: null,
    ...overrides,
  }
}

const range = (from: number, to: number) => Array.from({ length: from - to + 1 }, (_, i) => from - i)

const settings = {
  dateMode: 'relative', autoMarkRead: 'off', showUnreadIndicator: 'on', indicatorStyle: 'dot',
  showThumbnails: 'off', showFeedActivity: 'off', layout: 'list', articleOpenMode: 'page',
  keyboardNavigation: 'on', categoryUnreadOnly: 'off', mascot: 'off',
}

/** Stands in for the sidebar, which starts fetches through the same context. */
function FetchButtons() {
  const { startFeedFetch, subscribeFeedFetch } = useFetchProgressContext()
  const navigate = useNavigate()
  return (
    <>
      <button onClick={() => void navigate('/feeds/1')}>open feed 1</button>
      <button onClick={() => void navigate('/feeds/2')}>open feed 2</button>
      <button onClick={() => void navigate('/article')}>open article</button>
      <button onClick={() => void startFeedFetch(1)}>fetch</button>
      <button onClick={() => void subscribeFeedFetch(1)}>subscribe</button>
    </>
  )
}

function Layout() {
  return (
    <FetchProgressProvider>
      <KeyboardNavigationProvider>
        <FetchButtons />
        <Outlet context={{ settings }} />
      </KeyboardNavigationProvider>
    </FetchProgressProvider>
  )
}

const listHandle = createRef<ArticleListHandle>()

function renderList(path: string) {
  return render(
    <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0, revalidateIfStale: false, revalidateOnFocus: false }}>
      <MemoryRouter initialEntries={[path]}>
        <LocaleContext.Provider value={{ locale: 'en', setLocale: vi.fn() }}>
          <Routes>
            <Route element={<Layout />}>
              <Route path="feeds/:feedId" element={<ArticleList />} />
              <Route path="categories/:categoryId" element={<ArticleList />} />
              <Route path="article" element={<p>An article</p>} />
              <Route path="*" element={<ArticleList ref={listHandle} />} />
            </Route>
          </Routes>
        </LocaleContext.Provider>
      </MemoryRouter>
    </SWRConfig>,
  )
}

const row = (id: number) => document.querySelector<HTMLElement>(`[data-article-id="${id}"]`)
const shownIds = () => [...document.querySelectorAll<HTMLElement>('[data-article-id]')].map(el => Number(el.dataset.articleId))

/** Every IntersectionObserver callback, by the element it was asked to observe. */
let observed: Map<Element, IntersectionObserverCallback>

/** Scrolling to the end of the list: the sentinel comes into view. */
async function scrollToEnd() {
  const sentinel = [...observed.keys()].reverse().find(el => el.isConnected && !(el as HTMLElement).dataset.articleId)!
  await act(async () => {
    observed.get(sentinel)!([{ isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver)
  })
}

/** An article's row is reported at `top`, where the header ends at 48. */
function reportAt(id: number, top: number) {
  const el = row(id)!
  act(() => {
    observed.get(el)!(
      [{ target: el, boundingClientRect: { top }, rootBounds: { top: 48 } } as unknown as IntersectionObserverEntry],
      {} as IntersectionObserver,
    )
  })
}

const click = runFetch
async function runFetch(button = 'fetch') {
  await act(async () => { fireEvent.click(screen.getByText(button)) })
}

describe('ArticleList after a feed fetch', () => {
  beforeEach(() => {
    server.articles = []
    server.requests = []
    server.gate = null
    server.articleGate = null
    server.onAnswer = null
    settings.articleOpenMode = 'page'
    settings.autoMarkRead = 'off'
    settings.categoryUnreadOnly = 'off'
    vi.mocked(markSeenOnServer).mockClear()
    vi.mocked(apiPatch).mockImplementation(() => Promise.resolve())
    observed = new Map()
    vi.stubGlobal('IntersectionObserver', class {
      constructor(private callback: IntersectionObserverCallback) {}
      observe(el: Element) { observed.set(el, this.callback) }
      unobserve() {}
      disconnect() {}
    })
    vi.stubGlobal('fetch', vi.fn(async () => new Response('data: {"type":"feed-complete","feed_id":1}\n')))
    // The sentinel stays out of view unless a test scrolls to it
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ top: 100_000, bottom: 100_050 } as DOMRect)
    Element.prototype.scrollIntoView = vi.fn()
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it.each([
    ['fetch', '/feeds/1'],
    ['fetch', '/categories/1'],
    ['fetch', '/inbox'],
    ['subscribe', '/feeds/1'],
  ])('shows the new articles when a %s ends on %s', async (button, path) => {
    server.articles = [article(1), article(2)]
    renderList(path)
    await waitFor(() => expect(shownIds()).toEqual([2, 1]))

    server.articles.push(article(3), article(4))
    await runFetch(button)

    await waitFor(() => expect(shownIds()).toEqual([4, 3, 2, 1]))
  })

  it('fills a list that was empty', async () => {
    renderList('/feeds/1')
    await screen.findByText('No articles')

    server.articles.push(article(1))
    await runFetch()

    await waitFor(() => expect(shownIds()).toEqual([1]))
  })

  it('puts an article published earlier in its place', async () => {
    server.articles = [article(1), article(5)]
    renderList('/feeds/1')
    await waitFor(() => expect(shownIds()).toEqual([5, 1]))

    server.articles.push(article(3))
    await runFetch()

    await waitFor(() => expect(shownIds()).toEqual([5, 3, 1]))
  })

  it('keeps the articles read since the unread list was opened', async () => {
    server.articles = [article(1), article(2), article(3)]
    renderList('/inbox')
    await waitFor(() => expect(shownIds()).toEqual([3, 2, 1]))

    server.articles.find(a => a.id === 2)!.seen_at = '2026-01-02T00:00:00Z'
    server.articles.push(article(4))
    await runFetch()

    await waitFor(() => expect(shownIds()).toEqual([4, 3, 2, 1]))
  })

  it('keeps every loaded page, and goes on to the next one without repeating articles', async () => {
    server.articles = range(60, 1).map(id => article(id))
    renderList('/feeds/1')
    await waitFor(() => expect(shownIds()).toHaveLength(20))
    await scrollToEnd()
    await waitFor(() => expect(shownIds()).toHaveLength(40))

    server.articles.push(article(61), article(62), article(63))
    await runFetch()
    await waitFor(() => expect(shownIds()).toEqual(range(63, 21)))

    await scrollToEnd()
    await waitFor(() => expect(shownIds()).toEqual(range(63, 1)))
  })

  it('waits for a page that is still loading, and loses neither', async () => {
    server.articles = range(40, 1).map(id => article(id))
    renderList('/feeds/1')
    await waitFor(() => expect(shownIds()).toHaveLength(20))

    let open = () => {}
    server.gate = new Promise(resolve => { open = resolve })
    await scrollToEnd()
    server.articles.push(article(41))
    await runFetch()
    server.gate = null
    await act(async () => { open() })

    await waitFor(() => expect(shownIds()).toEqual(range(41, 1)))
  })

  it('does not bring back what a reload took out while the new articles were being loaded', async () => {
    server.articles = [article(1), article(2)]
    renderList('/inbox')
    await waitFor(() => expect(shownIds()).toEqual([2, 1]))

    let open = () => {}
    server.gate = new Promise(resolve => { open = resolve })
    await runFetch()
    server.gate = null
    // Mark all as read, then an article that is still unread arrives
    for (const a of server.articles) a.seen_at = '2026-01-02T00:00:00Z'
    server.articles.push(article(3))
    await act(async () => { listHandle.current!.revalidate() })
    await waitFor(() => expect(shownIds()).toEqual([3]))
    await act(async () => { open() })

    await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)) })
    expect(shownIds()).toEqual([3])
  })

  it('keeps the article selected with the keyboard', async () => {
    server.articles = [article(1), article(2)]
    renderList('/feeds/1')
    await waitFor(() => expect(shownIds()).toEqual([2, 1]))
    fireEvent.keyDown(document.body, { key: 'j' })
    expect(row(2)!.getAttribute('aria-selected')).toBe('true')

    server.articles.push(article(3))
    await runFetch()

    await waitFor(() => expect(shownIds()).toEqual([3, 2, 1]))
    expect(row(2)!.getAttribute('aria-selected')).toBe('true')
    expect(row(3)!.getAttribute('aria-selected')).toBeNull()
  })

  it.each(['open feed 2', 'open article'])('adds them when the list is opened again after "%s", keeping what was read', async (leave) => {
    server.articles = [article(1), article(2), article(9, { feed_id: 2 })]
    renderList('/feeds/1')
    await waitFor(() => expect(shownIds()).toEqual([2, 1]))
    await click(leave)
    await waitFor(() => expect(row(1)).toBeNull())

    server.articles.push(article(3))
    await runFetch()
    await click('open feed 1')

    await waitFor(() => expect(shownIds()).toEqual([3, 2, 1]))
  })

  it('does not ask the server again for a list opened again without a fetch', async () => {
    server.articles = [article(1), article(9, { feed_id: 2 })]
    renderList('/feeds/1')
    await waitFor(() => expect(shownIds()).toEqual([1]))
    await click('open feed 2')
    await waitFor(() => expect(shownIds()).toEqual([9]))
    const before = server.requests.length

    await click('open feed 1')
    await waitFor(() => expect(shownIds()).toEqual([1]))
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)) })

    expect(server.requests).toHaveLength(before)
  })

  it('keeps the added articles and a bookmark set from the keyboard when the next page loads', async () => {
    server.articles = range(40, 1).map(id => article(id))
    renderList('/feeds/1')
    await waitFor(() => expect(shownIds()).toHaveLength(20))
    server.articles.push(...range(65, 41).map(id => article(id)))
    await runFetch()
    await waitFor(() => expect(shownIds()).toEqual(range(65, 21)))

    fireEvent.keyDown(document.body, { key: 'j' })
    fireEvent.keyDown(document.body, { key: 'b' })
    expect(await screen.findByText('Article 65 (bookmarked)')).toBeTruthy()
    server.requests = []
    await scrollToEnd()

    await waitFor(() => expect(shownIds()).toEqual(range(65, 1)))
    // Only the next page: the ones loaded before are not loaded again
    expect(server.requests).toHaveLength(1)
    expect(screen.getByText('Article 65 (bookmarked)')).toBeTruthy()
  })

  it.each([
    // [first save, second save, bookmarked in the end]
    [false, null, false],
    [false, false, false],
    [true, false, true],
  ])('shows what the server has when saving a bookmark fails (%s, %s), and keeps the added articles', async (first, second, expected) => {
    const answers: ((ok: boolean) => Promise<void>)[] = []
    vi.mocked(apiPatch).mockImplementation(() => new Promise<void>((resolve, reject) => {
      answers.push(ok => act(async () => { if (ok) resolve(); else reject(new Error('offline')) }))
    }))
    server.articles = range(40, 1).map(id => article(id))
    renderList('/feeds/1')
    await waitFor(() => expect(shownIds()).toHaveLength(20))
    server.articles.push(...range(65, 41).map(id => article(id)))
    await runFetch()
    await waitFor(() => expect(shownIds()).toEqual(range(65, 21)))
    server.requests = []

    fireEvent.keyDown(document.body, { key: 'j' })
    fireEvent.keyDown(document.body, { key: 'b' })
    expect(await screen.findByText('Article 65 (bookmarked)')).toBeTruthy()
    if (second !== null) {
      fireEvent.keyDown(document.body, { key: 'b' })
      expect(await screen.findByText('Article 65')).toBeTruthy()
    }
    await answers[0](first)
    if (second !== null) await answers[1](second)

    const title = expected ? 'Article 65 (bookmarked)' : 'Article 65'
    expect(await screen.findByText(title)).toBeTruthy()
    // Loading the list again would drop the articles read since
    expect(server.requests).toEqual([])
    await scrollToEnd()
    await waitFor(() => expect(shownIds()).toEqual(range(65, 1)))
    expect(screen.getByText(title)).toBeTruthy()
  })

  it.each(['list', 'article'])('takes back a bookmark changed in the list and in the open article (%s first) in both when neither is saved', async (firstIn) => {
    const fails: (() => void)[] = []
    vi.mocked(apiPatch).mockImplementation(() => new Promise<void>((_, reject) => { fails.push(() => reject(new Error('offline'))) }))
    settings.articleOpenMode = 'overlay'
    server.articles = [article(1)]
    renderList('/feeds/1')
    await screen.findByText('Article 1')
    fireEvent.keyDown(document.body, { key: 'j' })
    const button = await screen.findByText('overlay: bookmarked false')
    const taps = [() => fireEvent.keyDown(document.body, { key: 'b' }), () => fireEvent.click(button)]
    if (firstIn === 'article') taps.reverse()
    for (const tap of taps) await act(async () => { tap() })
    server.articleGate = new Promise(() => {}) // no answer that would correct it
    for (const fail of fails) await act(async () => { fail() })

    expect(fails).toHaveLength(2)
    expect(await screen.findByText('Article 1')).toBeTruthy()
    expect(screen.getByText('overlay: bookmarked false')).toBeTruthy()
  })

  it('still loads the open article when it is bookmarked from the list before it arrived', async () => {
    let arrive!: () => void
    server.articleGate = new Promise(resolve => { arrive = resolve })
    settings.articleOpenMode = 'overlay'
    server.articles = [article(1)]
    vi.mocked(apiPatch).mockImplementation(async () => { server.articles = [article(1, { bookmarked_at: '2026-01-02' })] })
    renderList('/feeds/1')
    await screen.findByText('Article 1')
    fireEvent.keyDown(document.body, { key: 'j' })
    await screen.findByText('overlay: loading')
    await act(async () => { fireEvent.keyDown(document.body, { key: 'b' }) })
    await act(async () => { arrive() })
    expect(await screen.findByText('overlay: bookmarked true')).toBeTruthy()
  })

  it('takes back a failed bookmark in the list it was set in, when another one is open by then', async () => {
    let fail!: () => void
    vi.mocked(apiPatch).mockImplementation(() => new Promise<void>((_, reject) => { fail = () => reject(new Error('offline')) }))
    server.articles = [article(1), article(2, { feed_id: 2 })]
    renderList('/feeds/1')
    await screen.findByText('Article 1')
    fireEvent.keyDown(document.body, { key: 'j' })
    fireEvent.keyDown(document.body, { key: 'b' })
    await screen.findByText('Article 1 (bookmarked)')
    await click('open feed 2')
    await screen.findByText('Article 2')
    await act(async () => { fail() })

    await click('open feed 1')
    expect(await screen.findByText('Article 1')).toBeTruthy()
  })

  it('does not reload bookmarks, which a fetch adds nothing to', async () => {
    server.articles = [article(1, { bookmarked_at: '2026-01-02' })]
    renderList('/bookmarks')
    await waitFor(() => expect(shownIds()).toEqual([1]))
    const before = server.requests.length

    await runFetch()
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)) })

    expect(server.requests).toHaveLength(before)
  })

  it('marks an article added above the screen as read only after it has been on screen', async () => {
    settings.autoMarkRead = 'on'
    server.articles = [article(1), article(2)]
    const { unmount } = renderList('/inbox')
    await waitFor(() => expect(shownIds()).toEqual([2, 1]))

    server.articles.push(article(3))
    await runFetch()
    await waitFor(() => expect(row(3)).not.toBeNull())

    reportAt(3, -500)
    expect(row(3)!.dataset.articleUnread).toBe('1')
    // An article that was there before still counts as passed
    reportAt(2, -400)
    expect(row(2)!.dataset.articleUnread).toBe('0')

    reportAt(3, 60)
    reportAt(3, -500)
    expect(row(3)!.dataset.articleUnread).toBe('0')

    unmount()
    expect(markSeenOnServer).toHaveBeenCalledWith([2, 3])
  })

  it('keeps the first visible article where it is when articles are added above it', async () => {
    server.articles = [article(1), article(2)]
    renderList('/feeds/1')
    await waitFor(() => expect(shownIds()).toEqual([2, 1]))

    // Rows of 100px in a page scrolled by 150px: article 2 is out of view, article 1 is cut by the top edge
    const page = document.documentElement
    Object.defineProperty(document, 'scrollingElement', { configurable: true, value: page })
    page.scrollTop = 150
    vi.mocked(HTMLElement.prototype.getBoundingClientRect).mockImplementation(function (this: HTMLElement) {
      const index = shownIds().indexOf(Number(this.dataset.articleId))
      const top = index === -1 ? 100_000 : index * 100 - page.scrollTop
      return { top, bottom: top + 100 } as DOMRect
    })

    server.articles.push(article(3), article(4))
    await runFetch()

    await waitFor(() => expect(shownIds()).toEqual([4, 3, 2, 1]))
    expect(page.scrollTop).toBe(350)
    page.scrollTop = 0
  })

  it('stays at the top, where the new articles appear', async () => {
    server.articles = [article(1)]
    renderList('/feeds/1')
    await waitFor(() => expect(shownIds()).toEqual([1]))
    const page = document.documentElement
    Object.defineProperty(document, 'scrollingElement', { configurable: true, value: page })
    page.scrollTop = 0

    server.articles.push(article(2))
    await runFetch()

    await waitFor(() => expect(shownIds()).toEqual([2, 1]))
    expect(page.scrollTop).toBe(0)
  })

  describe('going on to the next page', () => {
    const markSeen = (ids: number[]) => {
      for (const a of server.articles) if (ids.includes(a.id)) a.seen_at ??= '2026-01-02T00:00:00Z'
    }

    it.each(['/inbox', '/categories/1'])('shows every unread article of %s, whatever was read before it', async (path) => {
      settings.categoryUnreadOnly = 'on'
      server.articles = range(70, 1).map(id => article(id))
      renderList(path)
      await waitFor(() => expect(shownIds()).toHaveLength(20))
      markSeen([70, 65, 60, 51])
      await scrollToEnd()
      await waitFor(() => expect(shownIds()).toHaveLength(40))
      markSeen(range(50, 31))
      await scrollToEnd()
      await waitFor(() => expect(shownIds()).toHaveLength(60))
      await scrollToEnd()

      await waitFor(() => expect(shownIds()).toEqual(range(70, 1)))
    })

    it('reaches every unread article with the keyboard', async () => {
      settings.articleOpenMode = 'overlay'
      server.articles = range(50, 1).map(id => article(id))
      renderList('/inbox')
      await waitFor(() => expect(shownIds()).toHaveLength(20))

      const opened: number[] = []
      for (let i = 0; i < 50; i++) {
        await act(async () => { fireEvent.keyDown(document.body, { key: 'j' }) })
        const id = Number(document.querySelector<HTMLElement>('[data-article-id][aria-selected=true]')!.dataset.articleId)
        opened.push(id)
        markSeen([id]) // opening an article marks it as read
      }

      expect(opened).toEqual(range(50, 1))
    })

    it('shows every unread article when some are read while a fetch adds new ones', async () => {
      server.articles = range(260, 1).map(id => article(id))
      renderList('/inbox')
      await waitFor(() => expect(shownIds()).toHaveLength(20))
      for (const count of [40, 60, 80, 100, 120]) {
        await scrollToEnd()
        await waitFor(() => expect(shownIds()).toHaveLength(count))
      }

      // More than one request is needed to bring the list up to date; articles are read in between
      server.articles.push(article(261), article(262), article(1000, { published_at: article(150).published_at }))
      server.onAnswer = () => { markSeen(range(255, 236)); server.onAnswer = null }
      await runFetch()
      await waitFor(() => expect(shownIds()).toHaveLength(123))
      while (shownIds().length < 263) {
        const before = shownIds().length
        await scrollToEnd()
        await waitFor(() => expect(shownIds().length).toBeGreaterThan(before))
      }

      expect(new Set(shownIds())).toEqual(new Set([1000, ...range(262, 1)]))
      expect(shownIds().indexOf(1000)).toBe(shownIds().indexOf(150) + 1)
    })

    it('shows every bookmark after one on the first page was taken back', async () => {
      server.articles = range(50, 1).map(id => article(id, { bookmarked_at: '2026-01-02' }))
      vi.mocked(apiPatch).mockImplementation(async () => { server.articles.find(a => a.id === 50)!.bookmarked_at = null })
      renderList('/bookmarks')
      await waitFor(() => expect(shownIds()).toHaveLength(20))
      await scrollToEnd()
      await waitFor(() => expect(shownIds()).toHaveLength(40))
      fireEvent.keyDown(document.body, { key: 'j' })
      await act(async () => { fireEvent.keyDown(document.body, { key: 'b' }) })
      await scrollToEnd()

      await waitFor(() => expect(shownIds()).toEqual(range(49, 1)))
    })

    it('goes on by offset where the server gives no cursor', async () => {
      server.articles = range(30, 1).map(id => article(id, { liked_at: '2026-01-02' }))
      renderList('/likes')
      await waitFor(() => expect(shownIds()).toHaveLength(20))
      await scrollToEnd()

      await waitFor(() => expect(shownIds()).toEqual(range(30, 1)))
    })

    /** The list with its first three pages loaded; the later ones are cached under a cursor */
    async function renderThreePages(path: string) {
      server.articles = range(100, 1).map(id => article(id))
      renderList(path)
      await waitFor(() => expect(shownIds()).toHaveLength(20))
      for (const count of [40, 60]) {
        await scrollToEnd()
        await waitFor(() => expect(shownIds()).toHaveLength(count))
      }
    }

    it('does not load a later page again after a bookmark was set on it', async () => {
      await renderThreePages('/feeds/1')
      for (let i = 0; i < 25; i++) fireEvent.keyDown(document.body, { key: 'j' })
      await act(async () => { fireEvent.keyDown(document.body, { key: 'b' }) })
      expect(await screen.findByText('Article 76 (bookmarked)')).toBeTruthy()

      server.requests = []
      await scrollToEnd()
      await waitFor(() => expect(shownIds()).toHaveLength(80))
      expect(server.requests).toHaveLength(1)
      expect(screen.getByText('Article 76 (bookmarked)')).toBeTruthy()
    })

    it('does not load a later page again after a fetch added an article to it', async () => {
      await renderThreePages('/inbox')
      markSeen([90, 70, 50])
      server.articles.push(article(1000, { published_at: article(55).published_at }))
      await runFetch()
      await waitFor(() => expect(shownIds()).toHaveLength(61))

      server.requests = []
      await scrollToEnd()
      await waitFor(() => expect(shownIds()).toHaveLength(81))
      expect(server.requests).toHaveLength(1)
      expect(shownIds()).toEqual([...range(100, 55), 1000, ...range(54, 21)])
    })
  })
})
