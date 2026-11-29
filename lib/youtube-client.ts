import { ClientType, Innertube } from 'youtubei.js';

let youtubeClientPromise: Promise<Innertube> | undefined;

export function getYoutubeClient() {
  youtubeClientPromise ??= Innertube.create({
    client_type: ClientType.ANDROID_VR,
    retrieve_player: true,
  });
  return youtubeClientPromise;
}

export function isYoutubeVideoId(value: string) {
  return /^[a-zA-Z0-9_-]{11}$/.test(value);
}

export interface YoutubeFormatInfo {
  itag: number;
  mime_type: string;
  quality_label?: string;
  quality?: string;
  width?: number;
  height?: number;
  bitrate: number;
  average_bitrate?: number;
  content_length?: number;
  has_audio: boolean;
  has_video: boolean;
}

export function getFormatExtension(format: YoutubeFormatInfo) {
  const subtype = format.mime_type.split(';')[0]?.split('/')[1]?.toLowerCase() || 'mp4';
  if (subtype.includes('webm')) return 'webm';
  if (subtype.includes('mpegurl')) return 'm3u8';
  if (subtype.includes('mp4')) return format.has_video ? 'mp4' : 'm4a';
  if (subtype.includes('ogg')) return 'ogg';
  if (subtype.includes('3gpp')) return '3gp';
  return subtype.replace(/[^a-z0-9]/g, '') || 'mp4';
}

export function getFormatKind(format: YoutubeFormatInfo) {
  if (format.has_video && format.has_audio) return 'video+audio';
  if (format.has_video) return 'video';
  return 'audio';
}

export function getFormatLabel(format: YoutubeFormatInfo) {
  const kind = getFormatKind(format);
  const quality = format.quality_label || format.quality || (format.height ? `${format.height}p` : 'Audio');
  const codec = format.mime_type.match(/codecs="([^"]+)"/)?.[1]?.split(',')[0] || '';
  return `${quality} · ${kind}${codec ? ` · ${codec}` : ''}`;
}
