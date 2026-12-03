"use client";

import { useEffect, useRef, useState } from "react";
import type { MouseEvent } from "react";
import { useRouter } from "next/navigation";
import Image from "next/image";
import { Download } from "lucide-react";
import DockBar from "../../components/DockBar";
import HotComediesRowList from "../../components/HotComediesRowList";
import { getClientCachedData, hasClientCachedData } from "@/lib/client-cache";
import { startDirectUrlDownload } from "@/lib/direct-url-download";
import { buildMediaDownloadFilename } from "@/lib/download";
import { getStoredMediaUrl, getStoredThumbnailUrl } from "@/lib/media-url";
import {
  getStorageHomepageCategory,
  isImageStorageItem,
  type HomepageMediaCategory,
} from "@/lib/storage-items";

type HomeMediaItem = {
  id: string;
  title: string;
  subtitle?: string;
  description?: string;
  thumbnail: string;
  date: string;
  createdAt: number;
  url: string;
  views?: number;
  type?: "uploaded-video" | "talk-show";
  source?: "uploaded-video" | "talk-show";
  fileUrl?: string;
};

type StorageItem = {
  id: string | number;
  title?: string;
  type?: string;
  file_url?: string;
  thumbnail_url?: string | null;
  homepage_category?: HomepageMediaCategory | null;
  created_at?: string;
};

function getTalkShowThumbnailUrl(fileUrl: string | undefined, thumbnailUrl?: string | null) {
  return getStoredThumbnailUrl(fileUrl, thumbnailUrl, 640);
}

const FALLBACK_THUMBNAIL =
  "data:image/svg+xml;utf8," +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360" viewBox="0 0 640 360"><rect width="640" height="360" rx="32" fill="#111827"/><rect x="44" y="44" width="552" height="272" rx="24" fill="#1f2937"/><circle cx="320" cy="180" r="76" fill="#f43f5e"/><path d="M288 144l64 36-64 36z" fill="#fff"/><text x="320" y="270" text-anchor="middle" font-family="Arial, sans-serif" font-size="28" fill="#f9fafb">Noll Studio</text></svg>`,
  );

