'use client';

import { useSyncExternalStore } from 'react';
import { Pause, Play } from 'lucide-react';
import {
  getCurrentNowPlaying,
  subscribeCurrentNowPlaying,
  type NowPlayingSnapshot,
} from '@/lib/audio-now-playing';
import {
  getEngineServerState,
  getEngineState,
  pauseEngine,
  resumeEngine,
  subscribeEngineState,
} from '@/lib/audio-engine';
import { openAudioPlayer } from '@/lib/audio-player';

function getServerNowPlaying(): NowPlayingSnapshot | undefined {
  return undefined;
}

const RING_SIZE = 64;
const STROKE_WIDTH = 3;
const RADIUS = (RING_SIZE - STROKE_WIDTH) / 2;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

export default function FloatingButton() {
  const engine = useSyncExternalStore(
    subscribeEngineState,
    getEngineState,
    getEngineServerState
  );
  const nowPlaying = useSyncExternalStore(
    subscribeCurrentNowPlaying,
    getCurrentNowPlaying,
    getServerNowPlaying
  );

  const engineTrack = engine.track;
  const track = engineTrack ?? nowPlaying ?? null;

  if (!track || !track.src) return null;

  const isCurrentEngineTrack = engineTrack?.src === track.src;
  const isPlaying = isCurrentEngineTrack
    ? engine.isPlaying
    : Boolean(nowPlaying?.isPlaying);
  const currentTime = isCurrentEngineTrack
    ? engine.currentTime
    : nowPlaying?.currentTime ?? 0;
  const duration = isCurrentEngineTrack
    ? engine.duration
    : nowPlaying?.duration ?? 0;

  // Hide when playback has stopped or ended (reset to the start), while
  // keeping the button visible for a paused track so it can be resumed.
  const isStopped = !isPlaying && currentTime <= 0;
  if (isStopped) return null;

  const progress =
    Number.isFinite(duration) && duration > 0
      ? Math.min(100, Math.max(0, (currentTime / duration) * 100))
      : 0;
  const strokeDashoffset = CIRCUMFERENCE - (progress / 100) * CIRCUMFERENCE;

  const title = track.title || 'Untitled Track';
  const artist = track.artist || 'Audio Track';
  const thumbnailUrl = track.thumbnailUrl || '/noll.jpg';

  const togglePlayback = (event: React.MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();

    if (isCurrentEngineTrack) {
      if (engine.isPlaying) pauseEngine();
      else resumeEngine();
      return;
    }

    if (nowPlaying?.isPlaying) {
      pauseEngine();
    } else {
      resumeEngine();
    }
  };

  const openPlayer = () => {
    openAudioPlayer({
      track: {
        id: (track as { id?: string }).id || track.src,
        title,
        artist: track.artist,
        src: track.src,
        thumbnailUrl,
      },
    });
  };

  return (
    <div className="pointer-events-none fixed right-4 bottom-24 z-40 sm:right-auto sm:bottom-8 sm:left-[calc(50%+164px)]">
      <div className="group pointer-events-auto relative flex items-center">
        {/* Hover Track Info Pill (Desktop, to the right of the button) */}
        <div className="pointer-events-none absolute top-1/2 left-full hidden ml-3 max-w-44 -translate-x-1.5 -translate-y-1/2 rounded-xl border border-white/10 bg-[#0d1016]/90 px-3.5 py-1.5 text-left opacity-0 shadow-xl backdrop-blur-xl transition-all duration-200 group-hover:translate-x-0 group-hover:opacity-100 sm:block">
          <p className="truncate text-xs font-semibold text-white">{title}</p>
          <p className="truncate text-[10px] text-white/50">{artist}</p>
        </div>

        {/* Circular Floating Player */}
        <div className="relative h-16 w-16 shrink-0">
          {/* Outer Glass Ring & SVG Progress */}
          <button
            type="button"
            onClick={openPlayer}
            aria-label={`Open full screen player for ${title}`}
            title={`Open ${title}`}
            className="relative flex h-full w-full items-center justify-center rounded-full bg-[#0d1016]/90 p-1.5 shadow-2xl shadow-black/60 backdrop-blur-xl transition-transform duration-200 hover:scale-105 active:scale-95 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/70 cursor-pointer"
          >
            {/* Circular Progress SVG */}
            <svg
              className="pointer-events-none absolute inset-0 -rotate-90"
              width={RING_SIZE}
              height={RING_SIZE}
              viewBox={`0 0 ${RING_SIZE} ${RING_SIZE}`}
              aria-hidden
            >
              <circle
                cx={RING_SIZE / 2}
                cy={RING_SIZE / 2}
                r={RADIUS}
                fill="none"
                stroke="rgba(255, 255, 255, 0.12)"
                strokeWidth={STROKE_WIDTH}
              />
              <circle
                cx={RING_SIZE / 2}
                cy={RING_SIZE / 2}
                r={RADIUS}
                fill="none"
                stroke="#fbbf24"
                strokeWidth={STROKE_WIDTH}
                strokeLinecap="round"
                strokeDasharray={CIRCUMFERENCE}
                strokeDashoffset={strokeDashoffset}
                className="transition-[stroke-dashoffset] duration-200 ease-linear"
              />
            </svg>

            {/* Album Art (Spins like a vinyl when playing) */}
            <span className="relative h-full w-full overflow-hidden rounded-full border border-white/15 bg-neutral-900">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={thumbnailUrl}
                alt=""
                className={`h-full w-full object-cover ${
                  isPlaying ? 'animate-[spin_10s_linear_infinite]' : ''
                }`}
              />
              {/* Subtle center dim for contrast */}
              <span
                className={`absolute inset-0 bg-black/25 transition-opacity duration-200 ${
                  isPlaying
                    ? 'opacity-40 group-hover:opacity-60'
                    : 'opacity-50 group-hover:opacity-70'
                }`}
              />
            </span>
          </button>

          {/* Compact Corner Play/Pause Badge */}
          <button
            type="button"
            onClick={togglePlayback}
            aria-label={isPlaying ? 'Pause current track' : 'Resume current track'}
            title={isPlaying ? 'Pause' : 'Play'}
            className="absolute -right-1 -bottom-1 flex h-7 w-7 items-center justify-center rounded-full border-2 border-[#0d1016] bg-amber-400 text-[#0d1016] shadow-lg shadow-amber-400/30 transition-transform hover:scale-110 hover:bg-amber-300 active:scale-95 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-200 cursor-pointer"
          >
            {isPlaying ? (
              <Pause size={12} fill="currentColor" />
            ) : (
              <Play size={12} fill="currentColor" className="ml-0.5" />
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
