'use client'

import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import Image from 'next/image'
import { Download, Heart, Image as ImageIcon } from 'lucide-react'
import DockBar from '../../../components/DockBar'
import { startDirectUrlDownload } from '@/lib/direct-url-download'
import { buildDirectDownloadFilename } from '@/lib/download'
import { isImageStorageItem } from '@/lib/storage-items'

const SAVED_LIKES_KEY = 'nsu-gallery-likes'
const EMPTY_LIKES: ReadonlySet<string> = new Set<string>()

type GalleryImage = {
  id: string
  url: string
  title: string
  createdAt?: string
}

type StorageItem = {
  id: string
  title: string
  type: string
  file_url: string
  created_at?: string
}

const galleryStoreListeners = new Set<() => void>()
let cachedLikesRaw: string | null = null
let cachedLikes: ReadonlySet<string> = EMPTY_LIKES

function subscribeGalleryStore(onStoreChange: () => void) {
  galleryStoreListeners.add(onStoreChange)
  if (typeof window !== 'undefined') window.addEventListener('storage', onStoreChange)
  return () => {
    galleryStoreListeners.delete(onStoreChange)
    if (typeof window !== 'undefined') window.removeEventListener('storage', onStoreChange)
  }
}

function notifyGalleryStore() {
  galleryStoreListeners.forEach((listener) => listener())
}

function readStoredLikes(): ReadonlySet<string> {
  const raw = typeof window === 'undefined' ? null : window.localStorage.getItem(SAVED_LIKES_KEY)
  if (raw === cachedLikesRaw) return cachedLikes
  cachedLikesRaw = raw
  if (!raw) {
    cachedLikes = EMPTY_LIKES
    return cachedLikes
  }

  try {
    const parsed: unknown = JSON.parse(raw)
    cachedLikes = Array.isArray(parsed)
      ? new Set(parsed.filter((id): id is string => typeof id === 'string'))
      : EMPTY_LIKES
  } catch {
    cachedLikes = EMPTY_LIKES
  }
  return cachedLikes
}

function writeStoredLikes(likes: ReadonlySet<string>) {
  const raw = JSON.stringify([...likes])
  window.localStorage.setItem(SAVED_LIKES_KEY, raw)
  cachedLikesRaw = raw
  cachedLikes = likes
  notifyGalleryStore()
}

function getServerLikes() {
  return EMPTY_LIKES
}

function emitDownloadHistory(payload: {
  status: 'downloading' | 'done' | 'error'
  title: string
  progress?: number
  paused?: boolean
  downloadedBytes?: number
  totalBytes?: number
  sourceUrl?: string
}) {
  if (typeof window === 'undefined') return
  window.dispatchEvent(new CustomEvent('nsu-download-status', { detail: payload }))
}

