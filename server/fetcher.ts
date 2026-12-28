import {
  getEnabledFeeds,
  countStaleArticlesByFeed,
  getArticlesNeedingRefresh,
  getExistingArticleUrls,
  getRetryArticles,
  getRetryStats,
  insertArticle,
  markArticleRefreshAttempted,
  updateArticleContent,
  updateFeedError,
  updateFeedRateLimit,
  updateFeedCacheHeaders,
  updateFeedSchedule,
  type Feed,
  type Article,
} from './db.js'
import { normalizeUrl } from '../shared/url.js'

import { Semaphore, CONCURRENCY, errorMessage } from './fetcher/util.js'
import { detectAndStoreSimilarArticles } from './similarity.js'
import { type FetchProgressEvent, emitProgress, markFeedStarted, markFeedDone } from './fetcher/progress.js'
import { fetchFullText, isBotBlockPage, convertHtmlToMarkdown, markdownToExcerpt, MIN_EXTRACTED_LENGTH } from './fetcher/content.js'
import { type FetchRssResult, type RssItem, fetchAndParseRss, RateLimitError } from './fetcher/rss.js'
import { computeInterval, computeEmpiricalInterval, sqliteFuture, DEFAULT_INTERVAL } from './fetcher/schedule.js'
import { detectLanguage } from './fetcher/ai.js'
import { logger } from './logger.js'

const log = logger.child('fetcher')

// --- Re-exports (preserve existing import sites) ---
export { normalizeDate } from './fetcher/util.js'
export { type FetchProgressEvent, fetchProgress, getFeedState } from './fetcher/progress.js'
export { discoverRssUrl } from './fetcher/rss.js'
export { detectLanguage, summarizeArticle, streamSummarizeArticle, translateArticle, streamTranslateArticle } from './fetcher/ai.js'
export type { AiTextResult, AiBillingMode } from './fetcher/ai.js'

/**
 * Replace garbage-extracted articles with the RSS excerpt when one is now
 * available. Some sites (thin SPAs like essay.ink) return so little body
 * HTML that Readability falls back to the OG title alone, leaving stored
 * `full_text` as just a handful of characters. The new-article path
 * already handles this via the `listingExcerpt` fallback in
 * `fetchArticleContent`, but articles saved before that fallback existed,
 * or saved when the RSS excerpt was temporarily missing, stay broken
 * indefinitely because the retry queue only picks up rows with
 * `last_error` set.
 *
 * Piggyback on every regular RSS fetch: for items still in the current
 * feed whose stored body is shorter than `MIN_EXTRACTED_LENGTH`, swap in
 * the markdown-converted RSS excerpt when it's larger than what's stored.
 */
function refreshStaleArticles(feedId: number, rssItems: RssItem[]): void {
  const refreshCandidates = getArticlesNeedingRefresh(feedId, MIN_EXTRACTED_LENGTH)
  if (refreshCandidates.length === 0) return
  // Match RSS items against candidate articles using the same URL
  // normalization the rest of the DB layer uses. Without this, a RSS item
  // with a raw Unicode path won't line up with a stored article whose URL
  // is percent-encoded (or vice versa) and the article would incorrectly
  // be treated as rolled off the feed.
  const itemsByUrl = new Map(rssItems.map(i => [normalizeUrl(i.url), i]))
  const now = new Date().toISOString()
  for (const candidate of refreshCandidates) {
    const rssItem = itemsByUrl.get(normalizeUrl(candidate.url))
    const currentLen = (candidate.full_text ?? '').replace(/\s+/g, ' ').trim().length
    const md = rssItem?.excerpt ? convertHtmlToMarkdown(rssItem.excerpt) : ''
    const mdLen = md.replace(/\s+/g, ' ').trim().length

    if (md && mdLen > currentLen) {
      updateArticleContent(candidate.id, {
        full_text: md,
        excerpt: markdownToExcerpt(md),
        // The language was detected from the old fragment
        lang: detectLanguage(md),
        // The old full_text was garbage, so any derived summary or
        // translation produced from it is also garbage. Clear them so
        // the UI / chat tools regenerate on next access.
        summary: null,
        full_text_translated: null,
        translated_lang: null,
        last_refresh_attempt_at: now,
      })
      log.info({ url: candidate.url, prevLen: currentLen, newLen: mdLen }, 'refreshed stale article with RSS excerpt')
    } else {
      // Couldn't improve this one (no RSS excerpt, or excerpt no longer in
      // the current feed). Record the attempt so the backoff window kicks
      // in and we don't keep bypassing the RSS HTTP cache for this feed
      // indefinitely. Use the lightweight helper so we don't trigger a
      // Meilisearch resync for a no-op update.
      markArticleRefreshAttempted(candidate.id, now)
    }
  }
}

