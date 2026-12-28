import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react'
import { MemoryRouter, Routes, Route, Outlet } from 'react-router-dom'
import { SWRConfig } from 'swr'
import { LocaleContext } from '../../lib/i18n'
import { TooltipProvider } from '../ui/tooltip'
import { ArticleDetail } from './article-detail'

// The real chat components and hooks are used here; only the network is replaced
const { mockFetcher, mockStreamPostChat, mockStreamPost } = vi.hoisted(() => ({
  mockFetcher: vi.fn(),
  mockStreamPostChat: vi.fn(),
  mockStreamPost: vi.fn(),
}))

vi.mock('../../lib/fetcher', async () => ({
  ...await vi.importActual<typeof import('../../lib/fetcher')>('../../lib/fetcher'),
  fetcher: mockFetcher,
  apiPost: vi.fn(() => Promise.resolve()),
  streamPostChat: mockStreamPostChat,
  streamPost: mockStreamPost,
}))

const articleUrl = 'https://example.com/posts/1'
const articleKey = `/api/articles/by-url?url=${encodeURIComponent(articleUrl)}`
const original = {
  id: 1,
  feed_id: 2,
  feed_name: 'Example Feed',
  title: 'Example Article',
  url: articleUrl,
  published_at: '2026-03-04T00:00:00.000Z',
  lang: 'fr',
  summary: null as string | null,
  full_text: 'Original body',
  full_text_translated: null as string | null,
  translated_lang: null as string | null,
  seen_at: '2026-03-04T00:00:00.000Z',
  read_at: '2026-03-04T00:00:00.000Z',
  bookmarked_at: null,
  liked_at: null,
}

/** What the server has saved */
let stored = original
let articleRequestFails = false

function renderArticle(chatPosition: 'fab' | 'inline') {
  const context = { settings: { internalLinks: 'off', chatPosition, translateTargetLang: null } }
  return render(
    <MemoryRouter>
      <LocaleContext.Provider value={{ locale: 'en', setLocale: vi.fn() }}>
        <TooltipProvider>
          <SWRConfig value={{ provider: () => new Map(), fetcher: mockFetcher, revalidateIfStale: false, revalidateOnFocus: false, dedupingInterval: 5000 }}>
            <Routes>
              <Route element={<Outlet context={context} />}>
                <Route path="*" element={<ArticleDetail articleUrl={articleUrl} />} />
              </Route>
            </Routes>
          </SWRConfig>
        </TooltipProvider>
      </LocaleContext.Provider>
    </MemoryRouter>,
  )
}

/** Sends a message; the returned function saves `saved` on the server and ends the answer */
async function ask(chatPosition: 'fab' | 'inline') {
  let endStream!: () => void
  mockStreamPostChat.mockImplementation(() => new Promise<void>(resolve => { endStream = resolve }))
  fireEvent.click(screen.getByRole('button', { name: chatPosition === 'fab' ? 'Chat' : 'Ask' }))
  const input = await screen.findByRole('textbox')
  fireEvent.change(input, { target: { value: 'Please do it' } })
  fireEvent.keyDown(input, { key: 'Enter' })
  await waitFor(() => expect(mockStreamPostChat).toHaveBeenCalled())
  return async (saved: Partial<typeof original>) => {
    stored = { ...stored, ...saved }
    await act(async () => { endStream() })
  }
}

const translationSwitch = () => screen.queryByRole('button', { name: /^Switch to / })

beforeEach(() => {
  stored = original
  articleRequestFails = false
  mockStreamPost.mockReset()
  mockStreamPostChat.mockReset()
  mockFetcher.mockReset()
  mockFetcher.mockImplementation(async (key: string) => {
    if (key === articleKey) {
      if (articleRequestFails) throw new Error('Server is restarting')
      return { ...stored }
    }
    if (key.startsWith('/api/chat/conversations')) return { conversations: [] }
    return { suggestions: [] }
  })
  window.matchMedia ??= vi.fn().mockReturnValue({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() })
})

