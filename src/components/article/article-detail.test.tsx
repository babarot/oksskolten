import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react'
import { MemoryRouter, Routes, Route, Outlet } from 'react-router-dom'
import { SWRConfig, useSWRConfig } from 'swr'
import { LocaleContext } from '../../lib/i18n'
import { TooltipProvider } from '../ui/tooltip'
import { KeyboardNavigationProvider } from '../../contexts/keyboard-navigation-context'

const { mockApiPatch, mockApiPost, mockStreamPost, mockTrackRead, mockQueueSeenIds } = vi.hoisted(() => ({
  mockApiPatch: vi.fn(),
  mockApiPost: vi.fn(() => Promise.resolve()),
  mockStreamPost: vi.fn(),
  mockTrackRead: vi.fn(),
  mockQueueSeenIds: vi.fn((_ids: number[]) => Promise.resolve()),
}))

vi.mock('../../lib/fetcher', async () => {
  const actual = await vi.importActual<typeof import('../../lib/fetcher')>('../../lib/fetcher')
  return {
    ...actual,
    apiPatch: mockApiPatch,
    apiPost: mockApiPost,
    streamPost: mockStreamPost,
  }
})

vi.mock('../../lib/readTracker', () => ({
  trackRead: (...args: unknown[]) => mockTrackRead(...args),
}))

vi.mock('../../lib/offlineQueue', () => ({
  queueSeenIds: (ids: number[]) => mockQueueSeenIds(ids),
}))

vi.mock('../../hooks/use-rewrite-internal-links', () => ({
  useRewriteInternalLinks: (html: string) => ({ rewrittenHtml: html }),
}))

vi.mock('../../hooks/use-metrics', () => ({
  useMetrics: () => ({ metrics: null, report: vi.fn(), reset: vi.fn(), formatMetrics: vi.fn(() => null) }),
}))

vi.mock('../../hooks/use-summarize', () => ({
  useSummarize: () => ({
    summary: null,
    summarizing: false,
    streamingText: '',
    handleSummarize: vi.fn(),
    summaryHtml: '',
    streamingHtml: '',
    error: null,
  }),
}))

const mockUseTranslate = vi.fn((_article?: { id: number; full_text_translated: string | null }, _metrics?: unknown, _targetLang?: string) => ({
  viewMode: 'original' as const,
  setViewMode: vi.fn(),
  translating: false,
  translatingText: '',
  fullTextTranslated: null,
  handleTranslate: vi.fn(),
  translatingHtml: '',
  error: null,
}))

vi.mock('../../hooks/use-translate', () => ({
  useTranslate: (...args: Parameters<typeof mockUseTranslate>) => mockUseTranslate(...args),
}))

vi.mock('../ui/ImageLightbox', () => ({
  ImageLightbox: () => null,
}))

vi.mock('../chat/chat-fab', () => ({
  ChatFab: () => null,
}))

import { ArticleDetail } from './article-detail'

const mockSettings = {
  internalLinks: 'on' as const,
  colorMode: 'system' as const,
  setColorMode: vi.fn(),
  themeName: 'default',
  setTheme: vi.fn(),
  themes: [{ name: 'default', label: 'Default' }],
  dateMode: 'relative' as const,
  setDateMode: vi.fn(),
  autoMarkRead: 'off' as const,
  setAutoMarkRead: vi.fn(),
  showUnreadIndicator: 'on' as const,
  setShowUnreadIndicator: vi.fn(),
  indicatorStyle: 'dot' as const,
  showThumbnails: 'on' as const,
  setShowThumbnails: vi.fn(),
  showFeedActivity: 'on' as const,
  setShowFeedActivity: vi.fn(),
  highlightTheme: 'github-dark' as const,
  setHighlightTheme: vi.fn(),
  articleFont: 'sans' as const,
  setArticleFont: vi.fn(),
  save: vi.fn(),
}

function OutletWrapper() {
  return (
    <KeyboardNavigationProvider>
      <Outlet context={{ settings: mockSettings, sidebarOpen: false, setSidebarOpen: vi.fn() }} />
    </KeyboardNavigationProvider>
  )
}

