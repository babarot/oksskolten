import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { lookup } from 'node:dns/promises'
import type { Feed } from '../../shared/types.js'

// The real ssrf.ts and flaresolverr.ts run here; only the network is faked. What matters is which
// URLs leave the server, either directly or as the target handed to FlareSolverr.

const { BRIDGE, FLARE } = vi.hoisted(() => {
  const BRIDGE = 'http://rss-bridge.internal:80'
  const FLARE = 'http://flaresolverr.internal:8191'
  process.env.RSS_BRIDGE_URL = BRIDGE
  process.env.FLARESOLVERR_URL = FLARE
  return { BRIDGE, FLARE }
})

import { fetchHtml } from './http.js'
import { fetchAndParseRss, discoverRssUrl, isRssBridgeUrl, RateLimitError } from './rss.js'
import { fetchCssSelectorViaFlareSolverr, fixGenericTitlesAndEnrichExcerpts } from './css-bridge.js'
import { fetchViaFlareSolverr } from './flaresolverr.js'
import { BlockedUrlError } from './ssrf.js'

const RSS_XML = `<?xml version="1.0"?><rss version="2.0"><channel><title>T</title>
<item><title>Post</title><link>https://example.com/post</link></item></channel></rss>`

const mockFetch = vi.fn()
/** Final URL FlareSolverr reports; defaults to the requested one. */
let flareFinalUrl: string | null
let flareBody: string
/** Responses of direct requests, by URL. Anything else fails like a refused connection. */
let direct: Record<string, () => Response>

const flareTargets = () => mockFetch.mock.calls
  .filter(([url]) => url === `${FLARE}/v1`)
  .map(([, init]) => JSON.parse(init.body).url as string)
const directTargets = () => mockFetch.mock.calls.map(([url]) => url as string).filter(url => url !== `${FLARE}/v1`)

const redirectTo = (location: string) => () => new Response(null, { status: 302, headers: { location } })

// Each test uses its own host: fetchViaFlareSolverr caches by URL
let n = 0
let pub: string
let lan: string

function feed(overrides: Partial<Feed>): Feed {
  return { id: 1, name: 'F', url: 'https://example.com', rss_url: null, rss_bridge_url: null, requires_js_challenge: 0, ...overrides } as Feed
}

function cssBridgeUrl(homePage: string): string {
  const params = new URLSearchParams({
    action: 'display', bridge: 'CssSelectorBridge', home_page: homePage, url_selector: 'a', format: 'Atom', content_selector: 'p',
  })
  return `${BRIDGE}/?${params}`
}

