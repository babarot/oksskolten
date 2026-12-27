import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { SWRConfig } from 'swr'
import { LocaleContext, useI18n, type Locale } from '../../../lib/i18n'
import type { Settings } from '../../../hooks/use-settings'

const { mockFetcher, mockApiPatch } = vi.hoisted(() => ({ mockFetcher: vi.fn(), mockApiPatch: vi.fn() }))

vi.mock('../../../lib/fetcher', async () => ({
  ...await vi.importActual<typeof import('../../../lib/fetcher')>('../../../lib/fetcher'),
  fetcher: mockFetcher,
  apiPatch: mockApiPatch,
}))

import { ProviderConfigSection } from './provider-config-section'
import { LanguageSection } from './language-section'

const settings = { translateTargetLang: null, setTranslateTargetLang: vi.fn() } as unknown as Settings

function Sections() {
  const { t } = useI18n()
  return <><LanguageSection /><ProviderConfigSection t={t} settings={settings} /></>
}

let profile: Promise<unknown>

function show(locale: Locale) {
  render(
    <LocaleContext.Provider value={{ locale, setLocale: vi.fn() }}>
      <SWRConfig value={{ provider: () => new Map() }}><Sections /></SWRConfig>
    </LocaleContext.Provider>,
  )
}

beforeEach(() => {
  mockFetcher.mockReset()
  mockFetcher.mockImplementation((url: string) => url === '/api/settings/profile' ? profile : Promise.resolve({ configured: false }))
  mockApiPatch.mockReset()
})

describe('the automatic translation language', () => {
  it.each([
    { locale: 'en', language: 'ja', label: 'Auto (Japanese)' },
    { locale: 'ja', language: 'ja', label: '自動（日本語）' },
    { locale: 'zh', language: 'en', label: '自动（英语）' },
  ] as const)('names the language of the server in the $locale UI', async ({ locale, language, label }) => {
    profile = Promise.resolve({ account_name: 'a', language })
    show(locale)
    expect(await screen.findByRole('button', { name: label })).toBeTruthy()
  })

  it('names no language while it is unknown', () => {
    profile = new Promise(() => {})
    show('en')
    expect(screen.getByRole('button', { name: 'Auto' })).toBeTruthy()
  })

  it('follows the language chosen in the settings', async () => {
    profile = Promise.resolve({ account_name: 'a', language: 'ja' })
    mockApiPatch.mockResolvedValue({ account_name: 'a', language: 'zh' })
    show('en')
    await screen.findByRole('button', { name: 'Auto (Japanese)' })

    fireEvent.click(screen.getByRole('radio', { name: 'Chinese' }))

    expect(await screen.findByRole('button', { name: 'Auto (Chinese)' })).toBeTruthy()
  })
})
