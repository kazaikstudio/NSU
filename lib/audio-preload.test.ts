import test from 'node:test';
import assert from 'node:assert/strict';

import { isSameAudioSource, primeAudioStart } from './audio-preload';

const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');

function installWindowMock() {
  const callbacks: (() => void)[] = [];
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      location: { href: 'https://nollstudios.org/' },
      setTimeout: (callback: () => void) => {
        callbacks.push(callback);
        return callbacks.length;
      },
    },
  });

  return {
    callbacks,
    restore() {
      if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
      else Reflect.deleteProperty(globalThis, 'window');
    },
  };
}

function createAudio() {
  let loadCount = 0;
  const audio = {
    currentSrc: '',
    src: '',
    preload: 'none',
    readyState: 0,
    currentTime: 0,
    paused: true,
    duration: 0,
    networkState: 0,
    buffered: { length: 0, end: () => 0 },
    load: () => { loadCount += 1; },
    setAttribute() {},
    removeAttribute() {},
  };

  return { audio, getLoadCount: () => loadCount };
}

test('relative URLs match an element currentSrc without restarting its request', () => {
  const mocks = installWindowMock();
  const { audio, getLoadCount } = createAudio();
  audio.src = 'https://nollstudios.org/api/dashboard/media/track-1';
  audio.currentSrc = audio.src;
  audio.networkState = 2;

  try {
    assert.equal(isSameAudioSource(audio, '/api/dashboard/media/track-1'), true);
    primeAudioStart('/api/dashboard/media/track-1', audio);
    assert.equal(getLoadCount(), 0);
    assert.equal(audio.preload, 'auto');
  } finally {
    mocks.restore();
  }
});

test('the same track can be primed independently by separate audio elements', () => {
  const mocks = installWindowMock();
  const first = createAudio();
  const second = createAudio();

  try {
    primeAudioStart('/api/dashboard/media/track-1', first.audio);
    primeAudioStart('/api/dashboard/media/track-1', second.audio);

    assert.equal(first.getLoadCount(), 1);
    assert.equal(second.getLoadCount(), 1);
  } finally {
    mocks.restore();
  }
});

test('an old preload timer does not reset a newer track on the same element', () => {
  const mocks = installWindowMock();
  const { audio, getLoadCount } = createAudio();

  try {
    primeAudioStart('/api/dashboard/media/track-1', audio);
    audio.src = 'https://nollstudios.org/api/dashboard/media/track-2';
    const loadsBeforeTimer = getLoadCount();
    mocks.callbacks[0]();

    assert.equal(audio.src, 'https://nollstudios.org/api/dashboard/media/track-2');
    assert.equal(getLoadCount(), loadsBeforeTimer);
  } finally {
    mocks.restore();
  }
});