// --- Article content fetching (shared by feed pipeline & clip) ---

export interface FetchedContent {
  fullText: string | null
  ogImage: string | null
  excerpt: string | null
  lang: string | null
  lastError: string | null
  /** Title extracted by fetchFullText (from OGP etc.) */
  title: string | null
}

export async function fetchArticleContent(
  url: string,
  options?: {
    requiresJsChallenge?: boolean
    /** CSS Bridge listing-page excerpt, used as fullText fallback */
    listingExcerpt?: string
    /** Existing article data for retry (skips fetch if full_text present) */
    existingArticle?: { full_text: string | null; og_image: string | null; lang: string | null }
  },
): Promise<FetchedContent> {
  let fullText: string | null = null
  /** What was extracted, without an added Authors line; decides the RSS fallback */
  let bodyText: string | null = null
  let ogImage: string | null = null
  let excerpt: string | null = null
  let lang: string | null = null
  let lastError: string | null = null
  let title: string | null = null

  const existing = options?.existingArticle

  // Step 1: Fetch full text (skip if retry article already has content)
  // For anchor-link articles (URL has # fragment), the page is shared across
  // multiple items, so page fetch would return irrelevant content. Use RSS
  // inline content (content:encoded) directly if available.
  const isAnchorLink = url.includes('#')

  if (existing?.full_text) {
    fullText = existing.full_text
    bodyText = fullText
    ogImage = existing.og_image
  } else if (isAnchorLink && options?.listingExcerpt) {
    fullText = convertHtmlToMarkdown(options.listingExcerpt)
    bodyText = fullText
    excerpt = markdownToExcerpt(fullText)
  } else {
    try {
      const result = await fetchFullText(url, { requiresJsChallenge: options?.requiresJsChallenge })
      fullText = result.fullText
      bodyText = result.bodyText
      ogImage = result.ogImage
      excerpt = result.excerpt
      title = result.title
    } catch (err) {
      lastError = `fetchFullText: ${errorMessage(err)}`
    }
  }

  const extractedLen = bodyText?.replace(/\s+/g, ' ').trim().length ?? 0
  if (extractedLen < MIN_EXTRACTED_LENGTH) {
    // refreshStaleArticles() finds short articles by the stored length, which an
    // added Authors line would hide.
    fullText = bodyText
  }

  // Fallback: use RSS inline content when page fetch failed, returned bot-block page,
  // or extracted text is too short (e.g. SPA sites where content is in display:none for SEO).
  // This is the last resort after fetchFullText and its internal FlareSolverr retry
  // (which also uses MIN_EXTRACTED_LENGTH) have both failed to produce enough content.
  if (options?.listingExcerpt) {
    const shouldFallback = !bodyText || isBotBlockPage(bodyText) || extractedLen < MIN_EXTRACTED_LENGTH
    if (shouldFallback) {
      const md = convertHtmlToMarkdown(options.listingExcerpt)
      const mdLen = md.replace(/\s+/g, ' ').trim().length
      // Only use RSS content if it's more substantial than what we extracted
      if (mdLen > extractedLen) {
        log.info({ url, extractedLen, rssLen: mdLen }, 'using RSS feed content as fallback')
        fullText = md
        excerpt = markdownToExcerpt(md)
        lastError = null
      }
    }
  }

  // Step 2: Detect language (local, no API call)
  if (fullText && !(existing?.lang)) {
    lang = detectLanguage(fullText)
  } else if (existing) {
    lang = existing.lang
  }

  return { fullText, ogImage, excerpt, lang, lastError, title }
}

