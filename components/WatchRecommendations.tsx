"use client";

import Image from "next/image";
import Link from "next/link";
import { ChevronDown, Search } from "lucide-react";
import { useEffect, useState } from "react";

type VideoRecommendationItem = {
  id: string;
  title: string;
  thumbnail: string;
  date: string;
  type: "short" | "official";
  category?: "official" | "hot-comedies";
  durationSeconds: number;
  views?: number;
};

type VideoFeedResponse = {
  videos?: VideoRecommendationItem[];
  shorts?: VideoRecommendationItem[];
};

function isVideoRecommendation(value: unknown): value is VideoRecommendationItem {
  if (!value || typeof value !== "object") return false;
  const item = value as Record<string, unknown>;

  return (
    typeof item.id === "string" &&
    /^[a-zA-Z0-9_-]{11}$/.test(item.id) &&
    typeof item.title === "string" &&
    typeof item.thumbnail === "string" &&
    typeof item.date === "string" &&
    (item.type === "short" || item.type === "official") &&
    typeof item.durationSeconds === "number"
  );
}

function formatDuration(seconds: number) {
  if (!seconds) return "";
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const remainder = seconds % 60;
  return hours
    ? `${hours}:${minutes.toString().padStart(2, "0")}:${remainder.toString().padStart(2, "0")}`
    : `${minutes}:${remainder.toString().padStart(2, "0")}`;
}

function formatViews(views?: number) {
  if (!views) return "";
  return `${new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 }).format(views)} views`;
}

function formatDate(date: string) {
  if (!date) return "";
  const parsedDate = new Date(date);
  return Number.isNaN(parsedDate.getTime())
    ? ""
    : parsedDate.toLocaleDateString("en", { month: "short", day: "numeric", year: "numeric" });
}

function RecommendationCard({ video }: { video: VideoRecommendationItem }) {
  const duration = formatDuration(video.durationSeconds);
  const videoHref = `/video/${encodeURIComponent(video.id)}`;

  return (
    <div className="group grid min-w-0 grid-cols-[minmax(0,0.82fr)_minmax(0,1.35fr)] gap-2 rounded-xl p-1 transition hover:bg-black/[0.04] dark:hover:bg-white/[0.08] sm:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] sm:gap-3">
      <Link href={videoHref} className="relative aspect-video overflow-hidden rounded-lg bg-black/10 dark:bg-white/10">
        <Image
          src={video.thumbnail || `https://i.ytimg.com/vi/${video.id}/hqdefault.jpg`}
          alt=""
          fill
          unoptimized
          sizes="(max-width: 1023px) 50vw, 280px"
          className="object-cover transition duration-200 group-hover:scale-105"
        />
        {duration ? (
          <span className="absolute bottom-1 right-1 rounded bg-black/85 px-1 py-0.5 text-[10px] font-semibold">
            {duration}
          </span>
        ) : null}
      </Link>
      <div className="flex min-w-0 items-start gap-2 py-0.5">
        <Link href={videoHref} className="min-w-0 flex-1">
          <h3 className="line-clamp-2 !text-xs font-semibold !leading-4 text-primary dark:text-white sm:!text-sm sm:!leading-5">{video.title}</h3>
          <p className="mt-1 truncate text-[10px] text-secondry dark:text-white/60 sm:text-xs">Noll Studio</p>
          <p className="mt-0.5 line-clamp-2 text-[10px] leading-3 text-secondry dark:text-white/55 sm:text-xs sm:leading-4">
            {[formatViews(video.views), formatDate(video.date)].filter(Boolean).join(" · ") || "Noll Studio"}
          </p>
        </Link>
      </div>
    </div>
  );
}

type WatchRecommendationsProps = {
  videoId: string;
  items?: VideoRecommendationItem[];
};

