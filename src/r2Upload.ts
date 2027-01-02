import { apiUrl } from './apiBase';
import { compressImageForFolder } from './imageCompress';

export const R2_UPLOAD_WORKER_URL = (
  import.meta.env.VITE_R2_UPLOAD_WORKER_URL || 'https://vjemma-upload.piwantonny.workers.dev'
)
  .trim()
  .replace(/\/upload\/?$/i, '')
  .replace(/\/+$/, '');

const rawEnvBucket = (import.meta.env.VITE_R2_BUCKET || '').trim();
export const R2_BUCKET_NAME =
  !rawEnvBucket || rawEnvBucket === 'vj-emma-movies' ? 'vjemma-movies' : rawEnvBucket;

export const R2_CHUNK_SIZE = 5 * 1024 * 1024; // 5 MiB chunks (R2 S3 multipart minimum — faster resume on slow internet)
export const R2_MAX_FILE_BYTES = 10 * 1024 * 1024 * 1024; // 10 GB max

interface NetworkInformationLike {
  saveData?: boolean;
  effectiveType?: string;
  downlink?: number;
}

export function getNetworkSaverHint(): boolean {
  if (typeof navigator === 'undefined') return false;
  const conn = (navigator as Navigator & { connection?: NetworkInformationLike }).connection;
  if (!conn) return false;
  if (conn.saveData) return true;
  if (conn.effectiveType === 'slow-2g' || conn.effectiveType === '2g' || conn.effectiveType === '3g') {
    return true;
  }
  if (typeof conn.downlink === 'number' && conn.downlink > 0 && conn.downlink < 1.5) {
    return true;
  }
  return false;
}

function resolveAdaptiveUploadWorkers(remainingParts: number): number {
  if (remainingParts <= 1) return 1;
  if (typeof navigator === 'undefined') return Math.min(3, remainingParts);
  const conn = (navigator as Navigator & { connection?: NetworkInformationLike }).connection;
  if (conn) {
    // On very slow 2G/save-data uplinks, 1 steady chunk stream avoids mutual timeouts
    if (
      conn.saveData ||
      conn.effectiveType === 'slow-2g' ||
      conn.effectiveType === '2g' ||
      (typeof conn.downlink === 'number' && conn.downlink > 0 && conn.downlink < 1.0)
    ) {
      return 1;
    }
    if (conn.effectiveType === '3g' || (typeof conn.downlink === 'number' && conn.downlink < 5)) {
      return Math.min(2, remainingParts);
    }
    if (conn.effectiveType === '4g' && typeof conn.downlink === 'number' && conn.downlink >= 15) {
      return Math.min(6, remainingParts);
    }
    if (conn.effectiveType === '4g' && typeof conn.downlink === 'number' && conn.downlink >= 5) {
      return Math.min(4, remainingParts);
    }
  }
  return Math.min(3, remainingParts);
}

const ALLOWED_EXTENSIONS = new Set([
  '.mp4',
  '.mkv',
  '.avi',
  '.mov',
  '.webm',
  '.m4v',
  '.flv',
  '.wmv',
  '.3gp',
  '.ts',
  '.ogg',
  '.ogv',
  '.mpeg',
  '.mpg',
  '.m3u8',
  '.mp3',
  '.jpg',
  '.jpeg',
  '.png',
  '.webp',
]);

let adminAuthTokenForUpload: string | null = null;

export function setR2UploadAuthToken(token: string | null): void {
  adminAuthTokenForUpload = token ? token.trim() : null;
}

function resolveStoredUploadToken(): string | null {
  if (adminAuthTokenForUpload) return adminAuthTokenForUpload;
  if (typeof window === 'undefined') return null;
  try {
    const tok =
      window.localStorage.getItem('vjemma_token') ||
      window.sessionStorage.getItem('vjemma_token') ||
      '';
    return tok.trim() || null;
  } catch {
    return null;
  }
}

function getUploadAuthHeaders(extra: Record<string, string> = {}): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Requested-With': 'XMLHttpRequest',
    ...extra,
  };
  const tok = resolveStoredUploadToken();
  if (tok) {
    headers.Authorization = `Bearer ${tok}`;
  }
  return headers;
}

