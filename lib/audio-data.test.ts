import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchAudioData } from './audio-data';

test('static audio data replaces a stale non-empty browser cache', async () => {
  const savedFetch = globalThis.fetch;
  const savedStaticExport = process.env.NEXT_PUBLIC_STATIC_EXPORT;
  const savedBasePath = process.env.NEXT_PUBLIC_BASE_PATH;
  const savedWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const storedValues = new Map<string, string>();
  const localStorage = {
    getItem: (key: string) => storedValues.get(key) ?? null,
    setItem: (key: string, value: string) => storedValues.set(key, value),
    removeItem: (key: string) => storedValues.delete(key),
    clear: () => storedValues.clear(),
    key: (index: number) => Array.from(storedValues.keys())[index] ?? null,
    get length() {
      return storedValues.size;
    },
  };

  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { localStorage },
  });
  process.env.NEXT_PUBLIC_STATIC_EXPORT = '1';
  process.env.NEXT_PUBLIC_BASE_PATH = '';
  storedValues.set(
    'nsu-cache:audio:shared-data',
    JSON.stringify({
      savedAt: Date.now(),
      value: {
        tracks: [{ id: 'old-track', title: 'Old track' }],
        storageItems: [],
        fallback: false,
      },
    }),
  );
  globalThis.fetch = async (input: RequestInfo | URL) => {
    const file = String(input).split('/').pop();
    const rows =
      file === 'artists.json'
        ? [{ id: 'artist-1', name: 'Artist' }]
        : file === 'artist_media.json'
          ? [{
              id: 'new-track',
              artist_id: 'artist-1',
              kind: 'track',
              title: 'New track',
              file_name: 'new-track.mp3',
              file_url: '/api/uploads/Audios/new-track.mp3',
              created_at: '2026-12-01T18:21:46.473Z',
            }]
          : [];
    return new Response(JSON.stringify({ rows }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };

  try {
    const result = await fetchAudioData();
    assert.deepEqual(result.tracks.map((track) => track.id), ['new-track']);
    assert.deepEqual(
      JSON.parse(storedValues.get('nsu-cache:audio:shared-data') || '{}').value.tracks.map(
        (track: { id: string }) => track.id,
      ),
      ['new-track'],
    );
  } finally {
    globalThis.fetch = savedFetch;
    if (savedStaticExport === undefined) delete process.env.NEXT_PUBLIC_STATIC_EXPORT;
    else process.env.NEXT_PUBLIC_STATIC_EXPORT = savedStaticExport;
    if (savedBasePath === undefined) delete process.env.NEXT_PUBLIC_BASE_PATH;
    else process.env.NEXT_PUBLIC_BASE_PATH = savedBasePath;
    if (savedWindow) Object.defineProperty(globalThis, 'window', savedWindow);
    else Reflect.deleteProperty(globalThis, 'window');
  }
});
