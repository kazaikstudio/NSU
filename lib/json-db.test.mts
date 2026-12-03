import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Run the JSON database against a throwaway copy of db/*.json.
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nsu-json-db-'));
const sourceDir = path.join(process.cwd(), 'db');
fs.copyFileSync(path.join(sourceDir, 'schema.json'), path.join(tempDir, 'schema.json'));
for (const table of ['members', 'artist_media', 'storage_items', 'activity_logs', 'activity_meta', 'download_regions']) {
  fs.writeFileSync(path.join(tempDir, `${table}.json`), JSON.stringify({ rows: [] }));
}
fs.writeFileSync(path.join(tempDir, 'artists.json'), JSON.stringify({
  rows: [1, 2, 3].map((id) => ({
    id: String(id),
    name: `Artist ${id}`,
    genre: 'Test',
    tracks_count: 0,
    status: 'Active',
    bio: '',
    featured_track: '',
    total_downloads: 0,
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-01T00:00:00.000Z',
  })),
}));
process.env.JSON_DB_DIR = tempDir;

const { jsonPool } = await import('./json-db');

const insertTrack = (id: string, artistId = '1') => jsonPool.query(
  `INSERT INTO artist_media (id, artist_id, kind, title, file_name, mime_type, file_url)
   VALUES ($1, $2, 'track', 'Song', 'song.mp3', 'audio/mpeg', '/api/dashboard/media/')`,
  [id, artistId],
);

test('artist schema and snapshot omit removed fields', () => {
  const schema = JSON.parse(fs.readFileSync(path.join(sourceDir, 'schema.json'), 'utf8')) as {
    tables: { artists: { columns: Record<string, unknown> } };
  };
  const artists = JSON.parse(fs.readFileSync(path.join(sourceDir, 'artists.json'), 'utf8')) as {
    rows: Array<Record<string, unknown>>;
  };
  const removedFields = ['email', 'followers', 'monthly_listeners', 'total_plays'];

  assert.equal(removedFields.some((field) => field in schema.tables.artists.columns), false);
  assert.equal(artists.rows.every((artist) => removedFields.every((field) => !(field in artist))), true);
});

test('reads the JSON table files and supports joins, filters and casts', async () => {
  await insertTrack('media-1');

  const { rows } = await jsonPool.query<{ id: string; tracksCount: number }>(`
    SELECT artists.id::text AS id,
           COUNT(media.id) FILTER (WHERE media.kind = 'track')::int AS "tracksCount"
    FROM artists
    LEFT JOIN artist_media AS media ON media.artist_id = artists.id::text
    GROUP BY artists.id
    ORDER BY artists.id
  `);

  assert.equal(rows[0]?.id, '1');
  assert.equal(Number(rows[0]?.tracksCount), 1);
});

test('supports ANY($1::text[]) and boolean results', async () => {
  await insertTrack('media-2');
  await jsonPool.query('UPDATE artist_media SET pinned = (file_url = ANY($1::text[])) WHERE kind = $2', [['/api/dashboard/media/'], 'track']);

  const { rows } = await jsonPool.query<{ fileUrl: string }>(
    'SELECT file_url AS "fileUrl" FROM artist_media WHERE kind = $1 AND pinned = true',
    ['track'],
  );
  assert.equal(rows.length, 2);
});

test('supports INSERT ... SELECT and TRUNCATE ... RESTART IDENTITY', async () => {
  await jsonPool.query(`
    INSERT INTO activity_logs (action, entity_type, entity_id, description, created_at)
    SELECT 'created', 'artist', id::text, 'Artist: ' || name, COALESCE(created_at, NOW())
    FROM artists
  `);

  const before = await jsonPool.query<{ count: number }>('SELECT COUNT(*)::text AS count FROM activity_logs');
  assert.equal(Number(before.rows[0]?.count), 3);

  await jsonPool.query('TRUNCATE TABLE activity_logs RESTART IDENTITY');
  const after = await jsonPool.query<{ count: number }>('SELECT COUNT(*) AS count FROM activity_logs');
  assert.equal(Number(after.rows[0]?.count), 0);
});

test('ON CONFLICT DO UPDATE increments the download region counter', async () => {
  await jsonPool.query(
    `INSERT INTO download_regions (region, download_count) VALUES ($1, 1)
     ON CONFLICT (region) DO UPDATE SET download_count = download_regions.download_count + 1, updated_at = NOW()`,
    ['Kampala'],
  );
  await jsonPool.query(
    `INSERT INTO download_regions (region, download_count) VALUES ($1, 1)
     ON CONFLICT (region) DO UPDATE SET download_count = download_regions.download_count + 1, updated_at = NOW()`,
    ['Kampala'],
  );

  const { rows } = await jsonPool.query<{ count: number }>('SELECT download_count AS count FROM download_regions WHERE region = $1', ['Kampala']);
  assert.equal(Number(rows[0]?.count), 2);
});

test('ROLLBACK restores the JSON rows captured at BEGIN', async () => {
  const client = await jsonPool.connect();
  await client.query('BEGIN');
  await client.query('DELETE FROM artists WHERE id = $1', ['2']);
  await client.query('ROLLBACK');
  client.release();

  const { rows } = await jsonPool.query<{ id: string }>('SELECT id FROM artists WHERE id = $1', ['2']);
  assert.equal(rows[0]?.id, '2');
});

test('mutations are persisted to the JSON files on disk', async () => {
  await jsonPool.query('UPDATE artists SET status = $1 WHERE id::text = $2 RETURNING status', ['Inactive', '1']);
  const stored = JSON.parse(fs.readFileSync(path.join(tempDir, 'artists.json'), 'utf8')) as { rows: { id: string; status: string }[] };
  const artist = stored.rows.find((row) => row.id === '1');
  assert.equal(artist?.status, 'Inactive');
});

test('supports ILIKE searches with escaped LIKE patterns', async () => {
  await jsonPool.query(
    `INSERT INTO artists (id, name, genre, tracks_count, status, created_at, updated_at)
     VALUES ($1, $2, $3, 0, 'Active', NOW(), NOW())`,
    ['4', 'Artist_4', 'Afro_Beat'],
  );

  const { rows } = await jsonPool.query<{ id: string }>(
    'SELECT id::text AS id FROM artists WHERE name ILIKE $1 OR genre ILIKE $1 ORDER BY created_at DESC LIMIT $2',
    ['%\\_%', 10],
  );
  assert.ok(rows.some((row) => row.id === '4'));
});

test('supports SERIAL ids with RETURNING for members', async () => {
  const { rows } = await jsonPool.query<{ id: number; status: string }>(
    `INSERT INTO members (name, email, status) VALUES ($1, $2, $3)
     RETURNING id, name, email, status`,
    ['Test Member', 'test@example.com', 'Active'],
  );
  assert.equal(typeof rows[0]?.id, 'number');
  assert.equal(rows[0]?.status, 'Active');
});
