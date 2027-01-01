# Changelog

## [v0.7.3](https://github.com/babarot/oksskolten/compare/v0.7.2...v0.7.3) - 2027-01-01

### Bug fixes
- Treat a valid feed without articles as a success by @babarot in https://github.com/babarot/oksskolten/pull/268
- Detect Chinese articles as Chinese, not Japanese by @babarot in https://github.com/babarot/oksskolten/pull/270
- Keep unread articles from being skipped while scrolling by @babarot in https://github.com/babarot/oksskolten/pull/271
- Keep the feed URL when Re-detect RSS finds nothing by @babarot in https://github.com/babarot/oksskolten/pull/272
- Respect a site's rate limit when fetching a feed by @babarot in https://github.com/babarot/oksskolten/pull/273
- Avoid a zero-year age for feeds last updated 360 to 364 days ago by @monlex13 in https://github.com/babarot/oksskolten/pull/275
- Use consistent cutoffs for article search and reading statistics by @monlex13 in https://github.com/babarot/oksskolten/pull/277

## [v0.7.2](https://github.com/babarot/oksskolten/compare/v0.7.1...v0.7.2) - 2026-12-28

### Bug fixes
- Show the stored translation when the settings arrive late by @babarot in https://github.com/babarot/oksskolten/pull/247
- Stop calling every translation Japanese in the Japanese UI by @babarot in https://github.com/babarot/oksskolten/pull/248
- Use RSS Bridge feeds only when they match the site by @babarot in https://github.com/babarot/oksskolten/pull/249
- Show chat translations and summaries on the open article by @babarot in https://github.com/babarot/oksskolten/pull/250
- Show the result of Re-detect RSS from the feed menu by @babarot in https://github.com/babarot/oksskolten/pull/251
- Resolve relative article links in feeds by @Claniel in https://github.com/babarot/oksskolten/pull/259
- Resolve relative links against FlareSolverr's final URL by @babarot in https://github.com/babarot/oksskolten/pull/262
- Show new articles in the lists after a feed fetch by @babarot in https://github.com/babarot/oksskolten/pull/263
- Translate articles into the language set on the server by @babarot in https://github.com/babarot/oksskolten/pull/264
- Report a failed feed fetch instead of "No new articles" by @babarot in https://github.com/babarot/oksskolten/pull/265
- Show the right translation and summary in the demo by @babarot in https://github.com/babarot/oksskolten/pull/267
- Show the latest article after a refresh in production builds by @babarot in https://github.com/babarot/oksskolten/pull/266

## [v0.7.1](https://github.com/babarot/oksskolten/compare/v0.7.0...v0.7.1) - 2026-12-27

### Bug fixes
- Save chat translations under the translation language by @babarot in https://github.com/babarot/oksskolten/pull/240
- Fall back to the original when a stored translation is stale by @babarot in https://github.com/babarot/oksskolten/pull/241
- Close remaining gaps in the private URL check by @babarot in https://github.com/babarot/oksskolten/pull/243

## [v0.7.0](https://github.com/babarot/oksskolten/compare/v0.6.0...v0.7.0) - 2026-12-27

### New Features
- Add Russian as a translation target language by @martsen in https://github.com/babarot/oksskolten/pull/231
### Bug fixes
- Update npm dependencies to fix Dependabot alerts by @babarot in https://github.com/babarot/oksskolten/pull/162
- Play the HintBanner exit animation on dismiss by @babarot in https://github.com/babarot/oksskolten/pull/221
- Fix the Claude Code chat and run the CLI without built-in tools by @martsen in https://github.com/babarot/oksskolten/pull/234
- Remove author archive links only, not arXiv author search links by @martsen in https://github.com/babarot/oksskolten/pull/227
- Keep score recalculation running on unparseable and future dates by @martsen in https://github.com/babarot/oksskolten/pull/226
- Wait for a busy SQLite database instead of failing at once by @martsen in https://github.com/babarot/oksskolten/pull/229
- Honor ALLOW_PRIVATE_URLS in SSRF checks by @BalderSKY in https://github.com/babarot/oksskolten/pull/236
- Fix duplicated summaries and translations with Claude Code by @babarot in https://github.com/babarot/oksskolten/pull/237
- Show the translation right after translating into a non-UI language by @babarot in https://github.com/babarot/oksskolten/pull/238
- Refuse private URLs in FlareSolverr requests too by @babarot in https://github.com/babarot/oksskolten/pull/239
### Improvements
- Let CSS selector inference use any configured LLM provider by @babarot in https://github.com/babarot/oksskolten/pull/213
- Add the Claude 5 models to the model list by @martsen in https://github.com/babarot/oksskolten/pull/230
- Add an Authors line from citation_author meta tags when the body has none by @martsen in https://github.com/babarot/oksskolten/pull/228

