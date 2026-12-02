"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, Download } from "lucide-react";
import ModernVideoPlayer from "@/components/ModernVideoPlayer";
import WatchRecommendations from "@/components/WatchRecommendations";
import { startDirectUrlDownload } from "@/lib/direct-url-download";
import { buildMediaDownloadFilename } from "@/lib/download";
import { getStoredThumbnailUrl } from "@/lib/media-url";
import {
  getStorageHomepageCategory,
  isImageStorageItem,
  type HomepageMediaCategory,
} from "@/lib/storage-items";

type StorageMedia = {
  id: string | number;
  title?: string;
  type?: string;
  file_url: string;
  thumbnail_url?: string | null;
  homepage_category?: HomepageMediaCategory | null;
  created_at?: string;
};

type StorageResponse = {
  items?: unknown;
};

function isStorageMedia(value: unknown): value is StorageMedia {
  if (!value || typeof value !== "object") return false;
  const item = value as Record<string, unknown>;
  const fileUrl = typeof item.file_url === "string" ? item.file_url : "";
  const type = typeof item.type === "string" ? item.type : "";
  const category = item.homepage_category;
  const validCategory =
    category === undefined ||
    category === null ||
    category === "official-videos" ||
    category === "hot-comedies";

  return (
    (typeof item.id === "string" || typeof item.id === "number") &&
    fileUrl.length > 0 &&
    validCategory &&
    !isImageStorageItem({ type, file_url: fileUrl })
  );
}

