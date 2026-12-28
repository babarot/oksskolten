# ADR-011: A list continues after its last article, not at an offset

## Status

Accepted

## Context

Article lists are loaded page by page while the user reads them. An offset counts from the start of the list as it is on the server now, and reading changes that list: an article that is read leaves the unread list. The next page then starts too far down, by as many articles as were read, and the unread articles in between are never shown. In an inbox of 100 unread articles, scrolling to the end with auto-mark-read skipped 38 of them, and the list still said that everything was read.

The client cannot correct the offset. It does not know what was read on another device, and it reports what was read on this one in batches, so its count and the server's differ for a while.

## Decision

- Lists ordered by date continue from a cursor: the place of the last article of the page before. What happens to the articles before it, or to that article itself, does not move the place.
- The cursor holds both the date and the id of the article. The id alone would lose the place when the article is deleted.
- The order of these lists is total: articles with the same date are ordered by id, and those without a date come last. A cursor needs an order that is the same on every request.
- The cursor is opaque to clients. They pass back what the server gave them, and its content may change.
- A cursor the server cannot use, malformed or for a list in another order, is an error. Ignoring it would return the first page again and again.
- The counts in a response describe the whole list, not the part after the cursor.
- `offset` stays in the API, since other clients use it.
- The demo's API pages in the same way.

Tests of the [API](../../server/routes/articles.test.ts), the [list](../../src/components/article/article-list-after-fetch.test.tsx) and the [demo](../../src/lib/demo/mock-api.test.ts) cover these rules.

## Alternatives

- Use the number of loaded articles that are still unread as the offset. It is wrong for articles read on another device and for those not reported yet, as described above.
- Have the server also return the articles read since the list was opened, so that offsets stay the same. It compares the clocks of two machines, and articles that are deleted or added still shift the offsets.
- Load the list from the start each time and add what is missing. The deeper the user reads, the more is loaded for every page.
- Use the cursor for unread lists only. Bookmarks lose articles in the same way when one is taken back, and the other lists would need a second way of paging for nothing.

## Consequences

- The key a page is cached under depends on the page before it. Code that writes to the cached pages has to follow them from the first one, and must not change where a page says the next one starts.
- Adding articles to a list no longer makes the pages after it overlap by as many, as ADR-007 describes for offsets. A page can still repeat an article, so the list still has to drop repeated ones.
- A list with another order, such as likes or history, still uses offsets and can skip articles. It needs a cursor for its own order before it can take part.
- A change to the order by date has to change the cursor with it.
