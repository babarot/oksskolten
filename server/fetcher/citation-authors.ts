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
    .replace(/https?:\/\/\S+/g, ' ')
}

/** Takes the raw meta value, whose comma tells the family name from the given one. */
function parseName(raw: string): AuthorName {
  const [family, given] = raw.split(',').map(part => part.trim())
  // "Halder, PJ" gives initials, not a name.
  if (given) return { family: toWords(family), given: /^[A-Z]{2,3}$/.test(given) ? toWords([...given].join(' ')) : toWords(given) }
  const words = toWords(raw)
  return { family: words.slice(-1), given: words.slice(0, -1) }
}

/** "Patrick John" also matches "P" and "PJ", and "P" matches "Patrick". */
function isGivenName(word: string | undefined, given: string[]): boolean {
  if (!word) return false
  const [first] = given
  return word === first
    || word === first[0]
    || word === given.map(name => name[0]).join('')
    || (first.length === 1 && word[0] === first)
}

/** Index of the word where the name starts, or null when it is not there. */
function findName(words: string[], { given, family }: AuthorName): number | null {
  if (family.length === 0) return null
  const last = family.length - 1
  for (let i = 0; i + last < words.length; i++) {
    if (!family.slice(0, last).every((word, k) => words[i + k] === word)) continue
    const exact = words[i + last] === family[last]
    // An affiliation mark ("Halder<sup>a</sup>") is glued to the end of a name.
    if (!exact && words[i + last].slice(0, -1) !== family[last]) continue
    if (given.length === 0) {
      if (exact) return i
      continue
    }
    // With a mark, a short name looks like a common word ("Ma" and "may"), so
    // an initial is not enough to tell them apart.
    const needsFullGiven = !exact && family[last].length < 4
    const matches = (word: string | undefined) => (needsFullGiven ? word === given[0] : isGivenName(word, given))
    // Look past middle names, which either side may leave out.
    for (let back = 1; back <= given.length + 1; back++) {
      if (matches(words[i - back])) return i - back
    }
    if (matches(words[i + family.length])) return i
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
    const starts = authors.map(author => findName(words, author))
    const found = starts.filter(start => start !== null)
    if (labeled && found.length > 0) return true
    if (!beforeBody) continue

    if (found.some(start => start <= MAX_LEAD_WORDS)) {
      starts.forEach((start, i) => {
        if (start !== null) seen.add(i)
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
