'use client';

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import Image from 'next/image';
import {
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronUp,
  Download,
  Heart,
  Loader2,
  Mic2,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  Square,
  Volume1,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  closeAudioPlayer,
  playerTrackFor,
  subscribeAudioPlayer,
  subscribePlaybackToggle,
  type PlayerOpenPayload,
  type PlayerTrack,
} from '@/lib/audio-player';
import { fetchAudioData } from '@/lib/audio-data';
import {
  getAudioFavorites,
  getServerAudioFavorites,
  subscribeAudioFavorites,
  toggleAudioFavorite,
} from '@/lib/audio-favorites';
import { downloadTrackFile } from '@/lib/download-track';
import { buildAudioDownloadName } from '@/lib/download';
import { extractStoredFileId } from '@/lib/media-url';
import {
  getEngineServerState,
  getEngineState,
  pauseEngine,
  playEngineTrack,
  resumeEngine,
  seekEngine,
  setEngineVolume,
  stopEngine,
  subscribeEngineEnded,
  subscribeEngineState,
  toggleEngineMute,
} from '@/lib/audio-engine';

function formatTime(seconds: number) {
  if (!Number.isFinite(seconds) || seconds <= 0) return '0:00';
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${secs < 10 ? '0' : ''}${secs}`;
}

export function extractFileId(src: string) {
  if (!src) return null;

  const directMatch = extractStoredFileId(src);
  if (directMatch) return directMatch;

  const fallbackMatch = src.match(/[?&]id=([^&]+)/i);
  if (!fallbackMatch?.[1]) return null;

  try {
    return decodeURIComponent(fallbackMatch[1]);
  } catch {
    return fallbackMatch[1];
  }
}

function getPlayableSrc(url: string) {
  const match = url.match(/[?&]id=([^&]+)/);
  const resolved = match?.[1] ? `/api/dashboard/media/${match[1]}` : url;
  const basePath = (process.env.NEXT_PUBLIC_BASE_PATH || '').replace(/\/$/, '');
  if (basePath && resolved.startsWith('/') && !resolved.startsWith(`${basePath}/`)) {
    return `${basePath}${resolved}`;
  }
  return resolved;
}

function getPlaylistThumbnail(url?: string | null) {
  if (!url) return undefined;
  const match = url.match(/\/d\/([a-zA-Z0-9_-]+)|[?&]id=([a-zA-Z0-9_-]+)/);
  const fileId = match ? match[1] || match[2] : null;
  return fileId ? `https://drive.google.com/thumbnail?id=${fileId}&sz=w400` : url;
}

function getPrimaryArtistName(artist?: string | null) {
  const raw = (artist || '').trim();
  if (!raw) return 'Unknown Artist';
  const [primary] = raw.split(/\s+(?:ft\.?|feat\.?|featuring)\s+/i);
  return primary?.trim() || raw;
}

