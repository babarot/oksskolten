# ADR-005: Every URL for FlareSolverr is checked at its entry

## Status

Accepted

## Context

Feed and article URLs are checked before the server requests them, and private and loopback ones are refused unless the operator allows them with `ALLOW_PRIVATE_URLS`. When the server makes the request itself, each redirect is checked too.

FlareSolverr is a second way out. It fetches the page with a browser that usually runs on the same network as the server, and it has no such check of its own. Many parts of the code use it: some as a fallback when a direct request fails, some as the first choice for a site known to need a browser, some for a URL that was never requested directly. A fallback that takes a refusal for a failed request asks the browser for exactly the URL that was just refused.

The browser also follows redirects by itself, and a page can navigate with a script. The server learns only the final URL, after the browser has requested it.

## Decision

- FlareSolverr is reached only through [`server/fetcher/flaresolverr.ts`](../../server/fetcher/flaresolverr.ts), and its entry, `fetchViaFlareSolverr`, checks every URL with the same check as direct requests ([`server/fetcher/ssrf.ts`](../../server/fetcher/ssrf.ts)). No caller is exempt, and there is no option to skip the check. `ALLOW_PRIVATE_URLS` is the only switch, and it applies to both ways out.
- The final URL is checked too, before the page is used. A page that ended up on a refused URL is discarded.
- A refusal is an error type of its own, `BlockedUrlError`, so that code can tell it from a failed request. Code that falls back when a request fails must not hand a refused URL, or one that redirected to a refused URL, to another fetcher. A fallback to a different URL is allowed, since that URL is checked in its turn.
- Services the operator configures, such as RSS Bridge, are requested directly, without the check. They get no exemption for FlareSolverr.

[A test](../../server/fetcher/private-urls.test.ts) runs the fetchers of pages, feeds and CSS selector feeds with the real check and a fake network, and looks at which URLs leave the server.

## Alternatives

- Check in each caller. There are many, and some passed on URLs that nothing had checked. One forgotten check, now or in a new caller, opens the way again without any visible sign.
- Check only at the entry, and leave the fallbacks as they were. A public URL that redirects to a private one passes the check at the entry, since only the direct request sees the redirect before it is followed.
- An option to skip the check for an internal RSS Bridge. RSS Bridge itself does not need a browser, so requesting it directly is enough, and an option would be there for any later caller to use.
- Return nothing for a refused URL, as for a failure of FlareSolverr. The caller could not tell the two apart, and the error would say that FlareSolverr failed, not that the URL was refused.

## Consequences

- The server cannot stop the browser from requesting a private URL that a public page leads to. It can only throw the result away. Preventing the request itself takes a restriction on the network FlareSolverr runs in.
- An operator who wants pages from their LAN has to allow private URLs as a whole; there is no setting for FlareSolverr alone.
- Every new fallback after a failed request has to tell a refusal from a failure.
- An internal service that turns out to need a browser cannot be read through FlareSolverr unless private URLs are allowed.
