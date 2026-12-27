import { getSetting } from '../db.js'
import { DEFAULT_LANGUAGE } from '../../shared/lang.js'

/**
 * The language articles are translated into. Whatever makes, saves or looks up a translation must use
 * this one: the article page hides a translation whose translated_lang is not this language.
 */
export function getTranslateTargetLang(): string {
  return getSetting('translate.target_lang') || getSetting('general.language') || DEFAULT_LANGUAGE
}
