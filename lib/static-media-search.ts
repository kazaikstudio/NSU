import { getStoredMediaUrl, getStoredThumbnailUrl } from '@/lib/media-url';
import { isImageStorageItem, isVideoStorageItem } from '@/lib/storage-items';

export interface StaticSearchTrack {
  id: string;
  title: string;
  album?: string | null;
  fileName: string;
  fileUrl: string;
  createdAt: string;
  artistId: string;
  artistName: string;
  featuredArtistName?: string | null;
  artistGenre?: string | null;
  artistProfileUrl?: string | null;
  thumbnailUrl?: string | null;
  downloadCount?: number;
  playCount?: number;
}

export interface StaticSearchArtist {
  id: string;
  name: string;
  genre: string;
  tracksCount: number;
  status: string;
  profileUrl?: string | null;
}

export interface StaticSearchStorageItem {
  id: string | number;
  title?: string;
  type?: string;
  file_url?: string;
  file_name?: string;
  thumbnail_url?: string | null;
  created_at?: string;
}

export interface StaticMediaSearchResults {
  tracks: StaticSearchTrack[];
  artists: StaticSearchArtist[];
  videos: Array<{
    id: string;
    title: string;
    thumbnail: string;
    date: string;
    url: string;
    fileUrl: string;
    type: 'official';
    source: 'talk-show';
  }>;
  pictures: Array<{
    id: string;
    title: string;
    thumbnail: string;
    date: string;
    url: string;
  }>;
}

function matchesSearch(query: string, ...values: Array<string | null | undefined>) {
  return values.some((value) => value?.toLowerCase().includes(query));
}

export function searchStaticMedia(
  query: string,
  data: {
    tracks: StaticSearchTrack[];
    audioStorageItems: StaticSearchStorageItem[];
    artists: StaticSearchArtist[];
    storageItems: StaticSearchStorageItem[];
  },
): StaticMediaSearchResults {
  const searchTerm = query.trim().slice(0, 100).toLowerCase();
  if (!searchTerm) return { tracks: [], artists: [], videos: [], pictures: [] };

  const tracks = data.tracks.filter((track) =>
    matchesSearch(searchTerm, track.title, track.album, track.fileName, track.artistName, track.featuredArtistName),
  );
  const trackFileUrls = new Set(tracks.map((track) => track.fileUrl));

  for (const item of data.audioStorageItems) {
    if (!item.file_url || !item.title || isImageStorageItem(item) || isVideoStorageItem(item)) continue;
    const fileUrl = getStoredMediaUrl(item.file_url) || item.file_url;
    const fileName = item.file_name || item.file_url.split('/').pop() || `${item.title}.mp3`;
    if (trackFileUrls.has(fileUrl) || !matchesSearch(searchTerm, item.title, fileName, item.file_url)) continue;

    tracks.push({
      id: `storage-${item.file_url}`,
      title: item.title,
      album: null,
      fileName,
      fileUrl,
      createdAt: item.created_at || '',
      artistId: 'noll-studio',
      artistName: 'Noll Studio',
      artistGenre: 'Music',
      downloadCount: 0,
      playCount: 0,
    });
    trackFileUrls.add(fileUrl);
  }

  const artists = data.artists.filter((artist) => matchesSearch(searchTerm, artist.name, artist.genre));
  const videos = data.storageItems
    .filter((item) => item.file_url && isVideoStorageItem(item))
    .filter((item) => matchesSearch(searchTerm, item.title, item.file_url))
    .map((item) => ({
      id: String(item.id),
      title: item.title || 'Untitled video',
      thumbnail: getStoredThumbnailUrl(item.file_url, item.thumbnail_url, 640),
      date: item.created_at || '',
      url: item.file_url!,
      fileUrl: item.file_url!,
      type: 'official' as const,
      source: 'talk-show' as const,
    }));
  const pictures = data.storageItems
    .filter((item) => item.file_url && isImageStorageItem(item))
    .filter((item) => matchesSearch(searchTerm, item.title, item.file_url))
    .map((item) => ({
      id: String(item.id),
      title: item.title || 'Untitled picture',
      thumbnail: item.thumbnail_url || item.file_url!,
      date: item.created_at || '',
      url: item.file_url!,
    }));

  return { tracks, artists, videos, pictures };
}
