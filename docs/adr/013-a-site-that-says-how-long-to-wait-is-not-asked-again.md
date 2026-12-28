# ADR-013: A site that says how long to wait is not asked again

## Status

Accepted

## Context

When a feed cannot be fetched directly, the server tries again through FlareSolverr, whose browser gets past bot walls. For 429 and 503 this is wrong as often as it is right. Most of them are what they say: the site wants fewer requests, and a second one at once is the opposite. But some bot walls answer with the same statuses, and there are feeds that can only be read through the browser.

The status does not tell the two apart. Nor does the answer from FlareSolverr: it reports every page as a success, so the rate-limit page comes back as if it were the feed. The server then recorded a parse failure, counted an error and lost the time the site had asked for.

## Decision

- A 429 or 503 that says how long to wait is a rate limit. The site is not asked again, by any route, as part of that fetch.
- The exception is a response that its sender marks as a bot challenge in a header made for that purpose. The browser is tried then, whatever else the response says.
- When a 429 or 503 has neither, the server cannot know, and the browser gets one try. This keeps the feeds that are read this way.
- When the browser was tried and did not give a feed, the fetch ends as a rate limit, with the wait the first response asked for. It does not end as a broken feed.
- A 429 or 503 from the configured RSS Bridge is a rate limit. The bridge passes on the status of the site behind it.
- A wait binds the host that asked for it. When another bridge that builds a feed from CSS selectors limits requests, the page behind it may still be read directly.
- The wait a site asks for is bounded by a constant, since a feed is never disabled by an error, and a wait of years would do that. A wait that is not in the future counts as none.

[Tests](../../server/fetcher/rss.test.ts) cover these rules.

## Alternatives

- Never try the browser on 429 and 503. Simple and polite, but feeds behind a bot wall that answers with them would stop working.
- Try the browser only on a marked challenge. Bot walls without a known mark would stop working, and nothing would tell the user why.
- Treat the server name (`server: cloudflare`) or the look of the page as a mark. The same provider also sends real rate limits, and pages change without notice.

## Consequences

- A site that limits requests without saying for how long still gets one extra request per fetch.
- A site that answers 503 for good is retried at the default wait, and never reaches the longer backoff of repeated errors.
- A feed behind an unmarked bot wall that also sends a wait cannot be read. The stated wait wins.
- Another provider's challenge header can be added to the list when it is documented and used only for challenges.
- Feeds that always go through the browser are outside these rules, since the status of their pages is not known.
