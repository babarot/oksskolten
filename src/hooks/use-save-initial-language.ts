import { useEffect, useState } from 'react'
import useSWR from 'swr'
import { apiPatch, fetcher } from '../lib/fetcher'
import { localeFromUrl, resolveLocale } from '../lib/i18n'

interface Profile { language: string | null }

/**
 * Saves the language of this page on the server when it has none, so that translations, summaries and
 * chat use the language the user reads the app in. The server keeps the first one it gets and returns
 * it, and a device that has not kept a locale of its own switches to it.
 *
 * A page opened with ?lang= saves nothing: its language was chosen by whoever made the link.
 */
export function useSaveInitialLanguage() {
  // ?lang= goes away on the first navigation, so it is read once
  const [openedInLinkedLanguage] = useState(() => localeFromUrl() !== null)
  const { data: profile, mutate } = useSWR<Profile>('/api/settings/profile', fetcher)

  useEffect(() => {
    if (openedInLinkedLanguage || profile?.language !== null) return
    apiPatch('/api/settings/profile', { initial_language: resolveLocale() })
      .then((saved: Profile) => mutate(current => current && { ...current, ...saved }, { revalidate: false }))
      .catch(() => {}) // tried again on the next page load
  }, [openedInLinkedLanguage, profile, mutate])
}
