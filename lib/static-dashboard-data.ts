/* eslint-disable @typescript-eslint/no-explicit-any */
// Client-side helpers for loading dashboard data from the static JSON files
// shipped with the GitHub Pages build (the db/ directory copied to public/db/).
// These mirror the API response shapes used by the dashboard so the UI can
// render real data even though the API routes are not available statically.

const basePath = process.env.NEXT_PUBLIC_BASE_PATH || '';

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
  const [artistsDb, mediaDb, membersDb, storageDb, historyDb, regionsDb] = await Promise.all([
    readDb('artists.json'),
    readDb('artist_media.json'),
    readDb('members.json'),
    readDb('storage_items.json'),
    readDb('activity_logs.json'),
    readDb('download_regions.json'),
  ]);

  const mediaRows = mediaDb.rows;
  const artists: Record<string, unknown>[] = artistsDb.rows.map((row: any) => ({
    id: row.id,
    name: row.name,
    genre: row.genre,
    tracksCount: mediaRows.filter((m: any) => m.artist_id === row.id && m.kind === 'track').length,
    totalDownloads: Number(row.total_downloads || 0),
    status: row.status || 'Active',
    profileUrl: row.profile_url || null,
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

  const history = historyDb.rows.map((row: any) => ({
    id: row.id,
    action: row.action,
    entityType: row.entity_type,
    entityId: row.entity_id,
    description: row.description,
    createdAt: row.created_at,
  }));

  const storageItems = storageDb.rows.map((row: any) => ({
    id: row.id,
    title: row.title,
    type: row.type,
    file_url: row.file_url,
    thumbnail_url: row.thumbnail_url,
    source: row.source,
    created_at: row.created_at,
  }));

  const regions = regionsDb.rows.map((row: any) => ({
    name: String(row.region),
    downloads: Number(row.download_count || 0),
  }));

  return {
    artists,
    members,
    totalUploads,
    history,
    storageItems,
    driveStorage: null,
    driveStorageError: '',
    driveStorageEntries: [],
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
    followers: Number(stored.followers || 0),
    total_downloads: Number(stored.totalDownloads ?? stored.total_downloads ?? 0),
    total_plays: Number(stored.totalPlays ?? stored.total_plays ?? 0),
    featured_track: stored.featuredTrack ?? stored.featured_track ?? '',
    monthly_listeners: Number(stored.monthlyListeners ?? stored.monthly_listeners ?? 0),
    banner_url: stored.bannerUrl ?? stored.banner_url ?? null,
    profile_url: stored.profileUrl ?? stored.profile_url ?? null,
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
      followers: Number(row.followers || 0),
      totalDownloads: Number(row.total_downloads || 0),
      totalPlays: Number(row.total_plays || 0),
      featuredTrack: row.featured_track || '',
      monthlyListeners: Number(row.monthly_listeners || 0),
      bannerUrl: row.banner_url || null,
      profileUrl: row.profile_url || null,
    },
  };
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
    fileUrl: (r.file_url as string | null) ?? null,
    thumbnailUrl: (r.thumbnail_url as string | null) ?? null,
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