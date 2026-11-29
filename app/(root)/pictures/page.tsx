'use client'

import { FormEvent, Suspense, useCallback, useState, useSyncExternalStore } from 'react'
import Image from 'next/image'
import { Download, Heart, Image as ImageIcon, Plus, X } from 'lucide-react'
import DockBar from '../../../components/DockBar'
import { startDirectUrlDownload } from '@/lib/direct-url-download'
import { buildDirectDownloadFilename } from '@/lib/download'

const SAVED_IMAGES_KEY = 'nsu-gallery-images'
const SAVED_LIKES_KEY = 'nsu-gallery-likes'

export type GalleryImage = {
  id: string
  url: string
  title: string
}

const DEFAULT_IMAGES: GalleryImage[] = [
  {
    id: 'img-1',
    url: 'https://images.unsplash.com/photo-1506744038136-46273834b3fb?auto=format&fit=crop&w=1200&q=80',
    title: 'Yosemite Valley',
  },
  {
    id: 'img-2',
    url: 'https://images.unsplash.com/photo-1519681393784-d120267933ba?auto=format&fit=crop&w=1200&q=80',
    title: 'Starry Mountain Peak',
  },
  {
    id: 'img-3',
    url: 'https://images.unsplash.com/photo-1470071459604-3b5ec3a7fe05?auto=format&fit=crop&w=1200&q=80',
    title: 'Misty Forest Morning',
  },
  {
    id: 'img-4',
    url: 'https://images.unsplash.com/photo-1507525428034-b723cf961d3e?auto=format&fit=crop&w=1200&q=80',
    title: 'Tropical Shore',
  },
  {
    id: 'img-5',
    url: 'https://images.unsplash.com/photo-1518709268805-4e9042af9f23?auto=format&fit=crop&w=1200&q=80',
    title: 'Golden Horizon',
  },
  {
    id: 'img-6',
    url: 'https://images.unsplash.com/photo-1469474968028-56623f02e42e?auto=format&fit=crop&w=1200&q=80',
    title: 'Sunlit Canyon',
  },
]

const EMPTY_LIKES: ReadonlySet<string> = new Set<string>()

type GalleryStoreListener = () => void

const galleryStoreListeners = new Set<GalleryStoreListener>()

let cachedImagesRaw: string | null = null
let cachedImages: GalleryImage[] = DEFAULT_IMAGES
let cachedLikesRaw: string | null = null
let cachedLikes: ReadonlySet<string> = EMPTY_LIKES

function subscribeGalleryStore(onStoreChange: GalleryStoreListener) {
  galleryStoreListeners.add(onStoreChange)
  if (typeof window !== 'undefined') {
    window.addEventListener('storage', onStoreChange)
  }
  return () => {
    galleryStoreListeners.delete(onStoreChange)
    if (typeof window !== 'undefined') {
      window.removeEventListener('storage', onStoreChange)
    }
  }
}

function notifyGalleryStore() {
  galleryStoreListeners.forEach((listener) => listener())
}

function readStoredImages(): GalleryImage[] {
  const raw = typeof window === 'undefined' ? null : window.localStorage.getItem(SAVED_IMAGES_KEY)
  if (raw === cachedImagesRaw) return cachedImages

  cachedImagesRaw = raw
  if (!raw) {
    cachedImages = DEFAULT_IMAGES
    return cachedImages
  }

  try {
    const parsed = JSON.parse(raw) as GalleryImage[]
    cachedImages = Array.isArray(parsed) && parsed.length > 0 ? parsed : DEFAULT_IMAGES
  } catch {
    cachedImages = DEFAULT_IMAGES
  }
  return cachedImages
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
    const parsed = JSON.parse(raw) as string[]
    cachedLikes = Array.isArray(parsed) ? new Set(parsed) : EMPTY_LIKES
  } catch {
    cachedLikes = EMPTY_LIKES
  }
  return cachedLikes
}

function getServerImages() {
  return DEFAULT_IMAGES
}

function getServerLikes() {
  return EMPTY_LIKES
}

function getDirectUrl(value: string) {
  try {
    const url = new URL(value.trim())
    return ['http:', 'https:'].includes(url.protocol) ? url.toString() : ''
  } catch {
    return ''
  }
}

