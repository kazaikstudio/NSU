interface AudioPreloadElement {
  currentSrc: string;
  src: string;
  preload: string;
  readyState: number;
  currentTime: number;
  paused: boolean;
  duration: number;
  networkState: number;
  buffered: { length: number; end(index: number): number };
  load(): void;
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
}

const primedElements = new WeakMap<AudioPreloadElement, string>();

const DEFAULT_BUDGET_MS = 4000;
const NETWORK_LOADING = 2;

// How close to the end of the file the buffer must be before we treat it as
// "well loaded" and keep it cached instead of discarding it at the budget.
const FULLY_BUFFERED_MARGIN_SEC = 16;

function isFullyBuffered(audio: AudioPreloadElement) {
  if (audio.readyState < HTMLMediaElement.HAVE_FUTURE_DATA) return false;
  if (!Number.isFinite(audio.duration) || audio.duration <= 0) return false;

  const lastBuffered = audio.buffered.length
    ? audio.buffered.end(audio.buffered.length - 1)
    : 0;
  return lastBuffered >= audio.duration - FULLY_BUFFERED_MARGIN_SEC;
}

export function isSameAudioSource(audio: AudioPreloadElement, url: string) {
  const resolvedUrl = new URL(url, window.location.href).href;
  return audio.currentSrc === resolvedUrl || audio.src === resolvedUrl;
}

// Buffers a track so playback begins instantly on click. Once the file is
// (nearly) completely buffered it is kept warm in the element, so re-clicking
// the track plays instantly without re-downloading. Files that only got a
// partial buffer before the budget fires are released to keep data usage low.
export function primeAudioStart(
  url: string,
  audio: AudioPreloadElement | null,
  opts: { budgetMs?: number } = {}
) {
  if (!audio || !url) return;

  const resolvedUrl = new URL(url, window.location.href).href;
  const sameSource = isSameAudioSource(audio, resolvedUrl);

  if (!audio.paused) return;
  if (sameSource && (audio.readyState > 0 || audio.currentTime > 0)) return;
  if (primedElements.get(audio) === resolvedUrl && sameSource) return;

  primedElements.set(audio, resolvedUrl);
  audio.preload = 'auto';

  // Reload only when changing sources or starting a source that is not already
  // being fetched; load() on an active request aborts and restarts that fetch.
  if (!sameSource) {
    audio.src = resolvedUrl;
    audio.load();
  } else if (audio.networkState !== NETWORK_LOADING) {
    audio.load();
  }
  audio.setAttribute('data-primed-url', resolvedUrl);

  const budgetMs = opts.budgetMs ?? DEFAULT_BUDGET_MS;

  window.setTimeout(() => {
    if (primedElements.get(audio) !== resolvedUrl || !isSameAudioSource(audio, resolvedUrl)) return;

    // Once play() has been requested the element is no longer paused, so an
    // in-use buffer is never discarded.
    if (audio.paused && audio.currentTime === 0) {
      // A fully-buffered track stays cached so the next click starts instantly
      // without waiting on the network again.
      if (isFullyBuffered(audio)) return;

      // Forget the prime so a later hover re-primes this track instead of
      // leaving the click to restart the download from scratch.
      primedElements.delete(audio);
      audio.removeAttribute('data-primed-url');
      audio.preload = 'none';
      audio.load();
    }
  }, budgetMs);
}