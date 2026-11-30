import { promises as fs } from 'fs';
import path from 'path';
import { NextRequest, NextResponse } from 'next/server';
import { findLocalUploadFile, isInsideLocalUploads } from '@/lib/local-storage';

export const runtime = 'nodejs';

const contentTypeByExtension: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.mp4': 'video/mp4',
  '.m4a': 'audio/mp4',
  '.pdf': 'application/pdf',
  '.txt': 'text/plain; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
};

export async function GET(request: NextRequest, context: { params: Promise<{ path?: string[] }> }) {
  const { path: routeParts } = await context.params;
  const requestedPath = routeParts?.join('/') || '';

  if (!requestedPath) {
    return NextResponse.json({ error: 'Missing file path' }, { status: 400 });
  }

  // Legacy uploads live directly under /uploads; new uploads live in the
  // Storage/Pic, Storage/Audios and Storage/videos folders.
  const legacyDir = path.join(process.cwd(), 'uploads');
  const legacyPath = path.normalize(path.join(legacyDir, requestedPath));
  const isInsideLegacy = (() => {
    const relative = path.relative(path.normalize(legacyDir), legacyPath);
    return relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
  })();

  const filePath = isInsideLegacy && (await fs.stat(legacyPath).then((stat) => stat.isFile()).catch(() => false))
    ? legacyPath
    : await findLocalUploadFile(requestedPath);

  if (!filePath || (!isInsideLocalUploads(filePath) && !isInsideLegacy)) {
    return NextResponse.json({ error: 'Invalid file path' }, { status: 400 });
  }

  try {
    const fileBuffer = await fs.readFile(filePath);
    const extension = path.extname(filePath).toLowerCase();

    const headers = new Headers();
    headers.set('Content-Type', contentTypeByExtension[extension] || 'application/octet-stream');
    headers.set('Cache-Control', 'public, max-age=3600');

    return new NextResponse(fileBuffer, { status: 200, headers });
  } catch {
    return NextResponse.json({ error: 'File not found' }, { status: 404 });
  }
}
