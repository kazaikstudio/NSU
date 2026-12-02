"use client";

import type { CSSProperties, ChangeEvent, MouseEvent, PointerEvent, TouchEvent } from "react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  Captions,
  Info,
  Maximize,
  Minimize,
  PictureInPicture2,
  Play,
  Settings,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
} from "lucide-react";

type ModernVideoPlayerProps = {
  src?: string;
  youtubeVideoId?: string;
  poster?: string;
  loading?: boolean;
  onPreviousAction?: () => void;
  onNextAction?: () => void;
  onEndedAction?: () => void;
  onSurfaceAction?: () => void;
  onPlayStateChange?: (playing: boolean) => void;
  onRatioAction?: (width: number, height: number) => void;
};

type WebkitVideoElement = HTMLVideoElement & {
  webkitEnterFullscreen?: () => void;
  webkitExitFullscreen?: () => void;
  webkitDisplayingFullscreen?: boolean;
};

type ScreenOrientationWithLock = ScreenOrientation & {
  lock?: (orientation: "landscape") => Promise<void>;
  unlock?: () => void;
};

const MOBILE_PLAYER_QUERY = "(max-width: 639px)";

function subscribeToMobilePlayer(callback: () => void) {
  const mediaQuery = window.matchMedia(MOBILE_PLAYER_QUERY);
  mediaQuery.addEventListener("change", callback);
  return () => mediaQuery.removeEventListener("change", callback);
}

function getMobilePlayerSnapshot() {
  return window.matchMedia(MOBILE_PLAYER_QUERY).matches;
}

function getServerMobilePlayerSnapshot() {
  return false;
}

function formatTime(timeInSeconds: number) {
  if (Number.isNaN(timeInSeconds)) return "00:00";
  const minutes = Math.floor(timeInSeconds / 60);
  const seconds = Math.floor(timeInSeconds % 60);
  return `${minutes.toString().padStart(2, "0")}:${seconds.toString().padStart(2, "0")}`;
}