describe('ArticleDetail bookmark', () => {
  const articleUrl = 'https://example.com/posts/1'
  const articleKey = `/api/articles/by-url?url=${encodeURIComponent(articleUrl)}`
  const article = {
    id: 1,
    feed_id: 2,
    feed_name: 'Example Feed',
    title: 'Example Article',
    url: articleUrl,
    published_at: '2026-03-04T00:00:00.000Z',
    lang: 'en',
    summary: null,
    full_text: 'Body',
    full_text_translated: null,
    translated_lang: null,
    seen_at: '2026-03-04T00:00:00.000Z',
    read_at: '2026-03-04T00:00:00.000Z',
    bookmarked_at: null,
    liked_at: null,
  }

  beforeEach(() => {
    mockApiPatch.mockReset()
    mockApiPatch.mockResolvedValue({ bookmarked_at: '2026-03-05T00:00:00.000Z' })
    mockApiPost.mockReset()
    mockApiPost.mockResolvedValue(undefined)
    mockTrackRead.mockReset()
    mockQueueSeenIds.mockClear()
  })

  it('updates the bookmark button immediately after click', async () => {
    render(
      <MemoryRouter>
        <LocaleContext.Provider value={{ locale: 'ja', setLocale: vi.fn() }}>
          <TooltipProvider>
            <SWRConfig value={{ provider: () => new Map(), fallback: { [articleKey]: article } }}>
              <Routes>
                <Route element={<OutletWrapper />}>
                  <Route path="*" element={<ArticleDetail articleUrl={articleUrl} />} />
                </Route>
              </Routes>
            </SWRConfig>
          </TooltipProvider>
        </LocaleContext.Provider>
      </MemoryRouter>,
    )

    const buttons = screen.getAllByRole('button', { pressed: false })
    // First aria-pressed button is bookmark, second is like
    const bookmarkBtn = buttons[0]
    const icon = bookmarkBtn.querySelector('svg')
    expect(icon?.getAttribute('fill')).toBe('none')

    fireEvent.click(bookmarkBtn)

    await waitFor(() => {
      expect(screen.getAllByRole('button', { pressed: true })).toHaveLength(1)
    })
    expect(bookmarkBtn.querySelector('svg')?.getAttribute('fill')).toBe('currentColor')
    expect(mockApiPatch).toHaveBeenCalledWith('/api/articles/1/bookmark', { bookmarked: true })
  })
})

describe('ArticleDetail like', () => {
  const articleUrl = 'https://example.com/posts/1'
  const articleKey = `/api/articles/by-url?url=${encodeURIComponent(articleUrl)}`
  const article = {
    id: 1,
    feed_id: 2,
    feed_name: 'Example Feed',
    title: 'Example Article',
    url: articleUrl,
    published_at: '2026-03-04T00:00:00.000Z',
    lang: 'en',
    summary: null,
    full_text: 'Body',
    full_text_translated: null,
    translated_lang: null,
    seen_at: '2026-03-04T00:00:00.000Z',
    read_at: '2026-03-04T00:00:00.000Z',
    bookmarked_at: null,
    liked_at: null,
  }

  beforeEach(() => {
    mockApiPatch.mockReset()
    mockApiPatch.mockResolvedValue({ liked_at: '2026-03-05T00:00:00.000Z' })
    mockApiPost.mockReset()
    mockApiPost.mockResolvedValue(undefined)
    mockTrackRead.mockReset()
    mockQueueSeenIds.mockClear()
  })

  beforeEach(() => {
    mockUseTranslate.mockClear()
  })

  it('updates the like button immediately after click', async () => {
    render(
      <MemoryRouter>
        <LocaleContext.Provider value={{ locale: 'ja', setLocale: vi.fn() }}>
          <TooltipProvider>
            <SWRConfig value={{ provider: () => new Map(), fallback: { [articleKey]: article } }}>
              <Routes>
                <Route element={<OutletWrapper />}>
                  <Route path="*" element={<ArticleDetail articleUrl={articleUrl} />} />
                </Route>
              </Routes>
            </SWRConfig>
          </TooltipProvider>
        </LocaleContext.Provider>
      </MemoryRouter>,
    )

    const buttons = screen.getAllByRole('button', { pressed: false })
    // First aria-pressed button is bookmark, second is like
    const likeBtn = buttons[1]
    const icon = likeBtn.querySelector('svg')
    expect(icon?.getAttribute('fill')).toBe('none')

    fireEvent.click(likeBtn)

    await waitFor(() => {
      const pressedButtons = screen.getAllByRole('button', { pressed: true })
      expect(pressedButtons).toHaveLength(1)
    })
    expect(likeBtn.querySelector('svg')?.getAttribute('fill')).toBe('currentColor')
    expect(mockApiPatch).toHaveBeenCalledWith('/api/articles/1/like', { liked: true })
  })

})

