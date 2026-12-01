import test from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { getLocalUploadUsage } from './local-storage';

test('getLocalUploadUsage totals files across upload folders without double-counting', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'nsu-local-storage-'));

  try {
    const uploads = path.join(root, 'Storage');
    const pictures = path.join(uploads, 'Pic');
    const videos = path.join(uploads, 'videos');
    await fs.mkdir(pictures, { recursive: true });
    await fs.mkdir(videos, { recursive: true });
    await fs.writeFile(path.join(pictures, 'photo.jpg'), Buffer.alloc(13));
    await fs.writeFile(path.join(videos, 'clip.mp4'), Buffer.alloc(29));

    const usage = await getLocalUploadUsage([uploads, pictures, path.join(root, 'missing')]);

    assert.deepEqual(usage, { files: 2, used: 42 });
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
