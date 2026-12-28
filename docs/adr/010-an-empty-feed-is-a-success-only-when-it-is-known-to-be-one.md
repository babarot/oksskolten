# ADR-010: An empty feed is a success only when it is known to be one

## Status

Accepted

## Context

A blog without posts has a valid feed without articles. The server treated every response in which it found no articles as unparseable, so such a feed was shown as broken, collected errors and was checked less often, although nothing was wrong with it.

Finding no articles is also what happens with a response that is not the feed: an error page served with status 200, an empty body, or a feed cut off in transfer. The feed parser is lenient by design and reads some of these as a feed without articles, so its answer does not separate the two.

## Decision

- A valid feed without articles is a successful fetch with no articles, in every format the server reads.
- A response without articles counts as such a feed only when the response itself shows it: it is a complete document of a known feed format and holds no article. When in doubt, the fetch fails. The strict check applies only when no articles were found; a feed with readable articles is still read leniently.
- A feed that has articles, none of which has a usable URL, is a success with no articles, the same as when only some of them are skipped.
- For a feed generated from CSS selectors, no articles is still a reason to try the page itself, and a failure when that finds none. There it means that the selector no longer matches, not that the site is empty.

[Tests](../../server/fetcher/rss.test.ts) cover these rules.

## Alternatives

- Accept whatever the parser accepts. A cut-off response would clear the error and store its cache headers, and the problem would no longer be visible.
- Fail when every article lacks a URL. The error suggests detecting the feed again, which does not help, and the longer interval delays the first article that does have a link. The state would also flip with a single article.

## Consequences

- An empty feed with a small defect, such as an unescaped `&`, is still reported as a failure until it has an article.
- A feed whose articles all lack a URL looks the same as an empty one.
- A new feed format needs its own evidence of being empty, along with tests for what must still fail.
