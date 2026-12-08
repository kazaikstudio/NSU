import { NextResponse } from 'next/server';
import { getLocalUploadUsage, saveFileLocally, type MediaStorageUsage } from '@/lib/local-storage';
import { getConfiguredStorageEntries, uploadToBucket } from '@/lib/railway-storage';
import { recordActivity } from '@/lib/activity';
import {
  getInMemoryStorageItems,
  pushInMemoryStorageItem,
  type HomepageMediaCategory,
  type PictureCategory,
} from '@/lib/storage-items';
import pool from '@/lib/db';
import { shouldTranscodeVideo, transcodeVideoToStreamable } from '@/lib/video-transcode';

export const runtime = 'nodejs';
export const maxDuration = 300;

let storageTablesReady: Promise<void> | null = null;

async function ensureStorageTable() {
  if (!storageTablesReady) {
    storageTablesReady = (async () => {
      const client = await pool.connect();

      try {
        await client.query(`
          CREATE TABLE IF NOT EXISTS storage_items (
            id TEXT PRIMARY KEY,
            title TEXT NOT NULL,
            type TEXT NOT NULL,
            file_url TEXT NOT NULL,
            drive_file_id TEXT,
            thumbnail_url TEXT,
            thumbnail_drive_file_id TEXT,
            homepage_category TEXT,
            picture_category TEXT,
            source TEXT NOT NULL DEFAULT 'talk-show',
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
          )
        `);

        await client.query(`
          ALTER TABLE storage_items
          ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'talk-show'
        `);
        await client.query(`ALTER TABLE storage_items ADD COLUMN IF NOT EXISTS thumbnail_url TEXT`);
        await client.query(`ALTER TABLE storage_items ADD COLUMN IF NOT EXISTS drive_file_id TEXT`);
        await client.query(`ALTER TABLE storage_items ADD COLUMN IF NOT EXISTS thumbnail_drive_file_id TEXT`);
        await client.query(`ALTER TABLE storage_items ADD COLUMN IF NOT EXISTS homepage_category TEXT`);
        await client.query(`ALTER TABLE storage_items ADD COLUMN IF NOT EXISTS picture_category TEXT`);
      } finally {
        client.release();
      }
    })();
    storageTablesReady = storageTablesReady.catch((error) => {
      storageTablesReady = null;
      throw error;
    });
  }

  await storageTablesReady;
}

async function loadStorageItems(isTalkShowFilter: boolean, isPrimaryFilter: boolean) {
  try {
    await ensureStorageTable();

    let queryText = `
      SELECT id, title, type, file_url AS "fileUrl", thumbnail_url AS "thumbnailUrl", homepage_category AS "homepageCategory", picture_category AS "pictureCategory", source, created_at AS "createdAt"
      FROM storage_items`;
    const queryParams: string[] = [];

    if (isTalkShowFilter || isPrimaryFilter) {
      queryText += `\n      WHERE source = $1`;
      queryParams.push(isTalkShowFilter ? 'talk-show' : 'primary');
    }

    queryText += `\n      ORDER BY created_at DESC`;
    const { rows } = await pool.query(queryText, queryParams);

    return {
      items: rows.map((row) => ({
        id: row.id,
        title: row.title,
        type: row.type,
        file_url: row.fileUrl,
        thumbnail_url: row.thumbnailUrl,
        homepage_category: row.homepageCategory,
        picture_category: row.pictureCategory,
        source: row.source,
        created_at: row.createdAt,
      })),
    };
  } catch (error) {
    console.warn('Falling back to the in-memory storage list because PostgreSQL is unavailable', error);
    return {
      items: getInMemoryStorageItems().slice().reverse().map((item) => ({
        id: item.id,
        title: item.title,
        type: item.type,
        file_url: item.file_url || item.fileUrl || '',
        thumbnail_url: item.thumbnail_url || null,
        homepage_category: item.homepage_category || null,
        picture_category: item.picture_category || null,
        source: item.source || 'talk-show',
        created_at: item.created_at || item.createdAt,
      })),
    };
  }
}

