import { authHeaders, handleResponseError, parseSSEStream } from './api-base'

/** Detection can go through RSS Bridge and an LLM, so it gets longer than other requests. */
const RE_DETECT_TIMEOUT_MS = 60_000

type ReDetectEvent =
  | { type: 'stage'; stage: string }
  | { type: 'stage-done'; stage: string; found: boolean }
  | { type: 'done'; rss_url: string | null; rss_bridge_url: string | null }
  | { type: 'error'; error: string }

export type ReDetectOutcome = 'found' | 'not-found' | 'error'

/**
 * Call POST /api/feeds/:id/re-detect and read its SSE stream to the end.
 * Invokes `onStage` when the server reports each detection stage.
 *
 * Resolves to `error` when the server sent an `error` event or the stream ended without `done`.
 * Rejects when the request itself fails (HTTP error, network, timeout).
 */
export async function reDetectFeed(
  feedId: number,
  onStage?: (stage: string) => void,
): Promise<ReDetectOutcome> {
  const url = `/api/feeds/${feedId}/re-detect`
  const res = await fetch(url, {
    method: 'POST',
    headers: authHeaders(),
    signal: AbortSignal.timeout(RE_DETECT_TIMEOUT_MS),
  })
  if (!res.ok) return handleResponseError(res, url)

  let outcome: ReDetectOutcome = 'error'
  await parseSSEStream<ReDetectEvent>(res, (event) => {
    if (event.type === 'stage') onStage?.(event.stage)
    else if (event.type === 'done') outcome = event.rss_url || event.rss_bridge_url ? 'found' : 'not-found'
  })
  return outcome
}
