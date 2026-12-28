import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import { SWRConfig } from 'swr'

vi.mock('../../lib/fetcher', async () => ({
  ...await vi.importActual<typeof import('../../lib/fetcher')>('../../lib/fetcher'),
  fetcher: vi.fn(() => Promise.reject(new TypeError('Failed to fetch'))),
}))

import { ArticleRawPage } from './article-raw-page'

afterEach(() => { vi.unstubAllGlobals() })

describe('ArticleRawPage', () => {
  it('shows the saved article when the server cannot be reached', async () => {
    vi.stubGlobal('caches', { match: async () => new Response(JSON.stringify({ id: 1, full_text: '# Saved body' })) })
    render(<SWRConfig value={{ provider: () => new Map(), shouldRetryOnError: false }}><ArticleRawPage articleUrl="https://example.com/a" /></SWRConfig>)
    expect(await screen.findByText('# Saved body')).toBeTruthy()
  })
})
