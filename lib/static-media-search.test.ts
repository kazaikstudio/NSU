import test from 'node:test';
import assert from 'node:assert/strict';

import { searchStaticMedia } from './static-media-search';

test('static global search finds matching audio, videos, pictures, and artists', () => {
  const results = searchStaticMedia('moonlight', {
    tracks: [{
      id: 'track-1',
      title: 'Moonlight Song',
      fileName: 'moonlight-song.mp3',
      fileUrl: '/audio/moonlight-song.mp3',
      createdAt: '',
      artistId: 'artist-1',
      artistName: 'Noll Studio',
    }],
    audioStorageItems: [{
      id: 'legacy-audio',
      title: 'Moonlight Bonus',
      type: 'music',
      file_url: '/api/uploads/Audios/moonlight-bonus.mp3',
      file_name: 'moonlight-bonus.mp3',
    }],
    artists: [{
      id: 'artist-1',
      name: 'Moonlight Artist',
      genre: 'Afrobeat',
      tracksCount: 1,
      status: 'Active',
    }],
    storageItems: [
      {
        id: 'video-1',
        title: 'Evening Show',
        type: 'video',
        file_url: '/api/uploads/videos/moonlight-video.mp4',
      },
      {
        id: 'picture-1',
        title: 'Moonlight Portrait',
        type: 'image',
        file_url: '/api/uploads/Pic/moonlight-portrait.jpg',
      },
      {
        id: 'unrelated',
        title: 'Different file',
        type: 'video',
        file_url: '/api/uploads/videos/different.mp4',
      },
    ],
  });

  assert.deepEqual(results.tracks.map((track) => track.title), ['Moonlight Song', 'Moonlight Bonus']);
  assert.deepEqual(results.artists.map((artist) => artist.name), ['Moonlight Artist']);
  assert.deepEqual(results.videos.map((video) => video.id), ['video-1']);
  assert.deepEqual(results.pictures.map((picture) => picture.id), ['picture-1']);
});
