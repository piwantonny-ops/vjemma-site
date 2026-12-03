export const R2_UPLOAD_WORKER_URL = (
  import.meta.env.VITE_R2_UPLOAD_WORKER_URL || 'https://vjemma-upload.piwantonny.workers.dev'
)
  .trim()
  .replace(/\/upload\/?$/i, '')
  .replace(/\/+$/, '');

export const R2_BUCKET_NAME = (import.meta.env.VITE_R2_BUCKET || 'vj-emma-movies').trim();

const R2_MULTIPART_CHUNK_SIZE = 5 * 1024 * 1024; // 5 MiB exact minimum required by R2/S3
const R2_RESUME_STORAGE_KEY = 'vjemma_r2_resume_v1';

let adminAuthTokenForUpload: string | null = null;

export function setR2UploadAuthToken(token: string | null): void {
  adminAuthTokenForUpload = token ? token.trim() : null;
}

function getUploadAuthHeaders(extra: Record<string, string> = {}): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...extra,
  };
  if (adminAuthTokenForUpload) {
    headers.Authorization = `Bearer ${adminAuthTokenForUpload}`;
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
  const cleanFolder = folder.replace(/[^a-zA-Z0-9_-]/g, '') || 'media';
  const cleanName = (fileName || 'file')
    .trim()
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .replace(/_+/g, '_');
  return `${cleanFolder}_${Date.now()}_${cleanName || 'upload.bin'}`;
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
  return mb >= 10 ? `${Math.round(mb)}MB` : `${mb.toFixed(1)}MB`;
}

export function formatUploadProgressBanner(
  pct: number,
  loadedBytes?: number,
  totalBytes?: number
): string {
  const safePct = Math.max(0, Math.min(100, Math.round(pct)));
  if (totalBytes && totalBytes > 0) {
    return `Uploading ${safePct}% - ${formatMbShort(loadedBytes)} / ${formatMbShort(totalBytes)} - Do not close`;
  }
  return `Uploading ${safePct}% - Do not close`;
}

interface ResumeEntry {
  fingerprint: string;
  key: string;
  uploadId: string;
  publicUrl: string;
  updatedAt: number;
}

