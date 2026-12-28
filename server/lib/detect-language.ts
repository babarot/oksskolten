/** Local detection from the first 1000 characters; no API call. */
export function detectLanguage(fullText: string): string {
  const sample = fullText.slice(0, 1000)
  const cjkCount = (sample.match(/[\u3040-\u309F\u30A0-\u30FF\u4E00-\u9FFF]/g) || []).length
  if (cjkCount / sample.length > 0.1) {
    // Chinese (simplified or traditional) has no kana apart from quoted words. The middle dot (U+30FB)
    // is left out of kana, since Chinese text can use it too, such as between the parts of a name.
    const kanaCount = (sample.match(/[\u3040-\u309F\u30A0-\u30FA\u30FC-\u30FF]/g) || []).length
    const hanCount = (sample.match(/[\u4E00-\u9FFF]/g) || []).length
    return kanaCount / (kanaCount + hanCount) < 0.1 ? 'zh' : 'ja'
  }
  // Cyrillic-dominant text is Russian, so it is not offered a translation into Russian.
  const cyrCount = (sample.match(/[\u0400-\u04FF]/g) || []).length
  return cyrCount / sample.length > 0.3 ? 'ru' : 'en'
}
