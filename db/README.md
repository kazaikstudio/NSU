# JSON database

The files in this folder are the local database used when PostgreSQL is not configured.

| File | Purpose |
| --- | --- |
| `schema.json` | Table/column definitions (JSON mirror of `schema.sql`, plus `pinned` and `featured_artist_id` that the app adds at runtime). |
| `artists.json` | Rows for the `artists` table. |
| `members.json` | Rows for the `members` table. |
| `artist_follows.json` | Rows for the `artist_follows` table. |
| `artist_media.json` | Rows for the `artist_media` table. |
| `storage_items.json` | Rows for the `storage_items` table. |
| `activity_logs.json` | Rows for the `activity_logs` table. |
| `activity_meta.json` | Rows for the `activity_meta` table. |
| `download_regions.json` | Rows for the `download_regions` table. |

Each data file has the shape `{ "rows": [ ... ] }`. The API routes read and write these files through `lib/json-db.ts`, which exposes the same `query()` / `connect()` interface as the `pg` pool in `lib/db.ts`. PostgreSQL is still used automatically whenever `DATABASE_URL` (or the other supported PG environment variables) is configured.

## Switching modes

- **Automatic:** no database URL configured → JSON files in `db/` are used.
- `USE_JSON_DB=1` → force the JSON files even when a PostgreSQL URL is present.
- `DISABLE_JSON_DB=1` → keep the old "database not configured" behaviour.

The JSON adapter needs Node.js **23.4+**. On Node.js 22.5+ you can enable it with `NODE_OPTIONS=--experimental-sqlite`; the module is loaded lazily so PostgreSQL-only deployments on older runtimes are unaffected.

## Resetting data

Restore any table to an empty state with `{ "rows": [] }`. Deleting a `.json` file also works — the adapter treats a missing file as an empty table and recreates it after the next write.
