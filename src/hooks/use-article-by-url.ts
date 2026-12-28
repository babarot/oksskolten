import { useEffect, useState } from 'react'
import useSWR from 'swr'
import { ApiError, fetcher } from '../lib/fetcher'
import { ARTICLE_CACHE_NAME } from '../lib/service-worker-caching'
import type { ArticleDetail } from '../../shared/types'

async function readSavedArticle(articleKey: string): Promise<ArticleDetail | undefined> {
  if (!('caches' in window)) return undefined
  const response = await caches.match(articleKey, { cacheName: ARTICLE_CACHE_NAME, ignoreVary: true })
  return response?.json()
}

/**
 * The article at `/api/articles/by-url`. Until the server answers, and when it cannot be reached, this
 * is the copy the service worker saved the last time. Once there is an answer the copy is not used
 * again, so what is shown never goes back to something older.
 */
export function useArticleByUrl(articleKey: string) {
  const { data, error, mutate } = useSWR<ArticleDetail>(articleKey, fetcher)

  // Not put into the SWR cache: that would make SWR drop the answer on its way
  const [saved, setSaved] = useState<{ key: string; article: ArticleDetail | undefined } | null>(null)
  const hasAnswer = data !== undefined
  useEffect(() => {
    if (hasAnswer) return
    let ignore = false
    void readSavedArticle(articleKey)
      .catch(() => undefined)
      .then(article => { if (!ignore) setSaved({ key: articleKey, article }) })
    return () => { ignore = true }
  }, [articleKey, hasAnswer])
  const lookup = saved?.key === articleKey ? saved : null

  if (error instanceof ApiError && error.status === 404) return { article: undefined, error, mutate }
  const article = data ?? lookup?.article
  // While the lookup runs, a failed request does not mean that there is nothing to show
  return { article, error: article || !lookup ? undefined : error, mutate }
}
