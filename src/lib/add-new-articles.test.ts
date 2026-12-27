import { describe, it, expect } from 'vitest'
import { addNewArticles, type ArticlesResponse } from './add-new-articles'
import type { ArticleListItem } from '../../shared/types'

const article = (id: number, published_at: string | null) => ({ id, published_at }) as ArticleListItem

function page(articles: ArticleListItem[], rest: Partial<ArticlesResponse> = {}): ArticlesResponse {
  return { articles, total: articles.length, has_more: false, ...rest }
}

const ids = (pages: ArticlesResponse[]) => pages.map(p => p.articles.map(a => a.id))

describe('addNewArticles', () => {
  it('puts each article in the page and place its date belongs to', () => {
    const pages = [page([article(8, '2026-01-08'), article(6, '2026-01-06')]), page([article(4, '2026-01-04'), article(2, '2026-01-02')])]
    const latest = page([9, 8, 7, 6, 5, 4, 3, 2, 1].map(id => article(id, `2026-01-0${id}`)))

    const result = addNewArticles(pages, latest)

    expect(ids(result.pages)).toEqual([[9, 8, 7, 6], [5, 4, 3, 2, 1]])
    expect(result.addedIds).toEqual([9, 7, 5, 3, 1])
  })

  it('keeps articles the server no longer returns, and the loaded version of the others', () => {
    const loaded = article(2, '2026-01-02')
    const pages = [page([article(3, '2026-01-03'), loaded])]

    const result = addNewArticles(pages, page([article(4, '2026-01-04'), article(2, '2026-01-02')]))

    expect(ids(result.pages)).toEqual([[4, 3, 2]])
    expect(result.pages[0].articles[2]).toBe(loaded)
  })

  it('puts articles without a date last, as the server does', () => {
    const pages = [page([article(2, '2026-01-02'), article(1, null)])]

    const result = addNewArticles(pages, page([article(3, '2026-01-01'), article(1, null), article(4, null)]))

    expect(ids(result.pages)).toEqual([[2, 3, 1, 4]])
  })

  it('keeps the order of the server for articles of the same date', () => {
    const result = addNewArticles(
      [page([article(1, '2026-01-01')])],
      page([article(1, '2026-01-01'), article(3, '2026-01-01'), article(2, '2026-01-01')]),
    )
    expect(ids(result.pages)).toEqual([[1, 3, 2]])
  })

  it('takes over the number of articles below the floor, even when nothing is added', () => {
    const pages = [page([article(1, '2026-01-01')], { total_without_floor: 5 })]
    const latest = page([article(1, '2026-01-01')], { total_without_floor: 6 })

    expect(addNewArticles(pages, latest).pages[0].total_without_floor).toBe(6)
  })

  it('leaves whether there is more to load to the pages', () => {
    const pages = [page([article(2, '2026-01-02')], { has_more: true })]
    expect(addNewArticles(pages, page([article(3, '2026-01-03')])).pages[0].has_more).toBe(true)
  })

  it('returns the same pages when nothing changes', () => {
    const pages = [page([article(1, '2026-01-01')])]
    expect(addNewArticles(pages, page([article(1, '2026-01-01')])).pages).toBe(pages)
  })
})
