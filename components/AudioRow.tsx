'use client';

import { useEffect, useRef, useState } from 'react';
import { Download, Pause, Play } from 'lucide-react';
import { getTrackCounts, subscribeTrackCounts, type TrackCountsSnapshot } from '@/lib/audio-counts';
import { downloadTrackFile } from '@/lib/download-track';
import { playNextAfter, primeNextAfter, registerPlaybackEntry, unregisterPlaybackEntry, type PlaybackEntry } from '@/lib/audio-playback';
import { isAudioPlayerOpen, openAudioPlayer, requestPlaybackToggle, type PlayerTrack } from '@/lib/audio-player';
import {
  getEngineState,
  pauseEngine,
  playEngineTrack,
  primeEngineAudio,
  resumeEngine,
  subscribeEngineEnded,
} from '@/lib/audio-engine';
import ShareDot from './ShareDot';
import { getNowPlaying, subscribeNowPlaying, type NowPlayingSnapshot } from '@/lib/audio-now-playing';
import { extractStoredFileId, recordTrackPlay } from '@/lib/media-url';
import { buildArtistCredit, buildAudioDownloadName } from '@/lib/download';
import Pined from './Pined';
import { usePinnedTrackFileUrls } from '@/lib/pinned-tracks';

interface DownloadCountUpdate {
  trackDownloads?: number;
  artistTotalDownloads?: number;
}

interface AudioRowProps {
  src: string;
  title: string;
  fileUrl?: string;
  album?: string | null;
  resolution?: string;
  fileName?: string;
  createdAt?: string;
  artistName?: string;
  featuredArtistName?: string | null;
  artistGenre?: string | null;
  downloadCount?: number;
  playCount?: number;
  showDownload?: boolean;
  thumbnailUrl?: string;
  isShared?: boolean;
  onPlay?: () => void;
  onDownload?: (countUpdate?: DownloadCountUpdate) => void;
  onNext?: () => void;
  playerQueue?: PlayerTrack[];
  playerQueueIndex?: number;
  // When set, the row does not control playback directly — clicks go through
  // the parent instead.
  delegatedPlay?: () => void;
  progress?: number;
}

function getDownloadUrl(fileUrl: string | undefined, filename?: string, title?: string, artistName?: string) {
  if (!fileUrl) return undefined;

  const fileId = extractStoredFileId(fileUrl);
  if (!fileId) return fileUrl;

  const params = new URLSearchParams({
    download: '1',
    filename: filename || buildAudioDownloadName(title || '', artistName),
    title: title || '',
  });
  if (artistName) params.set('artist', artistName);
  return `/api/dashboard/media/${encodeURIComponent(fileId)}?${params.toString()}`;
}

