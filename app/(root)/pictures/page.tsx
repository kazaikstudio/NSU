'use client'

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import Image from 'next/image'
import { ArrowLeft, ArrowRight, Download, Heart, Image as ImageIcon, Search, X } from 'lucide-react'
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
  const [imageAspectRatios, setImageAspectRatios] = useState<Record<string, number>>({})
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [downloadingIds, setDownloadingIds] = useState<Set<string>>(new Set())
  const [filterLikedOnly, setFilterLikedOnly] = useState(false)
  const [searchTerm, setSearchTerm] = useState('')
  const [selectedImage, setSelectedImage] = useState<GalleryImage | null>(null)
  const touchStartX = useRef<number | null>(null)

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

  useEffect(() => {
    if (!selectedImage) return

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setSelectedImage(null)
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [selectedImage])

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

  const normalizedSearch = searchTerm.trim().toLowerCase()
  const searchedImages = images.filter((image) => image.title.toLowerCase().includes(normalizedSearch))
  const visibleImages = filterLikedOnly ? searchedImages.filter((image) => likedIds.has(image.id)) : searchedImages
  const selectedImageIndex = selectedImage
    ? visibleImages.findIndex((image) => image.id === selectedImage.id)
    : -1

  const navigateImage = (direction: -1 | 1) => {
    if (selectedImageIndex < 0 || visibleImages.length < 2) return
    const nextIndex = (selectedImageIndex + direction + visibleImages.length) % visibleImages.length
    setSelectedImage(visibleImages[nextIndex])
  }

  return (
    <main className="min-h-screen pb-28 pt-5 text-primary">
      <DockBar />

      <div className="mx-auto mb-3 flex max-w-5xl flex-col gap-3 px-4 sm:flex-row sm:items-center sm:px-6">
        <label className="relative block flex-1">
          <Search size={17} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-secondry" aria-hidden="true" />
          <input
            type="search"
            value={searchTerm}
            onChange={(event) => setSearchTerm(event.target.value)}
            placeholder="Search pictures..."
            aria-label="Search pictures"
            className="w-full rounded-2xl border border-card1/15 bg-cardcl/80 py-3 pl-11 pr-4 text-sm text-primary shadow-lg shadow-black/10 outline-none transition placeholder:text-secondry focus:border-rose-500/50"
          />
        </label>
        <button
          type="button"
          onClick={() => setFilterLikedOnly((previous) => !previous)}
          className={`inline-flex shrink-0 cursor-pointer items-center justify-center gap-2 rounded-2xl px-4 py-3 text-xs font-semibold backdrop-blur-md transition sm:text-sm ${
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
              {filterLikedOnly
                ? normalizedSearch ? 'No favorite pictures match your search.' : 'No favorite images yet.'
                : normalizedSearch ? 'No pictures match your search.' : 'No pictures have been uploaded yet.'}
            </p>
          </div>
        ) : (
          <div className="columns-1 gap-4 sm:columns-2 lg:columns-3">
            {visibleImages.map((item) => {
              const isLiked = likedIds.has(item.id)
              const isDownloading = downloadingIds.has(item.id)

              return (
                <article
                  key={item.id}
                  className="group relative mb-4 break-inside-avoid overflow-hidden rounded-2xl border border-card1/15 bg-cardcl/80 shadow-lg shadow-black/15 backdrop-blur-md transition hover:border-card1/30"
                >
                  <div
                    className="relative w-full overflow-hidden bg-black/40"
                    style={{ aspectRatio: imageAspectRatios[item.id] || 4 / 3 }}
                  >
                    <button
                      type="button"
                      onClick={() => setSelectedImage(item)}
                      aria-label={`View ${item.title} full size`}
                      className="absolute inset-0 z-0 w-full cursor-zoom-in"
                    >
                      <Image
                        src={item.url}
                        alt={item.title}
                        fill
                        unoptimized
                        sizes="(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 33vw"
                        className="object-cover transition-transform duration-300 group-hover:scale-105"
                        onLoad={(event) => {
                          const { naturalWidth, naturalHeight } = event.currentTarget
                          if (!naturalWidth || !naturalHeight) return
                          const aspectRatio = naturalWidth / naturalHeight
                          setImageAspectRatios((current) =>
                            current[item.id] === aspectRatio ? current : { ...current, [item.id]: aspectRatio },
                          )
                        }}
                      />
                    </button>
                    <div className="pointer-events-none absolute inset-0 z-10 bg-linear-to-t from-black/70 via-black/10 to-transparent opacity-80" />
                    <button
                      type="button"
                      onClick={() => toggleLike(item.id)}
                      aria-label={isLiked ? `Unlike ${item.title}` : `Love ${item.title}`}
                      aria-pressed={isLiked}
                      className="absolute right-3 top-3 z-20 flex h-9 w-9 cursor-pointer items-center justify-center rounded-full bg-black/50 text-white backdrop-blur-md transition hover:bg-black/70 active:scale-90"
                    >
                      <Heart size={17} className={isLiked ? 'fill-rose-500 text-rose-500' : 'text-white'} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDownloadImage(item)}
                      disabled={isDownloading}
                      aria-label={`Download ${item.title}`}
                      title="Download image"
                      className="absolute bottom-3 right-3 z-20 flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-full bg-rose-500 text-white shadow-md shadow-rose-500/30 transition hover:bg-rose-400 active:scale-90 disabled:cursor-wait disabled:opacity-60"
                    >
                      {isDownloading ? (
                        <span className="h-4 w-4 animate-spin rounded-full border-2 border-white border-t-transparent" />
                      ) : (
                        <Download size={16} aria-hidden="true" />
                      )}
                    </button>
                    <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 p-3 pr-14">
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

      {selectedImage && (
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center bg-black/90 p-3 backdrop-blur-sm sm:p-6"
          onClick={() => setSelectedImage(null)}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-label={selectedImage.title}
            className="relative w-full max-w-6xl overflow-hidden rounded-2xl border border-white/10 bg-zinc-950 shadow-2xl"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-4 px-4 py-3 text-white">
              <div className="min-w-0">
                <h2 className="truncate text-sm font-semibold sm:text-base">{selectedImage.title}</h2>
                {selectedImage.createdAt && (
                  <p className="mt-1 text-xs text-white/60">{new Date(selectedImage.createdAt).toLocaleDateString()}</p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setSelectedImage(null)}
                aria-label="Close full-size picture"
                className="flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-full bg-white/10 transition hover:bg-white/20"
              >
                <X size={18} aria-hidden="true" />
              </button>
            </div>
            <div
              className="relative h-[70vh] max-h-[calc(100vh-7rem)] w-full touch-pan-y bg-black"
              onTouchStart={(event) => {
                touchStartX.current = event.touches[0]?.clientX ?? null
              }}
              onTouchEnd={(event) => {
                if (touchStartX.current === null) return
                const deltaX = event.changedTouches[0]?.clientX - touchStartX.current
                touchStartX.current = null
                if (deltaX !== undefined && Math.abs(deltaX) > 50) {
                  navigateImage(deltaX < 0 ? 1 : -1)
                }
              }}
            >
              <Image
                src={selectedImage.url}
                alt={selectedImage.title}
                fill
                unoptimized
                sizes="100vw"
                className="object-contain"
              />
              {visibleImages.length > 1 && (
                <>
                  <button
                    type="button"
                    onClick={() => navigateImage(-1)}
                    aria-label="Previous picture"
                    className="absolute left-4 top-1/2 hidden h-11 w-11 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full bg-black/60 text-white backdrop-blur transition hover:bg-black/80 sm:flex"
                  >
                    <ArrowLeft size={22} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    onClick={() => navigateImage(1)}
                    aria-label="Next picture"
                    className="absolute right-4 top-1/2 hidden h-11 w-11 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full bg-black/60 text-white backdrop-blur transition hover:bg-black/80 sm:flex"
                  >
                    <ArrowRight size={22} aria-hidden="true" />
                  </button>
                </>
              )}
            </div>
          </section>
        </div>
      )}
    </main>
  )
}

export default function PicturesPage() {
  return <ImageGalleryGrid />
}