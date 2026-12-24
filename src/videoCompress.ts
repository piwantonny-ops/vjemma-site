export type VideoCompressionPreset = 'saver_360p' | 'balanced_480p' | 'hd_720p' | 'off';

export interface CompressionPresetSpec {
  id: VideoCompressionPreset;
  label: string;
  shortLabel: string;
  maxWidth: number;
  maxHeight: number;
  videoBitsPerSecond: number;
  audioBitsPerSecond: number;
  maxFps: number;
  description: string;
}

export const VIDEO_COMPRESSION_PRESETS: Record<VideoCompressionPreset, CompressionPresetSpec> = {
  saver_360p: {
    id: 'saver_360p',
    label: 'Fast Data-Saver (360p)',
    shortLabel: '360p Fast',
    maxWidth: 640,
    maxHeight: 360,
    videoBitsPerSecond: 550_000,
    audioBitsPerSecond: 64_000,
    maxFps: 24,
    description: 'Smallest size · fastest upload on slow internet',
  },
  balanced_480p: {
    id: 'balanced_480p',
    label: 'Balanced Mobile (480p)',
    shortLabel: '480p Auto',
    maxWidth: 854,
    maxHeight: 480,
    videoBitsPerSecond: 1_000_000,
    audioBitsPerSecond: 96_000,
    maxFps: 25,
    description: 'Recommended · cuts file size ~50–75% cleanly',
  },
  hd_720p: {
    id: 'hd_720p',
    label: 'Sharp HD (720p)',
    shortLabel: '720p HD',
    maxWidth: 1280,
    maxHeight: 720,
    videoBitsPerSecond: 1_900_000,
    audioBitsPerSecond: 112_000,
    maxFps: 30,
    description: 'Best picture quality while reducing bloated size',
  },
  off: {
    id: 'off',
    label: 'Original (Skip Compression)',
    shortLabel: 'Original',
    maxWidth: 0,
    maxHeight: 0,
    videoBitsPerSecond: 0,
    audioBitsPerSecond: 0,
    maxFps: 0,
    description: 'Uploads exact original file directly',
  },
};

export interface CompressVideoProgress {
  pct: number;
  currentTimeSec: number;
  durationSec: number;
  estimatedOutBytes: number;
  bannerText: string;
}

export interface CompressVideoResult {
  file: File;
  compressed: boolean;
  skippedReason?: string;
  originalBytes: number;
  finalBytes: number;
  savedPct: number;
}

const MIN_BYTES_TO_COMPRESS = 6 * 1024 * 1024; // Don't waste time re-encoding tiny (<6MB) files
const NON_DECODABLE_EXTS = new Set(['.mkv', '.avi', '.flv', '.wmv', '.ts', '.m3u8', '.mp3']);

function formatMb(bytes: number): string {
  const mb = bytes / (1024 * 1024);
  if (mb >= 1024) return `${(mb / 1024).toFixed(2)}GB`;
  return mb >= 10 ? `${Math.round(mb)}MB` : `${mb.toFixed(1)}MB`;
}

function formatClock(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const s = Math.floor(sec);
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  return `${mins}:${String(rem).padStart(2, '0')}`;
}

function pickSupportedRecorderMime(): { mimeType: string; ext: string } | null {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return null;
  }
  const candidates = [
    { mimeType: 'video/mp4;codecs=avc1.42E01E,mp4a.40.2', ext: '.mp4' },
    { mimeType: 'video/mp4', ext: '.mp4' },
    { mimeType: 'video/webm;codecs=vp9,opus', ext: '.webm' },
    { mimeType: 'video/webm;codecs=vp8,opus', ext: '.webm' },
    { mimeType: 'video/webm', ext: '.webm' },
  ];
  for (const c of candidates) {
    try {
      if (MediaRecorder.isTypeSupported(c.mimeType)) return c;
    } catch {
      // ignore unsupported check errors
    }
  }
  return null;
}

