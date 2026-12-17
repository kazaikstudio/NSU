import { clearNowPlaying, reportNowPlaying } from './audio-now-playing';
import { primeAudioStart } from './audio-preload';

export interface EngineTrack {
  src: string;
  title: string;
  artist?: string;
  thumbnailUrl?: string;
}

export interface AudioEngineState {
  track: EngineTrack | null;
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  volume: number;
  muted: boolean;
}

type EngineStateListener = () => void;
type EngineEndedListener = (src: string) => void;

const SOURCE_KEY = 'global-audio-engine';
const INITIAL_STATE: AudioEngineState = {
  track: null,
  isPlaying: false,
  currentTime: 0,
  duration: 0,
  volume: 1,
  muted: false,
};

let audio: HTMLAudioElement | null = null;
let preloadAudio: HTMLAudioElement | null = null;
let currentTrack: EngineTrack | null = null;
let state: AudioEngineState = INITIAL_STATE;
let pendingSeek: number | null = null;

const stateListeners = new Set<EngineStateListener>();
const endedListeners = new Set<EngineEndedListener>();
const savedPositions = new Map<string, number>();

function finiteDuration(value: number) {
  return Number.isFinite(value) && value > 0 ? value : 0;
}

function setState(patch: Partial<AudioEngineState>) {
  state = { ...state, ...patch };
  stateListeners.forEach((listener) => listener());
}

function reportCurrent() {
  const element = audio;
  const track = currentTrack;
  if (!element || !track) return;

  const duration = finiteDuration(element.duration);
  reportNowPlaying(
    {
      src: track.src,
      currentTime:
        pendingSeek != null && element.readyState < 1 ? pendingSeek : element.currentTime,
      isPlaying: !element.paused && !element.ended,
      title: track.title || 'Untitled Track',
      artist: track.artist,
      thumbnailUrl: track.thumbnailUrl,
      duration: duration || undefined,
    },
    SOURCE_KEY
  );
}

function seekEngineInternal(element: HTMLAudioElement, time: number) {
  const target = Number.isFinite(time) ? Math.max(0, time) : 0;
  if (element.readyState >= 1) {
    const duration = finiteDuration(element.duration);
    const clamped = duration > 0 ? Math.min(target, Math.max(0, duration - 0.05)) : target;
    try {
      element.currentTime = clamped;
    } catch {
      // Some browsers reject seeks before the stream is ready.
    }
    pendingSeek = null;
    setState({ currentTime: clamped });
  } else {
    pendingSeek = target;
    setState({ currentTime: target });
  }
}

function applyPendingSeek(element: HTMLAudioElement) {
  if (pendingSeek == null) return;
  const target = pendingSeek;
  pendingSeek = null;
  seekEngineInternal(element, target);
  reportCurrent();
}

function ensureAudio(): HTMLAudioElement | null {
  if (typeof window === 'undefined') return null;
  if (audio) return audio;

  const element = new Audio();
  element.preload = 'none';
  element.volume = state.volume;
  element.muted = state.muted;
  audio = element;

  element.addEventListener('play', () => {
    if (element.paused) return;
    setState({ isPlaying: true, track: currentTrack });
    reportCurrent();
  });

  element.addEventListener('pause', () => {
    // Ignore stale pause events emitted while swapping sources.
    if (!element.paused) return;
    if (currentTrack && !element.ended) {
      const duration = finiteDuration(element.duration);
      if (!(duration > 0 && element.currentTime >= duration - 0.05)) {
        savedPositions.set(currentTrack.src, element.currentTime);
      }
    }
    setState({ isPlaying: false });
    reportCurrent();
  });

  element.addEventListener('timeupdate', () => {
    if (currentTrack && Number.isFinite(element.currentTime)) {
      savedPositions.set(currentTrack.src, element.currentTime);
    }
    setState({
      currentTime: element.currentTime,
      duration: finiteDuration(element.duration),
    });
    reportCurrent();
  });

  element.addEventListener('loadedmetadata', () => {
    setState({ duration: finiteDuration(element.duration) });
    applyPendingSeek(element);
  });

  element.addEventListener('durationchange', () => {
    setState({ duration: finiteDuration(element.duration) });
  });

  element.addEventListener('ended', () => {
    if (!element.ended) return;
    const endedTrack = currentTrack;
    pendingSeek = null;
    if (endedTrack) {
      savedPositions.delete(endedTrack.src);
      clearNowPlaying(endedTrack.src);
    }
    setState({ isPlaying: false, currentTime: 0 });
    if (endedTrack) {
      endedListeners.forEach((listener) => listener(endedTrack.src));
    }
  });

  // Pause the shared engine whenever some other audio/video element starts
  // playing (featured cards, video players, etc.).
  window.addEventListener(
    'play',
    (event) => {
      if (event.target !== element && !element.paused) {
        element.pause();
      }
    },
    true
  );

  return element;
}

