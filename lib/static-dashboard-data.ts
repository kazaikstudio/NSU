/* eslint-disable @typescript-eslint/no-explicit-any */
// Client-side helpers for loading dashboard data from the static JSON files
// shipped with the GitHub Pages build (the db/ directory copied to public/db/).
// These mirror the API response shapes used by the dashboard so the UI can
// render real data even though the API routes are not available statically.

const basePath = process.env.NEXT_PUBLIC_BASE_PATH || '';

function withBasePath(url: unknown): any {
  if (typeof url !== 'string' || !url.trim()) return url ?? null;
  const trimmed = url.trim();
  if (/^https?:\/\//i.test(trimmed) || /^data:/i.test(trimmed)) return trimmed;
  if (!trimmed.startsWith('/')) return trimmed;
  const prefix = basePath.replace(/\/$/, '');
  if (!prefix) return trimmed;
  if (trimmed === prefix || trimmed.startsWith(prefix + '/')) return trimmed;
  return `${prefix}${trimmed}`;
}

export interface StaticArtistMedia {
  id: string;
  kind?: string;
  title: string;
  album?: string | null;
  fileName?: string | null;
  fileUrl?: string | null;
  thumbnailUrl?: string | null;
  featuredArtistName?: string | null;
  featuredArtistId?: string | null;
  downloadCount?: number;
  createdAt?: string;
  uploadedAt?: string;
}

function dbUrl(file: string) {
  const prefix = basePath ? basePath.replace(/\/$/, '') : '';
  return `${prefix}/db/${file}`;
}

async function readDb(file: string): Promise<{ rows: any[] }> {
  try {
    const response = await fetch(dbUrl(file), { cache: 'no-store' });
    if (!response.ok) return { rows: [] };
    const data = await response.json();
    return { rows: Array.isArray(data?.rows) ? data.rows : [] };
  } catch {
    return { rows: [] };
  }
}

export async function loadStaticDashboardData() {
  const [artistsDb, mediaDb, membersDb, storageDb, regionsDb, storageUsageDb] = await Promise.all([
    readDb('artists.json'),
    readDb('artist_media.json'),
    readDb('members.json'),
    readDb('storage_items.json'),
    readDb('download_regions.json'),
    readDb('storage_usage.json'),
  ]);

  const mediaRows = mediaDb.rows;
  const artists: Record<string, unknown>[] = artistsDb.rows.map((row: any) => ({
    id: row.id,
    name: row.name,
    genre: row.genre,
    tracksCount: mediaRows.filter((m: any) => m.artist_id === row.id && m.kind === 'track').length,
    totalDownloads: Number(row.total_downloads || 0),
    status: row.status || 'Active',
    profileUrl: withBasePath(row.profile_url || null),
    createdAt: row.created_at,
  }));

  // Merge any artists saved locally in the static build so edits persist across reloads.
  if (typeof window !== 'undefined') {
    try {
      const stored = window.localStorage.getItem('noll-artists');
      if (stored) {
        const parsed = JSON.parse(stored);
        if (Array.isArray(parsed)) {
          const existingIds = new Set(artists.map((a) => String(a.id ?? '')));
          for (const item of parsed) {
            if (item && typeof item.id === 'string' && !existingIds.has(item.id)) {
              artists.unshift(item as Record<string, unknown>);
              existingIds.add(item.id);
            } else if (item && typeof item.id === 'string') {
              const idx = artists.findIndex((a) => String(a.id ?? '') === String(item.id ?? ''));
              if (idx >= 0) artists[idx] = { ...artists[idx], ...(item as Record<string, unknown>) };
            }
          }
        }
      }
    } catch {
      // ignore storage failures
    }
  }

  const members = membersDb.rows.map((row: any) => ({
    id: row.id,
    name: row.name,
    email: row.email,
    contact: row.contact,
    contact2: row.contact2,
    profilePic: row.profile_pic,
    age: row.age,
    dateJoined: row.date_joined,
    village: row.village,
    district: row.district,
    guardianName: row.guardian_name,
    guardianContact: row.guardian_contact,
    subCounty: row.sub_county,
    suspendedAt: row.suspended_at,
    suspensionDays: row.suspension_days,
    category: row.category,
    status: row.status,
  }));

  const totalUploads = mediaRows.filter((m: any) => m.kind === 'track').length;

  const storageItems = storageDb.rows.map((row: any) => ({
    id: row.id,
    title: row.title,
    type: row.type,
    file_url: withBasePath(row.file_url),
    thumbnail_url: withBasePath(row.thumbnail_url),
    homepage_category: row.homepage_category,
    picture_category: row.picture_category,
    source: row.source,
    created_at: row.created_at,
  }));

  const regions = regionsDb.rows.map((row: any) => ({
    name: String(row.region),
    downloads: Number(row.download_count || 0),
  }));
  const storageUsed = Number(storageUsageDb.rows[0]?.used);
  const driveStorage = Number.isFinite(storageUsed) && storageUsed >= 0
    ? { used: storageUsed, limit: null, usedInDrive: storageUsed, usedInTrash: 0 }
    : null;
  const mediaUsage = storageUsageDb.rows[0]?.mediaUsage;
  const mediaStorageUsage = mediaUsage && typeof mediaUsage === 'object'
    ? {
      audios: Number(mediaUsage.audios) || 0,
      videos: Number(mediaUsage.videos) || 0,
      pictures: Number(mediaUsage.pictures) || 0,
    }
    : null;

  return {
    artists,
    members,
    totalUploads,
    storageItems,
    driveStorage,
    driveStorageError: driveStorage ? '' : 'Storage usage snapshot is unavailable.',
    driveStorageEntries: driveStorage
      ? [{ label: 'Packaged uploads', used: storageUsed, limit: null, usedInDrive: storageUsed, usedInTrash: 0 }]
      : [],
    mediaStorageUsage,
    downloadRegions: regions,
  };
}

function normalizeStoredArtist(stored: any) {
  if (!stored || typeof stored !== 'object') return null;
  return {
    id: stored.id,
    name: stored.name,
    genre: stored.genre,
    status: stored.status || 'Active',
    bio: stored.bio || '',
    total_downloads: Number(stored.totalDownloads ?? stored.total_downloads ?? 0),
    featured_track: stored.featuredTrack ?? stored.featured_track ?? '',
    banner_url: withBasePath(stored.bannerUrl ?? stored.banner_url ?? null),
    profile_url: withBasePath(stored.profileUrl ?? stored.profile_url ?? null),
    tracks_count: Number(stored.tracksCount ?? stored.tracks_count ?? 0),
  };
}

export async function loadStaticArtist(id: string) {
  const [artistsDb, mediaDb] = await Promise.all([readDb('artists.json'), readDb('artist_media.json')]);
  let row: any = artistsDb.rows.find((r: any) => String(r.id) === String(id));

  // Merge any artist saved locally in the static build (created or edited
  // through the dashboard) so the profile can open and reflect the latest data.
  if (typeof window !== 'undefined') {
    try {
      const stored = window.localStorage.getItem('noll-artists');
      if (stored) {
        const parsed = JSON.parse(stored);
        if (Array.isArray(parsed)) {
          const storedEntry = parsed.find((item: any) => String(item?.id) === String(id));
          const normalized = normalizeStoredArtist(storedEntry);
          if (normalized) {
            row = row ? { ...row, ...normalized } : normalized;
          }
        }
      }
    } catch {
      // ignore storage failures
    }
  }

  if (!row) return { artist: null };
  const tracksCountFromMedia = mediaDb.rows.filter((m: any) => m.artist_id === row.id && m.kind === 'track').length;
  const tracksCount = tracksCountFromMedia || Number(row.tracks_count || 0);
  return {
    artist: {
      id: row.id,
      name: row.name,
      genre: row.genre,
      tracksCount,
      status: row.status || 'Active',
      bio: row.bio || '',
      totalDownloads: Number(row.total_downloads || 0),
      featuredTrack: row.featured_track || '',
      bannerUrl: withBasePath(row.banner_url || null),
      profileUrl: withBasePath(row.profile_url || null),
    },
  };
}

export async function loadStaticAudioData(): Promise<{ tracks: any[]; storageItems: any[]; fallback: boolean }> {
  const [artistsDb, mediaDb, storageDb] = await Promise.all([
    readDb('artists.json'),
    readDb('artist_media.json'),
    readDb('storage_items.json'),
  ]);

  const artistsById = new Map(artistsDb.rows.map((row: any) => [String(row.id), row]));
  const tracks = mediaDb.rows
    .filter((m: any) => m.kind === 'track')
    .map((m: any) => {
      const artist = artistsById.get(String(m.artist_id));
      return {
        id: m.id,
        title: m.title,
        album: m.album || null,
        fileName: m.file_name,
        fileUrl: withBasePath(m.file_url),
        driveFileId: m.drive_file_id || null,
        downloadCount: Number(m.download_count || 0),
        playCount: Number(m.play_count || 0),
        thumbnailUrl: withBasePath(m.thumbnail_url || null),
        thumbnailDriveFileId: m.thumbnail_drive_file_id || null,
        featuredArtistName: m.featured_artist_name || null,
        featuredArtistId: m.featured_artist_id || null,
        createdAt: m.created_at,
        artistId: m.artist_id,
        artistName: artist?.name || 'Noll Studio',
        artistGenre: artist?.genre || null,
        artistProfileUrl: withBasePath(artist?.profile_url || null),
        pinned: Boolean(m.pinned),
      };
    })
    .sort((a: any, b: any) => String(b.createdAt).localeCompare(String(a.createdAt)));

  const storageItems = storageDb.rows.filter((s: any) => String(s.type || '').toLowerCase() === 'music');

  if (tracks.length === 0 && storageItems.length > 0) {
    const storageCards = storageItems.slice(0, 5).map((item: any) => ({
      id: `storage-${item.file_url}`,
      title: item.title,
      album: null,
      fileName: String(item.file_url || '').split('/').pop() || `${item.title}.mp3`,
      fileUrl: withBasePath(item.file_url),
      createdAt: new Date().toISOString(),
      artistId: 'noll-studio',
      artistName: 'Noll Studio',
      artistGenre: 'Music',
      artistProfileUrl: null,
      thumbnailUrl: item.thumbnail_url || null,
    }));
    return { tracks: storageCards, storageItems, fallback: storageCards.length === 0 };
  }

  return { tracks, storageItems, fallback: tracks.length === 0 && storageItems.length === 0 };
}

export async function loadStaticArtistMedia(id: string): Promise<{ media: StaticArtistMedia[] }> {
  const mediaDb = await readDb('artist_media.json');
  const rows = mediaDb.rows.filter((m: unknown) => String((m as Record<string, unknown>).artist_id) === String(id));
  const media = rows.map((m: unknown) => {
    const r = m as Record<string, unknown>;
    return {
    id: String(r.id ?? ''),
    kind: r.kind as string | undefined,
    title: String(r.title ?? ''),
    album: (r.album as string | null) ?? null,
    fileName: (r.file_name as string | null) ?? null,
    fileUrl: withBasePath((r.file_url as string | null) ?? null),
    thumbnailUrl: withBasePath((r.thumbnail_url as string | null) ?? null),
    featuredArtistName: (r.featured_artist_name as string | null) ?? null,
    featuredArtistId: (r.featured_artist_id as string | null) ?? null,
    downloadCount: Number(r.download_count || 0),
    createdAt: r.created_at as string | undefined,
    uploadedAt: r.created_at as string | undefined,
  } as StaticArtistMedia;
  });
  // fill tracksCount for the artist object lazily not needed here
  return { media };
}