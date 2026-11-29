import { NextResponse } from 'next/server';
import {
  getFormatExtension,
  getFormatKind,
  getYoutubeClient,
  isYoutubeVideoId,
  type YoutubeFormatInfo,
} from '@/lib/youtube-client';
import {
  buildDownloadFilename,
  inferDownloadCategoryFromFilename,
  sanitizeDownloadFilename,
} from '@/lib/download';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const revalidate = 0;
export const maxDuration = 300;

function parseItag(value: string | null) {
  const itag = Number(value);
  return Number.isFinite(itag) && itag > 0 ? Math.trunc(itag) : 0;
}

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const id = params.get('id')?.trim() || '';
  const itag = parseItag(params.get('itag'));

  if (!isYoutubeVideoId(id) || !itag) {
    return NextResponse.json({ error: 'Invalid download request.' }, { status: 400 });
  }

  try {
    const youtube = await getYoutubeClient();
    const info = await youtube.getBasicInfo(id);

    if (info.playability_status?.status === 'LOGIN_REQUIRED') {
      throw new Error('This video requires sign-in and cannot be downloaded here.');
    }

    const format = info.chooseFormat({ itag }) as unknown as YoutubeFormatInfo;
    const extension = getFormatExtension(format);
    const kind = getFormatKind(format);
    const baseName = sanitizeDownloadFilename(info.basic_info?.title || id)
      .replace(/\.[^.]+$/, '')
      .trim() || id;
    const rawFileName = `${baseName}.${extension}`;
    const fileName = buildDownloadFilename(rawFileName, inferDownloadCategoryFromFilename(rawFileName));
    const stream = await info.download({ itag });

    if (kind === 'video' && !format.has_audio) {
      console.warn(`YouTube format ${itag} is video-only for ${id}.`);
    }

    const headers = new Headers({
      'Content-Type': format.mime_type.split(';')[0] || 'application/octet-stream',
      'Content-Disposition': `attachment; filename="${fileName}"`,
      'X-NSU-Filename': fileName,
      'X-NSU-Download-Code': `youtube-${itag}`,
      'Cache-Control': 'no-store',
    });
    if (format.content_length && format.content_length > 0) {
      headers.set('Content-Length', String(format.content_length));
    }

    return new Response(stream, { headers });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unable to download this YouTube video.';
    console.warn('YouTube download failed:', message);

    return NextResponse.json({ error: message }, { status: 502 });
  }
}
