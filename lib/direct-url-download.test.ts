import test from 'node:test';
import assert from 'node:assert/strict';

import { startDirectUrlDownload } from './direct-url-download';

test('same-origin media downloads fetch the asset directly', async () => {
  const originalFetch = globalThis.fetch;
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  let requestedUrl = '';

  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { location: { href: 'https://example.com/NSU/pictures/', origin: 'https://example.com' } },
  });
  globalThis.fetch = async (input) => {
    requestedUrl = String(input);
    return new Response(new Uint8Array([1]), { headers: { 'content-type': 'image/png' } });
  };

  try {
    const result = await startDirectUrlDownload({
      sourceUrl: 'https://example.com/NSU/api/uploads/image.png',
      onProgress: () => undefined,
    });

    assert.equal(requestedUrl, 'https://example.com/NSU/api/uploads/image.png');
    assert.equal(result.contentType, 'image/png');
    assert.equal(result.blob.size, 1);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
    else Reflect.deleteProperty(globalThis, 'window');
  }
});
