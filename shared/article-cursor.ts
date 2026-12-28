/**
 * Where a page of articles ended, in lists ordered by date (newest first, no date last, then by id).
 *
 * It holds the date as well as the id, so the list goes on from the same place when the article has
 * been read, changed or deleted since. Clients pass it back as it is: its form may change.
 */
export interface ArticleCursor {
  id: number
  published_at: string | null
}

/** An article without a date is told apart from one whose feed gave an empty date. */
export function encodeArticleCursor({ id, published_at }: ArticleCursor): string {
  return published_at === null ? String(id) : `${id}_${published_at}`
}

export function decodeArticleCursor(cursor: string): ArticleCursor | null {
  const match = /^(\d+)(?:_(.*))?$/s.exec(cursor)
  return match && { id: Number(match[1]), published_at: match[2] ?? null }
}
