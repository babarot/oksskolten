import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { setupTestDb } from '../__tests__/helpers/testDb.js'
import { buildApp } from '../__tests__/helpers/buildApp.js'
import { upsertSetting } from '../db.js'
import type { FastifyInstance } from 'fastify'

// The real ssrf.ts runs here; only the network is faked.

const UPLOAD = 'https://upload.example.com/api'
const HEALTH = 'https://upload.example.com/health'
const PRIVATE = 'http://192.168.1.10/'

const mockFetch = vi.fn()
let app: FastifyInstance

const post = (path: string) => app.inject({ method: 'POST', url: `/api/settings/image-storage/${path}` })
const redirectTo = (location: string) => new Response(null, { status: 307, headers: { location } })

beforeEach(async () => {
  setupTestDb()
  app = await buildApp()
  upsertSetting('images.storage', 'remote')
  upsertSetting('images.upload_url', UPLOAD)
  upsertSetting('images.upload_resp_path', 'data.url')
  upsertSetting('images.healthcheck_url', HEALTH)
  vi.stubEnv('ALLOW_PRIVATE_URLS', '')
  mockFetch.mockReset()
  vi.stubGlobal('fetch', mockFetch)
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe.each([
  ['test', UPLOAD, 400],
  ['healthcheck', HEALTH, 502],
])('POST /api/settings/image-storage/%s', (path, url, failure) => {
  it('refuses a redirect to a private URL', async () => {
    mockFetch.mockResolvedValueOnce(redirectTo(PRIVATE))
    const res = await post(path)
    expect(res.statusCode).toBe(failure)
    expect(res.json().error).toContain('Blocked URL: private IP')
    expect(mockFetch.mock.calls.map(([target, init]) => [target, init.redirect])).toEqual([[url, 'manual']])
  })

  it('follows a redirect to a public URL', async () => {
    mockFetch
      .mockResolvedValueOnce(redirectTo('https://cdn.example.com/'))
      .mockResolvedValueOnce(Response.json({ data: { url: 'https://cdn.example.com/test.png' } }))
    const res = await post(path)
    expect(res.statusCode).toBe(200)
    expect(res.json().success).toBe(true)
    expect(mockFetch).toHaveBeenCalledTimes(2)
  })

  it('reaches a private URL when ALLOW_PRIVATE_URLS is set', async () => {
    vi.stubEnv('ALLOW_PRIVATE_URLS', '1')
    mockFetch
      .mockResolvedValueOnce(redirectTo(PRIVATE))
      .mockResolvedValueOnce(Response.json({ data: { url: `${PRIVATE}test.png` } }))
    expect((await post(path)).statusCode).toBe(200)
  })
})
