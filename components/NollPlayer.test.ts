import test from 'node:test';
import assert from 'node:assert/strict';

import { extractFileId } from './NollPlayer';

test('extractFileId reads nested media ids with folders and encoded characters', () => {
  assert.equal(
    extractFileId('/api/dashboard/media/artist%2Ffolder%2Ftrack%20name.mp3?play=1'),
    'artist/folder/track name.mp3',
  );

  assert.equal(
    extractFileId('/api/dashboard/media/music/artist%2Fsong.mp3'),
    'music/artist/song.mp3',
  );
});
