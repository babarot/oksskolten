import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { assertSafeUrl, safeFetch } from './ssrf.js'

// Mock dns lookup
const mockLookup = vi.fn()
vi.mock('node:dns/promises', () => ({ lookup: (...args: unknown[]) => mockLookup(...args) }))

// Mock global fetch
const mockFetch = vi.fn()
vi.stubGlobal('fetch', mockFetch)

beforeEach(() => {
  vi.clearAllMocks()
  mockLookup.mockResolvedValue([{ address: '93.184.216.34', family: 4 }])
})

afterEach(() => {
  vi.unstubAllEnvs()
})

// ---------------------------------------------------------------------------
// assertSafeUrl
// ---------------------------------------------------------------------------
describe('assertSafeUrl', () => {
  describe('protocol checks', () => {
    it('allows http', async () => {
      await expect(assertSafeUrl('http://example.com')).resolves.toBeUndefined()
    })

    it('allows https', async () => {
      await expect(assertSafeUrl('https://example.com')).resolves.toBeUndefined()
    })

    it('blocks ftp', async () => {
      await expect(assertSafeUrl('ftp://example.com')).rejects.toThrow('disallowed protocol')
    })

    it('blocks file', async () => {
      await expect(assertSafeUrl('file:///etc/passwd')).rejects.toThrow('disallowed protocol')
    })
  })

  describe('hostname checks', () => {
    it('blocks localhost', async () => {
      await expect(assertSafeUrl('http://localhost')).rejects.toThrow('private hostname')
    })

    it('blocks .local suffix', async () => {
      await expect(assertSafeUrl('http://myhost.local')).rejects.toThrow('private hostname')
    })

    it('blocks .internal suffix', async () => {
      await expect(assertSafeUrl('http://service.internal')).rejects.toThrow('private hostname')
    })
  })

  describe('IP literal checks', () => {
    it.each([
      ['http://127.0.0.1', '127.0.0.1'],
      ['http://10.0.0.1', '10.0.0.1'],
      ['http://172.16.0.1', '172.16.0.1'],
      ['http://172.31.255.255', '172.31.255.255'],
      ['http://192.168.1.1', '192.168.1.1'],
      ['http://169.254.0.1', '169.254.0.1'],
      ['http://0.0.0.0', '0.0.0.0'],
    ])('blocks private IPv4 %s', async (url) => {
      await expect(assertSafeUrl(url)).rejects.toThrow('private IP')
    })

    it('blocks IPv6 loopback [::1]', async () => {
      await expect(assertSafeUrl('http://[::1]')).rejects.toThrow('private IP')
    })

    it('blocks IPv6 fc00::', async () => {
      await expect(assertSafeUrl('http://[fc00::1]')).rejects.toThrow('private IP')
    })

    it('blocks IPv6 fe80:: link-local', async () => {
      await expect(assertSafeUrl('http://[fe80::1]')).rejects.toThrow('private IP')
    })

    it('allows public IPv4', async () => {
      await expect(assertSafeUrl('http://93.184.216.34')).resolves.toBeUndefined()
    })

    it('does not call DNS for IP literals', async () => {
      await assertSafeUrl('http://93.184.216.34')
      expect(mockLookup).not.toHaveBeenCalled()
    })
  })

  describe('DNS resolution checks', () => {
    it('blocks hostname resolving to private IP', async () => {
      mockLookup.mockResolvedValue([{ address: '127.0.0.1', family: 4 }])
      await expect(assertSafeUrl('http://evil.com')).rejects.toThrow(
        'resolves to private IP',
      )
    })

    it('allows hostname resolving to public IP', async () => {
      mockLookup.mockResolvedValue([{ address: '93.184.216.34', family: 4 }])
      await expect(assertSafeUrl('http://example.com')).resolves.toBeUndefined()
    })

    it('tolerates DNS failure (lets fetch handle it)', async () => {
      mockLookup.mockRejectedValue(new Error('ENOTFOUND'))
      await expect(assertSafeUrl('http://nonexistent.example')).resolves.toBeUndefined()
    })
  })

  describe('edge: 172.x boundary', () => {
    it('allows 172.15.x.x (not private)', async () => {
      await expect(assertSafeUrl('http://172.15.0.1')).resolves.toBeUndefined()
    })

    it('blocks 172.16.0.1', async () => {
      await expect(assertSafeUrl('http://172.16.0.1')).rejects.toThrow('private IP')
    })

    it('allows 172.32.0.1 (not private)', async () => {
      await expect(assertSafeUrl('http://172.32.0.1')).resolves.toBeUndefined()
    })
  })

  describe('address ranges', () => {
    // Every notation that carries an IPv4 address inside an IPv6 one
    const embeddings: [string, (ip: string) => string][] = [
      ['IPv4-mapped', ip => `::ffff:${ip}`],
      ['IPv4-compatible', ip => `::${ip}`],
      ['IPv4-translated', ip => `::ffff:0:${ip}`],
      ['NAT64', ip => `64:ff9b::${ip}`],
      ['6to4', ip => {
        const [a, b, c, d] = ip.split('.').map(Number)
        return `2002:${(a * 256 + b).toString(16)}:${(c * 256 + d).toString(16)}::1`
      }],
    ]

    it.each(embeddings)('judges %s addresses by the IPv4 address inside', async (_name, embed) => {
      for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.10', '169.254.1.1', '0.0.0.0']) {
        await expect(assertSafeUrl(`http://[${embed(ip)}]/`), ip).rejects.toThrow('private IP')
        mockLookup.mockResolvedValue([{ address: embed(ip), family: 6 }])
        await expect(assertSafeUrl('http://example.com'), ip).rejects.toThrow('resolves to private IP')
      }
      for (const ip of ['93.184.216.34', '172.15.0.1', '172.32.0.1', '192.169.0.1']) {
        await expect(assertSafeUrl(`http://[${embed(ip)}]/`), ip).resolves.toBeUndefined()
      }
    })

    it.each(['[::]', '[fd12::1]', '[fe90::1]', '[febf::1]', '0.1.2.3'])('blocks %s', async (host) => {
      await expect(assertSafeUrl(`http://${host}/`)).rejects.toThrow('private IP')
    })

    it.each(['[2606:4700::1111]', '[fec0::1]', '100.64.0.1', '1.0.0.1'])('allows %s', async (host) => {
      await expect(assertSafeUrl(`http://${host}/`)).resolves.toBeUndefined()
    })

    it('blocks a resolved address that has a zone', async () => {
      mockLookup.mockResolvedValue([{ address: 'fe80::1%en0', family: 6 }])
      await expect(assertSafeUrl('http://example.com')).rejects.toThrow('resolves to private IP')
    })

    it('checks every address a hostname resolves to', async () => {
      mockLookup.mockResolvedValue([
        { address: '93.184.216.34', family: 4 },
        { address: '192.168.1.10', family: 4 },
      ])
      await expect(assertSafeUrl('http://example.com')).rejects.toThrow('resolves to private IP 192.168.1.10')
      expect(mockLookup).toHaveBeenCalledWith('example.com', { all: true })
    })
  })

  describe('ALLOW_PRIVATE_URLS', () => {
    it.each(['1', 'true'])('allows private IP literals when set to %s', async (value) => {
      vi.stubEnv('ALLOW_PRIVATE_URLS', value)
      await expect(assertSafeUrl('http://192.168.1.1')).resolves.toBeUndefined()
      await expect(assertSafeUrl('http://[::1]')).resolves.toBeUndefined()
    })

    it.each(['1', 'true'])('allows private hostnames when set to %s', async (value) => {
      vi.stubEnv('ALLOW_PRIVATE_URLS', value)
      await expect(assertSafeUrl('http://localhost')).resolves.toBeUndefined()
      await expect(assertSafeUrl('http://service.internal')).resolves.toBeUndefined()
    })

    it.each(['1', 'true'])('allows hostnames that resolve to private IPs when set to %s', async (value) => {
      vi.stubEnv('ALLOW_PRIVATE_URLS', value)
      mockLookup.mockResolvedValue([{ address: '192.168.20.143', family: 4 }])
      await expect(assertSafeUrl('http://rsshub.example')).resolves.toBeUndefined()
      expect(mockLookup).not.toHaveBeenCalled()
    })

    it('still blocks non-http protocols', async () => {
      vi.stubEnv('ALLOW_PRIVATE_URLS', '1')
      await expect(assertSafeUrl('file:///etc/passwd')).rejects.toThrow('disallowed protocol')
      await expect(assertSafeUrl('ftp://127.0.0.1')).rejects.toThrow('disallowed protocol')
    })

    it.each(['0', 'false', 'yes'])('keeps blocking private URLs when set to %s', async (value) => {
      vi.stubEnv('ALLOW_PRIVATE_URLS', value)
      await expect(assertSafeUrl('http://192.168.1.1')).rejects.toThrow('private IP')
      await expect(assertSafeUrl('http://localhost')).rejects.toThrow('private hostname')
    })
  })
})