export default function NollPlayer() {
  const payloadRef = useRef<PlayerOpenPayload | null>(null);
  const allTracksRef = useRef<PlayerTrack[]>([]);
  const queueRef = useRef<PlayerTrack[]>([]);
  const indexRef = useRef(0);
  const trackRef = useRef<PlayerTrack | null>(null);
  const activePlaylistItemRef = useRef<HTMLButtonElement | null>(null);

  const [payload, setPayload] = useState<PlayerOpenPayload | null>(null);
  const [track, setTrack] = useState<PlayerTrack | null>(null);
  const [allTracks, setAllTracks] = useState<PlayerTrack[]>([]);
  const [selectedArtist, setSelectedArtist] = useState<string | null>(null);
  const [selectedFavorites, setSelectedFavorites] = useState(false);
  const [activeTab, setActiveTab] = useState<'queue' | 'artists' | 'favorites'>('queue');
  const [queue, setQueue] = useState<PlayerTrack[]>([]);
  const [queueIndex, setQueueIndex] = useState(0);
  const [isSeeking, setIsSeeking] = useState(false);
  const [scrubTime, setScrubTime] = useState(0);
  const [isShuffle, setIsShuffle] = useState(false);
  const [repeatMode, setRepeatMode] = useState<'off' | 'all' | 'one'>('off');
  const [downloadStatus, setDownloadStatus] = useState<'idle' | 'downloading' | 'done' | 'error'>('idle');
  const [isFavoritesSheetOpen, setIsFavoritesSheetOpen] = useState(false);
  const downloadTimerRef = useRef<number | null>(null);
  const volumeSliderRef = useRef<HTMLInputElement | null>(null);

  const engineState = useSyncExternalStore(
    subscribeEngineState,
    getEngineState,
    getEngineServerState
  );
  const favorites = useSyncExternalStore(
    subscribeAudioFavorites,
    getAudioFavorites,
    getServerAudioFavorites
  );
  const engineMatchesTrack = Boolean(track && engineState.track?.src === track.src);
  const isEffectivelyPlaying = engineMatchesTrack && engineState.isPlaying;
  const currentTime = engineMatchesTrack ? engineState.currentTime : 0;
  const duration = engineMatchesTrack ? engineState.duration : 0;

  const artists = useMemo(() => {
    const map = new Map<string, { name: string; count: number; profileUrl?: string }>();
    for (const item of allTracks) {
      const name = getPrimaryArtistName(item.artist);
      const profileUrl = item.artistProfileUrl
        ? getPlaylistThumbnail(item.artistProfileUrl)
        : undefined;
      const existing = map.get(name);
      if (existing) {
        existing.count += 1;
        if (!existing.profileUrl) {
          existing.profileUrl = profileUrl || item.thumbnailUrl;
        }
      } else {
        map.set(name, {
          name,
          count: 1,
          profileUrl: profileUrl || item.thumbnailUrl,
        });
      }
    }
    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [allTracks]);

  const favoriteTracks = useMemo(
    () => allTracks.filter((item) => favorites.has(item.id)),
    [allTracks, favorites]
  );

  const playTrack = useCallback((target: PlayerTrack, startTime = 0) => {
    trackRef.current = target;
    setIsSeeking(false);
    setScrubTime(0);
    playEngineTrack(target, { startTime });
  }, []);

  const playAt = useCallback(
    (index: number, list = queueRef.current) => {
      const bounded = Math.max(0, Math.min(index, list.length - 1));
      const target = list[bounded];
      if (!target) return;
      indexRef.current = bounded;
      setQueueIndex(bounded);
      setTrack(target);
      setDownloadStatus('idle');
      playTrack(target, 0);
    },
    [playTrack]
  );

  const handleSelectArtist = useCallback(
    (artistName: string | null) => {
      setSelectedArtist(artistName);
      setSelectedFavorites(false);

      const source = allTracksRef.current;
      const filtered =
        artistName === null
          ? source
          : source.filter((item) => getPrimaryArtistName(item.artist) === artistName);

      if (filtered.length === 0) return;

      const current = trackRef.current;
      const existingIndex = current
        ? filtered.findIndex((item) => item.id === current.id || item.src === current.src)
        : -1;

      queueRef.current = filtered;
      setQueue(filtered);
      setActiveTab('queue');

      if (existingIndex >= 0) {
        indexRef.current = existingIndex;
        setQueueIndex(existingIndex);
      } else {
        playAt(0, filtered);
      }
    },
    [playAt]
  );

  const handleSelectFavorite = useCallback(
    (index: number) => {
      const filtered = allTracksRef.current.filter((item) => favorites.has(item.id));
      if (filtered.length === 0) return;

      const bounded = Math.max(0, Math.min(index, filtered.length - 1));

      setSelectedArtist(null);
      setSelectedFavorites(true);
      queueRef.current = filtered;
      setQueue(filtered);
      setActiveTab('queue');
      setIsFavoritesSheetOpen(false);
      playAt(bounded, filtered);
    },
    [favorites, playAt]
  );

  const handleOpen = useCallback(
    (next: PlayerOpenPayload | null) => {
      payloadRef.current = next;
      setPayload(next);
      if (!next) {
        setIsFavoritesSheetOpen(false);
        return;
      }

      const nextQueue = next.queue ?? [next.track];
      const matchedIndex = next.track
        ? nextQueue.findIndex(
            (entry) => entry.id === next.track.id || entry.src === next.track.src
          )
        : -1;
      const navIndex =
        nextQueue.length === 0
          ? 0
          : matchedIndex >= 0
            ? matchedIndex
            : Math.max(0, Math.min(next.queueIndex ?? 0, nextQueue.length - 1));

      allTracksRef.current = nextQueue;
      queueRef.current = nextQueue;
      indexRef.current = navIndex;
      trackRef.current = next.track;

      setSelectedArtist(null);
      setSelectedFavorites(false);
      setActiveTab('queue');
      setAllTracks(nextQueue);
      setQueue(nextQueue);
      setQueueIndex(navIndex);
      setTrack(next.track);
      setDownloadStatus('idle');

      const engine = getEngineState();
      if (engine.track?.src === next.track.src) {
        return;
      }

      playTrack(next.track, 0);
    },
    [playTrack]
  );

  useEffect(() => {
    return subscribeAudioPlayer(handleOpen);
  }, [handleOpen]);

  useEffect(() => {
    if (!payload) return;
    let cancelled = false;

    const loadFullPlaylist = async () => {
      try {
        const data = await fetchAudioData();
        if (cancelled) return;

        const sourceTracks = Array.isArray(data.tracks) ? data.tracks : [];
        const fetchedTracks = sourceTracks
          .filter((item) => Boolean(item.fileUrl))
          .map((item) =>
            playerTrackFor(item.id, item.title, getPlayableSrc(item.fileUrl), {
              artist: item.featuredArtistName
                ? `${item.artistName} ft ${item.featuredArtistName}`
                : item.artistName,
              thumbnailUrl: getPlaylistThumbnail(item.thumbnailUrl),
              artistProfileUrl: item.artistProfileUrl ?? undefined,
              fileUrl: item.fileUrl,
              fileName: item.fileName,
              playCount: item.playCount,
              downloadCount: item.downloadCount,
            })
          );

        if (fetchedTracks.length === 0) return;

        const current = trackRef.current ?? payload.track;
        let masterList = fetchedTracks;
        const hasCurrent = fetchedTracks.some(
          (item) => item.id === current.id || item.src === current.src
        );

        if (!hasCurrent) {
          masterList = [current, ...fetchedTracks];
        }

        allTracksRef.current = masterList;
        setAllTracks(masterList);

        const activeIndex = masterList.findIndex(
          (item) => item.id === current.id || item.src === current.src
        );
        const boundedIndex = activeIndex >= 0 ? activeIndex : 0;

        queueRef.current = masterList;
        indexRef.current = boundedIndex;
        setQueue(masterList);
        setQueueIndex(boundedIndex);
      } catch {
        // Keep the queue supplied by the opener as a fallback.
      }
    };

    void loadFullPlaylist();
    return () => {
      cancelled = true;
    };
  }, [payload]);

  useEffect(() => {
    if (!payload || activeTab !== 'queue') return;
    activePlaylistItemRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [payload, activeTab, queueIndex, queue]);

  const pickShuffleIndex = () => {
    const len = queueRef.current.length;
    if (len <= 1) return 0;
    let next = indexRef.current;
    while (next === indexRef.current) {
      next = Math.floor(Math.random() * len);
    }
    return next;
  };

  const handleEnded = useCallback(() => {
    if (repeatMode === 'one') {
      playAt(indexRef.current);
      return;
    }
    if (indexRef.current < queueRef.current.length - 1) {
      playAt(indexRef.current + 1);
    } else if (repeatMode === 'all' && queueRef.current.length > 0) {
      playAt(0);
    }
  }, [playAt, repeatMode]);

  const handleEndedRef = useRef(handleEnded);
  useEffect(() => {
    handleEndedRef.current = handleEnded;
  }, [handleEnded]);

  useEffect(() => {
    return subscribeEngineEnded((endedSrc) => {
      if (!payloadRef.current) return;
      if (trackRef.current && endedSrc !== trackRef.current.src) return;
      handleEndedRef.current();
    });
  }, []);

  const handlePrev = () => {
    if (currentTime > 3) {
      seekEngine(0);
      return;
    }
    if (isShuffle && queue.length > 1) {
      playAt(pickShuffleIndex());
      return;
    }
    playAt(queueIndex - 1);
  };

  const handleNext = () => {
    if (queue.length === 0) return;
    if (isShuffle && queue.length > 1) {
      playAt(pickShuffleIndex());
      return;
    }
    if (queueIndex < queue.length - 1) {
      playAt(queueIndex + 1);
      return;
    }
    if (repeatMode === 'all') {
      playAt(0);
    }
  };

  const handleToggleShuffle = () => setIsShuffle((prev) => !prev);

  const handleToggleRepeat = () => {
    setRepeatMode((prev) => (prev === 'off' ? 'all' : prev === 'all' ? 'one' : 'off'));
  };

  const handleTogglePlay = () => {
    if (!track) return;
    const engine = getEngineState();

    if (engine.track?.src !== track.src) {
      playTrack(track, 0);
      return;
    }

    if (engine.isPlaying) {
      pauseEngine();
    } else {
      resumeEngine();
    }
  };

  const handleStop = () => {
    stopEngine();
    setIsSeeking(false);
    setScrubTime(0);
  };

  const handleToggleMute = () => {
    toggleEngineMute();
  };

  const handleVolumeChange = (value: number) => {
    setEngineVolume(value);
  };

  const handleClose = useCallback(() => {
    setIsFavoritesSheetOpen(false);
    closeAudioPlayer();
  }, []);

  useEffect(() => {
    if (!payload) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') handleClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [payload, handleClose]);

  useEffect(() => {
    return subscribePlaybackToggle((src) => {
      const engine = getEngineState();
      if (trackRef.current?.src !== src) {
        const index = queueRef.current.findIndex((entry) => entry.src === src);
        if (index !== -1) playAt(index);
        return;
      }
      if (engine.isPlaying) {
        pauseEngine();
      } else {
        resumeEngine();
      }
    });
  }, [playAt]);

  useEffect(() => {
    return () => {
      if (downloadTimerRef.current) {
        window.clearTimeout(downloadTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    const slider = volumeSliderRef.current;
    if (!slider) return;

    const handleWheel = (event: WheelEvent) => {
      if (event.deltaY === 0) return;
      event.preventDefault();
      const engine = getEngineState();
      const current = engine.muted ? 0 : engine.volume;
      const direction = event.deltaY < 0 ? 1 : -1;
      const next = Math.round(Math.min(1, Math.max(0, current + direction * 0.05)) * 100) / 100;
      setEngineVolume(next);
    };

    slider.addEventListener('wheel', handleWheel, { passive: false });
    return () => slider.removeEventListener('wheel', handleWheel);
  }, [payload, track]);

  const downloadFileName = track
    ? buildAudioDownloadName(track.title || 'Untitled Track', track.artist)
    : '';
  const downloadUrl = (() => {
    if (!track) return undefined;
    const sourceUrl = track.fileUrl || track.src;
    if (!sourceUrl) return undefined;
    const fileId = extractStoredFileId(sourceUrl);
    if (!fileId) return sourceUrl;
    const params = new URLSearchParams({
      download: '1',
      filename: downloadFileName,
      title: track.title || '',
    });
    if (track.artist) params.set('artist', track.artist);
    return `/api/dashboard/media/${encodeURIComponent(fileId)}?${params.toString()}`;
  })();

  const handleDownload = async () => {
    if (!track || !downloadUrl || downloadStatus === 'downloading') return;

    setDownloadStatus('downloading');
    const result = await downloadTrackFile({
      url: downloadUrl,
      title: track.title || 'Untitled Track',
      artist: track.artist,
      fileName: downloadFileName,
      src: track.src,
      onStatus: (status) => {
        setDownloadStatus(status);
        if (status === 'done' || status === 'error') {
          if (downloadTimerRef.current) {
            window.clearTimeout(downloadTimerRef.current);
          }
          downloadTimerRef.current = window.setTimeout(() => {
            setDownloadStatus('idle');
          }, status === 'done' ? 1800 : 2200);
        }
      },
    });

    if (result) {
      setDownloadStatus('done');
    } else {
      setDownloadStatus((prev) => (prev === 'downloading' ? 'idle' : prev));
    }
  };

  const isOpen = Boolean(payload && track);
  const isFavorite = Boolean(track && favorites.has(track.id));
  const handleToggleFavorite = () => {
    if (track) toggleAudioFavorite(track.id);
  };
  const hasMultipleTracks = isOpen && queue.length > 1;
  const displayTime = isSeeking ? scrubTime : currentTime;
  const progressPercent = (displayTime / (duration > 0 ? duration : 1)) * 100;
  const isMuted = engineState.muted || engineState.volume === 0;
  const effectiveVolume = isMuted ? 0 : engineState.volume;
  const volumePercent = Math.round(effectiveVolume * 100);

  const commitSeek = (value: number) => {
    const nextTime = Number.isFinite(value) ? value : scrubTime;
    seekEngine(nextTime);
    setScrubTime(nextTime);
    setIsSeeking(false);
  };

  return (
    <>
      {payload && track && (
        <div className="fixed inset-0 z-100 flex h-dvh animate-[player-overlay-in_220ms_ease-out] flex-col overflow-hidden bg-backnav text-primary overscroll-none lg:inset-0 lg:h-dvh">
          {/* Subtle YouTube Music–style ambient backdrop derived from cover art */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={track.thumbnailUrl || '/noll.jpg'}
            alt=""
            className="pointer-events-none absolute inset-0 h-full w-full scale-110 object-cover opacity-25 blur-[100px] dark:opacity-15"
          />
          <div
            aria-hidden
            className="pointer-events-none absolute inset-0 bg-linear-to-b from-white/60 via-backnav/85 to-backnav dark:from-black/40"
          />

          {/* Main Shell */}
          <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden px-5 pt-[calc(.75rem+env(safe-area-inset-top))] pb-[calc(4.75rem+env(safe-area-inset-bottom))] sm:px-8 sm:pt-7 lg:px-14 lg:pt-8 lg:pb-6">
            <div className="mx-auto flex min-h-0 w-full max-w-md flex-1 flex-col lg:max-w-360">
              {/* Mobile Top Bar */}
              <header className="grid shrink-0 grid-cols-[1fr_auto_1fr] items-center pb-4 lg:hidden">
                <button
                  type="button"
                  onClick={handleClose}
                  aria-label="Close full screen player"
                  className="flex h-10 w-10 items-center justify-center justify-self-start rounded-full text-primary/80 transition-colors hover:bg-card1/10 hover:text-primary active:scale-95"
                >
                  <ChevronLeft className="h-6 w-6" />
                </button>

                <span className="justify-self-center text-xs font-medium tracking-wider text-secondry/70 uppercase">
                  {isEffectivelyPlaying ? 'Now Playing' : 'Paused'}
                </span>

                <div className="flex items-center gap-0.5 justify-self-end">
                  {downloadUrl ? (
                    <button
                      type="button"
                      onClick={handleDownload}
                      disabled={downloadStatus === 'downloading'}
                      aria-label={`Download ${track.title || 'current track'}`}
                      className="flex h-10 w-10 items-center justify-center rounded-full text-secondry/70 transition-colors hover:bg-card1/10 hover:text-primary active:scale-95 disabled:opacity-60"
                    >
                      {downloadStatus === 'downloading' ? (
                        <Loader2 className="h-5 w-5 animate-spin text-navlink" />
                      ) : downloadStatus === 'done' ? (
                        <Check className="h-5 w-5 text-glow" />
                      ) : (
                        <Download className="h-5 w-5" />
                      )}
                    </button>
                  ) : null}
                </div>
              </header>

              {/* Mobile Artwork & Metadata (< lg) */}
              <div className="flex min-h-0 flex-1 flex-col justify-start lg:hidden">
                <div className="mt-6 flex w-full flex-col items-center">
                  <div className="relative aspect-square w-full max-w-[360px] overflow-hidden rounded-lg bg-mrow/40 shadow-2xl shadow-black/25 dark:shadow-black/70">
                    <Image
                      fill
                      unoptimized
                      src={track.thumbnailUrl || '/noll.jpg'}
                      alt={track.title}
                      sizes="360px"
                      className="object-cover"
                    />
                  </div>

                  <div className="mt-7 flex w-full items-center justify-between">
                    <div className="min-w-0 pr-4">
                      <h2 className="truncate text-2xl font-bold tracking-tight text-primary">
                        {track.title || 'Untitled Track'}
                      </h2>
                      <p className="mt-1 truncate text-sm text-secondry/70">
                        {track.artist || 'Audio Track'}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={handleToggleFavorite}
                      aria-label={
                        isFavorite
                          ? `Remove ${track.title || 'current track'} from favorites`
                          : `Add ${track.title || 'current track'} to favorites`
                      }
                      aria-pressed={isFavorite}
                      title={isFavorite ? 'Remove from favorites' : 'Add to favorites'}
                      className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full transition-colors active:scale-95 ${
                        isFavorite ? 'text-navlink' : 'text-secondry/70 hover:text-primary'
                      }`}
                    >
                      <Heart className={`h-5 w-5 ${isFavorite ? 'fill-current' : ''}`} />
                    </button>
                  </div>
                </div>
              </div>

              {/* Mobile Scrubber & Transport Controls */}
              <div className="mx-auto flex w-full max-w-md flex-col gap-2 px-1 pb-1 lg:hidden">
                <div className="flex flex-col gap-3">
                  <div className="relative flex h-1 w-full items-center">
                    <input
                      type="range"
                      min={0}
                      max={duration > 0 ? duration : 0}
                      step={0.1}
                      value={
                        isSeeking
                          ? scrubTime
                          : Math.min(currentTime, duration > 0 ? duration : 0)
                      }
                      onChange={(e) => {
                        setScrubTime(Number(e.target.value));
                        setIsSeeking(true);
                      }}
                      onPointerDown={() => setIsSeeking(true)}
                      onPointerUp={(e) => commitSeek(Number(e.currentTarget.value))}
                      onPointerCancel={(e) => commitSeek(Number(e.currentTarget.value))}
                      aria-label="Seek track position"
                      style={{
                        background: `linear-gradient(to right, var(--color-navlink) ${progressPercent}%, color-mix(in srgb, var(--color-primary) 14%, transparent) ${progressPercent}%)`,
                      }}
                      className="block h-1.5 w-full cursor-pointer appearance-none rounded-full bg-transparent [&::-moz-range-thumb]:h-3.5 [&::-moz-range-thumb]:w-3.5 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-0 [&::-moz-range-thumb]:bg-navlink [&::-webkit-slider-thumb]:h-3.5 [&::-webkit-slider-thumb]:w-3.5 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-navlink [&::-webkit-slider-thumb]:shadow-[0_0_10px_var(--color-navlink)]"
                    />
                  </div>

                  <div className="mt-3 flex items-center justify-between text-[11px] font-medium tabular-nums text-secondry/65">
                    <span>{formatTime(displayTime)}</span>
                    <span>{formatTime(duration)}</span>
                  </div>
                </div>

                <div className="flex w-full items-center justify-between">
                  <button
                    type="button"
                    onClick={handleStop}
                    aria-label="Stop"
                    title="Stop"
                    className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-secondry/65 transition-colors hover:text-primary active:scale-95"
                  >
                    <Square className="h-4 w-4 fill-current" />
                  </button>

                  <button
                    type="button"
                    onClick={handlePrev}
                    aria-label="Previous track"
                    className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl text-primary/85 transition-transform active:scale-95"
                  >
                    <SkipBack className="h-6 w-6" />
                  </button>

                  <button
                    type="button"
                    onClick={handleTogglePlay}
                    aria-label={isEffectivelyPlaying ? 'Pause' : 'Play'}
                    className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-navlink text-white shadow-lg shadow-navlink/40 transition-all active:scale-95 dark:text-backnav"
                  >
                    {isEffectivelyPlaying ? (
                      <Pause className="h-6 w-6 fill-current" />
                    ) : (
                      <Play className="ml-0.5 h-6 w-6 fill-current" />
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={handleNext}
                    aria-label="Next track"
                    className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl text-primary/85 transition-transform active:scale-95"
                  >
                    <SkipForward className="h-6 w-6" />
                  </button>

                  <button
                    type="button"
                    onClick={handleToggleRepeat}
                    aria-label={`Repeat mode: ${repeatMode}`}
                    className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl transition-colors active:scale-95 ${
                      repeatMode !== 'off' ? 'text-navlink' : 'text-secondry/65'
                    }`}
                  >
                    {repeatMode === 'one' ? (
                      <Repeat1 className="h-5 w-5" />
                    ) : (
                      <Repeat className="h-5 w-5" />
                    )}
                  </button>
                </div>
              </div>

              {/* Desktop YouTube Music Stage (lg+): Centered Artwork Left | Tabbed Queue & Artists Right */}
              <div className="hidden min-h-0 flex-1 grid-cols-[minmax(0,1fr)_420px] items-center gap-12 lg:grid xl:grid-cols-[minmax(0,1fr)_460px] xl:gap-16">
                {/* Left: Big Square Artwork & Metadata */}
                <section className="flex min-h-0 flex-col items-center justify-center px-4">
                  <div className="relative aspect-square w-full max-w-115 overflow-hidden rounded-lg bg-mrow/40 shadow-2xl shadow-black/30 xl:max-w-130 dark:shadow-black/80">
                    <Image
                      fill
                      unoptimized
                      src={track.thumbnailUrl || '/noll.jpg'}
                      alt={track.title}
                      sizes="(min-width: 1280px) 520px, 460px"
                      className="object-cover transition-transform duration-700 hover:scale-[1.02]"
                    />
                  </div>

                  <div className="mt-6 w-full max-w-130 text-center">
                    <h2 className="truncate text-2xl font-bold tracking-tight text-primary">
                      {track.title || 'Untitled Track'}
                    </h2>
                    <p className="mt-1 truncate text-sm font-medium text-secondry/70">
                      {track.artist || 'Audio Track'}
                    </p>
                  </div>
                </section>

                {/* Right: YouTube Music Side Panel (Tabs: UP NEXT / ARTISTS / LOVED) */}
                <aside className="flex h-full max-h-[calc(100vh-140px)] min-h-0 flex-col">
                  {/* Underline Tabs */}
                  <div className="flex shrink-0 items-center border-b border-card1/10">
                    <button
                      type="button"
                      onClick={() => setActiveTab('queue')}
                      className={`relative flex-1 py-3.5 text-center text-xs font-semibold tracking-[0.08em] uppercase transition-colors ${
                        activeTab === 'queue'
                          ? 'text-navlink'
                          : 'text-secondry/65 hover:text-primary'
                      }`}
                    >
                      Up next
                      {activeTab === 'queue' && (
                        <span className="absolute right-0 bottom-0 left-0 h-0.5 bg-navlink" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveTab('artists')}
                      className={`relative flex-1 py-3.5 text-center text-xs font-semibold tracking-[0.08em] uppercase transition-colors ${
                        activeTab === 'artists'
                          ? 'text-navlink'
                          : 'text-secondry/65 hover:text-primary'
                      }`}
                    >
                      Artists
                      {activeTab === 'artists' && (
                        <span className="absolute right-0 bottom-0 left-0 h-0.5 bg-navlink" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveTab('favorites')}
                      className={`relative flex-1 py-3.5 text-center text-xs font-semibold tracking-[0.08em] uppercase transition-colors ${
                        activeTab === 'favorites'
                          ? 'text-navlink'
                          : 'text-secondry/65 hover:text-primary'
                      }`}
                    >
                      Loved
                      {activeTab === 'favorites' && (
                        <span className="absolute right-0 bottom-0 left-0 h-0.5 bg-navlink" />
                      )}
                    </button>
                  </div>

                  {/* Queue Header Context */}
                  {activeTab === 'queue' && (
                    <div className="flex shrink-0 items-center justify-between py-3.5 text-xs">
                      <div className="min-w-0">
                        <p className="text-[11px] font-medium tracking-wider text-secondry/60 uppercase">
                          Playing from
                        </p>
                        <p className="truncate text-sm font-semibold text-primary">
                          {selectedArtist
                            ? selectedArtist
                            : selectedFavorites
                              ? 'Loved Tracks'
                              : 'All Tracks'}
                        </p>
                      </div>
                      <span className="shrink-0 rounded-full bg-card1/8 px-2.5 py-0.5 text-[11px] font-medium tabular-nums text-secondry">
                        {queue.length} {queue.length === 1 ? 'track' : 'tracks'}
                      </span>
                    </div>
                  )}

                  {/* Tab Content */}
                  {activeTab === 'queue' ? (
                    <div className="min-h-0 flex-1 overflow-y-auto pr-1 scrollbar-none [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden">
                      {queue.map((item, index) => {
                        const isActiveTrack = index === queueIndex;
                        return (
                          <button
                            key={`${item.id}-${index}`}
                            ref={isActiveTrack ? activePlaylistItemRef : undefined}
                            type="button"
                            onClick={() => playAt(index)}
                            aria-current={isActiveTrack ? 'true' : undefined}
                            className={`group flex w-full items-center gap-3 border-b border-card1/8 px-2 py-2.5 text-left transition-colors ${
                              isActiveTrack
                                ? 'bg-navlink/10 text-primary'
                                : 'text-Eltext1 hover:bg-card1/5'
                            }`}
                          >
                            {/* Square Thumbnail with Hover Play Overlay */}
                            <div className="relative h-10 w-10 shrink-0 overflow-hidden rounded bg-mrow/40">
                              {/* eslint-disable-next-line @next/next/no-img-element */}
                              <img
                                src={item.thumbnailUrl || '/noll.jpg'}
                                alt=""
                                loading="lazy"
                                className="h-full w-full object-cover"
                              />
                              <div
                                className={`absolute inset-0 flex items-center justify-center bg-black/55 transition-opacity ${
                                  isActiveTrack
                                    ? 'opacity-100'
                                    : 'opacity-0 group-hover:opacity-100'
                                }`}
                              >
                                {isActiveTrack && isEffectivelyPlaying ? (
                                  <span
                                    className="flex h-3.5 items-end gap-0.5 text-white"
                                    aria-label="Playing"
                                  >
                                    <span className="h-2 w-0.5 animate-pulse rounded-full bg-current" />
                                    <span className="h-3.5 w-0.5 animate-pulse rounded-full bg-current [animation-delay:150ms]" />
                                    <span className="h-2.5 w-0.5 animate-pulse rounded-full bg-current [animation-delay:300ms]" />
                                  </span>
                                ) : (
                                  <Play className="h-4 w-4 fill-white text-white" />
                                )}
                              </div>
                            </div>

                            {/* Title & Artist Stacked */}
                            <div className="min-w-0 flex-1">
                              <p
                                className={`truncate text-sm font-medium ${
                                  isActiveTrack ? 'text-primary' : 'text-Eltext1'
                                }`}
                              >
                                {item.title || 'Untitled Track'}
                              </p>
                              <p className="truncate text-xs text-secondry/65">
                                {item.artist || 'Audio Track'}
                              </p>
                            </div>

                            {/* Active Paused Badge / Index */}
                            <div className="shrink-0 pl-2">
                              {isActiveTrack && !isEffectivelyPlaying ? (
                                <span className="text-[11px] font-medium text-secondry/70">
                                  Paused
                                </span>
                              ) : (
                                <span className="text-xs tabular-nums text-secondry/45 group-hover:text-primary">
                                  {String(index + 1).padStart(2, '0')}
                                </span>
                              )}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  ) : activeTab === 'artists' ? (
                    <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto pt-3 pr-1 scrollbar-none [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden">
                      {/* All Artists Option */}
                      <button
                        type="button"
                        onClick={() => handleSelectArtist(null)}
                        aria-current={selectedArtist === null ? 'true' : undefined}
                        className={`flex w-full items-center gap-3 rounded-md px-2 py-2.5 text-left transition-colors ${
                          selectedArtist === null
                            ? 'bg-navlink/10 text-primary'
                            : 'text-Eltext1 hover:bg-card1/5'
                        }`}
                      >
                        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-glow/10 text-glow">
                          <Mic2 className="h-5 w-5" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-medium text-primary">All Artists</p>
                          <p className="text-xs text-secondry/65">
                            {allTracks.length} {allTracks.length === 1 ? 'track' : 'tracks'}
                          </p>
                        </div>
                      </button>

                      {/* Individual Artists */}
                      {artists.map((artist) => {
                        const isSelected = selectedArtist === artist.name;
                        return (
                          <button
                            key={artist.name}
                            type="button"
                            onClick={() => handleSelectArtist(artist.name)}
                            aria-current={isSelected ? 'true' : undefined}
                            className={`flex w-full items-center gap-3 rounded-md px-2 py-2.5 text-left transition-colors ${
                              isSelected
                                ? 'bg-navlink/10 text-primary'
                                : 'text-Eltext1 hover:bg-card1/5'
                            }`}
                          >
                            <div className="relative h-10 w-10 shrink-0 overflow-hidden rounded-full bg-mrow/40">
                              {/* eslint-disable-next-line @next/next/no-img-element */}
                              <img
                                src={artist.profileUrl || '/noll.jpg'}
                                alt={artist.name}
                                loading="lazy"
                                className="h-full w-full object-cover"
                              />
                            </div>
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-sm font-medium text-primary">
                                {artist.name}
                              </p>
                              <p className="text-xs text-secondry/65">
                                {artist.count} {artist.count === 1 ? 'track' : 'tracks'}
                              </p>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="flex min-h-0 flex-1 flex-col">
                      {favoriteTracks.length === 0 ? (
                        <div className="flex flex-1 flex-col items-center justify-center px-6 py-10 text-center">
                          <div className="flex h-14 w-14 items-center justify-center rounded-full bg-navlink/10 text-navlink">
                            <Heart className="h-6 w-6" />
                          </div>
                          <p className="mt-4 text-sm font-semibold text-primary">
                            No loved tracks yet
                          </p>
                          <p className="mt-1.5 max-w-60 text-xs leading-relaxed text-secondry/60">
                            Tap the heart on any track to keep it here for quick access.
                          </p>
                        </div>
                      ) : (
                        <>
                          <div className="flex shrink-0 items-center justify-between py-3.5 text-xs">
                            <div className="min-w-0">
                              <p className="text-[11px] font-medium tracking-wider text-secondry/60 uppercase">
                                Your collection
                              </p>
                              <p className="truncate text-sm font-semibold text-primary">
                                Loved Tracks
                              </p>
                            </div>
                            <span className="shrink-0 rounded-full bg-card1/8 px-2.5 py-0.5 text-[11px] font-medium tabular-nums text-secondry">
                              {favoriteTracks.length}{' '}
                              {favoriteTracks.length === 1 ? 'track' : 'tracks'}
                            </span>
                          </div>

                          <div className="min-h-0 flex-1 overflow-y-auto pr-1 scrollbar-none [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden">
                            {favoriteTracks.map((item, index) => {
                              const isActiveTrack = Boolean(
                                track && (item.id === track.id || item.src === track.src)
                              );
                              return (
                                <div
                                  key={`${item.id}-${index}`}
                                  className={`group flex w-full items-center gap-1 border-b border-card1/8 pr-1 transition-colors ${
                                    isActiveTrack
                                      ? 'bg-navlink/10 text-primary'
                                      : 'text-Eltext1 hover:bg-card1/5'
                                  }`}
                                >
                                  <button
                                    type="button"
                                    onClick={() => handleSelectFavorite(index)}
                                    aria-current={isActiveTrack ? 'true' : undefined}
                                    className="flex min-w-0 flex-1 items-center gap-3 px-2 py-2.5 text-left"
                                  >
                                    <div className="relative h-10 w-10 shrink-0 overflow-hidden rounded bg-mrow/40">
                                      {/* eslint-disable-next-line @next/next/no-img-element */}
                                      <img
                                        src={item.thumbnailUrl || '/noll.jpg'}
                                        alt=""
                                        loading="lazy"
                                        className="h-full w-full object-cover"
                                      />
                                      <div
                                        className={`absolute inset-0 flex items-center justify-center bg-black/55 transition-opacity ${
                                          isActiveTrack
                                            ? 'opacity-100'
                                            : 'opacity-0 group-hover:opacity-100'
                                        }`}
                                      >
                                        {isActiveTrack && isEffectivelyPlaying ? (
                                          <span
                                            className="flex h-3.5 items-end gap-0.5 text-white"
                                            aria-label="Playing"
                                          >
                                            <span className="h-2 w-0.5 animate-pulse rounded-full bg-current" />
                                            <span className="h-3.5 w-0.5 animate-pulse rounded-full bg-current [animation-delay:150ms]" />
                                            <span className="h-2.5 w-0.5 animate-pulse rounded-full bg-current [animation-delay:300ms]" />
                                          </span>
                                        ) : (
                                          <Play className="h-4 w-4 fill-white text-white" />
                                        )}
                                      </div>
                                    </div>

                                    <div className="min-w-0 flex-1">
                                      <p
                                        className={`truncate text-sm font-medium ${
                                          isActiveTrack ? 'text-primary' : 'text-Eltext1'
                                        }`}
                                      >
                                        {item.title || 'Untitled Track'}
                                      </p>
                                      <p className="truncate text-xs text-secondry/65">
                                        {item.artist || 'Audio Track'}
                                      </p>
                                    </div>

                                    {isActiveTrack && !isEffectivelyPlaying ? (
                                      <span className="shrink-0 pl-2 text-[11px] font-medium text-secondry/70">
                                        Paused
                                      </span>
                                    ) : (
                                      <span className="shrink-0 pr-1 text-xs tabular-nums text-secondry/45 group-hover:text-primary">
                                        {String(index + 1).padStart(2, '0')}
                                      </span>
                                    )}
                                  </button>

                                  <button
                                    type="button"
                                    onClick={() => toggleAudioFavorite(item.id)}
                                    aria-label={`Remove ${item.title || 'track'} from loved tracks`}
                                    title="Remove from loved tracks"
                                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-navlink transition-colors hover:bg-navlink/10 hover:brightness-110 active:scale-90"
                                  >
                                    <Heart className="h-4 w-4 fill-current" />
                                  </button>
                                </div>
                              );
                            })}
                          </div>
                        </>
                      )}
                    </div>
                  )}
                </aside>
              </div>
            </div>
          </div>

          {/* Mobile Loved / Favorites Opener (< lg) */}
          {!isFavoritesSheetOpen && (
            <button
              type="button"
              onClick={() => setIsFavoritesSheetOpen(true)}
              aria-label="Open loved favorites"
              className="fixed inset-x-3 bottom-[calc(.75rem+env(safe-area-inset-bottom))] z-109 flex h-12 items-center justify-center rounded-full border border-white/15 bg-white/10 text-primary/90 shadow-[0_-8px_24px_rgba(0,0,0,0.25)] backdrop-blur-2xl lg:hidden"
            >
              <ChevronUp className="mr-1.5 h-4 w-4 opacity-80" />
              <span className="text-[11px] font-semibold tracking-[0.2em] uppercase">
                Loved
              </span>
            </button>
          )}

          {/* Mobile Bottom Loved / Favorites Slide-Up Sheet (< lg) */}
          <div
            className={`fixed inset-x-3 bottom-0 z-110 flex flex-col overflow-hidden rounded-t-[24px] border-t border-white/15 bg-white/10 shadow-[0_-10px_40px_rgba(0,0,0,0.35)] backdrop-blur-2xl transition-transform duration-300 ease-out lg:hidden ${
              isFavoritesSheetOpen ? 'h-[78dvh] translate-y-0' : 'h-[78dvh] translate-y-full pointer-events-none'
            }`}
          >
            {/* Pull / Toggle Handle */}
            <button
              type="button"
              onClick={() => setIsFavoritesSheetOpen((prev) => !prev)}
              aria-expanded={isFavoritesSheetOpen}
              aria-label={isFavoritesSheetOpen ? 'Collapse loved favorites' : 'Expand loved favorites'}
              className="relative flex h-11 shrink-0 items-center justify-center px-3 text-primary/90 active:opacity-80"
            >
              <span className="absolute left-3">
                {isFavoritesSheetOpen ? (
                  <ChevronDown className="h-4 w-4 opacity-80" />
                ) : (
                  <ChevronUp className="h-4 w-4 opacity-80" />
                )}
              </span>
              <span className="text-[11px] font-semibold tracking-[0.2em] text-secondry/75 uppercase">
                Loved / Favourite
              </span>
              {isFavoritesSheetOpen && (
                <span className="absolute right-3 rounded-full bg-card1/10 px-2 py-0.5 text-[10px] font-semibold tabular-nums text-secondry/75">
                  {favoriteTracks.length}
                </span>
              )}
            </button>

            {/* Loved / Favorites Body */}
            <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-10 scrollbar-none [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden">
              {favoriteTracks.length === 0 ? (
                <div className="flex h-full flex-col items-center justify-center py-12 text-center text-sm text-secondary/75">
                  <Heart className="mb-2 h-7 w-7 opacity-50" />
                  <p className="font-medium text-primary">No loved favorites yet</p>
                  <p className="max-w-xs text-xs text-secondary/70">
                    Tap the heart icon to save tracks to your favorites.
                  </p>
                </div>
              ) : (
                <div className="space-y-1">
                  {favoriteTracks.map((item, index) => {
                    const isActiveTrack = track.id === item.id;
                    return (
                      <button
                        key={`${item.id}-${index}`}
                        type="button"
                        onClick={() => handleSelectFavorite(index)}
                        className={`flex w-full items-center gap-3 rounded-xl border-b border-card1/8 px-2.5 py-2.5 text-left transition-colors ${
                          isActiveTrack
                            ? 'bg-navlink/15 text-primary'
                            : 'text-Eltext1 hover:bg-card1/5'
                        }`}
                      >
                        <div className="relative h-10 w-10 shrink-0 overflow-hidden rounded bg-mrow/40">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={item.thumbnailUrl || '/noll.jpg'}
                            alt=""
                            loading="lazy"
                            className="h-full w-full object-cover"
                          />
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-medium">
                            {item.title || 'Untitled Track'}
                          </p>
                          <p className="truncate text-xs text-secondry/65">
                            {item.artist || 'Audio Track'}
                          </p>
                        </div>
                        <Heart className="h-4 w-4 shrink-0 fill-navlink text-navlink" />
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Desktop Full-Bleed Dock */}
          <div className="relative z-10 hidden w-full shrink-0 border-t border-card1/10 bg-cardcl/85 backdrop-blur-2xl lg:block lg:px-0">
            {/* Desktop Full-Width Progress Bar (Start to End) */}
            <div className="hidden w-full flex-col lg:flex">
              <div className="relative flex w-full items-center">
                <input
                  type="range"
                  min={0}
                  max={duration > 0 ? duration : 0}
                  step={0.1}
                  value={
                    isSeeking
                      ? scrubTime
                      : Math.min(currentTime, duration > 0 ? duration : 0)
                  }
                  onChange={(e) => {
                    setScrubTime(Number(e.target.value));
                    setIsSeeking(true);
                  }}
                  onPointerDown={() => setIsSeeking(true)}
                  onPointerUp={(e) => commitSeek(Number(e.currentTarget.value))}
                  onPointerCancel={(e) => commitSeek(Number(e.currentTarget.value))}
                  onKeyUp={(e) => {
                    if (e.currentTarget.value !== '' && e.key !== 'Tab') {
                      commitSeek(Number(e.currentTarget.value));
                    }
                  }}
                  aria-label="Seek track position"
                  style={{
                    background: `linear-gradient(to right, var(--color-navlink) ${progressPercent}%, color-mix(in srgb, var(--color-primary) 14%, transparent) ${progressPercent}%)`,
                  }}
                  className="h-1.5 w-full cursor-pointer appearance-none bg-transparent transition-all hover:h-2 [&::-webkit-slider-thumb]:h-3.5 [&::-webkit-slider-thumb]:w-3.5 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-navlink [&::-webkit-slider-thumb]:shadow-[0_0_10px_var(--color-navlink)] [&::-moz-range-thumb]:h-3.5 [&::-moz-range-thumb]:w-3.5 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-0 [&::-moz-range-thumb]:bg-navlink"
                />
              </div>

              {/* Desktop Dock Controls Row */}
              <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-4 px-8 py-3.5">
                {/* Left: Mini Track Info */}
                <div className="flex min-w-0 items-center gap-3.5">
                  <div className="relative h-11 w-11 shrink-0 overflow-hidden rounded-xl border border-card1/10 bg-card1/5">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={track.thumbnailUrl || '/noll.jpg'}
                      alt=""
                      className="h-full w-full object-cover"
                    />
                  </div>

                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-primary">
                      {track.title || 'Untitled Track'}
                    </p>
                    <p className="truncate text-xs text-secondry/65">
                      {track.artist || 'Audio Track'}
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={handleToggleFavorite}
                    aria-label={
                      isFavorite
                        ? `Remove ${track.title || 'current track'} from favorites`
                        : `Add ${track.title || 'current track'} to favorites`
                    }
                    aria-pressed={isFavorite}
                    title={isFavorite ? 'Remove from favorites' : 'Add to favorites'}
                    className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl transition-colors hover:bg-card1/10 ${
                      isFavorite ? 'text-navlink' : 'text-secondry/65 hover:text-primary'
                    }`}
                  >
                    <Heart className={`h-4 w-4 ${isFavorite ? 'fill-current' : ''}`} />
                  </button>
                </div>

                {/* Center: Transport Controls */}
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={handleToggleShuffle}
                    aria-label="Toggle shuffle"
                    aria-pressed={isShuffle}
                    className={`flex h-9 w-9 items-center justify-center rounded-xl transition-colors ${
                      isShuffle
                        ? 'bg-navlink/10 text-navlink'
                        : 'text-secondry/65 hover:bg-card1/5 hover:text-primary'
                    }`}
                  >
                    <Shuffle className="h-4 w-4" />
                  </button>

                  <button
                    type="button"
                    onClick={handlePrev}
                    disabled={!hasMultipleTracks && currentTime <= 3}
                    aria-label="Previous track"
                    className="flex h-10 w-10 items-center justify-center rounded-xl text-primary/80 transition-colors hover:bg-card1/10 hover:text-primary disabled:opacity-35"
                  >
                    <SkipBack className="h-5 w-5" />
                  </button>

                  <button
                    type="button"
                    onClick={handleTogglePlay}
                    aria-label={isEffectivelyPlaying ? 'Pause' : 'Play'}
                    className="flex h-12 w-12 items-center justify-center rounded-full bg-navlink text-white shadow-lg shadow-navlink/40 transition-all hover:scale-105 hover:brightness-105 active:scale-95 dark:text-backnav"
                  >
                    {isEffectivelyPlaying ? (
                      <Pause className="h-5 w-5 fill-current" />
                    ) : (
                      <Play className="ml-0.5 h-5 w-5 fill-current" />
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={handleNext}
                    disabled={!hasMultipleTracks && repeatMode !== 'all'}
                    aria-label="Next track"
                    className="flex h-10 w-10 items-center justify-center rounded-xl text-primary/80 transition-colors hover:bg-card1/10 hover:text-primary disabled:opacity-35"
                  >
                    <SkipForward className="h-5 w-5" />
                  </button>

                  <button
                    type="button"
                    onClick={handleStop}
                    aria-label="Stop"
                    title="Stop"
                    className="flex h-9 w-9 items-center justify-center rounded-xl text-secondry/65 transition-colors hover:bg-card1/5 hover:text-primary"
                  >
                    <Square className="h-3.5 w-3.5 fill-current" />
                  </button>

                  <button
                    type="button"
                    onClick={handleToggleRepeat}
                    aria-label={`Repeat mode: ${repeatMode}`}
                    className={`flex h-9 w-9 items-center justify-center rounded-xl transition-colors ${
                      repeatMode !== 'off'
                        ? 'bg-navlink/10 text-navlink'
                        : 'text-secondry/65 hover:bg-card1/5 hover:text-primary'
                    }`}
                  >
                    {repeatMode === 'one' ? (
                      <Repeat1 className="h-4 w-4" />
                    ) : (
                      <Repeat className="h-4 w-4" />
                    )}
                  </button>
                </div>

                {/* Right: Volume + Back + Time Readout + Download */}
                <div className="flex items-center justify-end gap-2 xl:gap-4">
                  <span className="hidden text-xs font-medium tabular-nums text-secondry/65 xl:inline">
                    {formatTime(displayTime)} / {formatTime(duration)}
                  </span>

                  <div className="flex shrink-0 items-center gap-2">
                    <button
                      type="button"
                      onClick={handleToggleMute}
                      aria-label={isMuted ? 'Unmute' : 'Mute'}
                      aria-pressed={isMuted}
                      title={isMuted ? 'Unmute' : 'Mute'}
                      className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl transition-colors hover:bg-card1/10 ${
                        isMuted ? 'text-navlink' : 'text-secondry/70 hover:text-primary'
                      }`}
                    >
                      {isMuted ? (
                        <VolumeX className="h-4 w-4" />
                      ) : effectiveVolume < 0.5 ? (
                        <Volume1 className="h-4 w-4" />
                      ) : (
                        <Volume2 className="h-4 w-4" />
                      )}
                    </button>

                    <input
                      ref={volumeSliderRef}
                      type="range"
                      min={0}
                      max={1}
                      step={0.01}
                      value={effectiveVolume}
                      onChange={(event) => handleVolumeChange(Number(event.target.value))}
                      aria-label="Volume"
                      title={`Volume ${volumePercent}%`}
                      style={{
                        background: `linear-gradient(to right, var(--color-navlink) ${volumePercent}%, color-mix(in srgb, var(--color-primary) 14%, transparent) ${volumePercent}%)`,
                      }}
                      className="h-1.5 w-16 cursor-pointer appearance-none rounded-full transition-all xl:w-24 [&::-webkit-slider-thumb]:h-3 [&::-webkit-slider-thumb]:w-3 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-navlink [&::-webkit-slider-thumb]:shadow-[0_0_8px_var(--color-navlink)] [&::-moz-range-thumb]:h-3 [&::-moz-range-thumb]:w-3 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-0 [&::-moz-range-thumb]:bg-navlink"
                    />
                  </div>

                  <button
                    type="button"
                    onClick={handleClose}
                    aria-label="Close full screen player"
                    className="flex h-9 shrink-0 items-center gap-1 rounded-xl border border-card1/10 bg-card1/5 px-3 text-xs font-semibold text-primary/80 transition-all hover:bg-card1/10 hover:text-primary active:scale-95"
                  >
                    <ChevronLeft className="h-4 w-4 shrink-0" />
                    <span>Back</span>
                  </button>

                  {downloadUrl && (
                    <button
                      type="button"
                      onClick={handleDownload}
                      disabled={downloadStatus === 'downloading'}
                      aria-label={`Download ${track.title || 'current track'}`}
                      className="flex h-9 items-center gap-2 rounded-xl border border-card1/10 bg-card1/5 px-3 text-xs font-semibold text-primary/85 transition-all hover:bg-card1/10 hover:text-primary active:scale-95 disabled:cursor-wait disabled:opacity-60 xl:h-10 xl:rounded-2xl xl:px-4"
                    >
                      {downloadStatus === 'downloading' ? (
                        <Loader2 className="h-4 w-4 animate-spin text-navlink" />
                      ) : downloadStatus === 'done' ? (
                        <Check className="h-4 w-4 text-glow" />
                      ) : (
                        <Download className="h-4 w-4" />
                      )}
                      <span>
                        {downloadStatus === 'downloading'
                          ? 'Downloading…'
                          : downloadStatus === 'done'
                            ? 'Downloaded'
                            : 'Download'}
                      </span>
                    </button>
                  )}
                </div>
              </div>
            </div>

          </div>
        </div>
      )}
    </>
  );
}
