import type { ArticleListItem } from '../../shared/types'

export interface ArticlesResponse {
  articles: ArticleListItem[]
  total: number
  has_more: boolean
  /** Where the next page starts. Absent in lists that are not ordered by date */
  next_cursor?: string
  total_without_floor?: number
  total_all?: number
}

/**
 * Add the articles of `latest` that `pages` lack, each where its date puts it.
 * Articles already in `pages` stay as they are, even when `latest` lacks them:
 * in an unread list those are the ones read since it was loaded.
 *
 * For lists ordered by `published_at`, newest first, without a date last (the
 * server's order). Returns the same `pages` when nothing changes.
 */
export function addNewArticles(
  pages: ArticlesResponse[],
  latest: ArticlesResponse,
): { pages: ArticlesResponse[]; addedIds: number[] } {
  const known = new Set(pages.flatMap(page => page.articles.map(a => a.id)))
  const added = latest.articles.filter(a => !known.has(a.id))
  if (added.length === 0 && latest.total_without_floor === pages[0].total_without_floor) return { pages, addedIds: [] }

  const next = [...pages]
  for (const article of added) {
    const date = article.published_at ?? ''
    const isOlder = (a: ArticleListItem) => (a.published_at ?? '') < date
    const found = next.findIndex(page => page.articles.some(isOlder))
    const pageIndex = found === -1 ? next.length - 1 : found
    const articles = [...next[pageIndex].articles]
    articles.splice(found === -1 ? articles.length : articles.findIndex(isOlder), 0, article)
    next[pageIndex] = { ...next[pageIndex], articles }
  }
  next[0] = { ...next[0], total: latest.total, total_without_floor: latest.total_without_floor }
  return { pages: next, addedIds: added.map(a => a.id) }
}
