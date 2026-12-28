import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { LocaleContext } from '../../lib/i18n'
import { reDetectFeed } from '../../lib/re-detect-feed'
import { FeedErrorBanner } from './feed-error-banner'

vi.mock('../../lib/re-detect-feed', () => ({ reDetectFeed: vi.fn() }))

describe('FeedErrorBanner re-detect', () => {
  const callbacks = {
    onMutate: vi.fn(async () => {}),
    onFetch: vi.fn(async () => {}),
    onNotDetected: vi.fn(),
  }

  beforeEach(() => vi.clearAllMocks())

  function reDetect() {
    render(
      <LocaleContext.Provider value={{ locale: 'en', setLocale: vi.fn() }}>
        <FeedErrorBanner lastError="Could not parse RSS/Atom feed" feedId={6} {...callbacks} />
      </LocaleContext.Provider>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Re-detect RSS' }))
  }

  it('reports that nothing was detected, and still fetches from the saved URL', async () => {
    vi.mocked(reDetectFeed).mockResolvedValue('not-found')
    reDetect()

    await waitFor(() => expect(callbacks.onFetch).toHaveBeenCalledOnce())
    expect(callbacks.onNotDetected).toHaveBeenCalledOnce()
  })

  it('reports nothing of its own when a feed was detected', async () => {
    vi.mocked(reDetectFeed).mockResolvedValue('found')
    reDetect()

    await waitFor(() => expect(callbacks.onFetch).toHaveBeenCalledOnce())
    expect(callbacks.onNotDetected).not.toHaveBeenCalled()
  })
})
