import { getSetting } from '../db.js'
import { resolveTranslateTargetLang } from '../../shared/lang.js'

/**
 * The language articles are translated into. Whatever makes, saves or looks up a translation must use
 * this one: the article page hides a translation whose translated_lang is not this language.
 * Read it once per translation and pass it on, since the setting can change while the translation is made.
 */
export function getTranslateTargetLang(): string {
  return resolveTranslateTargetLang(getSetting('translate.target_lang'), getSetting('general.language'))
}
