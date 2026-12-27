---
name: db-vacuum
description: VACUUM the SQLite database to reclaim disk space and consolidate WAL
user_invocable: true
---

Run VACUUM on the project's SQLite database to defragment and reclaim unused space.
This is especially useful after schema migrations (ALTER TABLE) which can bloat the WAL file.

Never run it while a server is using the database, whether the server runs in Docker or directly on this machine. Stopping the server interrupts whoever is using it, so ask first when it is not your own dev environment.

## Steps

1. Set the data directory and find the server
2. Stop the server
3. Check that nothing uses the database; do not go on otherwise
4. Show file sizes, run `VACUUM`, and show them again
5. Start the server and check that it is healthy

## Commands

```bash
# 1. ./data for `docker compose up`, ./.dev/data for `mise run dev:up`
DIR="$PWD/data"
docker ps --filter "volume=$DIR" --format '{{.Names}}'   # the server's container; empty without Docker

# 2. With Docker. Without it, stop the server process (Ctrl-C in its terminal)
docker stop <server container>

# 3. Both must print nothing
docker ps --filter "volume=$DIR" --format '{{.Names}}'
lsof "$DIR"/rss.db*

# 4. The checkpoint moves what VACUUM wrote to the WAL into the database file
ls -lh "$DIR"/rss.db*
sqlite3 "$DIR/rss.db" "VACUUM; PRAGMA wal_checkpoint(TRUNCATE);"
ls -lh "$DIR"/rss.db*

# 5. With Docker. Repeat the second command until it prints "healthy"
docker start <server container>
docker inspect --format '{{.State.Health.Status}}' <server container>
```

`wal_checkpoint` prints `0|0|0` when it succeeded.