function mergeTrack(existing: EngineTrack | null, next: EngineTrack): EngineTrack {
  if (!existing) return { ...next };
  return {
    ...existing,
    ...next,
    title: next.title || existing.title || 'Untitled Track',
    artist: next.artist ?? existing.artist,
    thumbnailUrl: next.thumbnailUrl ?? existing.thumbnailUrl,
  };
}

export function getEngineState(): AudioEngineState {
  return state;
}

export function getEngineServerState(): AudioEngineState {
  return INITIAL_STATE;
}

export function subscribeEngineState(listener: EngineStateListener): () => void {
  stateListeners.add(listener);
  return () => {
    stateListeners.delete(listener);
  };
}

export function subscribeEngineEnded(listener: EngineEndedListener): () => void {
  endedListeners.add(listener);
  return () => {
    endedListeners.delete(listener);
  };
}

export function playEngineTrack(
  track: EngineTrack,
  options: { startTime?: number; restart?: boolean; resumeCached?: boolean } = {}
) {
  const element = ensureAudio();
  if (!element || !track?.src) return;

  const src = track.src;
  const sameSrc = currentTrack?.src === src;

  if (sameSrc) {
    currentTrack = mergeTrack(currentTrack, track);
    if (options.restart) {
      seekEngineInternal(element, 0);
    } else if (typeof options.startTime === 'number' && options.startTime > 0) {
      seekEngineInternal(element, options.startTime);
    }
    setState({ track: currentTrack });

    if (element.paused) {
      const duration = finiteDuration(element.duration);
      const atEnd =
        element.ended ||
        (duration > 0 &&
          element.currentTime >= duration - 0.05 &&
          !options.startTime &&
          !options.restart);
      if (atEnd) {
        seekEngineInternal(element, 0);
      }
      void element.play().catch((error) => {
        if (error instanceof DOMException && error.name === 'AbortError') return;
        setState({ isPlaying: false });
        reportCurrent();
      });
    }
    reportCurrent();
    return;
  }

  if (currentTrack?.src) {
    savedPositions.set(currentTrack.src, element.currentTime);
    clearNowPlaying(currentTrack.src);
  }

  currentTrack = mergeTrack(null, track);
  const cached = savedPositions.get(src);
  const initial =
    typeof options.startTime === 'number'
      ? options.startTime
      : options.resumeCached && typeof cached === 'number'
        ? cached
        : 0;

  pendingSeek = initial > 0 ? initial : null;
  element.preload = 'auto';
  element.src = src;
  setState({
    track: currentTrack,
    isPlaying: true,
    currentTime: Math.max(0, initial),
    duration: 0,
  });
  void element.play().catch((error) => {
    if (error instanceof DOMException && error.name === 'AbortError') return;
    setState({ isPlaying: false });
    reportCurrent();
  });
  reportCurrent();
}

export function resumeEngine() {
  const element = ensureAudio();
  if (!element || !currentTrack) return;
  const duration = finiteDuration(element.duration);
  if (
    element.ended ||
    (duration > 0 && element.currentTime >= duration - 0.05)
  ) {
    seekEngineInternal(element, 0);
  }
  void element.play().catch((error) => {
    if (error instanceof DOMException && error.name === 'AbortError') return;
    setState({ isPlaying: false });
    reportCurrent();
  });
}

export function pauseEngine() {
  const element = ensureAudio();
  if (!element) return;
  element.pause();
}

export function stopEngine() {
  const element = ensureAudio();
  if (!element) return;

  element.pause();
  if (currentTrack?.src) {
    savedPositions.delete(currentTrack.src);
  }
  pendingSeek = null;
  try {
    element.currentTime = 0;
  } catch {
    // Seeking may fail before metadata loads; state below still resets.
  }
  setState({ isPlaying: false, currentTime: 0 });
  reportCurrent();
}

export function setEngineVolume(value: number) {
  const next = Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 1;
  const element = ensureAudio();
  if (element) {
    element.volume = next;
    if (next > 0 && element.muted) element.muted = false;
  }
  setState({ volume: next, muted: next > 0 ? false : state.muted });
}

export function toggleEngineMute() {
  const element = ensureAudio();
  const shouldUnmute = state.muted || state.volume === 0;
  if (shouldUnmute) {
    const nextVolume = state.volume === 0 ? 1 : state.volume;
    if (element) {
      element.muted = false;
      element.volume = nextVolume;
    }
    setState({ muted: false, volume: nextVolume });
    return;
  }
  if (element) element.muted = true;
  setState({ muted: true });
}

export function seekEngine(time: number) {
  const element = ensureAudio();
  if (!element) return;
  seekEngineInternal(element, time);
  reportCurrent();
}

export function primeEngineAudio(src: string) {
  if (typeof window === 'undefined' || !src) return;
  if (currentTrack?.src === src) return;
  if (!preloadAudio) preloadAudio = new Audio();
  primeAudioStart(src, preloadAudio);
}
