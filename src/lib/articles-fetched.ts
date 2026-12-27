/**
 * Tells article lists that a feed fetch has ended.
 *
 * Module-level on purpose: every route has its own FetchProgressProvider, so a
 * fetch may end in a provider that is gone while another one shows the list.
 */
const listeners = new Set<() => void>()
let count = 0

export function notifyArticlesFetched(): void {
  count++
  for (const listener of listeners) listener()
}

export function subscribeArticlesFetched(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

/** How many fetches have ended since the app was loaded. */
export function getArticlesFetchedCount(): number {
  return count
}
