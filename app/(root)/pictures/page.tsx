'use client'

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import Image from 'next/image'
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Download,
  Heart,
  Image as ImageIcon,
  MoreHorizontal,
  Search,
  Share2,
} from 'lucide-react'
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
  const touchStartY = useRef<number | null>(null)
  const ignoreNextTap = useRef(false)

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

  const normalizedSearch = searchTerm.trim().toLowerCase()
  const searchedImages = images.filter((image) => image.title.toLowerCase().includes(normalizedSearch))
  const visibleImages = filterLikedOnly ? searchedImages.filter((image) => likedIds.has(image.id)) : searchedImages
  const selectedImageIndex = selectedImage
    ? visibleImages.findIndex((image) => image.id === selectedImage.id)
    : -1

  const navigateImage = useCallback((direction: -1 | 1) => {
    if (selectedImageIndex < 0 || visibleImages.length < 2) return
    const nextIndex = (selectedImageIndex + direction + visibleImages.length) % visibleImages.length
    setSelectedImage(visibleImages[nextIndex])
  }, [selectedImageIndex, visibleImages])

  useEffect(() => {
    if (!selectedImage) return
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setSelectedImage(null)
      if (event.key === 'ArrowUp' || event.key === 'ArrowDown' || event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        event.preventDefault()
        navigateImage(event.key === 'ArrowUp' || event.key === 'ArrowRight' ? 1 : -1)
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => {
      window.removeEventListener('keydown', handleKeyDown)
      document.body.style.overflow = previousOverflow
    }
  }, [selectedImage, navigateImage])

  const shareSelectedImage = async () => {
    if (!selectedImage) return
    const absoluteUrl = new URL(selectedImage.url, window.location.href).toString()
    try {
      if (navigator.share) {
        await navigator.share({
          title: selectedImage.title,
          text: selectedImage.title,
          url: absoluteUrl,
        })
      } else {
        await navigator.clipboard.writeText(absoluteUrl)
      }
    } catch (shareError) {
      if (shareError instanceof Error && shareError.name !== 'AbortError') {
        setError('Unable to share this image.')
      }
    }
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
                        <p className="mt-1 text-[11px] text-white/75">
                          {new Date(item.createdAt).toLocaleDateString('en-GB', {
                            day: '2-digit',
                            month: 'short',
                            year: 'numeric',
                            timeZone: 'UTC',
                          })}
                        </p>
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
          className="fixed inset-0 z-[100] overflow-y-auto bg-cardcl/95 text-primary backdrop-blur-xl"
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-label={selectedImage.title}
            className="grid min-h-full w-full overflow-hidden lg:grid-cols-[minmax(420px,1fr)_minmax(320px,0.95fr)_minmax(360px,1fr)]"
          >
            <div className="relative min-h-[72vh] overflow-hidden bg-transparent lg:min-h-screen">
              <button
                type="button"
                onClick={() => setSelectedImage(null)}
                aria-label="Close image details"
                className="absolute left-4 top-4 z-30 flex h-11 w-11 cursor-pointer items-center justify-center rounded-full border border-card1/10 bg-cardcl/95 text-primary shadow-lg transition hover:scale-105"
              >
                <ArrowLeft size={22} aria-hidden="true" />
              </button>
              <div
                className="relative h-full min-h-[72vh] w-full touch-none bg-transparent lg:min-h-screen"
                onTouchStart={(event) => {
                  touchStartY.current = event.touches[0]?.clientY ?? null
                }}
                onTouchEnd={(event) => {
                  if (touchStartY.current === null) return
                  const deltaY = (event.changedTouches[0]?.clientY ?? touchStartY.current) - touchStartY.current
                  touchStartY.current = null
                  if (Math.abs(deltaY) > 50) {
                    ignoreNextTap.current = true
                    window.setTimeout(() => {
                      ignoreNextTap.current = false
                    }, 500)
                    navigateImage(deltaY < 0 ? 1 : -1)
                  }
                }}
              >
                <Image
                  src={selectedImage.url}
                  alt={selectedImage.title}
                  fill
                  unoptimized
                  sizes="(max-width: 1024px) 100vw, 34vw"
                  className="object-cover"
                />
              </div>
              <div className="absolute bottom-4 left-4 z-30 rounded-lg bg-black/75 px-3 py-2 text-xs font-semibold text-white backdrop-blur-md">
                AI modified
              </div>
              <button
                type="button"
                onClick={() => navigateImage(-1)}
                aria-label="Previous image"
                className="absolute bottom-4 right-16 z-30 flex h-11 w-11 cursor-pointer items-center justify-center rounded-xl border border-card1/10 bg-cardcl/95 text-primary shadow-lg transition hover:scale-105"
              >
                <ChevronLeft size={22} aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => navigateImage(1)}
                aria-label="Next image"
                className="absolute bottom-4 right-4 z-30 flex h-11 w-11 cursor-pointer items-center justify-center rounded-xl border border-card1/10 bg-cardcl/95 text-primary shadow-lg transition hover:scale-105"
              >
                <ChevronRight size={22} aria-hidden="true" />
              </button>
            </div>

            <aside className="border-x border-card1/15 bg-cardcl/95 px-4 py-4 shadow-xl lg:min-h-screen lg:px-5">
              <div className="sticky top-4">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => toggleLike(selectedImage.id)}
                      aria-label={likedIds.has(selectedImage.id) ? `Unlike ${selectedImage.title}` : `Like ${selectedImage.title}`}
                      className="flex h-10 w-10 cursor-pointer items-center justify-center rounded-full transition hover:bg-card1/5"
                    >
                      <Heart
                        size={21}
                        className={likedIds.has(selectedImage.id) ? 'fill-rose-500 text-rose-500' : 'text-current'}
                        aria-hidden="true"
                      />
                    </button>
                    <button
                      type="button"
                      onClick={() => void shareSelectedImage()}
                      aria-label="Share image"
                      className="flex h-10 w-10 cursor-pointer items-center justify-center rounded-full transition hover:bg-card1/5"
                    >
                      <Share2 size={20} aria-hidden="true" />
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => toggleLike(selectedImage.id)}
                    className="h-11 shrink-0 cursor-pointer rounded-full bg-[#F54927] px-6 text-sm font-bold text-white shadow-lg shadow-orange-700/20 transition hover:bg-[#ff6b45]"
                  >
                    {likedIds.has(selectedImage.id) ? 'Saved' : 'Save'}
                  </button>
                </div>

                <div className="mt-5 flex items-center gap-3">
                  <div className="flex h-9 w-9 items-center justify-center rounded-full bg-gradient-to-br from-violet-500 to-rose-500 text-xs font-bold text-white">
                    NS
                  </div>
                  <div className="min-w-0">
                    <p className="truncate text-sm font-bold">Noll Studios</p>
                    {selectedImage.createdAt && (
                      <p className="text-xs text-secondry/75">
                        {new Date(selectedImage.createdAt).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' })}
                      </p>
                    )}
                  </div>
                </div>

                <h1 className="mt-5 break-words text-lg font-black leading-tight sm:text-xl">{selectedImage.title}</h1>
                <button
                  type="button"
                  onClick={() => void handleDownloadImage(selectedImage)}
                  disabled={downloadingIds.has(selectedImage.id)}
                  className="mt-5 flex h-12 w-full cursor-pointer items-center justify-center gap-2 rounded-2xl bg-card1/5 text-sm font-bold transition hover:bg-card1/10 disabled:cursor-wait disabled:opacity-60"
                >
                  <Download size={17} aria-hidden="true" />
                  {downloadingIds.has(selectedImage.id) ? 'Downloading…' : 'Download'}
                </button>
              </div>
            </aside>

            <div className="bg-cardcl/60 p-3 lg:h-screen lg:overflow-y-auto">
              <div className="columns-2 gap-3">
                {visibleImages
                  .filter((image) => image.id !== selectedImage.id)
                  .map((image) => (
                    <article
                      key={image.id}
                      className="mb-3 break-inside-avoid overflow-hidden rounded-2xl bg-cardcl/80 shadow-md"
                    >
                      <button
                        type="button"
                        onClick={() => setSelectedImage(image)}
                        aria-label={`View ${image.title}`}
                        className="relative block w-full cursor-pointer overflow-hidden bg-card1/5"
                        style={{ aspectRatio: imageAspectRatios[image.id] || 4 / 3 }}
                      >
                        <Image
                          src={image.url}
                          alt={image.title}
                          fill
                          unoptimized
                          sizes="(max-width: 1024px) 50vw, 18vw"
                          className="object-contain"
                          onLoad={(event) => {
                            const { naturalWidth, naturalHeight } = event.currentTarget
                            if (!naturalWidth || !naturalHeight) return
                            const aspectRatio = naturalWidth / naturalHeight
                            setImageAspectRatios((current) =>
                              current[image.id] === aspectRatio ? current : { ...current, [image.id]: aspectRatio },
                            )
                          }}
                        />
                      </button>
                      <div className="flex items-center justify-between gap-2 px-3 py-2.5">
                        <p className="truncate text-xs font-bold">{image.title}</p>
                        <button
                          type="button"
                          aria-label={`More actions for ${image.title}`}
                          className="flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-full"
                        >
                          <MoreHorizontal size={17} aria-hidden="true" />
                        </button>
                      </div>
                    </article>
                  ))}
              </div>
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