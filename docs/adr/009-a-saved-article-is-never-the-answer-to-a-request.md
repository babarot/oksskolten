# ADR-009: A saved article is never the answer to a request

## Status

Accepted

## Context

The service worker saves the articles that were opened, so that they open at once after a reload and can be read offline. It used to answer a request for an article with the saved copy and fetch the new one for the next time (stale-while-revalidate).

The page also requests the article again after something changed it: a bookmark, a like, an answer in the chat. It got the copy from before the change and showed that. A translation went back to the original text after a bookmark, and a translation made in the chat did not appear. To the page the saved copy looks like any other answer, so it cannot tell that what it already shows is newer.

None of this can be seen in development, where the service worker does not run.

## Decision

- The service worker saves articles but never answers a request with a saved one, not even when the network fails. A request for an article gives what the server has now, or it fails.
- The page decides when a saved article is shown: only while it has no answer from the server for that article. The answer replaces it, and the page does not go back to the saved copy after that.
- A failed request does not take away an article that is on the screen. Only the server saying that the article does not exist does.
- A change shown before it is saved is taken back by the code that made it. It is not left to a new request, which usually fails for the same reason.

[The caching rules](../../src/lib/service-worker-caching.ts) and [the hook that reads the saved article](../../src/hooks/use-article-by-url.ts) hold the two halves, each with tests.

## Alternatives

- Network first with a timeout, as for the rest of the API. An article opened before would wait for the network after a reload, up to the timeout. A request slower than the timeout would still replace new content with old, and an error page from a proxy would hide the saved article.
- Network first, with the saved copy only when the network fails. A translation made just before the connection drops would go back to the original text.
- Keep stale-while-revalidate and let the worker tell the page when the new answer has arrived. Every refresh would show the old content first.
- Mark the requests that must be new. The first request would still get the old copy, and the page would need a second one to correct it.

## Consequences

- Everything that shows an article by its URL has to use the hook. A plain request shows nothing offline.
- An article changed on another device first appears as it was saved, and then changes on the screen.
- After changing an article in a way that has to survive a reload, the page has to request it again, since that is what updates the saved copy.
- The worker runs only in a production build, and the tests check its rules but not the worker itself. A change to them has to be tried in a production build.
