/**
 * Decides whether an extracted Markdown body already shows the authors that
 * the page names in its `citation_author` meta tags.
 *
 * A byline is recognized by where it is and how it starts, not by the names
 * alone: the same names also appear in references, citation boxes and
 * acknowledgements, and a reader who finds them only there still does not know
 * who wrote the article.
 */

import { ABSTRACT_START } from '../lib/cleaner/boilerplate-text.js'

/** A line with this many words besides the authors' names is body text. */
const PROSE_WORDS = 40

/** Words allowed before the first name of a byline ("Written by", "Author(s):"). */
const MAX_LEAD_WORDS = 4

const AUTHORS_LABEL = /^[\s>#*_|-]*authors?(?:\(s\))?[\s*_]*:/i
const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u

interface AuthorName {
  given: string[]
  family: string[]
}

interface NameMatch {
  start: number
  end: number
}

/** Lowercase words without accents. CJK text has no spaces, so each character is a word. */
function toWords(text: string): string[] {
  const plain = text.normalize('NFKD').replace(/\p{M}/gu, '').normalize('NFC').toLowerCase()
  return (plain.match(/\p{L}+/gu) ?? []).flatMap(word => (CJK.test(word) ? [...word] : [word]))
}

function visibleText(line: string): string {
  return line
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    // The spaces keep a link's text apart from a name that follows it directly.
    .replace(/\[([^\]]*)\]\([^)]*\)/g, ' $1 ')
    .replace(/<[^>]*>/g, ' ')
}

/** Takes the raw meta value, whose comma tells the family name from the given one. */
function parseName(raw: string): AuthorName {
  const [family, given] = raw.split(',')
  if (given?.trim()) return { family: toWords(family), given: toWords(given) }
  const words = toWords(raw)
  return { family: words.slice(-1), given: words.slice(0, -1) }
}

function wordsAt(words: string[], start: number, expected: string[]): boolean {
  return expected.every((word, i) => {
    const actual = words[start + i]
    // An affiliation mark ("Halder<sup>a</sup>") is glued to the end of a name.
    return actual === word || (i === expected.length - 1 && actual?.slice(0, -1) === word)
  })
}

/** "Patrick" also matches "P" and "PJ", in either direction. */
function sameGivenName(a: string, b: string | undefined): boolean {
  if (!b) return false
  return a === b || (a[0] === b[0] && Math.min(a.length, b.length) <= 2)
}

function findName(words: string[], { given, family }: AuthorName): NameMatch | null {
  if (family.length === 0) return null
  for (let i = 0; i + family.length <= words.length; i++) {
    if (!wordsAt(words, i, family)) continue
    const end = i + family.length
    if (given.length === 0) return { start: i, end }
    // Look past middle names, which either side may leave out.
    for (let back = 1; back <= given.length + 1; back++) {
      if (sameGivenName(given[0], words[i - back])) return { start: i - back, end }
    }
    if (sameGivenName(given[0], words[end])) return { start: i, end: end + 1 }
  }
  return null
}

export function hasByline(markdown: string, citationAuthors: string[]): boolean {
  const authors = citationAuthors.map(parseName)
  const seen = new Set<number>()
  let beforeBody = true

  for (const line of markdown.split('\n')) {
    const labeled = AUTHORS_LABEL.test(line)
    if (ABSTRACT_START.test(line)) beforeBody = false
    if (!beforeBody && !labeled) continue

    const words = toWords(visibleText(line))
    const matches = authors.map(author => findName(words, author))
    const found = matches.filter(match => match !== null)
    if (labeled && found.length > 0) return true
    if (!beforeBody) continue

    if (found.some(match => match.start <= MAX_LEAD_WORDS)) {
      matches.forEach((match, i) => {
        if (match) seen.add(i)
      })
      // Most, not all: one name lost in extraction must not repeat all the
      // others, while "First Author et al." still needs the full line.
      if (seen.size > authors.length / 2) return true
    } else if (words.length >= PROSE_WORDS) {
      beforeBody = false
    }
  }
  return false
}
