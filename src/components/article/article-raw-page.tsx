import { useArticleByUrl } from '../../hooks/use-article-by-url'

interface ArticleRawPageProps {
  articleUrl: string
}

export function ArticleRawPage({ articleUrl }: ArticleRawPageProps) {
  const { article } = useArticleByUrl(`/api/articles/by-url?url=${encodeURIComponent(articleUrl)}`)

  if (!article) return null

  return (
    <pre className="min-h-screen bg-bg text-text p-6 md:p-10 whitespace-pre-wrap wrap-break-word font-mono text-sm leading-relaxed m-0">
      {article.full_text || ''}
    </pre>
  )
}