async function loadStorageUsage() {
  try {
    const [localUsage, bucketEntries] = await Promise.all([
      getLocalUploadUsage(),
      getConfiguredStorageEntries(),
    ]);
    const bucketUsed = bucketEntries.reduce((total, entry) => total + entry.used, 0);
    const bucketUsedInDrive = bucketEntries.reduce((total, entry) => total + entry.usedInDrive, 0);
    const bucketUsedInTrash = bucketEntries.reduce((total, entry) => total + entry.usedInTrash, 0);
    const mediaStorageUsage: MediaStorageUsage = bucketEntries.reduce(
      (total, entry) => ({
        audios: total.audios + (entry.mediaUsage?.audios || 0),
        videos: total.videos + (entry.mediaUsage?.videos || 0),
        pictures: total.pictures + (entry.mediaUsage?.pictures || 0),
      }),
      { ...localUsage.mediaUsage },
    );
    const localEntry = {
      label: 'Local uploads',
      used: localUsage.used,
      limit: null,
      usedInDrive: localUsage.used,
      usedInTrash: 0,
    };

    return {
      driveStorage: {
        used: localUsage.used + bucketUsed,
        limit: null,
        usedInDrive: localUsage.used + bucketUsedInDrive,
        usedInTrash: bucketUsedInTrash,
      },
      driveStorageError: '',
      driveStorageEntries: [localEntry, ...bucketEntries],
      mediaStorageUsage,
    };
  } catch (error) {
    return {
      driveStorage: null,
      driveStorageError: error instanceof Error ? error.message : String(error),
      driveStorageEntries: [],
      mediaStorageUsage: null,
    };
  }
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const sourceFilter = url.searchParams.get('source')?.trim().toLowerCase();
  const isTalkShowFilter = sourceFilter === 'talk-show';
  const isPrimaryFilter = sourceFilter === 'primary';

  const [storageResult, usageResult] = await Promise.all([
    loadStorageItems(isTalkShowFilter, isPrimaryFilter),
    loadStorageUsage(),
  ]);

  return NextResponse.json({
    items: storageResult.items,
    driveStorage: usageResult.driveStorage,
    driveStorageError: usageResult.driveStorageError,
    driveStorageEntries: usageResult.driveStorageEntries,
    mediaStorageUsage: usageResult.mediaStorageUsage,
  });
}