## [v0.6.0](https://github.com/babarot/oksskolten/compare/v0.5.2...v0.6.0) - 2026-12-16
### New Features
- Add CRON_ENABLED to turn off scheduled jobs by @babarot in https://github.com/babarot/oksskolten/pull/155
- Add dev:template to copy the prod database without secrets by @babarot in https://github.com/babarot/oksskolten/pull/158
- Reorder categories by drag and drop by @pintaste in https://github.com/babarot/oksskolten/pull/105
- Add a three-column split view for reading articles by @pintaste in https://github.com/babarot/oksskolten/pull/107
### Bug fixes
- Canonicalize article URLs so lookups survive slash and percent-encoding changes by @pju-hoge in https://github.com/babarot/oksskolten/pull/118
- Recover scheduled jobs missed while the event loop is busy by @babarot in https://github.com/babarot/oksskolten/pull/161
### Improvements
- Move the Makefile tasks to mise by @babarot in https://github.com/babarot/oksskolten/pull/154

## [v0.5.2](https://github.com/babarot/oksskolten/compare/v0.5.1...v0.5.2) - 2026-12-15
### Others
- fix(deps): bump vite to 6.4.6 (CVE-2026-140097) by @pju-hoge in https://github.com/babarot/oksskolten/pull/153
- fix(translate): force LLM to output only the target language by @pju-hoge in https://github.com/babarot/oksskolten/pull/111
- fix: Incorrectly parsed HTTP code in i18n by @Jencansee in https://github.com/babarot/oksskolten/pull/104
- Use content:encoded as the RSS excerpt by @jayhemnani9910 in https://github.com/babarot/oksskolten/pull/136

## [v0.5.1](https://github.com/babarot/oksskolten/compare/v0.5.0...v0.5.1) - 2026-12-05
### Bug fixes
- fix(fetcher): refresh stale garbage-extracted articles from current RSS by @babarot in https://github.com/babarot/oksskolten/pull/85
- fix(search): skip startup rebuild when index is already populated by @babarot in https://github.com/babarot/oksskolten/pull/87
### Improvements
- feat: make AI max output tokens configurable by @babarot in https://github.com/babarot/oksskolten/pull/101
### Others
- feat: allow http:// URLs for feeds and articles by @babarot in https://github.com/babarot/oksskolten/pull/91
- feat(i18n): add Simplified Chinese (zh) language support by @pintaste in https://github.com/babarot/oksskolten/pull/88

## [v0.5.0](https://github.com/babarot/oksskolten/compare/v0.4.2...v0.5.0) - 2026-06-08
### New Features
- feat: add support for vLLM LLM provider by @pju-hoge in https://github.com/babarot/oksskolten/pull/56
### Bug fixes
- Update feed items with excerpt by @asonas in https://github.com/babarot/oksskolten/pull/51
- fix: add type="button" to cancel button in FolderStep by @tenajima in https://github.com/babarot/oksskolten/pull/66
- Fix article lists not refreshing after bookmark/like toggle by @babarot in https://github.com/babarot/oksskolten/pull/76
- fix(fetcher): relax worker memory limit and clean up timeout aborts by @babarot in https://github.com/babarot/oksskolten/pull/81
### Improvements
- Add fallback mechanism for RSS description as article content by @asonas in https://github.com/babarot/oksskolten/pull/46
- feat(chat): increase tool round limit and add batch tools by @pju-hoge in https://github.com/babarot/oksskolten/pull/61
- Replace skip checkbox with two-phase choice flow for feed scope by @babarot in https://github.com/babarot/oksskolten/pull/54
- feat: implement zap keyboard navigation in article view and fix settings sync race condition by @pju-hoge in https://github.com/babarot/oksskolten/pull/68
- fix: address production memory instability — tsx→node, worker idleTimeout, SQLite soft_heap_limit by @pju-hoge in https://github.com/babarot/oksskolten/pull/78
### Others
- Refresh cloud LLM model list to latest releases by @babarot in https://github.com/babarot/oksskolten/pull/77
- Add new font option with "System Serif" by @pellaeon in https://github.com/babarot/oksskolten/pull/65
- refine(fonts): use curated stack for System Serif by @babarot in https://github.com/babarot/oksskolten/pull/80
- fix(search): raise Meilisearch waitTask timeout to 5 minutes by @babarot in https://github.com/babarot/oksskolten/pull/82

