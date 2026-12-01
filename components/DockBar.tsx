'use client'

import { Headphones, ImageIcon, Play, Search } from 'lucide-react'
import { usePathname, useRouter } from 'next/navigation'
import { useEffect, useSyncExternalStore, type Dispatch, type SetStateAction } from 'react'

import Dock, { type DockItemData } from './Dock'
import { normalizeAppPathname } from '@/lib/normalize-app-pathname'

interface DockBarProps {
  onScrollToSearch?: () => void
  searchHref?: string
  showSearch?: boolean
  searchQuery?: string
  setSearchQuery?: Dispatch<SetStateAction<string>>
}

const MOBILE_DOCK_QUERY = '(max-width: 639px)'

function subscribeToMobileDock(callback: () => void) {
  const mediaQuery = window.matchMedia(MOBILE_DOCK_QUERY)
  mediaQuery.addEventListener('change', callback)
  return () => mediaQuery.removeEventListener('change', callback)
}

function getMobileDockSnapshot() {
  return window.matchMedia(MOBILE_DOCK_QUERY).matches
}

function getMobileDockServerSnapshot() {
  return false
}

const DockBar = ({ onScrollToSearch, searchHref }: DockBarProps) => {
  const pathname = normalizeAppPathname(usePathname())
  const router = useRouter()
  const isAudio = pathname === '/Audio'
  const isVideo =
    pathname === '/' || pathname.startsWith('/video/') || pathname.startsWith('/Comedy/')
  const isPictures = pathname === '/pictures'
  const isSearch = pathname === '/search'
  const resolvedSearchHref = searchHref ?? '/search'
  const isMobile = useSyncExternalStore(
    subscribeToMobileDock,
    getMobileDockSnapshot,
    getMobileDockServerSnapshot,
  )

  useEffect(() => {
    router.prefetch(resolvedSearchHref)
    router.prefetch('/pictures')
  }, [router, resolvedSearchHref])

  const activeClass = 'dock-active'
  const inactiveClass =
    'text-white/40 hover:text-white/80 hover:bg-white/[0.06]'

  const items: DockItemData[] = [
    {
      icon: <Play aria-hidden="true" />,
      label: 'Watch',
      onClick: () => router.push('/'),
      className: isVideo ? activeClass : inactiveClass
    },
    {
      icon: <Headphones aria-hidden="true" />,
      label: 'Listen',
      onClick: () => router.push('/Audio'),
      className: isAudio ? activeClass : inactiveClass
    },
    {
      icon: <ImageIcon aria-hidden="true" />,
      label: 'Pictures',
      onClick: () => router.push('/pictures'),
      className: isPictures ? activeClass : inactiveClass
    },
    {
      icon: <Search aria-hidden="true" />,
      label: isSearch ? 'Go back' : 'Search',
      onClick: () =>
        onScrollToSearch
          ? onScrollToSearch()
          : isSearch
            ? router.back()
            : router.push(resolvedSearchHref),
      className: isSearch ? activeClass : inactiveClass
    }
  ]

  return (
    <div className="fixed inset-x-0 bottom-4 sm:bottom-6 z-50 flex items-end justify-center px-3 sm:px-4 pointer-events-none">
      <div className="pointer-events-auto">
        <Dock
          items={items}
          panelHeight={isMobile ? 56 : 68}
          baseItemSize={isMobile ? 42 : 50}
          magnification={isMobile ? 54 : 70}
        />
      </div>
    </div>
  )
}

export default DockBar