describe('ArticleDetail stale translation filtering', () => {
  const articleUrl = 'https://example.com/posts/1'
  const articleKey = `/api/articles/by-url?url=${encodeURIComponent(articleUrl)}`

  beforeEach(() => {
    mockApiPatch.mockReset()
    mockApiPost.mockReset()
    mockApiPost.mockResolvedValue(undefined)
    mockTrackRead.mockReset()
    mockQueueSeenIds.mockClear()
    mockUseTranslate.mockClear()
  })

  it('passes full_text_translated: null when translated_lang does not match locale', () => {
    const article = {
      id: 1,
      feed_id: 2,
      feed_name: 'Example Feed',
      title: 'Example Article',
      url: articleUrl,
      published_at: '2026-03-04T00:00:00.000Z',
      lang: 'fr',
      summary: null,
      full_text: 'Contenu français',
      full_text_translated: '古い日本語訳',
      translated_lang: 'ja',
      seen_at: '2026-03-04T00:00:00.000Z',
      read_at: '2026-03-04T00:00:00.000Z',
      bookmarked_at: null,
      liked_at: null,
    }

    render(
      <MemoryRouter>
        <LocaleContext.Provider value={{ locale: 'en', setLocale: vi.fn() }}>
          <TooltipProvider>
            <SWRConfig value={{ provider: () => new Map(), fallback: { [articleKey]: article } }}>
              <Routes>
                <Route element={<OutletWrapper />}>
                  <Route path="*" element={<ArticleDetail articleUrl={articleUrl} />} />
                </Route>
              </Routes>
            </SWRConfig>
          </TooltipProvider>
        </LocaleContext.Provider>
      </MemoryRouter>,
    )

    // translated_lang='ja' but locale='en' → stale, should pass null
    expect(mockUseTranslate).toHaveBeenCalled()
    const firstArg = mockUseTranslate.mock.calls[0]![0]
    expect(firstArg).toEqual({ id: 1, full_text_translated: null })
  })

  it('passes full_text_translated when translated_lang matches locale', () => {
    const article = {
      id: 1,
      feed_id: 2,
      feed_name: 'Example Feed',
      title: 'Example Article',
      url: articleUrl,
      published_at: '2026-03-04T00:00:00.000Z',
      lang: 'fr',
      summary: null,
      full_text: 'Contenu français',
      full_text_translated: '日本語訳',
      translated_lang: 'ja',
      seen_at: '2026-03-04T00:00:00.000Z',
      read_at: '2026-03-04T00:00:00.000Z',
      bookmarked_at: null,
      liked_at: null,
    }

    render(
      <MemoryRouter>
        <LocaleContext.Provider value={{ locale: 'ja', setLocale: vi.fn() }}>
          <TooltipProvider>
            <SWRConfig value={{ provider: () => new Map(), fallback: { [articleKey]: article } }}>
              <Routes>
                <Route element={<OutletWrapper />}>
                  <Route path="*" element={<ArticleDetail articleUrl={articleUrl} />} />
                </Route>
              </Routes>
            </SWRConfig>
          </TooltipProvider>
        </LocaleContext.Provider>
      </MemoryRouter>,
    )

    // translated_lang='ja' and locale='ja' → current, should pass the translation
    expect(mockUseTranslate).toHaveBeenCalled()
    const firstArg = mockUseTranslate.mock.calls[0]![0]
    expect(firstArg).toEqual({ id: 1, full_text_translated: '日本語訳' })
  })

  it('passes full_text_translated: null when translated_lang is null', () => {
    const article = {
      id: 1,
      feed_id: 2,
      feed_name: 'Example Feed',
      title: 'Example Article',
      url: articleUrl,
      published_at: '2026-03-04T00:00:00.000Z',
      lang: 'fr',
      summary: null,
      full_text: 'Contenu français',
      full_text_translated: 'legacy translation',
      translated_lang: null,
      seen_at: '2026-03-04T00:00:00.000Z',
      read_at: '2026-03-04T00:00:00.000Z',
      bookmarked_at: null,
      liked_at: null,
    }

    render(
      <MemoryRouter>
        <LocaleContext.Provider value={{ locale: 'ja', setLocale: vi.fn() }}>
          <TooltipProvider>
            <SWRConfig value={{ provider: () => new Map(), fallback: { [articleKey]: article } }}>
              <Routes>
                <Route element={<OutletWrapper />}>
                  <Route path="*" element={<ArticleDetail articleUrl={articleUrl} />} />
                </Route>
              </Routes>
            </SWRConfig>
          </TooltipProvider>
        </LocaleContext.Provider>
      </MemoryRouter>,
    )

    // translated_lang=null (legacy) → stale, should pass null
    expect(mockUseTranslate).toHaveBeenCalled()
    const firstArg = mockUseTranslate.mock.calls[0]![0]
    expect(firstArg).toEqual({ id: 1, full_text_translated: null })
  })
})

