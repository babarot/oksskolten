import { useI18n, type Locale } from '../../../lib/i18n'
import { useSWRConfig } from 'swr'
import { apiPatch } from '../../../lib/fetcher'
import { RadioGroup } from '@/components/ui/radio-group'

export function LanguageSection() {
  const { t, locale, setLocale } = useI18n()
  const { mutate } = useSWRConfig()

  async function saveLanguage(language: Locale) {
    const saved = await apiPatch('/api/settings/profile', { language }) as { language: string | null }
    // The translation language follows this one when it is automatic
    await mutate('/api/settings/profile', (current?: object) => current && { ...current, ...saved }, { revalidate: false })
  }

  return (
    <section>
      <h2 className="text-base font-semibold text-text mb-4">{t('settings.language')}</h2>

      <div>
        <p className="text-xs text-muted mb-3">{t('settings.languageDesc')}</p>
        <RadioGroup
          name="language"
          options={[
            { value: 'ja' as Locale, label: t('settings.languageJa') },
            { value: 'en' as Locale, label: t('settings.languageEn') },
            { value: 'zh' as Locale, label: t('settings.languageZh') },
          ]}
          value={locale}
          onChange={(val) => {
            setLocale(val as Locale)
            saveLanguage(val as Locale).catch(() => {})
          }}
        />
      </div>
    </section>
  )
}