## [v0.4.2](https://github.com/babarot/oksskolten/compare/v0.4.1...v0.4.2) - 2026-03-26
### Improvements
- Add support for custom key bindings in settings by @asonas in https://github.com/babarot/oksskolten/pull/37
- Refactor `safeFetch` to exclude certain HTTP status codes as redirects by @asonas in https://github.com/babarot/oksskolten/pull/42
- Update keyboard navigation to include prefetching on near-end items by @asonas in https://github.com/babarot/oksskolten/pull/43
- Expose article original URL as data-original-url attribute on all car… by @asonas in https://github.com/babarot/oksskolten/pull/44

## [v0.4.1](https://github.com/babarot/oksskolten/compare/v0.4.0...v0.4.1) - 2026-03-23
### Bug fixes
- Fix multibyte URL lookup returning 404 by @babarot in https://github.com/babarot/oksskolten/pull/31

## [v0.4.0](https://github.com/babarot/oksskolten/compare/v0.3.0...v0.4.0) - 2026-03-20
### New Features
- Add Ollama as a self-hosted LLM provider by @asonas in https://github.com/babarot/oksskolten/pull/25
- Add retention policy with configurable article cleanup by @babarot in https://github.com/babarot/oksskolten/pull/24
### Bug fixes
- Fix mojibake on non-UTF-8 articles and feeds by @Just2enough in https://github.com/babarot/oksskolten/pull/23
### Improvements
- Perf/score recalc daily batch by @asonas in https://github.com/babarot/oksskolten/pull/19
- Update article excerpt generation to strip Markdown syntax by @asonas in https://github.com/babarot/oksskolten/pull/21
- Improve decodeResponse portability and test coverage by @babarot in https://github.com/babarot/oksskolten/pull/26

## [v0.3.0](https://github.com/babarot/oksskolten/compare/v0.2.0...v0.3.0) - 2026-03-19
### New Features
- Feature/keyboard navigation by @asonas in https://github.com/babarot/oksskolten/pull/12
### Bug fixes
- Feature/retry backoff by @asonas in https://github.com/babarot/oksskolten/pull/18
### Others
- Reject http:// URLs in feed and clip endpoints by @babarot in https://github.com/babarot/oksskolten/pull/15
- Add mocks for unused components and hooks in `article-list.test.tsx` by @asonas in https://github.com/babarot/oksskolten/pull/16

## [v0.2.0](https://github.com/babarot/oksskolten/compare/v0.1.1...v0.2.0) - 2026-03-18
### New Features
- Add similar article detection across feeds by @babarot in https://github.com/babarot/oksskolten/pull/11
### Bug fixes
- Update task model section to include Claude Code Ready in key checks by @asonas in https://github.com/babarot/oksskolten/pull/13

## [v0.1.1](https://github.com/babarot/oksskolten/compare/v0.1.0...v0.1.1) - 2026-03-17
- Fix category select dropdown not appearing above modal overlay by @gymynnym in https://github.com/babarot/oksskolten/pull/7

## [v0.1.0](https://github.com/babarot/oksskolten/commits/v0.1.0) - 2026-03-15
- Update name in Wrangler configuration file to match deployed Worker by @cloudflare-workers-and-pages[bot] in https://github.com/babarot/oksskolten/pull/2
