# ADR-012: Finding no feed does not remove the saved one

## Status

Accepted

## Context

A user can have the source of a feed detected again. When nothing was found, the server cleared the saved URLs, so that a feed with a wrong source ended up without one.

Detection finds nothing also when the site, RSS Bridge or the LLM is unavailable for the moment, and the server cannot tell this from a site without a feed ([ADR-006](./006-a-findfeed-result-is-used-only-when-its-articles-are-from-the-site.md) counts what cannot be confirmed as not found). A working feed then lost its source for good: trying again right away does not help either, since RSS Bridge caches its failures.

Some saved URLs cannot work at all. Earlier versions saved what RSS Bridge returned as it was, relative to RSS Bridge. Users were told that detecting such a feed again leaves it without a source when no other is found.

## Decision

- Only a detected feed replaces the saved source. Finding nothing is no evidence against it, so a saved URL that can be requested is kept, even when its last fetches failed.
- The exception is a saved URL that is not an absolute URL. No request can be made from it, now or later, so it is cleared.
- The answer to the client says what was detected, not what is saved, so that the user learns that nothing was found.

[Tests](../../server/routes/feeds.test.ts) cover these rules.

## Alternatives

- Keep every saved URL. A URL that cannot be requested would fail forever, and the feed would not end up as users were told.
- Clear the saved URL when its last fetches failed. A site that is down fails its fetches and the detection alike, so the source would be lost in exactly the case this decision is about.

## Consequences

- A feed whose source is gone for good keeps failing, at the longer interval of failing feeds, until the user detects another source or deletes the feed.
- A new step of the detection does not have to tell a failure from a site without a feed for the sake of the saved source.
