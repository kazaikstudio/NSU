'use client';

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import Image from 'next/image';
import {
  Check,
  ChevronLeft,
  Download,
  ListMusic,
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
  const [queue, setQueue] = useState<PlayerTrack[]>([]);
  const [queueIndex, setQueueIndex] = useState(0);
  const [isSeeking, setIsSeeking] = useState(false);
  const [scrubTime, setScrubTime] = useState(0);
  const [isShuffle, setIsShuffle] = useState(false);
  const [repeatMode, setRepeatMode] = useState<'off' | 'all' | 'one'>('off');
  const [downloadStatus, setDownloadStatus] = useState<'idle' | 'downloading' | 'done' | 'error'>('idle');
  const downloadTimerRef = useRef<number | null>(null);
  const volumeSliderRef = useRef<HTMLInputElement | null>(null);

  const engineState = useSyncExternalStore(
    subscribeEngineState,
    getEngineState,
    getEngineServerState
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

      if (existingIndex >= 0) {
        indexRef.current = existingIndex;
        setQueueIndex(existingIndex);
      } else {
        playAt(0, filtered);
      }
    },
    [playAt]
  );

  const handleOpen = useCallback(
    (next: PlayerOpenPayload | null) => {
      payloadRef.current = next;
      setPayload(next);
      if (!next) return;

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
    if (!payload) return;
    activePlaylistItemRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [payload, queueIndex, queue]);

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
        <div className="fixed inset-0 z-100 flex animate-[player-overlay-in_220ms_ease-out] items-center justify-center bg-[#090a0f]">
          {/* Blurred Cover Backdrop */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={track.thumbnailUrl || '/noll.jpg'}
            alt=""
            className="pointer-events-none absolute inset-0 h-full w-full scale-110 object-cover opacity-20 blur-3xl"
          />

          {/* Ambient Glow Orbs */}
          <div
            aria-hidden
            className="pointer-events-none absolute -top-32 -left-32 h-120 w-120 rounded-full bg-cyan-500/12 blur-[120px]"
          />
          <div
            aria-hidden
            className="pointer-events-none absolute top-1/4 -right-32 h-128 w-lg rounded-full bg-indigo-600/15 blur-[140px]"
          />
          <div
            aria-hidden
            className="pointer-events-none absolute -bottom-32 left-1/3 h-112 w-md rounded-full bg-emerald-600/10 blur-[120px]"
          />

          {/* Shell Container */}
          <div className="relative flex h-full w-full flex-col overflow-hidden bg-[#0a0d12]/82 px-5 pt-5 pb-5 backdrop-blur-2xl sm:px-8 sm:pt-7 sm:pb-7 lg:px-0 lg:pt-0 lg:pb-0">
            <div className="mx-auto flex min-h-0 w-full max-w-md flex-1 flex-col lg:max-w-none">
              {/* Mobile Top Bar (moved into bottom bar on desktop) */}
              <header className="grid shrink-0 grid-cols-[1fr_auto_1fr] items-center pb-4 lg:hidden">
                <button
                  type="button"
                  onClick={handleClose}
                  aria-label="Close full screen player"
                  className="flex h-10 w-10 items-center justify-center justify-self-start rounded-2xl border border-white/10 bg-white/5 text-white/80 transition-all hover:scale-[1.03] hover:bg-white/10 hover:text-white active:scale-95"
                >
                  <ChevronLeft className="h-5 w-5" />
                </button>

                <div className="flex items-center justify-self-center gap-2 rounded-full border border-cyan-400/20 bg-cyan-400/8 px-3.5 py-1.5 backdrop-blur-md">
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      isEffectivelyPlaying
                        ? 'bg-emerald-400 shadow-[0_0_10px_rgba(52,211,153,0.85)]'
                        : 'bg-white/40'
                    }`}
                  />
                  <span className="text-[10px] font-semibold tracking-[0.18em] text-white/80 uppercase">
                    {isEffectivelyPlaying ? 'Now Playing' : 'Paused'}
                  </span>
                </div>

                {downloadUrl ? (
                  <button
                    type="button"
                    onClick={handleDownload}
                    disabled={downloadStatus === 'downloading'}
                    aria-label={`Download ${track.title || 'current track'}`}
                    title={
                      downloadStatus === 'downloading'
                        ? 'Downloading…'
                        : downloadStatus === 'done'
                          ? 'Downloaded'
                          : 'Download track'
                    }
                    className="flex h-10 w-10 items-center justify-center justify-self-end gap-2 rounded-2xl border border-white/10 bg-white/5 text-white/80 transition-all hover:scale-[1.03] hover:bg-white/10 hover:text-white active:scale-95 disabled:cursor-wait disabled:opacity-60 sm:w-auto sm:px-4"
                  >
                    {downloadStatus === 'downloading' ? (
                      <Loader2 className="h-5 w-5 shrink-0 animate-spin text-cyan-300" />
                    ) : downloadStatus === 'done' ? (
                      <Check className="h-5 w-5 shrink-0 text-emerald-400" />
                    ) : (
                      <Download className="h-5 w-5 shrink-0" />
                    )}
                    <span className="hidden text-xs font-semibold sm:inline">
                      {downloadStatus === 'downloading'
                        ? 'Downloading…'
                        : downloadStatus === 'done'
                          ? 'Downloaded'
                          : 'Download'}
                    </span>
                  </button>
                ) : (
                  <div aria-hidden className="h-10 w-10 justify-self-end" />
                )}
              </header>

              {/* Mobile Artwork & Metadata (< lg) */}
              <div className="flex min-h-0 flex-1 flex-col justify-between lg:hidden">
                <div className="my-auto flex flex-col items-center">
                  <div className="relative aspect-square w-full max-w-75 overflow-hidden rounded-4xl border border-white/10 bg-[#111827] shadow-[0_24px_60px_rgba(0,0,0,0.55)] ring-1 ring-white/5 sm:max-w-82.5">
                    <Image
                      fill
                      unoptimized
                      src={track.thumbnailUrl || '/noll.jpg'}
                      alt={track.title}
                      sizes="(min-width: 640px) 330px, 300px"
                      className="object-cover transition-transform duration-700 hover:scale-[1.04]"
                    />
                    <div className="absolute inset-0 bg-linear-to-t from-black/35 via-transparent to-transparent" />
                  </div>

                  <div className="mt-6 w-full text-center">
                    <h2 className="truncate text-2xl font-black tracking-tight text-white sm:text-[1.75rem]">
                      {track.title || 'Untitled Track'}
                    </h2>
                    <p className="mt-1 truncate text-sm font-medium text-white/45">
                      {track.artist || 'Audio Track'}
                    </p>
                  </div>
                </div>
              </div>

              {/* Desktop Stage (lg+): 2-Column Artists Grid Left | Up Next Side-by-Side Right */}
              <div className="mx-auto hidden min-h-0 w-full max-w-7xl flex-1 grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] items-stretch gap-6 px-8 pt-7 pb-5 lg:grid">
                {/* Left: 2-Column Artists Grid */}
                <section className="flex min-h-0 flex-col overflow-hidden rounded-3xl border border-white/10 bg-white/2.5 backdrop-blur-xl">
                  <div className="flex shrink-0 items-center justify-between gap-2 border-b border-white/8 px-6 py-4">
                    <div className="flex items-center gap-2.5">
                      <Mic2 className="h-4 w-4 text-cyan-300" />
                      <h3 className="text-xs font-semibold tracking-[0.14em] text-white/80 uppercase">
                        Artists
                      </h3>
                    </div>
                    <span className="rounded-full bg-white/8 px-2.5 py-0.5 text-[11px] font-medium tabular-nums text-white/55">
                      {artists.length}
                    </span>
                  </div>

                  <div className="grid min-h-0 flex-1 auto-rows-max grid-cols-2 gap-4 overflow-y-auto p-5 scrollbar-none [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden">
                    {/* All Artists Card */}
                    <button
                      type="button"
                      onClick={() => handleSelectArtist(null)}
                      aria-current={selectedArtist === null ? 'true' : undefined}
                      className={`group flex flex-col items-center rounded-3xl border p-4 text-center transition-all ${
                        selectedArtist === null
                          ? 'border-cyan-400/40 bg-cyan-500/12 shadow-[0_12px_30px_rgba(34,211,238,0.12)]'
                          : 'border-white/8 bg-white/3 hover:-translate-y-0.5 hover:border-white/20 hover:bg-white/[0.07]'
                      }`}
                    >
                      <div
                        className={`flex aspect-square w-full max-w-32 items-center justify-center rounded-2xl border transition-colors ${
                          selectedArtist === null
                            ? 'border-cyan-400/35 bg-cyan-500/15 text-cyan-200'
                            : 'border-white/10 bg-white/5 text-white/70 group-hover:text-white'
                        }`}
                      >
                        <Mic2 className="h-10 w-10" />
                      </div>

                      <p
                        className={`mt-3.5 w-full truncate text-sm font-bold ${
                          selectedArtist === null
                            ? 'text-cyan-200'
                            : 'text-white/90 group-hover:text-white'
                        }`}
                      >
                        All Artists
                      </p>
                      <span className="mt-1 rounded-full bg-white/8 px-2.5 py-0.5 text-[11px] font-medium tabular-nums text-white/55">
                        {allTracks.length} {allTracks.length === 1 ? 'track' : 'tracks'}
                      </span>
                    </button>

                    {/* Individual Artist Cards */}
                    {artists.map((artist) => {
                      const isSelected = selectedArtist === artist.name;
                      return (
                        <button
                          key={artist.name}
                          type="button"
                          onClick={() => handleSelectArtist(artist.name)}
                          aria-current={isSelected ? 'true' : undefined}
                          className={`group flex flex-col items-center rounded-3xl border p-4 text-center transition-all ${
                            isSelected
                              ? 'border-cyan-400/40 bg-cyan-500/12 shadow-[0_12px_30px_rgba(34,211,238,0.12)]'
                              : 'border-white/8 bg-white/3 hover:-translate-y-0.5 hover:border-white/20 hover:bg-white/[0.07]'
                          }`}
                        >
                          <div className="relative aspect-square w-full max-w-32 overflow-hidden rounded-2xl border border-white/12 bg-white/5 shadow-lg">
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img
                              src={artist.profileUrl || '/noll.jpg'}
                              alt={artist.name}
                              loading="lazy"
                              className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
                            />
                          </div>

                          <p
                            className={`mt-3.5 w-full truncate text-sm font-bold ${
                              isSelected
                                ? 'text-cyan-200'
                                : 'text-white/90 group-hover:text-white'
                            }`}
                          >
                            {artist.name}
                          </p>
                          <span className="mt-1 rounded-full bg-white/8 px-2.5 py-0.5 text-[11px] font-medium tabular-nums text-white/55">
                            {artist.count} {artist.count === 1 ? 'track' : 'tracks'}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </section>

                {/* Right: Up Next Queue Panel Side-by-Side */}
                <aside className="flex min-h-0 flex-col overflow-hidden rounded-3xl border border-white/10 bg-white/2.5 backdrop-blur-xl">
                  {/* Queue Header */}
                  <div className="flex shrink-0 items-center justify-between gap-2 border-b border-white/8 px-5 py-4">
                    <div className="flex min-w-0 items-center gap-2">
                      <ListMusic className="h-4 w-4 shrink-0 text-cyan-300" />
                      <h3 className="truncate text-xs font-semibold tracking-[0.14em] text-white/80 uppercase">
                        {selectedArtist ? `${selectedArtist} · Up Next` : 'Up Next'}
                      </h3>
                    </div>
                    <span className="shrink-0 rounded-full bg-white/8 px-2.5 py-0.5 text-[11px] font-medium tabular-nums text-white/55">
                      {queue.length} {queue.length === 1 ? 'track' : 'tracks'}
                    </span>
                  </div>

                  {/* Queue Rows */}
                  <div className="min-h-0 flex-1 divide-y divide-white/4 overflow-y-auto px-2 py-1 scrollbar-none [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden">
                    {queue.map((item, index) => {
                      const isActiveTrack = index === queueIndex;
                      return (
                        <button
                          key={`${item.id}-${index}`}
                          ref={isActiveTrack ? activePlaylistItemRef : undefined}
                          type="button"
                          onClick={() => playAt(index)}
                          aria-current={isActiveTrack ? 'true' : undefined}
                          className={`group grid w-full grid-cols-[2rem_minmax(0,1.25fr)_minmax(0,0.85fr)_2.5rem] items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-all ${
                            isActiveTrack
                              ? 'bg-cyan-500/12 text-cyan-200'
                              : 'text-white/80 hover:bg-white/5'
                          }`}
                        >
                          <span className="text-xs font-medium tabular-nums text-white/40 group-hover:text-white/75">
                            {String(index + 1).padStart(2, '0')}
                          </span>

                          <div className="flex min-w-0 items-center gap-2.5">
                            <div className="relative h-9 w-9 shrink-0 overflow-hidden rounded-lg border border-white/10 bg-white/5">
                              {/* eslint-disable-next-line @next/next/no-img-element */}
                              <img
                                src={item.thumbnailUrl || '/noll.jpg'}
                                alt=""
                                loading="lazy"
                                className="h-full w-full object-cover"
                              />
                            </div>
                            <span
                              className={`truncate text-sm font-semibold ${
                                isActiveTrack ? 'text-cyan-200' : 'text-white/90 group-hover:text-white'
                              }`}
                            >
                              {item.title || 'Untitled Track'}
                            </span>
                          </div>

                          <span className="truncate text-xs text-white/45 group-hover:text-white/65">
                            {item.artist || 'Audio Track'}
                          </span>

                          <div className="flex justify-end">
                            {isActiveTrack && isEffectivelyPlaying ? (
                              <span
                                className="flex h-4 items-end gap-0.5 text-cyan-300"
                                aria-label="Playing"
                              >
                                <span className="h-2 w-0.5 animate-pulse rounded-full bg-current" />
                                <span className="h-4 w-0.5 animate-pulse rounded-full bg-current [animation-delay:150ms]" />
                                <span className="h-3 w-0.5 animate-pulse rounded-full bg-current [animation-delay:300ms]" />
                              </span>
                            ) : isActiveTrack ? (
                              <span className="rounded-full bg-cyan-400/15 px-1.5 py-0.5 text-[10px] font-semibold text-cyan-200">
                                Paused
                              </span>
                            ) : (
                              <Play className="h-3.5 w-3.5 text-white/0 transition-colors group-hover:text-white/60" />
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </aside>
              </div>

              {/* Bottom Bar: Preserved Full-Bleed Start-to-End Dock on Desktop + Mobile Controls */}
              <div className="mt-4 w-full shrink-0 lg:mt-0 lg:border-t lg:border-white/10 lg:bg-[#080b10]/95 lg:backdrop-blur-2xl">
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
                        background: `linear-gradient(to right, rgb(34 211 238) ${progressPercent}%, rgba(255, 255, 255, 0.12) ${progressPercent}%)`,
                      }}
                      className="h-1.5 w-full cursor-pointer appearance-none bg-transparent transition-all hover:h-2 [&::-webkit-slider-thumb]:h-3.5 [&::-webkit-slider-thumb]:w-3.5 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-cyan-300 [&::-webkit-slider-thumb]:shadow-[0_0_10px_rgba(34,211,238,0.85)]"
                    />
                  </div>

                  {/* Desktop Dock Controls Row */}
                  <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-4 px-8 py-3.5">
                    {/* Left: Mini Track Info */}
                    <div className="flex min-w-0 items-center gap-3.5">
                      <div className="relative h-11 w-11 shrink-0 overflow-hidden rounded-xl border border-white/10 bg-white/5">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={track.thumbnailUrl || '/noll.jpg'}
                          alt=""
                          className="h-full w-full object-cover"
                        />
                      </div>

                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-white">
                          {track.title || 'Untitled Track'}
                        </p>
                        <p className="truncate text-xs text-white/45">
                          {track.artist || 'Audio Track'}
                        </p>
                      </div>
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
                            ? 'bg-cyan-500/15 text-cyan-300'
                            : 'text-white/50 hover:bg-white/5 hover:text-white'
                        }`}
                      >
                        <Shuffle className="h-4 w-4" />
                      </button>

                      <button
                        type="button"
                        onClick={handlePrev}
                        disabled={!hasMultipleTracks && currentTime <= 3}
                        aria-label="Previous track"
                        className="flex h-10 w-10 items-center justify-center rounded-xl text-white/80 transition-colors hover:bg-white/8 hover:text-white disabled:opacity-35"
                      >
                        <SkipBack className="h-5 w-5" />
                      </button>

                      <button
                        type="button"
                        onClick={handleTogglePlay}
                        aria-label={isEffectivelyPlaying ? 'Pause' : 'Play'}
                        className="flex h-12 w-12 items-center justify-center rounded-full bg-cyan-400 text-[#071018] shadow-[0_0_24px_rgba(34,211,238,0.45)] transition-transform hover:scale-105 active:scale-95"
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
                        className="flex h-10 w-10 items-center justify-center rounded-xl text-white/80 transition-colors hover:bg-white/8 hover:text-white disabled:opacity-35"
                      >
                        <SkipForward className="h-5 w-5" />
                      </button>

                      <button
                        type="button"
                        onClick={handleStop}
                        aria-label="Stop"
                        title="Stop"
                        className="flex h-9 w-9 items-center justify-center rounded-xl text-white/60 transition-colors hover:bg-white/5 hover:text-white"
                      >
                        <Square className="h-3.5 w-3.5 fill-current" />
                      </button>

                      <button
                        type="button"
                        onClick={handleToggleRepeat}
                        aria-label={`Repeat mode: ${repeatMode}`}
                        className={`flex h-9 w-9 items-center justify-center rounded-xl transition-colors ${
                          repeatMode !== 'off'
                            ? 'bg-cyan-500/15 text-cyan-300'
                            : 'text-white/50 hover:bg-white/5 hover:text-white'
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
                      <span className="hidden text-xs font-medium tabular-nums text-white/55 xl:inline">
                        {formatTime(displayTime)} / {formatTime(duration)}
                      </span>

                      <div className="group/volume relative">
                        <button
                          type="button"
                          onClick={handleToggleMute}
                          aria-label={isMuted ? 'Unmute' : 'Mute'}
                          aria-pressed={isMuted}
                          title={isMuted ? 'Unmute' : 'Mute'}
                          className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl transition-colors group-hover/volume:bg-white/8 group-hover/volume:text-white ${
                            isMuted ? 'text-cyan-300' : 'text-white/70 hover:text-white'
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

                        {/* Spotify-style floating volume window (does not shift the dock) */}
                        <div className="invisible absolute right-0 bottom-full z-30 translate-y-1.5 pb-3 opacity-0 transition-all duration-150 ease-out group-hover/volume:visible group-hover/volume:translate-y-0 group-hover/volume:opacity-100 group-focus-within/volume:visible group-focus-within/volume:translate-y-0 group-focus-within/volume:opacity-100">
                          <div className="flex w-60 flex-col gap-3 rounded-2xl border border-white/10 bg-[#0d1117]/95 p-4 shadow-[0_20px_50px_rgba(0,0,0,0.6)] backdrop-blur-2xl">
                            <div className="flex items-center justify-between">
                              <span className="text-[10px] font-semibold tracking-[0.18em] text-white/50 uppercase">
                                Volume
                              </span>
                              <span
                                aria-live="polite"
                                className="rounded-full bg-white/8 px-2 py-0.5 text-[11px] font-semibold tabular-nums text-white/75"
                              >
                                {volumePercent}%
                              </span>
                            </div>

                            <div className="flex items-center gap-3">
                              <button
                                type="button"
                                onClick={handleToggleMute}
                                aria-label={isMuted ? 'Unmute' : 'Mute'}
                                aria-pressed={isMuted}
                                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-white/70 transition-colors hover:bg-white/8 hover:text-white"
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
                                style={{
                                  background: `linear-gradient(to right, rgb(34 211 238) ${volumePercent}%, rgba(255, 255, 255, 0.12) ${volumePercent}%)`,
                                }}
                                className="h-1.5 min-w-0 flex-1 cursor-pointer appearance-none rounded-full transition-all [&::-webkit-slider-thumb]:h-3 [&::-webkit-slider-thumb]:w-3 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-cyan-300 [&::-webkit-slider-thumb]:shadow-[0_0_8px_rgba(34,211,238,0.75)] [&::-moz-range-thumb]:h-3 [&::-moz-range-thumb]:w-3 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-0 [&::-moz-range-thumb]:bg-cyan-300"
                              />
                            </div>
                          </div>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={handleClose}
                        aria-label="Close full screen player"
                        className="flex h-9 shrink-0 items-center gap-1 rounded-xl border border-white/10 bg-white/5 px-3 text-xs font-semibold text-white/80 transition-all hover:bg-white/10 hover:text-white active:scale-95"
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
                          className="flex h-9 items-center gap-2 rounded-xl border border-white/10 bg-white/5 px-3 text-xs font-semibold text-white/85 transition-all hover:bg-white/10 hover:text-white active:scale-95 disabled:cursor-wait disabled:opacity-60 xl:h-10 xl:rounded-2xl xl:px-4"
                        >
                          {downloadStatus === 'downloading' ? (
                            <Loader2 className="h-4 w-4 animate-spin text-cyan-300" />
                          ) : downloadStatus === 'done' ? (
                            <Check className="h-4 w-4 text-emerald-400" />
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

                {/* Mobile Scrubber & Transport Controls (< lg) */}
                <div className="flex flex-col gap-4 lg:hidden">
                  <div>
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
                        background: `linear-gradient(to right, rgb(34 211 238) ${progressPercent}%, rgba(255, 255, 255, 0.14) ${progressPercent}%)`,
                      }}
                      className="h-1.5 w-full cursor-pointer appearance-none rounded-full bg-transparent [&::-webkit-slider-thumb]:h-3.5 [&::-webkit-slider-thumb]:w-3.5 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-cyan-300"
                    />
                    <div className="mt-1.5 flex items-center justify-between text-[11px] font-medium tabular-nums text-white/45">
                      <div className="flex items-center gap-2">
                        <span>{formatTime(displayTime)}</span>
                        <button
                          type="button"
                          onClick={handleToggleMute}
                          aria-label={isMuted ? 'Unmute' : 'Mute'}
                          aria-pressed={isMuted}
                          title={isMuted ? 'Unmute' : 'Mute'}
                          className={`flex h-6 w-6 items-center justify-center rounded-lg transition-colors active:scale-90 ${
                            isMuted ? 'text-cyan-300' : 'text-white/60 hover:text-white'
                          }`}
                        >
                          {isMuted ? (
                            <VolumeX className="h-3.5 w-3.5" />
                          ) : effectiveVolume < 0.5 ? (
                            <Volume1 className="h-3.5 w-3.5" />
                          ) : (
                            <Volume2 className="h-3.5 w-3.5" />
                          )}
                        </button>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={handleStop}
                          aria-label="Stop"
                          title="Stop"
                          className="flex h-6 w-6 items-center justify-center rounded-lg text-white/60 transition-colors hover:text-white active:scale-90"
                        >
                          <Square className="h-3 w-3 fill-current" />
                        </button>
                        <span>{formatTime(duration)}</span>
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center justify-between px-2">
                    <button
                      type="button"
                      onClick={handleToggleShuffle}
                      aria-label="Toggle shuffle"
                      className={`flex h-10 w-10 items-center justify-center rounded-xl ${
                        isShuffle ? 'text-cyan-300' : 'text-white/50'
                      }`}
                    >
                      <Shuffle className="h-4 w-4" />
                    </button>

                    <button
                      type="button"
                      onClick={handlePrev}
                      aria-label="Previous track"
                      className="flex h-11 w-11 items-center justify-center rounded-2xl text-white/85 active:scale-95"
                    >
                      <SkipBack className="h-6 w-6" />
                    </button>

                    <button
                      type="button"
                      onClick={handleTogglePlay}
                      aria-label={isEffectivelyPlaying ? 'Pause' : 'Play'}
                      className="flex h-14 w-14 items-center justify-center rounded-full bg-cyan-400 text-[#071018] shadow-[0_0_28px_rgba(34,211,238,0.45)] active:scale-95"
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
                      className="flex h-11 w-11 items-center justify-center rounded-2xl text-white/85 active:scale-95"
                    >
                      <SkipForward className="h-6 w-6" />
                    </button>

                    <button
                      type="button"
                      onClick={handleToggleRepeat}
                      aria-label={`Repeat mode: ${repeatMode}`}
                      className={`flex h-10 w-10 items-center justify-center rounded-xl ${
                        repeatMode !== 'off' ? 'text-cyan-300' : 'text-white/50'
                      }`}
                    >
                      {repeatMode === 'one' ? (
                        <Repeat1 className="h-4 w-4" />
                      ) : (
                        <Repeat className="h-4 w-4" />
                      )}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
