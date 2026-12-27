import { useCallback, useEffect, useRef, useState } from 'react'
import useSWR from 'swr'
import { fetcher } from '../lib/fetcher'
import { useI18n } from '../lib/i18n'
import { resolveTranslateTargetLang } from '../../shared/lang'

/**
 * The language the server translates articles into. It comes from the settings on the server, not from
 * the UI language of this device: there is one stored translation per article, shared by all devices.
 *
 * The values are read from the SWR cache and not from useSettings, whose state keeps the old target
 * language when another device resets it.
 */
export function useTranslateTargetLang() {
  const { locale } = useI18n()
  const { data: prefs, mutate: mutatePrefs } = useSWR<{ 'translate.target_lang'?: string | null }>('/api/settings/preferences', fetcher)
  const { data: profile, mutate: mutateProfile } = useSWR<{ language?: string | null }>('/api/settings/profile', fetcher)
  const settingsLang = prefs && profile
    ? resolveTranslateTargetLang(prefs['translate.target_lang'], profile.language)
    : null

  // A translation started before the settings arrive can end after them
  const settingsLangRef = useRef(settingsLang)
  settingsLangRef.current = settingsLang

  // What the server said when it translated. It wins over the settings known at that time, and gives
  // way as soon as they change; when fetching them again fails or returns old ones, it stays in use.
  const [reported, setReported] = useState<{ lang: string; knownLang: string | null } | null>(null)
  const targetLang = reported && reported.knownLang === settingsLang
    ? reported.lang
    : settingsLang ?? locale // the UI language is a guess until the settings arrive

  // Dropped then, so that it does not come back when the settings return to the earlier language
  useEffect(() => {
    setReported(current => current?.knownLang === settingsLang ? current : null)
  }, [settingsLang])

  /** Call with the language of a translation the server just made */
  const reportTranslatedLang = useCallback((lang: string) => {
    const knownLang = settingsLangRef.current
    setReported({ lang, knownLang })
    if (knownLang === null || knownLang === lang) return
    // The settings were changed elsewhere
    void mutatePrefs()
    void mutateProfile()
  }, [mutatePrefs, mutateProfile])

  return { targetLang, reportTranslatedLang }
}