export default function WatchRecommendations({ videoId, items }: WatchRecommendationsProps) {
  const [videos, setVideos] = useState<VideoRecommendationItem[]>([]);
  const [shorts, setShorts] = useState<VideoRecommendationItem[]>([]);
  const [filter, setFilter] = useState<"all" | "official" | "hot-comedies">("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [retryCount, setRetryCount] = useState(0);

  useEffect(() => {
    if (items) return;

    const controller = new AbortController();

    const loadRecommendations = async () => {
      try {
        const response = await fetch("/api/youtube/videos", {
          cache: "no-store",
          signal: controller.signal,
        });
        if (!response.ok) {
          throw new Error(`Recommendations request failed with status ${response.status}`);
        }

        const payload = (await response.json()) as VideoFeedResponse;
        const nextVideos = (payload.videos ?? []).filter(isVideoRecommendation);
        const nextShorts = (payload.shorts ?? []).filter(isVideoRecommendation);
        setVideos(nextVideos.map((video) => ({ ...video, category: "official" })));
        setShorts(nextShorts.map((video) => ({ ...video, category: "hot-comedies" })));
        setError(false);
      } catch (loadError) {
        if (controller.signal.aborted) return;
        console.error("Could not load watch recommendations:", loadError);
        setError(true);
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    };

    void loadRecommendations();
    return () => controller.abort();
  }, [items, retryCount]);

  const recommendationItems = items
    ? items.filter((video) => filter === "all" || video.category === filter)
    : filter === "official"
      ? videos
      : filter === "hot-comedies"
        ? shorts
        : [...videos, ...shorts];
  const normalizedSearchQuery = searchQuery.trim().toLowerCase();
  const recommendations = recommendationItems
    .filter((video) =>
      video.id !== videoId &&
      video.title.toLowerCase().includes(normalizedSearchQuery),
    )
    .slice(0, 12);
  const nextVideo = recommendations[0];
  const recommendationsLoading = items === undefined && loading;
  const recommendationsError = items === undefined && error;

  return (
    <aside aria-label="Recommended videos" className="min-w-0">
      {nextVideo ? (
        <Link
          href={`/video/${nextVideo.id}`}
          className="mb-4 hidden items-center justify-between gap-4 rounded-xl border border-black/10 bg-white/70 px-4 py-3 transition hover:border-black/20 hover:bg-white dark:border-white/15 dark:bg-[#21150f] dark:hover:border-white/30 dark:hover:bg-[#2b1b13] sm:flex"
        >
          <div className="min-w-0">
            <p className="line-clamp-1 text-sm font-semibold text-primary dark:text-white">Next: {nextVideo.title}</p>
            <p className="mt-1 line-clamp-1 text-xs text-secondry dark:text-white/55">Noll Studio</p>
          </div>
          <ChevronDown aria-hidden="true" className="shrink-0 text-secondry dark:text-white/75" size={20} />
        </Link>
      ) : null}

      <nav aria-label="Recommendation filters" className="mb-3 flex gap-1.5 sm:gap-2">
        <button
          type="button"
          aria-pressed={filter === "all"}
          onClick={() => setFilter("all")}
          className={`rounded-lg px-2.5 py-1.5 text-[11px] font-semibold transition sm:px-3 sm:py-2 sm:text-xs ${
            filter === "all"
              ? "bg-primary text-white dark:bg-white dark:text-[#0f0f0f]"
              : "bg-black/5 text-primary/80 hover:bg-black/10 dark:bg-white/10 dark:text-white/80 dark:hover:bg-white/15"
          }`}
        >
          All
        </button>
        <button
          type="button"
          aria-pressed={filter === "official"}
          onClick={() => setFilter("official")}
          className={`rounded-lg px-2.5 py-1.5 text-[11px] font-semibold transition sm:px-3 sm:py-2 sm:text-xs ${
            filter === "official"
              ? "bg-primary text-white dark:bg-white dark:text-[#0f0f0f]"
              : "bg-black/5 text-primary/80 hover:bg-black/10 dark:bg-white/10 dark:text-white/80 dark:hover:bg-white/15"
          }`}
        >
          Official Videos
        </button>
        <button
          type="button"
          aria-pressed={filter === "hot-comedies"}
          onClick={() => setFilter("hot-comedies")}
          className={`rounded-lg px-2.5 py-1.5 text-[11px] font-semibold transition sm:px-3 sm:py-2 sm:text-xs ${
            filter === "hot-comedies"
              ? "bg-primary text-white dark:bg-white dark:text-[#0f0f0f]"
              : "bg-black/5 text-primary/80 hover:bg-black/10 dark:bg-white/10 dark:text-white/80 dark:hover:bg-white/15"
          }`}
        >
          Hot Comedies
        </button>
      </nav>

      <label className="relative mb-3 block">
        <Search
          aria-hidden="true"
          className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-primary/45 dark:text-white/45"
          size={16}
        />
        <input
          type="search"
          value={searchQuery}
          onChange={(event) => setSearchQuery(event.target.value)}
          placeholder="Search videos"
          aria-label="Search videos"
          className="h-9 w-full rounded-lg border border-black/10 bg-white/60 pl-9 pr-3 text-xs text-primary outline-none placeholder:text-primary/45 focus:border-black/30 dark:border-white/10 dark:bg-white/[0.06] dark:text-white dark:placeholder:text-white/40 dark:focus:border-white/30"
        />
      </label>

      <div className="flex flex-col gap-1">
        {recommendationsLoading ? (
          <p className="rounded-xl bg-black/[0.04] px-4 py-6 text-sm text-primary/70 dark:bg-white/[0.06] dark:text-white/60">
            Loading recommendations...
          </p>
        ) : recommendationsError ? (
          <div role="alert" className="rounded-xl bg-black/[0.04] px-4 py-6 text-sm text-primary/75 dark:bg-white/[0.06] dark:text-white/75">
            <p>Recommendations could not be loaded.</p>
            <button
              type="button"
              onClick={() => {
                setError(false);
                setLoading(true);
                setRetryCount((count) => count + 1);
              }}
              className="mt-3 rounded-lg bg-black/5 px-3 py-2 font-semibold transition hover:bg-black/10 dark:bg-white/10 dark:hover:bg-white/20"
            >
              Try again
            </button>
          </div>
        ) : recommendations.length ? (
          recommendations.map((video) => <RecommendationCard key={video.id} video={video} />)
        ) : (
          <p className="rounded-xl bg-black/[0.04] px-4 py-6 text-sm text-primary/70 dark:bg-white/[0.06] dark:text-white/65">
            {normalizedSearchQuery
              ? "No videos match your search."
              : filter === "official"
              ? "There are no official videos to show right now."
              : filter === "hot-comedies"
                ? "There are no Hot Comedies to show right now."
              : "Recommendations are not available right now."}
          </p>
        )}
      </div>
    </aside>
  );
}
