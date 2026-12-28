import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor, act } from '@testing-library/react'

vi.mock('./pages/login-page', () => ({ LoginPage: () => <p>Login</p> }))

import App from './app'

let requests: Array<{ url: string; method: string; body: unknown }>
let signedIn: boolean

beforeEach(() => {
  localStorage.clear()
  window.history.replaceState({}, '', '/inbox')
  window.matchMedia = vi.fn().mockReturnValue({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })
  vi.stubGlobal('IntersectionObserver', class { observe() {} unobserve() {} disconnect() {} })
  requests = []
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = String(input)
    requests.push({ url, method: init?.method ?? 'GET', body: init?.body })
    if (!signedIn) return new Response('{}', { status: 401 })
    const data = url === '/api/settings/profile' ? { account_name: 'a', email: 'mail', language: null }
      : { email: 'mail', feeds: [], categories: [], articles: [], total: 0, has_more: false }
    return new Response(JSON.stringify(data), { headers: { 'Content-Type': 'application/json' } })
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const saves = () => requests.filter(r => r.url === '/api/settings/profile' && r.method === 'PATCH')

describe('App saves the initial language', () => {
  it('not before the user signs in', async () => {
    signedIn = false
    render(<App />)
    await screen.findByText('Login')
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)) })
    expect(requests.map(r => r.url)).toEqual(['/api/me'])
  })

  it('once signed in', async () => {
    signedIn = true
    render(<App />)
    await waitFor(() => expect(saves()).toHaveLength(1))
    expect(saves()[0].body).toBe(JSON.stringify({ initial_language: 'en' }))
  })
})