function computeScaledSize(
  srcW: number,
  srcH: number,
  maxW: number,
  maxH: number
): { width: number; height: number } {
  const safeW = Math.max(2, srcW);
  const safeH = Math.max(2, srcH);
  const scale = Math.min(1, maxW / safeW, maxH / safeH);
  // Ensure even dimensions required by hardware video encoders
  const width = Math.max(2, Math.floor((safeW * scale) / 2) * 2);
  const height = Math.max(2, Math.floor((safeH * scale) / 2) * 2);
  return { width, height };
}

function makeCompressedFileName(originalName: string, ext: string, presetTag: string): string {
  const base = (originalName || 'movie')
    .replace(/\.[a-z0-9]+$/i, '')
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .replace(/_+/g, '_')
    .slice(0, 80);
  return `${base || 'movie'}_${presetTag}${ext}`;
}

export function getSavedCompressionPreset(): VideoCompressionPreset {
  if (typeof window === 'undefined') return 'balanced_480p';
  try {
    const raw = window.localStorage.getItem('vjemma_video_compress_preset');
    if (raw === 'saver_360p' || raw === 'balanced_480p' || raw === 'hd_720p' || raw === 'off') {
      return raw;
    }
  } catch {
    // ignore storage errors
  }
  return 'balanced_480p';
}

export function saveCompressionPreset(preset: VideoCompressionPreset): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem('vjemma_video_compress_preset', preset);
  } catch {
    // ignore storage errors
  }
}

