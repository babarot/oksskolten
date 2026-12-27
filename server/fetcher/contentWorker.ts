import { JSDOM, VirtualConsole } from 'jsdom'
import { Readability } from '@mozilla/readability'
import TurndownService from 'turndown'
import pino from 'pino'
import { preClean, postClean } from '../lib/cleaner/index.js'
import { findBestContentBlock } from '../lib/cleaner/content-scorer.js'
import type { CleanerConfig } from '../lib/cleaner/selectors.js'
import { markdownToExcerpt } from './markdown-utils.js'
import { hasByline } from './citation-authors.js'

const isDev = process.env.NODE_ENV === 'development'
const logger = pino({
  level: process.env.LOG_LEVEL || 'info',
  ...(isDev
    ? { transport: { target: 'pino-pretty', options: { translateTime: 'SYS:HH:MM:ss', ignore: 'pid,hostname' } } }
    : {}),
}).child({ worker: 'contentWorker' })

function createVirtualConsole(articleUrl: string): VirtualConsole {
  const vc = new VirtualConsole()
  vc.on('error', (msg: string) => {
    logger.debug({ articleUrl }, msg)
  })
  return vc
}

const turndown = new TurndownService({ headingStyle: 'atx', codeBlockStyle: 'fenced' })
turndown.keep(['table', 'thead', 'tbody', 'tr', 'th', 'td'])

// Handle bare <pre> elements (without <code> child) as fenced code blocks.
// Many blogs (e.g. Hatena Blog) use <pre class="code lang-sh"> with syntax
// highlighting <span> elements but no wrapping <code> tag.
turndown.addRule('barePreBlock', {
  filter(node) {
    return (
      node.nodeName === 'PRE' &&
      !node.querySelector('code')
    )
  },
  replacement(_content, node) {
    const el = node as HTMLElement
    const lang = el.getAttribute('data-lang') || ''
    const text = el.textContent || ''
    return `\n\n\`\`\`${lang}\n${text.replace(/\n+$/, '')}\n\`\`\`\n\n`
  },
})

/**
 * Highwire citation tags carry "Surname, Given", while the page itself and
 * arXiv's API show names in display order. Flip on a single comma so every
 * author line in the DB has one shape and names can be matched directly.
 * Anything else (no comma, or a suffix like "Halder, Patrick, Jr.") is left
 * alone rather than guessed at.
 */
export function citationNameToDisplay(name: string): string {
  const parts = name.split(',')
  if (parts.length !== 2) return name.trim()
  const [family, given] = parts.map(p => p.trim())
  return family && given ? `${given} ${family}` : name.trim()
}

export interface ParseHtmlInput {
  html: string
  articleUrl: string
  cleanerConfig?: CleanerConfig
}

export interface ParseHtmlResult {
  fullText: string
  /** `fullText` without the added Authors line: what was extracted, for judging whether it is enough. */
  bodyText: string
  ogImage: string | null
  excerpt: string | null
  title: string | null
}