export default function AudioRow({
  src,
  title,
  fileUrl,
  artistName,
  featuredArtistName,
  thumbnailUrl,
  isShared,
  downloadCount,
  playCount,
  showDownload = true,
  onPlay,
  onDownload,
  playerQueue,
  playerQueueIndex = 0,
  delegatedPlay,
  progress,
}: AudioRowProps) {
  const pinnedFileUrls = usePinnedTrackFileUrls();
  const [currentSrc, setCurrentSrc] = useState(src);
  const [registrySnapshot, setRegistrySnapshot] = useState<NowPlayingSnapshot | undefined>(() => getNowPlaying(src));
  const [liveCounts, setLiveCounts] = useState<TrackCountsSnapshot | undefined>(() => getTrackCounts(src));
  const [isExpanded, setIsExpanded] = useState(false);
  const [downloadStatus, setDownloadStatus] = useState<'idle' | 'downloading' | 'done' | 'error'>('idle');
  const downloadTimerRef = useRef<number | null>(null);
  const downloadProgressRef = useRef(0);
  const playbackEntryRef = useRef<PlaybackEntry>({ title: '', play: () => {} });

  if (currentSrc !== src) {
    setCurrentSrc(src);
    setRegistrySnapshot(getNowPlaying(src));
    setLiveCounts(getTrackCounts(src));
    setIsExpanded(false);
  }

  const artistCredit = buildArtistCredit(artistName, featuredArtistName);
  const downloadName = buildAudioDownloadName(title, artistCredit || artistName);
  const downloadUrl = getDownloadUrl(fileUrl, downloadName, title, artistCredit);
  const hasArtistDetails = Boolean(artistCredit);
  const isEffectivelyPlaying = registrySnapshot?.isPlaying ?? false;

  const startPlayback = () => {
    if (delegatedPlay) {
      delegatedPlay();
      return;
    }

    const engine = getEngineState();
    if (engine.track?.src === src) {
      if (!engine.isPlaying) {
        resumeEngine();
        onPlay?.();
        primeNextAfter(playbackEntryRef.current);
      }
      return;
    }

    recordTrackPlay(src);
    playEngineTrack(
      {
        src,
        title: title || 'Untitled Track',
        artist: artistCredit || undefined,
        thumbnailUrl,
      },
      { resumeCached: true }
    );
    onPlay?.();
    primeNextAfter(playbackEntryRef.current);
  };

  // Start buffering this track early so clicking play starts almost instantly.
  const primeAudio = () => {
    if (delegatedPlay) return;
    primeEngineAudio(src);
  };

  useEffect(() => {
    return () => {
      if (downloadTimerRef.current) {
        window.clearTimeout(downloadTimerRef.current);
      }
      if (downloadProgressRef.current) {
        downloadProgressRef.current = 0;
      }
    };
  }, []);

  // Mirror the shared now-playing registry so this row always reflects the
  // active playback source (row, full-screen player, or floating button).
  useEffect(() => {
    return subscribeNowPlaying(src, (snapshot) => {
      setRegistrySnapshot(snapshot);
    });
  }, [src]);

  // Mirror the shared counts registry so this row always shows the latest live
  // play/download numbers, no matter where playback or a download happened.
  useEffect(() => {
    return subscribeTrackCounts(src, (snapshot) => {
      setLiveCounts(snapshot);
    });
  }, [src]);

  // Keep the auto-play queue entry in sync with this row's current title/play.
  useEffect(() => {
    playbackEntryRef.current.title = title;
    playbackEntryRef.current.prime = primeAudio;
    playbackEntryRef.current.play = () => {
      startPlayback();
    };
  });

  // Register this row so a finished track advances to the next one.
  useEffect(() => {
    const entry = playbackEntryRef.current;
    registerPlaybackEntry(entry);
    return () => unregisterPlaybackEntry(entry);
  }, []);

  // Advance to the next row when the shared engine finishes a track and the
  // full-screen player is not open (while open, the player follows its queue).
  useEffect(() => {
    return subscribeEngineEnded((endedSrc) => {
      if (endedSrc !== src) return;
      if (isAudioPlayerOpen()) return;
      playNextAfter(playbackEntryRef.current);
    });
  }, [src]);

  const togglePlayback = () => {
    if (delegatedPlay) {
      if (isEffectivelyPlaying) requestPlaybackToggle(src);
      else delegatedPlay();
      return;
    }

    if (isEffectivelyPlaying) {
      pauseEngine();
      return;
    }

    startPlayback();
  };

  const togglePlay = (e: React.MouseEvent) => {
    e.stopPropagation();
    togglePlayback();
  };

  const handleRowClick = () => {
    setIsExpanded(true);
    togglePlayback();
  };

  const isPinned = (() => {
    if (!fileUrl && !src) return false;
    if (pinnedFileUrls.length === 0) return false;
    const pinnedSet = new Set(pinnedFileUrls);
    const candidates = fileUrl ? [fileUrl, src] : [src];
    for (const candidate of candidates) {
      if (pinnedSet.has(candidate)) return true;
      const matchId = candidate.match(/[?&]id=([^&]+)/)?.[1];
      if (matchId && Array.from(pinnedSet).some((pinned) => pinned === matchId || pinned.includes(matchId))) {
        return true;
      }
    }
    return false;
  })();

  // Live counts from the shared registry override the (possibly stale) props so
  // the number on screen matches the global source of truth the moment a play
  // or download happens anywhere in the app.
  const effectivePlayCount = liveCounts?.playCount != null
    ? liveCounts.playCount
    : Number.isFinite(playCount) ? Number(playCount) : 0;
  const effectiveDownloadCount = liveCounts?.downloadCount != null
    ? liveCounts.downloadCount
    : Number.isFinite(downloadCount) ? Number(downloadCount) : 0;

  const handleDownloadClick = async (event: React.MouseEvent<HTMLAnchorElement>) => {
    event.preventDefault();
    event.stopPropagation();

    if (!downloadUrl) return;

    if (downloadTimerRef.current) {
      window.clearTimeout(downloadTimerRef.current);
    }

    setDownloadStatus('downloading');
    downloadProgressRef.current = 8;

    const result = await downloadTrackFile({
      url: downloadUrl,
      title,
      artist: artistCredit || undefined,
      fileName: downloadName,
      src,
      onStatus: (status, progressValue) => {
        setDownloadStatus(status);
        downloadProgressRef.current = progressValue;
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
      onDownload?.({
        trackDownloads: result.trackDownloads,
        artistTotalDownloads: result.artistTotalDownloads,
      });
    }
  };

  const playButton = (
    <button
      type="button"
      onClick={togglePlay}
      aria-label={isEffectivelyPlaying ? 'Pause track' : 'Play track'}
      className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-amber-400 text-white transition-all duration-200 hover:bg-amber-300 hover:scale-105 active:scale-95 focus:outline-none cursor-pointer ${
        isEffectivelyPlaying ? 'shadow-lg shadow-amber-400/50' : 'shadow-md shadow-amber-400/20'
      }`}
    >
      {isEffectivelyPlaying ? <Pause size={17} fill="currentColor" /> : <Play size={17} fill="currentColor" className="ml-0.5" />}
    </button>
  );

  if (!hasArtistDetails) {
    return (
      <div onClick={handleRowClick} onPointerEnter={primeAudio} onFocus={primeAudio} className="cursor-pointer">
        {isExpanded || isEffectivelyPlaying ? playButton : (
          <div className="flex min-w-0 items-center gap-1.5 text-Eltext1 text-sm font-semibold truncate">
            {isPinned && <Pined size="sm" />}
            <span className="truncate">{title}</span>
          </div>
        )}
      </div>
    );
  }

  // Progress bar stays live no matter which surface is driving playback: the
  // shared engine reports time updates into the now-playing registry.
  const registryDuration = registrySnapshot?.duration ?? 0;
  const registryProgress =
    Number.isFinite(registryDuration) && registryDuration > 0
      ? Math.min(100, Math.max(0, ((registrySnapshot?.currentTime ?? 0) / registryDuration) * 100))
      : 0;
  const progressBarVisible = isEffectivelyPlaying;
  const progressBarValue = delegatedPlay ? (progress ?? 0) : registryProgress;

  return (
    <article
      onClick={handleRowClick}
      onPointerEnter={primeAudio}
      onFocus={primeAudio}
      className="group relative flex min-w-0 items-center gap-3 sm:gap-3 px-3 py-2.5 transition cursor-pointer text-Eltext1 sm:px-4 sm:py-3 bg-cardcl/40 shadow-lg shadow-black/5"
      >
      {/* Active gradient overlay — fades left-to-right when playing */}
      <div
        aria-hidden
        className={`pointer-events-none absolute inset-0 bg-linear-to-r from-amber-400/20 to-transparent transition-opacity duration-300 group-hover:opacity-100 ${
          isEffectivelyPlaying ? 'opacity-100' : 'opacity-0'
        }`}
      />

      <div className="flex min-w-0 flex-1 items-center gap-3 sm:gap-3">
        <div className="shrink-0">
          <div
            className="relative h-10 w-10 sm:h-11 sm:w-11 rounded-md overflow-hidden bg-mrow/60 flex items-center justify-center cursor-pointer group/thumb"
            onClick={(e) => {
              e.stopPropagation();
              // Inside the full-screen player, treat the thumbnail like the play
              // button so it switches/toggles the track without closing the player.
              if (delegatedPlay) {
                void togglePlay(e);
                return;
              }
              openAudioPlayer({
                track: {
                  id: src,
                  title,
                  artist: artistCredit || undefined,
                  src,
                  thumbnailUrl,
                  playCount: effectivePlayCount,
                  downloadCount: effectiveDownloadCount,
                },
                queue: playerQueue && playerQueue.length > 0 ? playerQueue : undefined,
                queueIndex: playerQueueIndex >= 0 ? playerQueueIndex : 0,
              });
            }}
            title={delegatedPlay ? 'Play track' : 'Open full screen player'}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={thumbnailUrl || '/noll.jpg'}
              alt={thumbnailUrl ? title : 'Default music thumbnail'}
              onPointerEnter={primeAudio}
              onFocus={primeAudio}
              className="h-full w-full object-cover transition-transform duration-300 group-hover/thumb:scale-110"
            />
          </div>
        </div>

        {/* Title + artist + plays */}
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-1.5">
            <span className="block min-w-0 truncate text-xs font-semibold text-Eltext1 sm:text-sm">
              {title}
            </span>
            {isPinned && <Pined size="xs" className="scale-125" />}
            {isShared && <ShareDot size="xs" className="relative border-cardcl" />}
          </div>
          <span className="mt-0.5 block truncate text-[10px] text-secondry/60 sm:text-xs">
            {artistCredit}
          </span>
        </div>
      </div>

      {/* Play / Pause button */}
      {playButton}

      {/* Download button */}
      {showDownload && downloadUrl && (
        <a
          href={downloadUrl}
          download={downloadName}
          onClick={handleDownloadClick}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-amber-400/30 bg-amber-400/10 px-2.5 py-2 text-[11px] font-semibold text-Eltext1 transition hover:border-amber-300 hover:bg-amber-400/20 sm:px-3 cursor-pointer"
          aria-label={`Download ${title}`}
        >
          <Download size={14} />
          <span className="hidden sm:inline">
            {downloadStatus === 'downloading' ? 'Downloading…' : downloadStatus === 'done' ? 'Saved' : 'Download'}
          </span>
        </a>
      )}

      {/* Playback progress bar — bottom border style, visible while clicked & playing */}
      <div
        className={`absolute inset-x-0 bottom-0 h-0.5 bg-black/10 transition-opacity duration-300 ${
          progressBarVisible ? 'opacity-100' : 'opacity-0'
        }`}
      >
        <div
          className="h-full bg-amber-400 transition-[width] duration-200 ease-linear"
          style={{ width: `${progressBarValue}%` }}
        />
      </div>
    </article>
  );
}
