import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { fetcher } from '../lib/fetcher'
import { addNewArticles, type ArticlesResponse } from '../lib/add-new-articles'
import { getArticlesFetchedCount, subscribeArticlesFetched } from '../lib/articles-fetched'

/** The most articles the server returns at once */
const MAX_LIMIT = 100

/** The fetch count each list was last brought up to date with, by list key. */
const upToDateWith = new Map<string, number>()

/**
 * Articles added to a list that have not been below the header yet. They may
 * have been added above the screen, so being there does not mean they were read.
 */
export const notYetShownIds = new Set<number>()

interface UseAddFetchedArticlesOpts {
  /** False for lists that a fetch adds nothing to */
  enabled: boolean
  /** Identifies the list; changes with the feed and the filters */
  listKey: string
  buildUrl: (offset: number, limit: number) => string
  pageSize: number
  pages: ArticlesResponse[] | undefined
  isValidating: boolean
  /** Load the list again from the server */
  reload: () => Promise<unknown>
  setPages: (pages: ArticlesResponse[]) => void
  /** Called right before articles are added */
  onBeforeAdd: () => void
}

/**
 * When a feed fetch has ended, add the new articles to the list, now if it is
 * open and otherwise when it is opened again. Nothing is taken out of the list,
 * so what the user is reading stays (see ADR-007).
 */
export function useAddFetchedArticles(opts: UseAddFetchedArticlesOpts) {
  const { enabled, listKey, pages, isValidating } = opts
  const fetchedCount = useSyncExternalStore(subscribeArticlesFetched, getArticlesFetchedCount)
  const running = useRef(false)
  const mounted = useRef(false)
  const [runs, setRuns] = useState(0)
  const latest = useRef(opts)
  latest.current = opts

  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  useEffect(() => {
    // Not in the cache: the list is about to be loaded, with everything fetched so far
    if (!latest.current.pages) upToDateWith.set(listKey, getArticlesFetchedCount())
  }, [listKey])

  useEffect(() => {
    // A page being loaded would be lost if the list changed under it. This runs again after it.
    if (!enabled || isValidating || running.current) return
    if (upToDateWith.get(listKey) === fetchedCount) return

    async function update() {
      if (!pages?.[0]?.articles.length) {
        upToDateWith.set(listKey, fetchedCount)
        await latest.current.reload()
        return
      }
      const response = await loadFromStart(latest.current, pages)
      const now = latest.current
      if (!mounted.current || now.listKey !== listKey || now.isValidating || !now.pages) return
      // Reloaded in the meantime, such as after marking all as read: the response may be older than the list
      if (now.pages[0] !== pages[0]) return
      upToDateWith.set(listKey, fetchedCount)
      const result = addNewArticles(now.pages, response)
      if (result.pages === now.pages) return
      for (const id of result.addedIds) notYetShownIds.add(id)
      now.onBeforeAdd()
      now.setPages(result.pages)
    }

    running.current = true
    update()
      // The list stays as it is; the next fetch tries again
      .catch(() => { upToDateWith.set(listKey, fetchedCount) })
      .finally(() => {
        running.current = false
        setRuns(n => n + 1)
      })
  }, [enabled, listKey, fetchedCount, isValidating, pages, runs])
}

/**
 * Load the part of the list that is loaded already once more, down to its last
 * article: new ones above it move it further down. All of it when there is no more to load.
 */
async function loadFromStart(
  { buildUrl, pageSize }: UseAddFetchedArticlesOpts,
  pages: ArticlesResponse[],
): Promise<ArticlesResponse> {
  const lastPage = pages[pages.length - 1]
  const loaded = pages.flatMap(page => page.articles)
  // The next page starts at this offset, so everything before it has to be here
  const minCount = Math.max(pages.length * pageSize, loaded.length)
  const lastDate = loaded[loaded.length - 1].published_at ?? ''
  const isPastLast = (a: ArticlesResponse['articles'][number]) => (a.published_at ?? '') < lastDate

  const articles: ArticlesResponse['articles'] = []
  for (;;) {
    const response: ArticlesResponse = await fetcher(buildUrl(articles.length, MAX_LIMIT))
    articles.push(...response.articles)
    if (!response.has_more || response.articles.length === 0) {
      return { ...response, articles: lastPage.has_more ? trim(articles) : articles }
    }
    if (lastPage.has_more && articles.length >= minCount && isPastLast(articles[articles.length - 1])) {
      return { ...response, articles: trim(articles) }
    }
  }

  // The rest comes with the next pages
  function trim(all: ArticlesResponse['articles']) {
    return all.filter((a, i) => i < minCount || !isPastLast(a))
  }
}
