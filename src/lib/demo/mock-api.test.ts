import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import type { ArticleDetail } from '../../../shared/types'
import seedArticles from './seed/articles.json'
import { dt } from './i18n'

const seedArticle = seedArticles.find(a => a.id === 11)! // it has a real translation, not a placeholder
const articleKey = `/api/articles/by-url?url=${encodeURIComponent(seedArticle.url)}`

describe('demo translation language', () => {
  let api: typeof import('./mock-api')

  beforeEach(async () => {
    localStorage.setItem('locale', 'en')
    vi.resetModules() // the demo store keeps its state in the module
    api = await import('./mock-api')
  })

  afterEach(() => {
    localStorage.clear()
  })

  async function translate() {
    await api.demoStreamPost(`/api/articles/${seedArticle.id}/translate?stream=1`, () => {})
    return await api.demoFetcher(articleKey) as ArticleDetail
  }

  it('reports the target language when it differs from the UI language', async () => {
    await api.demoApiPatch('/api/settings/preferences', { 'translate.target_lang': 'ja' })

    expect(await translate()).toMatchObject({
      full_text_translated: seedArticle.full_text_translated,
      translated_lang: 'ja',
    })
    expect(await api.demoFetcher('/api/settings/preferences')).toMatchObject({ 'translate.target_lang': 'ja' })
  })

  it('reports the UI language when no target language is set', async () => {
    expect((await translate()).translated_lang).toBe('en')
  })

  it('reports the UI language after the target language is reset to automatic', async () => {
    await api.demoApiPatch('/api/settings/preferences', { 'translate.target_lang': 'ja' })
    await api.demoApiPatch('/api/settings/preferences', { 'translate.target_lang': '' })

    expect((await translate()).translated_lang).toBe('en')
  })

  it('keeps the target language when another preference is saved', async () => {
    await api.demoApiPatch('/api/settings/preferences', { 'translate.target_lang': 'ja' })
    await api.demoApiPatch('/api/settings/preferences', { 'reading.auto_mark_read': 'off' })

    expect((await translate()).translated_lang).toBe('ja')
  })

  it('tells the language of a new translation', async () => {
    await api.demoApiPatch('/api/settings/preferences', { 'translate.target_lang': 'ja' })
    const { translated_lang } = await api.demoStreamPost(`/api/articles/${seedArticle.id}/translate?stream=1`, () => {})
    expect(translated_lang).toBe('ja')
  })

  it('always has a language, so that the app does not save one', async () => {
    localStorage.clear()
    expect(await api.demoFetcher('/api/settings/profile')).toMatchObject({ language: 'en' })
  })

  it('returns the language with the saved profile', async () => {
    expect(await api.demoApiPatch('/api/settings/profile', { account_name: 'A' })).toMatchObject({ language: 'en' })
  })

  describe('when the target language is not Japanese, the only language of the prepared translations', () => {
    async function setTarget(lang: string) {
      await api.demoApiPatch('/api/settings/preferences', { 'translate.target_lang': lang })
    }

    async function search(q: string) {
      const { demoStore } = await import('./demo-store')
      return demoStore.searchArticles({ q, limit: 100 }).articles.map(a => a.id)
    }

    it.each(['zh', 'ru'])('shows the demo notice for %s, also after the article is fetched again', async (lang) => {
      await setTarget(lang)
      const onDelta = vi.fn()
      const { translated_lang } = await api.demoStreamPost(`/api/articles/${seedArticle.id}/translate?stream=1`, onDelta)

      expect(onDelta).toHaveBeenCalledWith(dt('demo.translateReply'))
      expect(translated_lang).toBe(lang)
      expect(await api.demoFetcher(articleKey)).toMatchObject({
        full_text_translated: dt('demo.translateReply'),
        translated_lang: lang,
      })
    })

    it('shows the demo notice for an article without a prepared translation, also after it is fetched again', async () => {
      await setTarget('ja')
      const url = 'https://example.com/clipped'
      const { article } = await api.demoApiPost('/api/articles/from-url', { url }) as { article: { id: number } }
      const onDelta = vi.fn()
      await api.demoStreamPost(`/api/articles/${article.id}/translate?stream=1`, onDelta)

      expect(onDelta).toHaveBeenCalledWith(dt('demo.translateReply'))
      expect(await api.demoFetcher(`/api/articles/by-url?url=${encodeURIComponent(url)}`)).toMatchObject({
        full_text_translated: dt('demo.translateReply'),
        translated_lang: 'ja',
      })
    })

    it('keeps the language of a translation when the target language changes', async () => {
      await setTarget('ja')
      await translate()
      await setTarget('zh')

      // The page hides it, since it is not in the target language
      expect(await api.demoFetcher(articleKey)).toMatchObject({
        full_text_translated: seedArticle.full_text_translated,
        translated_lang: 'ja',
      })
      expect(await translate()).toMatchObject({
        full_text_translated: dt('demo.translateReply'),
        translated_lang: 'zh',
      })
    })

    it('uses the target language from the start of a translation', async () => {
      await setTarget('ja')
      const translating = api.demoStreamPost(`/api/articles/${seedArticle.id}/translate?stream=1`, () => {})
      await setTarget('zh')

      expect((await translating).translated_lang).toBe('ja')
      expect(await api.demoFetcher(articleKey)).toMatchObject({ translated_lang: 'ja' })
    })

    it('finds an article by its Japanese translation only when it was translated into Japanese', async () => {
      const words = seedArticle.full_text_translated!.slice(0, 20)
      await setTarget('zh')
      await translate()
      expect(await search(words)).not.toContain(seedArticle.id)
      expect(await search(dt('demo.translateReply'))).toEqual([])

      await setTarget('ja')
      await translate()
      expect(await search(words)).toContain(seedArticle.id)
    })
  })
})

