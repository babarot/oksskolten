# Running Dev Environments

`docker compose up` runs one environment for the checkout it is started in. When you work on several branches at once (one git worktree each), `mise run dev:*` gives each worktree an environment of its own: its own containers, database and search index, reachable at `http://<name>.oksskolten.localhost:8100`. Several run side by side, and none of them touches the production data.

Requires Docker and [mise](https://mise.jdx.dev/). `*.localhost` resolves to your machine without any DNS setup.

## Quick start

```bash
mise run dev:new my-feature   # create a worktree on a new branch and start its environment
# dev: ready: http://my-feature.oksskolten.localhost:8100
```

Or, in a worktree you already have:

```bash
mise run dev:up               # the name defaults to the worktree folder's name
```

## Tasks

| Task | What it does |
|---|---|
| `dev:new <name> [--fresh] [--cron]` | Creates a worktree at `.claude/worktrees/<name>` under the main checkout, on a new branch `<git user name>/<name>` from the default branch, and starts its environment |
| `dev:up [--name] [--fresh] [--cron] [--build]` | Starts the shared services if needed, creates the database if there is none, and starts this worktree's environment |
| `dev:down [--name]` | Removes the environment's containers and volumes. The database in `.dev/data` is kept |
| `dev:reset [--name] [--fresh] [--cron] [--build]` | Removes the environment and its database and search index, then starts it again with new data |
| `dev:ls` | Lists the environments, their URLs and worktrees |
| `dev:prune` | Removes the environments whose worktree no longer exists |
| `dev:template [--source <path>]` | Makes the template database from production data (see below) |

`dev:new` places worktrees and names branches by these variables, when set:

| Variable | Default |
|---|---|
| `OKSSKOLTEN_DEV_WORKTREE_DIR` | `.claude/worktrees` (relative to the main checkout) |
| `OKSSKOLTEN_DEV_BRANCH_PREFIX` | `<git user name>/`, or nothing when that name is not usable in a branch name |
| `OKSSKOLTEN_DEV_PORT` | `8100`, the port the environments are served on |

## Data

Each environment keeps its database in `<worktree>/.dev/data/rss.db` (ignored by git). When it does not exist, `dev:up` creates it:

- From the template, `~/.local/share/oksskolten/dev/template.db`, when there is one and `--fresh` is not given.
- Otherwise the server starts with an empty database and loads the demo seed, as `docker compose up` does.

`dev:up` says which one it used. An existing database is used as is; `dev:reset` makes a new one.

The template is a copy of a production database with every secret removed. `mise run dev:template` makes it from `data-prod/rss.db` of the folder registered with `mise run prod:init`, or from `--source <path>`. The production database is only read. The copy keeps feeds, categories, articles and chats, and appearance and reading settings; it drops users, passkeys, API tokens, LLM API keys and every setting not on an allow-list, and the task checks the result before installing it. LLM keys are entered again in each environment's settings.

## Using a mock of the Anthropic API

To try summaries, translations or chat without calling the real API, point the server at a mock on your machine. The Anthropic SDK reads `ANTHROPIC_BASE_URL`. `mise run dev:up` takes no override file, so start the environment with it first, then recreate the server with `docker compose`.

1. Run a mock that answers `POST /v1/messages`, here on port 4010. It must support both forms: a JSON message, and server-sent events when the request has `"stream": true`.
2. Write the override to `.dev/mock.yaml` (ignored by git):

   ```yaml
   services:
     server:
       environment:
         ANTHROPIC_BASE_URL: http://host.docker.internal:4010
   ```

3. In the same worktree, recreate the server with it. Set `name` to the environment's name, as shown by `mise run dev:ls`, and check that the last command prints the mock's URL:

   ```bash
   name=my-feature
   OKSSKOLTEN_DEV_NAME=$name \
   OKSSKOLTEN_DEV_IMAGE_TAG=$(docker inspect -f '{{.Config.Image}}' oksskolten-dev-$name-server-1 | cut -d: -f2) \
     docker compose --env-file /dev/null -f compose.dev.yaml -f .dev/mock.yaml -p oksskolten-dev-$name up -d --no-deps --wait server
   docker exec oksskolten-dev-$name-server-1 printenv ANTHROPIC_BASE_URL
   ```

4. In the environment's settings, choose Anthropic as the provider and enter a fake API key. Some key is required, but it only reaches the mock.

Saved summaries and translations are returned without a request, and every article of the demo seed has both. Use another article, such as a clipped one.

`mise run dev:up` recreates the server without the override, which points it at the real API again.

## How it works

```
http://<name>.oksskolten.localhost:8100
        │
   traefik (oksskolten-dev-shared)  ── rss-bridge, flaresolverr (shared)
        │
   frontend (Vite) ──► <name>-server (tsx watch) ──► meilisearch
        oksskolten-dev-<name>, one per worktree
```

- `compose.dev-shared.yaml`: traefik, rss-bridge and flaresolverr, shared by every environment.
- `compose.dev.yaml`: one environment. It mounts the worktree, so Vite and the server reload on changes. Authentication is off and the scheduled jobs (feed fetching and the like) do not run unless `--cron` is given.
- The image is built from the `dev` stage of the `Dockerfile` and tagged by a hash of `package.json`, `package-lock.json` and `Dockerfile`, so worktrees with the same dependencies share it. When the dependencies change, `dev:up` builds a new image and recreates the environment's `node_modules`.
- The server does not read the worktree's `.env`. Vite still loads it, but the variables it uses (`VITE_PORT`, `VITE_API_PROXY_TARGET`) are set by the environment, which wins.

The tasks refuse to run in the production folder and in any folder that holds `data-prod/rss.db`, since the environment would mount it.