describe.each(['fab', 'inline'] as const)('ArticleDetail after a chat answer (%s)', (chatPosition) => {
  it('offers a translation made in the chat and keeps showing the original', async () => {
    renderArticle(chatPosition)
    await screen.findByText('Original body')
    expect(translationSwitch()).toBeNull()

    const finish = await ask(chatPosition)
    await finish({ full_text_translated: 'Translated body', translated_lang: 'en' })

    await waitFor(() => expect(translationSwitch()).toBeTruthy())
    expect(screen.getByText('Original body')).toBeTruthy()
    fireEvent.click(translationSwitch()!)
    expect(screen.getByText('Translated body')).toBeTruthy()
  })

  it('shows a summary made in the chat', async () => {
    renderArticle(chatPosition)
    await screen.findByText('Original body')

    const finish = await ask(chatPosition)
    await finish({ summary: 'Summary from the chat' })

    expect(await screen.findByText('Summary from the chat')).toBeTruthy()
  })
})

describe('ArticleDetail after the page made a translation or a summary', () => {
  const articleRequests = () => mockFetcher.mock.calls.filter(([key]) => key === articleKey).length

  // The service worker saves the article as the server answers it, so without a new request a reload
  // would show the article as it was before
  it.each([
    ['Translate', { full_text_translated: 'Made on the page', translated_lang: 'en' }],
    ['Summarize', { summary: 'Made on the page' }],
  ])('%s: fetches the article again and keeps the result, also when that fails', async (button, saved) => {
    for (const fails of [false, true]) {
      stored = original
      articleRequestFails = false
      const { unmount } = renderArticle('inline')
      await screen.findByText('Original body')
      mockStreamPost.mockImplementation(async (_url: string, onDelta: (text: string) => void) => {
        onDelta('Made on the page')
        stored = { ...stored, ...saved }
        articleRequestFails = fails
        return { usage: { input_tokens: 0, output_tokens: 0 }, translated_lang: 'en' }
      })
      const before = articleRequests()
      fireEvent.click(screen.getByRole('button', { name: button }))
      await waitFor(() => expect(articleRequests()).toBe(before + 1))
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 50)) })
      expect(articleRequests()).toBe(before + 1)
      expect(screen.getByText('Made on the page')).toBeTruthy()
      unmount()
    }
  })
})

describe('ArticleDetail refresh after a chat answer', () => {
  it('keeps the article when the refresh fails', async () => {
    renderArticle('inline')
    await screen.findByText('Original body')
    const finish = await ask('inline')

    articleRequestFails = true
    const before = mockFetcher.mock.calls.filter(([key]) => key === articleKey).length
    await finish({})

    await waitFor(() => expect(mockFetcher.mock.calls.filter(([key]) => key === articleKey).length).toBe(before + 1))
    expect(screen.getByText('Original body')).toBeTruthy()
    expect(screen.getByRole('textbox')).toBeTruthy()
  })

  it('refreshes the article when the panel was closed before the answer ended', async () => {
    renderArticle('inline')
    await screen.findByText('Original body')
    const finish = await ask('inline')
    fireEvent.click(screen.getByRole('button', { name: 'Ask' }))
    expect(screen.queryByRole('textbox')).toBeNull()

    await finish({ summary: 'Summary from the chat' })

    expect(await screen.findByText('Summary from the chat')).toBeTruthy()
  })

  it('replaces the translation being read when it was made again, without leaving it', async () => {
    stored = { ...original, full_text_translated: 'First translation', translated_lang: 'en' }
    renderArticle('inline')
    await screen.findByText('First translation')

    const finish = await ask('inline')
    await finish({ full_text_translated: 'Second translation' })

    expect(await screen.findByText('Second translation')).toBeTruthy()
    expect(screen.queryByText('Original body')).toBeNull()
  })

  it('does not disturb a translation that is still being made on the page', async () => {
    renderArticle('inline')
    await screen.findByText('Original body')
    let endTranslation!: () => void
    mockStreamPost.mockImplementation((_url: string, onDelta: (text: string) => void) => {
      onDelta('Partial')
      return new Promise(resolve => {
        endTranslation = () => {
          onDelta(' and complete')
          stored = { ...stored, full_text_translated: 'Partial and complete', translated_lang: 'en' } // saved before the stream ends
          resolve({ usage: { input_tokens: 0, output_tokens: 0 } })
        }
      })
    })
    fireEvent.click(screen.getByRole('button', { name: 'Translate' }))
    expect(await screen.findByText('Partial')).toBeTruthy()

    const finish = await ask('inline')
    await finish({ summary: 'Summary from the chat' })
    expect(await screen.findByText('Summary from the chat')).toBeTruthy()
    expect(screen.getByText('Partial')).toBeTruthy()

    await act(async () => { endTranslation() })
    expect(await screen.findByText('Partial and complete')).toBeTruthy()
    expect(screen.getByText('Summary from the chat')).toBeTruthy()
  })
})
