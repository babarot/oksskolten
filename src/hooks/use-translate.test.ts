import { describe, it, expect, beforeEach, vi } from 'vitest'
import { renderHook, act } from '@testing-library/react'

// --- Mocks ---

const mockStreamPost = vi.fn()

vi.mock('../lib/fetcher', () => ({
  streamPost: (...args: unknown[]) => mockStreamPost(...args),
}))

vi.mock('../lib/markdown', () => ({
  renderMarkdown: (text: string) => `<p>${text}</p>`,
}))

vi.mock('../lib/sanitize', () => ({
  sanitizeHtml: (html: string) => html,
}))

function mockMetrics() {
  return {
    metrics: null as { time: number; inputTokens: number; outputTokens: number } | null,
    report: vi.fn(),
    reset: vi.fn(),
    formatMetrics: vi.fn(() => null),
  }
}

import { useTranslate } from './use-translate'

describe('useTranslate', () => {
  beforeEach(() => {
    mockStreamPost.mockReset()
  })

  it('initializes fullTextTranslated from article.full_text_translated', () => {
    const metrics = mockMetrics()
    const { result } = renderHook(() =>
      useTranslate({ id: 1, full_text_translated: '翻訳済みテキスト' }, metrics, 'ja'),
    )
    expect(result.current.fullTextTranslated).toBe('翻訳済みテキスト')
  })

  it('sets viewMode to ja when translation exists', () => {
    const metrics = mockMetrics()
    const { result } = renderHook(() =>
      useTranslate({ id: 1, full_text_translated: '翻訳' }, metrics, 'ja'),
    )
    expect(result.current.viewMode).toBe('translated')
  })

  it('defaults viewMode to original when no translation', () => {
    const metrics = mockMetrics()
    const { result } = renderHook(() =>
      useTranslate({ id: 1, full_text_translated: null }, metrics, 'ja'),
    )
    expect(result.current.viewMode).toBe('original')
  })

  it('falls back to original when the translation goes away', () => {
    const metrics = mockMetrics()
    const { result, rerender } = renderHook(
      ({ article }) => useTranslate(article, metrics, 'ja'),
      { initialProps: { article: { id: 1, full_text_translated: '翻訳' as string | null } } },
    )
    expect(result.current.viewMode).toBe('translated')

    rerender({ article: { id: 1, full_text_translated: null } })

    expect(result.current.fullTextTranslated).toBeNull()
    expect(result.current.viewMode).toBe('original')
  })

  // The caller passes the UI language as the target until the settings arrive, and drops a
  // translation in any other language, so the stored one becomes available only afterwards.
  describe('when the target language changes after the article arrived', () => {
    type Props = { article: { id: number; full_text_translated: string | null }; targetLang: string }
    const setup = (initialProps: Props) => {
      const metrics = mockMetrics()
      return renderHook(({ article, targetLang }: Props) => useTranslate(article, metrics, targetLang), { initialProps })
    }

    it('shows the translation that became available', () => {
      const { result, rerender } = setup({ article: { id: 1, full_text_translated: null }, targetLang: 'zh' })
      expect(result.current.viewMode).toBe('original')

      rerender({ article: { id: 1, full_text_translated: '翻訳' }, targetLang: 'ja' })

      expect(result.current.viewMode).toBe('translated')
    })

    it('keeps the original when the reader switched to it', () => {
      const { result, rerender } = setup({ article: { id: 1, full_text_translated: '翻訳' }, targetLang: 'ja' })
      act(() => result.current.setViewMode('original'))

      rerender({ article: { id: 1, full_text_translated: null }, targetLang: 'zh' })
      rerender({ article: { id: 1, full_text_translated: '翻訳' }, targetLang: 'ja' })

      expect(result.current.viewMode).toBe('original')
    })

    it('forgets the choice of the reader on another article', () => {
      const { result, rerender } = setup({ article: { id: 1, full_text_translated: '翻訳' }, targetLang: 'ja' })
      act(() => result.current.setViewMode('original'))

      rerender({ article: { id: 2, full_text_translated: null }, targetLang: 'zh' })
      rerender({ article: { id: 2, full_text_translated: '別の翻訳' }, targetLang: 'ja' })

      expect(result.current.viewMode).toBe('translated')
    })
  })

  it('stays on the original when a translation arrives without a change of the target language', () => {
    const metrics = mockMetrics()
    const { result, rerender } = renderHook(
      ({ article }) => useTranslate(article, metrics, 'ja'),
      { initialProps: { article: { id: 1, full_text_translated: null as string | null } } },
    )

    rerender({ article: { id: 1, full_text_translated: '翻訳' } })

    expect(result.current.fullTextTranslated).toBe('翻訳')
    expect(result.current.viewMode).toBe('original')
  })

  it('uses streamPost for streaming translation', async () => {
    mockStreamPost.mockImplementation((_url: string, onDelta: (text: string) => void) => {
      onDelta('翻訳テキスト')
      return Promise.resolve({ usage: { input_tokens: 200, output_tokens: 150 } })
    })

    const metrics = mockMetrics()
    const article = { id: 10, full_text_translated: null }
    const { result } = renderHook(() => useTranslate(article, metrics, 'ja'))

    await act(async () => {
      await result.current.handleTranslate()
    })

    expect(mockStreamPost).toHaveBeenCalledWith(
      '/api/articles/10/translate?stream=1',
      expect.any(Function),
    )
  })

  it('sets fullTextTranslated and viewMode=ja on completion', async () => {
    mockStreamPost.mockImplementation((_url: string, onDelta: (text: string) => void) => {
      onDelta('完成した翻訳')
      return Promise.resolve({ usage: { input_tokens: 100, output_tokens: 80 } })
    })

    const metrics = mockMetrics()
    const article = { id: 1, full_text_translated: null }
    const { result } = renderHook(() => useTranslate(article, metrics, 'ja'))

    await act(async () => {
      await result.current.handleTranslate()
    })

    expect(result.current.fullTextTranslated).toBe('完成した翻訳')
    expect(result.current.viewMode).toBe('translated')
  })

  it('reports metrics when input_tokens > 0', async () => {
    mockStreamPost.mockResolvedValue({ usage: { input_tokens: 300, output_tokens: 200 } })

    const metrics = mockMetrics()
    const article = { id: 1, full_text_translated: null }
    const { result } = renderHook(() => useTranslate(article, metrics, 'ja'))

    await act(async () => {
      await result.current.handleTranslate()
    })

    expect(metrics.report).toHaveBeenCalledWith(
      expect.objectContaining({
        inputTokens: 300,
        outputTokens: 200,
      }),
    )
  })

  it('skips metrics when input_tokens is 0', async () => {
    mockStreamPost.mockResolvedValue({ usage: { input_tokens: 0, output_tokens: 0 } })

    const metrics = mockMetrics()
    const article = { id: 1, full_text_translated: null }
    const { result } = renderHook(() => useTranslate(article, metrics, 'ja'))

    await act(async () => {
      await result.current.handleTranslate()
    })

    expect(metrics.report).not.toHaveBeenCalled()
  })

  it('treats null full_text_translated as no translation', () => {
    const metrics = mockMetrics()
    // Simulates what article-detail passes when translated_lang !== locale
    const { result } = renderHook(() =>
      useTranslate({ id: 1, full_text_translated: null }, metrics, 'ja'),
    )
    expect(result.current.fullTextTranslated).toBeNull()
    expect(result.current.viewMode).toBe('original')
  })

  it('handles error silently and sets translating=false', async () => {
    mockStreamPost.mockRejectedValue(new Error('Network error'))

    const metrics = mockMetrics()
    const article = { id: 1, full_text_translated: null }
    const { result } = renderHook(() => useTranslate(article, metrics, 'ja'))

    await act(async () => {
      await result.current.handleTranslate()
    })

    expect(result.current.translating).toBe(false)
  })
})
