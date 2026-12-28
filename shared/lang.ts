/**
 * Locale code → English language name mapping.
 * Used in AI prompts to specify the target language dynamically.
 */
const LANGUAGE_NAMES: Record<string, string> = {
  en: 'English',
  ja: 'Japanese',
  zh: 'Chinese',
  ko: 'Korean',
  fr: 'French',
  de: 'German',
  es: 'Spanish',
  pt: 'Portuguese',
  it: 'Italian',
  ru: 'Russian',
}

/** Default locale when no user preference is set. */
export const DEFAULT_LANGUAGE = 'en'

/**
 * The language articles are translated into, from the `translate.target_lang` and `general.language`
 * settings. The server and the article page must both use this one, or the page hides translations
 * that the server just made.
 */
export function resolveTranslateTargetLang(targetLang: string | null | undefined, language: string | null | undefined): string {
  return targetLang || language || DEFAULT_LANGUAGE
}

/**
 * Resolve the English language name for a locale code.
 * Falls back to the code itself if not in the map (e.g. 'ar' → 'ar').
 */
export function languageName(locale: string): string {
  return LANGUAGE_NAMES[locale] ?? locale
}
