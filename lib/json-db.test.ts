import test from 'node:test';
import assert from 'node:assert/strict';
import { jsonPool } from './json-db';

test('storage media query includes picture category without hiding existing videos', async () => {
  const { rows } = await jsonPool.query<{ type: string }>(`
    SELECT id, title, type, file_url AS "fileUrl", thumbnail_url AS "thumbnailUrl",
      homepage_category AS "homepageCategory", picture_category AS "pictureCategory",
      source, created_at AS "createdAt"
    FROM storage_items
  `);

  assert.ok(rows.some((item) => item.type === 'video'));
});
