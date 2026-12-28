import { createHash } from 'node:crypto'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fetchAndParseRss, discoverRssUrl, RateLimitError } from './rss.js'

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

const mockSafeFetch = vi.fn()
vi.mock('./ssrf.js', async (importOriginal) => ({
  ...await importOriginal<typeof import('./ssrf.js')>(),
  safeFetch: (...args: unknown[]) => mockSafeFetch(...args),
}))

const mockFlareSolverr = vi.fn()
vi.mock('./flaresolverr.js', () => ({
  fetchViaFlareSolverr: (...args: unknown[]) => mockFlareSolverr(...args),
}))

// Controllable feedsmith mock — set feedsmithShouldFail = true to force fast-xml-parser fallback
let feedsmithShouldFail = false
vi.mock('feedsmith', async (importOriginal) => {
  const real = await importOriginal<typeof import('feedsmith')>()
  return {
    ...real,
    parseFeed: (...args: Parameters<typeof real.parseFeed>) => {
      if (feedsmithShouldFail) throw new Error('feedsmith failed')
      return real.parseFeed(...args)
    },
  }
})

// ---------------------------------------------------------------------------
// Test data
// ---------------------------------------------------------------------------

const RSS_XML = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>Test Blog</title>
    <item>
      <title>First Post</title>
      <link>https://example.com/post-1</link>
      <pubDate>Mon, 01 Jan 2024 00:00:00 GMT</pubDate>
    </item>
    <item>
      <title>Second Post</title>
      <link>https://example.com/post-2</link>
      <pubDate>Tue, 02 Jan 2024 00:00:00 GMT</pubDate>
    </item>
  </channel>
</rss>`

const ATOM_XML = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>Atom Blog</title>
  <entry>
    <title>Atom Post</title>
    <link rel="alternate" href="https://example.com/atom-1"/>
    <published>2024-01-01T00:00:00Z</published>
  </entry>
  <entry>
    <title>Atom Post 2</title>
    <link rel="alternate" href="https://example.com/atom-2"/>
    <link rel="self" href="https://example.com/atom-2.xml"/>
    <updated>2024-01-02T00:00:00Z</updated>
  </entry>
</feed>`

const ATOM_SINGLE_LINK_XML = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>Single Link Atom</title>
  <entry>
    <title>Post</title>
    <link href="https://example.com/single"/>
    <id>tag:example.com,2024:1</id>
    <updated>2024-01-01T00:00:00Z</updated>
  </entry>
</feed>`

const RSS_SINGLE_ITEM_XML = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>Single</title>
    <item>
      <title>Only Item</title>
      <link>https://example.com/only</link>
    </item>
  </channel>
</rss>`

const RSS_GUID_FALLBACK_XML = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>Guid Blog</title>
    <item>
      <title>Guid Post</title>
      <guid>https://example.com/guid-1</guid>
    </item>
  </channel>
</rss>`

const ATOM_ID_FALLBACK_XML = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>ID Atom</title>
  <entry>
    <title>No Link</title>
    <id>https://example.com/id-entry</id>
    <updated>2024-01-01T00:00:00Z</updated>
  </entry>
</feed>`

const HTML_WITH_RSS_LINK = `<!DOCTYPE html>
<html>
<head>
  <title>My Blog</title>
  <link rel="alternate" type="application/rss+xml" href="/feed.xml"/>
</head>
<body></body>
</html>`

const HTML_WITH_ATOM_LINK = `<!DOCTYPE html>
<html>
<head>
  <title>My Atom Blog</title>
  <link rel="alternate" type="application/atom+xml" href="https://example.com/atom.xml"/>
</head>
<body></body>
</html>`

const HTML_NO_FEED = `<!DOCTYPE html>
<html><head><title>No Feed</title></head><body></body></html>`

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function mockResponse(body: string, ok = true, status = 200, contentType = 'application/xml') {
  return {
    ok,
    status,
    text: async () => body,
    arrayBuffer: async () => new TextEncoder().encode(body).buffer,
    headers: new Headers({ 'content-type': contentType }),
  }
}

// ---------------------------------------------------------------------------
// Tests — fetchAndParseRss
// ---------------------------------------------------------------------------