beforeEach(() => {
  n++
  pub = `https://site${n}.example.com`
  lan = `http://192.168.1.${n}`
  flareFinalUrl = null
  flareBody = RSS_XML
  direct = {}
  vi.stubEnv('ALLOW_PRIVATE_URLS', '')
  mockFetch.mockReset()
  mockFetch.mockImplementation(async (url: string, init?: RequestInit) => {
    if (url === `${FLARE}/v1`) {
      const target = JSON.parse(init!.body as string).url
      return Response.json({
        status: 'ok',
        solution: { url: flareFinalUrl ?? target, status: 200, response: flareBody, headers: { 'content-type': 'text/html' } },
      })
    }
    if (direct[url]) return direct[url]()
    throw new Error('ECONNREFUSED')
  })
  vi.stubGlobal('fetch', mockFetch)
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('fetchViaFlareSolverr', () => {
  it('refuses a private URL', async () => {
    await expect(fetchViaFlareSolverr(lan)).rejects.toThrow(BlockedUrlError)
    expect(mockFetch).not.toHaveBeenCalled()
  })

  // The server cannot resolve these, but a browser sends *.localhost to its own loopback without DNS
  it.each(['foo.localhost', 'foo.localhost.', 'nas.local.'])('refuses %s even when it does not resolve', async (host) => {
    vi.mocked(lookup).mockRejectedValueOnce(new Error('ENOTFOUND'))
    await expect(fetchViaFlareSolverr(`http://${host}:${8000 + n}/`)).rejects.toThrow(/^Blocked URL: private hostname/)
    expect(mockFetch).not.toHaveBeenCalled()
  })

  it('passes a private URL when ALLOW_PRIVATE_URLS is set', async () => {
    vi.stubEnv('ALLOW_PRIVATE_URLS', '1')
    expect((await fetchViaFlareSolverr(lan))?.body).toBe(RSS_XML)
  })

  it('discards the page when the browser ended up on a private URL', async () => {
    flareFinalUrl = lan
    await expect(fetchViaFlareSolverr(pub)).rejects.toThrow(/^Blocked URL: private IP/)
  })

  it('keeps that page when ALLOW_PRIVATE_URLS is set', async () => {
    vi.stubEnv('ALLOW_PRIVATE_URLS', 'true')
    flareFinalUrl = lan
    expect((await fetchViaFlareSolverr(pub))?.url).toBe(lan)
  })
})

describe('fetchHtml', () => {
  it.each([false, true])('refuses a private URL (useFlareSolverr: %s)', async (useFlareSolverr) => {
    await expect(fetchHtml(lan, { useFlareSolverr })).rejects.toThrow(/^Blocked URL: private IP/)
    expect(mockFetch).not.toHaveBeenCalled()
  })

  it('does not hand FlareSolverr a public URL that redirects to a private one', async () => {
    direct[pub] = redirectTo(lan)
    await expect(fetchHtml(pub)).rejects.toThrow(/^Blocked URL: private IP/)
    expect(flareTargets()).toEqual([])
  })

  it('still falls back to FlareSolverr on a network failure', async () => {
    expect((await fetchHtml(pub)).usedFlareSolverr).toBe(true)
    expect(flareTargets()).toEqual([pub])
  })
})

describe('fetchAndParseRss', () => {
  it.each([0, 1])('refuses a private feed (requires_js_challenge: %s)', async (requires_js_challenge) => {
    await expect(fetchAndParseRss(feed({ rss_url: lan, requires_js_challenge }))).rejects.toThrow(/^Blocked URL: private IP/)
    expect(mockFetch).not.toHaveBeenCalled()
  })

  it('does not hand FlareSolverr a feed that redirects to a private URL', async () => {
    direct[pub] = redirectTo(lan)
    await expect(fetchAndParseRss(feed({ rss_url: pub }))).rejects.toThrow(/^Blocked URL: private IP/)
    expect(flareTargets()).toEqual([])
  })

  it('reads the internal RSS Bridge directly, also for a feed that requires a JS challenge', async () => {
    const url = `${BRIDGE}/?action=display&bridge=X${n}`
    direct[url] = () => new Response(RSS_XML)
    const result = await fetchAndParseRss(feed({ rss_bridge_url: url, requires_js_challenge: 1 }))
    expect(result.items).toHaveLength(1)
    expect(flareTargets()).toEqual([])
  })

  it('reports the status of a failing internal RSS Bridge, not a refused URL', async () => {
    const url = `${BRIDGE}/?action=display&bridge=X${n}`
    direct[url] = () => new Response('', { status: 500 })
    await expect(fetchAndParseRss(feed({ rss_bridge_url: url }))).rejects.toThrow('HTTP 500')
    expect(flareTargets()).toEqual([])
  })

  it.each([429, 503])('reports a %i of the internal RSS Bridge as a rate limit, also for CssSelectorBridge', async (status) => {
    for (const url of [`${BRIDGE}/?action=display&bridge=Filter&n=${n}`, cssBridgeUrl(pub)]) {
      mockFetch.mockImplementationOnce(async () => new Response('', { status, headers: { 'retry-after': '120' } }))

      const err = await fetchAndParseRss(feed({ rss_bridge_url: url })).catch((e: unknown) => e)

      expect(err).toBeInstanceOf(RateLimitError)
      expect((err as RateLimitError).retryAfterSeconds).toBe(120)
    }
    expect(flareTargets()).toEqual([])
  })
})

describe('isRssBridgeUrl', () => {
  it.each([
    ['http://bridge:80', 'http://bridge:80/?action=display'],
    ['http://bridge:80', 'http://bridge/?action=display'],
    ['http://bridge/', 'http://bridge/?action=display'],
    ['http://bridge/', 'http://bridge//?action=display'],
    ['http://bridge', 'http://bridge?action=display'],
    ['http://bridge/rss', 'http://bridge/rss/?action=display'],
    ['http://bridge/rss', 'http://bridge/rss?action=display'],
    ['http://bridge/rss/', 'http://bridge/rss//?action=display'],
  ])('with %s, takes %s for the bridge', (base, url) => {
    expect(isRssBridgeUrl(url, base)).toBe(true)
  })

  it.each([
    ['http://bridge', 'http://bridge.example.com/'],
    ['http://bridge', 'http://bridge:8080/'],
    ['http://bridge', 'https://bridge/'],
    ['http://bridge', 'http://bridge@example.com/'],
    ['http://bridge/rss', 'http://bridge/rss-other/'],
    ['http://bridge/rss', 'http://bridge/rss/../other'],
    ['http://bridge/rss', 'http://bridge/'],
    ['http://bridge', 'not a url'],
    ['bridge', 'http://bridge/'],
    [undefined, 'http://bridge/'],
  ])('with %s, does not take %s for the bridge', (base, url) => {
    expect(isRssBridgeUrl(url, base)).toBe(false)
  })

  it('checks a feed whose URL only starts with the same characters', async () => {
    await expect(fetchAndParseRss(feed({ rss_bridge_url: `${BRIDGE}80/feed` }))).rejects.toThrow(BlockedUrlError)
    expect(mockFetch).not.toHaveBeenCalled()
  })
})

describe('CssSelectorBridge home page', () => {
  it('refuses a private home page', async () => {
    await expect(fetchCssSelectorViaFlareSolverr(cssBridgeUrl(lan))).rejects.toThrow(/^Blocked URL: private IP/)
    expect(mockFetch).not.toHaveBeenCalled()
  })

  it('leaves the items as they are when the home page is private', async () => {
    const items = [{ title: 'Read more', url: `${lan}/a`, published_at: null }]
    expect(await fixGenericTitlesAndEnrichExcerpts(items, cssBridgeUrl(lan))).toEqual(items)
    expect(mockFetch).not.toHaveBeenCalled()
  })

  it('still scrapes a public home page when the internal RSS Bridge fails', async () => {
    flareBody = '<html><body><h2><a href="/a">Article A</a></h2></body></html>'
    const bridgeUrl = cssBridgeUrl(pub)
    mockFetch.mockImplementationOnce(async () => new Response('', { status: 500 }))
    const result = await fetchAndParseRss(feed({ rss_bridge_url: bridgeUrl }))
    expect(result.items.map(i => i.url)).toEqual([`${pub}/a`])
    expect(flareTargets()).toEqual([pub])
  })
})

describe('discoverRssUrl', () => {
  it('refuses a private page without probing it', async () => {
    await expect(discoverRssUrl(lan)).rejects.toThrow(BlockedUrlError)
    expect(mockFetch).not.toHaveBeenCalled()
  })

  it('does not hand FlareSolverr a candidate whose probe was refused', async () => {
    direct[pub] = () => new Response('<html></html>', { headers: { 'content-type': 'text/html' } })
    direct[`${pub}/feed.xml`] = redirectTo(`${lan}/feed.xml`)
    flareBody = '<html></html>'
    expect((await discoverRssUrl(pub)).rssUrl).toBeNull()
    // The other candidates only failed, so they are still tried
    expect(flareTargets()).toEqual([`${pub}/rss.xml`, `${pub}/atom.xml`])
  })

  it('does not follow a probe that redirects to a private URL', async () => {
    direct[pub] = () => new Response('<html></html>', { headers: { 'content-type': 'text/html' } })
    direct[`${pub}/feed`] = redirectTo(`${lan}/feed`)
    flareBody = '<html></html>'
    const result = await discoverRssUrl(pub)
    expect(result.rssUrl).toBeNull()
    // fetch() must not be left to follow redirects by itself
    for (const [url, init] of mockFetch.mock.calls) {
      if (url !== `${FLARE}/v1`) expect(init.redirect).toBe('manual')
    }
    expect(directTargets().filter(u => u.startsWith(lan))).toEqual([])
  })
})
