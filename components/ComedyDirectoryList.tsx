'use client';

import Image from 'next/image';
import { useState } from 'react';
import type { MouseEvent } from 'react';
import { ChevronDown, Download, Flame, Play, Share2 } from 'lucide-react';
import { registerClientDownload } from '@/lib/download-controls';
import { extractStoredFileId } from '@/lib/media-url';
import { buildMediaDownloadFilename } from '@/lib/download';

export type ComedyDirectoryItem = {
  id: string;
  title: string;
  comedian?: string;
  duration?: string;
  views?: string;
  thumbnail?: string;
  fileUrl: string;
};

type ComedyDirectoryListProps = {
  items: ComedyDirectoryItem[];
  activeItemId?: string | null;
  loading?: boolean;
  className?: string;
  onSelectAction: (item: ComedyDirectoryItem) => void;
  onShareAction?: (item: ComedyDirectoryItem) => void;
};

export default function ComedyDirectoryList({
  items,
  activeItemId,
  loading = false,
  className,
  onSelectAction,
  onShareAction,
}: ComedyDirectoryListProps) {
  const [filter, setFilter] = useState<'all' | 'up-next' | 'related' | 'creator'>('all');
  const activeIndex = items.findIndex((item) => item.id === activeItemId);
  const nextItem = activeIndex === -1
    ? items[0]
    : activeIndex < items.length - 1
      ? items[activeIndex + 1]
      : undefined;
  const activeItem = items[activeIndex];
  const visibleItems = items.filter((item) => {
    if (filter === 'up-next') return item.id === nextItem?.id;
    if (filter === 'related') return item.id !== activeItemId;
    if (filter === 'creator') return item.comedian === activeItem?.comedian;
    return true;
  });

  const handleDownloadClick = async (event: MouseEvent<HTMLButtonElement>, item: ComedyDirectoryItem) => {
    event.preventDefault();
    event.stopPropagation();

    const safeTitle = (item.title || 'download').trim() || 'download';

    const getDownloadUrl = (fileUrl: string) => {
      const fileId = extractStoredFileId(fileUrl);
      if (!fileId) return fileUrl;

      return `/api/dashboard/media/${encodeURIComponent(fileId)}?download=1`;
    };

    const downloadUrl = getDownloadUrl(item.fileUrl);
    if (!downloadUrl) return;

    window.dispatchEvent(new CustomEvent('nsu-download-status', {
      detail: { status: 'downloading', title: safeTitle, progress: 0, downloadedBytes: 0 },
    }));

    const controller = new AbortController();
    const downloadControl = registerClientDownload(safeTitle, () => controller.abort());

    try {
      const response = await fetch(downloadUrl, { cache: 'no-store', signal: controller.signal });
      if (!response.ok) throw new Error(`Download failed with status ${response.status}`);

      const total = Number(response.headers.get('content-length')) || 0;
      const reader = response.body?.getReader();
      if (!reader) throw new Error('Download body is unavailable.');

      const chunks: Uint8Array[] = [];
      let loaded = 0;
      let lastProgress = 0;

      while (true) {
        await downloadControl.waitUntilResumed();
        if (downloadControl.isCancelled()) return;

        const { done, value } = await reader.read();
        if (done) break;
        if (!value) continue;

        chunks.push(value);
        loaded += value.length;

        if (total > 0) {
          const nextProgress = Math.min(100, Math.round((loaded / total) * 100));
          if (nextProgress !== lastProgress) {
            lastProgress = nextProgress;
            window.dispatchEvent(new CustomEvent('nsu-download-status', {
              detail: { status: 'downloading', title: safeTitle, progress: nextProgress, downloadedBytes: loaded, totalBytes: total },
            }));
          }
        }
      }

      const blob = new Blob(chunks.map((chunk) => {
        const array = new Uint8Array(chunk.length);
        array.set(chunk);
        return array.buffer.slice(array.byteOffset, array.byteOffset + array.byteLength);
      }), { type: response.headers.get('content-type') || 'video/mp4' });

      const anchor = document.createElement('a');
      const objectUrl = URL.createObjectURL(blob);
      anchor.href = objectUrl;
      anchor.download = buildMediaDownloadFilename(
        safeTitle,
        item.fileUrl,
        response.headers.get('content-type') || '',
      );
      anchor.style.display = 'none';
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);

      const fileName = anchor.download;
      window.dispatchEvent(new CustomEvent('nsu-download-status', {
        detail: { status: 'done', title: fileName, progress: 100, downloadedBytes: loaded, totalBytes: total || loaded },
      }));
    } catch (error) {
      if (downloadControl.isCancelled() || (error instanceof Error && error.name === 'AbortError')) return;
      console.error('Download failed:', error);
      window.dispatchEvent(new CustomEvent('nsu-download-status', {
        detail: { status: 'error', title: safeTitle, progress: 0 },
      }));
    } finally {
      downloadControl.unregister();
    }
  };

  return (
    <aside aria-label="Playlist recommendations" className={`hidden min-w-0 flex-col gap-3 lg:sticky lg:top-2 lg:flex lg:h-[calc(100vh_-_1rem)] lg:self-start ${className ?? ''}`}>
      {nextItem ? (
        <button
          type="button"
          onClick={() => onSelectAction(nextItem)}
          className="flex min-w-0 shrink-0 items-center justify-between gap-3 rounded-xl border border-white/10 bg-[#211711] px-4 py-3 text-left transition hover:bg-[#302017]"
          aria-label={`Play next video: ${nextItem.title}`}
        >
          <span className="min-w-0">
            <span className="block truncate text-xs font-semibold text-white/90">Next: {nextItem.title}</span>
            <span className="mt-1 block truncate text-[11px] text-white/55">
              {nextItem.comedian || 'In this playlist'}
            </span>
          </span>
          <ChevronDown size={18} className="shrink-0 text-white/80" aria-hidden="true" />
        </button>
      ) : (
        <div className="flex shrink-0 items-center gap-2 rounded-xl border border-white/10 bg-[#211711] px-4 py-3 text-sm font-semibold text-white/85">
          <Flame size={17} className="fill-navlink text-navlink" aria-hidden="true" />
          <span>More videos</span>
        </div>
      )}

      <div className="flex shrink-0 gap-2 overflow-x-auto pb-0.5 [scrollbar-width:none]">
        {([
          ['all', 'All'],
          ['up-next', 'Up next'],
          ['related', 'Related'],
          ['creator', 'Same creator'],
        ] as const).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setFilter(key)}
            aria-pressed={filter === key}
            className={`shrink-0 rounded-lg px-3 py-2 text-xs font-semibold transition ${
              filter === key
                ? 'bg-white text-black'
                : 'bg-white/10 text-white/85 hover:bg-white/20'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto pr-1">
        {loading ? (
          <p className="py-6 text-center text-xs text-white/55">Loading videos…</p>
        ) : visibleItems.length === 0 ? (
          <p className="py-6 text-center text-xs text-white/55">No videos in this filter.</p>
        ) : (
          visibleItems.map((item) => {
            const isCurrent = activeItemId === item.id;
            const metadata = [item.comedian, item.views].filter(Boolean).join(' · ');
            return (
              <article
                key={item.id}
                className="group relative min-w-0"
              >
                <button
                  type="button"
                  onClick={() => onSelectAction(item)}
                  className={`group/card grid w-full min-w-0 grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)] gap-3 rounded-xl p-1.5 text-left transition ${
                  isCurrent ? 'bg-white/[0.08]' : 'hover:bg-white/[0.06]'
                }`}
                  aria-current={isCurrent ? 'true' : undefined}
                >
                  <span className="relative block aspect-video min-w-0 overflow-hidden rounded-lg bg-[#272727]">
                    {item.thumbnail ? (
                      <Image
                        src={item.thumbnail}
                        alt=""
                        fill
                        unoptimized
                        sizes="(max-width: 1280px) 25vw, 320px"
                        className="object-cover transition-transform duration-300 group-hover/card:scale-105"
                      />
                    ) : (
                      <span className="absolute inset-0 flex items-center justify-center bg-linear-to-br from-[#32221a] to-[#111]">
                        <Play size={22} className="fill-white/80 text-white/80" aria-hidden="true" />
                      </span>
                    )}
                    {item.duration ? (
                      <span className="absolute bottom-1 right-1 rounded bg-black/80 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                        {item.duration}
                      </span>
                    ) : null}
                  </span>
                  <span className="min-w-0 self-start">
                    <span className="line-clamp-2 text-sm font-semibold leading-5 text-white/90 group-hover/card:text-white">
                      {item.title}
                    </span>
                    <span className="mt-1 block line-clamp-2 text-xs leading-4 text-white/55">
                      {metadata || 'In this playlist'}
                    </span>
                  </span>
                </button>

                <div className="absolute right-2 top-2 flex gap-1 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
                  {onShareAction ? (
                    <button
                      type="button"
                      onClick={() => onShareAction(item)}
                      aria-label={`Share ${item.title}`}
                      title="Share"
                      className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-black/75 text-white hover:bg-black"
                    >
                      <Share2 size={14} />
                    </button>
                  ) : null}
                  <button
                    type="button"
                    onClick={(event) => void handleDownloadClick(event, item)}
                    aria-label={`Download ${item.title}`}
                    title="Download"
                    className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-black/75 text-white hover:bg-black"
                  >
                    <Download size={14} />
                  </button>
                </div>
              </article>
            );
          })
        )}
      </div>
    </aside>
  );
}
