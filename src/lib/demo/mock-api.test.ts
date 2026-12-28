import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import type { ArticleDetail } from '../../../shared/types'
import seedArticles from './seed/articles.json'

const seedArticle = seedArticles.find(a => a.full_text_translated)!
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
})