// --- Article processing ---

interface NewArticle {
  kind: 'new'
  feed_id: number
  title: string
  url: string
  published_at: string | null
  requires_js_challenge?: boolean
  /** Excerpt from listing page (CSS Bridge content_selector), used as fullText fallback */
  excerpt?: string
}

interface RetryArticle {
  kind: 'retry'
  article: Article
}

type ArticleTask = NewArticle | RetryArticle

/** Returns true if the retry article still has an error after processing. */
async function processArticle(task: ArticleTask): Promise<boolean> {
  const articleUrl = task.kind === 'new' ? task.url : task.article.url

  const content = await fetchArticleContent(articleUrl, {
    requiresJsChallenge: task.kind === 'new' ? task.requires_js_challenge : undefined,
    listingExcerpt: task.kind === 'new' ? task.excerpt : undefined,
    existingArticle: task.kind === 'retry' ? task.article : undefined,
  })

  const effectiveLang = content.lang || (task.kind === 'retry' ? task.article.lang : null)

  // Persist
  if (task.kind === 'new') {
    try {
      const articleId = insertArticle({
        feed_id: task.feed_id,
        title: task.title,
        url: task.url,
        published_at: task.published_at,
        lang: effectiveLang,
        full_text: content.fullText,
        full_text_translated: null,
        summary: null,
        excerpt: content.excerpt,
        og_image: content.ogImage,
        last_error: content.lastError,
      })
      // Fire-and-forget: detect similar articles asynchronously
      void detectAndStoreSimilarArticles(articleId, task.title, task.feed_id, task.published_at)
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      if (!msg.includes('UNIQUE constraint failed')) {
        log.warn(`insertArticle failed for ${task.url}: ${msg}`)
      }
    }
  } else {
    updateArticleContent(task.article.id, {
      lang: effectiveLang,
      full_text: content.fullText,
      excerpt: content.excerpt,
      og_image: content.ogImage,
      last_error: content.lastError,
    })
  }
  return !!content.lastError
}

// --- Single feed fetch ---

/**
 * Fetch one feed. However it ends, the last event is one `feed-complete`:
 * clients wait for it. `failed` says only that the feed could not be fetched;
 * the reason is in the feed's `last_error`.
 */
export async function fetchSingleFeed(
  feed: Feed,
  onProgress?: (event: FetchProgressEvent) => void,
  opts?: { skipCache?: boolean },
): Promise<void> {
  markFeedStarted(feed.id)
  let failed = true
  try {
    failed = !(await fetchFeedArticles(feed, onProgress, opts))
  } finally {
    const completeEvent: FetchProgressEvent = { type: 'feed-complete', feed_id: feed.id, ...(failed && { failed }) }
    markFeedDone(feed.id, failed)
    emitProgress(completeEvent)
    onProgress?.(completeEvent)
  }
}