function ImageGalleryGrid() {
  const likedIds = useSyncExternalStore(subscribeGalleryStore, readStoredLikes, getServerLikes)
  const [images, setImages] = useState<GalleryImage[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [downloadingIds, setDownloadingIds] = useState<Set<string>>(new Set())
  const [filterLikedOnly, setFilterLikedOnly] = useState(false)

  useEffect(() => {
    let cancelled = false

    const loadImages = async () => {
      try {
        let items: StorageItem[]
        if (process.env.NEXT_PUBLIC_STATIC_EXPORT === '1') {
          const { loadStaticDashboardData } = await import('@/lib/static-dashboard-data')
          const data = await loadStaticDashboardData()
          items = data.storageItems as StorageItem[]
        } else {
          const response = await fetch('/api/dashboard/storage', { cache: 'no-store' })
          const payload = (await response.json().catch(() => ({}))) as { items?: StorageItem[]; error?: string }
          if (!response.ok) throw new Error(payload.error || `Unable to load gallery images (${response.status}).`)
          items = payload.items || []
        }

        if (!cancelled) {
          setImages(items.filter(isImageStorageItem).map((item) => ({
            id: item.id,
            url: item.file_url,
            title: item.title,
            createdAt: item.created_at,
          })))
        }
      } catch (loadError) {
        if (!cancelled) {
          setError(loadError instanceof Error ? loadError.message : 'Unable to load gallery images.')
        }
      } finally {
        if (!cancelled) setLoading(false)
      }
    }

    void loadImages()
    return () => {
      cancelled = true
    }
  }, [])

  const toggleLike = (id: string) => {
    const next = new Set(readStoredLikes())
    if (next.has(id)) next.delete(id)
    else next.add(id)

    try {
      writeStoredLikes(next)
    } catch (storageError) {
      setError(storageError instanceof Error ? storageError.message : 'Unable to save favorite images.')
    }
  }

  const handleDownloadImage = useCallback(async (item: GalleryImage) => {
    setDownloadingIds((previous) => new Set(previous).add(item.id))
    setError('')

    const absoluteUrl = new URL(item.url, window.location.href).toString()
    const fallbackName = new URL(absoluteUrl).pathname.split('/').pop() || `${item.title.toLowerCase().replace(/\s+/g, '-')}.jpg`
    emitDownloadHistory({
      status: 'downloading',
      title: fallbackName,
      progress: 0,
      downloadedBytes: 0,
      paused: false,
      sourceUrl: absoluteUrl,
    })

    let serverFileName: string | undefined
    try {
      const { blob, serverFileName: serverProvidedName } = await startDirectUrlDownload({
        sourceUrl: absoluteUrl,
        onProgress: ({ downloadedBytes, totalBytes, progress }) => {
          emitDownloadHistory({
            status: 'downloading',
            title: buildDirectDownloadFilename(serverFileName || fallbackName),
            progress,
            downloadedBytes,
            totalBytes: totalBytes ?? downloadedBytes,
            paused: false,
            sourceUrl: absoluteUrl,
          })
        },
      })
      serverFileName = serverProvidedName

      const downloadFileName = buildDirectDownloadFilename(serverFileName || fallbackName)
      const anchor = document.createElement('a')
      anchor.href = URL.createObjectURL(blob)
      anchor.download = downloadFileName
      document.body.appendChild(anchor)
      anchor.click()
      anchor.remove()
      URL.revokeObjectURL(anchor.href)

      emitDownloadHistory({
        status: 'done',
        title: downloadFileName,
        progress: 100,
        downloadedBytes: blob.size,
        totalBytes: blob.size,
        paused: false,
        sourceUrl: absoluteUrl,
      })
    } catch (downloadError) {
      if (downloadError instanceof Error && downloadError.name === 'AbortError') {
        emitDownloadHistory({
          status: 'downloading',
          title: buildDirectDownloadFilename(serverFileName || fallbackName),
          paused: true,
          sourceUrl: absoluteUrl,
        })
        return
      }
      emitDownloadHistory({
        status: 'error',
        title: buildDirectDownloadFilename(serverFileName || fallbackName),
        paused: false,
        sourceUrl: absoluteUrl,
      })
      setError(downloadError instanceof Error ? downloadError.message : 'Unable to download this image.')
    } finally {
      setDownloadingIds((previous) => {
        const next = new Set(previous)
        next.delete(item.id)
        return next
      })
    }
  }, [])

  const visibleImages = filterLikedOnly ? images.filter((image) => likedIds.has(image.id)) : images

  return (
    <main className="min-h-screen pb-28 text-primary">
      <DockBar />

      <header className="mx-auto max-w-5xl px-4 pb-6 pt-8 text-center sm:pb-8 sm:pt-12">
        <div className="mb-3 inline-flex items-center gap-2 sm:gap-3">
          <div className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-rose-500/10 text-rose-400 sm:h-12 sm:w-12">
            <ImageIcon className="h-5 w-5 sm:h-6 sm:w-6" aria-hidden="true" />
          </div>
          <h1 className="text-2xl font-black leading-tight tracking-tight text-primary sm:text-5xl">Pictures</h1>
        </div>
        <p className="mx-auto mt-1 max-w-md text-xs text-secondry sm:text-base">
          Images uploaded by Noll Studios, with their titles and upload dates.
        </p>
      </header>

      <div className="mx-auto mb-6 flex max-w-5xl justify-end px-4 sm:px-6">
        <button
          type="button"
          onClick={() => setFilterLikedOnly((previous) => !previous)}
          className={`inline-flex cursor-pointer items-center justify-center gap-2 rounded-2xl px-4 py-3 text-xs font-semibold backdrop-blur-md transition sm:text-sm ${
            filterLikedOnly
              ? 'bg-rose-500 text-white shadow-lg shadow-rose-500/20'
              : 'bg-cardcl/80 text-secondry shadow-lg shadow-black/10 hover:text-primary'
          }`}
        >
          <Heart size={15} className={filterLikedOnly ? 'fill-white text-white' : 'text-rose-400'} aria-hidden="true" />
          Favorites ({likedIds.size})
        </button>
      </div>

      {error && <p className="mx-auto mb-4 max-w-5xl px-4 text-sm text-red-400" role="alert">{error}</p>}

      <div className="mx-auto max-w-5xl px-4 sm:px-6">
        {loading ? (
          <p className="py-16 text-center text-sm text-secondry">Loading pictures…</p>
        ) : visibleImages.length === 0 ? (
          <div className="rounded-2xl border border-card1/15 bg-cardcl/50 py-16 text-center">
            <ImageIcon className="mx-auto mb-2 h-8 w-8 text-secondry/40" aria-hidden="true" />
            <p className="text-sm font-medium text-secondry">
              {filterLikedOnly ? 'No favorite images yet.' : 'No pictures have been uploaded yet.'}
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {visibleImages.map((item) => {
              const isLiked = likedIds.has(item.id)
              const isDownloading = downloadingIds.has(item.id)

              return (
                <article
                  key={item.id}
                  className="group relative overflow-hidden rounded-2xl border border-card1/15 bg-cardcl/80 shadow-lg shadow-black/15 backdrop-blur-md transition hover:border-card1/30"
                >
                  <div className="relative aspect-4/3 w-full overflow-hidden bg-black/40">
                    <Image
                      src={item.url}
                      alt={item.title}
                      fill
                      unoptimized
                      sizes="(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 33vw"
                      className="object-cover transition-transform duration-300 group-hover:scale-105"
                    />
                    <div className="pointer-events-none absolute inset-0 bg-linear-to-t from-black/70 via-black/10 to-transparent opacity-80" />
                    <button
                      type="button"
                      onClick={() => toggleLike(item.id)}
                      aria-label={isLiked ? `Unlike ${item.title}` : `Love ${item.title}`}
                      aria-pressed={isLiked}
                      className="absolute right-3 top-3 flex h-9 w-9 cursor-pointer items-center justify-center rounded-full bg-black/50 text-white backdrop-blur-md transition hover:bg-black/70 active:scale-90"
                    >
                      <Heart size={17} className={isLiked ? 'fill-rose-500 text-rose-500' : 'text-white'} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDownloadImage(item)}
                      disabled={isDownloading}
                      aria-label={`Download ${item.title}`}
                      title="Download image"
                      className="absolute bottom-3 right-3 flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-full bg-rose-500 text-white shadow-md shadow-rose-500/30 transition hover:bg-rose-400 active:scale-90 disabled:cursor-wait disabled:opacity-60"
                    >
                      {isDownloading ? (
                        <span className="h-4 w-4 animate-spin rounded-full border-2 border-white border-t-transparent" />
                      ) : (
                        <Download size={16} aria-hidden="true" />
                      )}
                    </button>
                    <div className="absolute inset-x-0 bottom-0 p-3 pr-14">
                      <p className="truncate text-xs font-semibold text-white drop-shadow sm:text-sm">{item.title}</p>
                      {item.createdAt && (
                        <p className="mt-1 text-[11px] text-white/75">{new Date(item.createdAt).toLocaleDateString()}</p>
                      )}
                    </div>
                  </div>
                </article>
              )
            })}
          </div>
        )}
      </div>
    </main>
  )
}

export default function PicturesPage() {
  return <ImageGalleryGrid />
}
