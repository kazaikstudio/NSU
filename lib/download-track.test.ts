import test from 'node:test';
import assert from 'node:assert/strict';

import { downloadTrackFile } from './download-track';

const originalFetch = globalThis.fetch;
const originalCreateObjectURL = URL.createObjectURL;
const originalRevokeObjectURL = URL.revokeObjectURL;
const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
const originalDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');

function installBrowserMocks(fetchMock: typeof fetch) {
  let downloadedBlob: Blob | undefined;
  const mockWindow = new EventTarget() as EventTarget & { location: { origin: string } };
  mockWindow.location = { origin: 'https://nollstudios.org' };
  Object.defineProperty(globalThis, 'window', { configurable: true, value: mockWindow });
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: {
      createElement: () => ({
        href: '',
        download: '',
        style: {},
        click() {},
        remove() {},
      }),
      body: { appendChild() {} },
    },
  });
  globalThis.fetch = fetchMock;
  URL.createObjectURL = ((blob: Blob) => {
    downloadedBlob = blob;
    return 'blob:download-test';
  }) as typeof URL.createObjectURL;
  URL.revokeObjectURL = () => {};

  return {
    getDownloadedBlob: () => downloadedBlob,
    restore() {
      globalThis.fetch = originalFetch;
      URL.createObjectURL = originalCreateObjectURL;
      URL.revokeObjectURL = originalRevokeObjectURL;
      if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
      else Reflect.deleteProperty(globalThis, 'window');
      if (originalDocument) Object.defineProperty(globalThis, 'document', originalDocument);
      else Reflect.deleteProperty(globalThis, 'document');
    },
  };
}

test('MP3 downloads include the default thumbnail in their ID3 artwork', async () => {
  const fetchCalls: string[] = [];
  const mocks = installBrowserMocks(async (input) => {
    const url = input.toString();
    fetchCalls.push(url);
    if (url.endsWith('/noll.jpg')) {
      return new Response(new Uint8Array([0xff, 0xd8, 0xff, 0x01]), {
        headers: { 'Content-Type': 'image/jpeg' },
      });
    }

    return new Response(new Uint8Array([0x49, 0x44, 0x33, 0x03, 0x00, 0x00, 0x00, 0x00]), {
      headers: { 'Content-Type': 'audio/mpeg' },
    });
  });

  try {
    const result = await downloadTrackFile({
      url: '/api/audio/test?download=1',
      title: 'Test Song',
    });

    assert.ok(result);
    assert.equal(fetchCalls[1], '/noll.jpg');
    const bytes = new Uint8Array(await mocks.getDownloadedBlob()!.arrayBuffer());
    const tag = new TextDecoder().decode(bytes);
    assert.ok(tag.includes('APIC'));
    assert.ok(bytes.includes(0xff));
  } finally {
    mocks.restore();
  }
});

test('MP3 downloads fail instead of saving without the default thumbnail', async () => {
  const mocks = installBrowserMocks(async (input) => {
    if (input.toString().endsWith('/noll.jpg')) {
      return new Response('Not found', { status: 404 });
    }

    return new Response(new Uint8Array([0x49, 0x44, 0x33, 0x03, 0x00, 0x00, 0x00, 0x00]), {
      headers: { 'Content-Type': 'audio/mpeg' },
    });
  });
  const originalConsoleError = console.error;
  console.error = () => {};
  let downloadStatus: string | undefined;

  try {
    const result = await downloadTrackFile({
      url: '/api/audio/test?download=1',
      title: 'Test Song',
      onStatus: (status) => { downloadStatus = status; },
    });

    assert.equal(result, undefined);
    assert.equal(downloadStatus, 'error');
    assert.equal(mocks.getDownloadedBlob(), undefined);
  } finally {
    console.error = originalConsoleError;
    mocks.restore();
  }
});