/** Returns false when the feed could not be fetched. */
async function fetchFeedArticles(
  feed: Feed,
  onProgress?: (event: FetchProgressEvent) => void,
  opts?: { skipCache?: boolean },
): Promise<boolean> {
  const semaphore = new Semaphore(CONCURRENCY)

  let rssResult: FetchRssResult
  try {
    // Bypass HTTP cache if this feed still has stale garbage-extracted
    // articles. RSS XML is often unchanged for old items, so a 304 / cache
    // hit would skip the refresh path and the broken articles would never
    // get a chance to be repaired.
    const skipCache = opts?.skipCache || countStaleArticlesByFeed(feed.id, MIN_EXTRACTED_LENGTH) > 0
    rssResult = await fetchAndParseRss(feed, { ...opts, skipCache })
    updateFeedError(feed.id, null)
    updateFeedCacheHeaders(feed.id, rssResult.etag, rssResult.lastModified, rssResult.contentHash)
  } catch (err) {
    if (err instanceof RateLimitError) {
      log.warn(`Feed ${feed.name}: ${err.message}`)
      updateFeedRateLimit(feed.id, err.retryAfterSeconds)
      return false
    }
    const msg = errorMessage(err)
    log.error(`Feed ${feed.name}: ${msg}`)
    updateFeedError(feed.id, msg)
    return false
  }

  if (rssResult.notModified) {
    // Reschedule using stored interval (or default)
    const interval = feed.check_interval ?? DEFAULT_INTERVAL
    updateFeedSchedule(feed.id, sqliteFuture(interval), interval)
    log.info(`Feed ${feed.name}: not modified (304)`)
    return true
  }

  // Compute and store adaptive interval
  {
    const empirical = computeEmpiricalInterval(rssResult.items)
    const interval = computeInterval(rssResult.httpCacheSeconds, rssResult.rssTtlSeconds, empirical)
    updateFeedSchedule(feed.id, sqliteFuture(interval), interval)
  }

  const urls = rssResult.items.map(i => i.url)
  const existing = getExistingArticleUrls(urls)
  refreshStaleArticles(feed.id, rssResult.items)

  const tasks: ArticleTask[] = rssResult.items
    .filter(item => !existing.has(normalizeUrl(item.url)))
    .map(item => ({
      kind: 'new' as const,
      feed_id: feed.id,
      title: item.title,
      url: item.url,
      published_at: item.published_at,
      requires_js_challenge: !!feed.requires_js_challenge,
      excerpt: item.excerpt,
    }))

  if (tasks.length === 0) {
    log.info(`Feed ${feed.name}: no new articles`)
    return true
  }

  const total = tasks.length
  let fetched = 0

  const foundEvent: FetchProgressEvent = { type: 'feed-articles-found', feed_id: feed.id, total }
  emitProgress(foundEvent)
  onProgress?.(foundEvent)

  log.info(`Feed ${feed.name}: processing ${total} articles`)
  await Promise.all(
    tasks.map(task =>
      semaphore.run(async () => {
        try {
          await processArticle(task)
          if (task.kind === 'new') {
            fetched++
            const doneEvent: FetchProgressEvent = { type: 'article-done', feed_id: feed.id, fetched, total }
            emitProgress(doneEvent)
            onProgress?.(doneEvent)
          }
        } catch (err) {
          log.error('Article error:', err)
          if (task.kind === 'new') {
            fetched++
            const doneEvent: FetchProgressEvent = { type: 'article-done', feed_id: feed.id, fetched, total }
            emitProgress(doneEvent)
            onProgress?.(doneEvent)
          }
        }
      }),
    ),
  )

  log.info(`Feed ${feed.name}: done`)
  return true
}

// --- Main entry point ---

