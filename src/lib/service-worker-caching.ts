import type { VitePWAOptions } from 'vite-plugin-pwa'

type RuntimeCaching = NonNullable<VitePWAOptions['workbox']['runtimeCaching']>

/** Written by the service worker, read by useArticleByUrl */
export const ARTICLE_CACHE_NAME = 'article-detail'

/**
 * How the service worker answers requests. The first rule that matches is used.
 *
 * Functions are copied into the generated worker as text, so they must not use anything defined
 * outside of them.
 */
export const runtimeCaching: RuntimeCaching = [
  {
    urlPattern: /google\.com\/s2\/favicons/,
    handler: 'CacheFirst',
    options: {
      cacheName: 'favicons',
      expiration: { maxEntries: 200, maxAgeSeconds: 2592000 },
    },
  },
  {
    // Only saves the article. The page could not tell a saved answer from a new one, and would replace
    // what it shows with something older; it reads the saved article itself when it has none (ADR-009).
    urlPattern: /\/api\/articles\/by-url/,
    handler: 'NetworkFirst',
    options: {
      cacheName: ARTICLE_CACHE_NAME,
      expiration: { maxEntries: 200, maxAgeSeconds: 604800 },
      plugins: [{ cachedResponseWillBeUsed: async () => null }],
    },
  },
  {
    urlPattern: ({ url }) =>
      url.pathname.startsWith('/api/')
      && url.pathname !== '/api/health'
      && url.pathname !== '/api/me'
      && url.pathname !== '/api/login'
      && url.pathname !== '/api/logout'
      && !url.pathname.startsWith('/api/auth/')
      && !url.pathname.startsWith('/api/oauth/'),
    handler: 'NetworkFirst',
    options: {
      cacheName: 'api',
      expiration: { maxEntries: 100, maxAgeSeconds: 86400 },
      networkTimeoutSeconds: 5,
    },
  },
  {
    urlPattern: /\.(png|jpg|jpeg|webp|gif)$/,
    handler: 'CacheFirst',
    options: {
      cacheName: 'images',
      expiration: { maxEntries: 100, maxAgeSeconds: 2592000 },
    },
  },
]
