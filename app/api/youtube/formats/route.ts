import { NextResponse } from 'next/server';
import {
  getFormatExtension,
  getFormatKind,
  getFormatLabel,
  getYoutubeClient,
  isYoutubeVideoId,
  type YoutubeFormatInfo,
} from '@/lib/youtube-client';
import { resolveAllowedOrigin } from '@/lib/request-origin';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const revalidate = 0;

function withCors(response: NextResponse, request: Request) {
  const allowOrigin = resolveAllowedOrigin(request.headers.get('origin'));
  response.headers.set('Access-Control-Allow-Origin', allowOrigin);
  response.headers.set('Access-Control-Allow-Methods', 'GET, OPTIONS');
  response.headers.set('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  response.headers.set('Access-Control-Allow-Credentials', 'true');
  return response;
}

export async function OPTIONS(request: Request) {
  return withCors(new NextResponse(null, { status: 204 }), request);
}

export async function GET(request: Request) {
  const id = new URL(request.url).searchParams.get('id')?.trim() || '';

  if (!isYoutubeVideoId(id)) {
    return withCors(
      NextResponse.json({ error: 'Invalid YouTube video ID.' }, { status: 400 }),
      request,
    );
  }

  try {
    const youtube = await getYoutubeClient();
    const info = await youtube.getBasicInfo(id);

    if (info.playability_status?.status === 'LOGIN_REQUIRED') {
      throw new Error('This video requires sign-in and cannot be downloaded here.');
    }

    const rawFormats = [
      ...(info.streaming_data?.formats ?? []),
      ...(info.streaming_data?.adaptive_formats ?? []),
    ] as unknown as YoutubeFormatInfo[];

    const seen = new Set<string>();
    const formats = rawFormats
      .filter((format) => format.has_audio || format.has_video)
      .filter((format) => {
        const key = `${format.itag}-${getFormatExtension(format)}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .map((format) => {
        const extension = getFormatExtension(format);
        return {
          itag: format.itag,
          label: getFormatLabel(format),
          kind: getFormatKind(format),
          mimeType: format.mime_type,
          extension,
          outputBitrate: format.average_bitrate
            ? Math.round(format.average_bitrate / 1000)
            : undefined,
          codec: format.mime_type.match(/codecs="([^"]+)"/)?.[1] || '',
          size: format.content_length && format.content_length > 0 ? format.content_length : null,
          bitrate: format.bitrate || format.average_bitrate || 0,
        };
      })
      .sort((a, b) => {
        const rank = (kind: string) => (kind === 'video+audio' ? 0 : kind === 'video' ? 1 : 2);
        return rank(a.kind) - rank(b.kind) || b.bitrate - a.bitrate;
      })
      .slice(0, 40);

    if (!formats.length) {
      throw new Error('No downloadable formats are available for this video.');
    }

    return withCors(
      NextResponse.json({
        title: info.basic_info?.title || id,
        videoId: id,
        formats,
      }),
      request,
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unable to fetch YouTube formats.';
    console.warn('YouTube formats failed:', message);

    return withCors(
      NextResponse.json({ error: message }, { status: 502 }),
      request,
    );
  }
}
