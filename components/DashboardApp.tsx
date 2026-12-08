"use client";

import React, { useState, useMemo, useCallback, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import Image from 'next/image';
import { LayoutDashboard, Users, HardDrive, LogOut, Video, Image as ImageIcon, Search, ChevronDown } from 'lucide-react';
import { clampUploadProgress, formatUploadStatusMessage } from '@/lib/talk-show-upload';
import { getStoredThumbnailUrl } from '@/lib/media-url';
import {
  getStorageHomepageCategory,
  getStoragePictureCategory,
  isImageStorageItem,
  isVideoStorageItem,
  type HomepageMediaCategory,
  type PictureCategory,
} from '@/lib/storage-items';
import { invalidateClientCachedData } from '@/lib/client-cache';
import { extractAudioCoverArt } from '@/lib/audio-cover';
import { getArtistStatusStyle } from '@/lib/artist-status';
import { getMemberStatusStyle } from '@/lib/member-status';
import type { DashboardUser } from '@/lib/dashboard-auth';
import DashboardCharts from '@/components/DashboardCharts';
import EditMemberModal, { type MemberFormValues } from '@/components/EditMemberModal';

type NavPage = 'dashboard' | 'artists' | 'videos' | 'pictures' | 'storage' | 'members';

interface Artist {
  id: string;
  name: string;
  genre: string;
  tracksCount: number;
  totalDownloads: number;
  status: string;
  profileUrl?: string | null;
}

interface Member {
  id: string;
  name: string;
  email: string;
  contact?: string;
  profilePic?: string;
  category: 'Board Members' | 'Artists' | 'Dancers' | 'Regular Members';
  status: 'Active' | 'Inactive' | 'Pending' | 'Suspended';
}

interface StorageItem {
  id: string;
  title: string;
  type: string;
  file_url: string;
  created_at: string;
  thumbnail_url?: string | null;
  homepage_category?: HomepageMediaCategory | null;
  picture_category?: PictureCategory | null;
}

function isVideoUpload(file: File) {
  return file.type.toLowerCase().startsWith('video/') || /\.(mp4|webm|mov|avi|mkv)$/i.test(file.name);
}

function getStorageThumbnailUrl(fileUrl: string, thumbnailUrl?: string | null) {
  if (thumbnailUrl) return thumbnailUrl;

  return getStoredThumbnailUrl(fileUrl, null, 320);
}

interface UploadResponsePayload {
  item?: StorageItem;
  error?: string;
  message?: string;
  uploadError?: string;
}

interface DriveStorage {
  used: number;
  limit: number | null;
  usedInDrive: number;
  usedInTrash: number;
}

interface MediaStorageUsage {
  audios: number;
  videos: number;
  pictures: number;
}

interface DownloadRegion {
  name: string;
  downloads: number;
}

type DashboardSelectProps = Omit<React.SelectHTMLAttributes<HTMLSelectElement>, 'className'> & {
  isDarkMode: boolean;
  wrapperClassName?: string;
};

function DashboardSelect({
  isDarkMode,
  wrapperClassName = '',
  children,
  ...selectProps
}: DashboardSelectProps) {
  return (
    <div className={`relative ${wrapperClassName}`}>
      <select
        {...selectProps}
        className={`w-full appearance-none rounded-xl border px-3 py-2.5 pr-10 text-sm font-medium outline-none transition focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 ${
          isDarkMode
            ? 'border-slate-700 bg-slate-950/80 text-slate-100 hover:border-slate-500'
            : 'border-slate-200 bg-white text-slate-800 hover:border-slate-300'
        }`}
      >
        {children}
      </select>
      <ChevronDown
        className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
        aria-hidden="true"
      />
    </div>
  );
}

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = bytes;
  let unitIndex = -1;
  do {
    value /= 1024;
    unitIndex += 1;
  } while (value >= 1024 && unitIndex < units.length - 1);
  return `${value.toFixed(value >= 10 ? 1 : 2)} ${units[unitIndex]}`;
}

interface DashboardDataCache {
  artists: Artist[];
  members: Member[];
  totalUploads: number;
  storageItems: StorageItem[];
  driveStorage: DriveStorage | null;
  driveStorageError: string;
  driveStorageEntries: Array<{ label: string; used: number; limit: number | null; usedInDrive: number; usedInTrash: number; error?: string }>;
  mediaStorageUsage: MediaStorageUsage | null;
  downloadRegions: DownloadRegion[];
}

// Held in module scope so the fetched dashboard data survives client-side
// navigation (e.g. opening an artist page and returning). It is only cleared
// when the module is re-evaluated, i.e. on a full browser refresh.
let dashboardDataCache: DashboardDataCache | null = null;

async function readDashboardJson(response: Response) {
  const contentType = response.headers.get('content-type') || '';
  if (!contentType.toLowerCase().includes('application/json')) {
    return {};
  }
  try {
    return await response.json();
  } catch {
    return {};
  }
}

