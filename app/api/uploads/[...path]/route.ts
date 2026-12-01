import { promises as fs } from 'fs';
import path from 'path';
import { NextRequest, NextResponse } from 'next/server';
import { findLocalUploadFile } from '@/lib/local-storage';

export const runtime = 'nodejs';

const contentTypeByExtension: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.ogg': 'audio/ogg',
  '.flac': 'audio/flac',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.avi': 'video/x-msvideo',
  '.mkv': 'video/x-matroska',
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

  const filePath = await findLocalUploadFile(requestedPath);
  if (!filePath) {
    return NextResponse.json({ error: 'File not found' }, { status: 404 });
  }

  try {
    const extension = path.extname(filePath).toLowerCase();
    const stat = await fs.stat(filePath);
    const range = request.headers.get('range');

    const headers = new Headers();
    headers.set('Content-Type', contentTypeByExtension[extension] || 'application/octet-stream');
    headers.set('Cache-Control', 'public, max-age=3600');
    headers.set('Accept-Ranges', 'bytes');

    if (!range) {
      headers.set('Content-Length', String(stat.size));
      return new NextResponse(await fs.readFile(filePath), { status: 200, headers });
    }

    const match = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (!match || (!match[1] && !match[2])) {
      headers.set('Content-Range', `bytes */${stat.size}`);
      return new NextResponse(null, { status: 416, headers });
    }

    const start = match[1] ? Number(match[1]) : Math.max(0, stat.size - Number(match[2]));
    const end = match[2] ? Math.min(Number(match[2]), stat.size - 1) : stat.size - 1;
    if (!Number.isSafeInteger(start) || start < 0 || start > end || start >= stat.size) {
      headers.set('Content-Range', `bytes */${stat.size}`);
      return new NextResponse(null, { status: 416, headers });
    }

    const file = await fs.open(filePath, 'r');
    try {
      const buffer = Buffer.alloc(end - start + 1);
      await file.read(buffer, 0, buffer.length, start);
      headers.set('Content-Length', String(buffer.length));
      headers.set('Content-Range', `bytes ${start}-${end}/${stat.size}`);
      return new NextResponse(buffer, { status: 206, headers });
    } finally {
      await file.close();
    }
  } catch {
    return NextResponse.json({ error: 'File not found' }, { status: 404 });
  }
}
