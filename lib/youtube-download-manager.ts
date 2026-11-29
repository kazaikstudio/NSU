import { registerClientDownload } from './download-controls';
import { sanitizeDownloadFilename } from './download';

export interface YoutubeDownloadJob {
  title: string;
  videoId: string;
  itag: number;
  extension: string;
  outputBitrate?: number;
  totalBytes?: number;
}

interface DownloadStatus {
  status: 'downloading' | 'done' | 'error';
  title: string;
  error?: string;
  fileName?: string;
  progress?: number;
  paused?: boolean;
  downloadedBytes?: number;
  totalBytes?: number;
  sourceVideoId: string;
  sourceItag: number;
  sourceExtension: string;
  sourceOutputBitrate?: number;
}

interface ActiveJob {
  controller: AbortController;
  job: YoutubeDownloadJob;
  progress: number;
  downloadedBytes: number;
  totalBytes?: number;
  fileName: string;
}

type DownloadControlDetail = {
  title?: string;
  action?: 'pause' | 'resume' | 'cancel';
};

const activeJobs = new Map<string, ActiveJob>();
let controlsInstalled = false;

function getFileName(job: YoutubeDownloadJob) {
  const base = sanitizeDownloadFilename(job.title || job.videoId)
    .replace(/\.[^.]+$/, '')
    .trim();
  return `${base || job.videoId}.${job.extension || 'mp4'}`;
}