export default function DashboardApp({ user }: { user: DashboardUser }) {
  const router = useRouter();
  const [activePage, setActivePage] = useState<NavPage>('dashboard');
  const [isDarkMode, setIsDarkMode] = useState(() => {
    if (typeof window === 'undefined') {
      return true;
    }

    const savedMode = window.localStorage.getItem('nsu-theme') || window.localStorage.getItem('theme_mode');
    return savedMode === 'dark';
  });

  useEffect(() => {
    document.documentElement.classList.toggle('dark', isDarkMode);
  }, [isDarkMode]);

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isMemberModalOpen, setIsMemberModalOpen] = useState(false);

  const [artists, setArtists] = useState<Artist[]>(() => dashboardDataCache?.artists ?? []);
  const [downloadRegions, setDownloadRegions] = useState<DownloadRegion[]>(() => dashboardDataCache?.downloadRegions ?? []);
  const [members, setMembers] = useState<Member[]>(() => dashboardDataCache?.members ?? []);
  const [memberCategoryFilter, setMemberCategoryFilter] = useState<string>('All');

  const [newArtistName, setNewArtistName] = useState('');
  const [newArtistGenre, setNewArtistGenre] = useState('');
  const [savingArtist, setSavingArtist] = useState(false);
  const [artistCreateProgress, setArtistCreateProgress] = useState(0);

  const [storageItems, setStorageItems] = useState<StorageItem[]>(() => dashboardDataCache?.storageItems ?? []);
  const [storageItemsLoading, setStorageItemsLoading] = useState(() => !dashboardDataCache);
  const [storageItemsError, setStorageItemsError] = useState('');
  const videoLibraryItems = storageItems.filter((item) => !isImageStorageItem(item));
  const pictureItems = storageItems.filter(isImageStorageItem);
  const [videoSearchTerm, setVideoSearchTerm] = useState('');
  const [videoLibraryCategory, setVideoLibraryCategory] = useState<HomepageMediaCategory | 'all'>('all');
  const homepageMediaCategoryItems = videoLibraryCategory === 'all'
    ? videoLibraryItems
    : videoLibraryItems.filter((item) => getStorageHomepageCategory(item) === videoLibraryCategory);
  const [pictureSearchTerm, setPictureSearchTerm] = useState('');
  const [pictureLibraryCategory, setPictureLibraryCategory] = useState<PictureCategory | 'all'>('pictures');
  const pictureCategoryItems = pictureLibraryCategory === 'all'
    ? pictureItems
    : pictureItems.filter((item) => getStoragePictureCategory(item) === pictureLibraryCategory);
  const filteredPictureItems = pictureCategoryItems.filter((item) =>
    item.title.toLowerCase().includes(pictureSearchTerm.trim().toLowerCase())
  );
  const [totalUploads, setTotalUploads] = useState(() => dashboardDataCache?.totalUploads ?? 0);
  const [driveStorage, setDriveStorage] = useState<DriveStorage | null>(() => dashboardDataCache?.driveStorage ?? null);
  const [driveStorageError, setDriveStorageError] = useState(() => dashboardDataCache?.driveStorageError ?? '');
  const [driveStorageEntries, setDriveStorageEntries] = useState<Array<{ label: string; used: number; limit: number | null; usedInDrive: number; usedInTrash: number; error?: string }>>(() => dashboardDataCache?.driveStorageEntries ?? []);
  const [mediaStorageUsage, setMediaStorageUsage] = useState<MediaStorageUsage | null>(() => dashboardDataCache?.mediaStorageUsage ?? null);
  const [uploadTitle, setUploadTitle] = useState('');
  const [uploadType, setUploadType] = useState('music');
  const [pictureCategory, setPictureCategory] = useState<PictureCategory>('pictures');
  const [selectedVideoCategory, setSelectedVideoCategory] = useState<HomepageMediaCategory>('official-videos');
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [pictureUploading, setPictureUploading] = useState(false);
  const [videoUploading, setVideoUploading] = useState(false);
  const [isPictureDragOver, setIsPictureDragOver] = useState(false);
  const [selectedPictureId, setSelectedPictureId] = useState<string | null>(null);
  const [selectedPictureTitle, setSelectedPictureTitle] = useState('');
  const [selectedVideoId, setSelectedVideoId] = useState<string | null>(null);
  const [selectedVideoTitle, setSelectedVideoTitle] = useState('');
  const selectedPicture = pictureItems.find((item) => item.id === selectedPictureId) ?? null;
  const selectedVideo = videoLibraryItems.find((item) => item.id === selectedVideoId) ?? null;
  const selectedVideoThumbnail = selectedVideo
    ? getStorageThumbnailUrl(selectedVideo.file_url, selectedVideo.thumbnail_url)
    : null;
  const filteredVideoItems = homepageMediaCategoryItems.filter((item) =>
    `${item.title} ${item.type} ${getStorageHomepageCategory(item) === 'official-videos' ? 'Official Videos' : 'Hot Comedies'}`
      .toLowerCase()
      .includes(videoSearchTerm.trim().toLowerCase())
  );
  const [editingStorageItemId, setEditingStorageItemId] = useState<string | null>(null);
  const [editingStorageTitle, setEditingStorageTitle] = useState('');
  const [, setUploadProgress] = useState(0);
  const [pictureUploadProgress, setPictureUploadProgress] = useState(0);
  const [videoUploadProgress, setVideoUploadProgress] = useState(0);
  const [uploadMessage, setUploadMessage] = useState('');
  const [pictureUploadMessage, setPictureUploadMessage] = useState('');
  const [videoUploadMessage, setVideoUploadMessage] = useState('');
  const [changingThumbnailId, setChangingThumbnailId] = useState<string | null>(null);
  const [artistMessage, setArtistMessage] = useState('');
  const [memberMessage, setMemberMessage] = useState('');

  const [editingMember, setEditingMember] = useState<Member | null>(null);

  const setStorageItemMessage = useCallback((id: string, message: string) => {
    const item = storageItems.find((storageItem) => storageItem.id === id);
    if (item && isImageStorageItem(item)) {
      setPictureUploadMessage(message);
    } else {
      setVideoUploadMessage(message);
    }
  }, [storageItems, setVideoUploadMessage]);

  useEffect(() => {
    // Skip the network round-trip when data is already cached for this browser
    // session. It stays cached across navigation and only reloads on refresh.
    if (dashboardDataCache) return;

    const loadDashboardData = async () => {
      // Static exports (GitHub Pages) have no API routes, so load the committed
      // database snapshot instead of hitting the network.
      if (process.env.NEXT_PUBLIC_STATIC_EXPORT === '1') {
        try {
          const { loadStaticDashboardData } = await import('@/lib/static-dashboard-data');
          const data = await loadStaticDashboardData();
          setArtists((data.artists || []) as unknown as Artist[]);
          setMembers((data.members || []) as unknown as Member[]);
          setTotalUploads(Number(data.totalUploads || 0));
          setStorageItems((data.storageItems || []) as unknown as StorageItem[]);
          setStorageItemsLoading(false);
          setStorageItemsError('');
          setDriveStorage((data.driveStorage || null) as unknown as DriveStorage | null);
          setDriveStorageError(data.driveStorageError || '');
          setDriveStorageEntries((data.driveStorageEntries || []) as unknown as Array<{ label: string; used: number; limit: number | null; usedInDrive: number; usedInTrash: number; error?: string }>);
          setMediaStorageUsage(data.mediaStorageUsage || null);
          setDownloadRegions((data.downloadRegions || []) as unknown as DownloadRegion[]);
          dashboardDataCache = {
            artists: (data.artists || []) as unknown as Artist[],
            members: (data.members || []) as unknown as Member[],
            totalUploads: Number(data.totalUploads || 0),
            storageItems: (data.storageItems || []) as unknown as StorageItem[],
            driveStorage: (data.driveStorage || null) as unknown as DriveStorage | null,
            driveStorageError: data.driveStorageError || '',
            driveStorageEntries: (data.driveStorageEntries || []) as unknown as Array<{ label: string; used: number; limit: number | null; usedInDrive: number; usedInTrash: number; error?: string }>,
            mediaStorageUsage: data.mediaStorageUsage || null,
            downloadRegions: (data.downloadRegions || []) as unknown as DownloadRegion[],
          };
        } catch (error) {
          const message = error instanceof Error ? error.message : 'Unable to load dashboard data';
          setStorageItemsLoading(false);
          setStorageItemsError(message);
          setArtistMessage(message);
          setMemberMessage(message);
        }
        return;
      }

      try {
        // Legacy member-profile cleanup runs concurrently with the data load
        // instead of blocking it; it can not fail the dashboard either.
        void fetch('/api/dashboard/storage/member-profiles', { method: 'DELETE' }).catch(() => null);
        const [artistsResponse, membersResponse, mediaResponse, storageResponse, regionsResponse] = await Promise.all([
          fetch('/api/dashboard/artists'),
          fetch('/api/members'),
          fetch('/api/dashboard/media'),
          fetch('/api/dashboard/storage'),
          fetch('/api/dashboard/regions'),
        ]);

        const isJson = (res: Response) => (res.headers.get('content-type') || '').toLowerCase().includes('application/json');
        if (![artistsResponse, membersResponse, mediaResponse, storageResponse, regionsResponse].every(isJson)) {
          throw new Error('Unable to load dashboard data');
        }

        const artistsData = await artistsResponse.json();
        const membersData = await membersResponse.json();
        const mediaData = await mediaResponse.json();
        const storageData = await storageResponse.json();
        const regionsData = await regionsResponse.json();

        if (!artistsResponse.ok) throw new Error(artistsData.error || 'Unable to load artists');
        if (!membersResponse.ok) throw new Error(membersData.error || 'Unable to load members');
        if (!mediaResponse.ok) throw new Error(mediaData.error || 'Unable to load upload count');
        if (!storageResponse.ok) throw new Error(storageData.error || 'Unable to load storage');
        if (!regionsResponse.ok) throw new Error(regionsData.error || 'Unable to load download regions');

        setArtists(artistsData.artists || []);
        setMembers(membersData.members || []);
        setTotalUploads(Number(mediaData.totalUploads || 0));
        setStorageItems(storageData.items || []);
        setStorageItemsLoading(false);
        setStorageItemsError('');
        setDriveStorage(storageData.driveStorage || null);
        setDriveStorageError(storageData.driveStorageError || '');
        setDriveStorageEntries(storageData.driveStorageEntries || []);
        setMediaStorageUsage(storageData.mediaStorageUsage || null);
        setDownloadRegions(regionsData.regions || []);

        dashboardDataCache = {
          artists: artistsData.artists || [],
          members: membersData.members || [],
          totalUploads: Number(mediaData.totalUploads || 0),
          storageItems: storageData.items || [],
          driveStorage: storageData.driveStorage || null,
          driveStorageError: storageData.driveStorageError || '',
          driveStorageEntries: storageData.driveStorageEntries || [],
          mediaStorageUsage: storageData.mediaStorageUsage || null,
          downloadRegions: regionsData.regions || [],
        };
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Unable to load dashboard data';
        setStorageItemsLoading(false);
        setStorageItemsError(message);
        setArtistMessage(message);
        setMemberMessage(message);
      }
    };

    void loadDashboardData();
  }, []);

  useEffect(() => {
    if ((activePage !== 'pictures' && activePage !== 'videos') || process.env.NEXT_PUBLIC_STATIC_EXPORT === '1') return;

    let cancelled = false;

    const refreshStorageItems = async () => {
      try {
        const response = await fetch('/api/dashboard/storage', { cache: 'no-store' });
        const data = await readDashboardJson(response);
        if (!response.ok) {
          throw new Error(data.error || 'Unable to refresh uploaded media');
        }
        if (!Array.isArray(data.items)) {
          throw new Error('Invalid storage response');
        }
        if (cancelled) return;

        setStorageItems(data.items);
        setStorageItemsLoading(false);
        setStorageItemsError('');
        if (dashboardDataCache) {
          dashboardDataCache = { ...dashboardDataCache, storageItems: data.items };
        }
      } catch (error) {
        if (cancelled) return;
        const message = error instanceof Error ? error.message : 'Unable to refresh uploaded media';
        setStorageItemsLoading(false);
        setStorageItemsError(message);
        console.warn('Unable to refresh dashboard storage items', error);
      }
    };

    void refreshStorageItems();
    return () => {
      cancelled = true;
    };
  }, [activePage]);

  // Revalidate the artists list against the database whenever the dashboard
  // mounts while a session cache already exists (e.g. returning from an artist
  // page where the status was changed). The cached rows render immediately and
  // are replaced once the fresh data arrives.
  useEffect(() => {
    const cached = dashboardDataCache;
    if (!cached) return;

    let cancelled = false;

    const revalidateArtists = async () => {
      try {
        const response = await fetch('/api/dashboard/artists');
        if (!response.ok) return;
        const data = await readDashboardJson(response);
        const artists = Array.isArray(data.artists) ? data.artists : [];
        if (cancelled) return;
        setArtists(artists);
        dashboardDataCache = { ...cached, artists };
      } catch {
        // keep the cached artist rows when revalidation fails
      }
    };

    void revalidateArtists();

    return () => {
      cancelled = true;
    };
  }, []);

  // Keep the session cache in sync with in-place mutations (add/edit/delete)
  // so returning to the dashboard after navigation shows up-to-date data
  // without refetching. Only runs once an initial load has populated the cache.
  useEffect(() => {
    if (!dashboardDataCache) return;

    dashboardDataCache = {
      artists,
      members,
      totalUploads,
      storageItems,
      driveStorage,
      driveStorageError,
      driveStorageEntries,
      mediaStorageUsage,
      downloadRegions,
    };
  }, [
    artists,
    members,
    totalUploads,
    storageItems,
    driveStorage,
    driveStorageError,
    driveStorageEntries,
    mediaStorageUsage,
    downloadRegions,
  ]);

  useEffect(() => {
    if (activePage !== 'storage' || process.env.NEXT_PUBLIC_STATIC_EXPORT === '1') return;

    let cancelled = false;
    const refreshStorageUsage = async () => {
      try {
        const response = await fetch('/api/dashboard/storage', { cache: 'no-store' });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || 'Unable to refresh storage usage');
        if (cancelled) return;

        const nextDriveStorage = data.driveStorage || null;
        const nextDriveStorageError = data.driveStorageError || '';
        const nextDriveStorageEntries = data.driveStorageEntries || [];
        const nextMediaStorageUsage = data.mediaStorageUsage || null;
        setDriveStorage(nextDriveStorage);
        setDriveStorageError(nextDriveStorageError);
        setDriveStorageEntries(nextDriveStorageEntries);
        setMediaStorageUsage(nextMediaStorageUsage);
        if (dashboardDataCache) {
          dashboardDataCache = {
            ...dashboardDataCache,
            driveStorage: nextDriveStorage,
            driveStorageError: nextDriveStorageError,
            driveStorageEntries: nextDriveStorageEntries,
            mediaStorageUsage: nextMediaStorageUsage,
          };
        }
      } catch (error) {
        if (!cancelled) {
          setDriveStorageError(error instanceof Error ? error.message : 'Unable to refresh storage usage');
        }
      }
    };

    void refreshStorageUsage();
    return () => {
      cancelled = true;
    };
  }, [activePage]);

  const handleOpenEditMember = useCallback((member: Member) => {
    setEditingMember(member);
    setIsMemberModalOpen(true);
  }, []);

  const navItems = useMemo(
    () => [
      { id: 'dashboard' as NavPage, label: 'Dashboard', icon: <LayoutDashboard className="h-5 w-5" /> },
      { id: 'members' as NavPage, label: 'Members', icon: <Users className="h-5 w-5" /> },
      { id: 'artists' as NavPage, label: 'Artists', icon: <Users className="h-5 w-5" /> },
      { id: 'videos' as NavPage, label: 'Videos', icon: <Video className="h-5 w-5" /> },
      { id: 'pictures' as NavPage, label: 'Pictures', icon: <ImageIcon className="h-5 w-5" /> },
      { id: 'storage' as NavPage, label: 'Storage', icon: <HardDrive className="h-5 w-5" /> },
    ],
    []
  );

  const handleAddArtist = useCallback(async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newArtistName || !newArtistGenre || savingArtist) return;

    setArtistMessage('');
    setSavingArtist(true);
    setArtistCreateProgress(10);

    const progressTimer = window.setInterval(() => {
      setArtistCreateProgress((current) => Math.min(current + 18, 92));
    }, 180);

    try {
      if (process.env.NEXT_PUBLIC_STATIC_EXPORT === '1') {
        const newArtist = {
          id: `artist-row-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          name: newArtistName,
          genre: newArtistGenre,
          tracksCount: 0,
          totalDownloads: 0,
          status: 'Active',
          profileUrl: null,
        };
        setArtists((prev) => [newArtist, ...prev]);
        try {
          const stored = window.localStorage.getItem('noll-artists');
          const parsed = stored ? JSON.parse(stored) : [];
          const list = Array.isArray(parsed) ? parsed : [];
          window.localStorage.setItem('noll-artists', JSON.stringify([newArtist, ...list.filter((a: { id: string }) => a.id !== newArtist.id)]));
        } catch {
          // ignore storage failures
        }
        setArtistCreateProgress(100);
        setNewArtistName('');
        setNewArtistGenre('');
        setIsModalOpen(false);
        setArtistMessage('Artist added locally (static build).');
        return;
      }

      const response = await fetch('/api/dashboard/artists', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: newArtistName, genre: newArtistGenre }),
      });
      const data = await readDashboardJson(response);
      if (!response.ok) throw new Error(data.error || 'Unable to save artist');

      setArtistCreateProgress(100);
      setArtists((prev) => [data.artist, ...prev]);
      setNewArtistName('');
      setNewArtistGenre('');
      setIsModalOpen(false);
      setArtistMessage('Artist added successfully.');
    } catch (error) {
      setArtistCreateProgress(0);
      setArtistMessage(error instanceof Error ? error.message : 'Unable to save artist');
    } finally {
      window.clearInterval(progressTimer);
      setSavingArtist(false);
      window.setTimeout(() => {
        setArtistCreateProgress(0);
      }, 500);
    }
  }, [newArtistName, newArtistGenre, savingArtist]);

  const handleDeleteArtist = useCallback(async (id: string) => {
    if (process.env.NEXT_PUBLIC_STATIC_EXPORT === '1') {
      setArtists((prev) => prev.filter((artist) => artist.id !== id));
      try {
        const stored = window.localStorage.getItem('noll-artists');
        const parsed = stored ? JSON.parse(stored) : [];
        const list = Array.isArray(parsed) ? parsed : [];
        window.localStorage.setItem('noll-artists', JSON.stringify(list.filter((a: { id: string }) => a.id !== id)));
      } catch {
        // ignore storage failures
      }
      return;
    }
    const response = await fetch(`/api/dashboard/artists/${id}`, { method: 'DELETE' });
    if (response.ok) setArtists((prev) => prev.filter((artist) => artist.id !== id));
  }, []);

  const handleSaveMember = useCallback(async (values: MemberFormValues) => {
    setMemberMessage('');

    try {
      if (editingMember) {
        const response = await fetch(`/api/members/${editingMember.id}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(values),
        });
        const data = await readDashboardJson(response);
        if (!response.ok) throw new Error(data.error || 'Unable to save member');

        setMembers((prev) => prev.map((member) => member.id === editingMember.id ? data.member : member));
        setMemberMessage('Member updated successfully.');
      } else {
        const response = await fetch('/api/members', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(values),
        });
        const data = await readDashboardJson(response);
        if (!response.ok) throw new Error(data.error || 'Unable to save member');

        setMembers((prev) => [data.member, ...prev]);
        setMemberMessage('Member added successfully.');
      }

      setEditingMember(null);
      setIsMemberModalOpen(false);
    } catch (error) {
      setMemberMessage(error instanceof Error ? error.message : 'Unable to save member');
    }
  }, [editingMember]);

  const handleDeleteMember = useCallback(async (id: string) => {
    const response = await fetch(`/api/members/${id}`, { method: 'DELETE' });
    if (response.ok) setMembers((prev) => prev.filter((member) => member.id !== id));
  }, []);

  const filteredMembers = useMemo(() => {
    if (memberCategoryFilter === 'All') return members;
    return members.filter((m) => m.category === memberCategoryFilter);
  }, [members, memberCategoryFilter]);

  const generateVideoThumbnail = useCallback(async (file: File) => {
    if (!isVideoUpload(file)) return null;

    const objectUrl = URL.createObjectURL(file);
    try {
      const video = document.createElement('video');
      video.preload = 'metadata';
      video.muted = true;
      video.playsInline = true;
      video.src = objectUrl;

      await new Promise<void>((resolve, reject) => {
        const cleanup = () => {
          video.onloadedmetadata = null;
          video.onloadeddata = null;
          video.onerror = null;
        };

        video.onloadedmetadata = () => {
          cleanup();
          resolve();
        };
        video.onloadeddata = () => {
          cleanup();
          resolve();
        };
        video.onerror = () => {
          cleanup();
          reject(new Error('Unable to read the uploaded video preview.'));
        };
      });

      const safeDuration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 1;
      video.currentTime = Math.min(Math.max(safeDuration * 0.15, 0.5), safeDuration);
      await new Promise<void>((resolve, reject) => {
        const cleanup = () => {
          video.onseeked = null;
          video.onerror = null;
        };

        video.onseeked = () => {
          cleanup();
          resolve();
        };
        video.onerror = () => {
          cleanup();
          reject(new Error('Unable to generate a thumbnail from the uploaded video.'));
        };
      });

      const canvas = document.createElement('canvas');
      const width = video.videoWidth || 1280;
      const height = video.videoHeight || 720;
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext('2d');
      if (!context) {
        throw new Error('Unable to create a canvas for the video thumbnail.');
      }
      context.drawImage(video, 0, 0, width, height);

      const blob = await new Promise<Blob | null>((resolve) => {
        canvas.toBlob(resolve, 'image/jpeg', 0.9);
      });

      if (!blob) {
        throw new Error('Unable to generate the uploaded video thumbnail.');
      }

      const thumbnailFile = new File([blob], `${file.name.replace(/\.[^/.]+$/, '')}-thumb.jpg`, {
        type: 'image/jpeg',
      });
      return thumbnailFile;
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  }, []);

  const handlePictureFileSelection = useCallback((file: File | null) => {
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setUploadFile(null);
      setPictureUploadMessage('Please choose an image file.');
      return;
    }

    setUploadFile(file);
    setPictureUploadMessage('');
    setUploadTitle((current) => current.trim() || file.name.replace(/\.[^/.]+$/, ''));
  }, [setPictureUploadMessage, setUploadFile, setUploadTitle]);

  const submitUpload = useCallback(async (
    fileToUpload: File | null,
    titleToUse = uploadTitle,
    typeToUse = uploadType,
    homepageCategory?: HomepageMediaCategory,
    setStatusMessage: (message: string) => void = setUploadMessage,
    pictureCategoryToUse?: PictureCategory,
    progressHandlers?: {
      setUploading: (uploading: boolean) => void;
      setProgress: (progress: number) => void;
    },
  ) => {
    if (!titleToUse.trim() || !fileToUpload) {
      setStatusMessage('Please provide a title and select a file.');
      return;
    }

    if (process.env.NEXT_PUBLIC_STATIC_EXPORT === '1') {
      setStatusMessage('Uploads are unavailable on the read-only GitHub Pages site.');
      return;
    }

    const isVideoFileToUpload = isVideoUpload(fileToUpload);
    setUploading(true);
    progressHandlers?.setUploading(true);
    const setProgress = progressHandlers?.setProgress ?? setUploadProgress;
    setProgress(0);
    setStatusMessage(isVideoFileToUpload ? 'Generating video thumbnail…' : typeToUse === 'image' ? 'Uploading picture…' : 'Preparing audio…');

    try {
      const formData = new FormData();
      formData.append('title', titleToUse.trim());
      formData.append('type', typeToUse);
      formData.append('file', fileToUpload as File);
      formData.append('source', 'talk-show');
      if (homepageCategory) formData.append('homepageCategory', homepageCategory);
      if (pictureCategoryToUse) formData.append('pictureCategory', pictureCategoryToUse);
      const generatedThumbnail = isVideoFileToUpload
        ? await generateVideoThumbnail(fileToUpload)
        : fileToUpload.type.startsWith('audio/')
          ? await extractAudioCoverArt(fileToUpload).then((cover) => cover ? new File([cover.blob], cover.name, { type: cover.blob.type }) : null)
          : null;
      if (generatedThumbnail) {
        formData.append('thumbnail', generatedThumbnail);
      }
      setStatusMessage(isVideoFileToUpload ? 'Uploading video…' : typeToUse === 'image' ? 'Uploading picture…' : 'Uploading audio…');

      const uploadUrl = typeof window !== 'undefined' ? `${window.location.origin}/api/dashboard/storage` : '/api/dashboard/storage';

      const response = await new Promise<{ ok: boolean; status: number; data: UploadResponsePayload; errorMessage?: string }>((resolve, reject) => {
        const request = new XMLHttpRequest();
        request.open('POST', uploadUrl);
        request.upload.onprogress = (event) => {
          if (event.lengthComputable) {
            const progress = clampUploadProgress((event.loaded / event.total) * 100);
            setProgress(progress);
            if (progress === 100) {
              setStatusMessage(isVideoFileToUpload ? 'Processing video…' : typeToUse === 'image' ? 'Saving picture…' : 'Saving audio…');
            }
          }
        };
        request.onload = () => {
          try {
            const payload = request.responseText ? (JSON.parse(request.responseText) as UploadResponsePayload) : {};
            resolve({ ok: request.status >= 200 && request.status < 300, status: request.status, data: payload });
          } catch {
            resolve({ ok: false, status: request.status, data: {}, errorMessage: 'Invalid server response' });
          }
        };
        request.onerror = () => reject(new Error('Unable to reach the upload server.'));
        request.onabort = () => reject(new Error('Upload cancelled.'));
        request.send(formData);
      });

      if (!response.ok) {
        throw new Error(response.data.error || response.data.message || response.errorMessage || `Upload failed with status ${response.status}`);
      }

      const newItem = response.data.item;
      if (!newItem) {
        throw new Error('Upload completed but no storage item was returned.');
      }
      setStorageItems((prev) => [newItem, ...prev]);
      invalidateClientCachedData('home:uploads');
      setUploadTitle('');
      setUploadFile(null);
      setProgress(100);
      setStatusMessage(formatUploadStatusMessage(response.data.uploadError || null));
    } catch (error) {
      setProgress(0);
      setStatusMessage(error instanceof Error ? error.message : 'Unable to save upload.');
    } finally {
      setUploading(false);
      progressHandlers?.setUploading(false);
    }
  }, [generateVideoThumbnail, setUploadFile, setUploadTitle, uploadTitle, uploadType]);

  const handleUpload = useCallback(async (e: React.FormEvent) => {
    e.preventDefault();
    if (editingStorageItemId) {
      const itemToUpdate = storageItems.find((item) => item.id === editingStorageItemId);
      if (!itemToUpdate) {
        setUploadMessage('Selected item could not be found.');
        return;
      }

      try {
        const response = await fetch(`/api/dashboard/storage/${editingStorageItemId}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ title: editingStorageTitle.trim() || itemToUpdate.title }),
        });
        const data = await response.json().catch(() => ({}));

        if (!response.ok) {
          throw new Error(data.error || 'Unable to update title');
        }

        setStorageItems((prev) => prev.map((item) => item.id === editingStorageItemId
          ? { ...item, title: editingStorageTitle.trim() || itemToUpdate.title }
          : item));
        setEditingStorageItemId(null);
        setEditingStorageTitle('');
        setUploadTitle('');
        setUploadFile(null);
        setUploadProgress(100);
        setUploadMessage('Updated title successfully.');
      } catch (error) {
        setUploadProgress(0);
        setUploadMessage(error instanceof Error ? error.message : 'Unable to update title.');
      }
      return;
    }

    await submitUpload(uploadFile, uploadTitle, uploadType, undefined, setUploadMessage);
  }, [
    submitUpload,
    uploadFile,
    editingStorageItemId,
    editingStorageTitle,
    storageItems,
    uploadTitle,
    uploadType,
    setEditingStorageItemId,
    setEditingStorageTitle,
    setUploadFile,
    setUploadTitle,
  ]);

  const handleDeleteStorageItem = useCallback(async (id: string) => {
    try {
      const response = await fetch(`/api/dashboard/storage/${id}`, { method: 'DELETE' });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(data.error || 'Unable to delete upload');
      }

      setStorageItems((prev) => prev.filter((item) => item.id !== id));
      invalidateClientCachedData('home:uploads');
      if (selectedPictureId === id) {
        setSelectedPictureId(null);
        setSelectedPictureTitle('');
      }
      if (selectedVideoId === id) {
        setSelectedVideoId(null);
        setSelectedVideoTitle('');
      }
      if (editingStorageItemId === id) {
        setEditingStorageItemId(null);
        setEditingStorageTitle('');
      }
      setStorageItemMessage(id, 'Upload removed.');
    } catch (error) {
      setStorageItemMessage(id, error instanceof Error ? error.message : 'Unable to delete upload.');
    }
  }, [
    editingStorageItemId,
    selectedPictureId,
    setEditingStorageItemId,
    setEditingStorageTitle,
    selectedVideoId,
    setSelectedPictureId,
    setSelectedPictureTitle,
    setSelectedVideoId,
    setSelectedVideoTitle,
    setStorageItemMessage,
  ]);

  const handleThumbnailChange = useCallback(async (item: StorageItem, file: File | undefined) => {
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setVideoUploadMessage('Thumbnail must be an image.');
      return;
    }

    setChangingThumbnailId(item.id);
    setVideoUploadMessage('Uploading thumbnail...');
    try {
      const formData = new FormData();
      formData.append('thumbnail', file);
      const response = await fetch(`/api/dashboard/storage/${encodeURIComponent(item.id)}`, {
        method: 'PUT',
        body: formData,
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Unable to update thumbnail.');

      setStorageItems((prev) => prev.map((current) => current.id === item.id
        ? { ...current, thumbnail_url: data.item?.thumbnail_url || null }
        : current));
      invalidateClientCachedData('home:uploads');
      setVideoUploadMessage('Thumbnail updated successfully.');
    } catch (error) {
      setVideoUploadMessage(error instanceof Error ? error.message : 'Unable to update thumbnail.');
    } finally {
      setChangingThumbnailId(null);
    }
  }, [setVideoUploadMessage]);

  const handleUpdateStorageItem = useCallback(async (id: string, title = editingStorageTitle) => {
    try {
      const nextTitle = title.trim();
      if (!nextTitle) {
        setStorageItemMessage(id, 'Title cannot be empty');
        return;
      }

      const response = await fetch(`/api/dashboard/storage/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: nextTitle }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(data.error || 'Unable to update upload');
      }

      setStorageItems((prev) =>
        prev.map((item) => (item.id === id ? { ...item, title: nextTitle } : item))
      );
      invalidateClientCachedData('home:uploads');
      setEditingStorageItemId(null);
      setEditingStorageTitle('');
      setStorageItemMessage(id, 'Upload updated successfully.');
    } catch (error) {
      setStorageItemMessage(id, error instanceof Error ? error.message : 'Unable to update upload.');
    }
  }, [
    editingStorageTitle,
    setEditingStorageItemId,
    setEditingStorageTitle,
    setStorageItemMessage,
    setStorageItems,
  ]);

  const handleLogout = useCallback(async () => {
    try {
      if (typeof window !== 'undefined') {
        window.localStorage.removeItem('nsu_user');
      }

      await fetch('/api/dashboard/logout', { method: 'POST' });
    } catch {
      // ignore logout endpoint failures and fall through to a refresh
    } finally {
      if (typeof window !== 'undefined') {
        window.location.href = '/dashboard';
      } else {
        router.push('/dashboard');
      }
    }
  }, [router]);
  return (
    <div
      className={`flex h-screen overflow-hidden ${
        isDarkMode ? 'bg-slate-950 text-white' : 'bg-slate-50 text-slate-900'
      } transition-colors duration-300`}
      >
      <aside
        className={`sticky top-0 flex h-screen w-64 flex-col justify-between border-r p-4 overflow-y-auto backdrop-blur-xl transition-all duration-300 ${
          isDarkMode ? 'border-slate-800/80 bg-slate-900/90 shadow-2xl shadow-black/40' : 'border-slate-200/80 bg-white/90 shadow-xl shadow-slate-200/50'
        }`}
        >
        <div>
          {/* Brand Logo Header */}
          <div className={`mb-6 flex items-center gap-3 border-b px-3 py-4 ${isDarkMode ? 'border-slate-800/80' : 'border-slate-200/80'}`}>
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-linear-to-br from-indigo-500 to-indigo-700 font-bold text-white shadow-lg shadow-indigo-600/30 ring-1 ring-indigo-400/30">
              N
            </div>
            <div>
              <h2 className={`text-base font-bold tracking-tight ${isDarkMode ? 'text-white' : 'text-slate-900'}`}>Noll Music</h2>
              <span className="inline-flex items-center gap-1 text-xs font-semibold text-indigo-400">
                <span className="h-1.5 w-1.5 rounded-full bg-indigo-500 animate-pulse" />
                Uganda
              </span>
            </div>
          </div>

          {/* Navigation Links */}
          <nav className="space-y-1.5">
            {navItems.map((item) => {
              const isActive = activePage === item.id;
              return (
                <button
                  key={item.id}
                  onClick={() => {
                    if (item.id !== activePage && (item.id === 'pictures' || item.id === 'videos')) {
                      setStorageItemsError('');
                      if (!dashboardDataCache?.storageItems.length) {
                        setStorageItemsLoading(true);
                      }
                    }
                    setActivePage(item.id);
                  }}
                  className={`flex w-full items-center gap-3 rounded-xl px-3.5 py-3 text-sm font-semibold transition-all ${
                    isActive
                      ? 'bg-linear-to-r from-indigo-600 to-indigo-700 text-white shadow-lg shadow-indigo-600/30 ring-1 ring-indigo-400/30'
                      : isDarkMode
                      ? 'text-slate-400 hover:bg-slate-800/60 hover:text-white'
                      : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  <span className={isActive ? 'text-white' : isDarkMode ? 'text-slate-400' : 'text-slate-500'}>
                    {item.icon}
                  </span>
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        {/* Footer Controls: Logout & Theme Toggle */}
        <div className={`space-y-3 border-t pt-4 ${isDarkMode ? 'border-slate-800/80' : 'border-slate-200/80'}`}>
          <button
            onClick={handleLogout}
            className={`flex w-full items-center gap-3 rounded-xl px-3.5 py-3 text-sm font-semibold transition-all border ${
              isDarkMode
                ? 'border-rose-500/20 bg-rose-500/5 text-rose-400 hover:bg-rose-500/15 hover:border-rose-500/30'
                : 'border-rose-200 bg-rose-50/50 text-rose-600 hover:bg-rose-100 hover:border-rose-300'
            }`}
          >
            <LogOut className="h-5 w-5" />
            <span>Log Out</span>
          </button>

          <div
            className={`flex items-center justify-between rounded-xl border p-3.5 transition-all ${
              isDarkMode ? 'border-slate-800/80 bg-slate-950/50 shadow-inner' : 'border-slate-200/80 bg-slate-100/70 shadow-inner'
            }`}
          >
            <div className="flex items-center gap-2.5">
              {isDarkMode ? (
                <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-500/10 border border-indigo-500/20 text-indigo-400">
                  <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M20.354 15.354A9 9 0 018.646 3.646 9.003 9.003 0 0012 21a9.003 9.003 0 008.354-5.646z" />
                  </svg>
                </div>
              ) : (
                <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-amber-500/10 border border-amber-500/20 text-amber-500">
                  <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 3v1m0 16v1m9-9h-1M4 12H3m15.364 6.364l-.707-.707M6.343 6.343l-.707-.707m12.728 0l-.707.707M6.343 17.657l-.707.707M16 12a4 4 0 11-8 0 4 4 0 018 0z" />
                  </svg>
                </div>
              )}
              <span className={`text-xs font-semibold ${isDarkMode ? 'text-slate-300' : 'text-slate-700'}`}>
                {isDarkMode ? 'Dark Mode' : 'Light Mode'}
              </span>
            </div>

            <button
              onClick={() => {
                const nextMode = !isDarkMode;
                setIsDarkMode(nextMode);
                window.localStorage.setItem('nsu-theme', nextMode ? 'dark' : 'light');
              }}
              className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors focus:outline-none ring-2 ring-indigo-500/20 ${
                isDarkMode ? 'bg-indigo-600' : 'bg-slate-300'
              }`}
            >
              <span
                className={`inline-block h-4 w-4 transform rounded-full bg-white shadow-md transition-transform ${
                  isDarkMode ? 'translate-x-6' : 'translate-x-1'
                }`}
              />
            </button>
          </div>
        </div>
      </aside>

      <main aria-label={`Dashboard for ${user.email}`} className="flex-1 overflow-y-auto p-8">
        <div className="mx-auto max-w-5xl">
          {activePage === 'dashboard' && (
            <div className="space-y-6">
              {/* Charts Section */}
              <div className={`rounded-2xl border p-6 backdrop-blur-xl transition-all duration-300 ${isDarkMode ? 'border-slate-800/80 bg-slate-900/85 shadow-xl shadow-black/30' : 'border-slate-200/80 bg-white/85 shadow-lg shadow-slate-200/50'}`}>
                <DashboardCharts
                  isDarkMode={isDarkMode}
                  artists={artists}
                  downloadRegions={downloadRegions}
                  totalAudios={totalUploads}
                  videosCount={storageItems.filter(isVideoStorageItem).length}
                  membersCount={members.length}
                />
              </div>
            </div>
          )}

          {activePage === 'members' && (
            <div className="space-y-6">
              {/* Page Header */}
              <div className={`rounded-2xl border p-6 backdrop-blur-xl transition-all duration-300 ${isDarkMode ? 'border-slate-800/80 bg-slate-900/85 shadow-xl shadow-black/30' : 'border-slate-200/80 bg-white/85 shadow-lg shadow-slate-200/50'}`}>
                <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <h2 className="text-xl font-bold tracking-tight">Members Management</h2>
                    <p className={`mt-1 text-sm ${isDarkMode ? 'text-slate-400' : 'text-slate-600'}`}>
                      View platform team members across Board Members, Artists, Dancers, and Regular Members.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setEditingMember(null);
                      setIsMemberModalOpen(true);
                    }}
                    className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4.5 py-2.5 text-sm font-semibold text-white shadow-lg shadow-indigo-600/30 transition hover:bg-indigo-500 active:scale-95"
                  >
                    <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 4v16m8-8H4" />
                    </svg>
                    Add New Member
                  </button>
                </div>
              </div>

              {memberMessage && (
                <div className="rounded-xl border border-emerald-500/20 bg-emerald-500/10 p-4 text-sm font-medium text-emerald-400">
                  {memberMessage}
                </div>
              )}

              {/* Category Filter Pills */}
              <div className="flex flex-wrap gap-2">
                {['All', 'Board Members', 'Artists', 'Dancers', 'Regular Members'].map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setMemberCategoryFilter(cat)}
                    className={`rounded-xl px-4 py-2 text-xs font-semibold transition-all shadow-sm ${
                      memberCategoryFilter === cat
                        ? 'bg-indigo-600 text-white shadow-indigo-600/30'
                        : isDarkMode
                        ? 'border border-slate-800 bg-slate-900/80 text-slate-400 hover:border-slate-700 hover:bg-slate-800 hover:text-white'
                        : 'border border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:bg-slate-100 hover:text-slate-900'
                    }`}
                  >
                    {cat}
                  </button>
                ))}
              </div>

              {/* Members Table */}
              <div className={`overflow-hidden rounded-2xl border backdrop-blur-xl transition-all duration-300 ${isDarkMode ? 'border-slate-800/80 bg-slate-900/85 shadow-xl shadow-black/30' : 'border-slate-200/80 bg-white/85 shadow-lg shadow-slate-200/50'}`}>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead className={`border-b text-xs font-bold uppercase tracking-wider ${isDarkMode ? 'border-slate-800/80 bg-slate-950/40 text-slate-400' : 'border-slate-200 bg-slate-50/70 text-slate-500'}`}>
                      <tr>
                        <th className="px-6 py-4">Name</th>
                        <th className="px-6 py-4">Email</th>
                        <th className="px-6 py-4">Contact</th>
                        <th className="px-6 py-4">Category</th>
                        <th className="px-6 py-4">Status</th>
                        <th className="px-6 py-4 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className={`divide-y ${isDarkMode ? 'divide-slate-800/80' : 'divide-slate-200/80'}`}>
                      {filteredMembers.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="px-6 py-16 text-center">
                            <div className="flex flex-col items-center justify-center">
                              <div className={`mb-3 flex h-12 w-12 items-center justify-center rounded-full border ${isDarkMode ? 'border-slate-800 bg-slate-800/50 text-slate-500' : 'border-slate-200 bg-slate-100 text-slate-400'}`}>
                                <svg className="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
                                  <path strokeLinecap="round" strokeLinejoin="round" d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0zm6 3a2 2 0 11-4 0 2 2 0 014 0zM7 10a2 2 0 11-4 0 2 2 0 014 0z" />
                                </svg>
                              </div>
                              <p className={`text-sm font-medium ${isDarkMode ? 'text-slate-400' : 'text-slate-600'}`}>No members found in this category</p>
                              <p className="mt-1 text-xs text-slate-500">Try selecting a different filter or add a new member.</p>
                            </div>
                          </td>
                        </tr>
                      ) : (
                        filteredMembers.map((member) => (
                          <tr
                            key={member.id}
                            onClick={() => handleOpenEditMember(member)}
                            className={`cursor-pointer transition-colors duration-150 ${isDarkMode ? 'hover:bg-slate-800/40' : 'hover:bg-slate-50/80'}`}
                          >
                            <td className={`px-6 py-4 font-medium ${isDarkMode ? 'text-slate-200' : 'text-slate-800'}`}>
                              <div className="flex items-center gap-3">
                                {member.profilePic ? (
                                  <Image src={member.profilePic} alt={member.name} width={36} height={36} unoptimized className="h-9 w-9 rounded-full object-cover shadow-sm border border-slate-700/50" />
                                ) : (
                                  <div className="flex h-9 w-9 items-center justify-center rounded-full bg-indigo-600/20 border border-indigo-500/30 text-xs font-bold text-indigo-400 shadow-sm">
                                    {member.name.charAt(0)}
                                  </div>
                                )}
                                <span className="font-semibold">{member.name}</span>
                              </div>
                            </td>
                            <td className={`px-6 py-4 text-xs font-mono ${isDarkMode ? 'text-slate-300' : 'text-slate-600'}`}>{member.email}</td>
                            <td className={`px-6 py-4 text-xs ${isDarkMode ? 'text-slate-300' : 'text-slate-600'}`}>{member.contact || 'N/A'}</td>
                            <td className="px-6 py-4">
                              <span className="inline-flex items-center rounded-md border border-indigo-500/20 bg-indigo-500/10 px-2.5 py-0.5 text-xs font-semibold text-indigo-400">
                                {member.category}
                              </span>
                            </td>
                            <td className="px-6 py-4">
                              <span className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold shadow-sm ${getMemberStatusStyle(member.status).pillClass}`}>
                                <span className={`h-1.5 w-1.5 rounded-full ${getMemberStatusStyle(member.status).dotClass}`}></span>
                                {member.status}
                              </span>
                            </td>
                            <td className="px-6 py-4 text-right" onClick={(e) => e.stopPropagation()}>
                              <button
                                type="button"
                                onClick={() => handleDeleteMember(member.id)}
                                className="rounded-lg border border-rose-500/20 bg-rose-500/5 px-2.5 py-1 text-xs font-semibold text-rose-400 transition hover:bg-rose-500/15 hover:border-rose-500/30 active:scale-95"
                              >
                                Remove
                              </button>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

            </div>
          )}

          {activePage === 'artists' && (
            <div className="space-y-6">
              {/* Fixed Position Top Panel */}
              <div className="sticky top-0 z-20 space-y-4 pb-2 pt-1">
                <div className={`flex flex-col gap-4 rounded-2xl border p-6 backdrop-blur-xl sm:flex-row sm:items-center sm:justify-between transition-all duration-300 ${isDarkMode ? 'border-slate-800/80 bg-slate-900/85 shadow-2xl shadow-black/40' : 'border-slate-200/80 bg-white/85 shadow-xl shadow-slate-200/50'}`}>
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="flex h-2 w-2 rounded-full bg-indigo-500 animate-pulse"></span>
                      <h2 className="text-xl font-bold tracking-tight">Noll Artists</h2>
                    </div>
                    <p className={`mt-1 text-sm ${isDarkMode ? 'text-slate-400' : 'text-slate-600'}`}>Manage your custom artists and add new profiles.</p>
                  </div>
                  <button
                    onClick={() => setIsModalOpen(true)}
                    className="group relative inline-flex shrink-0 items-center justify-center gap-2 overflow-hidden rounded-xl bg-linear-to-r from-indigo-600 to-violet-600 px-5 py-3 text-sm font-semibold text-white shadow-lg shadow-indigo-600/30 transition-all duration-300 hover:from-indigo-500 hover:to-violet-500 hover:shadow-indigo-600/50 active:scale-[0.98]"
                  >
                    <span className="absolute inset-0 bg-white/20 opacity-0 transition-opacity group-hover:opacity-100"></span>
                    <svg className="h-4 w-4 transition-transform duration-300 group-hover:rotate-90" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M12 4v16m8-8H4"/>
                    </svg>
                    <span>Add New Artist</span>
                  </button>
                </div>

                {artistMessage && (
                  <div className={`flex items-center gap-2 rounded-xl border p-4 text-sm animate-fadeIn ${isDarkMode ? 'border-emerald-500/20 bg-emerald-500/10 text-emerald-400' : 'border-emerald-500/20 bg-emerald-50 text-emerald-700'}`}>
                    <svg className="h-4 w-4 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M5 13l4 4L19 7"/></svg>
                    <span>{artistMessage}</span>
                  </div>
                )}
              </div>

              <div className={`overflow-hidden rounded-2xl border backdrop-blur-xl transition-all duration-300 ${isDarkMode ? 'border-slate-800/80 bg-slate-900/60 shadow-2xl shadow-black/40' : 'border-slate-200/80 bg-white/80 shadow-xl shadow-slate-200/50'}`}>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm border-collapse">
                    <thead className={`border-b text-xs font-semibold uppercase tracking-wider ${isDarkMode ? 'border-slate-800/80 bg-slate-950/60 text-slate-400' : 'border-slate-200/80 bg-slate-50/80 text-slate-500'}`}>
                      <tr>
                        <th className="px-6 py-4">Artist Name</th>
                        <th className="px-6 py-4">Genre</th>
                        <th className="px-6 py-4">Tracks</th>
                        <th className="px-6 py-4">Status</th>
                        <th className="px-6 py-4 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className={`divide-y ${isDarkMode ? 'divide-slate-800/60' : 'divide-slate-200/60'}`}>
                      {artists.length === 0 ? (
                        <tr>
                          <td colSpan={5} className="px-6 py-16 text-center text-slate-500">
                            <div className="flex flex-col items-center justify-center gap-3">
                              <div className={`flex h-12 w-12 items-center justify-center rounded-2xl border ${isDarkMode ? 'border-slate-800 bg-slate-950/50 text-slate-500' : 'border-slate-200 bg-slate-100 text-slate-400'}`}>
                                <svg className="h-6 w-6" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.5" d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0zm6 3a2 2 0 11-4 0 2 2 0 014 0zM7 10a2 2 0 11-4 0 2 2 0 014 0z"/></svg>
                              </div>
                              <div>
                                <p className="text-sm font-semibold text-slate-300">No artists added yet</p>
                                <p className={`text-xs mt-0.5 ${isDarkMode ? 'text-slate-500' : 'text-slate-400'}`}>Click &quot;Add New Artist&quot; above to create your custom artist profile.</p>
                              </div>
                            </div>
                          </td>
                        </tr>
                      ) : (
                        artists.map((artist) => {
                          const statusStyle = getArtistStatusStyle(artist.status);
                          return (
                          <tr
                            key={artist.id}
                            onClick={() => router.push(`/dashboard/artist?id=${encodeURIComponent(artist.id)}`)}
                            className={`group cursor-pointer transition-all duration-200 ${isDarkMode ? 'hover:bg-slate-800/50' : 'hover:bg-slate-50/80'}`}
                          >
                            <td className="px-6 py-4 font-medium">
                              <div className="flex items-center gap-3.5">
                                {artist.profileUrl ? (
                                  <Image src={artist.profileUrl} alt="" width={40} height={40} unoptimized className="h-10 w-10 rounded-xl object-cover ring-2 ring-indigo-500/20 transition group-hover:ring-indigo-500/40" />
                                ) : (
                                  <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-linear-to-br from-indigo-500/20 to-violet-500/20 text-xs font-bold text-indigo-400 ring-2 ring-indigo-500/20 transition group-hover:ring-indigo-500/40">
                                    {artist.name.charAt(0)}
                                  </div>
                                )}
                                <span className="font-semibold tracking-tight">{artist.name}</span>
                              </div>
                            </td>
                            <td className={`px-6 py-4 font-medium ${isDarkMode ? 'text-slate-300' : 'text-slate-700'}`}>
                              <span className={`inline-flex items-center rounded-lg px-2.5 py-1 text-xs font-medium border ${isDarkMode ? 'border-slate-800 bg-slate-950/40 text-slate-300' : 'border-slate-200 bg-slate-100/60 text-slate-700'}`}>
                                {artist.genre}
                              </span>
                            </td>
                            <td className={`px-6 py-4 font-medium ${isDarkMode ? 'text-slate-300' : 'text-slate-700'}`}>
                              <span className="inline-flex items-center gap-1.5">
                                <svg className={`h-3.5 w-3.5 ${isDarkMode ? 'text-slate-500' : 'text-slate-400'}`} fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M9 19V6l12-3v13M9 19c0 1.105-1.343 2-3 2s-3-.895-3-2 1.343-2 3-2 3 .895 3 2zm12-3c0 1.105-1.343 2-3 2s-3-.895-3-2 1.343-2 3-2 3 .895 3 2zM9 10l12-3"/></svg>
                                {artist.tracksCount} tracks
                              </span>
                            </td>
                            <td className="px-6 py-4">
                              <span className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold shadow-sm ${statusStyle.pillClass}`}>
                                <span className={`h-1.5 w-1.5 rounded-full ${statusStyle.dotClass}`}></span>
                                {artist.status}
                              </span>
                            </td>
                            <td className="px-6 py-4 text-right" onClick={(e) => e.stopPropagation()}>
                              <button
                                onClick={() => handleDeleteArtist(artist.id)}
                                className={`inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-semibold transition-all duration-200 ${
                                  isDarkMode
                                    ? 'text-rose-400 hover:bg-rose-500/10 hover:text-rose-300'
                                    : 'text-rose-600 hover:bg-rose-50 hover:text-rose-700'
                                }`}
                              >
                                <svg className="h-3.5 w-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"/></svg>
                                Delete
                              </button>
                            </td>
                          </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {activePage === 'pictures' && (
            <div className="space-y-6">
              <div className="grid gap-6 lg:grid-cols-[minmax(0,1.6fr)_minmax(250px,0.8fr)]">
                <section className={`flex flex-col rounded-2xl border p-6 ${isDarkMode ? 'border-slate-800/80 bg-slate-900/85' : 'border-slate-200 bg-white/85'}`}>
                <form
                  className="mt-5 flex flex-1 flex-col"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void submitUpload(
                      uploadFile,
                      uploadTitle.trim() || uploadFile?.name.replace(/\.[^/.]+$/, '') || '',
                      'image',
                      undefined,
                      setPictureUploadMessage,
                      pictureCategory,
                      { setUploading: setPictureUploading, setProgress: setPictureUploadProgress },
                    );
                  }}
                >
                  <label
                    htmlFor="picture-upload-input"
                    onDragOver={(event) => {
                      event.preventDefault();
                      setIsPictureDragOver(true);
                    }}
                    onDragLeave={() => setIsPictureDragOver(false)}
                    onDrop={(event) => {
                      event.preventDefault();
                      setIsPictureDragOver(false);
                      handlePictureFileSelection(event.dataTransfer.files[0] || null);
                    }}
                    className={`group relative flex min-h-48 flex-1 cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed p-6 text-center transition ${
                      isPictureDragOver
                        ? 'border-indigo-500 bg-indigo-500/10'
                        : isDarkMode
                          ? 'border-slate-700 bg-slate-950/40 hover:border-indigo-500 hover:bg-slate-900/60'
                          : 'border-slate-300 bg-slate-50 hover:border-indigo-500 hover:bg-indigo-50/50'
                    }`}
                  >
                    <input
                      id="picture-upload-input"
                      type="file"
                      accept="image/*"
                      aria-label="Choose a picture to upload"
                      onChange={(event) => {
                        handlePictureFileSelection(event.currentTarget.files?.[0] || null);
                        event.currentTarget.value = '';
                      }}
                      className="sr-only"
                    />
                    <ImageIcon className={`mb-2 h-8 w-8 ${isDarkMode ? 'text-indigo-400' : 'text-indigo-600'}`} aria-hidden="true" />
                    <span className={`text-sm font-semibold ${isDarkMode ? 'text-slate-200' : 'text-slate-800'}`}>
                      Drag &amp; drop photo/picture files here or click to choose a file to upload to storage
                    </span>
                    <span className="mt-1 text-xs text-slate-500">Image files only</span>
                    {uploadFile?.type.startsWith('image/') && (
                      <span className={`mt-3 max-w-full truncate rounded-lg px-3 py-1 text-xs font-medium ${
                        isDarkMode ? 'bg-indigo-500/10 text-indigo-300' : 'bg-indigo-50 text-indigo-700'
                      }`}>
                        Selected: {uploadFile.name}
                      </span>
                    )}
                  </label>

                  <div className="mt-auto grid gap-3 pt-3 sm:grid-cols-[minmax(0,1fr)_minmax(130px,auto)_auto]">
                    <input
                      type="text"
                      value={uploadTitle}
                      onChange={(event) => setUploadTitle(event.target.value)}
                      placeholder="Image title"
                      aria-label="Image title"
                      className={`rounded-xl border px-4 py-2.5 text-sm outline-none focus:border-indigo-500 ${
                        isDarkMode ? 'border-slate-800 bg-slate-950 text-white' : 'border-slate-200 bg-white text-slate-900'
                      }`}
                    />
                    <DashboardSelect
                      isDarkMode={isDarkMode}
                      wrapperClassName="w-full"
                      value={pictureCategory}
                      onChange={(event) => setPictureCategory(event.target.value === 'artwork' ? 'artwork' : 'pictures')}
                      aria-label="Image category"
                    >
                      <option value="pictures">Pictures</option>
                      <option value="artwork">Artwork</option>
                    </DashboardSelect>
                    <button
                      type="submit"
                      disabled={uploading || !uploadFile}
                      className="rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {pictureUploading ? 'Uploading…' : 'Upload image'}
                    </button>
                  </div>
                </form>

                {(pictureUploading || pictureUploadProgress > 0) && (
                  <div className={`mt-4 rounded-xl border p-3 ${
                    isDarkMode ? 'border-emerald-500/20 bg-emerald-500/5' : 'border-emerald-200 bg-emerald-50/70'
                  }`}>
                    <div className="mb-2 flex items-center justify-between text-xs font-medium">
                      <span className={isDarkMode ? 'text-emerald-200' : 'text-emerald-800'}>
                        {pictureUploading
                          ? pictureUploadProgress >= 100 ? 'Saving picture…' : 'Uploading picture…'
                          : 'Picture upload complete'}
                      </span>
                      <span className={`font-bold ${isDarkMode ? 'text-emerald-300' : 'text-emerald-700'}`}>
                        {pictureUploadProgress}%
                      </span>
                    </div>
                    <div
                      className={`h-2 overflow-hidden rounded-full ${isDarkMode ? 'bg-slate-800' : 'bg-emerald-100'}`}
                      role="progressbar"
                      aria-label="Picture upload progress"
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={pictureUploadProgress}
                    >
                      <div
                        className="h-full rounded-full bg-emerald-500 transition-all duration-200"
                        style={{ width: `${pictureUploadProgress}%` }}
                      />
                    </div>
                  </div>
                )}
                {pictureUploadMessage && (
                  <p className={`mt-3 text-sm ${
                    pictureUploadMessage.includes('Unable') || pictureUploadMessage.includes('Error')
                      ? 'text-rose-400'
                      : pictureUploadMessage.includes('locally because')
                        ? 'text-amber-400'
                        : 'text-emerald-500'
                  }`} role="status">
                    {pictureUploadMessage}
                  </p>
                )}
                </section>

                <aside className={`flex h-full flex-col rounded-2xl border p-4 ${isDarkMode ? 'border-slate-800/80 bg-slate-900/85' : 'border-slate-200 bg-white/85'}`}>
                    <h3 className="mb-3 text-base font-bold">Edit selected picture</h3>
                    {selectedPicture ? (
                      <>
                    <div className="relative mb-3 aspect-[3/2] overflow-hidden rounded-lg bg-slate-950">
                      <Image
                        src={selectedPicture.file_url}
                        alt={selectedPicture.title}
                        fill
                        unoptimized
                        sizes="(max-width: 1024px) 100vw, 480px"
                        className="object-contain"
                      />
                    </div>
                    <label
                      htmlFor="selected-picture-title"
                      className={`mb-1.5 block text-xs font-semibold uppercase tracking-wide ${isDarkMode ? 'text-slate-400' : 'text-slate-600'}`}
                    >
                      Picture title
                    </label>
                    <input
                      id="selected-picture-title"
                      type="text"
                      value={selectedPictureTitle}
                      onChange={(event) => setSelectedPictureTitle(event.target.value)}
                      className={`w-full rounded-lg border px-3 py-2.5 text-sm outline-none focus:border-indigo-500 ${
                        isDarkMode ? 'border-slate-700 bg-slate-900 text-white' : 'border-slate-200 bg-white text-slate-900'
                      }`}
                    />
                    <p className="mt-2 text-xs text-slate-500">
                      {selectedPicture.created_at ? new Date(selectedPicture.created_at).toLocaleDateString() : 'Uploaded image'}
                    </p>
                    <div className="mt-4 flex gap-2">
                      <button
                        type="button"
                        onClick={() => void handleUpdateStorageItem(selectedPicture.id, selectedPictureTitle)}
                        className="flex-1 rounded-lg bg-emerald-600 px-3 py-2 text-sm font-semibold text-white transition hover:bg-emerald-500"
                      >
                        Save
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteStorageItem(selectedPicture.id)}
                        className="flex-1 rounded-lg border border-rose-500/30 px-3 py-2 text-sm font-semibold text-rose-400 transition hover:bg-rose-500/10"
                      >
                        Delete
                      </button>
                    </div>
                      </>
                    ) : (
                      <div className={`flex min-h-48 flex-col items-center justify-center rounded-xl border border-dashed p-6 text-center ${
                        isDarkMode ? 'border-slate-700 bg-slate-950/40 text-slate-400' : 'border-slate-300 bg-slate-50 text-slate-500'
                      }`}>
                        <ImageIcon className="mb-3 h-8 w-8 text-indigo-400" aria-hidden="true" />
                        <p className="text-sm font-medium">Select a picture to edit</p>
                        <p className="mt-1 text-xs">Choose an image from the gallery below.</p>
                      </div>
                    )}
                  </aside>
              </div>

              <section className={`rounded-2xl border p-6 ${isDarkMode ? 'border-slate-800/80 bg-slate-900/85' : 'border-slate-200 bg-white/85'}`}>
                <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <h3 className="text-lg font-bold">Uploaded images</h3>
                    <p className={`mt-1 text-sm ${isDarkMode ? 'text-slate-400' : 'text-slate-600'}`}>
                      Select an image to view or edit its details.
                    </p>
                  </div>
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                    <label className="sr-only" htmlFor="picture-library-category">Filter images by category</label>
                    <DashboardSelect
                      isDarkMode={isDarkMode}
                      wrapperClassName="sm:w-40"
                      id="picture-library-category"
                      value={pictureLibraryCategory}
                      onChange={(event) => {
                        const category = event.target.value;
                        setPictureLibraryCategory(category === 'all' || category === 'artwork' ? category : 'pictures');
                        setSelectedPictureId(null);
                        setSelectedPictureTitle('');
                      }}
                    >
                      <option value="all">All</option>
                      <option value="pictures">Pictures</option>
                      <option value="artwork">Artwork</option>
                    </DashboardSelect>
                    <label className="relative block sm:w-64">
                      <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" aria-hidden="true" />
                      <input
                        type="search"
                        value={pictureSearchTerm}
                        onChange={(event) => setPictureSearchTerm(event.target.value)}
                        placeholder="Search uploaded images"
                        aria-label="Search uploaded images"
                        className={`w-full rounded-lg border py-2 pl-9 pr-3 text-sm outline-none focus:border-indigo-500 ${
                          isDarkMode ? 'border-slate-700 bg-slate-950 text-white' : 'border-slate-200 bg-white text-slate-900'
                        }`}
                      />
                    </label>
                    <span className="whitespace-nowrap rounded-full bg-indigo-500/10 px-3 py-1.5 text-xs font-semibold text-indigo-400">
                      Uploaded count: {pictureCategoryItems.length}
                    </span>
                  </div>
                </div>

                {storageItemsLoading ? (
                  <p className={`rounded-xl border border-dashed p-8 text-center text-sm ${isDarkMode ? 'border-slate-800 text-slate-500' : 'border-slate-300 text-slate-500'}`}>
                    Loading images…
                  </p>
                ) : storageItemsError && storageItems.length === 0 ? (
                  <p className="rounded-xl border border-dashed border-rose-500/30 p-8 text-center text-sm text-rose-400">
                    Unable to load images: {storageItemsError}
                  </p>
                ) : pictureItems.length === 0 ? (
                  <p className={`rounded-xl border border-dashed p-8 text-center text-sm ${isDarkMode ? 'border-slate-800 text-slate-500' : 'border-slate-300 text-slate-500'}`}>
                    No images uploaded yet.
                  </p>
                ) : pictureCategoryItems.length === 0 ? (
                  <p className={`rounded-xl border border-dashed p-8 text-center text-sm ${isDarkMode ? 'border-slate-800 text-slate-500' : 'border-slate-300 text-slate-500'}`}>
                    No {pictureLibraryCategory === 'pictures' ? 'pictures' : 'artwork'} uploaded yet.
                  </p>
                ) : filteredPictureItems.length === 0 ? (
                  <p className={`rounded-xl border border-dashed p-8 text-center text-sm ${isDarkMode ? 'border-slate-800 text-slate-500' : 'border-slate-300 text-slate-500'}`}>
                    No uploaded images match your search.
                  </p>
                ) : (
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
                      {filteredPictureItems.map((item) => {
                        const isSelected = selectedPicture?.id === item.id;
                        return (
                          <button
                            key={item.id}
                            type="button"
                            onClick={() => {
                              setSelectedPictureId(item.id);
                              setSelectedPictureTitle(item.title);
                              setPictureUploadMessage('');
                            }}
                            aria-pressed={isSelected}
                            aria-label={`Edit picture: ${item.title}`}
                            className={`group overflow-hidden rounded-xl border text-left transition ${
                              isSelected
                                ? 'border-indigo-500 ring-2 ring-indigo-500/30'
                                : isDarkMode
                                  ? 'border-slate-800 bg-slate-950/50 hover:border-slate-600'
                                  : 'border-slate-200 bg-white hover:border-slate-400'
                            }`}
                          >
                            <div className="relative aspect-square bg-slate-950">
                              <Image
                                src={item.file_url}
                                alt={item.title}
                                fill
                                unoptimized
                                sizes="(max-width: 640px) 50vw, (max-width: 1280px) 33vw, 25vw"
                                className="object-cover transition-transform duration-200 group-hover:scale-105"
                              />
                            </div>
                            <div className="truncate px-3 py-2 text-sm font-medium" title={item.title}>
                              {item.title}
                            </div>
                          </button>
                        );
                      })}
                  </div>
                )}
              </section>
            </div>
          )}

          {activePage === 'videos' && (
            <div className="space-y-6">
              <div className="grid gap-6 lg:grid-cols-[minmax(0,1.6fr)_minmax(250px,0.8fr)]">
              <section className={`flex flex-col rounded-2xl border p-6 backdrop-blur-xl transition-all duration-300 ${isDarkMode ? 'border-slate-800/80 bg-slate-900/85 shadow-xl shadow-black/30' : 'border-slate-200/80 bg-white/85 shadow-lg shadow-slate-200/50'}`}>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (uploadFile) {
                      const mediaType = isVideoUpload(uploadFile) ? 'video' : 'music';
                      void submitUpload(
                        uploadFile,
                        uploadTitle.trim() || uploadFile.name.replace(/\.[^/.]+$/, ""),
                        mediaType,
                        selectedVideoCategory,
                        setVideoUploadMessage,
                        undefined,
                        { setUploading: setVideoUploading, setProgress: setVideoUploadProgress },
                      );
                    }
                  }}
                  className="mt-5 flex flex-1 flex-col"
                >
                  <label className="mb-4 block max-w-sm">
                    <span className={`mb-1.5 block text-sm font-medium ${isDarkMode ? 'text-slate-300' : 'text-slate-700'}`}>
                      Homepage tab
                    </span>
                    <DashboardSelect
                      isDarkMode={isDarkMode}
                      wrapperClassName="w-full"
                      value={selectedVideoCategory}
                      onChange={(event) => {
                        const category = event.currentTarget.value;
                        if (category === 'official-videos' || category === 'hot-comedies') {
                          setSelectedVideoCategory(category);
                        }
                      }}
                    >
                      <option value="official-videos">Official Videos</option>
                      <option value="hot-comedies">Hot Comedies</option>
                    </DashboardSelect>
                  </label>

                  {/* Drag and Drop Area */}
                  <div
                    onDragOver={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                    }}
                    onDragEnter={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                    }}
                    onDragLeave={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      e.stopPropagation();

                      const droppedFiles = e.dataTransfer.files;
                      if (droppedFiles && droppedFiles.length > 0) {
                        const droppedFile = droppedFiles[0];
                        const derivedTitle = uploadTitle.trim() || droppedFile.name.replace(/\.[^/.]+$/, "");

                        if (!uploadTitle.trim()) {
                          setUploadTitle(derivedTitle);
                        }
                        setUploadFile(droppedFile);
                      }
                    }}
                    className={`group relative flex min-h-48 flex-1 flex-col items-center justify-center rounded-xl border-2 border-dashed p-8 text-center transition-all duration-300 ${
                      isDarkMode
                        ? 'border-slate-700/80 bg-slate-950/40 hover:border-indigo-500 hover:bg-slate-900/60'
                        : 'border-slate-300 bg-slate-50/50 hover:border-indigo-500 hover:bg-indigo-50/30'
                    }`}
                  >
                    <div className="absolute inset-0 bg-indigo-500/2 opacity-0 group-hover:opacity-100 transition-opacity rounded-xl pointer-events-none" />
                    <div className="flex flex-col items-center text-center z-10">
                      <div className={`mb-3 flex h-12 w-12 items-center justify-center rounded-full transition-transform duration-300 group-hover:scale-110 ${
                        isDarkMode ? 'bg-indigo-500/10 text-indigo-400 border border-indigo-500/20' : 'bg-indigo-50 text-indigo-600 border border-indigo-100'
                      }`}>
                        <svg className="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
                          <path strokeLinecap="round" strokeLinejoin="round" d="M7 16a4 4 0 01-.88-7.903A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M15 13l-3-3m0 0l-3 3m3-3v12" />
                        </svg>
                      </div>
                      <p className={`text-sm font-medium ${isDarkMode ? 'text-slate-300' : 'text-slate-700'}`}>
                        Drag & drop video or audio files here
                      </p>
                      <p className="mt-1 text-xs text-slate-500">Supports MP4, MOV, MP3, WAV and more</p>

                      <label className="mt-4 inline-flex cursor-pointer items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white shadow-md shadow-indigo-600/25 transition-all duration-200 hover:bg-indigo-500 hover:shadow-indigo-500/40 active:scale-95">
                        <input
                          type="file"
                          accept="video/*,audio/*"
                          onChange={(ev) => {
                            const selectedFile = ev.target.files?.[0] || null;
                            if (selectedFile) {
                              setUploadFile(selectedFile);
                              if (!uploadTitle.trim()) {
                                setUploadTitle(selectedFile.name.replace(/\.[^/.]+$/, ""));
                              }
                            }
                          }}
                          className="hidden"
                        />
                        Browse Files
                      </label>

                      {uploadFile ? (
                        <div className={`mt-3 inline-flex items-center gap-2 rounded-lg px-3 py-1 text-xs font-medium border ${
                          isDarkMode ? 'border-indigo-500/30 bg-indigo-500/10 text-indigo-300' : 'border-indigo-200 bg-indigo-50 text-indigo-700'
                        }`}>
                          <span className="truncate max-w-50">Selected: {uploadFile.name}</span>
                        </div>
                      ) : null}
                    </div>
                  </div>

                  {/* Input & Submit Row */}
                  <div className="mt-auto grid grid-cols-1 gap-3 pt-4 sm:grid-cols-3">
                    <input
                      type="text"
                      placeholder="Enter media title..."
                      value={uploadTitle}
                      onChange={(e) => setUploadTitle(e.target.value)}
                      className={`col-span-2 rounded-xl border px-4 py-2.5 text-sm outline-none transition-all duration-200 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 ${
                        isDarkMode ? 'border-slate-800 bg-slate-950 text-white placeholder-slate-600' : 'border-slate-200 bg-white text-slate-900 placeholder-slate-400'
                      }`}
                    />
                    <button
                      type="submit"
                      disabled={uploading || !uploadFile}
                      className="rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white shadow-lg shadow-indigo-600/25 transition-all duration-200 hover:bg-indigo-500 hover:shadow-indigo-500/40 active:scale-95 disabled:opacity-50 disabled:pointer-events-none"
                    >
                      {videoUploading ? 'Uploading…' : 'Upload media'}
                    </button>
                  </div>

                  {/* Progress Bar */}
                  {(videoUploading || videoUploadProgress > 0) && (
                    <div className="mt-4 rounded-xl border p-4 bg-slate-950/20 border-slate-800/50">
                      <div className="mb-2 flex items-center justify-between text-xs font-medium text-slate-400">
                        <span className="flex items-center gap-2">
                          <span className="h-1.5 w-1.5 rounded-full bg-indigo-500 animate-pulse" />
                          {videoUploading
                            ? videoUploadMessage || 'Preparing media…'
                            : 'Upload complete'}
                        </span>
                        <span className="font-bold text-indigo-400">{videoUploadProgress}%</span>
                      </div>
                      <div
                        className={`h-2.5 overflow-hidden rounded-full p-0.5 ${isDarkMode ? 'bg-slate-900 border border-slate-800' : 'bg-slate-200'}`}
                        role="progressbar"
                        aria-label="Video upload progress"
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-valuenow={videoUploadProgress}
                      >
                        <div
                          className="h-full rounded-full bg-linear-to-r from-indigo-600 to-indigo-400 transition-all duration-300 shadow-sm shadow-indigo-500/50"
                          style={{ width: `${videoUploadProgress}%` }}
                        />
                      </div>
                    </div>
                  )}

                  {/* Upload Status Message */}
                  {videoUploadMessage && (
                    <div className={`mt-3 rounded-xl border p-3 text-sm flex items-center gap-2 ${
                      videoUploadMessage.includes('Unable') || videoUploadMessage.includes('Error')
                        ? 'border-rose-500/30 bg-rose-500/10 text-rose-400'
                        : videoUploadMessage.includes('locally because')
                          ? 'border-amber-500/30 bg-amber-500/10 text-amber-400'
                          : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-400'
                    }`}>
                      <span>{videoUploadMessage}</span>
                    </div>
                  )}
                </form>

              </section>

              <aside className={`flex h-full flex-col rounded-2xl border p-4 ${isDarkMode ? 'border-slate-800/80 bg-slate-900/85' : 'border-slate-200 bg-white/85'}`}>
                <h3 className="mb-3 text-base font-bold">Edit selected media</h3>
                {selectedVideo ? (
                  <>
                    <div className="relative mb-3 aspect-video overflow-hidden rounded-lg bg-slate-950">
                      {selectedVideoThumbnail ? (
                        <Image
                          src={selectedVideoThumbnail}
                          alt={selectedVideo.title}
                          fill
                          unoptimized
                          sizes="(max-width: 1024px) 100vw, 480px"
                          className="object-contain"
                        />
                      ) : (
                        <div className="flex h-full items-center justify-center text-indigo-400" aria-hidden="true">
                          <Video className="h-10 w-10" />
                        </div>
                      )}
                    </div>
                    <label className={`mb-3 inline-flex w-fit cursor-pointer items-center rounded-lg border px-3 py-1.5 text-xs font-semibold ${
                      isDarkMode ? 'border-slate-700 text-slate-300 hover:bg-slate-800' : 'border-slate-200 text-slate-700 hover:bg-slate-100'
                    }`}>
                      {changingThumbnailId === selectedVideo.id ? 'Updating thumbnail…' : 'Change thumbnail'}
                      <input
                        type="file"
                        accept="image/*"
                        className="hidden"
                        disabled={changingThumbnailId !== null}
                        onChange={(event) => {
                          void handleThumbnailChange(selectedVideo, event.target.files?.[0]);
                          event.target.value = '';
                        }}
                      />
                    </label>
                    <div className="mb-3 flex flex-wrap gap-2">
                      <span className="rounded-md border border-indigo-500/20 bg-indigo-500/10 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-indigo-400">
                        {selectedVideo.type}
                      </span>
                      <span className="rounded-md border border-rose-500/20 bg-rose-500/10 px-2 py-0.5 text-[10px] font-bold text-rose-400">
                        {getStorageHomepageCategory(selectedVideo) === 'official-videos' ? 'Official Videos' : 'Hot Comedies'}
                      </span>
                    </div>
                    <label
                      htmlFor="selected-video-title"
                      className={`mb-1.5 block text-xs font-semibold uppercase tracking-wide ${isDarkMode ? 'text-slate-400' : 'text-slate-600'}`}
                    >
                      Media title
                    </label>
                    <input
                      id="selected-video-title"
                      type="text"
                      value={selectedVideoTitle}
                      onChange={(event) => setSelectedVideoTitle(event.target.value)}
                      className={`w-full rounded-lg border px-3 py-2.5 text-sm outline-none focus:border-indigo-500 ${
                        isDarkMode ? 'border-slate-700 bg-slate-900 text-white' : 'border-slate-200 bg-white text-slate-900'
                      }`}
                    />
                    <p className="mt-2 break-all text-xs text-slate-500">{selectedVideo.file_url}</p>
                    <div className="mt-auto flex gap-2 pt-4">
                      <button
                        type="button"
                        onClick={() => void handleUpdateStorageItem(selectedVideo.id, selectedVideoTitle)}
                        className="flex-1 rounded-lg bg-emerald-600 px-3 py-2 text-sm font-semibold text-white transition hover:bg-emerald-500"
                      >
                        Save
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteStorageItem(selectedVideo.id)}
                        className="flex-1 rounded-lg border border-rose-500/30 px-3 py-2 text-sm font-semibold text-rose-400 transition hover:bg-rose-500/10"
                      >
                        Delete
                      </button>
                    </div>
                  </>
                ) : (
                  <div className={`flex min-h-48 flex-1 flex-col items-center justify-center rounded-xl border border-dashed p-6 text-center ${
                    isDarkMode ? 'border-slate-700 bg-slate-950/40 text-slate-400' : 'border-slate-300 bg-slate-50 text-slate-500'
                  }`}>
                    <Video className="mb-3 h-8 w-8 text-indigo-400" aria-hidden="true" />
                    <p className="text-sm font-medium">Select media to edit</p>
                    <p className="mt-1 text-xs">Choose an item from the catalog below.</p>
                  </div>
                )}
              </aside>
              </div>

              <section className={`rounded-2xl border p-6 ${isDarkMode ? 'border-slate-800/80 bg-slate-900/85' : 'border-slate-200 bg-white/85'}`}>
                <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <h4 className="text-lg font-bold tracking-tight">Homepage media catalog</h4>
                    <p className={`mt-1 text-sm ${isDarkMode ? 'text-slate-400' : 'text-slate-600'}`}>
                      Select a video or audio item to view or edit its details.
                    </p>
                  </div>
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                    <label className="sr-only" htmlFor="homepage-media-category">Filter homepage media by category</label>
                    <DashboardSelect
                      isDarkMode={isDarkMode}
                      wrapperClassName="sm:w-48"
                      id="homepage-media-category"
                      value={videoLibraryCategory}
                      onChange={(event) => {
                        const category = event.target.value;
                        setVideoLibraryCategory(
                          category === 'official-videos' || category === 'hot-comedies' ? category : 'all'
                        );
                        setSelectedVideoId(null);
                        setSelectedVideoTitle('');
                      }}
                    >
                      <option value="all">All</option>
                      <option value="official-videos">Official Videos</option>
                      <option value="hot-comedies">Hot Comedies</option>
                    </DashboardSelect>
                    <label className="relative block sm:w-64">
                      <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" aria-hidden="true" />
                      <input
                        type="search"
                        value={videoSearchTerm}
                        onChange={(event) => setVideoSearchTerm(event.target.value)}
                        placeholder="Search media"
                        aria-label="Search homepage media"
                        className={`w-full rounded-lg border py-2 pl-9 pr-3 text-sm outline-none focus:border-indigo-500 ${
                          isDarkMode ? 'border-slate-700 bg-slate-950 text-white' : 'border-slate-200 bg-white text-slate-900'
                        }`}
                      />
                    </label>
                    <span className="whitespace-nowrap rounded-xl border border-indigo-500/20 bg-indigo-500/10 px-3 py-1.5 text-xs font-bold text-indigo-400">
                      {homepageMediaCategoryItems.length} items
                    </span>
                  </div>
                </div>

                {storageItemsLoading ? (
                  <div className={`rounded-xl border border-dashed px-4 py-8 text-center text-sm ${
                    isDarkMode ? 'border-slate-800 text-slate-500 bg-slate-900/20' : 'border-slate-300 text-slate-500 bg-white/50'
                  }`}>
                    Loading homepage media…
                  </div>
                ) : storageItemsError && storageItems.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-rose-500/30 px-4 py-8 text-center text-sm text-rose-400">
                    Unable to load homepage media: {storageItemsError}
                  </div>
                ) : videoLibraryItems.length === 0 ? (
                  <div className={`rounded-xl border border-dashed px-4 py-8 text-center text-sm ${
                    isDarkMode ? 'border-slate-800 text-slate-500 bg-slate-900/20' : 'border-slate-300 text-slate-500 bg-white/50'
                  }`}>
                    No homepage media uploaded yet. Upload your first file above.
                  </div>
                ) : homepageMediaCategoryItems.length === 0 ? (
                  <div className={`rounded-xl border border-dashed px-4 py-8 text-center text-sm ${
                    isDarkMode ? 'border-slate-800 text-slate-500 bg-slate-900/20' : 'border-slate-300 text-slate-500 bg-white/50'
                  }`}>
                    No media in this category yet.
                  </div>
                ) : filteredVideoItems.length === 0 ? (
                  <div className={`rounded-xl border border-dashed px-4 py-8 text-center text-sm ${
                    isDarkMode ? 'border-slate-800 text-slate-500 bg-slate-900/20' : 'border-slate-300 text-slate-500 bg-white/50'
                  }`}>
                    No homepage media matches your search.
                  </div>
                ) : (
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
                    {filteredVideoItems.map((item) => {
                      const thumbnailUrl = getStorageThumbnailUrl(item.file_url, item.thumbnail_url);
                      const isSelected = selectedVideo?.id === item.id;

                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => {
                            setSelectedVideoId(item.id);
                            setSelectedVideoTitle(item.title);
                            setVideoUploadMessage('');
                          }}
                          aria-pressed={isSelected}
                          aria-label={`Edit media: ${item.title}`}
                          className={`group overflow-hidden rounded-xl border text-left transition ${
                            isSelected
                              ? 'border-indigo-500 ring-2 ring-indigo-500/30'
                              : isDarkMode
                                ? 'border-slate-800 bg-slate-950/50 hover:border-slate-600'
                                : 'border-slate-200 bg-white hover:border-slate-400'
                          }`}
                        >
                          <div className="relative aspect-video bg-slate-950">
                            {thumbnailUrl ? (
                              <Image
                                src={thumbnailUrl}
                                alt=""
                                fill
                                unoptimized
                                sizes="(max-width: 640px) 50vw, (max-width: 1024px) 33vw, 25vw"
                                className="object-cover transition-transform duration-200 group-hover:scale-105"
                              />
                            ) : (
                              <div className="flex h-full items-center justify-center text-indigo-400" aria-hidden="true">
                                <Video className="h-8 w-8" />
                              </div>
                            )}
                          </div>
                          <div className="p-3">
                            <p className="truncate text-sm font-semibold" title={item.title}>{item.title}</p>
                            <div className="mt-2 flex flex-wrap gap-1.5">
                              <span className="rounded-md bg-indigo-500/10 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-indigo-400">
                                {item.type}
                              </span>
                              <span className="rounded-md bg-rose-500/10 px-2 py-0.5 text-[10px] font-bold text-rose-400">
                                {getStorageHomepageCategory(item) === 'official-videos' ? 'Official Videos' : 'Hot Comedies'}
                              </span>
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </section>
            </div>
          )}

          {activePage === 'storage' && (
            <div className="space-y-6">
              {/* Storage Overview Card */}
              <div className={`rounded-2xl border p-6 backdrop-blur-xl transition-all duration-300 ${isDarkMode ? 'border-slate-800/80 bg-slate-900/85 shadow-xl shadow-black/30' : 'border-slate-200/80 bg-white/85 shadow-lg shadow-slate-200/50'}`}>
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <h2 className="text-xl font-bold tracking-tight">Storage Overview</h2>
                    <p className={`mt-1 text-sm ${isDarkMode ? 'text-slate-400' : 'text-slate-600'}`}>
                      Storage capacity used by your uploaded media.
                    </p>
                  </div>
                  <div className="inline-flex items-center gap-2 rounded-xl bg-indigo-500/10 border border-indigo-500/20 px-3.5 py-1.5 shadow-sm">
                    <svg className="h-4 w-4 text-indigo-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
                      <path strokeLinecap="round" strokeLinejoin="round" d="M4 7v10c0 2.21 3.58 4 8 4s8-1.79 8-4V7M4 7c0 2.21 3.58 4 8 4s8-1.79 8-4M4 7c0-2.21 3.58-4 8-4s8 1.79 8-4m0 5c0 2.21-3.58 4-8 4s-8-1.79-8-4" />
                    </svg>
                    <span className="text-xs font-semibold text-indigo-400">
                      {process.env.NEXT_PUBLIC_STATIC_EXPORT === '1' ? 'Static Snapshot' : 'Live Usage'}
                    </span>
                  </div>
                </div>

                {driveStorage && (
                  <div className={`mt-6 flex flex-col gap-2 rounded-xl border p-5 sm:flex-row sm:items-end sm:justify-between ${isDarkMode ? 'border-indigo-500/20 bg-indigo-500/5' : 'border-indigo-200 bg-indigo-50/60'}`}>
                    <div>
                      <p className="text-xs font-semibold uppercase tracking-wider text-indigo-400">Total uploaded storage</p>
                      <p className="mt-1 text-3xl font-bold tracking-tight">{formatBytes(driveStorage.used)}</p>
                    </div>
                    <p className={`text-xs ${isDarkMode ? 'text-slate-400' : 'text-slate-600'}`}>
                      {process.env.NEXT_PUBLIC_STATIC_EXPORT === '1'
                        ? 'Packaged local uploads in this GitHub Pages build'
                        : 'Combined local uploads and configured storage'}
                    </p>
                  </div>
                )}

                {mediaStorageUsage && (
                  <div className="mt-4 grid gap-3 sm:grid-cols-3">
                    {([
                      { label: 'Audios', size: mediaStorageUsage.audios },
                      { label: 'Videos', size: mediaStorageUsage.videos },
                      { label: 'Pictures / Photos', size: mediaStorageUsage.pictures },
                    ]).map((item) => (
                      <div
                        key={item.label}
                        className={`flex items-center justify-between gap-3 rounded-xl border p-4 ${isDarkMode ? 'border-slate-800/80 bg-slate-950/40' : 'border-slate-200 bg-slate-50/50'}`}
                      >
                        <span className={`text-sm font-semibold ${isDarkMode ? 'text-slate-300' : 'text-slate-700'}`}>{item.label}</span>
                        <span className="text-sm font-bold tabular-nums text-indigo-400">{formatBytes(item.size)} uploaded</span>
                      </div>
                    ))}
                  </div>
                )}

                {driveStorage && driveStorageError && (
                  <p className="mt-3 text-sm text-rose-400" role="alert">{driveStorageError}</p>
                )}

                {driveStorageEntries && driveStorageEntries.length > 0 ? (
                  <div className="mt-6 space-y-4">
                    {driveStorageEntries.map((entry) => {
                      const usagePercent = entry.limit ? Math.min((entry.used / (entry.limit || 1)) * 100, 100) : 0;
                      return (
                        <div
                          key={entry.label}
                          className={`rounded-xl border p-5 transition-all duration-200 ${isDarkMode ? 'border-slate-800/80 bg-slate-950/40 hover:border-slate-700' : 'border-slate-200 bg-slate-50/50 hover:border-slate-300'}`}
                        >
                          <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
                            <div className="space-y-1">
                              <span className="inline-flex items-center rounded-md bg-indigo-500/10 border border-indigo-500/20 px-2.5 py-0.5 text-xs font-semibold uppercase tracking-wider text-indigo-400">
                                {entry.label}
                              </span>
                              <div>
                                <p className="text-3xl font-bold tracking-tight mt-1">{formatBytes(entry.used)}</p>
                                <p className="text-xs font-medium text-slate-400">total space used</p>
                              </div>
                            </div>

                            <div className={`rounded-xl p-3 border text-right space-y-1 ${isDarkMode ? 'border-slate-800 bg-slate-900/60' : 'border-slate-200 bg-white'}`}>
                              <p className="text-xs font-semibold text-slate-300">
                                {entry.limit ? `${formatBytes(entry.limit)} limit` : 'No storage limit'}
                              </p>
                              <div className="flex items-center justify-end gap-3 text-xs font-medium pt-1">
                                <span className={isDarkMode ? 'text-slate-400' : 'text-slate-500'}>In use: <strong className="font-mono text-indigo-400">{formatBytes(entry.usedInDrive)}</strong></span>
                                <span className={isDarkMode ? 'text-slate-400' : 'text-slate-500'}>Trash: <strong className="font-mono text-slate-300">{formatBytes(entry.usedInTrash)}</strong></span>
                              </div>
                            </div>
                          </div>

                          {entry.limit ? (
                            <div className="mt-4 space-y-1.5">
                              <div className="flex justify-between text-xs font-medium text-slate-400">
                                <span>Usage Capacity</span>
                                <span className="font-mono">{Math.round(usagePercent)}%</span>
                              </div>
                              <div className={`h-2.5 w-full overflow-hidden rounded-full p-0.5 ${isDarkMode ? 'bg-slate-950 border border-slate-800' : 'bg-slate-200'}`}>
                                <div
                                  className="h-full rounded-full bg-linear-to-r from-indigo-600 to-indigo-400 transition-all duration-500 shadow-sm shadow-indigo-500/50"
                                  style={{ width: `${usagePercent}%` }}
                                />
                              </div>
                            </div>
                          ) : null}

                          {entry.error ? (
                            <div className="mt-3 rounded-lg border border-rose-500/20 bg-rose-500/10 p-2.5 text-xs text-rose-400">
                              {entry.error}
                            </div>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                ) : driveStorage ? (
                  <div className="mt-6 rounded-xl border border-slate-800 bg-slate-950/40 p-6 space-y-4">
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
                      <div>
                        <p className="text-3xl font-bold tracking-tight">{formatBytes(driveStorage.used)}</p>
                        <p className="text-xs font-medium text-slate-400">used across storage</p>
                      </div>
                      <p className="text-sm font-semibold text-slate-300">
                        {driveStorage.limit ? `${formatBytes(driveStorage.limit)} total limit` : 'No storage limit reported'}
                      </p>
                    </div>

                    {driveStorage.limit ? (
                      <div className={`h-2.5 w-full overflow-hidden rounded-full p-0.5 ${isDarkMode ? 'bg-slate-950 border border-slate-800' : 'bg-slate-200'}`}>
                        <div
                          className="h-full rounded-full bg-linear-to-r from-indigo-600 to-indigo-400 transition-all duration-500"
                          style={{ width: `${Math.min((driveStorage.used / driveStorage.limit) * 100, 100)}%` }}
                        />
                      </div>
                    ) : null}

                    <div className="flex flex-wrap gap-6 pt-2 text-xs font-medium text-slate-400 border-t border-slate-800/80">
                      <span>In use: <strong className="font-mono text-indigo-400">{formatBytes(driveStorage.usedInDrive)}</strong></span>
                      <span>Trash: <strong className="font-mono text-slate-300">{formatBytes(driveStorage.usedInTrash)}</strong></span>
                    </div>
                  </div>
                ) : (
                  <div className="mt-6 rounded-xl border border-rose-500/20 bg-rose-500/10 p-4 text-center text-sm font-medium text-rose-400">
                    {driveStorageError || 'Storage usage is unavailable.'}
                  </div>
                )}
              </div>

              {/* Hidden Upload Form */}
              <div className="hidden">
                <form onSubmit={handleUpload} className="space-y-4">
                  <div>
                    <label className="mb-1.5 block text-sm font-medium">Title</label>
                    <input
                      type="text"
                      value={uploadTitle}
                      onChange={(e) => setUploadTitle(e.target.value)}
                      className={`w-full rounded-xl border px-3.5 py-2.5 text-sm outline-none transition ${isDarkMode ? 'border-slate-800 bg-slate-950 text-white focus:border-indigo-500' : 'border-slate-300 bg-slate-50 text-slate-900 focus:border-indigo-600'}`}
                      placeholder="Song or image title"
                    />
                  </div>

                  <div>
                    <label className="mb-1.5 block text-sm font-medium">Type</label>
                    <select
                      value={uploadType}
                      onChange={(e) => setUploadType(e.target.value)}
                      className={`w-full rounded-xl border px-3.5 py-2.5 text-sm outline-none transition ${isDarkMode ? 'border-slate-800 bg-slate-950 text-white focus:border-indigo-500' : 'border-slate-300 bg-slate-50 text-slate-900 focus:border-indigo-600'}`}
                    >
                      <option value="music">Music</option>
                      <option value="image">Image</option>
                    </select>
                  </div>

                  <div>
                    <label className="mb-1.5 block text-sm font-medium">File</label>
                    <input
                      type="file"
                      accept="audio/*,image/*"
                      onChange={(event) => setUploadFile(event.target.files?.[0] || null)}
                      className={`w-full rounded-xl border px-3 py-2 text-sm outline-none file:mr-4 file:rounded-lg file:border-0 file:bg-indigo-600 file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-white hover:file:bg-indigo-500 transition ${
                        isDarkMode
                          ? 'border-slate-800 bg-slate-950 text-white'
                          : 'border-slate-300 bg-slate-50 text-slate-900'
                      }`}
                    />
                  </div>

                  {uploadMessage && (
                    <p className={`text-sm font-medium ${uploadMessage.includes('Unable') ? 'text-rose-400' : 'text-emerald-400'}`}>
                      {uploadMessage}
                    </p>
                  )}

                  <button
                    type="submit"
                    disabled={uploading}
                    className="rounded-xl bg-indigo-600 px-4.5 py-2.5 text-sm font-semibold text-white shadow-lg shadow-indigo-600/30 transition hover:bg-indigo-500 active:scale-95 disabled:opacity-50"
                  >
                    {uploading ? 'Saving Upload…' : 'Save Upload Record'}
                  </button>
                </form>
              </div>
            </div>
          )}

        </div>
      </main>

      {/* Artist Modal */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-md p-4 animate-fadeIn">
          <div className={`w-full max-w-md rounded-3xl border p-7 shadow-2xl transition-all duration-300 ${
            isDarkMode
              ? 'border-slate-800/90 bg-slate-900/95 text-white shadow-black/50'
              : 'border-slate-200/90 bg-white/95 text-slate-900 shadow-slate-200/50'
          }`}>
            {/* Header */}
            <div className="flex items-center justify-between pb-4 mb-5 border-b border-slate-700/30">
              <div>
                <h3 className="text-xl font-bold tracking-tight">Add New Artist</h3>
                <p className={`text-xs mt-0.5 ${isDarkMode ? 'text-slate-400' : 'text-slate-500'}`}>
                  Enter the details to create a new artist profile
                </p>
              </div>
              <button
                onClick={() => setIsModalOpen(false)}
                className={`flex h-8 w-8 items-center justify-center rounded-full transition-colors ${
                  isDarkMode ? 'hover:bg-slate-800 text-slate-400 hover:text-white' : 'hover:bg-slate-100 text-slate-500 hover:text-slate-900'
                }`}
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleAddArtist} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-slate-400 mb-1.5">Artist Name</label>
                <input
                  type="text"
                  value={newArtistName}
                  onChange={(e) => setNewArtistName(e.target.value)}
                  placeholder="e.g. Jane Doe"
                  className={`w-full rounded-xl border px-4 py-2.5 text-sm outline-none transition focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 ${
                    isDarkMode ? 'border-slate-800 bg-slate-950 text-white' : 'border-slate-300 bg-white text-slate-900'
                  }`}
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-slate-400 mb-1.5">Genre</label>
                <input
                  type="text"
                  value={newArtistGenre}
                  onChange={(e) => setNewArtistGenre(e.target.value)}
                  placeholder="e.g. Afrobeats, Pop"
                  className={`w-full rounded-xl border px-4 py-2.5 text-sm outline-none transition focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 ${
                    isDarkMode ? 'border-slate-800 bg-slate-950 text-white' : 'border-slate-300 bg-white text-slate-900'
                  }`}
                  required
                />
              </div>

              {savingArtist && (
                <div className="space-y-2 pt-1">
                  <div className="flex items-center justify-between text-[11px] font-medium uppercase tracking-[0.18em] text-slate-400">
                    <span>Creating profile</span>
                    <span>{artistCreateProgress}%</span>
                  </div>
                  <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-200/80 dark:bg-slate-800/80">
                    <div
                      className="h-full rounded-full bg-linear-to-r from-indigo-500 via-blue-500 to-cyan-400 transition-all duration-300"
                      style={{ width: `${artistCreateProgress}%` }}
                    />
                  </div>
                </div>
              )}

              {/* Footer Actions */}
              <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-700/30">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className={`rounded-xl px-5 py-2.5 text-sm font-semibold transition-colors ${
                    isDarkMode ? 'text-slate-400 hover:bg-slate-800 hover:text-white' : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingArtist}
                  className="rounded-xl bg-linear-to-r from-indigo-600 to-indigo-700 px-6 py-2.5 text-sm font-semibold text-white shadow-lg shadow-indigo-600/30 ring-1 ring-indigo-400/30 hover:from-indigo-500 hover:to-indigo-600 transition-all disabled:cursor-not-allowed disabled:opacity-70"
                >
                  {savingArtist ? 'Creating…' : 'Add Artist'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}


      {/* Add / Edit Member Modal */}
      {isMemberModalOpen && (
        <EditMemberModal
          key={editingMember?.id ?? 'new-member'}
          member={editingMember}
          isDarkMode={isDarkMode}
          onClose={() => {
            setIsMemberModalOpen(false);
            setEditingMember(null);
          }}
          onSave={handleSaveMember}
        />
      )}

    </div>
  );
}
