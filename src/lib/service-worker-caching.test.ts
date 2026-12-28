import { describe, it, expect } from 'vitest'
import { ARTICLE_CACHE_NAME, runtimeCaching } from './service-worker-caching'

/** The rule the worker uses for a request: the first one that matches */
function ruleFor(path: string) {
  const url = new URL(path, 'https://reader.example.com')
  return runtimeCaching.find(({ urlPattern }) => {
    if (urlPattern instanceof RegExp) return urlPattern.test(url.href)
    // workbox passes more than the URL, which the patterns here do not use
    return typeof urlPattern === 'function' && urlPattern({ url } as Parameters<typeof urlPattern>[0])
  })
}

describe('service worker caching', () => {
  it('saves articles but never answers with a saved one', async () => {
    const rule = ruleFor('/api/articles/by-url?url=https%3A%2F%2Fexample.com')!
    expect(rule.handler).toBe('NetworkFirst')
    expect(rule.options?.cacheName).toBe(ARTICLE_CACHE_NAME)
    expect(rule.options?.networkTimeoutSeconds).toBeUndefined()
    const saved = new Response('{}')
    const answers = await Promise.all(rule.options!.plugins!.map(p => (
      p.cachedResponseWillBeUsed?.({ cachedResponse: saved } as unknown as Parameters<typeof p.cachedResponseWillBeUsed>[0])
    )))
    expect(answers).toEqual([null])
  })

  it.each(['/api/settings/preferences', '/api/settings/profile', '/api/articles?limit=20'])('keeps %s readable offline', (path) => {
    const rule = ruleFor(path)!
    expect(rule.handler).toBe('NetworkFirst')
    expect(rule.options?.cacheName).toBe('api')
    expect(rule.options?.plugins).toBeUndefined()
  })

  it.each(['/api/me', '/api/login', '/api/logout', '/api/health', '/api/auth/x', '/api/oauth/x'])('does not save %s', (path) => {
    expect(ruleFor(path)).toBeUndefined()
  })
})
