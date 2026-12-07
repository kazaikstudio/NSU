import test from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { getLocalUploadUsage, saveFileLocally } from './local-storage';

test('getLocalUploadUsage totals files across upload folders without double-counting', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'nsu-local-storage-'));

  try {
    const uploads = path.join(root, 'Storage');
    const pictures = path.join(uploads, 'Pic');
    const audios = path.join(uploads, 'Audios');
    const videos = path.join(uploads, 'videos');
    await fs.mkdir(pictures, { recursive: true });
    await fs.mkdir(audios, { recursive: true });
    await fs.mkdir(videos, { recursive: true });
    await fs.writeFile(path.join(pictures, 'photo.jpg'), Buffer.alloc(13));
    await fs.writeFile(path.join(audios, 'track.mp3'), Buffer.alloc(17));
    await fs.writeFile(path.join(videos, 'clip.mp4'), Buffer.alloc(29));

    const usage = await getLocalUploadUsage([uploads, pictures, path.join(root, 'missing')]);

    assert.deepEqual(usage, {
      files: 3,
      used: 59,
      mediaUsage: { audios: 17, videos: 29, pictures: 13 },
    });
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('saveFileLocally honors an explicit media folder', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'nsu-local-storage-'));
  const previousUploadDir = process.env.LOCAL_UPLOAD_DIR;

  try {
    process.env.LOCAL_UPLOAD_DIR = root;
    const savedFile = await saveFileLocally({
      name: 'video-thumbnail.jpg',
      mimeType: 'image/jpeg',
      bytes: new Uint8Array([1, 2, 3]).buffer,
      folder: 'videos',
    });

    assert.equal(savedFile.folder, 'videos');
    assert.match(savedFile.publicUrl, /^\/api\/uploads\/videos\//);
    assert.equal((await fs.stat(path.join(root, 'videos', path.basename(savedFile.publicUrl)))).isFile(), true);
  } finally {
    if (previousUploadDir === undefined) delete process.env.LOCAL_UPLOAD_DIR;
    else process.env.LOCAL_UPLOAD_DIR = previousUploadDir;
    await fs.rm(root, { recursive: true, force: true });
  }
});
