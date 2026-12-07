import { promises as fs } from 'fs';
import path from 'path';
import { randomUUID } from 'crypto';

export type LocalUpload = {
  name: string;
  mimeType: string;
  bytes: ArrayBuffer;
  folder?: LocalUploadFolder;
};

export type LocalUploadFolder = 'Pic' | 'Audios' | 'videos';

export const localUploadFolders: LocalUploadFolder[] = ['Pic', 'Audios', 'videos'];

export type MediaStorageUsage = {
  audios: number;
  videos: number;
  pictures: number;
};

const extensionByMimeType: Record<string, string> = {
  'audio/aac': '.aac',
  'audio/flac': '.flac',
  'audio/mp4': '.m4a',
  'audio/mpeg': '.mp3',
  'audio/ogg': '.ogg',
  'audio/wav': '.wav',
  'image/avif': '.avif',
  'image/gif': '.gif',
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'video/mp4': '.mp4',
  'video/quicktime': '.mov',
  'video/webm': '.webm',
};

function getMediaCategory(filePath: string, root: string): keyof MediaStorageUsage {
  const relativePath = path.relative(root, filePath);
  const rootFolder = path.basename(root).toLowerCase();
  const firstFolder = relativePath.split(path.sep)[0]?.toLowerCase();
  const folder = ['pic', 'pics', 'picture', 'pictures', 'images', 'members'].includes(rootFolder)
    ? rootFolder
    : firstFolder;
  const extension = path.extname(filePath).toLowerCase();

  if (['audio', 'audios', 'music'].includes(folder || '') || ['.aac', '.flac', '.m4a', '.mp3', '.ogg', '.wav'].includes(extension)) {
    return 'audios';
  }
  if (['video', 'videos'].includes(folder || '') || ['.avi', '.mkv', '.mov', '.mp4', '.webm'].includes(extension)) {
    return 'videos';
  }
  return 'pictures';
}

function sanitizeLocalFileName(name: string) {
  return name
    .replace(/\\/g, '-')
    .replace(/\s+/g, '-')
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 80) || 'upload';
}

export function getLocalUploadsDir() {
  const configured = process.env.LOCAL_UPLOAD_DIR && process.env.LOCAL_UPLOAD_DIR.trim();
  return configured || path.join(process.cwd(), 'Storage');
}

export async function getLocalUploadUsage(
  directories = [getLocalUploadsDir(), path.join(process.cwd(), 'uploads')],
) {
  const visitedFiles = new Set<string>();
  let files = 0;
  let used = 0;
  const mediaUsage: MediaStorageUsage = { audios: 0, videos: 0, pictures: 0 };

  async function visitDirectory(directory: string): Promise<void> {
    let entries;
    try {
      entries = await fs.readdir(directory, { withFileTypes: true });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
      throw error;
    }

    for (const entry of entries) {
      const filePath = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        await visitDirectory(filePath);
      } else if (entry.isFile()) {
        const resolvedFilePath = path.resolve(filePath);
        if (visitedFiles.has(resolvedFilePath)) continue;
        visitedFiles.add(resolvedFilePath);

        try {
          const stat = await fs.stat(filePath);
          files += 1;
          used += stat.size;
          mediaUsage[getMediaCategory(filePath, directory)] += stat.size;
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
        }
      }
    }
  }

  for (const directory of new Set(directories.map((entry) => path.resolve(entry)))) {
    await visitDirectory(directory);
  }

  return { files, used, mediaUsage };
}

// Media is grouped by type so the files are easy to inspect on disk. Anything
// that is not recognised as audio or video goes into Pic.
export function resolveLocalUploadFolder(mimeType: string, name = ''): LocalUploadFolder {
  const mime = (mimeType || '').toLowerCase();
  const extension = path.extname(name || '').toLowerCase();

  if (mime.startsWith('video/') || ['.mp4', '.webm', '.mov', '.avi', '.mkv'].includes(extension)) {
    return 'videos';
  }

  if (mime.startsWith('audio/') || ['.mp3', '.wav', '.m4a', '.aac', '.ogg', '.flac'].includes(extension)) {
    return 'Audios';
  }

  return 'Pic';
}

export function isInsideLocalUploads(target: string) {
  const uploadsDir = path.normalize(getLocalUploadsDir());
  const relative = path.relative(uploadsDir, path.normalize(target));
  return relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

// Resolve a stored URL/path to a real file. New URLs contain the folder name
// (e.g. /api/uploads/Pic/photo.png); older bare filenames are looked up in
// each subfolder as a fallback.
export async function findLocalUploadFile(relativePath: string): Promise<string | null> {
  const uploadsDir = path.normalize(getLocalUploadsDir());
  const clean = relativePath.replace(/\\/g, '/').replace(/^\/+/, '');
  const candidates = [clean, ...localUploadFolders.map((folder) => `${folder}/${clean}`)];

  for (const candidate of candidates) {
    const filePath = path.normalize(path.join(uploadsDir, candidate));
    if (!isInsideLocalUploads(filePath)) continue;

    try {
      const stat = await fs.stat(filePath);
      if (stat.isFile()) return filePath;
    } catch {
      // Try the next candidate.
    }
  }

  return null;
}

export async function deleteLocalUpload(url: string | null | undefined) {
  if (!url?.startsWith('/api/uploads/')) return;
  const relativePath = decodeURIComponent(url.slice('/api/uploads/'.length));
  const filePath = await findLocalUploadFile(relativePath);
  if (filePath) {
    await fs.unlink(filePath).catch(() => {});
  }
}

export async function saveFileLocally(upload: LocalUpload) {
  const folder = upload.folder || resolveLocalUploadFolder(upload.mimeType, upload.name);
  const uploadDir = path.join(getLocalUploadsDir(), folder);
  await fs.mkdir(uploadDir, { recursive: true });

  const extension = path.extname(upload.name) || extensionByMimeType[upload.mimeType.toLowerCase()] || '';
  const baseName = sanitizeLocalFileName(path.basename(upload.name, extension));
  const fileName = `${Date.now()}-${randomUUID().slice(0, 8)}-${baseName}${extension}`;
  const filePath = path.join(uploadDir, fileName);
  await fs.writeFile(filePath, Buffer.from(upload.bytes));

  return {
    id: fileName,
    name: upload.name,
    mimeType: upload.mimeType,
    folder,
    publicUrl: `/api/uploads/${folder}/${fileName}`,
  };
}