// ---------------------------------------------------------------------------
// safeFetch
// ---------------------------------------------------------------------------
describe('safeFetch', () => {
  it('fetches a safe URL', async () => {
    mockFetch.mockResolvedValue(new Response('ok', { status: 200 }))
    const res = await safeFetch('http://example.com')
    expect(res.status).toBe(200)
  })

  it('rejects private URL without calling fetch', async () => {
    await expect(safeFetch('http://127.0.0.1')).rejects.toThrow('private IP')
    expect(mockFetch).not.toHaveBeenCalled()
  })

  it('fetches private URLs when ALLOW_PRIVATE_URLS is set', async () => {
    vi.stubEnv('ALLOW_PRIVATE_URLS', '1')
    mockFetch.mockResolvedValue(new Response('ok', { status: 200 }))
    const res = await safeFetch('http://127.0.0.1')
    expect(res.status).toBe(200)
    expect(mockFetch).toHaveBeenCalledWith(
      'http://127.0.0.1',
      expect.objectContaining({ redirect: 'manual' }),
    )
  })

  it('follows safe redirects', async () => {
    mockFetch
      .mockResolvedValueOnce(
        new Response(null, { status: 302, headers: { location: 'http://example.com/page' } }),
      )
      .mockResolvedValueOnce(new Response('final', { status: 200 }))

    const res = await safeFetch('http://example.com')
    expect(res.status).toBe(200)
    expect(mockFetch).toHaveBeenCalledTimes(2)
  })

  it('blocks redirect to private IP', async () => {
    mockFetch.mockResolvedValueOnce(
      new Response(null, { status: 301, headers: { location: 'http://127.0.0.1/admin' } }),
    )
    await expect(safeFetch('http://example.com')).rejects.toThrow('private IP')
    expect(mockFetch).toHaveBeenCalledTimes(1)
  })

  it('blocks redirect to private hostname', async () => {
    mockFetch.mockResolvedValueOnce(
      new Response(null, { status: 302, headers: { location: 'http://localhost/secret' } }),
    )
    await expect(safeFetch('http://example.com')).rejects.toThrow('private hostname')
  })

  it('throws on redirect without Location header', async () => {
    mockFetch.mockResolvedValueOnce(new Response(null, { status: 302 }))
    await expect(safeFetch('http://example.com')).rejects.toThrow('Redirect without Location')
  })

  it('throws after too many redirects', async () => {
    mockFetch.mockResolvedValue(
      new Response(null, { status: 302, headers: { location: 'http://example.com/loop' } }),
    )
    await expect(safeFetch('http://example.com')).rejects.toThrow('Too many redirects')
    expect(mockFetch).toHaveBeenCalledTimes(5)
  })

  it('passes init options through to fetch', async () => {
    mockFetch.mockResolvedValue(new Response('ok', { status: 200 }))
    const signal = AbortSignal.timeout(5000)
    await safeFetch('http://example.com', { headers: { 'X-Test': '1' }, signal })
    expect(mockFetch).toHaveBeenCalledWith(
      'http://example.com',
      expect.objectContaining({ headers: { 'X-Test': '1' }, signal, redirect: 'manual' }),
    )
  })

  it('passes through 304 Not Modified without treating it as a redirect', async () => {
    mockFetch.mockResolvedValueOnce(new Response(null, { status: 304 }))
    const res = await safeFetch('http://example.com')
    expect(res.status).toBe(304)
    expect(mockFetch).toHaveBeenCalledTimes(1)
  })

  it('passes through 300 Multiple Choices without treating it as a redirect', async () => {
    mockFetch.mockResolvedValueOnce(new Response('choices', { status: 300 }))
    const res = await safeFetch('http://example.com')
    expect(res.status).toBe(300)
    expect(mockFetch).toHaveBeenCalledTimes(1)
  })

  it('validates each hop in a redirect chain', async () => {
    mockFetch
      .mockResolvedValueOnce(
        new Response(null, { status: 302, headers: { location: 'http://hop2.com' } }),
      )
      .mockResolvedValueOnce(
        new Response(null, { status: 302, headers: { location: 'http://hop3.com' } }),
      )
      .mockResolvedValueOnce(new Response('done', { status: 200 }))

    const res = await safeFetch('http://hop1.com')
    expect(res.status).toBe(200)
    expect(mockLookup).toHaveBeenCalledTimes(3) // hop1, hop2, hop3
  })

  describe('credentials on redirects', () => {
    const credentials = { Authorization: 'Bearer t', cookie: 'a=b', 'Proxy-Authorization': 'Basic x' }
    const all = { ...credentials, 'X-Api-Key': 'k' }

    /** The headers of each request while following the locations in turn. */
    async function headersPerHop(start: string, locations: string[], headers: HeadersInit) {
      for (const location of locations) {
        mockFetch.mockResolvedValueOnce(new Response(null, { status: 307, headers: { location } }))
      }
      mockFetch.mockResolvedValueOnce(new Response('ok'))
      await safeFetch(start, { method: 'POST', body: 'b', headers })
      return mockFetch.mock.calls.map(([, init]) => [...new Headers(init.headers).keys()])
    }
    const everything = [...new Headers(all).keys()]

    it.each([
      ['an object', () => all],
      ['an array', () => Object.entries(all) as [string, string][]],
      ['Headers', () => new Headers(all)],
    ])('drops them for another origin, given %s', async (_name, make) => {
      const headers = make()
      const before = [...new Headers(headers)]
      const hops = await headersPerHop('https://a.example.com/', ['https://b.example.com/'], headers)
      expect(hops).toEqual([everything, ['x-api-key']])
      expect([...new Headers(headers)]).toEqual(before)
    })

    it.each([
      ['another port', 'https://a.example.com/', 'https://a.example.com:8443/'],
      ['a downgrade to http', 'https://a.example.com/', 'http://a.example.com/'],
      ['https on another port', 'http://a.example.com/', 'https://a.example.com:8443/'],
      ['https from another port', 'http://a.example.com:8080/', 'https://a.example.com/'],
      ['https on another host', 'http://a.example.com/', 'https://b.example.com/'],
    ])('drops them for %s', async (_name, from, to) => {
      expect(await headersPerHop(from, [to], all)).toEqual([everything, ['x-api-key']])
    })

    it('does not add them again on the way back', async () => {
      const hops = await headersPerHop('https://a.example.com/', ['https://b.example.com/', 'https://a.example.com/'], all)
      expect(hops).toEqual([everything, ['x-api-key'], ['x-api-key']])
    })

    it.each([
      ['the same origin', 'https://a.example.com/', '/next'],
      ['the same host upgraded to https', 'http://a.example.com/', 'https://a.example.com/'],
    ])('keeps them for %s', async (_name, from, to) => {
      expect(await headersPerHop(from, [to], all)).toEqual([everything, everything])
    })

    it.each([301, 302, 303])('sends the method and body again on a %s', async (status) => {
      mockFetch
        .mockResolvedValueOnce(new Response(null, { status, headers: { location: 'https://b.example.com/' } }))
        .mockResolvedValueOnce(new Response('ok'))
      const body = new FormData()
      await safeFetch('https://a.example.com/', { method: 'POST', body, headers: all })
      expect(mockFetch.mock.calls[1][1]).toMatchObject({ method: 'POST', body })
    })
  })
})
