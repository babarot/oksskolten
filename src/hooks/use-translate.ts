import { useState, useEffect, useMemo, useCallback, useRef } from 'react'
import { useStreamingAI } from './use-streaming-ai'
import type { useMetrics } from './use-metrics'
import type { Article } from '../../shared/types'

type ViewMode = 'translated' | 'original'

const STREAMING_OPTIONS = {
  endpoint: (id: number) => `/api/articles/${id}/translate?stream=1`,
} as const

export function useTranslate(
  article: Pick<Article, 'id' | 'full_text_translated'> | undefined,
  metrics: ReturnType<typeof useMetrics>,
  targetLang: string,
  /** Called with the language the server translated into */
  onTranslated?: (lang: string) => void,
) {
  const [selectedMode, setSelectedMode] = useState<ViewMode>('original')
  const [fullTextTranslated, setFullTextTranslated] = useState<string | null>(null)
  // The translation made here, as opposed to one that came with the article. The language is from the
  // response: the target language known to the page can be out of date
  const [newTranslation, setNewTranslation] = useState<{ text: string; lang: string | null } | null>(null)
  // The translation can go away after it was selected: the caller drops it as stale once the settings
  // arrive with another target language. Show the original then, not an empty body.
  const viewMode: ViewMode = fullTextTranslated ? selectedMode : 'original'

  // The view is chosen when an article arrives, and again when the target language changes: until the
  // settings arrive, the caller takes the UI language as the target and passes no translation in
  // another language. A choice made by the reader is kept for as long as the article is open.
  // A translation that arrives without either change does not switch the text being read.
  const initializedRef = useRef<{ id: number; targetLang: string } | null>(null)
  const chosenByReaderRef = useRef(false)
  useEffect(() => {
    if (article) {
      setFullTextTranslated(article.full_text_translated)
      const isNewArticle = initializedRef.current?.id !== article.id
      const isNewTargetLang = initializedRef.current?.targetLang !== targetLang
      initializedRef.current = { id: article.id, targetLang }
      if (isNewArticle) {
        chosenByReaderRef.current = false
        setNewTranslation(null)
      }
      if (isNewArticle || (isNewTargetLang && !chosenByReaderRef.current)) {
        setSelectedMode(article.full_text_translated ? 'translated' : 'original')
      }
    }
  }, [article, targetLang])

  const setViewMode = useCallback((mode: ViewMode) => {
    chosenByReaderRef.current = true
    setSelectedMode(mode)
  }, [])

  const options = useMemo(() => ({
    ...STREAMING_OPTIONS,
    onComplete: (text: string, { translated_lang: lang }: Record<string, unknown>) => {
      setFullTextTranslated(text)
      // Asking for a translation is a choice too: the target language can change right after, when the
      // server translated into another language than this page expected
      chosenByReaderRef.current = true
      setSelectedMode('translated')
      setNewTranslation({ text, lang: typeof lang === 'string' ? lang : null })
      if (typeof lang === 'string') onTranslated?.(lang)
    },
  }), [onTranslated])

  const { processing: translating, streamingText: translatingText, streamingHtml: translatingHtml, error, run } =
    useStreamingAI(article?.id, metrics, options)

  const handleTranslate = useCallback(() => run(), [run])

  return { viewMode, setViewMode, translating, translatingText, fullTextTranslated, newTranslation, handleTranslate, translatingHtml, error }
}
