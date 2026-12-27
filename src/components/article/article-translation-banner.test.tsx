import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { LocaleContext, type Locale } from '../../lib/i18n'
import { ArticleTranslationBanner } from './article-translation-banner'

function renderBanner(locale: Locale, viewMode: 'translated' | 'original') {
  return render(
    <LocaleContext.Provider value={{ locale, setLocale: vi.fn() }}>
      <ArticleTranslationBanner viewMode={viewMode} onToggle={vi.fn()} />
    </LocaleContext.Provider>,
  )
}

// The translation language is a setting of its own, so the labels must not name the UI language
describe('ArticleTranslationBanner labels', () => {
  it.each([
    ['ja', 'translated', '翻訳を表示中', '原文に切替 →'],
    ['ja', 'original', '原文を表示中', '翻訳に切替 →'],
    ['en', 'translated', 'Viewing translation', 'Switch to original →'],
    ['en', 'original', 'Viewing original', 'Switch to translation →'],
    ['zh', 'translated', '查看翻译', '切换到原文 →'],
    ['zh', 'original', '查看原文', '切换到翻译 →'],
  ] as const)('%s, viewing %s', (locale, viewMode, status, action) => {
    renderBanner(locale, viewMode)
    expect(screen.getByText(status)).toBeTruthy()
    expect(screen.getByRole('button').textContent).toBe(action)
  })
})