export function parseHtml(input: ParseHtmlInput): ParseHtmlResult {
  const { html, articleUrl, cleanerConfig } = input

  // Extract og:image and og:title before any DOM mutation
  const vc = createVirtualConsole(articleUrl)
  const metaDom = new JSDOM(html, { url: articleUrl, virtualConsole: vc })
  const metaDoc = metaDom.window.document
  const ogImageRaw = metaDoc
    .querySelector('meta[property="og:image"]')
    ?.getAttribute('content') || null
  const ogImage = ogImageRaw ? new URL(ogImageRaw, articleUrl).toString() : null
  const ogTitle = metaDoc
    .querySelector('meta[property="og:title"]')
    ?.getAttribute('content')?.trim() || null
  const htmlTitle = metaDoc.querySelector('title')?.textContent?.trim() || null

  // Highwire Press citation tags (arXiv, bioRxiv, ACM, IEEE, Springer, most
  // journals) in canonical "Surname, Given" form. Read here, before any DOM
  // mutation, because Readability drops author blocks: on an arXiv abs page
  // `div.authors` is almost entirely <a> elements, so it loses to link-density
  // scoring whenever it falls outside the winning candidate. Used below as a
  // fallback when the extracted body does not show the authors.
  const citationAuthors = Array.from(metaDoc.querySelectorAll('meta[name="citation_author"]'))
    .map(m => m.getAttribute('content')?.trim())
    .filter((v): v is string => !!v)

  // Phase 1: pre-clean (safe element removal before Readability)
  const domForCleaning = new JSDOM(html, { url: articleUrl, virtualConsole: vc })
  try {
    preClean(domForCleaning.window.document, cleanerConfig)
  } catch {
    // Fail-open: continue with original HTML if pre-clean fails
  }

  // Phase 2: Readability extraction (uses pre-cleaned HTML)
  const domForReadability = new JSDOM(domForCleaning.serialize(), { url: articleUrl, virtualConsole: vc })
  let article = new Readability(domForReadability.window.document).parse()

  let contentHtml = article?.content || null
  let readabilityTextLen = (article?.textContent || '').replace(/\s+/g, ' ').trim().length

  // Validate Readability result against enhanced content-block scoring.
  const bestBlock = findBestContentBlock(domForCleaning.window.document)
  if (bestBlock && bestBlock.pRatio > 0.3) {
    const bestTextLen = bestBlock.el.textContent?.replace(/\s+/g, ' ').trim().length || 0
    if (bestTextLen > readabilityTextLen * 2) {
      contentHtml = bestBlock.el.innerHTML
    }
  }

  if (!contentHtml) throw new Error('Readability: could not extract article')

  // Phase 3: post-clean (selector removal + scoring + HTML normalization)
  const contentDom = new JSDOM(contentHtml, { url: articleUrl, virtualConsole: vc })
  const contentDoc = contentDom.window.document
  try {
    postClean(contentDoc, cleanerConfig)
  } catch {
    // Fail-open: continue with Readability output if post-clean fails
  }

  // Simplify <picture> elements to plain <img> before Turndown conversion.
  for (const pic of contentDoc.querySelectorAll('picture')) {
    const img = pic.querySelector('img')
    if (img) {
      let src = img.getAttribute('src')
      if (!src) {
        const srcset = img.getAttribute('srcset')
        if (srcset) src = srcset.split(',')[0].trim().split(/\s+/)[0]
      }
      if (src) img.setAttribute('src', new URL(src, articleUrl).toString())
      img.removeAttribute('srcset')
      pic.replaceWith(img)
    } else {
      const source = pic.querySelector('source')
      const srcset = source?.getAttribute('srcset')
      if (srcset) {
        const firstUrl = srcset.split(',')[0].trim().split(/\s+/)[0]
        const newImg = contentDoc.createElement('img')
        newImg.setAttribute('src', new URL(firstUrl, articleUrl).toString())
        pic.replaceWith(newImg)
      } else {
        pic.remove()
      }
    }
  }

  let fullText = turndown.turndown(contentDoc.body.innerHTML)
  fullText = fullText.replace(
    /\[\s*\n+\s*(!\[[^\]]*\]\([^)]*\))\s*\n+\s*\]\s*\(([^)]*)\)/g,
    (_m, img, url) => `[${img}](${url})`,
  )
  fullText = fullText.replace(
    /\[([^\]]*(?:\n[^\]]*)+)\]\(([^)]+)\)/g,
    (_m, text, url) => `[${text.replace(/\s*\n\s*/g, ' ').trim()}](${url})`,
  )
  // Excerpt is computed from the body alone — the author line below is
  // metadata, and prepending it would push the abstract out of the preview.
  const bodyText = fullText
  const excerpt = markdownToExcerpt(bodyText)

  // "; " rather than ", " so a name that kept its own comma (an unflipped
  // suffix form) can't be mistaken for two authors.
  if (citationAuthors.length > 0 && !hasByline(fullText, citationAuthors)) {
    fullText = `Authors: ${citationAuthors.map(citationNameToDisplay).join('; ')}\n\n${fullText}`
  }

  const title = article?.title || ogTitle || htmlTitle
  return { fullText, bodyText, ogImage, excerpt, title }
}

// piscina default export: receives serializable input, returns serializable output
export default function (input: ParseHtmlInput): ParseHtmlResult {
  return parseHtml(input)
}
