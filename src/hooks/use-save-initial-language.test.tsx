import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor, act } from '@testing-library/react'
import { SWRConfig } from 'swr'
import useSWR from 'swr'
import { AuthGate } from '../components/auth/auth-gate'

const { mockFetcher, mockApiPatch } = vi.hoisted(() => ({ mockFetcher: vi.fn(), mockApiPatch: vi.fn() }))

vi.mock('../lib/fetcher', async () => ({
  ...await vi.importActual<typeof import('../lib/fetcher')>('../lib/fetcher'),
  fetcher: mockFetcher,
  apiPatch: mockApiPatch,
}))
vi.mock('../pages/login-page', () => ({ LoginPage: () => <p>Login</p> }))

import { useSaveInitialLanguage } from './use-save-initial-language'

function Page() {
  useSaveInitialLanguage()
  const { data } = useSWR<{ email: string; language: string | null }>('/api/settings/profile', mockFetcher)
  return <p>{data ? `${data.email}:${data.language}` : 'loading'}</p>
}

const show = (children = <Page />) => render(<SWRConfig value={{ provider: () => new Map() }}>{children}</SWRConfig>)
const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 20)) })

beforeEach(() => {
  localStorage.clear()
  mockFetcher.mockReset()
  mockFetcher.mockResolvedValue({ account_name: 'a', email: 'mail', language: null })
  mockApiPatch.mockReset()
  mockApiPatch.mockImplementation(async (_url: string, body: { initial_language: string }) => ({ account_name: 'a', language: body.initial_language }))
})

afterEach(() => {
  vi.restoreAllMocks()
  window.history.replaceState({}, '', '/')
})

describe('useSaveInitialLanguage', () => {
  it('saves the language of the page when the server has none', async () => {
    localStorage.setItem('locale', 'ja')
    show()
    await screen.findByText('mail:ja')
    expect(mockApiPatch.mock.calls).toEqual([['/api/settings/profile', { initial_language: 'ja' }]])
  })

  it('takes the language that another tab or device saved first', async () => {
    localStorage.setItem('locale', 'ja')
    mockApiPatch.mockResolvedValue({ account_name: 'a', language: 'zh' })
    show()
    await screen.findByText('mail:zh')
    expect(mockApiPatch).toHaveBeenCalledTimes(1)
  })

  it('saves nothing when the server has a language, as the demo always does', async () => {
    mockFetcher.mockResolvedValue({ account_name: 'a', email: 'mail', language: 'en' })
    localStorage.setItem('locale', 'ja')
    show()
    await screen.findByText('mail:en')
    await settle()
    expect(mockApiPatch).not.toHaveBeenCalled()
  })

  it('saves nothing on a page opened with ?lang=, even after the parameter is gone', async () => {
    window.history.replaceState({}, '', '/?lang=zh')
    const { rerender } = show()
    window.history.replaceState({}, '', '/inbox')
    rerender(<SWRConfig value={{ provider: () => new Map() }}><Page /></SWRConfig>)
    await screen.findByText('mail:null')
    await settle()
    expect(mockApiPatch).not.toHaveBeenCalled()
  })

  it('saves nothing before the user signs in', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}', { status: 401 }))
    show(<AuthGate><Page /></AuthGate>)
    await screen.findByText('Login')
    await settle()
    expect(mockFetcher).not.toHaveBeenCalled()
    expect(mockApiPatch).not.toHaveBeenCalled()
  })

  it('does not try again and again when saving fails', async () => {
    mockApiPatch.mockRejectedValue(new Error('offline'))
    show()
    await waitFor(() => expect(mockApiPatch).toHaveBeenCalledTimes(1))
    await settle()
    expect(mockApiPatch).toHaveBeenCalledTimes(1)
  })
})