export async function POST(request: Request) {
  const isMultipart = request.headers.get('content-type')?.includes('multipart/form-data');

  let title = '';
  let type = 'music';
  let fileUrl = '';
  let uploadedFile: File | null = null;
  let uploadedThumbnail: File | null = null;
  let source = 'talk-show';
  let homepageCategory: HomepageMediaCategory | null = null;
  let pictureCategory: PictureCategory | null = null;

  if (isMultipart) {
    const formData = await request.formData();
    const titleCandidate = formData.get('title');
    title = typeof titleCandidate === 'string' ? titleCandidate.trim() : '';
    const typeCandidate = formData.get('type');
    type = typeof typeCandidate === 'string' ? typeCandidate : 'music';
    const fileUrlCandidate = formData.get('fileUrl');
    fileUrl = typeof fileUrlCandidate === 'string' ? fileUrlCandidate : '';
    const sourceCandidate = formData.get('source');
    const normalizedSource = typeof sourceCandidate === 'string' ? sourceCandidate.trim().toLowerCase() : '';
    if (normalizedSource === 'primary' || normalizedSource === 'talk-show') {
      source = normalizedSource;
    }
    const categoryCandidate = formData.get('homepageCategory');
    if (categoryCandidate !== null) {
      if (categoryCandidate !== 'official-videos' && categoryCandidate !== 'hot-comedies') {
        return NextResponse.json({ error: 'Invalid homepage category' }, { status: 400 });
      }
      homepageCategory = categoryCandidate;
    }
    const pictureCategoryCandidate = formData.get('pictureCategory');
    if (pictureCategoryCandidate !== null) {
      if (pictureCategoryCandidate !== 'pictures' && pictureCategoryCandidate !== 'artwork') {
        return NextResponse.json({ error: 'Invalid picture category' }, { status: 400 });
      }
      pictureCategory = pictureCategoryCandidate;
    }
    const fileCandidate = formData.get('file');
    uploadedFile = fileCandidate instanceof File ? fileCandidate : null;
    const thumbnailCandidate = formData.get('thumbnail');
    uploadedThumbnail = thumbnailCandidate instanceof File ? thumbnailCandidate : null;
  } else {
    const body = await request.json().catch(() => ({}));
    title = typeof body?.title === 'string' ? body.title.trim() : '';
    type = typeof body?.type === 'string' ? body.type : 'music';
    fileUrl = typeof body?.fileUrl === 'string' ? body.fileUrl : '';
    const sourceCandidate = typeof body?.source === 'string' ? body.source.trim().toLowerCase() : '';
    if (sourceCandidate === 'primary' || sourceCandidate === 'talk-show') {
      source = sourceCandidate;
    }
    if (body?.homepageCategory !== undefined) {
      if (body.homepageCategory !== 'official-videos' && body.homepageCategory !== 'hot-comedies') {
        return NextResponse.json({ error: 'Invalid homepage category' }, { status: 400 });
      }
      homepageCategory = body.homepageCategory;
    }
    if (body?.pictureCategory !== undefined && body.pictureCategory !== null) {
      if (body.pictureCategory !== 'pictures' && body.pictureCategory !== 'artwork') {
        return NextResponse.json({ error: 'Invalid picture category' }, { status: 400 });
      }
      pictureCategory = body.pictureCategory;
    }
  }

  if (!title) {
    return NextResponse.json({ error: 'Title is required' }, { status: 400 });
  }

  let publicUrl = fileUrl;
  let uploadedDriveFileId: string | null = null;
  let thumbnailUrl: string | null = null;
  let thumbnailDriveFileId: string | null = null;
  let uploadError: string | null = null;
  const isVideoUpload = type.toLowerCase() === 'video' ||
    Boolean(uploadedFile && (
      uploadedFile.type.toLowerCase().startsWith('video/') ||
      /\.(mp4|webm|mov|avi|mkv)$/i.test(uploadedFile.name)
    ));

  if (uploadedFile) {
    const originalBytes = await uploadedFile.arrayBuffer();
    const originalExtension = uploadedFile.name.match(/\.[a-z0-9]+$/i)?.[0] || '';
    let storageName = /\.[a-z0-9]+$/i.test(title)
      ? title
      : `${title || uploadedFile.name}${originalExtension}`;
    let mimeType = uploadedFile.type || 'application/octet-stream';
    let bytesToStore: ArrayBuffer = originalBytes;
    const normalizedType = type.toLowerCase();
    const useLocalStorage = normalizedType === 'image' ||
      isVideoUpload ||
      uploadedFile.type.toLowerCase().startsWith('image/');

    if (shouldTranscodeVideo(uploadedFile.name, uploadedFile.type, originalBytes.byteLength)) {
      const transcodedVideo = await transcodeVideoToStreamable(originalBytes, storageName);
      if (transcodedVideo) {
        storageName = transcodedVideo.name;
        mimeType = transcodedVideo.mimeType;
        bytesToStore = transcodedVideo.bytes.slice().buffer as ArrayBuffer;
      }
    }

    if (useLocalStorage) {
      const localFile = await saveFileLocally({
        name: storageName,
        mimeType,
        bytes: bytesToStore,
        folder: isVideoUpload ? 'videos' : undefined,
      });
      publicUrl = localFile.publicUrl;
    } else {
      try {
        const storageFile = await uploadToBucket({
          name: storageName,
          mimeType,
          bytes: bytesToStore,
        });

        publicUrl = storageFile.publicUrl;
        uploadedDriveFileId = storageFile.id;
      } catch (error) {
        uploadError = error instanceof Error ? error.message : String(error);
        console.warn('Bucket upload failed, falling back to local storage', uploadError);
        const localFile = await saveFileLocally({
          name: storageName,
          mimeType,
          bytes: bytesToStore,
          folder: isVideoUpload ? 'videos' : undefined,
        });
        publicUrl = localFile.publicUrl;
      }
    }
  }

  if (uploadedThumbnail) {
    try {
      if (!uploadedThumbnail.type.startsWith('image/')) {
        throw new Error('Generated thumbnail is not a valid image.');
      }
      const thumbnailUpload = {
        name: `video-thumbnail-${Date.now()}-${uploadedThumbnail.name}`,
        mimeType: uploadedThumbnail.type,
        bytes: await uploadedThumbnail.arrayBuffer(),
      };
      if (type.toLowerCase() === 'image' || isVideoUpload ||
        uploadedFile?.type.toLowerCase().startsWith('image/') ||
        uploadedFile?.type.toLowerCase().startsWith('video/') ||
        (uploadedFile && /\.(mp4|webm|mov|avi|mkv)$/i.test(uploadedFile.name))) {
        const localFile = await saveFileLocally({
          ...thumbnailUpload,
          folder: isVideoUpload ? 'videos' : undefined,
        });
        thumbnailUrl = localFile.publicUrl;
      } else {
        const storageFile = await uploadToBucket(thumbnailUpload);
        thumbnailUrl = storageFile.publicUrl;
        thumbnailDriveFileId = storageFile.id;
      }
    } catch (error) {
      console.warn('Unable to upload generated video thumbnail', error);
    }
  }

  if (!publicUrl) {
    return NextResponse.json({ error: 'File URL or uploaded file is required' }, { status: 400 });
  }

  const item = {
    id: `storage-local-${Date.now()}`,
    title,
    type,
    file_url: publicUrl,
    created_at: new Date().toISOString(),
  };

  try {
    await ensureStorageTable();

    const id = `storage-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const result = await pool.query(
      `
        INSERT INTO storage_items (id, title, type, file_url, drive_file_id, source, thumbnail_url, thumbnail_drive_file_id, homepage_category, picture_category)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
        RETURNING id, title, type, file_url AS "fileUrl", thumbnail_url AS "thumbnailUrl", homepage_category AS "homepageCategory", picture_category AS "pictureCategory", source, created_at AS "createdAt"
      `,
      [id, title, type, publicUrl, uploadedDriveFileId, source, thumbnailUrl, thumbnailDriveFileId, homepageCategory, pictureCategory]
    );

    const row = result.rows[0];
    await recordActivity({
      action: 'created',
      entityType: 'storage_item',
      entityId: row.id,
      description: `Added storage record ${row.title}`,
    });

    return NextResponse.json({
      item: {
        id: row.id,
        title: row.title,
        type: row.type,
        file_url: row.fileUrl,
        thumbnail_url: row.thumbnailUrl,
        homepage_category: row.homepageCategory,
        picture_category: row.pictureCategory,
        source: row.source,
        created_at: row.createdAt,
      },
      uploadError,
    });
  } catch (error) {
    console.warn('Falling back to a local storage response because PostgreSQL is unavailable', error);
    const persistedItem = {
      id: item.id,
      title: item.title,
      type: item.type,
      fileUrl: item.file_url,
      homepage_category: homepageCategory,
      picture_category: pictureCategory,
      source,
      createdAt: item.created_at,
    };
    pushInMemoryStorageItem(persistedItem);
    return NextResponse.json({ item: persistedItem, uploadError });
  }
}
