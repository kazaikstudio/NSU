import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Download } from "lucide-react";
import ModernVideoPlayer from "@/components/ModernVideoPlayer";
import UploadedVideoWatch from "@/components/UploadedVideoWatch";
import WatchRecommendations from "@/components/WatchRecommendations";

export const dynamic = "force-dynamic";
export const dynamicParams = true;

export function generateStaticParams() {
  return [];
}

type VideoPageProps = {
  params: Promise<{ id: string }>;
};

export default async function VideoPage({ params }: VideoPageProps) {
  const { id } = await params;

  const isYouTubeVideo = /^[a-zA-Z0-9_-]{11}$/.test(id);
  if (!isYouTubeVideo && !/^[a-zA-Z0-9_-]{1,128}$/.test(id)) {
    notFound();
  }

  if (!isYouTubeVideo) {
    return <UploadedVideoWatch videoId={id} />;
  }

  return (
    <main className="watch-page min-h-screen bg-transparent pb-10 text-primary">
      <div className="mx-auto grid w-full max-w-[1800px] grid-cols-1 items-start gap-4 px-2 pt-3 sm:gap-6 sm:pl-2 sm:pr-4 lg:grid-cols-[minmax(0,1fr)_minmax(320px,432px)] lg:gap-4">
        <section className="min-w-0">
          <ModernVideoPlayer youtubeVideoId={id} />

          <div className="mt-3 flex min-w-0 flex-col gap-3 sm:mt-4 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
            <div className="min-w-0 w-full">
              <h1 className="break-words !text-base font-bold !leading-5 text-primary dark:text-white sm:!text-xl sm:!leading-6">Now Playing</h1>
              <p className="mt-1 truncate text-xs text-secondry sm:text-sm">YouTube video</p>
            </div>
            <div className="flex w-full items-center gap-2 sm:w-auto sm:shrink-0">
              <Link
                href="/"
                className="inline-flex min-w-0 flex-1 items-center justify-center gap-2 rounded-full bg-black/5 px-3 py-2 text-xs font-semibold text-primary transition hover:bg-black/10 dark:bg-white/10 dark:text-white dark:hover:bg-white/20 sm:flex-none sm:px-4 sm:text-sm"
              >
                <ArrowLeft size={15} aria-hidden="true" />
                Back
              </Link>
              <Link
                href={`/pictures?video=${encodeURIComponent(id)}`}
                className="inline-flex min-w-0 flex-1 items-center justify-center gap-2 rounded-full bg-black/5 px-3 py-2 text-xs font-semibold text-primary transition hover:bg-black/10 dark:bg-white/10 dark:text-white dark:hover:bg-white/20 sm:flex-none sm:px-4 sm:text-sm"
              >
                <Download size={15} aria-hidden="true" />
                Download options
              </Link>
            </div>
          </div>
        </section>

        <WatchRecommendations videoId={id} />
      </div>
    </main>
  );
}