describe('ArticleDetail translation display', () => {
  const articleUrl = 'https://example.com/posts/1'
  const articleKey = `/api/articles/by-url?url=${encodeURIComponent(articleUrl)}`
  const article = {
    id: 1,
    feed_id: 2,
    feed_name: 'Example Feed',
    title: 'Example Article',
    url: articleUrl,
    published_at: '2026-03-04T00:00:00.000Z',
    lang: 'en',
    summary: null,
    full_text: 'Original body',
    full_text_translated: null,
    translated_lang: null,
    seen_at: '2026-03-04T00:00:00.000Z',
    read_at: '2026-03-04T00:00:00.000Z',
    bookmarked_at: null,
    liked_at: null,
  }
  const defaultUseTranslate = mockUseTranslate.getMockImplementation()!

  beforeEach(async () => {
    const actual = await vi.importActual<typeof import('../../hooks/use-translate')>('../../hooks/use-translate')
    mockUseTranslate.mockImplementation(actual.useTranslate as unknown as typeof defaultUseTranslate)
    mockApiPost.mockReset()
    mockApiPost.mockResolvedValue(undefined)
    mockStreamPost.mockReset()
    mockStreamPost.mockImplementation(async (_url: string, onDelta: (text: string) => void) => {
      onDelta('Translated body')
      return { usage: { input_tokens: 0, output_tokens: 0 } }
    })
  })

  afterEach(() => {
    mockUseTranslate.mockImplementation(defaultUseTranslate)
  })

  type ServerSettings = { target: string | null; language: string | null }
  type StoredTranslation = { full_text_translated: string; translated_lang: string }
  const settingsData = ({ target, language }: ServerSettings) => ({
    '/api/settings/preferences': { 'translate.target_lang': target },
    '/api/settings/profile': { account_name: 'a', language },
  })

  /** Renders the article in the Japanese UI. Without `settings`, they have not arrived yet. */
  const renderArticle = ({ settings, stored, lang = 'en' }: { settings?: ServerSettings; stored?: StoredTranslation; lang?: string }) => {
    const cache = new Map()
    let mutate!: ReturnType<typeof useSWRConfig>['mutate']
    const CaptureMutate = () => { mutate = useSWRConfig().mutate; return null }
    render(
      <MemoryRouter>
        <LocaleContext.Provider value={{ locale: 'ja', setLocale: vi.fn() }}>
          <TooltipProvider>
            <SWRConfig value={{
              provider: () => cache,
              fallback: { [articleKey]: { ...article, lang, ...stored }, ...(settings && settingsData(settings)) },
              revalidateOnMount: false,
            }}>
              <CaptureMutate />
              <Routes>
                <Route element={<OutletWrapper />}>
                  <Route path="*" element={<ArticleDetail articleUrl={articleUrl} />} />
                </Route>
              </Routes>
            </SWRConfig>
          </TooltipProvider>
        </LocaleContext.Provider>
      </MemoryRouter>,
    )
    const setCached = (data: Record<string, unknown>) => act(async () => {
      for (const [key, value] of Object.entries(data)) await mutate(key, value, { revalidate: false })
    })
    return {
      cachedArticle: () => cache.get(articleKey)?.data,
      settingsArrive: (arrived: ServerSettings) => setCached(settingsData(arrived)),
      /** What a bookmark, a like or the end of a chat answer does */
      articleIsFetchedAgain: (saved: StoredTranslation) => setCached({ [articleKey]: { ...article, lang, ...saved } }),
    }
  }
  const serverTranslatesInto = (translated_lang: string) => {
    mockStreamPost.mockImplementation(async (_url: string, onDelta: (text: string) => void) => {
      onDelta('Translated body')
      return { usage: { input_tokens: 0, output_tokens: 0 }, translated_lang }
    })
  }
  const translate = async () => {
    fireEvent.click(screen.getByRole('button', { name: '翻訳' }))
    await screen.findByText('Translated body')
  }

  it.each([
    { name: 'the translation language, when set', settings: { target: 'zh', language: 'ja' }, lang: 'en', expected: 'zh' },
    { name: 'the saved language on a device with another UI language', settings: { target: null, language: 'zh' }, lang: 'en', expected: 'zh' },
    { name: 'the saved language after a reset to automatic', settings: { target: '', language: 'zh' }, lang: 'en', expected: 'zh' },
    { name: 'the default language, when nothing is set', settings: { target: null, language: null }, lang: 'ru', expected: 'en' },
  ])('keeps the translation when the article is fetched again: $name', async ({ settings, lang, expected }) => {
    serverTranslatesInto(expected)
    const { cachedArticle, articleIsFetchedAgain } = renderArticle({ settings, lang })
    expect(screen.getByText('Original body')).toBeTruthy()

    await translate()
    const saved = { full_text_translated: 'Translated body', translated_lang: expected }
    await waitFor(() => expect(cachedArticle()).toMatchObject(saved))
    await articleIsFetchedAgain(saved)

    expect(screen.getByText('Translated body')).toBeTruthy()
    expect(screen.queryByText('コンテンツがありません')).toBeNull()
  })

  it('does not offer a translation of an article already in the target language of the server', () => {
    renderArticle({ settings: { target: null, language: 'en' } })
    expect(screen.queryByRole('button', { name: '翻訳' })).toBeNull()
  })

  it('keeps a translation finished before the settings arrive', async () => {
    serverTranslatesInto('zh')
    const { cachedArticle, settingsArrive } = renderArticle({})
    await translate()
    await waitFor(() => expect(cachedArticle()).toMatchObject({ full_text_translated: 'Translated body', translated_lang: 'zh' }))
    expect(screen.getByText('Translated body')).toBeTruthy()

    await settingsArrive({ target: 'zh', language: 'ja' })

    expect(screen.getByText('Translated body')).toBeTruthy()
  })

  it('keeps a translation during which the settings arrived', async () => {
    let finish!: () => void
    mockStreamPost.mockImplementation(async (_url: string, onDelta: (text: string) => void) => {
      await new Promise<void>(resolve => { finish = resolve })
      onDelta('Translated body')
      return { usage: { input_tokens: 0, output_tokens: 0 }, translated_lang: 'zh' }
    })
    const { cachedArticle, settingsArrive } = renderArticle({})
    fireEvent.click(screen.getByRole('button', { name: '翻訳' }))
    await settingsArrive({ target: null, language: 'zh' })
    await act(async () => { finish() })

    await waitFor(() => expect(cachedArticle()).toMatchObject({ translated_lang: 'zh' }))
    expect(screen.getByText('Translated body')).toBeTruthy()
  })

  const translatedArticleResponse = (full_text_translated: string | null, translated_lang: string | null) => new Response(
    JSON.stringify({ ...article, full_text_translated, translated_lang }), { headers: { 'Content-Type': 'application/json' } },
  )

  // Another device can translate the article again in between. Two effects used to write the two texts
  // back in turn, without end, when the answer came at once.
  it.each([
    ['another text', 'Other text', 'zh', 'Other text'],
    ['a text in another language', 'Other text', 'ja', 'Original body'],
    ['no translation', null, null, 'Original body'],
  ])('settles on what the server has when the article fetched after translating has %s', async (_name, text, lang, expected) => {
    serverTranslatesInto('zh')
    const articleRequests = () => fetchMock.mock.calls.filter(([url]) => url === articleKey).length
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      if (input !== articleKey) throw new Error('offline')
      return translatedArticleResponse(text, lang)
    })
    try {
      renderArticle({ settings: { target: null, language: 'ja' } })
      fireEvent.click(screen.getByRole('button', { name: '翻訳' }))
      await waitFor(() => expect(articleRequests()).toBeGreaterThan(0))
      // Not in act(), which would run the effects in another order than a browser does
      await new Promise(resolve => setTimeout(resolve, 100))

      expect(screen.getByText(expected)).toBeTruthy()
      expect(articleRequests()).toBe(1)
    } finally {
      fetchMock.mockRestore()
    }
  })

  it('fetches the settings again, once, when the server translated into another language than they say', async () => {
    serverTranslatesInto('zh')
    const requested: string[] = []
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input)
      if (url === articleKey) return translatedArticleResponse('Translated body', 'zh')
      requested.push(url)
      const data = settingsData({ target: 'zh', language: 'ja' })
      return new Response(JSON.stringify(data[url as keyof typeof data]), { headers: { 'Content-Type': 'application/json' } })
    })
    try {
      renderArticle({ settings: { target: null, language: 'ja' } })
      await translate()
      await waitFor(() => expect([...requested].sort()).toEqual(['/api/settings/preferences', '/api/settings/profile']))
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)) })

      expect(screen.getByText('Translated body')).toBeTruthy()
      expect(requested).toHaveLength(2)
    } finally {
      fetchMock.mockRestore()
    }
  })

  it('keeps the translation when fetching the settings again fails or returns old ones', async () => {
    serverTranslatesInto('zh')
    const old = settingsData({ target: null, language: 'ja' })
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      if (String(input) === '/api/settings/preferences') throw new Error('offline')
      if (String(input) === articleKey) return translatedArticleResponse('Translated body', 'zh')
      return new Response(JSON.stringify(old['/api/settings/profile']), { headers: { 'Content-Type': 'application/json' } })
    })
    try {
      renderArticle({ settings: { target: null, language: 'ja' } })
      await translate()
      await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3))
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)) })

      expect(screen.getByText('Translated body')).toBeTruthy()
    } finally {
      fetchMock.mockRestore()
    }
  })

  it('follows the settings again after they changed and changed back', async () => {
    serverTranslatesInto('zh')
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('offline'))
    try {
      const { settingsArrive } = renderArticle({ settings: { target: null, language: 'ja' } })
      await translate()
      await settingsArrive({ target: 'zh', language: 'ja' })
      expect(screen.getByText('Translated body')).toBeTruthy()

      await settingsArrive({ target: null, language: 'ja' })

      expect(screen.getByText('Original body')).toBeTruthy()
    } finally {
      fetchMock.mockRestore()
    }
  })

  it('falls back to the original when the settings show that the stored translation is stale', async () => {
    const { settingsArrive } = renderArticle({ stored: { full_text_translated: '古い日本語訳', translated_lang: 'ja' } })
    expect(screen.getByText('古い日本語訳')).toBeTruthy()

    await settingsArrive({ target: 'zh', language: 'ja' })

    expect(screen.queryByText('コンテンツがありません')).toBeNull()
    expect(screen.getByText('Original body')).toBeTruthy()
    expect(screen.queryByText('古い日本語訳')).toBeNull()
    expect(screen.getByRole('button', { name: '翻訳' })).toBeTruthy()
  })

  it('shows the stored translation once the settings show that it is in the target language', async () => {
    const { settingsArrive } = renderArticle({ stored: { full_text_translated: '中文译文', translated_lang: 'zh' } })
    expect(screen.getByText('Original body')).toBeTruthy()

    await settingsArrive({ target: null, language: 'zh' })

    expect(screen.getByText('中文译文')).toBeTruthy()
    expect(screen.queryByText('Original body')).toBeNull()
  })

  it('does not go back to the translation after the reader switched to the original', async () => {
    const { settingsArrive } = renderArticle({ stored: { full_text_translated: '中文译文', translated_lang: 'zh' } })
    await settingsArrive({ target: 'zh', language: 'ja' })
    fireEvent.click(screen.getByRole('button', { name: /原文/ }))
    expect(screen.getByText('Original body')).toBeTruthy()

    await settingsArrive({ target: null, language: 'ja' })
    await settingsArrive({ target: 'zh', language: 'ja' })

    expect(screen.getByText('Original body')).toBeTruthy()
    expect(screen.queryByText('中文译文')).toBeNull()
  })

  it('shows the translation at once and keeps it when the settings agree with the UI language', async () => {
    const { settingsArrive } = renderArticle({ stored: { full_text_translated: '日本語訳', translated_lang: 'ja' } })
    expect(screen.getByText('日本語訳')).toBeTruthy()

    await settingsArrive({ target: null, language: 'ja' })

    expect(screen.getByText('日本語訳')).toBeTruthy()
  })
})
