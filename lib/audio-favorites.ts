const FAVORITES_STORAGE_KEY = 'nsu-audio-favorites';
const EMPTY_FAVORITES: ReadonlySet<string> = new Set<string>();

const listeners = new Set<() => void>();
let cachedRaw: string | null | undefined;
let cachedFavorites: ReadonlySet<string> = EMPTY_FAVORITES;

function readRawFavorites() {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage.getItem(FAVORITES_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function subscribeAudioFavorites(listener: () => void) {
  listeners.add(listener);
  if (typeof window !== 'undefined') {
    window.addEventListener('storage', listener);
  }
  return () => {
    listeners.delete(listener);
    if (typeof window !== 'undefined') {
      window.removeEventListener('storage', listener);
    }
  };
}

export function getAudioFavorites(): ReadonlySet<string> {
  const raw = readRawFavorites();
  if (raw === cachedRaw) return cachedFavorites;

  cachedRaw = raw;
  if (!raw) {
    cachedFavorites = EMPTY_FAVORITES;
    return cachedFavorites;
  }

  try {
    const parsed: unknown = JSON.parse(raw);
    cachedFavorites = Array.isArray(parsed)
      ? new Set(parsed.filter((id): id is string => typeof id === 'string'))
      : EMPTY_FAVORITES;
  } catch {
    cachedFavorites = EMPTY_FAVORITES;
  }

  return cachedFavorites;
}

export function getServerAudioFavorites(): ReadonlySet<string> {
  return EMPTY_FAVORITES;
}

export function toggleAudioFavorite(id: string) {
  if (!id || typeof window === 'undefined') return;

  const next = new Set(getAudioFavorites());
  if (next.has(id)) next.delete(id);
  else next.add(id);

  const raw = JSON.stringify([...next]);
  try {
    window.localStorage.setItem(FAVORITES_STORAGE_KEY, raw);
  } catch {
    // Keep the in-memory favorites when storage is unavailable.
  }

  cachedRaw = raw;
  cachedFavorites = next;
  listeners.forEach((listener) => listener());
}