export function isSafeHttpUrl(url?: string): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function sanitizeUploadFileName(fileName: string, folder: string): string {
  const cleanFolder = folder.replace(/[^a-zA-Z0-9_-]/g, '') || 'movies';
  const cleanName = (fileName || 'file')
    .trim()
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .replace(/_+/g, '_');
  return `${cleanFolder}_${Date.now()}_${cleanName || 'upload.bin'}`;
}

export function validateUploadFile(file: File): string | null {
  if (!file) return 'No file selected.';
  if (file.size > R2_MAX_FILE_BYTES) {
    return `File is too large (${formatBytesShort(file.size)}). Max allowed is 10 GB.`;
  }
  const match = (file.name || '').trim().toLowerCase().match(/\.[a-z0-9]+$/);
  const ext = match ? match[0] : '';
  if (!ext || !ALLOWED_EXTENSIONS.has(ext)) {
    return `Unsupported file format "${ext || 'unknown'}". Supported: .mp4, .mkv, .avi, .mov, .webm, .flv, .wmv, .3gp, .ts, .mp3, .jpg, .png, .webp.`;
  }
  return null;
}

export function formatBytesShort(bytes?: number): string {
  if (bytes === undefined || bytes === null || !Number.isFinite(bytes) || bytes < 0) return '';
  if (bytes === 0) return '0 MB';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function formatMbShort(bytes?: number): string {
  if (bytes === undefined || bytes === null || !Number.isFinite(bytes) || bytes <= 0) return '0MB';
  const mb = bytes / (1024 * 1024);
  if (mb >= 1024) return `${(mb / 1024).toFixed(2)}GB`;
  return mb >= 10 ? `${Math.round(mb)}MB` : `${mb.toFixed(1)}MB`;
}

export function formatSpeedShort(bytesPerSec?: number): string {
  if (!bytesPerSec || !Number.isFinite(bytesPerSec) || bytesPerSec <= 0) return '';
  if (bytesPerSec < 1024 * 1024) return `${(bytesPerSec / 1024).toFixed(0)} KB/s`;
  return `${(bytesPerSec / (1024 * 1024)).toFixed(1)} MB/s`;
}

export function formatEtaShort(seconds?: number | null): string {
  if (seconds === undefined || seconds === null || !Number.isFinite(seconds) || seconds <= 0) return '';
  const s = Math.ceil(seconds);
  if (s < 60) return `${s}s left`;
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  if (mins < 60) return `${mins}m ${rem}s left`;
  const hrs = Math.floor(mins / 60);
  return `${hrs}h ${mins % 60}m left`;
}

export interface UploadProgressMeta {
  pct: number;
  loadedBytes: number;
  totalBytes: number;
  speedBps: number;
  etaSeconds: number | null;
  partNumber?: number;
  totalParts?: number;
  bannerText: string;
}

export function formatUploadProgressBanner(
  pct: number,
  loadedBytes?: number,
  totalBytes?: number,
  meta?: Partial<UploadProgressMeta>
): string {
  const safePct = Math.max(0, Math.min(100, Math.round(pct)));
  const speedStr = formatSpeedShort(meta?.speedBps);
  const etaStr = formatEtaShort(meta?.etaSeconds);
  const extras = [speedStr, etaStr].filter(Boolean).join(' · ');

  if (totalBytes && totalBytes > 0) {
    return `Uploading ${safePct}% - ${formatMbShort(loadedBytes)} / ${formatMbShort(totalBytes)}${
      extras ? ` · ${extras}` : ''
    } - Do not close`;
  }
  return `Uploading ${safePct}%${extras ? ` · ${extras}` : ''} - Do not close`;
}

export interface SavedPartETag {
  PartNumber: number;
  ETag: string;
}

interface ResumeEntry {
  fingerprint: string;
  key: string;
  uploadId: string;
  publicUrl: string;
  totalSize?: number;
  totalParts?: number;
  chunkSize: number;
  completedParts: SavedPartETag[];
  updatedAt: number;
}

function getFileFingerprint(file: File, folder: string): string {
  return `${folder}:${file.name}:${file.size}:${file.lastModified}`;
}

async function fetchResumeEntry(fingerprint: string, signal?: AbortSignal): Promise<ResumeEntry | null> {
  try {
    const res = await fetch(apiUrl(`/api/upload/resume?fingerprint=${encodeURIComponent(fingerprint)}`),
      {
        method: 'GET',
        credentials: 'include',
        cache: 'no-store',
        headers: getUploadAuthHeaders(),
        signal,
      }
    );
    if (!res.ok) return null;
    const data = (await res.json().catch(() => ({}))) as { resume?: ResumeEntry | null };
    return data.resume || null;
  } catch {
    return null;
  }
}

async function saveResumeEntry(entry: ResumeEntry): Promise<void> {
  try {
    await fetch(apiUrl('/api/upload/resume'), {
      method: 'POST',
      credentials: 'include',
      cache: 'no-store',
      headers: getUploadAuthHeaders(),
      body: JSON.stringify(entry),
    });
  } catch {
    // Non-fatal
  }
}

export async function clearResumableUpload(file: File, folder = 'movies'): Promise<void> {
  try {
    const fp = getFileFingerprint(file, folder);
    await fetch(apiUrl(`/api/upload/resume?fingerprint=${encodeURIComponent(fp)}`), {
      method: 'DELETE',
      credentials: 'include',
      cache: 'no-store',
      headers: getUploadAuthHeaders(),
    });
  } catch {
    // Non-fatal
  }
}

export async function getResumableUploadInfo(
  file: File,
  folder = 'movies'
): Promise<{ uploadedBytes: number; pct: number; completedParts: number } | null> {
  try {
    const fp = getFileFingerprint(file, folder);
    const entry = await fetchResumeEntry(fp);
    if (
      !entry ||
      !entry.uploadId ||
      !Array.isArray(entry.completedParts) ||
      entry.completedParts.length === 0
    ) {
      return null;
    }
    const chunkSz = entry.chunkSize || R2_CHUNK_SIZE;
    const uploadedBytes = Math.min(file.size, entry.completedParts.length * chunkSz);
    const pct = file.size > 0 ? Math.min(99, Math.round((uploadedBytes / file.size) * 100)) : 0;
    return { uploadedBytes, pct, completedParts: entry.completedParts.length };
  } catch {
    return null;
  }
}

function makeAbortError(isPause = false): Error {
  const err = new Error(isPause ? 'Upload paused.' : 'Upload cancelled.');
  err.name = isPause ? 'PausedError' : 'AbortError';
  return err;
}

async function sleepWithSignal(
  ms: number,
  signal?: AbortSignal,
  shouldPause?: () => boolean
): Promise<void> {
  if (signal?.aborted) throw makeAbortError(shouldPause?.());
  await new Promise<void>((resolve, reject) => {
    const timer = window.setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      window.clearTimeout(timer);
      reject(makeAbortError(shouldPause?.()));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

async function waitForOnlineWithSignal(
  signal?: AbortSignal,
  shouldPause?: () => boolean,
  onOfflineWait?: () => void
): Promise<void> {
  if (typeof window === 'undefined' || typeof navigator === 'undefined' || navigator.onLine !== false) {
    return;
  }
  if (signal?.aborted) throw makeAbortError(shouldPause?.());
  onOfflineWait?.();
  await new Promise<void>((resolve, reject) => {
    const cleanup = () => {
      window.removeEventListener('online', onOnline);
      signal?.removeEventListener('abort', onAbort);
    };
    const onOnline = () => {
      cleanup();
      resolve();
    };
    const onAbort = () => {
      cleanup();
      reject(makeAbortError(shouldPause?.()));
    };
    window.addEventListener('online', onOnline, { once: true });
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

async function apiJsonPost<T>(path: string, body: unknown, signal?: AbortSignal): Promise<T> {
  const res = await fetch(apiUrl(path), {
    method: 'POST',
    credentials: 'include',
    headers: getUploadAuthHeaders(),
    cache: 'no-store',
    body: JSON.stringify(body),
    signal,
  });
  const data = (await res.json().catch(() => ({}))) as T & { ok?: boolean; error?: string };
  if (!res.ok || data.ok === false) {
    throw new Error(data.error || `Server request failed (${path}, HTTP ${res.status}).`);
  }
  return data;
}

function putBlobViaXhr(
  url: string,
  body: Blob,
  opts: {
    headers?: Record<string, string>;
    onProgress?: (loadedBytes: number) => void;
    signal?: AbortSignal;
    shouldPause?: () => boolean;
    timeoutMs?: number;
  }
): Promise<{ etag: string }> {
  return new Promise((resolve, reject) => {
    if (opts.signal?.aborted) {
      reject(makeAbortError(opts.shouldPause?.()));
      return;
    }

    const xhr = new XMLHttpRequest();
    xhr.open('PUT', url, true);
    xhr.timeout = opts.timeoutMs ?? 300000;

    if (opts.headers) {
      for (const [k, v] of Object.entries(opts.headers)) {
        if (v) xhr.setRequestHeader(k, v);
      }
    }

    const onAbort = () => {
      try {
        xhr.abort();
      } catch {
        // Ignore
      }
      reject(makeAbortError(opts.shouldPause?.()));
    };
    opts.signal?.addEventListener('abort', onAbort, { once: true });

    const cleanup = () => {
      opts.signal?.removeEventListener('abort', onAbort);
    };

    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable) {
        opts.onProgress?.(ev.loaded);
      }
    };

    xhr.onload = () => {
      cleanup();
      if (xhr.status >= 200 && xhr.status < 300) {
        const rawEtag = xhr.getResponseHeader('ETag') || xhr.getResponseHeader('etag') || '';
        resolve({ etag: rawEtag.trim() });
      } else {
        const errHint = xhr.responseText?.slice(0, 180) || '';
        reject(new Error(`Direct R2 upload chunk failed (HTTP ${xhr.status})${errHint ? `: ${errHint}` : '.'}`));
      }
    };

    xhr.onerror = () => {
      cleanup();
      reject(
        new Error(
          'Network/CORS error connecting directly to Cloudflare R2. Go to Admin > Settings > R2 Settings and click "Test Connection" to enable R2 CORS.'
        )
      );
    };

    xhr.ontimeout = () => {
      cleanup();
      reject(new Error('Chunk upload timed out. Retrying...'));
    };

    xhr.send(body);
  });
}

async function uploadDirectS3Single(
  file: File,
  folder: string,
  onProgress?: (pct: number, loadedBytes?: number, totalBytes?: number, meta?: UploadProgressMeta) => void,
  options?: { signal?: AbortSignal; shouldPause?: () => boolean }
): Promise<string> {
  const startedAt = Date.now();
  const emit = (pct: number, loaded: number) => {
    const elapsedSec = Math.max(0.25, (Date.now() - startedAt) / 1000);
    const speedBps = loaded / elapsedSec;
    const etaSeconds = speedBps > 0 ? Math.max(0, (file.size - loaded) / speedBps) : null;
    const meta: UploadProgressMeta = {
      pct,
      loadedBytes: loaded,
      totalBytes: file.size,
      speedBps,
      etaSeconds,
      partNumber: 1,
      totalParts: 1,
      bannerText: formatUploadProgressBanner(pct, loaded, file.size, { speedBps, etaSeconds }),
    };
    onProgress?.(pct, loaded, file.size, meta);
  };

  emit(1, 0);
  const ticket = await apiJsonPost<{
    key: string;
    uploadUrl: string;
    publicUrl: string;
    uploadHeaders?: Record<string, string>;
  }>(
    '/api/upload/single-url',
    {
      folder,
      fileName: file.name,
      contentType: file.type || 'application/octet-stream',
      fileSize: file.size,
    },
    options?.signal
  );

  let lastErr: unknown = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      await putBlobViaXhr(ticket.uploadUrl, file, {
        headers: ticket.uploadHeaders,
        signal: options?.signal,
        shouldPause: options?.shouldPause,
        onProgress: (loaded) => {
          const pct =
            file.size > 0 ? Math.min(99, Math.max(1, Math.round((loaded / file.size) * 99))) : 50;
          emit(pct, loaded);
        },
      });
      emit(100, file.size);
      return ticket.publicUrl;
    } catch (err) {
      if ((err as Error)?.name === 'AbortError' || (err as Error)?.name === 'PausedError') {
        throw err;
      }
      lastErr = err;
      if (attempt < 2) await sleepWithSignal(1200 * (attempt + 1), options?.signal, options?.shouldPause);
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('Direct R2 upload failed.');
}

export async function uploadLargeFile(
  rawFile: File,
  folder = 'movies',
  onProgress?: (
    pct: number,
    loadedBytes?: number,
    totalBytes?: number,
    meta?: UploadProgressMeta
  ) => void,
  options?: {
    signal?: AbortSignal;
    shouldPause?: () => boolean;
    onStatus?: (message: string) => void;
  }
): Promise<string> {
  const fileErr = validateUploadFile(rawFile);
  if (fileErr) {
    throw new Error(fileErr);
  }

  // Enforce WebP compression for images (posters/banners <=200KB @ 800px, logo/livetv <=80KB @ 300px)
  const file = await compressImageForFolder(rawFile, folder);

  let modeInfo: { mode?: string; chunkSize?: number } = { mode: 'worker' };
  try {
    const modeRes = await fetch(apiUrl('/api/r2/upload-mode'), {
      method: 'GET',
      credentials: 'include',
      cache: 'no-store',
      headers: getUploadAuthHeaders(),
      signal: options?.signal,
    });
    if (modeRes.ok) {
      modeInfo = (await modeRes.json()) as { mode?: string; chunkSize?: number };
    }
  } catch (err) {
    if ((err as Error)?.name === 'AbortError') throw err;
    modeInfo = { mode: 'worker' };
  }

  if (modeInfo.mode !== 's3') {
    if (file.size > 15 * 1024 * 1024) {
      throw new Error(
        `Large file (${formatMbShort(file.size)}) requires Direct Browser -> R2 S3 upload (otherwise upload stalls). Open Admin > Settings > R2 SETTINGS, fill all 5 boxes, and click "Test Connection".`
      );
    }
    return uploadViaLegacyWorker(file, folder, onProgress, options?.signal);
  }

  // Files <= 10MB upload in a single direct presigned PUT with Cache-Control
  if (file.size <= R2_CHUNK_SIZE) {
    return uploadDirectS3Single(file, folder, onProgress, options);
  }

  const effectiveChunk = Math.max(R2_CHUNK_SIZE, modeInfo.chunkSize || R2_CHUNK_SIZE);
  const totalParts = Math.ceil(file.size / effectiveChunk);
  const fingerprint = getFileFingerprint(file, folder);

  let key = '';
  let uploadId = '';
  let publicUrl = '';
  const completedMap = new Map<number, { etag: string; size: number }>();

  // Resume from server SQLite if this exact file was paused or interrupted
  const existingResume = await fetchResumeEntry(fingerprint, options?.signal);
  if (existingResume?.key && existingResume?.uploadId) {
    key = existingResume.key;
    uploadId = existingResume.uploadId;
    publicUrl = existingResume.publicUrl;
    for (const p of existingResume.completedParts || []) {
      if (p.PartNumber > 0 && p.ETag) {
        const start = (p.PartNumber - 1) * effectiveChunk;
        const end = Math.min(file.size, start + effectiveChunk);
        completedMap.set(p.PartNumber, { etag: p.ETag, size: end - start });
      }
    }
    try {
      const serverParts = await apiJsonPost<{
        parts?: { partNumber: number; etag: string; size: number }[];
      }>('/api/r2/multipart/parts', { key, uploadId }, options?.signal);
      for (const sp of serverParts.parts || []) {
        if (sp.partNumber > 0 && sp.etag) {
          completedMap.set(sp.partNumber, { etag: sp.etag, size: sp.size });
        }
      }
    } catch {
      if (completedMap.size === 0) {
        await clearResumableUpload(file, folder);
        uploadId = '';
      }
    }
  }

  if (!uploadId) {
    const started = await apiJsonPost<{
      uploadId: string;
      key: string;
      publicUrl: string;
    }>(
      '/api/upload/start',
      {
        folder,
        fileName: file.name,
        contentType: file.type || 'application/octet-stream',
        fileSize: file.size,
      },
      options?.signal
    );
    uploadId = started.uploadId;
    key = started.key;
    publicUrl = started.publicUrl;
    void saveResumeEntry({
      fingerprint,
      key,
      uploadId,
      publicUrl,
      totalSize: file.size,
      totalParts,
      chunkSize: effectiveChunk,
      completedParts: [],
      updatedAt: Date.now(),
    });
  }

  const persistCompletedParts = () => {
    void saveResumeEntry({
      fingerprint,
      key,
      uploadId,
      publicUrl,
      totalSize: file.size,
      totalParts,
      chunkSize: effectiveChunk,
      completedParts: Array.from(completedMap.entries())
        .map(([PartNumber, info]) => ({ PartNumber, ETag: info.etag }))
        .sort((a, b) => a.PartNumber - b.PartNumber),
      updatedAt: Date.now(),
    });
  };

  const inFlightLoaded = new Map<number, number>();
  const getCompletedBytes = () => {
    let sum = 0;
    for (const partNum of completedMap.keys()) {
      const start = (partNum - 1) * effectiveChunk;
      const end = Math.min(file.size, start + effectiveChunk);
      sum += end - start;
    }
    return sum;
  };

  const initialLoadedBytes = getCompletedBytes();
  let speedSampleTime = Date.now();
  let speedSampleBytes = initialLoadedBytes;
  let smoothedSpeedBps = 0;
  let lastPartShown = Math.max(1, completedMap.size);

  const emitProgress = (currentPart?: number) => {
    if (currentPart) lastPartShown = currentPart;
    if (!onProgress) return;
    let active = 0;
    for (const v of inFlightLoaded.values()) active += v;
    const totalLoaded = Math.min(file.size, getCompletedBytes() + active);

    const now = Date.now();
    const dt = (now - speedSampleTime) / 1000;
    if (dt >= 0.4) {
      const deltaBytes = Math.max(0, totalLoaded - speedSampleBytes);
      const instantSpeed = deltaBytes / dt;
      smoothedSpeedBps =
        smoothedSpeedBps > 0 ? smoothedSpeedBps * 0.65 + instantSpeed * 0.35 : instantSpeed;
      speedSampleTime = now;
      speedSampleBytes = totalLoaded;
    }

    const etaSeconds =
      smoothedSpeedBps > 1024 ? Math.max(0, (file.size - totalLoaded) / smoothedSpeedBps) : null;
    const pct =
      file.size > 0
        ? Math.min(99, Math.max(0, Math.round((totalLoaded / file.size) * 99)))
        : 0;

    const meta: UploadProgressMeta = {
      pct,
      loadedBytes: totalLoaded,
      totalBytes: file.size,
      speedBps: smoothedSpeedBps,
      etaSeconds,
      partNumber: lastPartShown,
      totalParts,
      bannerText: formatUploadProgressBanner(pct, totalLoaded, file.size, {
        speedBps: smoothedSpeedBps,
        etaSeconds,
      }),
    };
    onProgress(pct, totalLoaded, file.size, meta);
  };

  emitProgress();

  const missingParts: number[] = [];
  for (let p = 1; p <= totalParts; p++) {
    if (!completedMap.has(p)) missingParts.push(p);
  }

  // Batch presign missing part URLs upfront (cuts hundreds of extra slow-network requests)
  const presignedPartUrls = new Map<number, string>();
  const prefetchPartUrls = async (partNums: number[]): Promise<void> => {
    const needed = partNums.filter((n) => !presignedPartUrls.has(n));
    for (let i = 0; i < needed.length; i += 60) {
      if (options?.signal?.aborted) break;
      const batch = needed.slice(i, i + 60);
      try {
        const res = await apiJsonPost<{ urls?: Record<string, string> }>(
          '/api/r2/multipart/sign-parts',
          { key, uploadId, partNumbers: batch },
          options?.signal
        );
        if (res.urls) {
          for (const [k, v] of Object.entries(res.urls)) {
            const pNum = Number(k);
            if (pNum > 0 && typeof v === 'string' && v) {
              presignedPartUrls.set(pNum, v);
            }
          }
        }
      } catch {
        // Non-fatal: single-part URL endpoint acts as automatic fallback
        break;
      }
    }
  };

  if (missingParts.length > 0) {
    await prefetchPartUrls(missingParts.slice(0, 120));
  }

  let nextIdx = 0;
  let fatalError: unknown = null;

  const getPartUploadUrl = async (partNumber: number, forceFresh: boolean): Promise<string> => {
    if (!forceFresh) {
      const cached = presignedPartUrls.get(partNumber);
      if (cached) return cached;
    }
    const partTicket = await apiJsonPost<{ url: string }>(
      '/api/upload/part-url',
      { key, uploadId, partNumber },
      options?.signal
    );
    if (!partTicket.url) {
      throw new Error(`Missing presigned URL for part #${partNumber}`);
    }
    presignedPartUrls.set(partNumber, partTicket.url);
    return partTicket.url;
  };

  const uploadSinglePartWithRetry = async (partNumber: number): Promise<void> => {
    const start = (partNumber - 1) * effectiveChunk;
    const end = Math.min(file.size, start + effectiveChunk);
    const chunkBlob = file.slice(start, end);

    // Initial attempt + 8 jittered retries = up to 9 tries per 5MB chunk for slow/unstable networks
    for (let attempt = 0; attempt <= 8; attempt++) {
      if (options?.signal?.aborted) throw makeAbortError(options?.shouldPause?.());
      await waitForOnlineWithSignal(options?.signal, options?.shouldPause, () => {
        options?.onStatus?.('Internet disconnected — waiting to auto-resume...');
      });
      try {
        const uploadUrl = await getPartUploadUrl(partNumber, attempt > 0);
        const res = await putBlobViaXhr(uploadUrl, chunkBlob, {
          signal: options?.signal,
          shouldPause: options?.shouldPause,
          timeoutMs: 360000,
          onProgress: (loaded) => {
            inFlightLoaded.set(partNumber, loaded);
            emitProgress(partNumber);
          },
        });
        inFlightLoaded.delete(partNumber);
        presignedPartUrls.delete(partNumber);
        completedMap.set(partNumber, {
          etag: res.etag,
          size: end - start,
        });
        persistCompletedParts();
        emitProgress(partNumber);
        // Background prefetch next batch before cache empties on large movies
        if (presignedPartUrls.size < 12) {
          const upcoming = missingParts.slice(nextIdx, nextIdx + 60);
          if (upcoming.length > 0) void prefetchPartUrls(upcoming);
        }
        return;
      } catch (err) {
        inFlightLoaded.delete(partNumber);
        presignedPartUrls.delete(partNumber);
        if ((err as Error)?.name === 'AbortError' || (err as Error)?.name === 'PausedError') {
          throw err;
        }
        if (attempt === 8) throw err;
        const jitter = Math.floor(Math.random() * 700);
        const backoffMs = Math.min(15000, 1200 * Math.pow(1.45, attempt)) + jitter;
        options?.onStatus?.(
          `Slow network — retrying chunk #${partNumber} (${attempt + 1}/8)...`
        );
        await sleepWithSignal(backoffMs, options?.signal, options?.shouldPause);
      }
    }
  };

  // Adaptive concurrency (1 steady stream on 2G/save-data, 2 on 3G, 4–6 on fast 4G/broadband)
  const workerCount = resolveAdaptiveUploadWorkers(missingParts.length);
  const runners = Array.from({ length: workerCount }, async () => {
    while (!fatalError) {
      if (options?.signal?.aborted) throw makeAbortError(options?.shouldPause?.());
      const idx = nextIdx++;
      if (idx >= missingParts.length) break;
      const partNumber = missingParts[idx];
      try {
        await uploadSinglePartWithRetry(partNumber);
      } catch (err) {
        fatalError = err;
        throw err;
      }
    }
  });

  try {
    await Promise.all(runners);
  } catch (err) {
    const errName = (err as Error)?.name;
    if (errName === 'PausedError' || options?.shouldPause?.()) {
      persistCompletedParts();
      throw err;
    }
    if (errName === 'AbortError') {
      void clearResumableUpload(file, folder);
      fetch(apiUrl('/api/upload/abort'), {
        method: 'POST',
        credentials: 'include',
        headers: getUploadAuthHeaders(),
        body: JSON.stringify({ key, uploadId }),
      }).catch(() => undefined);
    }
    throw err;
  }

  const needsEtagLookup = Array.from(completedMap.values()).some((v) => !v.etag);
  if (needsEtagLookup) {
    const listed = await apiJsonPost<{
      parts?: { partNumber: number; etag: string; size: number }[];
    }>('/api/r2/multipart/parts', { key, uploadId }, options?.signal);
    for (const p of listed.parts || []) {
      completedMap.set(p.partNumber, { etag: p.etag, size: p.size });
    }
  }

  const finalParts: SavedPartETag[] = Array.from(completedMap.entries())
    .map(([PartNumber, info]) => ({ PartNumber, ETag: info.etag }))
    .sort((a, b) => a.PartNumber - b.PartNumber);

  const completed = await apiJsonPost<{ publicUrl: string }>(
    '/api/upload/complete',
    { key, uploadId, parts: finalParts },
    options?.signal
  );

  void clearResumableUpload(file, folder);
  onProgress?.(100, file.size, file.size, {
    pct: 100,
    loadedBytes: file.size,
    totalBytes: file.size,
    speedBps: smoothedSpeedBps,
    etaSeconds: 0,
    partNumber: totalParts,
    totalParts,
    bannerText: `Uploaded 100% - ${formatMbShort(file.size)}`,
  });
  return completed.publicUrl || publicUrl;
}

async function uploadViaLegacyWorker(
  file: File,
  folder: string,
  onProgress?: (
    pct: number,
    loadedBytes?: number,
    totalBytes?: number,
    meta?: UploadProgressMeta
  ) => void,
  signal?: AbortSignal
): Promise<string> {
  const uploadUrl = `${R2_UPLOAD_WORKER_URL}/upload`;
  const uniqueName = sanitizeUploadFileName(file.name, folder);

  const formData = new FormData();
  formData.append('file', file, uniqueName);
  formData.append('bucket', R2_BUCKET_NAME);
  formData.append('folder', folder);

  const startedAt = Date.now();

  return new Promise<string>((resolve, reject) => {
    if (signal?.aborted) {
      reject(makeAbortError());
      return;
    }

    const xhr = new XMLHttpRequest();
    xhr.open('POST', uploadUrl, true);
    const onAbort = () => {
      try {
        xhr.abort();
      } catch {
        // Ignore
      }
      reject(makeAbortError());
    };
    signal?.addEventListener('abort', onAbort, { once: true });

    xhr.upload.onprogress = (event) => {
      if (!onProgress) return;
      if (event.lengthComputable && event.total > 0) {
        const pct = Math.min(98, Math.max(1, Math.round((event.loaded / event.total) * 98)));
        const elapsed = Math.max(0.25, (Date.now() - startedAt) / 1000);
        const speedBps = event.loaded / elapsed;
        const etaSeconds = speedBps > 0 ? Math.max(0, (event.total - event.loaded) / speedBps) : null;
        onProgress(pct, event.loaded, event.total, {
          pct,
          loadedBytes: event.loaded,
          totalBytes: event.total,
          speedBps,
          etaSeconds,
          bannerText: formatUploadProgressBanner(pct, event.loaded, event.total, {
            speedBps,
            etaSeconds,
          }),
        });
      } else {
        onProgress(35, event.loaded || 0, file.size || 0);
      }
    };

    xhr.onload = () => {
      signal?.removeEventListener('abort', onAbort);
      let data: Record<string, unknown> = {};
      try {
        data = JSON.parse(xhr.responseText || '{}') as Record<string, unknown>;
      } catch {
        data = {};
      }

      if (xhr.status < 200 || xhr.status >= 300) {
        const errMsg =
          (typeof data.error === 'string' && data.error) ||
          (typeof data.message === 'string' && data.message) ||
          `R2 upload failed (HTTP ${xhr.status}).`;
        reject(new Error(errMsg));
        return;
      }

      const rawUrl =
        (typeof data.url === 'string' && data.url) ||
        (typeof data.publicUrl === 'string' && data.publicUrl) ||
        (typeof data.fileUrl === 'string' && data.fileUrl) ||
        (typeof data.videoUrl === 'string' && data.videoUrl) ||
        (typeof data.downloadUrl === 'string' && data.downloadUrl) ||
        (typeof data.key === 'string' && data.key
          ? `${R2_UPLOAD_WORKER_URL}/file/${encodeURIComponent(data.key)}`
          : '');

      if (!rawUrl || !isSafeHttpUrl(rawUrl)) {
        reject(new Error('R2 Worker did not return a valid public URL.'));
        return;
      }

      onProgress?.(100, file.size, file.size, {
        pct: 100,
        loadedBytes: file.size,
        totalBytes: file.size,
        speedBps: 0,
        etaSeconds: 0,
        bannerText: `Uploaded 100% - ${formatMbShort(file.size)}`,
      });
      resolve(rawUrl);
    };

    xhr.onerror = () => {
      signal?.removeEventListener('abort', onAbort);
      reject(new Error('Network error while uploading file to Cloudflare R2 Worker.'));
    };

    xhr.ontimeout = () => {
      signal?.removeEventListener('abort', onAbort);
      reject(new Error('Upload timed out while sending file to Cloudflare R2 Worker.'));
    };

    onProgress?.(1, 0, file.size);
    xhr.send(formData);
  });
}

export async function uploadFileToR2(
  file: File,
  folder = 'movies',
  onProgress?: (
    pct: number,
    loadedBytes?: number,
    totalBytes?: number,
    meta?: UploadProgressMeta
  ) => void,
  options?: { signal?: AbortSignal; shouldPause?: () => boolean }
): Promise<string> {
  return uploadLargeFile(file, folder, onProgress, options);
}
