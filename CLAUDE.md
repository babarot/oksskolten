# Oksskolten

See `README.md` for project overview and `docs/spec/` for detailed specs.

## Database

SQLite (libsql, WAL mode) at `./data/rss.db`.

- **While the server runs in Docker on macOS:** do not open the file with the host's `sqlite3`, not even to read. Use the API.
  - Known: WAL requires every process using the database to be on the same host (https://sqlite.org/wal.html), and the container runs in a Linux VM. In a test with OrbStack, file locks did not reach across: the host could write while a container held the write lock, and that write was lost.
  - Not known: a dev server once reported `SQLITE_CORRUPT` right after a read from the host. Whether the read caused it is unconfirmed.
- **Reads with SQL:** run them inside the server's container (its name is in `docker ps`), where locks work:

  ```bash
  docker exec <server container> node -e 'const { DatabaseSync } = require("node:sqlite"); console.table(new DatabaseSync("/data/rss.db", { readOnly: true }).prepare(process.argv[1]).all())' 'SELECT id, name FROM feeds LIMIT 3'
  ```

- **Without Docker:** when the server runs directly on the same machine, reading with `sqlite3 ./data/rss.db` is fine.
- **Writes:** Do not write with `sqlite3` while the server is running. Use API endpoints, or add a temporary admin endpoint in `server/routes/admin.ts` for one-off data injection.
- **API keys:** Create from Settings → Security → API Tokens. Use `read,write` scope for mutation endpoints. Example: `curl -H "Authorization: Bearer ok_..." http://localhost:3000/api/...`

## Language

- **Chat:** Respond in the same language the user speaks.
- **Issues, PRs, and commit messages:** Always use English.
