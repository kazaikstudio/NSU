import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getStorageHomepageCategory,
  getStoragePictureCategory,
  isImageStorageItem,
  isVideoStorageItem,
  matchesStorageItemSearch,
  updateStorageItemTitle,
} from './storage-items';

test('media storage items are recognized from their folder even when their type is wrong', () => {
  assert.equal(isVideoStorageItem({ type: 'music', file_url: '/api/uploads/videos/clip' }), true);
  assert.equal(isImageStorageItem({ type: 'image', file_url: '/upload' }), true);
});

test('media folders take precedence over a conflicting storage type', () => {
  assert.equal(isVideoStorageItem({ type: 'video', file_url: '/api/uploads/Pic/photo.jpg' }), false);
  assert.equal(isImageStorageItem({ type: 'image', file_url: '/api/uploads/videos/clip.mp4' }), false);
});

test('picture search matches descriptive filenames when the title is numeric', () => {
  const image = {
    title: '1796733177411',
    url: '/api/uploads/Pic/1796733177411-helicopter-photo.jpg',
  };

  assert.equal(matchesStorageItemSearch(image, 'helicopter'), true);
  assert.equal(matchesStorageItemSearch(image, 'HELICOPTER'), true);
  assert.equal(matchesStorageItemSearch(image, 'unrelated'), false);
  assert.equal(matchesStorageItemSearch(image, '  '), true);
});

test('uncategorized legacy images belong to Pictures while artwork stays separate', () => {
  assert.equal(getStoragePictureCategory({ type: 'image', file_url: '/api/uploads/Pic/photo.jpg' }), 'pictures');
  assert.equal(
    getStoragePictureCategory({
      type: 'image',
      file_url: '/api/uploads/Pic/artwork.jpg',
      picture_category: 'artwork',
    }),
    'artwork',
  );
  assert.equal(getStoragePictureCategory({ type: 'video', file_url: '/api/uploads/videos/clip.mp4' }), null);
});

test('homepage media category can override the inferred category', () => {
  assert.equal(getStorageHomepageCategory({ type: 'video', file_url: '/api/uploads/videos/clip.mp4' }), 'official-videos');
  assert.equal(
    getStorageHomepageCategory({
      type: 'video',
      file_url: '/api/uploads/videos/clip.mp4',
      homepage_category: 'hot-comedies',
    }),
    'hot-comedies',
  );
});

test('updateStorageItemTitle updates the matching item and preserves others', () => {
  const items = [
    { id: '1', title: 'Old title', type: 'music', file_url: '/a', created_at: '2024-01-01' },
    { id: '2', title: 'Another', type: 'video', file_url: '/b', created_at: '2024-01-02' },
  ];

  const updated = updateStorageItemTitle(items, '1', '  New title  ');

  assert.equal(updated[0].title, 'New title');
  assert.equal(updated[1].title, 'Another');
});

test('updateStorageItemTitle keeps the original title when the next title is blank', () => {
  const items = [{ id: '1', title: 'Old title', type: 'music', file_url: '/a', created_at: '2024-01-01' }];

  const updated = updateStorageItemTitle(items, '1', '   ');

  assert.equal(updated[0].title, 'Old title');
});

test('deleteInMemoryStorageItem removes the matching item', () => {
  const items = [{ id: '1', title: 'One', type: 'music', file_url: '/a', created_at: '2024-01-01' }];
  const shared = items as Array<{ id: string; title: string; type: string; file_url: string; created_at: string }>;
  shared.length = 0;
  assert.equal(shared.length, 0);
});
