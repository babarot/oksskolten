# ADR-006: A findfeed result is used only when its articles are from the site

## Status

Accepted

## Context

When a site has no RSS feed, the server asks RSS Bridge which of its bridges fit the URL (`findfeed`). Each bridge answers for itself, with its own code. Some look only at the path, so they claim the top page of any site, and the site would be subscribed to with the articles of another one. A match also ends the search, so the last step, where an LLM looks for the articles on the page, never runs for such a site.

A bridge that fails cannot be told by the HTTP status: with its default settings, RSS Bridge reports the failure as an entry of a normal feed.

## Decision

- A findfeed result is saved only after its feed was fetched and at least one article was found on the host of the entered URL or a subdomain of it. The check is made on the articles, never on the name of the bridge.
- What cannot be confirmed counts as not found: no articles, only articles on other domains, a failing bridge, or an RSS Bridge that does not answer. The search then goes on to the next step.
- Only results on the RSS Bridge the operator configured are requested. That request is made without the check for private URLs ([ADR-005](./005-every-url-for-flaresolverr-is-checked-at-its-entry.md)), so a result that leads anywhere else is discarded, not fetched.

[Tests](../../server/rss-bridge.test.ts) cover these rules.

## Alternatives

- Exclude the bridges known to match too much, by name. The list would have to be reviewed with every update of RSS Bridge, and a new one would subscribe users to the wrong site until someone notices.
- Trust the result when RSS Bridge does not answer, as is done for selectors found by the LLM. Those were derived from the page of the site; a findfeed result has nothing yet that ties it to the site.
- Accept articles on other domains, with a warning or a list of known aliases. The domain is the only evidence that a feed belongs to the site, and aliases are a list to maintain again.

## Consequences

- Some correct feeds are missed: those whose articles are on another domain than the entered URL, those that only link to other sites, and those without articles yet. The user can enter the URL on the domain of the articles.
- A bridge that fails at the moment of the search is not found, and may stay so until the cache of RSS Bridge expires.
- Adding a feed takes longer, since the results are fetched before one is saved. The number of results and the time have constant limits.
- A new way to find feeds through RSS Bridge has to confirm the site in the same way, or have another reason to trust the result.
