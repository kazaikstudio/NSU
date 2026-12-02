import { NextResponse } from 'next/server';
import pool, { ensureDatabaseReady } from '@/lib/db';
import { getStoredThumbnailUrl } from '@/lib/media-url';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const revalidate = 0;

interface SearchTrack {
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

interface SearchVideo {
  id: string;
  title: string;
  thumbnail: string;
  date: string;
  url: string;
  type?: 'short' | 'official';
  views?: number;
  fileUrl?: string;
  source?: 'talk-show';
}

interface SearchArtist {
  id: string;
  name: string;
  genre: string;
  tracksCount: number;
  status: string;
  profileUrl?: string | null;
}

interface SearchPicture {
  id: string;
  title: string;
  thumbnail: string;
  date: string;
  url: string;
}

function normalizeQuery(value: string | null | undefined) {
  return (value ?? '').trim().slice(0, 100);
}

function escapeLike(value: string) {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}

async function searchAudioTracks(term: string, limit: number): Promise<SearchTrack[]> {
  await ensureDatabaseReady();
  const pattern = `%${escapeLike(term)}%`;

  const { rows } = await pool.query(
    `SELECT
        media.id,
        media.title,
        media.album,
        media.file_name AS "fileName",
        media.file_url AS "fileUrl",
        media.drive_file_id AS "driveFileId",
        media.download_count AS "downloadCount",
        media.play_count AS "playCount",
        media.thumbnail_url AS "thumbnailUrl",
        media.thumbnail_drive_file_id AS "thumbnailDriveFileId",
        media.featured_artist_name AS "featuredArtistName",
        media.created_at AS "createdAt",
        artist.id::text AS "artistId",
        artist.name AS "artistName",
        artist.genre AS "artistGenre",
        artist.profile_url AS "artistProfileUrl"
      FROM artist_media AS media
      INNER JOIN artists AS artist ON artist.id::text = media.artist_id
      WHERE media.kind = 'track'
        AND (
          media.title ILIKE $1
          OR media.album ILIKE $1
          OR media.featured_artist_name ILIKE $1
          OR media.file_name ILIKE $1
          OR artist.name ILIKE $1
        )
      ORDER BY media.created_at DESC
      LIMIT $2`,
    [pattern, limit],
  );

  return rows.map((track) => ({
    id: track.id,
    title: track.title,
    album: track.album ?? null,
    fileName: track.fileName,
    fileUrl: track.fileUrl,
    createdAt: track.createdAt,
    artistId: track.artistId,
    artistName: track.artistName,
    featuredArtistName: track.featuredArtistName ?? null,
    artistGenre: track.artistGenre ?? null,
    artistProfileUrl: track.artistProfileUrl ?? null,
    thumbnailUrl: track.thumbnailUrl ?? null,
    downloadCount: Number(track.downloadCount || 0),
    playCount: Number(track.playCount || 0),
  }));
}

async function searchStorageMusic(term: string, limit: number): Promise<SearchTrack[]> {
  await ensureDatabaseReady();
  const pattern = `%${escapeLike(term)}%`;

  const { rows } = await pool.query(
    `SELECT title, file_url AS "fileUrl", thumbnail_url AS "thumbnailUrl"
     FROM storage_items
     WHERE LOWER(type) = 'music'
       AND NOT (
         LOWER(file_url) LIKE '%/videos/%'
         OR LOWER(file_url) LIKE '%videos%2f%'
         OR LOWER(COALESCE(drive_file_id, '')) LIKE 'videos/%'
       )
       AND (title ILIKE $1 OR file_url ILIKE $1)
     ORDER BY created_at DESC
     LIMIT $2`,
    [pattern, limit],
  );

  return rows.map((item) => ({
    id: `storage-${item.fileUrl}`,
    title: item.title,
    album: null,
    fileName: item.fileUrl.split('/').pop() || `${item.title}.mp3`,
    fileUrl: item.fileUrl,
    createdAt: new Date().toISOString(),
    artistId: 'noll-studio',
    artistName: 'Noll Studio',
    featuredArtistName: null,
    artistGenre: 'Music',
    artistProfileUrl: null,
    thumbnailUrl: getStoredThumbnailUrl(item.fileUrl, item.thumbnailUrl, 400),
    downloadCount: 0,
    playCount: 0,
  }));
}

async function searchStorageVideos(term: string, limit: number): Promise<SearchVideo[]> {
  await ensureDatabaseReady();
  const pattern = `%${escapeLike(term)}%`;

  // Uploaded videos live in the bucket under the "videos/" folder, but the
  // storage_items.type column has historically been tagged 'music' for those
  // rows. Classify by content (bucket folder / URL) so the site's own video
  // library — talk-shows, official uploads — actually shows up in search.
  const { rows } = await pool.query(
    `SELECT
        id,
        title,
        file_url AS "fileUrl",
        thumbnail_url AS "thumbnailUrl",
        source,
        created_at AS "createdAt"
      FROM storage_items
      WHERE (title ILIKE $1 OR file_url ILIKE $1 OR COALESCE(drive_file_id, '') ILIKE $1)
        AND (
          LOWER(type) = 'video'
          OR LOWER(file_url) LIKE '%/videos/%'
          OR LOWER(file_url) LIKE '%videos%2f%'
          OR LOWER(COALESCE(drive_file_id, '')) LIKE 'videos/%'
        )
      ORDER BY created_at DESC
      LIMIT $2`,
    [pattern, limit],
  );

  return rows.map((item) => ({
    id: String(item.id),
    title: item.title,
    thumbnail: getStoredThumbnailUrl(item.fileUrl, item.thumbnailUrl, 640),
    date: item.createdAt,
    url: item.fileUrl,
    fileUrl: item.fileUrl,
    type: 'official' as const,
    views: undefined,
    source: 'talk-show' as const,
  }));
}

async function searchStoragePictures(term: string, limit: number): Promise<SearchPicture[]> {
  await ensureDatabaseReady();
  const pattern = `%${escapeLike(term)}%`;

  const { rows } = await pool.query(
    `SELECT
        id,
        title,
        file_url AS "fileUrl",
        thumbnail_url AS "thumbnailUrl",
        created_at AS "createdAt"
      FROM storage_items
      WHERE (
        LOWER(type) = 'image'
        OR LOWER(file_url) LIKE '%/pic/%'
        OR LOWER(file_url) LIKE '%.avif'
        OR LOWER(file_url) LIKE '%.gif'
        OR LOWER(file_url) LIKE '%.jpg'
        OR LOWER(file_url) LIKE '%.jpeg'
        OR LOWER(file_url) LIKE '%.png'
        OR LOWER(file_url) LIKE '%.webp'
      )
        AND (title ILIKE $1 OR file_url ILIKE $1)
      ORDER BY created_at DESC
      LIMIT $2`,
    [pattern, limit],
  );

  return rows.map((item) => ({
    id: String(item.id),
    title: item.title || 'Untitled picture',
    thumbnail: item.thumbnailUrl || item.fileUrl,
    date: item.createdAt,
    url: item.fileUrl,
  }));
}

async function searchArtists(term: string, limit: number): Promise<SearchArtist[]> {
  await ensureDatabaseReady();
  const pattern = `%${escapeLike(term)}%`;

  const { rows } = await pool.query(
    `SELECT
        id::text AS id,
        name,
        genre,
        tracks_count AS "tracksCount",
        status,
        profile_url AS "profileUrl"
      FROM artists
      WHERE name ILIKE $1 OR genre ILIKE $1
      ORDER BY created_at DESC
      LIMIT $2`,
    [pattern, limit],
  );

  return rows.map((artist) => ({
    id: artist.id,
    name: artist.name,
    genre: artist.genre,
    tracksCount: Number(artist.tracksCount || 0),
    status: artist.status || 'Active',
    profileUrl: artist.profileUrl ?? null,
  }));
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const query = normalizeQuery(url.searchParams.get('q'));
  const requestedLimit = Number(url.searchParams.get('limit'));
  const limit = Number.isFinite(requestedLimit) && requestedLimit > 0 ? Math.min(requestedLimit, 100) : 100;

  if (!query) {
    return NextResponse.json({ tracks: [], artists: [], videos: [], pictures: [], error: 'Missing search query' }, { status: 400 });
  }

  let tracks: SearchTrack[] = [];
  let artists: SearchArtist[] = [];
  let storageItems: SearchTrack[] = [];
  let storageVideos: SearchVideo[] = [];
  let storagePictures: SearchPicture[] = [];
  let dbAvailable = true;

  // All database work shares a single connection/recovery attempt: if Postgres
  // is slow to wake (Railway cold start) the request pays at most one reconnect
  // window instead of one per query.
  const mediaLimit = Math.max(limit, 8);
  const taskLimit = Math.max(limit, 12);
  try {
    const [trackRows, artistRows, storageRows, storageVideoRows, storagePictureRows] = await Promise.all([
      searchAudioTracks(query, taskLimit),
      searchArtists(query, taskLimit),
      searchStorageMusic(query, taskLimit),
      searchStorageVideos(query, mediaLimit),
      searchStoragePictures(query, mediaLimit),
    ]);
    tracks = trackRows;
    artists = artistRows;
    storageItems = storageRows;
    storageVideos = storageVideoRows;
    storagePictures = storagePictureRows;
  } catch (error) {
    console.warn('Database search failed:', error);
    dbAvailable = false;
  }

  // Videos come only from the site's own uploaded storage library.
  const videos = storageVideos.slice(0, mediaLimit);
  const pictures = storagePictures.slice(0, mediaLimit);

  const trackById = new Map<string, SearchTrack>();
  for (const track of [...tracks, ...storageItems]) {
    if (!trackById.has(track.id)) trackById.set(track.id, track);
  }

  return NextResponse.json(
    {
      tracks: Array.from(trackById.values()),
      artists,
      videos,
      pictures,
      dbAvailable,
    },
    { headers: { 'Cache-Control': 'public, max-age=60, s-maxage=600, stale-while-revalidate=86400' } }
  );
}