export async function fetchAllFeeds(
  onProgress?: (event: FetchProgressEvent) => void,
): Promise<void> {
  const feeds = getEnabledFeeds()
  const semaphore = new Semaphore(CONCURRENCY)

  const allTasks: ArticleTask[] = []

  // Phase A: Fetch RSS for each feed and collect new articles (per-feed limit)
  // Track new article counts per feed for progress events
  const feedNewCounts = new Map<number, number>()

  await Promise.all(
    feeds.map(feed =>
      semaphore.run(async () => {
        try {
          const skipCache = countStaleArticlesByFeed(feed.id, MIN_EXTRACTED_LENGTH) > 0
          const rssResult = await fetchAndParseRss(feed, { skipCache })
          updateFeedError(feed.id, null)
          updateFeedCacheHeaders(feed.id, rssResult.etag, rssResult.lastModified, rssResult.contentHash)

          if (rssResult.notModified) {
            const interval = feed.check_interval ?? DEFAULT_INTERVAL
            updateFeedSchedule(feed.id, sqliteFuture(interval), interval)
            log.info(`Feed ${feed.name}: not modified (304)`)
            feedNewCounts.set(feed.id, 0)
            return
          }

          // Compute and store adaptive interval
          {
            const empirical = computeEmpiricalInterval(rssResult.items)
            const interval = computeInterval(rssResult.httpCacheSeconds, rssResult.rssTtlSeconds, empirical)
            updateFeedSchedule(feed.id, sqliteFuture(interval), interval)
          }

          const urls = rssResult.items.map(i => i.url)
          const existing = getExistingArticleUrls(urls)
          refreshStaleArticles(feed.id, rssResult.items)

          const newItems: ArticleTask[] = rssResult.items
            .filter(item => !existing.has(normalizeUrl(item.url)))
            .map(item => ({
              kind: 'new' as const,
              feed_id: feed.id,
              title: item.title,
              url: item.url,
              published_at: item.published_at,
              requires_js_challenge: !!feed.requires_js_challenge,
              excerpt: item.excerpt,
            }))

          allTasks.push(...newItems)
          feedNewCounts.set(feed.id, newItems.length)
        } catch (err) {
          if (err instanceof RateLimitError) {
            log.warn(`Feed ${feed.name}: ${err.message}`)
            updateFeedRateLimit(feed.id, err.retryAfterSeconds)
            return
          }
          const msg = errorMessage(err)
          log.error(`Feed ${feed.name}: ${msg}`)
          updateFeedError(feed.id, msg)
        }
      }),
    ),
  )

  // Phase B: Add retry candidates with backoff
  const retryStats = getRetryStats()
  if (retryStats.eligible > 0 || retryStats.backoff_waiting > 0 || retryStats.exceeded > 0) {
    log.info(`Retry: ${retryStats.eligible} eligible, ${retryStats.backoff_waiting} backoff-waiting, ${retryStats.exceeded} exceeded max attempts`)
  }
  const retryArticles = getRetryArticles()
  for (const article of retryArticles) {
    updateArticleContent(article.id, { last_retry_at: new Date().toISOString() })
    allTasks.push({ kind: 'retry', article })
  }

  if (allTasks.length === 0) {
    log.info('No articles to process')
    return
  }

  const newCount = allTasks.filter(t => t.kind === 'new').length
  const retryCount = allTasks.filter(t => t.kind === 'retry').length
  log.info(
    `Processing ${allTasks.length} articles (${newCount} new, ${retryCount} retry)`,
  )

  // Emit feed-articles-found for each feed with new articles
  for (const [feedId, count] of feedNewCounts) {
    if (count > 0) {
      const event: FetchProgressEvent = { type: 'feed-articles-found', feed_id: feedId, total: count }
      emitProgress(event)
      onProgress?.(event)
    }
  }

  // Phase C: Process each article with semaphore
  // Per-feed counters for progress (only count 'new' articles)
  const feedFetchedCounts = new Map<number, number>()
  const processingSemaphore = new Semaphore(CONCURRENCY)
  await Promise.all(
    allTasks.map(task =>
      processingSemaphore.run(async () => {
        let retryFailed = false
        try {
          retryFailed = await processArticle(task)
        } catch (err) {
          log.error('Article error:', err)
          retryFailed = true
          if (task.kind === 'retry') {
            const msg = err instanceof Error ? err.message : String(err)
            updateArticleContent(task.article.id, {
              last_error: msg,
            })
          }
        }
        // Single place where retry_count is incremented — covers both
        // the returned-error path and the thrown-exception path.
        if (task.kind === 'retry' && retryFailed) {
          updateArticleContent(task.article.id, {
            retry_count: (task.article.retry_count ?? 0) + 1,
          })
        }
        if (task.kind === 'new') {
          const feedId = task.feed_id
          const prev = feedFetchedCounts.get(feedId) ?? 0
          const fetched = prev + 1
          feedFetchedCounts.set(feedId, fetched)
          const total = feedNewCounts.get(feedId) ?? 0
          const event: FetchProgressEvent = { type: 'article-done', feed_id: feedId, fetched, total }
          emitProgress(event)
          onProgress?.(event)
        }
      }),
    ),
  )

  // Emit feed-complete for each feed
  for (const [feedId, count] of feedNewCounts) {
    if (count > 0) {
      markFeedDone(feedId)
      const event: FetchProgressEvent = { type: 'feed-complete', feed_id: feedId }
      emitProgress(event)
      onProgress?.(event)
    }
  }

  log.info('Batch complete')
}