export async function compressVideoIfBeneficial(
  file: File,
  preset: VideoCompressionPreset,
  options?: {
    signal?: AbortSignal;
    onProgress?: (progress: CompressVideoProgress) => void;
  }
): Promise<CompressVideoResult> {
  const originalBytes = file.size;
  if (preset === 'off') {
    return {
      file,
      compressed: false,
      skippedReason: 'Compression disabled',
      originalBytes,
      finalBytes: originalBytes,
      savedPct: 0,
    };
  }

  if (originalBytes < MIN_BYTES_TO_COMPRESS) {
    return {
      file,
      compressed: false,
      skippedReason: `Already small (${formatMb(originalBytes)}) — uploading directly`,
      originalBytes,
      finalBytes: originalBytes,
      savedPct: 0,
    };
  }

  const extMatch = (file.name || '').trim().toLowerCase().match(/\.[a-z0-9]+$/);
  const fileExt = extMatch ? extMatch[0] : '';
  if (NON_DECODABLE_EXTS.has(fileExt)) {
    return {
      file,
      compressed: false,
      skippedReason: `${fileExt.toUpperCase()} uploaded directly for best compatibility`,
      originalBytes,
      finalBytes: originalBytes,
      savedPct: 0,
    };
  }

  const recorderChoice = pickSupportedRecorderMime();
  if (
    !recorderChoice ||
    typeof document === 'undefined' ||
    typeof HTMLCanvasElement === 'undefined'
  ) {
    return {
      file,
      compressed: false,
      skippedReason: 'Browser does not support auto-compression — uploading original',
      originalBytes,
      finalBytes: originalBytes,
      savedPct: 0,
    };
  }

  const spec = VIDEO_COMPRESSION_PRESETS[preset];
  const objectUrl = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.muted = false;
  video.defaultMuted = false;
  video.playsInline = true;
  video.preload = 'auto';
  video.crossOrigin = 'anonymous';
  video.src = objectUrl;

  let audioCtx: AudioContext | null = null;
  let recorder: MediaRecorder | null = null;
  let rafId = 0;
  let cleaned = false;

  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    if (rafId) cancelAnimationFrame(rafId);
    try {
      video.pause();
      video.removeAttribute('src');
      video.load();
    } catch {
      // ignore
    }
    try {
      if (recorder && recorder.state !== 'inactive') {
        recorder.stop();
      }
    } catch {
      // ignore
    }
    try {
      if (audioCtx && audioCtx.state !== 'closed') {
        void audioCtx.close();
      }
    } catch {
      // ignore
    }
    try {
      URL.revokeObjectURL(objectUrl);
    } catch {
      // ignore
    }
  };

  try {
    // Load metadata (dimensions + duration)
    await new Promise<void>((resolve, reject) => {
      const timer = window.setTimeout(() => reject(new Error('Metadata timeout')), 12000);
      const onMeta = () => {
        window.clearTimeout(timer);
        video.removeEventListener('loadedmetadata', onMeta);
        video.removeEventListener('error', onErr);
        resolve();
      };
      const onErr = () => {
        window.clearTimeout(timer);
        video.removeEventListener('loadedmetadata', onMeta);
        video.removeEventListener('error', onErr);
        reject(new Error('Video cannot be decoded in browser'));
      };
      video.addEventListener('loadedmetadata', onMeta, { once: true });
      video.addEventListener('error', onErr, { once: true });
    });

    const durationSec = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
    const srcW = video.videoWidth || 0;
    const srcH = video.videoHeight || 0;

    if (!durationSec || !srcW || !srcH) {
      cleanup();
      return {
        file,
        compressed: false,
        skippedReason: 'Could not read video dimensions — uploading original',
        originalBytes,
        finalBytes: originalBytes,
        savedPct: 0,
      };
    }

    // Check if source bitrate is ALREADY lower than or equal to target (no point re-encoding!)
    const sourceBps = (originalBytes * 8) / durationSec;
    const targetTotalBps = spec.videoBitsPerSecond + spec.audioBitsPerSecond;
    if (sourceBps <= targetTotalBps * 1.12 && srcW <= spec.maxWidth && srcH <= spec.maxHeight) {
      cleanup();
      return {
        file,
        compressed: false,
        skippedReason: `Already optimized (${formatMb(originalBytes)}) — uploading directly`,
        originalBytes,
        finalBytes: originalBytes,
        savedPct: 0,
      };
    }

    const { width, height } = computeScaledSize(srcW, srcH, spec.maxWidth, spec.maxHeight);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx || typeof canvas.captureStream !== 'function') {
      cleanup();
      return {
        file,
        compressed: false,
        skippedReason: 'Canvas encoder unavailable — uploading original',
        originalBytes,
        finalBytes: originalBytes,
        savedPct: 0,
      };
    }

    const canvasStream = canvas.captureStream(spec.maxFps);
    const mixedStream = new MediaStream();
    for (const vt of canvasStream.getVideoTracks()) {
      mixedStream.addTrack(vt);
    }

    // Route video audio into MediaStream WITHOUT playing loudly out the speakers
    try {
      const AudioCtxCtor =
        window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (AudioCtxCtor) {
        audioCtx = new AudioCtxCtor();
        const srcNode = audioCtx.createMediaElementSource(video);
        const destNode = audioCtx.createMediaStreamDestination();
        srcNode.connect(destNode);
        for (const at of destNode.stream.getAudioTracks()) {
          mixedStream.addTrack(at);
        }
        if (audioCtx.state === 'suspended') {
          void audioCtx.resume().catch(() => undefined);
        }
      }
    } catch {
      // Fallback: silent video track if browser blocks audio routing
    }

    const chunks: Blob[] = [];
    let recordedBytes = 0;

    recorder = new MediaRecorder(mixedStream, {
      mimeType: recorderChoice.mimeType,
      videoBitsPerSecond: spec.videoBitsPerSecond,
      audioBitsPerSecond: spec.audioBitsPerSecond,
    });

    const recordedBlob = await new Promise<Blob>((resolve, reject) => {
      if (options?.signal?.aborted) {
        reject(new DOMException('Compression skipped', 'AbortError'));
        return;
      }

      const onAbort = () => {
        try {
          if (recorder && recorder.state !== 'inactive') recorder.stop();
        } catch {
          // ignore
        }
        reject(new DOMException('Compression skipped', 'AbortError'));
      };
      options?.signal?.addEventListener('abort', onAbort, { once: true });

      recorder!.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          chunks.push(ev.data);
          recordedBytes += ev.data.size;
        }
      };

      recorder!.onerror = () => {
        options?.signal?.removeEventListener('abort', onAbort);
        reject(new Error('MediaRecorder encoding failed'));
      };

      recorder!.onstop = () => {
        options?.signal?.removeEventListener('abort', onAbort);
        resolve(new Blob(chunks, { type: recorderChoice.mimeType.split(';')[0] || 'video/webm' }));
      };

      let lastReportAt = 0;
      const drawLoop = () => {
        if (cleaned) return;
        if (video.ended) {
          if (recorder && recorder.state === 'recording') {
            recorder.stop();
          }
          return;
        }
        try {
          ctx.drawImage(video, 0, 0, width, height);
        } catch {
          // ignore transient frame error
        }
        const now = Date.now();
        if (now - lastReportAt >= 300) {
          lastReportAt = now;
          const pct = Math.min(99, Math.max(0, Math.round((video.currentTime / durationSec) * 100)));
          const estTotalBytes =
            video.currentTime > 1 ? Math.round((recordedBytes / video.currentTime) * durationSec) : 0;
          const savingHint =
            estTotalBytes > 0 && estTotalBytes < originalBytes
              ? ` · est. ${formatMb(estTotalBytes)} (${Math.round((1 - estTotalBytes / originalBytes) * 100)}% smaller)`
              : '';
          options?.onProgress?.({
            pct,
            currentTimeSec: video.currentTime,
            durationSec,
            estimatedOutBytes: estTotalBytes,
            bannerText: `Compressing ${pct}% · ${formatClock(video.currentTime)} / ${formatClock(durationSec)}${savingHint}`,
          });
        }
        rafId = requestAnimationFrame(drawLoop);
      };

      video.addEventListener(
        'ended',
        () => {
          if (recorder && recorder.state === 'recording') {
            recorder.stop();
          }
        },
        { once: true }
      );

      video.addEventListener(
        'error',
        () => {
          options?.signal?.removeEventListener('abort', onAbort);
          reject(new Error('Playback error while compressing'));
        },
        { once: true }
      );

      recorder!.start(1000);
      video
        .play()
        .then(() => {
          rafId = requestAnimationFrame(drawLoop);
        })
        .catch((err) => {
          options?.signal?.removeEventListener('abort', onAbort);
          reject(err);
        });
    });

    cleanup();

    // Only keep compressed file if it's genuinely smaller (at least 5% savings)
    if (!recordedBlob || recordedBlob.size === 0 || recordedBlob.size >= originalBytes * 0.95) {
      return {
        file,
        compressed: false,
        skippedReason: `Original (${formatMb(originalBytes)}) was already compact — uploading original`,
        originalBytes,
        finalBytes: originalBytes,
        savedPct: 0,
      };
    }

    const outName = makeCompressedFileName(
      file.name,
      recorderChoice.ext,
      preset === 'saver_360p' ? '360p' : preset === 'balanced_480p' ? '480p' : '720p'
    );
    const outFile = new File([recordedBlob], outName, {
      type: recordedBlob.type || 'video/mp4',
      lastModified: Date.now(),
    });
    const savedPct = Math.round((1 - outFile.size / originalBytes) * 100);
    options?.onProgress?.({
      pct: 100,
      currentTimeSec: durationSec,
      durationSec,
      estimatedOutBytes: outFile.size,
      bannerText: `Compressed ${formatMb(originalBytes)} → ${formatMb(outFile.size)} (${savedPct}% smaller)!`,
    });

    return {
      file: outFile,
      compressed: true,
      originalBytes,
      finalBytes: outFile.size,
      savedPct,
    };
  } catch (err) {
    cleanup();
    if ((err as Error)?.name === 'AbortError') {
      return {
        file,
        compressed: false,
        skippedReason: 'Compression skipped — uploading original file',
        originalBytes,
        finalBytes: originalBytes,
        savedPct: 0,
      };
    }
    return {
      file,
      compressed: false,
      skippedReason: 'Auto-compression unavailable for this file — uploading original',
      originalBytes,
      finalBytes: originalBytes,
      savedPct: 0,
    };
  }
}
