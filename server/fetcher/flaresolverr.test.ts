import { describe, it, expect, vi, beforeEach } from 'vitest'

// Mock global fetch
const mockFetch = vi.fn()
vi.stubGlobal('fetch', mockFetch)

// Reset module between tests to clear internal cache
beforeEach(() => {
  vi.clearAllMocks()
  vi.stubEnv('FLARESOLVERR_URL', 'http://localhost:8191')
})

// --- extractXmlFromBrowserViewer (tested indirectly via doFetch) ---
// --- getHeaderValue (tested indirectly) ---
// We test these through fetchViaFlareSolverr end-to-end

describe('fetchViaFlareSolverr', () => {
  it('returns null when FLARESOLVERR_URL is not set', async () => {
    vi.resetModules()
    vi.stubEnv('FLARESOLVERR_URL', '')
    try {
      const { fetchViaFlareSolverr } = await import('./flaresolverr.js')
      const result = await fetchViaFlareSolverr('https://unique-url-unconfigured.com')

      expect(result).toBeNull()
      expect(mockFetch).not.toHaveBeenCalled()
    } finally {
      vi.unstubAllEnvs()
      vi.resetModules()
    }
  })

  it('sends POST request to FlareSolverr /v1 endpoint', async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => ({
        status: 'ok',
        solution: {
          url: 'https://example.com',
          status: 200,
          response: '<html>body</html>',
          headers: { 'Content-Type': 'text/html' },
        },
      }),
    })

    const fetchViaFlareSolverr = (await import('./flaresolverr.js')).fetchViaFlareSolverr
    const result = await fetchViaFlareSolverr('https://unique-url-1.com')

    expect(result).not.toBeNull()
    expect(result!.body).toBe('<html>body</html>')
    expect(result!.contentType).toBe('text/html')

    expect(mockFetch).toHaveBeenCalledWith(
      'http://localhost:8191/v1',
      expect.objectContaining({
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      }),
    )
  })

  it('extracts Atom XML from Chromium browser viewer', async () => {
    const chromiumHtml = `
      <html>
      <div id="webkit-xml-viewer-source-xml">
        <feed xmlns="http://www.w3.org/2005/Atom">
          <title>Test Feed</title>
          <entry><title>Article</title></entry>
        </feed>
      </div>
      </html>
    `
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => ({
        status: 'ok',
        solution: {
          url: 'https://example.com/feed',
          status: 200,
          response: chromiumHtml,
          headers: { 'content-type': 'text/html' },
        },
      }),
    })

    const fetchViaFlareSolverr = (await import('./flaresolverr.js')).fetchViaFlareSolverr
    const result = await fetchViaFlareSolverr('https://unique-url-atom.com')

    expect(result).not.toBeNull()
    expect(result!.body).toContain('<feed')
    expect(result!.body).toContain('</feed>')
    // Should NOT contain the wrapping HTML
    expect(result!.body).not.toContain('webkit-xml-viewer-source-xml')
  })

  it('extracts RSS XML from Chromium browser viewer', async () => {
    const chromiumHtml = `
      <html>
      <div id="webkit-xml-viewer-source-xml">
        <rss version="2.0">
          <channel><title>Test</title></channel>
        </rss>
      </div>
      </html>
    `
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => ({
        status: 'ok',
        solution: { url: 'https://example.com', status: 200, response: chromiumHtml, headers: {} },
      }),
    })

    const fetchViaFlareSolverr = (await import('./flaresolverr.js')).fetchViaFlareSolverr
    const result = await fetchViaFlareSolverr('https://unique-url-rss.com')

    expect(result).not.toBeNull()
    expect(result!.body).toContain('<rss')
    expect(result!.body).toContain('</rss>')
  })

  it('returns null when solution status is not 200', async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => ({
        status: 'ok',
        solution: { url: 'https://example.com', status: 403, response: '', headers: {} },
      }),
    })

    const fetchViaFlareSolverr = (await import('./flaresolverr.js')).fetchViaFlareSolverr
    const result = await fetchViaFlareSolverr('https://unique-url-403.com')

    expect(result).toBeNull()
  })

  it('returns null when HTTP response is not ok', async () => {
    mockFetch.mockResolvedValue({
      ok: false,
      status: 500,
    })

    const fetchViaFlareSolverr = (await import('./flaresolverr.js')).fetchViaFlareSolverr
    const result = await fetchViaFlareSolverr('https://unique-url-500.com')

    expect(result).toBeNull()
  })

  it('returns null when fetch throws', async () => {
    mockFetch.mockRejectedValue(new Error('network error'))

    const fetchViaFlareSolverr = (await import('./flaresolverr.js')).fetchViaFlareSolverr
    const result = await fetchViaFlareSolverr('https://unique-url-throw.com')

    expect(result).toBeNull()
  })

  it('handles missing headers gracefully', async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => ({
        status: 'ok',
        solution: {
          url: 'https://example.com',
          status: 200,
          response: 'body',
          headers: undefined,
        },
      }),
    })

    const fetchViaFlareSolverr = (await import('./flaresolverr.js')).fetchViaFlareSolverr
    const result = await fetchViaFlareSolverr('https://unique-url-noheaders.com')

    expect(result).not.toBeNull()
    expect(result!.contentType).toBe('')
  })

  it('includes waitForSelector in request body when provided', async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => ({
        status: 'ok',
        solution: {
          url: 'https://example.com',
          status: 200,
          response: '<html>rendered</html>',
          headers: { 'Content-Type': 'text/html' },
        },
      }),
    })

    const fetchViaFlareSolverr = (await import('./flaresolverr.js')).fetchViaFlareSolverr
    const result = await fetchViaFlareSolverr('https://unique-url-wait.com', {
      waitForSelector: 'article, main',
    })

    expect(result).not.toBeNull()
    expect(result!.body).toBe('<html>rendered</html>')

    const body = JSON.parse(mockFetch.mock.calls[0][1].body)
    expect(body.waitForSelector).toBe('article, main')
  })

  it('does not include waitForSelector when not provided', async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => ({
        status: 'ok',
        solution: {
          url: 'https://example.com',
          status: 200,
          response: '<html>body</html>',
          headers: {},
        },
      }),
    })

    const fetchViaFlareSolverr = (await import('./flaresolverr.js')).fetchViaFlareSolverr
    await fetchViaFlareSolverr('https://unique-url-no-wait.com')

    const body = JSON.parse(mockFetch.mock.calls[0][1].body)
    expect(body.waitForSelector).toBeUndefined()
  })

  it('uses separate cache entries for same URL with different waitForSelector', async () => {
    let callCount = 0
    mockFetch.mockImplementation(async () => {
      callCount++
      return {
        ok: true,
        json: async () => ({
          status: 'ok',
          solution: { url: 'https://example.com', status: 200, response: `body-${callCount}`, headers: {} },
        }),
      }
    })

    const fetchViaFlareSolverr = (await import('./flaresolverr.js')).fetchViaFlareSolverr
    const url = 'https://unique-url-cache-sep.com'
    const r1 = await fetchViaFlareSolverr(url)
    const r2 = await fetchViaFlareSolverr(url, { waitForSelector: 'article' })

    expect(callCount).toBe(2)
    expect(r1!.body).not.toBe(r2!.body)
  })

  it('deduplicates concurrent requests to the same URL', async () => {
    let callCount = 0
    mockFetch.mockImplementation(async () => {
      callCount++
      return {
        ok: true,
        json: async () => ({
          status: 'ok',
          solution: { url: 'https://example.com', status: 200, response: 'body', headers: {} },
        }),
      }
    })

    const fetchViaFlareSolverr = (await import('./flaresolverr.js')).fetchViaFlareSolverr
    const url = 'https://unique-url-dedup.com'
    const [r1, r2] = await Promise.all([
      fetchViaFlareSolverr(url),
      fetchViaFlareSolverr(url),
    ])

    expect(r1).toEqual(r2)
    // Should only make one actual fetch call due to caching
    expect(callCount).toBe(1)
  })
})
