import { useState, useEffect, useCallback, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { useSWRConfig } from 'swr'
import { apiPatch, apiPost, apiDelete } from '../lib/fetcher'
import { startSave } from '../lib/overlapping-saves'
import type { ArticleDetail } from '../../shared/types'

export function useArticleActions(article: ArticleDetail | undefined, articleKey: string) {
  const navigate = useNavigate()
  const { mutate: globalMutate, cache } = useSWRConfig()

  const [optimisticBookmark, setOptimisticBookmark] = useState<string | null | undefined>(undefined)
  const [optimisticLiked, setOptimisticLiked] = useState<string | null | undefined>(undefined)
  const [archivingImages, setArchivingImages] = useState(false)
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false)

  const bookmarkedAt = optimisticBookmark !== undefined ? optimisticBookmark : article?.bookmarked_at ?? null
  const likedAt = optimisticLiked !== undefined ? optimisticLiked : article?.liked_at ?? null
  const isBookmarked = !!bookmarkedAt
  const isLiked = !!likedAt
  const articleIdRef = useRef(article?.id)
  articleIdRef.current = article?.id

  // Reset optimistic state when article changes
  useEffect(() => {
    setOptimisticBookmark(undefined)
    setOptimisticLiked(undefined)
  }, [article?.id])

  const revalidateLists = useCallback(() => {
    // globalMutate(filterFn) silently skips $inf$ keys produced by
    // useSWRInfinite, so walk the cache directly to cover both
    // /api/feeds (regular) and /api/articles (infinite) entries.
    for (const key of cache.keys()) {
      if (typeof key !== 'string') continue
      if (key.includes('/api/feeds') || key.includes('/api/articles')) {
        void globalMutate(key)
      }
    }
  }, [globalMutate, cache])

  /** Shows the change at once and saves it, then shows what the server has */
  const save = useCallback(async (
    articleId: number,
    field: 'bookmarked_at' | 'liked_at',
    before: string | null,
    after: string | null,
    setOptimistic: (value: string | null | undefined) => void,
    request: () => Promise<unknown>,
  ) => {
    const write = (value: string | null, revalidate: boolean) => globalMutate(articleKey, (current: ArticleDetail | undefined) => (
      current ? { ...current, [field]: value } : current
    ), { revalidate })

    const endSave = startSave(`${field}:${articleId}`, before, after, (saved) => {
      // Written back here and not left to the revalidation, which fails as well without a connection.
      // SWR has no article to write to while a saved copy is shown.
      const inCache = cache.get(articleKey)?.data !== undefined
      if (articleIdRef.current === articleId) setOptimistic(inCache ? undefined : saved)
      void write(saved, true)
    })
    setOptimistic(after)
    void write(after, false)
    const succeeded = await request().then(() => true, () => false)
    endSave(succeeded)
    if (succeeded) revalidateLists()
  }, [articleKey, globalMutate, cache, revalidateLists])

  const toggleBookmark = useCallback(async () => {
    if (!article) return
    const next = !isBookmarked
    await save(article.id, 'bookmarked_at', bookmarkedAt, next ? new Date().toISOString() : null, setOptimisticBookmark,
      () => apiPatch(`/api/articles/${article.id}/bookmark`, { bookmarked: next }))
  }, [article, isBookmarked, bookmarkedAt, save])

  const toggleLike = useCallback(async () => {
    if (!article) return
    const next = !isLiked
    await save(article.id, 'liked_at', likedAt, next ? new Date().toISOString() : null, setOptimisticLiked,
      () => apiPatch(`/api/articles/${article.id}/like`, { liked: next }))
  }, [article, isLiked, likedAt, save])

  const handleArchiveImages = useCallback(async () => {
    if (!article || archivingImages) return
    setArchivingImages(true)
    try {
      await apiPost(`/api/articles/${article.id}/archive-images`)
      setTimeout(() => {
        void globalMutate(articleKey)
        setArchivingImages(false)
      }, 3000)
    } catch {
      setArchivingImages(false)
    }
  }, [article, articleKey, archivingImages, globalMutate])

  const handleDelete = useCallback(() => {
    if (!article) return
    const feedId = article.feed_id
    const articleId = article.id
    void navigate(`/feeds/${feedId}`, { replace: true })
    apiDelete(`/api/articles/${articleId}`)
      .then(() => {
        void globalMutate((key: unknown) =>
          typeof key === 'string' && key.startsWith('/api/feeds'),
        )
      })
      .catch((err) => console.warn('Failed to delete article:', err))
  }, [article, globalMutate, navigate])

  return {
    isBookmarked,
    isLiked,
    archivingImages,
    deleteConfirmOpen,
    setDeleteConfirmOpen,
    toggleBookmark,
    toggleLike,
    handleArchiveImages,
    handleDelete,
  }
}