const Home = () => {
  const router = useRouter();
  const [uploads, setUploads] = useState<HomeMediaItem[]>([]);
  const [selectedCategory, setSelectedCategory] = useState<"videos" | "comedies">("videos");
  const [uploadsLoading, setUploadsLoading] = useState(() => !hasClientCachedData("home:uploads"));
  const [uploadsError, setUploadsError] = useState("");
  const [downloadingVideoId, setDownloadingVideoId] = useState<string | null>(null);
  const [downloadError, setDownloadError] = useState("");

  const gridSectionRef = useRef<HTMLDivElement>(null);
  const marqueeRef = useRef<HTMLDivElement>(null);

  const openPlayer = (video: HomeMediaItem) => {
    if (video.fileUrl) router.push(`/video/${encodeURIComponent(video.id)}`);
  };

  const handleVideoDownload = async (event: MouseEvent<HTMLButtonElement>, video: HomeMediaItem) => {
    event.preventDefault();
    event.stopPropagation();

    const mediaUrl = getStoredMediaUrl(video.fileUrl);
    if (!mediaUrl || downloadingVideoId) return;

    const sourceUrl = new URL(mediaUrl, window.location.href).toString();
    const fileName = buildMediaDownloadFilename(video.title || "video", sourceUrl);
    setDownloadingVideoId(video.id);
    setDownloadError("");
    window.dispatchEvent(new CustomEvent("nsu-download-status", {
      detail: { status: "downloading", title: fileName, progress: 0, downloadedBytes: 0, paused: false },
    }));

    try {
      const { blob, contentType, serverFileName } = await startDirectUrlDownload({
        sourceUrl,
        onProgress: ({ downloadedBytes, totalBytes, progress }) => {
          window.dispatchEvent(new CustomEvent("nsu-download-status", {
            detail: {
              status: "downloading",
              title: fileName,
              progress,
              downloadedBytes,
              totalBytes,
              paused: false,
            },
          }));
        },
      });
      const downloadFileName = buildMediaDownloadFilename(
        video.title || "video",
        sourceUrl,
        contentType,
        serverFileName,
      );
      const objectUrl = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = objectUrl;
      anchor.download = downloadFileName;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
      window.dispatchEvent(new CustomEvent("nsu-download-status", {
        detail: {
          status: "done",
          title: downloadFileName,
          progress: 100,
          downloadedBytes: blob.size,
          totalBytes: blob.size,
          paused: false,
        },
      }));
    } catch (error) {
      console.error("Official video download failed:", error);
      const message = error instanceof Error ? error.message : "Unable to download this video.";
      setDownloadError(message);
      window.dispatchEvent(new CustomEvent("nsu-download-status", {
        detail: { status: "error", title: fileName, progress: 0, paused: false },
      }));
    } finally {
      setDownloadingVideoId(null);
    }
  };

  const handleCategoryChange = (category: "videos" | "comedies") => {
    setSelectedCategory(category);
    gridSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  useEffect(() => {
    let cancelled = false;

    const fetchUploads = async () => {
      try {
        setUploadsLoading(true);
        setUploadsError("");

        const storageItems = await getClientCachedData("home:uploads", async () => {
          if (process.env.NEXT_PUBLIC_STATIC_EXPORT === "1") {
            const { loadStaticDashboardData } = await import("@/lib/static-dashboard-data");
            const data = await loadStaticDashboardData();
            return data.storageItems as StorageItem[];
          }

          const response = await fetch("/api/dashboard/storage", { cache: "no-store" });
          const payload = (await response.json().catch(() => ({ items: [] }))) as { items?: StorageItem[] };
          if (!response.ok) throw new Error(`Server error status: ${response.status}`);
          return payload.items || [];
        });

        const items: HomeMediaItem[] = storageItems.map((item) => {
          const source = getStorageHomepageCategory(item) === 'official-videos'
            ? "uploaded-video" as const
            : "talk-show" as const;
          return {
            id: String(item.id),
            title: item.title || "Upload",
            thumbnail: getTalkShowThumbnailUrl(item.file_url, item.thumbnail_url) || FALLBACK_THUMBNAIL,
            date: item.created_at ? new Date(item.created_at).toLocaleDateString("en-GB") : "",
            createdAt: item.created_at ? new Date(item.created_at).getTime() : 0,
            url: item.file_url || "",
            fileUrl: item.file_url || "",
            type: source,
            source,
          };
        });

        if (!cancelled) setUploads(items);
      } catch (err) {
        if (!cancelled) {
          console.error("Fetch uploads failed:", err);
          setUploadsError(err instanceof Error ? err.message : "Unknown error");
        }
      } finally {
        if (!cancelled) setUploadsLoading(false);
      }
    };

    void fetchUploads();
    return () => {
      cancelled = true;
    };
  }, []);

  const videos = uploads.filter((item) => item.source === "uploaded-video");
  const comedies = uploads.filter((item) =>
    item.source !== "uploaded-video" && !isImageStorageItem({ type: item.type, file_url: item.fileUrl }),
  );
  const latestVideoItems = [...videos, ...comedies].sort((a, b) => b.createdAt - a.createdAt);
  const featuredItems = latestVideoItems;
  const marqueeItems = featuredItems.slice(0, 5);
  const activeItems = selectedCategory === "videos" ? videos : comedies;
  const activeLoading = uploadsLoading;
  const activeError = uploadsError;

  // Auto-slide effect for mobile screens (< 640px)
  useEffect(() => {
    const container = marqueeRef.current;
    if (!container) return;

    const interval = setInterval(() => {
      if (window.innerWidth >= 640) return;

      const totalItems = marqueeItems.length || 5;
      if (totalItems <= 1) return;

      const cardWidth = container.firstElementChild?.clientWidth || container.clientWidth;
      const currentIndex = Math.round(container.scrollLeft / cardWidth);
      const nextIndex = (currentIndex + 1) % totalItems;

      container.scrollTo({
        left: nextIndex * cardWidth,
        behavior: "smooth",
      });
    }, 5000);

    return () => clearInterval(interval);
  }, [marqueeItems.length]);

  return (
    <main className="min-h-screen pb-28">
      <DockBar searchHref="/search" />

      <div className="p-2 text-start text-primary">
        <div className="relative overflow-hidden rounded-lg bg-linear-to-r from-cardcl via-cardcl/90 to-rose-950/40 p-3 shadow-xl shadow-rose-500/30 backdrop-blur-md">
          <div className="absolute -right-10 -top-10 h-32 w-32 rounded-full bg-rose-500/20 blur-2xl pointer-events-none" />
          <div className="relative z-10 flex flex-col items-center sm:items-start text-center sm:text-left gap-1">
            <span className="font-bold text-Eltext tracking-tight text-xs sm:text-sm leading-tight">
              ✨ Where Stories Come to Life — Explore Our Latest Creations
            </span>
          </div>
        </div>
      </div>

      <div className="text-primary space-y-6">
        <div className="w-full px-2">
          <div
            ref={marqueeRef}
            className="flex sm:grid overflow-x-auto sm:overflow-visible snap-x snap-mandatory scrollbar-none sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-4 w-full"
          >
            {marqueeItems.length
              ? marqueeItems.map((v, idx) => (
                  <div
                    key={`${v.id}-${idx}`}
                    onClick={() => openPlayer(v)}
                    className="group relative w-full shrink-0 snap-center h-52 rounded-2xl overflow-hidden cursor-pointer bg-zinc-900 border border-zinc-800/80 shadow-md transition-all duration-300 hover:border-violet-500/50 hover:shadow-xl hover:shadow-violet-950/20"
                  >
                    <Image
                      src={v.thumbnail}
                      alt={v.title}
                      fill
                      sizes="(max-width: 640px) 96vw, (max-width:1280px) 33vw, 384px"
                      className="object-cover transition-transform duration-500 ease-out group-hover:scale-105"
                    />
                    <div className="absolute inset-0 bg-linear-to-t from-black/95 via-black/40 to-transparent opacity-90 transition-opacity group-hover:opacity-80" />
                    <div className="absolute bottom-3 left-3 right-3 flex items-end justify-between gap-3">
                      <div className="flex flex-col min-w-0 pr-1">
                        <h3 className="text-white font-semibold text-base truncate leading-snug tracking-tight group-hover:text-violet-200 transition-colors">
                          {v.title}
                        </h3>
                        {v.date && (
                          <p className="text-zinc-400 text-xs truncate mt-0.5 font-medium">
                            {v.date}
                          </p>
                        )}
                      </div>
                      <button
                        type="button"
                        className="shrink-0 flex items-center justify-center w-10 h-10 rounded-full bg-white/20 backdrop-blur-md border border-white/30 text-white shadow-lg transition-all duration-300 group-hover:scale-110 group-hover:bg-violet-600 group-hover:border-violet-500 group-hover:shadow-violet-600/40"
                      >
                        <svg className="w-4 h-4 fill-current translate-x-0.5" viewBox="0 0 24 24">
                          <path d="M8 5v14l11-7z" />
                        </svg>
                      </button>
                    </div>
                  </div>
                ))
              : [1, 2, 3, 4, 5].map((_, idx) => (
                  <div
                    key={`placeholder-${idx}`}
                    className="w-full shrink-0 snap-center h-52 rounded-2xl bg-zinc-900 animate-pulse border border-zinc-800"
                  />
                ))}
          </div>
        </div>

        <div className="w-full text-start px-2 space-y-3">
          <div className="flex items-center justify-between px-2">
            <div className="flex items-center gap-2.5">
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-rose-500/10 text-lg border border-rose-500/20 shadow-sm">
                🔥
              </span>
              <div>
                <h3 className="text-sm sm:text-base font-bold text-primary tracking-tight leading-tight">
                  Recent Uploads
                </h3>
                <p className="text-[11px] font-medium text-rose-400">
                  The latest videos and media
                </p>
              </div>
            </div>
          </div>

          <div className="flex gap-2.5 overflow-x-auto pb-3 pt-1 snap-x snap-mandatory scrollbar-thin scrollbar-thumb-rose-600/30 px-1">
            {[...latestVideoItems]
              .slice(0, 6)
              .map((video, index) => (
                <div
                  key={`${video.id}-${index}`}
                  onClick={() => openPlayer(video)}
                  className="group relative w-36 sm:w-40 h-42.5 shrink-0 rounded-2xl overflow-hidden cursor-pointer snap-start border border-white/10 bg-cardcl/60 shadow-lg transition-all duration-300 hover:scale-[1.02] hover:border-rose-500/50 hover:shadow-rose-950/30"
                >
                  <Image
                    src={video.thumbnail}
                    alt={video.title}
                    fill
                    sizes="(max-width: 640px) 96vw, (max-width:1280px) 33vw, 384px"
                    className="object-cover group-hover:scale-105 transition-transform duration-500"
                  />
                  <div className="absolute inset-0 bg-linear-to-t from-black/90 via-black/30 to-transparent" />
                  <div className="absolute top-2.5 left-2.5">
                    <span className="rounded-md bg-black/60 backdrop-blur-md px-2 py-0.5 text-[10px] font-bold text-white border border-white/10 uppercase tracking-wide">
                      #{index + 1}
                    </span>
                  </div>
                  <div className="absolute bottom-0 left-0 right-0 p-2.5 flex flex-col justify-end gap-1">
                    <h4
                      className="text-xs font-semibold text-white truncate group-hover:text-rose-300 transition-colors leading-snug"
                      title={video.title}
                    >
                      {video.title}
                    </h4>
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] text-neutral-400 font-medium">
                        {video.date || "Noll Studio"}
                      </span>
                      <div className="h-6 w-6 rounded-full bg-white/20 backdrop-blur-md border border-white/30 text-white flex items-center justify-center shadow transition-all duration-300 group-hover:bg-rose-600 group-hover:border-rose-500 group-hover:scale-110">
                        <svg className="w-3 h-3 fill-current translate-x-0.5" viewBox="0 0 24 24">
                          <path d="M8 5v14l11-7z" />
                        </svg>
                      </div>
                    </div>
                  </div>
                </div>
              ))}
          </div>
        </div>

        <div ref={gridSectionRef} className="px-2 w-full shadow-xl overflow-hidden">
          <div className="w-full bg-cardcl/80 rounded-xl">
            <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-black/20 p-1">
              <button
                type="button"
                onClick={() => handleCategoryChange("videos")}
                className={`w-full justify-center px-4 py-2 text-xs sm:text-sm font-semibold transition-all duration-200 flex items-center gap-2 rounded-lg cursor-pointer ${
                  selectedCategory === "videos"
                    ? "bg-rose-600 text-white shadow-md shadow-rose-950/40"
                    : "text-secondry hover:text-primary hover:bg-white/5"
                }`}
              >
                <span>💥</span>
                <span>Official Videos</span>
                <span className={`text-[11px] px-1.5 py-0.5 rounded-full ${selectedCategory === "videos" ? "bg-white/20 text-white" : "bg-white/10 text-secondry"}`}>
                  {videos.length}
                </span>
              </button>

              <button
                type="button"
                onClick={() => handleCategoryChange("comedies")}
                className={`w-full justify-center px-4 py-2 text-xs sm:text-sm font-semibold transition-all duration-200 flex items-center gap-2 rounded-lg cursor-pointer ${
                  selectedCategory === "comedies"
                    ? "bg-[#F54927] text-white shadow-md shadow-rose-950/40"
                    : "text-secondry hover:text-primary hover:bg-white/5"
                }`}
              >
                <span>⚡</span>
                <span>Hot Comedies</span>
                <span className={`text-[11px] px-1.5 py-0.5 rounded-full ${selectedCategory === "comedies" ? "bg-white/20 text-white" : "bg-white/10 text-secondry"}`}>
                  {comedies.length}
                </span>
              </button>
            </div>
          </div>

          <div className="p-1 sm:p-1">
            <div className="flex flex-col gap-1">
              {activeLoading ? (
                <p className="text-secondry col-span-full py-12 text-center">
                  Loading uploads...
                </p>
              ) : activeError ? (
                <p className="text-red-400 col-span-full py-12 text-center">
                  Error loading uploads: {activeError}
                </p>
              ) : activeItems.length === 0 ? (
                <p className="text-secondry col-span-full py-12 text-center">No content matches your selection.</p>
              ) : selectedCategory === "comedies" ? (
                <HotComediesRowList
                  items={comedies.map((video) => ({
                    id: video.id,
                    title: video.title,
                    date: video.date,
                    thumbnail: video.thumbnail,
                    fileUrl: video.fileUrl,
                  }))}
                  onOpenAction={(item) => {
                    const video = uploads.find((upload) => upload.id === item.id);
                    if (video) openPlayer(video);
                  }}
                />
              ) : (
                <>
                  <div className="grid grid-cols-2 gap-2 sm:gap-4 lg:grid-cols-3">
                    {videos.map((video) => (
                      <div
                        key={video.id}
                        className="group relative overflow-hidden rounded-xl border border-white/10 bg-white/10 text-left shadow-sm"
                      >
                        <button
                          type="button"
                          onClick={() => openPlayer(video)}
                          className="block w-full text-left"
                          aria-label={`Play ${video.title}`}
                        >
                          <div className="relative h-24 w-full overflow-hidden bg-black sm:h-32 lg:h-36">
                            <Image
                              src={video.thumbnail}
                              alt=""
                              fill
                              sizes="(max-width: 640px) 50vw, (max-width:1280px) 50vw, 33vw"
                              className="object-cover transition-transform duration-300 group-hover:scale-105"
                            />
                            <span className="absolute inset-0 flex items-center justify-center bg-black/20 text-white">
                              <span className="flex h-12 w-12 items-center justify-center rounded-full bg-white/20 backdrop-blur">
                                <svg className="h-5 w-5 translate-x-0.5 fill-current" viewBox="0 0 24 24" aria-hidden="true">
                                  <path d="M8 5v14l11-7z" />
                                </svg>
                              </span>
                            </span>
                          </div>
                          <div className="p-3">
                            <h4 className="truncate text-sm font-semibold text-primary" title={video.title}>
                              {video.title}
                            </h4>
                            <p className="mt-1 text-xs text-secondry">{video.date || "Noll Studio"}</p>
                          </div>
                        </button>
                        {video.fileUrl ? (
                          <button
                            type="button"
                            onClick={(event) => void handleVideoDownload(event, video)}
                            disabled={downloadingVideoId !== null}
                            aria-label={`Download ${video.title}`}
                            aria-busy={downloadingVideoId === video.id}
                            title={downloadingVideoId === video.id ? "Downloading video" : "Download video"}
                            className="absolute right-2 top-2 flex h-9 w-9 items-center justify-center rounded-full bg-black/70 text-white shadow transition hover:bg-rose-600 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white disabled:cursor-wait disabled:opacity-70"
                          >
                            <Download size={16} aria-hidden="true" />
                          </button>
                        ) : null}
                      </div>
                    ))}
                  </div>
                  {downloadError ? <p role="alert" className="text-sm text-red-500">{downloadError}</p> : null}
                </>
              )}
            </div>
          </div>
        </div>
      </div>

    </main>
  );
};

export default Home;