function readResumeMap(): Record<string, ResumeEntry> {
  try {
    const raw = localStorage.getItem(R2_RESUME_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, ResumeEntry>;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeResumeEntry(entry: ResumeEntry): void {
  try {
    const map = readResumeMap();
    const cutoff = Date.now() - 24 * 60 * 60 * 1000;
    for (const k of Object.keys(map)) {
      if ((map[k]?.updatedAt || 0) < cutoff) delete map[k];
    }
    map[entry.fingerprint] = entry;
    localStorage.setItem(R2_RESUME_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore localStorage quota issues
  }
}

function clearResumeEntry(fingerprint: string): void {
  try {
    const map = readResumeMap();
    if (map[fingerprint]) {
      delete map[fingerprint];
      localStorage.setItem(R2_RESUME_STORAGE_KEY, JSON.stringify(map));
    }
  } catch {
    // Ignore
  }
}

function makeAbortError(): Error {
  const err = new Error('Upload cancelled.');
  err.name = 'AbortError';
  return err;
}

async function sleepWithSignal(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) throw makeAbortError();
  await new Promise<void>((resolve, reject) => {
    const timer = window.setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      window.clearTimeout(timer);
      reject(makeAbortError());
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

async function apiJsonPost<T>(path: string, body: unknown, signal?: AbortSignal): Promise<T> {
  const res = await fetch(path, {
    method: 'POST',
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
    onProgress?: (loadedBytes: number) => void;
    signal?: AbortSignal;
    timeoutMs?: number;
  }
): Promise<{ etag: string }> {
  return new Promise((resolve, reject) => {
    if (opts.signal?.aborted) {
      reject(makeAbortError());
      return;
    }

    const xhr = new XMLHttpRequest();
    xhr.open('PUT', url, true);
    xhr.timeout = opts.timeoutMs ?? 120000;

    const onAbort = () => {
      try {
        xhr.abort();
      } catch {
        // Ignore
      }
      reject(makeAbortError());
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
  onProgress?: (pct: number, loadedBytes?: number, totalBytes?: number) => void,
  signal?: AbortSignal
): Promise<string> {
  onProgress?.(1, 0, file.size);
  const ticket = await apiJsonPost<{
    key: string;
    uploadUrl: string;
    publicUrl: string;
  }>('/api/r2/presign-single', { folder, fileName: file.name }, signal);

  let lastErr: unknown = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      await putBlobViaXhr(ticket.uploadUrl, file, {
        signal,
        onProgress: (loaded) => {
          const pct = file.size > 0 ? Math.min(99, Math.max(1, Math.round((loaded / file.size) * 99))) : 50;
          onProgress?.(pct, loaded, file.size);
        },
      });
      onProgress?.(100, file.size, file.size);
      return ticket.publicUrl;
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') throw err;
      lastErr = err;
      if (attempt < 2) await sleepWithSignal(1200 * (attempt + 1), signal);
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('Direct R2 upload failed.');
}

async function uploadDirectS3Multipart(
  file: File,
  folder: string,
  chunkSize: number,
  onProgress?: (pct: number, loadedBytes?: number, totalBytes?: number) => void,
  signal?: AbortSignal
): Promise<string> {
  const effectiveChunk = Math.max(R2_MULTIPART_CHUNK_SIZE, chunkSize || R2_MULTIPART_CHUNK_SIZE);
  const totalParts = Math.ceil(file.size / effectiveChunk);
  const fingerprint = `${folder}:${file.name}:${file.size}:${file.lastModified}`;

  let key = '';
  let uploadId = '';
  let publicUrl = '';
  const completedMap = new Map<number, { etag: string; size: number }>();

  // Check if a previous upload of this exact file was interrupted so we can resume!
  const existingResume = readResumeMap()[fingerprint];
  if (existingResume?.key && existingResume?.uploadId) {
    try {
      const existingPartsRes = await apiJsonPost<{
        parts?: { partNumber: number; etag: string; size: number }[];
      }>(
        '/api/r2/multipart/parts',
        { key: existingResume.key, uploadId: existingResume.uploadId },
        signal
      );
      key = existingResume.key;
      uploadId = existingResume.uploadId;
      publicUrl = existingResume.publicUrl;
      for (const p of existingPartsRes.parts || []) {
        completedMap.set(p.partNumber, { etag: p.etag, size: p.size });
      }
    } catch {
      clearResumeEntry(fingerprint);
    }
  }

  if (!uploadId) {
    const started = await apiJsonPost<{
      uploadId: string;
      key: string;
      publicUrl: string;
    }>(
      '/api/r2/multipart/create',
      {
        folder,
        fileName: file.name,
        contentType: file.type || 'application/octet-stream',
      },
      signal
    );
    uploadId = started.uploadId;
    key = started.key;
    publicUrl = started.publicUrl;
    writeResumeEntry({
      fingerprint,
      key,
      uploadId,
      publicUrl,
      updatedAt: Date.now(),
    });
  }

  const inFlightLoaded = new Map<number, number>();
  const getCompletedBytes = () => {
    let sum = 0;
    for (const [partNum] of completedMap.entries()) {
      const start = (partNum - 1) * effectiveChunk;
      const end = Math.min(file.size, start + effectiveChunk);
      sum += end - start;
    }
    return sum;
  };
  const emitProgress = () => {
    if (!onProgress) return;
    let active = 0;
    for (const v of inFlightLoaded.values()) active += v;
    const totalLoaded = Math.min(file.size, getCompletedBytes() + active);
    const pct =
      file.size > 0
        ? Math.min(99, Math.max(0, Math.round((totalLoaded / file.size) * 99)))
        : 0;
    onProgress(pct, totalLoaded, file.size);
  };

  emitProgress();

  const missingParts: number[] = [];
  for (let p = 1; p <= totalParts; p++) {
    if (!completedMap.has(p)) missingParts.push(p);
  }

  // Presign all missing chunk URLs in batches of 50 (never sends file bytes through Vercel!)
  const presignedUrls = new Map<number, string>();
  for (let i = 0; i < missingParts.length; i += 50) {
    const batch = missingParts.slice(i, i + 50);
    const signed = await apiJsonPost<{ urls: Record<string, string> }>(
      '/api/r2/multipart/sign-parts',
      { key, uploadId, partNumbers: batch },
      signal
    );
    for (const [numStr, url] of Object.entries(signed.urls || {})) {
      presignedUrls.set(Number(numStr), url);
    }
  }

  let nextIdx = 0;
  let fatalError: unknown = null;

  const uploadSinglePartWithRetry = async (partNumber: number): Promise<void> => {
    const start = (partNumber - 1) * effectiveChunk;
    const end = Math.min(file.size, start + effectiveChunk);
    const chunkBlob = file.slice(start, end);

    for (let attempt = 0; attempt < 4; attempt++) {
      if (signal?.aborted) throw makeAbortError();
      try {
        let putUrl = presignedUrls.get(partNumber);
        if (!putUrl) {
          const refreshed = await apiJsonPost<{ urls: Record<string, string> }>(
            '/api/r2/multipart/sign-parts',
            { key, uploadId, partNumbers: [partNumber] },
            signal
          );
          putUrl = refreshed.urls[String(partNumber)];
        }
        if (!putUrl) throw new Error(`Missing presigned URL for chunk #${partNumber}`);

        const res = await putBlobViaXhr(putUrl, chunkBlob, {
          signal,
          timeoutMs: 120000,
          onProgress: (loaded) => {
            inFlightLoaded.set(partNumber, loaded);
            emitProgress();
          },
        });
        inFlightLoaded.delete(partNumber);
        completedMap.set(partNumber, {
          etag: res.etag,
          size: end - start,
        });
        emitProgress();
        return;
      } catch (err) {
        inFlightLoaded.delete(partNumber);
        if ((err as Error)?.name === 'AbortError') throw err;
        if (attempt === 3) throw err;
        await sleepWithSignal(1200 * (attempt + 1), signal);
      }
    }
  };

  const workerCount = Math.min(2, missingParts.length);
  const runners = Array.from({ length: workerCount }, async () => {
    while (!fatalError) {
      if (signal?.aborted) throw makeAbortError();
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
    if ((err as Error)?.name === 'AbortError') {
      clearResumeEntry(fingerprint);
      fetch('/api/r2/multipart/abort', {
        method: 'POST',
        headers: getUploadAuthHeaders(),
        body: JSON.stringify({ key, uploadId }),
      }).catch(() => undefined);
    }
    throw err;
  }

  // Fallback check if any part response didn't expose ETag header due to browser policy
  const needsEtagLookup = Array.from(completedMap.values()).some((v) => !v.etag);
  if (needsEtagLookup) {
    const listed = await apiJsonPost<{
      parts?: { partNumber: number; etag: string; size: number }[];
    }>('/api/r2/multipart/parts', { key, uploadId }, signal);
    for (const p of listed.parts || []) {
      completedMap.set(p.partNumber, { etag: p.etag, size: p.size });
    }
  }

  const finalParts = Array.from(completedMap.entries())
    .map(([partNumber, info]) => ({ partNumber, etag: info.etag }))
    .sort((a, b) => a.partNumber - b.partNumber);

  const completed = await apiJsonPost<{ publicUrl: string }>(
    '/api/r2/multipart/complete',
    { key, uploadId, parts: finalParts },
    signal
  );

  clearResumeEntry(fingerprint);
  onProgress?.(100, file.size, file.size);
  return completed.publicUrl || publicUrl;
}

async function uploadViaLegacyWorker(
  file: File,
  folder: string,
  onProgress?: (pct: number, loadedBytes?: number, totalBytes?: number) => void,
  signal?: AbortSignal
): Promise<string> {
  const uploadUrl = `${R2_UPLOAD_WORKER_URL}/upload`;
  const uniqueName = sanitizeUploadFileName(file.name, folder);

  const formData = new FormData();
  formData.append('file', file, uniqueName);
  formData.append('bucket', R2_BUCKET_NAME);
  formData.append('folder', folder);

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
        onProgress(pct, event.loaded, event.total);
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

      onProgress?.(100, file.size, file.size);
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
  onProgress?: (pct: number, loadedBytes?: number, totalBytes?: number) => void,
  options?: { signal?: AbortSignal }
): Promise<string> {
  if (!file) {
    throw new Error('No file selected for R2 upload.');
  }

  let modeInfo: { mode?: string; chunkSize?: number } = { mode: 'worker' };
  try {
    const modeRes = await fetch('/api/r2/upload-mode', {
      method: 'GET',
      cache: 'no-store',
      headers: adminAuthTokenForUpload ? { Authorization: `Bearer ${adminAuthTokenForUpload}` } : {},
      signal: options?.signal,
    });
    if (modeRes.ok) {
      modeInfo = (await modeRes.json()) as { mode?: string; chunkSize?: number };
    }
  } catch (err) {
    if ((err as Error)?.name === 'AbortError') throw err;
    modeInfo = { mode: 'worker' };
  }

  if (modeInfo.mode === 's3') {
    if (file.size < R2_MULTIPART_CHUNK_SIZE) {
      return uploadDirectS3Single(file, folder, onProgress, options?.signal);
    }
    return uploadDirectS3Multipart(
      file,
      folder,
      modeInfo.chunkSize || R2_MULTIPART_CHUNK_SIZE,
      onProgress,
      options?.signal
    );
  }

  // Prevent large movies from stalling at ~5% via Worker/proxy limit
  if (file.size > 15 * 1024 * 1024) {
    throw new Error(
      `Large file (${formatMbShort(file.size)}) requires Direct Browser -> R2 S3 upload (otherwise upload gets stuck at 5%). Open Admin > Settings > R2 SETTINGS, fill the 5 boxes, and click "Test Connection".`
    );
  }

  return uploadViaLegacyWorker(file, folder, onProgress, options?.signal);
}
