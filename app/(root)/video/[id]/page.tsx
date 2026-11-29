import Link from "next/link";
import { notFound } from "next/navigation";
import { Download } from "lucide-react";
import DockBar from "@/components/DockBar";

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

  if (!/^[a-zA-Z0-9_-]{11}$/.test(id)) {
    notFound();
  }

  return (
    <main className="min-h-screen pb-28 text-primary">
      <DockBar searchHref="/search" />

      <div className="mx-auto w-full max-w-5xl px-3 pt-6 sm:px-6 sm:pt-10">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-[0.22em] text-rose-400">
              Noll Studio YouTube
            </p>
            <h1 className="text-xl font-bold tracking-tight sm:text-2xl">Now Playing</h1>
          </div>

          <Link
            href={`/pictures?video=${encodeURIComponent(id)}`}
            className="inline-flex items-center gap-2 rounded-full border border-rose-500/30 bg-rose-500/10 px-4 py-2 text-xs font-semibold text-rose-200 transition hover:border-rose-500/50 hover:bg-rose-500/20 sm:text-sm"
          >
            <Download size={15} aria-hidden="true" />
            Download options
          </Link>
        </div>

        <div className="overflow-hidden rounded-2xl border border-white/10 bg-black shadow-2xl shadow-black/40">
          <div className="relative aspect-video w-full">
            <iframe
              src={`https://www.youtube-nocookie.com/embed/${id}?rel=0`}
              title="YouTube video player"
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
              allowFullScreen
              className="absolute inset-0 h-full w-full"
            />
          </div>
        </div>

        <p className="mt-4 text-center text-xs text-secondry sm:text-sm">
          Video ID: <span className="font-mono text-primary">{id}</span>
        </p>
      </div>
    </main>
  );
}
