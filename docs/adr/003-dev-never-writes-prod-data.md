# ADR-003: Dev environments never write to production data

## Status

Accepted

## Context

The maintainer runs production from a checkout of this repository (`mise run prod:*`, data in `data-prod/`) on the same Mac where development happens, and works on several branches at once in git worktrees. Each worktree can run a dev environment of its own (`mise run dev:*`, see [the guide](../guides/running-dev-environments.md)).

Some problems only show with real data: odd article URLs, or a corpus of tens of thousands of articles. So dev environments should be able to start from a copy of production. Several things make that dangerous:

- The production database holds secrets: LLM API keys, the JWT secret, headers for the image upload endpoint, password hashes, passkeys and API token hashes. A dev environment holding them would spend money on the real keys and write images to the real storage when someone tries a feature.
- A dev environment bind-mounts the folder it runs in, so it sees every file in that folder, `data-prod/` and `.env` included.
- The database runs in WAL mode while the production server holds it open. A second process that writes to it, or checkpoints it, can lose or damage data.
- Worktrees are cheap and get removed; the tasks that clean up after them must not be able to reach production's containers or volumes.

## Decision

Nothing a dev task or a dev environment does writes to production data, and production data reaches dev only as a copy from which the secrets the template task knows of (settings, accounts, passkeys, API tokens) are removed.

- Dev environments never run in the production folder. The tasks that start, restart or remove an environment stop in the folder registered with `mise run prod:init` and in any folder that holds `data-prod/rss.db`, whether or not it is registered. Production files are not hidden from a dev environment by mounting something over them; the environment is not started there at all.
- The production folder is the one whose real path is registered outside the repository ([`scripts/lib/prod-folder.ts`](../../scripts/lib/prod-folder.ts)). `prod:*` runs only there and fails closed when nothing is registered. It is not decided by the presence of `data-prod/` or by a marker file, since a copied folder would carry either one. The tasks that only read (`dev:template`, `dev:ls`) or create a worktree elsewhere (`dev:new`) may run in the production folder.
- The production database is opened only through a read-only connection, and only by `dev:template` ([`scripts/dev.ts`](../../scripts/dev.ts)), which copies it with SQLite's backup API. Its content is never changed; SQLite may still create the shared-memory file (`-shm`) next to it, as any reader of a WAL database does. The template is made from that copy and nowhere else:
  - Settings are kept only when their key is on an allow-list, key by key and not by prefix. A setting added later is dropped until someone decides it is safe to keep.
  - Every table is classified as kept, emptied or filtered. A table that is not classified stops the run.
  - The result is written with `VACUUM INTO`, so removed rows leave nothing in free pages or a WAL, and it is checked before it is installed: no secret value collected from the copy may appear anywhere in its bytes. Values shorter than a fixed length also occur in ordinary text, so they are not searched for; their keys are reported instead.
  - The work copy, which holds every secret, lives in a private directory that is removed on every exit, and by the next run when a run is killed.
- Each environment keeps its own database inside its worktree. A database file that is a symlink is refused, so it cannot point at production's.
- Dev tasks act only on compose projects named `oksskolten-dev-*`. Production's project is never in their reach. An environment can be restarted or removed only from the worktree that started it, or by `dev:prune` once that worktree is gone.
- A dev environment does not read the worktree's `.env` for the server or for compose; the values it needs are set in [`compose.dev.yaml`](../../compose.dev.yaml).

## Alternatives

- Copy the production database with its secrets: the reason for this ADR. Dev actions would use the real keys and storage.
- Remove known secrets instead of keeping known-safe settings (a deny-list): a secret added to settings later would reach every template until someone noticed.
- Run dev in the production folder and hide `data-prod/` and `.env` with empty mounts: forgetting one file exposes it, and a mount over a missing file can create an empty one on the host.
- Detect the production folder by the presence of `data-prod/rss.db`: a first start has no database yet, and an old copy of the folder would pass as production.
- Search the template for every removed value, not only secrets: values that are not secret, such as a local service URL, appear in article text and would stop every run.
- Copy with the `sqlite3` CLI: it would make the task depend on a binary outside the repository; Node's built-in SQLite module does the same with a read-only connection.

## Consequences

- A migration that adds a table must also classify it in [`scripts/dev.ts`](../../scripts/dev.ts), or `dev:template` stops.
- Classification is per table, not per column. A secret column added to a kept table is not caught by it; the change that adds such a column must make the template empty or drop it, and add its values to the ones the check searches for.
- A new setting that dev environments should keep must be added to the allow-list; until then it is dropped.
- Kept tables are copied as they are. Feed URLs that embed a token for a private feed, article text, chats and the account name reach every dev environment, and a dev environment started with scheduled jobs on fetches with those URLs.
- LLM keys and other secrets are entered again in each dev environment.
- The template is a snapshot. It changes only when `dev:template` runs again.
- A production checkout must be registered once with `mise run prod:init` before `prod:*` runs.

## Not decided here

- Network isolation between dev environments. They share a Docker network with traefik and the stateless services, so one environment's server can reach another's; each frontend talks only to its own server.
- `docker compose up` with `compose.yaml`, for contributors, is unchanged and has no notion of production data.
- Running production somewhere other than the maintainer's Mac.
