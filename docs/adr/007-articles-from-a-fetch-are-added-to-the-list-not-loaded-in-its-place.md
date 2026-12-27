# ADR-007: Articles from a fetch are added to the list, not loaded in its place

## Status

Accepted

## Context

A feed fetch ends while the user is reading a list, often far down in it. The list has to show the new articles. Loading it again from the server is the simple way, but the list on screen is not what the server would return now:

- An unread list still shows the articles read since it was loaded. The server no longer returns them, so they would disappear from under the reader.
- New articles usually belong above the part on screen. Rows added there push the rest down in browsers without scroll anchoring, such as Safari.
- With auto-mark-read, an unread article above the header counts as passed. An article added there would be marked as read without ever having been shown.

## Decision

- When a fetch ends, the articles the list lacks are added where their date puts them. Nothing is removed, reordered or replaced. This holds for a list that is open and for one that is opened again later.
- What the user is looking at does not move, except at the top of the list, where the new articles are to appear.
- An article added by a fetch is marked as read by scrolling only after it has been below the header once.
- The end of a fetch is announced to all lists from outside the React tree, since the part of the tree that started the fetch may be gone by then.
- Lists a fetch cannot add to (bookmarks, likes, history, clips) are left alone.

[Tests](../../src/components/article/article-list-after-fetch.test.tsx) cover these rules.

## Alternatives

- Load the list again. It breaks all three points above.
- Show a notice such as "3 new articles" and add them when it is clicked. It is one more step for the user, who usually asked for the fetch, and a toast already tells the result. It is not needed as long as adding the articles disturbs nothing.
- Drop the cached lists that are not open, so that they load again. Coming back from an article would then lose the loaded pages, the scroll position and the articles read in an unread list.

## Consequences

- A list can hold articles the server would no longer return for it, until the user reloads it or marks all as read.
- The added articles shift the offsets of the pages not loaded yet, so pages overlap and the list has to drop repeated articles.
- Placing an article relies on the list being ordered by publication date, as the server does. A list with another order needs its own rule before it can take part.
- A change to the cached list has to be written to the cache of its pages as well. Otherwise SWR loads those pages again, and articles are lost.