function ImageGalleryGrid() {
  const images = useSyncExternalStore(subscribeGalleryStore, readStoredImages, getServerImages)
  const likedIds = useSyncExternalStore(subscribeGalleryStore, readStoredLikes, getServerLikes)
  const [newUrl, setNewUrl] = useState('')
  const [error, setError] = useState('')
  const [downloadingIds, setDownloadingIds] = useState<Set<string>>(new Set())
  const [filterLikedOnly, setFilterLikedOnly] = useState(false)

  const persistImages = (nextImages: GalleryImage[]) => {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(SAVED_IMAGES_KEY, JSON.stringify(nextImages))
      notifyGalleryStore()
    }
  }

  const toggleLike = (id: string) => {
    const next = new Set(readStoredLikes())
    if (next.has(id)) {
      next.delete(id)
    } else {
      next.add(id)
    }
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(SAVED_LIKES_KEY, JSON.stringify([...next]))
      notifyGalleryStore()
    }
  }

  const handleAddImage = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const validUrl = getDirectUrl(newUrl)
    if (!validUrl) {
      setError('Enter a valid public HTTP or HTTPS image URL.')
      return
    }

    const rawName = new URL(validUrl).pathname.split('/').pop() || 'Image'
    const cleanTitle = decodeURIComponent(rawName).replace(/\.[^/.]+$/, '') || 'Custom Image'

    const nextImages: GalleryImage[] = [
      { id: `img-${Date.now()}`, url: validUrl, title: cleanTitle },
      ...images,
    ]
    persistImages(nextImages)
    setNewUrl('')
    setError('')
  }

  const emitDownloadHistory = (payload: {
    status: 'downloading' | 'done' | 'error'
    title: string
    progress?: number
    paused?: boolean
    downloadedBytes?: number
    totalBytes?: number
    sourceUrl?: string
  }) => {
    if (typeof window === 'undefined') return
    window.dispatchEvent(new CustomEvent('nsu-download-status', { detail: payload }))
  }

  const handleDownloadImage = useCallback(async (item: GalleryImage) => {
    setDownloadingIds((prev) => new Set(prev).add(item.id))
    setError('')

    const fallbackName =
      new URL(item.url).pathname.split('/').pop() || `${item.title.toLowerCase().replace(/\s+/g, '-')}.jpg`

    emitDownloadHistory({
      status: 'downloading',
      title: fallbackName,
      progress: 0,
      downloadedBytes: 0,
      paused: false,
      sourceUrl: item.url,
    })

    let serverFileName: string | undefined

    try {
      const { blob, serverFileName: serverProvidedName } = await startDirectUrlDownload({
        sourceUrl: item.url,
        onProgress: ({ downloadedBytes, totalBytes, progress }) => {
          emitDownloadHistory({
            status: 'downloading',
            title: buildDirectDownloadFilename(serverFileName || fallbackName),
            progress,
            downloadedBytes,
            totalBytes: totalBytes ?? downloadedBytes,
            paused: false,
            sourceUrl: item.url,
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
        sourceUrl: item.url,
      })
    } catch (downloadError) {
      if (downloadError instanceof Error && downloadError.name === 'AbortError') {
        emitDownloadHistory({
          status: 'downloading',
          title: buildDirectDownloadFilename(serverFileName || fallbackName),
          paused: true,
          sourceUrl: item.url,
        })
        return
      }
      emitDownloadHistory({
        status: 'error',
        title: buildDirectDownloadFilename(serverFileName || fallbackName),
        paused: false,
        sourceUrl: item.url,
      })
      setError(downloadError instanceof Error ? downloadError.message : 'Unable to download this image.')
    } finally {
      setDownloadingIds((prev) => {
        const next = new Set(prev)
        next.delete(item.id)
        return next
      })
    }
  }, [])

  const visibleImages = filterLikedOnly ? images.filter((img) => likedIds.has(img.id)) : images

  return (
    <main className="min-h-screen pb-28 text-primary">
      <DockBar />

      {/* Hero */}
      <div className="mx-auto max-w-5xl px-4 pt-8 pb-6 text-center sm:pt-12 sm:pb-8">
        <div className="mb-3 inline-flex items-center gap-2 sm:gap-3">
          <div className="inline-flex h-9 w-9 sm:h-12 sm:w-12 shrink-0 items-center justify-center rounded-xl bg-rose-500/10 text-rose-400">
            <ImageIcon className="h-5 w-5 sm:h-6 sm:w-6" aria-hidden="true" />
          </div>
          <h2 className="text-2xl xs:text-3xl sm:text-5xl font-black tracking-tight text-primary leading-tight">
            Image Gallery
          </h2>
        </div>
        <p className="mt-1 text-xs xs:text-sm sm:text-base text-secondry max-w-md mx-auto">
          Save your favorites or download any image directly.
        </p>
      </div>

      {/* Add Image & Filter Bar */}
      <div className="mx-auto max-w-5xl px-4 sm:px-6 mb-6 space-y-3">
        <div className="flex flex-col sm:flex-row gap-3">
          <form onSubmit={handleAddImage} className="flex-1">
            <label htmlFor="image-url-input" className="sr-only">
              Add image URL
            </label>
            <div className="flex items-center gap-2 rounded-2xl bg-cardcl/80 px-4 py-1 shadow-lg shadow-black/10 backdrop-blur-md focus-within:ring-2 focus-within:ring-rose-400/50">
              <ImageIcon size={16} className="shrink-0 text-secondry" aria-hidden="true" />
              <input
                id="image-url-input"
                type="text"
                value={newUrl}
                onChange={(e) => {
                  setNewUrl(e.target.value)
                  if (error) setError('')
                }}
                placeholder="Paste an image URL to add to the grid…"
                className="min-w-0 flex-1 bg-transparent py-3 text-xs sm:text-sm text-primary outline-none placeholder:text-secondry/40"
              />
              {newUrl && (
                <button
                  type="button"
                  onClick={() => setNewUrl('')}
                  aria-label="Clear URL"
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-secondry transition hover:text-primary"
                >
                  <X size={15} aria-hidden="true" />
                </button>
              )}
              <button
                type="submit"
                className="inline-flex shrink-0 items-center gap-1 rounded-xl bg-rose-500 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-rose-400 active:scale-95"
              >
                <Plus size={14} aria-hidden="true" />
                Add
              </button>
            </div>
          </form>

          <button
            type="button"
            onClick={() => setFilterLikedOnly((prev) => !prev)}
            className={`inline-flex items-center justify-center gap-2 rounded-2xl px-4 py-3 text-xs sm:text-sm font-semibold backdrop-blur-md transition cursor-pointer ${
              filterLikedOnly
                ? 'bg-rose-500 text-white shadow-lg shadow-rose-500/20'
                : 'bg-cardcl/80 text-secondry hover:text-primary shadow-lg shadow-black/10'
            }`}
          >
            <Heart
              size={15}
              className={filterLikedOnly ? 'fill-white text-white' : 'text-rose-400'}
              aria-hidden="true"
            />
            Favorites ({likedIds.size})
          </button>
        </div>

        {error && (
          <p className="text-xs sm:text-sm text-red-400" role="alert">
            {error}
          </p>
        )}
      </div>

      {/* Image Grid */}
      <div className="mx-auto max-w-5xl px-4 sm:px-6">
        {visibleImages.length === 0 ? (
          <div className="rounded-2xl border border-card1/15 bg-cardcl/50 py-16 text-center">
            <Heart className="mx-auto h-8 w-8 text-secondry/40 mb-2" aria-hidden="true" />
            <p className="text-sm font-medium text-secondry">No favorite images yet.</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {visibleImages.map((item) => {
              const isLiked = likedIds.has(item.id)
              const isDownloading = downloadingIds.has(item.id)

              return (
                <div
                  key={item.id}
                  className="group relative overflow-hidden rounded-2xl border border-card1/15 bg-cardcl/80 shadow-lg shadow-black/15 backdrop-blur-md transition hover:border-card1/30"
                >
                  {/* Image Container */}
                  <div className="relative aspect-4/3 w-full overflow-hidden bg-black/40">
                    <Image
                      src={item.url}
                      alt={item.title}
                      fill
                      unoptimized
                      sizes="(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 33vw"
                      className="object-cover transition-transform duration-300 group-hover:scale-105"
                    />

                    {/* Subtle gradient overlay for button legibility */}
                    <div className="pointer-events-none absolute inset-0 bg-linear-to-t from-black/70 via-black/10 to-transparent opacity-80 transition-opacity group-hover:opacity-100" />

                    {/* Top-right Love Button */}
                    <button
                      type="button"
                      onClick={() => toggleLike(item.id)}
                      aria-label={isLiked ? `Unlike ${item.title}` : `Love ${item.title}`}
                      aria-pressed={isLiked}
                      className="absolute top-3 right-3 flex h-9 w-9 items-center justify-center rounded-full bg-black/50 text-white backdrop-blur-md transition hover:bg-black/70 active:scale-90 cursor-pointer"
                    >
                      <Heart
                        size={17}
                        className={`transition-colors ${
                          isLiked ? 'fill-rose-500 text-rose-500' : 'text-white'
                        }`}
                        aria-hidden="true"
                      />
                    </button>

                    {/* Bottom Bar: Title & Download Icon Button */}
                    <div className="absolute inset-x-0 bottom-0 flex items-center justify-between gap-2 p-3">
                      <p className="truncate text-xs sm:text-sm font-semibold text-white drop-shadow">
                        {item.title}
                      </p>

                      <button
                        type="button"
                        onClick={() => void handleDownloadImage(item)}
                        disabled={isDownloading}
                        aria-label={`Download ${item.title}`}
                        title="Download image"
                        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-rose-500 text-white shadow-md shadow-rose-500/30 transition hover:bg-rose-400 active:scale-90 disabled:cursor-wait disabled:opacity-60 cursor-pointer"
                      >
                        {isDownloading ? (
                          <span className="h-4 w-4 rounded-full border-2 border-white border-t-transparent animate-spin" />
                        ) : (
                          <Download size={16} aria-hidden="true" />
                        )}
                      </button>
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>
    </main>
  )
}

export default function DownloadPage() {
  return (
    <Suspense fallback={<main className="min-h-screen bg-cardcl text-primary" />}>
      <ImageGalleryGrid />
    </Suspense>
  )
}