export default function UploadedVideoWatch({ videoId }: { videoId: string }) {
  const router = useRouter();
  const [videos, setVideos] = useState<StorageMedia[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [retryCount, setRetryCount] = useState(0);
  const [isDownloading, setIsDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState("");

  useEffect(() => {
    const controller = new AbortController();

    const loadVideos = async () => {
      try {
        setLoading(true);
        setError("");

        if (process.env.NEXT_PUBLIC_STATIC_EXPORT === "1") {
          const { loadStaticDashboardData } = await import("@/lib/static-dashboard-data");
          const data = await loadStaticDashboardData();
          const storedVideos = (data.storageItems as unknown[]).filter(isStorageMedia);
          setVideos(storedVideos);
          return;
        }

        const response = await fetch("/api/dashboard/storage", {
          cache: "no-store",
          signal: controller.signal,
        });
        if (!response.ok) {
          throw new Error(`Could not load videos (HTTP ${response.status}).`);
        }

        const payload = (await response.json()) as StorageResponse;
        const storedVideos = Array.isArray(payload.items) ? payload.items.filter(isStorageMedia) : [];
        setVideos(storedVideos);
      } catch (loadError) {
        if (controller.signal.aborted) return;
        console.error("Could not load uploaded video:", loadError);
        setError(loadError instanceof Error ? loadError.message : "Could not load this video.");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    };

    void loadVideos();
    return () => controller.abort();
  }, [retryCount]);

  const video = videos.find((item) => String(item.id) === videoId);
  const currentVideoIndex = videos.findIndex((item) => String(item.id) === videoId);
  const playAdjacentVideo = (direction: -1 | 1) => {
    const adjacentVideo = videos[currentVideoIndex + direction];
    if (adjacentVideo) {
      router.push(`/video/${encodeURIComponent(String(adjacentVideo.id))}`);
    }
  };
  const handleDownload = async (item: StorageMedia) => {
    const sourceUrl = new URL(item.file_url, window.location.href).toString();
    const fileName = buildMediaDownloadFilename(item.title || "video", sourceUrl);
    setIsDownloading(true);
    setDownloadError("");
    window.dispatchEvent(new CustomEvent("nsu-download-status", {
      detail: { status: "downloading", title: fileName, fileName, progress: 0, downloadedBytes: 0 },
    }));

    try {
      const { blob, contentType, serverFileName } = await startDirectUrlDownload({
        sourceUrl,
        onProgress: ({ downloadedBytes, totalBytes, progress }) => {
          window.dispatchEvent(new CustomEvent("nsu-download-status", {
            detail: {
              status: "downloading",
              title: fileName,
              fileName,
              progress,
              downloadedBytes,
              totalBytes,
            },
          }));
        },
      });
      const downloadFileName = buildMediaDownloadFilename(
        item.title || "video",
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
          fileName: downloadFileName,
          progress: 100,
          downloadedBytes: blob.size,
          totalBytes: blob.size,
        },
      }));
    } catch (downloadFailure) {
      console.error("Video download failed:", downloadFailure);
      const message = downloadFailure instanceof Error ? downloadFailure.message : "Unable to download this video.";
      setDownloadError(message);
      window.dispatchEvent(new CustomEvent("nsu-download-status", {
        detail: { status: "error", title: fileName, fileName, progress: 0 },
      }));
    } finally {
      setIsDownloading(false);
    }
  };
  const recommendations = useMemo(
    () =>
      videos.slice(0, 12).map((item) => ({
        id: String(item.id),
        title: item.title || "Untitled video",
        thumbnail: getStoredThumbnailUrl(item.file_url, item.thumbnail_url, 320),
        date: item.created_at || "",
        type: "official" as const,
        category: getStorageHomepageCategory(item) === "official-videos" ? "official" as const : "hot-comedies" as const,
        durationSeconds: 0,
      })),
    [videos],
  );

  return (
    <main className="watch-page min-h-screen bg-transparent pb-10 text-primary">
      <div className="mx-auto grid w-full max-w-[1800px] grid-cols-1 items-start gap-4 px-2 pt-3 sm:gap-6 sm:pl-2 sm:pr-4 lg:grid-cols-[minmax(0,1fr)_minmax(320px,432px)] lg:gap-4">
        <section className="min-w-0">
          {loading ? (
            <ModernVideoPlayer src="" loading />
          ) : video ? (
            <ModernVideoPlayer
              src={video.file_url}
              poster={getStoredThumbnailUrl(video.file_url, video.thumbnail_url, 640)}
              onPreviousAction={() => playAdjacentVideo(-1)}
              onNextAction={() => playAdjacentVideo(1)}
              onEndedAction={() => playAdjacentVideo(1)}
            />
          ) : (
            <div
              role="alert"
              className="flex aspect-video items-center justify-center rounded-xl bg-black/[0.04] px-6 text-center text-sm text-primary/75 dark:bg-black dark:text-white/75"
            >
              <div>
                <p>{error || "This video could not be found."}</p>
                {error ? (
                  <button
                    type="button"
                    onClick={() => setRetryCount((count) => count + 1)}
                    className="mt-3 rounded-lg bg-black/5 px-3 py-2 font-semibold transition hover:bg-black/10 dark:bg-white/10 dark:hover:bg-white/20"
                  >
                    Try again
                  </button>
                ) : null}
              </div>
            </div>
          )}

          {video ? (
            <div className="mt-3 flex min-w-0 flex-col gap-3 sm:mt-4 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
              <div className="min-w-0 w-full">
                <h1 className="break-words !text-base font-bold !leading-5 text-primary dark:text-white sm:!text-xl sm:!leading-6">
                  {video.title || "Now Playing"}
                </h1>
                <p className="mt-1 text-xs text-secondry sm:text-sm">
                  Uploaded video
                  {video.created_at
                    ? ` · ${new Date(video.created_at).toLocaleDateString("en", {
                        month: "short",
                        day: "numeric",
                        year: "numeric",
                      })}`
                    : ""}
                </p>
              </div>
              <div className="flex w-full items-center gap-2 sm:w-auto sm:shrink-0">
                <Link
                  href="/"
                  className="inline-flex min-w-0 flex-1 items-center justify-center gap-2 rounded-full bg-black/5 px-3 py-2 text-xs font-semibold text-primary transition hover:bg-black/10 dark:bg-white/10 dark:text-white dark:hover:bg-white/20 sm:flex-none sm:px-4 sm:text-sm"
                >
                  <ArrowLeft size={15} aria-hidden="true" />
                  Back
                </Link>
                <button
                  type="button"
                  onClick={() => void handleDownload(video)}
                  disabled={isDownloading}
                  className="inline-flex min-w-0 flex-1 items-center justify-center gap-2 rounded-full bg-black/5 px-3 py-2 text-xs font-semibold text-primary transition hover:bg-black/10 dark:bg-white/10 dark:text-white dark:hover:bg-white/20 sm:flex-none sm:px-4 sm:text-sm"
                >
                  <Download size={15} aria-hidden="true" />
                  {isDownloading ? "Downloading..." : "Download"}
                </button>
              </div>
            </div>
          ) : null}
          {downloadError ? <p role="alert" className="mt-2 text-sm text-red-500">{downloadError}</p> : null}
        </section>

        {video ? (
          <WatchRecommendations videoId={videoId} items={recommendations} />
        ) : (
          <aside aria-label="Recommended videos" className="min-w-0">
            <p className="rounded-xl bg-black/[0.04] px-4 py-6 text-sm text-primary/70 dark:bg-white/[0.06] dark:text-white/60">
              {loading ? "Loading videos..." : "Recommendations are not available."}
            </p>
          </aside>
        )}
      </div>
    </main>
  );
}