describe('demo summary', () => {
  let api: typeof import('./mock-api')

  beforeEach(async () => {
    localStorage.setItem('locale', 'en')
    vi.resetModules()
    api = await import('./mock-api')
  })

  afterEach(() => {
    localStorage.clear()
  })

  async function summarize(id: number) {
    let text = ''
    await api.demoStreamPost(`/api/articles/${id}/summarize?stream=1`, delta => { text += delta })
    return text
  }

  async function clip(url: string) {
    const { article } = await api.demoApiPost('/api/articles/from-url', { url }) as { article: { id: number } }
    return { id: article.id, key: `/api/articles/by-url?url=${encodeURIComponent(url)}` }
  }

  it('keeps the demo notice when an article without a prepared summary is fetched again', async () => {
    const { id, key } = await clip('https://example.com/clipped')
    expect(await api.demoFetcher(key)).toMatchObject({ summary: null })

    expect(await summarize(id)).toBe(dt('demo.summaryReply'))
    expect(await api.demoFetcher(key)).toMatchObject({ summary: dt('demo.summaryReply') })
  })

  it('does not take the demo notice for a summary in the lists and in search', async () => {
    const { id } = await clip('https://example.com/clipped')
    await summarize(id)

    const { articles } = await api.demoFetcher('/api/articles?limit=100') as { articles: { id: number; summary: string | null }[] }
    expect(articles.find(a => a.id === id)).toMatchObject({ summary: null })
    const { demoStore } = await import('./demo-store')
    expect(demoStore.searchArticles({ q: dt('demo.summaryReply'), limit: 100 }).articles).toEqual([])
  })

  it('keeps the prepared summary when the article is fetched again', async () => {
    const [article] = seedArticles
    expect(await summarize(article.id)).toBe(article.summary)
    expect(await api.demoFetcher(`/api/articles/by-url?url=${encodeURIComponent(article.url)}`)).toMatchObject({ summary: article.summary })
  })
})

describe('demo article list', () => {
  interface Page { articles: { id: number }[]; next_cursor?: string; has_more: boolean }
  let api: typeof import('./mock-api')

  beforeEach(async () => {
    vi.resetModules()
    api = await import('./mock-api')
  })

  it.each(['unread=1', ''])('goes on after the last article, whatever was read in between (%s)', async (filter) => {
    const all = await api.demoFetcher(`/api/articles?${filter}&limit=100`) as Page
    expect(all.has_more).toBe(false)
    expect(all).not.toHaveProperty('next_cursor')

    const ids: number[] = []
    let cursor: string | undefined
    do {
      const page = await api.demoFetcher(`/api/articles?${filter}&limit=4${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`) as Page
      ids.push(...page.articles.map(a => a.id))
      await api.demoApiPost('/api/articles/batch-seen', { ids: page.articles.map(a => a.id) })
      expect(page.next_cursor !== undefined).toBe(page.has_more)
      cursor = page.next_cursor
    } while (cursor)

    expect(ids).toEqual(all.articles.map(a => a.id))
    expect(ids.length).toBeGreaterThan(8)
  })

  it('has no cursor for likes, which are not in the order of dates', async () => {
    expect(await api.demoFetcher('/api/articles?liked=1&limit=1')).not.toHaveProperty('next_cursor')
  })
})