describe('fetchAndParseRss', () => {
  beforeEach(() => {
    mockSafeFetch.mockReset()
    mockFlareSolverr.mockReset()
    feedsmithShouldFail = false
  })

  it('throws when no RSS URL is configured', async () => {
    await expect(fetchAndParseRss({ id: 1, name: 'x', url: 'https://x.com' } as any))
      .rejects.toThrow('No RSS URL')
  })

  it('throws on HTTP error', async () => {
    mockSafeFetch.mockResolvedValue(mockResponse('', false, 404))
    await expect(fetchAndParseRss({ id: 1, name: 'x', url: 'https://x.com', rss_url: 'https://x.com/feed' } as any))
      .rejects.toThrow('HTTP 404')
  })

  it('parses RSS 2.0 feed via feedsmith', async () => {
    mockSafeFetch.mockResolvedValue(mockResponse(RSS_XML))

    const { items } = await fetchAndParseRss({
      id: 1, name: 'test', url: 'https://example.com',
      rss_url: 'https://example.com/rss',
    } as any)

    expect(items).toHaveLength(2)
    expect(items[0].title).toBe('First Post')
    expect(items[0].url).toBe('https://example.com/post-1')
    expect(items[0].published_at).toMatch(/2024-01-01/)
    expect(items[1].title).toBe('Second Post')
  })

  it('uses <content:encoded> as the RSS excerpt', async () => {
    const xml = `<?xml version="1.0"?>
<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/">
  <channel><title>T</title>
    <item>
      <title>Post</title>
      <link>https://example.com/post</link>
      <description>Short summary</description>
      <content:encoded><![CDATA[<p>Full article body</p>]]></content:encoded>
    </item>
  </channel>
</rss>`
    mockSafeFetch.mockResolvedValue(mockResponse(xml))

    const { items } = await fetchAndParseRss({
      id: 1, name: 'test', url: 'https://example.com',
      rss_url: 'https://example.com/rss',
    } as any)

    expect(items[0].excerpt).toBe('<p>Full article body</p>')
  })

  it('parses Atom feed', async () => {
    mockSafeFetch.mockResolvedValue(mockResponse(ATOM_XML))

    const { items } = await fetchAndParseRss({
      id: 1, name: 'test', url: 'https://example.com',
      rss_url: 'https://example.com/atom',
    } as any)

    expect(items.length).toBeGreaterThanOrEqual(2)
    expect(items[0].url).toBe('https://example.com/atom-1')
  })

  it('falls back to fast-xml-parser when feedsmith fails', async () => {
    const rssXml = `<?xml version="1.0"?>
<rss version="2.0">
  <channel>
    <title>Fallback</title>
    <item>
      <title>FXP Item</title>
      <link>https://example.com/fxp</link>
      <pubDate>2024-01-01T00:00:00Z</pubDate>
    </item>
  </channel>
</rss>`

    feedsmithShouldFail = true
    mockSafeFetch.mockResolvedValue(mockResponse(rssXml))

    const { items } = await fetchAndParseRss({
      id: 1, name: 'test', url: 'https://example.com',
      rss_url: 'https://example.com/rss',
    } as any)

    expect(items).toHaveLength(1)
    expect(items[0].title).toBe('FXP Item')
    expect(items[0].url).toBe('https://example.com/fxp')
  })

  it('handles single RSS item (not array)', async () => {
    feedsmithShouldFail = true
    mockSafeFetch.mockResolvedValue(mockResponse(RSS_SINGLE_ITEM_XML))

    const { items } = await fetchAndParseRss({
      id: 1, name: 'test', url: 'https://example.com',
      rss_url: 'https://example.com/rss',
    } as any)

    expect(items).toHaveLength(1)
    expect(items[0].title).toBe('Only Item')
  })

  it('uses guid as URL fallback in RSS', async () => {
    feedsmithShouldFail = true
    mockSafeFetch.mockResolvedValue(mockResponse(RSS_GUID_FALLBACK_XML))

    const { items } = await fetchAndParseRss({
      id: 1, name: 'test', url: 'https://example.com',
      rss_url: 'https://example.com/rss',
    } as any)

    expect(items).toHaveLength(1)
    expect(items[0].url).toBe('https://example.com/guid-1')
  })

  it('parses Atom with single link (no rel=alternate)', async () => {
    feedsmithShouldFail = true
    mockSafeFetch.mockResolvedValue(mockResponse(ATOM_SINGLE_LINK_XML))

    const { items } = await fetchAndParseRss({
      id: 1, name: 'test', url: 'https://example.com',
      rss_url: 'https://example.com/atom',
    } as any)

    expect(items).toHaveLength(1)
    expect(items[0].url).toBe('https://example.com/single')
  })

  it('uses id as URL fallback in Atom', async () => {
    feedsmithShouldFail = true
    mockSafeFetch.mockResolvedValue(mockResponse(ATOM_ID_FALLBACK_XML))

    const { items } = await fetchAndParseRss({
      id: 1, name: 'test', url: 'https://example.com',
      rss_url: 'https://example.com/atom',
    } as any)

    expect(items).toHaveLength(1)
    expect(items[0].url).toBe('https://example.com/id-entry')
  })

  it('prefers Atom alternate link over other rels', async () => {
    feedsmithShouldFail = true
    mockSafeFetch.mockResolvedValue(mockResponse(ATOM_XML))

    const { items } = await fetchAndParseRss({
      id: 1, name: 'test', url: 'https://example.com',
      rss_url: 'https://example.com/atom',
    } as any)

    // Second entry has both alternate and self links
    const post2 = items.find(i => i.title === 'Atom Post 2')
    expect(post2?.url).toBe('https://example.com/atom-2')
  })

  it.each([
    ['feedsmith', false],
    ['fast-xml-parser', true],
  ])('resolves relative article links against the feed URL (%s)', async (_parser, shouldFail) => {
    feedsmithShouldFail = shouldFail
    const feed = { id: 1, name: 'test', url: 'https://example.com', rss_url: 'https://example.com/blog/feed.xml' } as any

    mockSafeFetch.mockResolvedValue(mockResponse(`<?xml version="1.0"?>
<rss version="2.0">
  <channel>
    <title>Relative links</title>
    <link>/</link>
    <item><title>Root</title><link>/posts/root/</link></item>
    <item><title>Page</title><link>page.html</link></item>
    <item><title>No scheme</title><link>//cdn.example.com/post</link></item>
    <item><title>Tracked</title><link>/posts/tracked/?utm_source=rss</link></item>
    <item><title>Absolute</title><link>https://other.example/日本語/%e3%81%82</link></item>
  </channel>
</rss>`))
    expect((await fetchAndParseRss(feed)).items.map(i => i.url)).toEqual([
      'https://example.com/posts/root/',
      'https://example.com/blog/page.html',
      'https://cdn.example.com/post',
      'https://example.com/posts/tracked/',
      'https://other.example/日本語/%e3%81%82',
    ])

    mockSafeFetch.mockResolvedValue(mockResponse(`<?xml version="1.0"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>Relative links</title>
  <entry>
    <title>Post</title>
    <link href="/2024/01/post.html" rel="alternate" type="text/html"/>
    <id>/2024/01/post</id>
    <updated>2024-01-01T00:00:00Z</updated>
  </entry>
</feed>`))
    expect((await fetchAndParseRss(feed)).items.map(i => i.url)).toEqual(['https://example.com/2024/01/post.html'])
  })

  it('resolves relative article links against the URL the feed was redirected to', async () => {
    const xml = '<rss version="2.0"><channel><item><title>Post</title><link>/post/</link></item></channel></rss>'
    mockSafeFetch.mockResolvedValue({ ...mockResponse(xml), url: 'https://new.example.com/feed.xml' })

    const { items } = await fetchAndParseRss({
      id: 1, name: 'test', url: 'https://example.com',
      rss_url: 'https://example.com/feed.xml',
    } as any)

    expect(items[0].url).toBe('https://new.example.com/post/')
  })

  it.each<[string, number, () => void]>([
    ['the site requires a JS challenge', 1, () => {}],
    ['the feed answers with an error', 0, () => mockSafeFetch.mockResolvedValue(mockResponse('', false, 403))],
    ['the request fails', 0, () => mockSafeFetch.mockRejectedValue(new Error('ECONNRESET'))],
  ])('resolves relative article links against the URL FlareSolverr ended up at when %s', async (_case, requiresJsChallenge, arrange) => {
    arrange()
    mockFlareSolverr.mockResolvedValue({
      body: '<rss version="2.0"><channel><item><title>Post</title><link>/post/</link></item></channel></rss>',
      contentType: 'application/rss+xml',
      url: 'https://new.example.com/feed.xml',
    })

    const { items } = await fetchAndParseRss({
      id: 1, name: 'test', url: 'https://example.com',
      rss_url: 'https://example.com/feed.xml', requires_js_challenge: requiresJsChallenge,
    } as any)

    expect(items[0].url).toBe('https://new.example.com/post/')
  })

  it('normalizes dates to ISO format', async () => {
    mockSafeFetch.mockResolvedValue(mockResponse(RSS_XML))

    const { items } = await fetchAndParseRss({
      id: 1, name: 'test', url: 'https://example.com',
      rss_url: 'https://example.com/rss',
    } as any)

    expect(items[0].published_at).toMatch(/^\d{4}-\d{2}-\d{2}T/)
  })

  it('returns null for invalid dates', async () => {
    const xml = `<?xml version="1.0"?>
<rss version="2.0">
  <channel>
    <item>
      <title>Bad Date</title>
      <link>https://example.com/bad</link>
      <pubDate>not-a-date</pubDate>
    </item>
  </channel>
</rss>`
    feedsmithShouldFail = true
    mockSafeFetch.mockResolvedValue(mockResponse(xml))

    const { items } = await fetchAndParseRss({
      id: 1, name: 'test', url: 'https://example.com',
      rss_url: 'https://example.com/rss',
    } as any)

    expect(items[0].published_at).toBeNull()
  })

  it('throws for unparseable content', async () => {
    feedsmithShouldFail = true
    mockSafeFetch.mockResolvedValue(mockResponse('<html><body>Not a feed</body></html>'))

    await expect(fetchAndParseRss({
      id: 1, name: 'test', url: 'https://example.com',
      rss_url: 'https://example.com/rss',
    } as any)).rejects.toThrow('Could not parse RSS/Atom feed')
  })

  it('uses rss_bridge_url when rss_url is absent', async () => {
    mockSafeFetch.mockResolvedValue(mockResponse(RSS_XML))

    const { items } = await fetchAndParseRss({
      id: 1, name: 'test', url: 'https://example.com',
      rss_bridge_url: 'https://bridge.example.com/rss',
    } as any)

    expect(items).toHaveLength(2)
    expect(mockSafeFetch).toHaveBeenCalledWith(
      'https://bridge.example.com/rss',
      expect.any(Object),
    )
  })

  // -------------------------------------------------------------------------
  // Content hash tests
  // -------------------------------------------------------------------------

  it('returns contentHash in result', async () => {
    mockSafeFetch.mockResolvedValue(mockResponse(RSS_XML))

    const result = await fetchAndParseRss({
      id: 1, name: 'test', url: 'https://example.com',
      rss_url: 'https://example.com/rss',
    } as any)

    const expectedHash = createHash('sha256').update(RSS_XML).digest('hex')
    expect(result.contentHash).toBe(expectedHash)
    expect(result.notModified).toBe(false)
    expect(result.items).toHaveLength(2)
  })

  it('skips parsing when content hash matches last_content_hash', async () => {
    const hash = createHash('sha256').update(RSS_XML).digest('hex')
    mockSafeFetch.mockResolvedValue(mockResponse(RSS_XML))

    const result = await fetchAndParseRss({
      id: 1, name: 'test', url: 'https://example.com',
      rss_url: 'https://example.com/rss',
      last_content_hash: hash,
    } as any)

    expect(result.notModified).toBe(true)
    expect(result.items).toHaveLength(0)
    expect(result.contentHash).toBe(hash)
  })

  it('parses normally when content hash differs from last_content_hash', async () => {
    mockSafeFetch.mockResolvedValue(mockResponse(RSS_XML))

    const result = await fetchAndParseRss({
      id: 1, name: 'test', url: 'https://example.com',
      rss_url: 'https://example.com/rss',
      last_content_hash: 'stale-hash-from-previous-fetch',
    } as any)

    expect(result.notModified).toBe(false)
    expect(result.items).toHaveLength(2)
    const expectedHash = createHash('sha256').update(RSS_XML).digest('hex')
    expect(result.contentHash).toBe(expectedHash)
  })

  it('skips hash check when last_content_hash is null (first fetch)', async () => {
    mockSafeFetch.mockResolvedValue(mockResponse(RSS_XML))

    const result = await fetchAndParseRss({
      id: 1, name: 'test', url: 'https://example.com',
      rss_url: 'https://example.com/rss',
      last_content_hash: null,
    } as any)

    expect(result.notModified).toBe(false)
    expect(result.items).toHaveLength(2)
  })

  it('returns existing last_content_hash on 304 response', async () => {
    mockSafeFetch.mockResolvedValue(mockResponse('', true, 304))

    const result = await fetchAndParseRss({
      id: 1, name: 'test', url: 'https://example.com',
      rss_url: 'https://example.com/rss',
      etag: '"abc"',
      last_modified: 'Mon, 01 Jan 2024 00:00:00 GMT',
      last_content_hash: 'previous-hash-value',
    } as any)

    expect(result.notModified).toBe(true)
    expect(result.contentHash).toBe('previous-hash-value')
    expect(result.items).toHaveLength(0)
  })

  it('sends conditional headers (ETag/Last-Modified) with request', async () => {
    mockSafeFetch.mockResolvedValue(mockResponse(RSS_XML))

    await fetchAndParseRss({
      id: 1, name: 'test', url: 'https://example.com',
      rss_url: 'https://example.com/rss',
      etag: '"my-etag"',
      last_modified: 'Mon, 01 Jan 2024 00:00:00 GMT',
    } as any)

    expect(mockSafeFetch).toHaveBeenCalledWith(
      'https://example.com/rss',
      expect.objectContaining({
        headers: expect.objectContaining({
          'If-None-Match': '"my-etag"',
          'If-Modified-Since': 'Mon, 01 Jan 2024 00:00:00 GMT',
        }),
      }),
    )
  })

  // -------------------------------------------------------------------------
  // Rate limit tests
  // -------------------------------------------------------------------------

  it('throws RateLimitError on 429 response', async () => {
    const res = mockResponse('', false, 429)
    res.headers.set('retry-after', '120')
    mockSafeFetch.mockResolvedValue(res)

    try {
      await fetchAndParseRss({
        id: 1, name: 'test', url: 'https://example.com',
        rss_url: 'https://example.com/rss',
      } as any)
      expect.fail('Should have thrown')
    } catch (err) {
      expect(err).toBeInstanceOf(RateLimitError)
      expect((err as InstanceType<typeof RateLimitError>).retryAfterSeconds).toBe(120)
    }
  })

  it('throws RateLimitError on 503 response', async () => {
    const res = mockResponse('', false, 503)
    mockSafeFetch.mockResolvedValue(res)

    try {
      await fetchAndParseRss({
        id: 1, name: 'test', url: 'https://example.com',
        rss_url: 'https://example.com/rss',
      } as any)
      expect.fail('Should have thrown')
    } catch (err) {
      expect(err).toBeInstanceOf(RateLimitError)
      expect((err as InstanceType<typeof RateLimitError>).retryAfterSeconds).toBeNull()
    }
  })

  it('parses date-based Retry-After header', async () => {
    const futureDate = new Date(Date.now() + 300_000).toUTCString() // 5 minutes from now
    const res = mockResponse('', false, 429)
    res.headers.set('retry-after', futureDate)
    mockSafeFetch.mockResolvedValue(res)

    try {
      await fetchAndParseRss({
        id: 1, name: 'test', url: 'https://example.com',
        rss_url: 'https://example.com/rss',
      } as any)
      expect.fail('Should have thrown')
    } catch (err) {
      expect(err).toBeInstanceOf(RateLimitError)
      const seconds = (err as InstanceType<typeof RateLimitError>).retryAfterSeconds!
      expect(seconds).toBeGreaterThan(200)
      expect(seconds).toBeLessThan(400)
    }
  })

  // -------------------------------------------------------------------------
  // URL cleaning integration tests
  // -------------------------------------------------------------------------

  it('strips tracking parameters from parsed URLs', async () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>Tracked</title>
    <item>
      <title>Post</title>
      <link>https://example.com/post?utm_source=rss&amp;utm_medium=feed&amp;id=42</link>
    </item>
  </channel>
</rss>`
    mockSafeFetch.mockResolvedValue(mockResponse(xml))

    const { items } = await fetchAndParseRss({
      id: 1, name: 'test', url: 'https://example.com',
      rss_url: 'https://example.com/rss',
    } as any)

    expect(items).toHaveLength(1)
    expect(items[0].url).toBe('https://example.com/post?id=42')
    expect(items[0].url).not.toContain('utm_')
  })

  it('filters out items without a URL', async () => {
    const xml = `<?xml version="1.0"?>
<rss version="2.0">
  <channel>
    <item><title>No URL</title></item>
    <item><title>Has URL</title><link>https://example.com/ok</link></item>
  </channel>
</rss>`

    feedsmithShouldFail = true
    mockSafeFetch.mockResolvedValue(mockResponse(xml))

    const { items } = await fetchAndParseRss({
      id: 1, name: 'test', url: 'https://example.com',
      rss_url: 'https://example.com/rss',
    } as any)

    expect(items).toHaveLength(1)
    expect(items[0].title).toBe('Has URL')
  })
})

// ---------------------------------------------------------------------------
// Tests — feeds without articles
// ---------------------------------------------------------------------------

const EMPTY_RSS = '<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>Empty</title><link>https://example.com</link><description>No posts yet</description></channel></rss>'
const EMPTY_ATOM = '<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom"><title>Empty</title><id>https://example.com/</id><updated>2024-01-01T00:00:00Z</updated></feed>'
const EMPTY_RDF = '<?xml version="1.0"?><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns="http://purl.org/rss/1.0/"><channel rdf:about="https://example.com"><title>Empty</title><link>https://example.com</link><description>None</description><items><rdf:Seq/></items></channel></rdf:RDF>'
const EMPTY_JSON_FEED = '{"version":"https://jsonfeed.org/version/1.1","title":"Empty","items":[]}'

describe('fetchAndParseRss with no articles', () => {
  const feed = { id: 1, name: 'test', url: 'https://example.com', rss_url: 'https://example.com/feed' } as any

  beforeEach(() => {
    mockSafeFetch.mockReset()
    mockFlareSolverr.mockReset()
    feedsmithShouldFail = false
  })

  it.each([
    ['RSS 2.0', EMPTY_RSS],
    ['Atom', EMPTY_ATOM],
    ['Atom with a namespace prefix', '<a:feed xmlns:a="http://www.w3.org/2005/Atom"><a:title>Empty</a:title></a:feed>'],
    ['RSS 1.0 (RDF)', EMPTY_RDF],
    ['JSON Feed', EMPTY_JSON_FEED],
    ['a feed with whitespace before the XML declaration', `\n${EMPTY_RSS}\n`],
    ['a feed whose only item is commented out', EMPTY_RSS.replace('</channel>', '<!-- <item><title>x</title></item> --></channel>')],
    ['a feed whose description mentions <item>', EMPTY_RSS.replace('No posts yet', '<![CDATA[<item>]]>')],
  ])('returns no items for %s', async (_case, body) => {
    mockSafeFetch.mockResolvedValue(mockResponse(body))

    const result = await fetchAndParseRss(feed)

    expect(result.items).toEqual([])
    expect(result.notModified).toBe(false)
    expect(result.contentHash).toBe(createHash('sha256').update(body).digest('hex'))
  })

  it.each([
    ['an empty body', ''],
    ['whitespace', ' \n '],
    ['plain text', 'Service unavailable'],
    ['an HTML error page', '<!DOCTYPE html><html><head><title>Error</title></head><body><p>rss feed not found</p></body></html>'],
    ['an XHTML error page', '<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>Error</title></head><body/></html>'],
    ['HTML that contains an empty feed', `<html><body>${EMPTY_RSS.replace(/^<\?.*?\?>/, '')}</body></html>`],
    ['a sitemap', '<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>https://example.com</loc></url></urlset>'],
    ['OPML', '<opml version="2.0"><head><title>x</title></head><body/></opml>'],
    ['an XML error document', '<?xml version="1.0"?><Error><Code>AccessDenied</Code></Error>'],
    ['a <feed> that is not Atom', '<feed><title>Prices</title></feed>'],
    ['RDF that is not RSS', '<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="x"/></rdf:RDF>'],
    ['<rss> without a channel', '<rss version="2.0"></rss>'],
    ['RSS cut off in the middle', EMPTY_RSS.slice(0, EMPTY_RSS.indexOf('</channel>'))],
    ['Atom cut off in the middle', EMPTY_ATOM.slice(0, EMPTY_ATOM.indexOf('</feed>'))],
    ['an item that cannot be read', EMPTY_RSS.replace('</channel>', '<item/></channel>')],
    ['JSON that is not a feed', '{"error":"not found","items":[]}'],
    ['a JSON search result without matches', '{"title":"Results","items":[],"total":0}'],
    ['a JSON Feed without its items', '{"version":"https://jsonfeed.org/version/1.1","title":"Broken"}'],
    ['a JSON Feed whose items cannot be read', '{"version":"https://jsonfeed.org/version/1.1","title":"Broken","items":[{}]}'],
  ])('still fails for %s', async (_case, body) => {
    mockSafeFetch.mockResolvedValue(mockResponse(body))

    await expect(fetchAndParseRss(feed)).rejects.toThrow('Could not parse RSS/Atom feed')
  })

  it.each([
    ['RSS', EMPTY_RSS.replace('</channel>', '<item><title>No link</title></item></channel>')],
    ['Atom', EMPTY_ATOM.replace('</feed>', '<entry><title>No link</title><id>tag:example.com,2024:1</id></entry></feed>')],
  ])('succeeds with no items when no %s article has a URL', async (_case, body) => {
    mockSafeFetch.mockResolvedValue(mockResponse(body))

    expect((await fetchAndParseRss(feed)).items).toEqual([])
  })

  describe('CssSelectorBridge', () => {
    const bridgeFeed = {
      ...feed,
      rss_url: null,
      rss_bridge_url: 'https://bridge.example.com/?action=display&bridge=CssSelectorBridge&home_page=https%3A%2F%2Fexample.com%2Fblog&url_selector=a.post&format=Atom',
    }

    it.each([['an empty feed', EMPTY_ATOM], ['a broken feed', '<html></html>']])('scrapes the page when the bridge returns %s', async (_case, body) => {
      mockSafeFetch.mockResolvedValue(mockResponse(body))
      mockFlareSolverr.mockResolvedValue({ body: '<a class="post" href="/blog/one">One</a>', contentType: 'text/html', url: 'https://example.com/blog' })

      const { items } = await fetchAndParseRss(bridgeFeed)

      expect(items.map(i => i.url)).toEqual(['https://example.com/blog/one'])
    })

    it('fails when the page has no articles either', async () => {
      mockSafeFetch.mockResolvedValue(mockResponse(EMPTY_ATOM))
      mockFlareSolverr.mockResolvedValue({ body: '<p>Nothing</p>', contentType: 'text/html', url: 'https://example.com/blog' })

      await expect(fetchAndParseRss(bridgeFeed)).rejects.toThrow('CssSelectorBridge FlareSolverr fallback: no items found')
    })
  })
})

// FlareSolverr reports every page as a 200, so a rate-limit page comes back from it like any other
describe('fetchAndParseRss on 429 and 503', () => {
  const feed = { id: 1, name: 'test', url: 'https://example.com', rss_url: 'https://example.com/feed' } as any
  const LIMIT_PAGE = '<html><body><h1>Too Many Requests</h1></body></html>'

  function limited(status: number, headers: Record<string, string> = {}) {
    const res = mockResponse(LIMIT_PAGE, false, status, 'text/html')
    for (const [name, value] of Object.entries(headers)) res.headers.set(name, value)
    return res
  }
  const viaBrowser = (body: string) => ({ body, contentType: '', url: 'https://example.com/feed' })
  const failure = (f: any = feed) => fetchAndParseRss(f).then(() => expect.fail('Should have thrown'), (err: unknown) => err)

  beforeEach(() => {
    mockSafeFetch.mockReset()
    mockFlareSolverr.mockReset()
    feedsmithShouldFail = false
  })

  it.each([429, 503])('does not ask again when a %i says how long to wait', async (status) => {
    mockSafeFetch.mockResolvedValue(limited(status, { 'retry-after': '120', server: 'cloudflare' }))
    mockFlareSolverr.mockResolvedValue(viaBrowser(RSS_XML))

    const err = await failure()

    expect(err).toBeInstanceOf(RateLimitError)
    expect((err as RateLimitError).retryAfterSeconds).toBe(120)
    expect(mockFlareSolverr).not.toHaveBeenCalled()
  })

  it.each([
    ['429 without Retry-After', 429, {}],
    ['503 without Retry-After', 503, {}],
    ['Cloudflare challenge', 503, { 'cf-mitigated': 'challenge', 'retry-after': '120' }],
    ['Vercel challenge', 429, { 'x-vercel-mitigated': 'challenge', 'retry-after': '120' }],
  ])('still reads a feed behind a bot wall: %s', async (_case, status, headers) => {
    mockSafeFetch.mockResolvedValue(limited(status, headers as Record<string, string>))
    mockFlareSolverr.mockResolvedValue(viaBrowser(RSS_XML))

    expect((await fetchAndParseRss(feed)).items).toHaveLength(2)
    expect(mockFlareSolverr).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['another rate-limit page', viaBrowser(LIMIT_PAGE)],
    ['nothing', null],
  ])('reports the rate limit when FlareSolverr returns %s', async (_case, flare) => {
    mockSafeFetch.mockResolvedValue(limited(429))
    mockFlareSolverr.mockResolvedValue(flare)

    const err = await failure()

    expect(err).toBeInstanceOf(RateLimitError)
    expect((err as RateLimitError).retryAfterSeconds).toBeNull()
    expect(mockFlareSolverr).toHaveBeenCalledTimes(1)
  })

  it('keeps the Retry-After of a challenge that FlareSolverr did not get past', async () => {
    mockSafeFetch.mockResolvedValue(limited(503, { 'cf-mitigated': 'challenge', 'retry-after': '120' }))
    mockFlareSolverr.mockResolvedValue(viaBrowser(LIMIT_PAGE))

    const err = await failure()

    expect(err).toBeInstanceOf(RateLimitError)
    expect((err as RateLimitError).retryAfterSeconds).toBe(120)
  })

  it.each([
    ['0', null],
    ['-5', null],
    ['Mon, 01 Jan 2024 00:00:00 GMT', null],
    ['soon', null],
    ['31536000', 86400],
    ['99999999999999999999', 86400],
    ['Fri, 31 Dec 9999 23:59:59 GMT', 86400],
  ])('reads Retry-After: %s as %s', async (header, expected) => {
    mockSafeFetch.mockResolvedValue(limited(429, { 'retry-after': header }))
    mockFlareSolverr.mockResolvedValue(null)

    const err = await failure()

    expect(err).toBeInstanceOf(RateLimitError)
    expect((err as RateLimitError).retryAfterSeconds).toBe(expected)
  })

  it('still reports another HTTP error as a failure', async () => {
    mockSafeFetch.mockResolvedValue(limited(500))
    mockFlareSolverr.mockResolvedValue(viaBrowser(LIMIT_PAGE))

    expect(await failure()).not.toBeInstanceOf(RateLimitError)
  })

  describe('CssSelectorBridge on a bridge that is not configured', () => {
    const bridgeFeed = {
      ...feed,
      rss_url: null,
      rss_bridge_url: 'https://bridge.example.com/?action=display&bridge=CssSelectorBridge&home_page=https%3A%2F%2Fexample.com%2Fblog&url_selector=a.post&format=Atom',
    }
    const page = (body: string) => async (url: string) =>
      ({ body: url === 'https://example.com/blog' ? body : LIMIT_PAGE, contentType: 'text/html', url })

    it.each([
      ['without Retry-After', {}],
      ['with Retry-After, which is about the bridge and not the page', { 'retry-after': '120' }],
    ])('scrapes the page on every fetch, and does not ask the bridge again: %s', async (_case, headers) => {
      mockSafeFetch.mockResolvedValue(limited(503, headers as Record<string, string>))
      mockFlareSolverr.mockImplementation(page('<a class="post" href="/blog/one">One</a>'))

      const first = await fetchAndParseRss(bridgeFeed)
      const second = await fetchAndParseRss({ ...bridgeFeed, last_content_hash: first.contentHash })

      for (const { items } of [first, second]) expect(items.map(i => i.url)).toEqual(['https://example.com/blog/one'])
      expect(mockFlareSolverr.mock.calls.map(([url]) => url)).toEqual(['https://example.com/blog', 'https://example.com/blog'])
    })

    it('reports the rate limit when the page has no articles either', async () => {
      mockSafeFetch.mockResolvedValue(limited(503))
      mockFlareSolverr.mockImplementation(page('<p>Nothing</p>'))

      expect(await failure(bridgeFeed)).toBeInstanceOf(RateLimitError)
    })
  })
})

// ---------------------------------------------------------------------------
// Tests — discoverRssUrl
// ---------------------------------------------------------------------------

describe('discoverRssUrl', () => {
  beforeEach(() => {
    mockSafeFetch.mockReset()
    vi.stubGlobal('fetch', vi.fn())
  })

  it('discovers RSS link from HTML page', async () => {
    mockSafeFetch
      .mockResolvedValueOnce(mockResponse(HTML_WITH_RSS_LINK, true, 200, 'text/html'))  // page fetch
      .mockResolvedValueOnce(mockResponse(RSS_XML))  // feed title fetch

    const result = await discoverRssUrl('https://example.com')

    expect(result.rssUrl).toBe('https://example.com/feed.xml')
    expect(result.title).toBe('Test Blog')
  })

  it('discovers Atom link from HTML page', async () => {
    mockSafeFetch
      .mockResolvedValueOnce(mockResponse(HTML_WITH_ATOM_LINK, true, 200, 'text/html'))
      .mockResolvedValueOnce(mockResponse(ATOM_XML))

    const result = await discoverRssUrl('https://example.com')

    expect(result.rssUrl).toBe('https://example.com/atom.xml')
  })

  it('falls back to path probing when no link tag found', async () => {
    // Page has no feed link
    mockSafeFetch.mockResolvedValueOnce(mockResponse(HTML_NO_FEED, true, 200, 'text/html'))

    // Probe /feed → 404, /feed.xml → 200 with xml content-type
    mockSafeFetch
      .mockResolvedValueOnce(mockResponse('', false, 404))  // HEAD /feed
      .mockResolvedValueOnce(mockResponse('', true, 200, 'application/xml'))  // HEAD /feed.xml

    // Feed title fetch
    mockSafeFetch.mockResolvedValueOnce(mockResponse(RSS_XML))

    const result = await discoverRssUrl('https://example.com')

    expect(result.rssUrl).toBe('https://example.com/feed.xml')
  })

  it('retries with GET on 405 during path probing', async () => {
    mockSafeFetch.mockResolvedValueOnce(mockResponse(HTML_NO_FEED, true, 200, 'text/html'))

    // HEAD /feed → 405, GET /feed → 200 xml
    mockSafeFetch
      .mockResolvedValueOnce(mockResponse('', false, 405))  // HEAD
      .mockResolvedValueOnce(mockResponse('', true, 200, 'application/xml'))  // GET fallback

    mockSafeFetch.mockResolvedValueOnce(mockResponse(RSS_XML))

    const result = await discoverRssUrl('https://example.com')

    expect(result.rssUrl).toBe('https://example.com/feed')
    const probes = mockSafeFetch.mock.calls.filter(([, init]) => init.method)
    expect(probes.map(([url, init]) => `${init.method} ${url}`)).toEqual([
      'HEAD https://example.com/feed',
      'GET https://example.com/feed',
    ])
  })

  it('returns null rssUrl when nothing found', async () => {
    mockSafeFetch.mockResolvedValueOnce(mockResponse(HTML_NO_FEED, true, 200, 'text/html'))

    mockSafeFetch.mockResolvedValue(mockResponse('', false, 404))  // probes

    const result = await discoverRssUrl('https://example.com')

    expect(result.rssUrl).toBeNull()
    expect(result.title).toBe('No Feed')  // page <title>
  })

  it('returns page title even when feed discovery fails', async () => {
    mockSafeFetch.mockResolvedValueOnce(mockResponse(HTML_NO_FEED, true, 200, 'text/html'))
    mockSafeFetch.mockResolvedValue(mockResponse('', false, 404))  // probes

    const result = await discoverRssUrl('https://example.com')

    expect(result.title).toBe('No Feed')
  })

  it('handles page fetch failure gracefully', async () => {
    mockSafeFetch.mockRejectedValueOnce(new Error('network error'))

    mockSafeFetch.mockResolvedValue(mockResponse('', false, 404))  // probes

    const result = await discoverRssUrl('https://example.com')

    // Falls through to path probing
    expect(result.rssUrl).toBeNull()
  })

  it('ignores non-xml content-types during path probing', async () => {
    mockSafeFetch.mockResolvedValueOnce(mockResponse(HTML_NO_FEED, true, 200, 'text/html'))

    // All probes return 200 but with text/html content-type
    mockSafeFetch.mockResolvedValue(mockResponse('', true, 200, 'text/html'))

    const result = await discoverRssUrl('https://example.com')

    expect(result.rssUrl).toBeNull()
  })

  it('prefers feed title over page title', async () => {
    mockSafeFetch
      .mockResolvedValueOnce(mockResponse(HTML_WITH_RSS_LINK, true, 200, 'text/html'))
      .mockResolvedValueOnce(mockResponse(RSS_XML))

    const result = await discoverRssUrl('https://example.com')

    expect(result.title).toBe('Test Blog')  // feed title, not "My Blog" from HTML
  })

  it.each([
    ['RDF', EMPTY_RDF.replace(/^<\?.*?\?>/, ''), 'https://example.com/rss.xml'],
    ['JSON Feed', EMPTY_JSON_FEED, 'https://example.com/rss.xml'],
    ['HTML', HTML_NO_FEED, null],
  ])('decides whether what only FlareSolverr can open is a feed when it is %s without articles', async (_case, body, expected) => {
    mockSafeFetch.mockResolvedValueOnce(mockResponse(HTML_NO_FEED, true, 200, 'text/html'))
    mockSafeFetch.mockResolvedValue(mockResponse('', false, 403))
    mockFlareSolverr.mockImplementation(async (url: string) => ({ body, contentType: 'text/html', url }))

    expect((await discoverRssUrl('https://example.com')).rssUrl).toBe(expected)
  })
})
