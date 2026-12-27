import { useCallback, useLayoutEffect, useRef, type RefObject } from 'react'

function findScroller(element: HTMLElement): Element | null {
  for (let el = element.parentElement; el && el !== document.body; el = el.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(el).overflowY)) return el
  }
  return document.scrollingElement
}

/**
 * Keep the article being looked at where it is on the screen while articles are
 * added above it. Browsers with scroll anchoring do this by themselves, but
 * Safari has none.
 *
 * Call the returned function right before the change. `articles` is what the
 * list renders: the position is corrected when it changes, before paint.
 */
export function useKeepScrollPosition(listRef: RefObject<HTMLElement | null>, articles: unknown): () => void {
  const anchor = useRef<{ element: HTMLElement; top: number; scroller: Element } | null>(null)

  useLayoutEffect(() => {
    if (!anchor.current) return
    const { element, top, scroller } = anchor.current
    anchor.current = null
    const moved = element.getBoundingClientRect().top - top
    if (element.isConnected && moved !== 0) scroller.scrollTop += moved
  }, [articles])

  return useCallback(() => {
    const list = listRef.current
    const scroller = list && findScroller(list)
    // At the top there is nothing to keep: new articles are to appear there
    if (!scroller || scroller.scrollTop <= 0) return

    const viewTop = document.querySelector('[data-header]')?.getBoundingClientRect().bottom ?? 0
    const rows = [...list.querySelectorAll<HTMLElement>('[data-article-id]')]
    const isVisible = (el: HTMLElement) => {
      const { top, bottom } = el.getBoundingClientRect()
      return bottom > viewTop && top < window.innerHeight
    }
    const element = rows.find(el => el.getAttribute('aria-selected') === 'true' && isVisible(el)) ?? rows.find(isVisible)
    if (element) anchor.current = { element, top: element.getBoundingClientRect().top, scroller }
  }, [listRef])
}