function emit(status: DownloadStatus) {
  if (typeof window === 'undefined') return;

  try {
    let previousEntries: Array<Record<string, unknown>> = [];
    try {
      const storedEntries = JSON.parse(window.localStorage.getItem('nsu-download-history') || '[]');
      if (Array.isArray(storedEntries)) previousEntries = storedEntries;
    } catch {
      // Ignore malformed history and continue with the current download.
    }

    const previousEntry = previousEntries.find((entry) => entry.title === status.title);
    const nextEntry = {
      ...previousEntry,
      id: previousEntry?.id || `${status.title}-${Date.now()}`,
      title: status.title,
      fileName: status.fileName ?? previousEntry?.fileName,
      status: status.status,
      progress: status.progress ?? previousEntry?.progress,
      downloadedBytes: status.downloadedBytes ?? previousEntry?.downloadedBytes,
      totalBytes: status.totalBytes ?? previousEntry?.totalBytes,
      paused: status.paused ?? false,
      sourceVideoId: status.sourceVideoId,
      sourceItag: status.sourceItag,
      sourceExtension: status.sourceExtension,
      sourceOutputBitrate: status.sourceOutputBitrate,
      createdAt: previousEntry?.createdAt || new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    window.localStorage.setItem(
      'nsu-download-history',
      JSON.stringify([
        nextEntry,
        ...previousEntries.filter((entry) => entry.title !== status.title),
      ].slice(0, 12)),
    );
  } catch {
    // History persistence is best-effort; the live download must keep running.
  }

  window.dispatchEvent(new CustomEvent<DownloadStatus>('nsu-download-status', { detail: status }));
}

export function installYoutubeDownloadControls() {
  if (controlsInstalled || typeof window === 'undefined') return;
  controlsInstalled = true;

  window.addEventListener('nsu-download-control', (event) => {
    const detail = (event as CustomEvent<DownloadControlDetail>).detail;
    if (!detail?.title || !detail.action) return;

    const active = activeJobs.get(detail.title);
    if (!active) return;

    emit({
      status: 'downloading',
      title: active.job.title,
      fileName: active.fileName,
      progress: active.progress,
      downloadedBytes: active.downloadedBytes,
      totalBytes: active.totalBytes ?? active.job.totalBytes,
      paused: detail.action === 'pause',
      sourceVideoId: active.job.videoId,
      sourceItag: active.job.itag,
      sourceExtension: active.job.extension,
      sourceOutputBitrate: active.job.outputBitrate,
    });
  });
}

export function controlYoutubeDownload(title: string, action: 'pause' | 'resume' | 'cancel') {
  if (typeof window === 'undefined') return;
  installYoutubeDownloadControls();
  window.dispatchEvent(new CustomEvent<DownloadControlDetail>('nsu-download-control', {
    detail: { title, action },
  }));
}

export function startYoutubeDownload(job: YoutubeDownloadJob) {
  installYoutubeDownloadControls();
  if (typeof window === 'undefined' || activeJobs.has(job.title)) return;

  const active: ActiveJob = {
    controller: new AbortController(),
    job,
    progress: 0,
    downloadedBytes: 0,
    totalBytes: job.totalBytes,
    fileName: getFileName(job),
  };
  activeJobs.set(job.title, active);
  void runDownload(active);
}

async function runDownload(active: ActiveJob) {
  const { job, controller } = active;
  const downloadControl = registerClientDownload(job.title, () => controller.abort());
  let lastReportedProgress = -1;

  try {
    const query = new URLSearchParams({
      id: job.videoId,
      itag: String(job.itag),
      output: job.extension,
      bitrate: String(job.outputBitrate || ''),
    });

    const response = await fetch(`/api/youtube/download?${query.toString()}`, {
      signal: controller.signal,
      cache: 'no-store',
    });

    if (!response.ok) {
      const payload = await response.json().catch(() => ({})) as { error?: string };
      throw new Error(payload.error || response.statusText || 'Unable to download this video.');
    }

    const reader = response.body?.getReader();
    if (!reader) throw new Error('Unable to start download.');

    const contentLength = Number(response.headers.get('content-length')) || 0;
    active.totalBytes = contentLength || job.totalBytes;

    const chunks: Uint8Array[] = [];
    let loaded = 0;

    while (true) {
      await downloadControl.waitUntilResumed();
      if (downloadControl.isCancelled()) return;

      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;

      chunks.push(value);
      loaded += value.length;
      active.downloadedBytes = loaded;

      const progress = active.totalBytes
        ? Math.min(100, Math.round((loaded / active.totalBytes) * 100))
        : undefined;
      if (typeof progress === 'number') active.progress = progress;

      if (!downloadControl.isPaused() && (progress === undefined || progress !== lastReportedProgress)) {
        lastReportedProgress = progress ?? -1;
        emit({
          status: 'downloading',
          title: job.title,
          fileName: active.fileName,
          progress,
          downloadedBytes: loaded,
          totalBytes: active.totalBytes,
          paused: false,
          sourceVideoId: job.videoId,
          sourceItag: job.itag,
          sourceExtension: job.extension,
          sourceOutputBitrate: job.outputBitrate,
        });
      }
    }

    if (downloadControl.isCancelled()) return;

    const blob = new Blob(chunks as BlobPart[], {
      type: response.headers.get('content-type') || (job.extension === 'm4a' ? 'audio/mp4' : 'video/mp4'),
    });
    const objectUrl = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = objectUrl;
    anchor.download = active.fileName;
    anchor.style.display = 'none';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);

    emit({
      status: 'done',
      title: job.title,
      fileName: active.fileName,
      progress: 100,
      downloadedBytes: blob.size,
      totalBytes: blob.size,
      paused: false,
      sourceVideoId: job.videoId,
      sourceItag: job.itag,
      sourceExtension: job.extension,
      sourceOutputBitrate: job.outputBitrate,
    });
  } catch (error) {
    if (downloadControl.isCancelled() || (error instanceof Error && error.name === 'AbortError')) return;

    emit({
      status: 'error',
      title: job.title,
      fileName: active.fileName,
      error: error instanceof Error ? error.message : 'Unable to download this format.',
      progress: active.progress,
      downloadedBytes: active.downloadedBytes,
      totalBytes: active.totalBytes ?? job.totalBytes,
      paused: false,
      sourceVideoId: job.videoId,
      sourceItag: job.itag,
      sourceExtension: job.extension,
      sourceOutputBitrate: job.outputBitrate,
    });
  } finally {
    activeJobs.delete(job.title);
    downloadControl.unregister();
  }
}
