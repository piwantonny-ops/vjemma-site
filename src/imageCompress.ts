function isCompressibleImage(file: File): boolean {
  const mime = (file.type || '').toLowerCase();
  if (mime === 'image/jpeg' || mime === 'image/jpg' || mime === 'image/png' || mime === 'image/webp') {
    return true;
  }
  return /\.(jpe?g|png|webp)$/i.test(file.name || '');
}

function loadBitmapOrImage(file: File): Promise<{
  width: number;
  height: number;
  draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void;
  cleanup: () => void;
}> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      resolve({
        width: img.naturalWidth || img.width || 1,
        height: img.naturalHeight || img.height || 1,
        draw: (ctx, w, h) => ctx.drawImage(img, 0, 0, w, h),
        cleanup: () => URL.revokeObjectURL(objectUrl),
      });
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Could not decode image file.'));
    };
    img.src = objectUrl;
  });
}

function encodeCanvasBlob(
  canvas: HTMLCanvasElement,
  mime: string,
  quality: number
): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), mime, quality);
  });
}

/**
 * Compresses image assets to WebP before uploading to R2:
 * - posters / seasons / logo / livetv: max 300px wide, max 55KB (ultra-fast load)
 * - banners / other images: max 800px wide, max 160KB
 * Video and audio files are returned untouched.
 */
export async function compressImageForFolder(file: File, folder: string): Promise<File> {
  if (typeof document === 'undefined' || !isCompressibleImage(file)) {
    return file;
  }

  const normalizedFolder = (folder || '').trim().toLowerCase();
  const isPosterOrIcon =
    normalizedFolder === 'posters' ||
    normalizedFolder === 'seasons' ||
    normalizedFolder === 'logo' ||
    normalizedFolder === 'livetv';
  const maxWidth = isPosterOrIcon ? 300 : 800;
  const maxBytes = isPosterOrIcon ? 55 * 1024 : 160 * 1024;

  // Already a compliant small WebP under target threshold? Keep as-is.
  if (file.type === 'image/webp' && file.size <= maxBytes) {
    try {
      const probe = await loadBitmapOrImage(file);
      const okWidth = probe.width <= maxWidth;
      probe.cleanup();
      if (okWidth) return file;
    } catch {
      return file;
    }
  }

  let decoded: Awaited<ReturnType<typeof loadBitmapOrImage>> | null = null;
  try {
    decoded = await loadBitmapOrImage(file);
    const baseScale = decoded.width > maxWidth ? maxWidth / decoded.width : 1;
    let targetW = Math.max(1, Math.round(decoded.width * baseScale));
    let targetH = Math.max(1, Math.round(decoded.height * baseScale));

    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) return file;

    const qualitySteps = [0.86, 0.78, 0.7, 0.6, 0.5, 0.4];
    let bestBlob: Blob | null = null;

    for (let dimPass = 0; dimPass < 3; dimPass++) {
      canvas.width = targetW;
      canvas.height = targetH;
      ctx.clearRect(0, 0, targetW, targetH);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      decoded.draw(ctx, targetW, targetH);

      for (const q of qualitySteps) {
        const blob = await encodeCanvasBlob(canvas, 'image/webp', q);
        if (!blob) continue;
        if (!bestBlob || blob.size < bestBlob.size) {
          bestBlob = blob;
        }
        if (blob.size <= maxBytes) {
          bestBlob = blob;
          break;
        }
      }

      if (bestBlob && bestBlob.size <= maxBytes) break;
      targetW = Math.max(80, Math.round(targetW * 0.8));
      targetH = Math.max(80, Math.round(targetH * 0.8));
    }

    if (!bestBlob) return file;

    const cleanBase = (file.name || 'image').replace(/\.[a-z0-9]+$/i, '') || 'image';
    return new File([bestBlob], `${cleanBase}.webp`, {
      type: 'image/webp',
      lastModified: Date.now(),
    });
  } catch {
    return file;
  } finally {
    decoded?.cleanup();
  }
}