export default function ModernVideoPlayer({ src, youtubeVideoId, poster, loading = false, onPreviousAction, onNextAction, onEndedAction, onSurfaceAction, onPlayStateChange, onRatioAction }: ModernVideoPlayerProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const hideTimerRef = useRef<number | null>(null);
  const isPlayingRef = useRef(false);
  const isSeekingRef = useRef(false);

  const [isPlaying, setIsPlaying] = useState(false);
  const [progress, setProgress] = useState(0);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState(1);
  const [isMuted, setIsMuted] = useState(false);
  const [showControls, setShowControls] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isCaptionsEnabled, setIsCaptionsEnabled] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showVideoInfo, setShowVideoInfo] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [videoResolution, setVideoResolution] = useState("");

  const isMobile = useSyncExternalStore(subscribeToMobilePlayer, getMobilePlayerSnapshot, getServerMobilePlayerSnapshot);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !src || youtubeVideoId) return;

    video.load();
    video.play().then(() => {
      setIsPlaying(true);
    }).catch(() => {
      setIsPlaying(false);
    });
  }, [src, youtubeVideoId]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    const handleTimeUpdate = () => {
      if (isSeekingRef.current) {
        return;
      }

      setCurrentTime(video.currentTime);
      if (video.duration) {
        setProgress((video.currentTime / video.duration) * 100);
      }
    };

    const handleLoadedMetadata = () => {
      setDuration(video.duration || 0);
      if (video.videoWidth && video.videoHeight) {
        setVideoResolution(`${video.videoWidth} × ${video.videoHeight}`);
        onRatioAction?.(video.videoWidth, video.videoHeight);
      }
    };

    const handleFullscreenChange = () => {
      const fullscreen = Boolean(document.fullscreenElement);
      setIsFullscreen(fullscreen);
      if (!fullscreen) {
        (screen.orientation as ScreenOrientationWithLock).unlock?.();
      }
    };
    const handleWebkitFullscreenChange = () => {
      const fullscreen = Boolean((video as WebkitVideoElement).webkitDisplayingFullscreen);
      setIsFullscreen(fullscreen);
      if (!fullscreen) {
        (screen.orientation as ScreenOrientationWithLock).unlock?.();
      }
    };

    video.addEventListener("timeupdate", handleTimeUpdate);
    video.addEventListener("loadedmetadata", handleLoadedMetadata);
    document.addEventListener("fullscreenchange", handleFullscreenChange);
    video.addEventListener("webkitbeginfullscreen", handleWebkitFullscreenChange);
    video.addEventListener("webkitendfullscreen", handleWebkitFullscreenChange);

    return () => {
      video.removeEventListener("timeupdate", handleTimeUpdate);
      video.removeEventListener("loadedmetadata", handleLoadedMetadata);
      document.removeEventListener("fullscreenchange", handleFullscreenChange);
      video.removeEventListener("webkitbeginfullscreen", handleWebkitFullscreenChange);
      video.removeEventListener("webkitendfullscreen", handleWebkitFullscreenChange);
    };
  }, [src, onRatioAction]);

  useEffect(() => {
    isPlayingRef.current = isPlaying;
  }, [isPlaying]);

  useEffect(() => {
    onPlayStateChange?.(isPlaying);
  }, [isPlaying, onPlayStateChange]);

  useEffect(() => {
    return () => {
      if (hideTimerRef.current) {
        window.clearTimeout(hideTimerRef.current);
      }
    };
  }, []);

  const queueHideControls = () => {
    if (hideTimerRef.current) {
      window.clearTimeout(hideTimerRef.current);
    }

    hideTimerRef.current = window.setTimeout(() => {
      if (isPlayingRef.current) {
        setShowControls(false);
      }
    }, 2200);
  };

  const revealControls = () => {
    setShowControls(true);
    if (isPlayingRef.current) {
      queueHideControls();
    }
  };

  const handleSurfaceTouch = (event: TouchEvent<HTMLDivElement>) => {
    if (event.target instanceof Element && event.target.closest("button, input")) {
      revealControls();
      return;
    }

    if (!isMobile) {
      revealControls();
      return;
    }

    if (showControls) {
      if (hideTimerRef.current) {
        window.clearTimeout(hideTimerRef.current);
      }
      setShowControls(false);
      return;
    }

    revealControls();
  };

  const togglePlay = () => {
    const video = videoRef.current;
    if (!video) return;

    onSurfaceAction?.();
    if (video.paused) {
      video.play().then(() => {
        setIsPlaying(true);
        queueHideControls();
      }).catch(() => {
        setIsPlaying(false);
      });
      return;
    }

    video.pause();
    setIsPlaying(false);
    setShowControls(true);
  };

  const handleSeek = (event: ChangeEvent<HTMLInputElement>) => {
    const video = videoRef.current;
    if (!video) return;

    isSeekingRef.current = true;
    const nextProgress = Number.parseFloat(event.target.value);
    const nextTime = (nextProgress / 100) * (duration || 0);
    setProgress(nextProgress);
    setCurrentTime(nextTime);
    revealControls();
  };

  const commitSeek = (nextProgress: number) => {
    const video = videoRef.current;
    if (!video) return;

    const nextTime = (nextProgress / 100) * (duration || 0);
    video.currentTime = nextTime;
    setProgress(nextProgress);
    setCurrentTime(nextTime);
    isSeekingRef.current = false;
    revealControls();
  };

  const handleSeekMouseUp = (event: MouseEvent<HTMLInputElement>) => {
    commitSeek(Number.parseFloat(event.currentTarget.value));
  };

  const handleSeekPointerUp = (event: PointerEvent<HTMLInputElement>) => {
    commitSeek(Number.parseFloat(event.currentTarget.value));
  };

  const handleSeekTouchEnd = (event: TouchEvent<HTMLInputElement>) => {
    commitSeek(Number.parseFloat(event.currentTarget.value));
  };

  const handleVolumeChange = (event: ChangeEvent<HTMLInputElement>) => {
    const video = videoRef.current;
    if (!video) return;

    const nextVolume = Number.parseFloat(event.target.value);
    video.volume = nextVolume;
    video.muted = nextVolume === 0;
    setVolume(nextVolume);
    setIsMuted(nextVolume === 0);
    revealControls();
  };

  const toggleMute = () => {
    const video = videoRef.current;
    if (!video) return;

    if (video.muted || video.volume === 0) {
      const restoredVolume = volume > 0 ? volume : 0.5;
      video.muted = false;
      video.volume = restoredVolume;
      setVolume(restoredVolume);
      setIsMuted(false);
    } else {
      video.muted = true;
      setIsMuted(true);
    }

    revealControls();
  };

  const toggleCaptions = () => {
    const video = videoRef.current;
    if (!video) return;

    let captionsEnabled = false;
    for (let index = 0; index < video.textTracks.length; index += 1) {
      const track = video.textTracks[index];
      if (track.kind !== "captions" && track.kind !== "subtitles") continue;
      if (track.mode === "showing") captionsEnabled = true;
    }

    const nextEnabled = !captionsEnabled;
    for (let index = 0; index < video.textTracks.length; index += 1) {
      const track = video.textTracks[index];
      if (track.kind === "captions" || track.kind === "subtitles") {
        track.mode = nextEnabled ? "showing" : "disabled";
      }
    }
    setIsCaptionsEnabled(nextEnabled);
  };

  const selectPlaybackRate = (rate: number) => {
    const video = videoRef.current;
    if (video) video.playbackRate = rate;
    setPlaybackRate(rate);
    setShowSettings(false);
  };

  const togglePictureInPicture = () => {
    const video = videoRef.current;
    if (!video || !document.pictureInPictureEnabled) return;

    void video.requestPictureInPicture().catch((error: unknown) => {
      console.error("Could not enter picture-in-picture mode:", error);
    });
  };

  const toggleFullscreen = () => {
    const container = containerRef.current;
    const video = videoRef.current as WebkitVideoElement | null;
    if (!container || !video) return;

    const lockLandscape = () => {
      if (!isMobile) return;
      const lock = (screen.orientation as ScreenOrientationWithLock).lock;
      if (lock) {
        void lock.call(screen.orientation, "landscape").catch(() => undefined);
      }
    };

    if (!document.fullscreenElement) {
      if (isMobile && video.webkitEnterFullscreen) {
        video.webkitEnterFullscreen();
        window.setTimeout(lockLandscape, 100);
      } else {
        void container.requestFullscreen().then(lockLandscape).catch(() => {
          video.webkitEnterFullscreen?.();
          window.setTimeout(lockLandscape, 100);
        });
      }
    } else {
      if (video.webkitDisplayingFullscreen) {
        video.webkitExitFullscreen?.();
      } else {
        void document.exitFullscreen().catch(() => undefined);
      }
      (screen.orientation as ScreenOrientationWithLock).unlock?.();
    }
    revealControls();
  };

  const playerStyle: CSSProperties = {
    position: "relative",
    overflow: "hidden",
    borderRadius: isFullscreen ? 0 : 14,
    background: "var(--video-player-stage)",
    border: isFullscreen ? 0 : "1px solid var(--video-player-frame-border)",
    boxShadow: isFullscreen ? "none" : "0 12px 30px rgba(0, 0, 0, 0.24)",
    ...(isFullscreen
      ? {
          width: "100%",
          height: "100%",
          maxWidth: "none",
          maxHeight: "none",
          margin: 0,
          aspectRatio: "auto",
        }
      : {
          width: "auto",
          height: "auto",
          maxWidth: "100%",
          maxHeight: isMobile ? "calc(100dvh - 140px)" : "calc(100dvh - 22px)",
          margin: "0 auto",
          aspectRatio: "16 / 9",
        }),
  };

  const videoStyle: CSSProperties = {
    width: "100%",
    height: "100%",
    objectFit: "contain",
    display: "block",
    background: "var(--video-player-stage)",
  };

  const loadingStyle: CSSProperties = {
    position: "absolute",
    inset: 0,
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    color: "var(--video-player-control)",
    fontSize: "0.95rem",
    letterSpacing: "0.03em",
    background: "var(--video-player-popup-bg)",
  };

  const overlayButtonStyle: CSSProperties = {
    position: "absolute",
    inset: 0,
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    background: "rgba(0, 0, 0, 0.1)",
    border: 0,
    padding: 0,
    cursor: "pointer",
    zIndex: 1,
  };

  const playBubbleStyle: CSSProperties = {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    width: isMobile ? 58 : 64,
    height: isMobile ? 58 : 64,
    borderRadius: 999,
    color: "var(--video-player-control)",
    background: "transparent",
    border: 0,
    filter: "drop-shadow(0 1px 5px var(--video-player-shadow))",
  };

  const controlsStyle: CSSProperties = {
    position: "absolute",
    left: isMobile ? 0 : 2,
    right: isMobile ? 0 : 2,
    bottom: isMobile ? 0 : 2,
    padding: isMobile ? "36px 14px 8px" : "4px 10px 6px",
    display: "flex",
    flexDirection: "column",
    gap: isMobile ? 0 : 2,
    background: "transparent",
    backdropFilter: "none",
    borderRadius: isMobile ? 0 : "0 0 11px 11px",
    transition: "opacity 220ms ease, transform 220ms ease",
    opacity: showControls ? 1 : 0,
    transform: showControls ? "translateY(0)" : "translateY(8px)",
    pointerEvents: showControls ? "auto" : "none",
    zIndex: 2,
  };

  const seekWrapStyle: CSSProperties = {
    padding: isMobile ? 0 : "0 2px",
    border: 0,
    background: "transparent",
  };

  const seekTopStyle: CSSProperties = {
    display: isMobile ? "flex" : "none",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 5,
    fontSize: 11,
    fontWeight: 700,
    color: "var(--video-player-control)",
  };

  const rangeShellStyle: CSSProperties = {
    position: "relative",
    display: "flex",
    alignItems: "center",
    height: 14,
    flex: 1,
  };

  const rangeTrackStyle: CSSProperties = {
    position: "absolute",
    left: 0,
    right: 0,
    top: "50%",
    height: 3,
    borderRadius: 999,
    background: "var(--video-player-track)",
    transform: "translateY(-50%)",
    pointerEvents: "none",
  };

  const rangeFillStyle = (width: string, height?: number): CSSProperties => ({
    position: "absolute",
    left: 0,
    top: "50%",
    height: height ?? 3,
    width,
    borderRadius: 999,
    background: "#fb174d",
    boxShadow: "none",
    transform: "translateY(-50%)",
    pointerEvents: "none",
  });

  const rangeStyle: CSSProperties = {
    position: "relative",
    zIndex: 1,
    width: "100%",
    margin: 0,
    appearance: "none",
    WebkitAppearance: "none",
    background: "transparent",
    cursor: "pointer",
    accentColor: "#fb174d",
    borderRadius: 999,
    height: 14,
    padding: 0,
    border: 0,
    touchAction: "none",
    outline: "none",
  };

  const volumeRangeShellStyle: CSSProperties = {
    ...rangeShellStyle,
    flex: "0 0 76px",
  };

  const panelStyle: CSSProperties = {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    padding: isMobile ? 0 : "0 2px",
    color: "var(--video-player-control)",
  };

  const rowStyle: CSSProperties = {
    display: "flex",
    alignItems: "center",
    flexDirection: "row",
    justifyContent: "space-between",
    gap: isMobile ? 8 : 10,
    width: "100%",
  };

  const rowGroupStyle: CSSProperties = {
    display: "flex",
    alignItems: "center",
    gap: isMobile ? 6 : 8,
    width: "auto",
    minWidth: 0,
  };

  const pillStyle: CSSProperties = {
    display: "inline-flex",
    alignItems: "center",
    gap: 6,
    minHeight: 34,
    padding: "0 12px",
    borderRadius: 999,
    border: 0,
    background: "var(--video-player-control-bg)",
    flexShrink: 0,
  };

  const timeStyle: CSSProperties = {
    fontSize: 12,
    fontWeight: 700,
    color: "var(--video-player-control)",
  };

  const timeMutedStyle: CSSProperties = {
    color: "var(--video-player-muted)",
  };

  const primaryButtonStyle: CSSProperties = {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    width: 36,
    height: 36,
    borderRadius: 999,
    color: "var(--video-player-control)",
    background: "var(--video-player-control-bg)",
    boxShadow: "none",
    border: 0,
    cursor: "pointer",
  };

  const iconButtonStyle: CSSProperties = {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    width: 34,
    height: 34,
    borderRadius: 999,
    color: "var(--video-player-control)",
    background: "var(--video-player-control-bg)",
    border: 0,
    cursor: "pointer",
    flexShrink: 0,
  };

  const topControlsStyle: CSSProperties = {
    position: "absolute",
    top: isMobile ? 10 : 10,
    right: isMobile ? 10 : 10,
    display: "flex",
    alignItems: "center",
    gap: isMobile ? 10 : 8,
    zIndex: 3,
    opacity: showControls ? 1 : 0,
    pointerEvents: showControls ? "auto" : "none",
    transition: "opacity 220ms ease",
  };

  const topIconButtonStyle: CSSProperties = {
    ...iconButtonStyle,
    width: isMobile ? 30 : 28,
    height: isMobile ? 30 : 28,
    background: "var(--video-player-control-bg)",
    backdropFilter: "blur(4px)",
  };

  const settingsMenuStyle: CSSProperties = {
    position: "absolute",
    right: isMobile ? 12 : 18,
    bottom: isMobile ? 52 : 56,
    zIndex: 4,
    display: "flex",
    flexDirection: "column",
    gap: 2,
    minWidth: 136,
    padding: 6,
    borderRadius: 10,
    background: "var(--video-player-popup-bg)",
    color: "var(--video-player-popup-text)",
    boxShadow: "0 4px 18px rgba(0,0,0,0.4)",
  };

  const infoPanelStyle: CSSProperties = {
    position: "absolute",
    top: 46,
    right: 12,
    zIndex: 4,
    padding: "8px 10px",
    borderRadius: 8,
    background: "var(--video-player-popup-bg)",
    color: "var(--video-player-popup-text)",
    fontSize: 12,
    lineHeight: 1.5,
  };

  const supportsPictureInPicture =
    typeof document !== "undefined" && document.pictureInPictureEnabled;

  return (
    <div
      ref={containerRef}
      className="modern-video-player"
      style={playerStyle}
      onMouseMove={revealControls}
      onMouseLeave={() => isPlaying && setShowControls(false)}
      onTouchStart={handleSurfaceTouch}
    >
      <style>{`
        .modern-video-range {
          -webkit-appearance: none;
          appearance: none;
        }

        .modern-video-range:focus-visible {
          outline: 2px solid #fb174d;
          outline-offset: 3px;
          border-radius: 999px;
        }

        .modern-video-range::-webkit-slider-thumb {
          -webkit-appearance: none;
          appearance: none;
          display: block;
          box-sizing: border-box;
          width: 12px;
          min-width: 12px;
          max-width: 12px;
          height: 12px;
          min-height: 12px;
          max-height: 12px;
          margin-top: -4.5px;
          border: none;
          outline: none;
          border-radius: 999px;
          background: #fb174d;
          box-shadow: 0 0 0 2px rgba(251, 23, 77, 0.2);
        }

        .modern-video-range::-moz-range-thumb {
          -webkit-appearance: none;
          appearance: none;
          display: block;
          box-sizing: border-box;
          width: 12px;
          height: 12px;
          border: none;
          outline: none;
          border-radius: 999px;
          background: #fb174d;
          box-shadow: 0 0 0 2px rgba(251, 23, 77, 0.2);
        }

        .modern-video-range::-webkit-slider-runnable-track {
          height: 3px;
          background: transparent;
          border: none;
          border-radius: 999px;
        }

        .modern-video-range::-moz-range-track {
          height: 3px;
          background: transparent;
          border: none;
          border-radius: 999px;
        }

        .modern-video-range::-moz-focus-outer {
          border: 0;
        }
      `}</style>
      {loading ? (
        <div style={loadingStyle}>Loading video...</div>
      ) : youtubeVideoId ? (
        <iframe
          src={`https://www.youtube-nocookie.com/embed/${encodeURIComponent(youtubeVideoId)}?controls=1&playsinline=1&rel=0`}
          title="YouTube video player"
          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
          allowFullScreen
          className="absolute inset-0 h-full w-full border-0"
        />
      ) : (
        <video
          ref={videoRef}
          src={src}
          poster={poster}
          style={videoStyle}
          playsInline
          crossOrigin="anonymous"
          onClick={togglePlay}
          onPlay={() => {
            setIsPlaying(true);
            queueHideControls();
          }}
          onPause={() => {
            setIsPlaying(false);
            setShowControls(true);
          }}
          onEnded={() => {
            setIsPlaying(false);
            setShowControls(true);
            onEndedAction?.();
          }}
        />
      )}

      {!loading && !youtubeVideoId && !isPlaying ? (
        <button type="button" style={overlayButtonStyle} onClick={togglePlay} aria-label="Play video">
          <span style={playBubbleStyle}>
            <Play size={isMobile ? 42 : 46} fill="currentColor" />
          </span>
        </button>
      ) : null}

      {!loading && !youtubeVideoId ? (
        <div style={topControlsStyle}>
          {isMobile ? (
            <>
              <button
                type="button"
                onClick={toggleCaptions}
                style={topIconButtonStyle}
                aria-label="Toggle captions"
                aria-pressed={isCaptionsEnabled}
                title="Captions"
              >
                <Captions size={20} />
              </button>
              <button
                type="button"
                onClick={() => setShowSettings((show) => !show)}
                style={topIconButtonStyle}
                aria-label="Playback settings"
                aria-expanded={showSettings}
                title="Settings"
              >
                <Settings size={20} />
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={() => setShowVideoInfo((show) => !show)}
              style={topIconButtonStyle}
              aria-label="Video information"
              aria-expanded={showVideoInfo}
              title="Video information"
            >
              <Info size={19} />
            </button>
          )}
        </div>
      ) : null}

      {showVideoInfo && !isMobile && !loading && !youtubeVideoId ? (
        <div style={infoPanelStyle}>
          <div>Duration: {formatTime(duration)}</div>
          {videoResolution ? <div>Resolution: {videoResolution}</div> : null}
        </div>
      ) : null}

      {showSettings && !loading && !youtubeVideoId ? (
        <div role="menu" aria-label="Playback speed" style={settingsMenuStyle}>
          {[0.5, 0.75, 1, 1.25, 1.5, 2].map((rate) => (
            <button
              key={rate}
              type="button"
              role="menuitemradio"
              aria-checked={playbackRate === rate}
              onClick={() => selectPlaybackRate(rate)}
              style={{
                width: "100%",
                padding: "7px 9px",
                border: 0,
                borderRadius: 6,
                background: playbackRate === rate ? "var(--video-player-menu-active)" : "transparent",
                color: "var(--video-player-popup-text)",
                textAlign: "left",
                cursor: "pointer",
                fontSize: 13,
              }}
            >
              {rate === 1 ? "Normal" : `${rate}×`}
            </button>
          ))}
        </div>
      ) : null}

      {!loading && !youtubeVideoId ? (
        <div style={controlsStyle}>
          <div style={seekWrapStyle}>
            <div style={seekTopStyle}>
              <div style={pillStyle}>
                <span style={timeStyle}>{formatTime(currentTime)}</span>
                <span style={timeMutedStyle}>/</span>
                <span style={timeMutedStyle}>{formatTime(duration)}</span>
              </div>
              <button
                type="button"
                onClick={toggleFullscreen}
                style={iconButtonStyle}
                aria-label={isFullscreen ? "Exit full screen" : "Enter full screen"}
                title={isFullscreen ? "Exit full screen" : "Full screen"}
              >
                {isFullscreen ? <Minimize size={18} /> : <Maximize size={18} />}
              </button>
            </div>
            <div style={rangeShellStyle}>
              <div style={rangeTrackStyle} />
              <div style={rangeFillStyle(`${progress}%`)} />
              <input
                type="range"
                min="0"
                max="100"
                value={progress}
                onChange={handleSeek}
                onPointerDown={() => {
                  isSeekingRef.current = true;
                }}
                onMouseUp={handleSeekMouseUp}
                onTouchEnd={handleSeekTouchEnd}
                onPointerUp={handleSeekPointerUp}
                onPointerCancel={() => {
                  isSeekingRef.current = false;
                }}
                onKeyUp={(event) => commitSeek(Number.parseFloat(event.currentTarget.value))}
                style={rangeStyle}
                className="modern-video-range"
                aria-label="Seek video"
              />
            </div>
          </div>

          {!isMobile ? (
            <div style={{ ...panelStyle, marginTop: 2 }}>
              <div style={rowStyle}>
                <div style={rowGroupStyle}>
                  <button type="button" onClick={togglePlay} style={primaryButtonStyle} aria-label={isPlaying ? "Pause" : "Play"}>
                    {isPlaying ? (
                      <svg width="19" height="19" viewBox="0 0 24 24" aria-hidden="true">
                        <rect x="6" y="4" width="4" height="16" rx="1" fill="currentColor" />
                        <rect x="14" y="4" width="4" height="16" rx="1" fill="currentColor" />
                      </svg>
                    ) : (
                      <Play size={19} fill="currentColor" />
                    )}
                  </button>

                  {onPreviousAction || onNextAction ? (
                    <div style={{ display: "flex", alignItems: "center", gap: 2, padding: 2, borderRadius: 999, background: "var(--video-player-control-bg)" }}>
                      {onPreviousAction ? (
                        <button type="button" onClick={onPreviousAction} style={iconButtonStyle} aria-label="Play previous video">
                          <SkipBack size={19} fill="currentColor" />
                        </button>
                      ) : null}
                      {onNextAction ? (
                        <button type="button" onClick={onNextAction} style={iconButtonStyle} aria-label="Play next video">
                          <SkipForward size={19} fill="currentColor" />
                        </button>
                      ) : null}
                    </div>
                  ) : null}

                  <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
                    <button type="button" onClick={toggleMute} style={iconButtonStyle} aria-label={isMuted || volume === 0 ? "Unmute" : "Mute"}>
                      {isMuted || volume === 0 ? <VolumeX size={19} /> : <Volume2 size={19} />}
                    </button>
                    <div style={volumeRangeShellStyle}>
                      <div style={rangeTrackStyle} />
                      <div style={rangeFillStyle(`${(isMuted ? 0 : volume) * 100}%`)} />
                      <input
                        type="range"
                        min="0"
                        max="1"
                        step="0.05"
                        value={isMuted ? 0 : volume}
                        onChange={handleVolumeChange}
                        style={rangeStyle}
                        className="modern-video-range"
                        aria-label="Volume"
                      />
                    </div>
                  </div>

                  <div style={pillStyle}>
                    <span style={timeStyle}>{formatTime(currentTime)}</span>
                    <span style={timeMutedStyle}>/</span>
                    <span style={timeMutedStyle}>{formatTime(duration)}</span>
                  </div>
                </div>

                <div style={rowGroupStyle}>
                  <button
                    type="button"
                    onClick={toggleCaptions}
                    style={{ ...iconButtonStyle, color: isCaptionsEnabled ? "#fb174d" : "var(--video-player-control)" }}
                    aria-label="Toggle captions"
                    aria-pressed={isCaptionsEnabled}
                    title="Captions"
                  >
                    <Captions size={19} />
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowSettings((show) => !show)}
                    style={iconButtonStyle}
                    aria-label="Playback settings"
                    aria-expanded={showSettings}
                    title="Settings"
                  >
                    <Settings size={19} />
                  </button>
                  <button
                    type="button"
                    onClick={togglePictureInPicture}
                    style={iconButtonStyle}
                    aria-label="Picture in picture"
                    title="Picture in picture"
                    disabled={!supportsPictureInPicture}
                  >
                    <PictureInPicture2 size={19} />
                  </button>
                  <button
                    type="button"
                    onClick={toggleFullscreen}
                    style={iconButtonStyle}
                    aria-label={isFullscreen ? "Exit full screen" : "Enter full screen"}
                    title={isFullscreen ? "Exit full screen" : "Full screen"}
                  >
                    {isFullscreen ? <Minimize size={19} /> : <Maximize size={19} />}
                  </button>
                </div>
              </div>
            </div>
          ) : null}

        </div>
      ) : null}
    </div>
  );
}
