import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CreateMultipartUploadCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  ListPartsCommand,
  PutBucketCorsCommand,
  PutObjectCommand,
  S3Client,
  UploadPartCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

export interface R2S3Config {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucketName: string;
  publicUrl: string;
}

function rfc3986Encode(str: string): string {
  return encodeURIComponent(str).replace(
    /[!'()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`
  );
}

function encodeS3KeyPath(key: string): string {
  return key
    .replace(/^\/+/, '')
    .split('/')
    .filter(Boolean)
    .map((seg) => rfc3986Encode(seg))
    .join('/');
}

export function normalizeR2PublicUrl(raw: string): string {
  const trimmed = (raw || '').trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
}

export function buildR2PublicObjectUrl(publicBaseUrl: string, key: string): string {
  const base = normalizeR2PublicUrl(publicBaseUrl);
  const encodedKey = encodeS3KeyPath(key);
  if (!base) return '';
  return `${base}/${encodedKey}`;
}

export function getR2EndpointHost(accountId: string): string {
  return `${accountId.trim().toLowerCase()}.r2.cloudflarestorage.com`;
}

export function validateR2Config(cfg: Partial<R2S3Config>): string | null {
  const accountId = (cfg.accountId || '').trim();
  const accessKeyId = (cfg.accessKeyId || '').trim();
  const secretAccessKey = (cfg.secretAccessKey || '').trim();
  const bucketName = (cfg.bucketName || '').trim();
  const publicUrl = normalizeR2PublicUrl(cfg.publicUrl || '');

  if (!/^[a-f0-9]{32}$/i.test(accountId)) {
    return '1. Account ID must be a 32-character Cloudflare hex ID (from R2 Overview).';
  }
  if (!accessKeyId || accessKeyId.length < 16) {
    return '2. Access Key ID is required (from Cloudflare R2 API Tokens).';
  }
  if (!secretAccessKey || secretAccessKey.length < 24) {
    return '3. Secret Access Key is required (from Cloudflare R2 API Tokens).';
  }
  if (!/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucketName)) {
    return '4. Bucket Name must be lowercase letters, numbers, or hyphens (e.g. vjemma-movies).';
  }
  try {
    const u = new URL(publicUrl);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') {
      return '5. Public URL must start with https:// (e.g. https://pub-...r2.dev).';
    }
  } catch {
    return '5. Public URL must be a valid URL (e.g. https://pub-...r2.dev).';
  }
  return null;
}

export function createR2S3Client(cfg: R2S3Config): S3Client {
  return new S3Client({
    region: 'auto',
    endpoint: `https://${getR2EndpointHost(cfg.accountId)}`,
    credentials: {
      accessKeyId: cfg.accessKeyId.trim(),
      secretAccessKey: cfg.secretAccessKey.trim(),
    },
    forcePathStyle: true,
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
  });
}

export function sanitizeDownloadFilename(rawName?: string, fallbackExt = '.mp4'): string {
  const raw = String(rawName || '')
    .split(/[\\/]/)
    .pop()!
    .trim()
    .replace(/[^a-zA-Z0-9._\s-]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 140);
  if (!raw || raw === '.' || raw === '..') return `vj-emma-video${fallbackExt}`;
  return /\.[a-z0-9]{2,5}$/i.test(raw) ? raw : `${raw}${fallbackExt}`;
}

export function extractR2KeyFromUrl(urlOrKey: string, configuredPublicUrl = ''): string {
  const raw = String(urlOrKey || '').trim();
  if (!raw) return '';
  if (!/^https?:\/\//i.test(raw)) {
    const noSlash = raw.replace(/^\/+/, '');
    if (noSlash.startsWith('file/')) {
      return decodeURIComponent(noSlash.slice(5));
    }
    return decodeURIComponent(noSlash);
  }

  try {
    const u = new URL(raw);
    const normPublic = normalizeR2PublicUrl(configuredPublicUrl);
    if (normPublic && raw.startsWith(`${normPublic}/`)) {
      return decodeURIComponent(raw.slice(normPublic.length + 1).split('?')[0]);
    }
    let path = u.pathname.replace(/^\/+/, '');
    if (path.startsWith('file/')) {
      path = path.slice(5);
    }
    return decodeURIComponent(path);
  } catch {
    return '';
  }
}

export async function applyR2BucketCorsDetailed(cfg: R2S3Config): Promise<{
  ok: boolean;
  error?: string;
}> {
  try {
    const client = createR2S3Client(cfg);
    await client.send(
      new PutBucketCorsCommand({
        Bucket: cfg.bucketName.trim(),
        CORSConfiguration: {
          CORSRules: [
            {
              AllowedOrigins: ['*'],
              AllowedMethods: ['GET', 'HEAD', 'PUT', 'POST', 'DELETE'],
              AllowedHeaders: ['*'],
              ExposeHeaders: ['ETag', 'Content-Length', 'Content-Type', 'Accept-Ranges'],
              MaxAgeSeconds: 86400,
            },
          ],
        },
      })
    );
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'PutBucketCors rejected by Cloudflare R2.',
    };
  }
}

export async function applyR2BucketCors(cfg: R2S3Config): Promise<boolean> {
  const res = await applyR2BucketCorsDetailed(cfg);
  return res.ok;
}

export async function testR2S3Connection(cfg: R2S3Config): Promise<{
  ok: boolean;
  message: string;
  corsConfigured?: boolean;
  corsError?: string;
}> {
  const validationErr = validateR2Config(cfg);
  if (validationErr) {
    return { ok: false, message: validationErr };
  }

  try {
    const client = createR2S3Client(cfg);
    await client.send(
      new ListObjectsV2Command({
        Bucket: cfg.bucketName.trim(),
        MaxKeys: 1,
      })
    );
    const corsRes = await applyR2BucketCorsDetailed(cfg);
    return {
      ok: true,
      message: corsRes.ok
        ? `Connected to bucket ${cfg.bucketName.trim()} (CORS enabled)`
        : `Connected to bucket ${cfg.bucketName.trim()}, but automatic CORS setup failed (${corsRes.error}). Add CORS manually in Cloudflare R2 Settings or use an Admin Read & Write R2 token.`,
      corsConfigured: corsRes.ok,
      ...(corsRes.ok ? {} : { corsError: corsRes.error }),
    };
  } catch (err) {
    return {
      ok: false,
      message:
        err instanceof Error
          ? `Could not reach Cloudflare R2: ${err.message}`
          : 'Could not reach Cloudflare R2.',
    };
  }
}

export const R2_MEDIA_CACHE_CONTROL = 'public, max-age=31536000, immutable';

export async function createPresignedR2PutUrl(
  cfg: R2S3Config,
  opts: {
    objectKey: string;
    query?: Record<string, string>;
    contentType?: string;
    cacheControl?: string;
    expiresSeconds?: number;
  }
): Promise<string> {
  const client = createR2S3Client(cfg);
  const expiresIn = Math.min(86400, Math.max(60, opts.expiresSeconds || 3600));
  const uploadId = opts.query?.uploadId;
  const partNumber = opts.query?.partNumber ? Number(opts.query.partNumber) : 0;

  if (uploadId && Number.isInteger(partNumber) && partNumber >= 1) {
    const cmd = new UploadPartCommand({
      Bucket: cfg.bucketName.trim(),
      Key: opts.objectKey.replace(/^\/+/, ''),
      UploadId: uploadId,
      PartNumber: partNumber,
    });
    return getSignedUrl(client, cmd, { expiresIn });
  }

  const cmd = new PutObjectCommand({
    Bucket: cfg.bucketName.trim(),
    Key: opts.objectKey.replace(/^\/+/, ''),
    CacheControl: opts.cacheControl || R2_MEDIA_CACHE_CONTROL,
    ...(opts.contentType ? { ContentType: opts.contentType } : {}),
  });
  return getSignedUrl(client, cmd, { expiresIn });
}

export async function createPresignedR2PartUrl(
  cfg: R2S3Config,
  opts: {
    key: string;
    uploadId: string;
    partNumber: number;
    expiresSeconds?: number;
  }
): Promise<string> {
  const client = createR2S3Client(cfg);
  const expiresIn = Math.min(86400, Math.max(60, opts.expiresSeconds || 3600));
  const cmd = new UploadPartCommand({
    Bucket: cfg.bucketName.trim(),
    Key: opts.key.replace(/^\/+/, ''),
    UploadId: opts.uploadId,
    PartNumber: opts.partNumber,
  });
  return getSignedUrl(client, cmd, { expiresIn });
}

export async function createPresignedR2DownloadUrl(
  cfg: R2S3Config,
  opts: {
    key: string;
    fileName?: string;
    expiresSeconds?: number;
  }
): Promise<string> {
  const client = createR2S3Client(cfg);
  const cleanKey = opts.key.replace(/^\/+/, '');
  const extMatch = cleanKey.match(/\.[a-z0-9]{2,5}$/i);
  const safeName = sanitizeDownloadFilename(
    opts.fileName || cleanKey.split('/').pop(),
    extMatch ? extMatch[0] : '.mp4'
  );
  const cmd = new GetObjectCommand({
    Bucket: cfg.bucketName.trim(),
    Key: cleanKey,
    ResponseContentDisposition: `attachment; filename="${safeName.replace(/"/g, '')}"; filename*=UTF-8''${encodeURIComponent(safeName)}`,
    ResponseContentType: 'application/octet-stream',
  });
  return getSignedUrl(client, cmd, {
    expiresIn: Math.min(3600, Math.max(60, opts.expiresSeconds || 600)),
  });
}

export async function initiateR2MultipartUpload(
  cfg: R2S3Config,
  objectKey: string,
  contentType: string
): Promise<{ uploadId: string; key: string; publicUrl: string }> {
  const client = createR2S3Client(cfg);
  const cleanKey = objectKey.replace(/^\/+/, '');
  const res = await client.send(
    new CreateMultipartUploadCommand({
      Bucket: cfg.bucketName.trim(),
      Key: cleanKey,
      ContentType: contentType || 'application/octet-stream',
      CacheControl: R2_MEDIA_CACHE_CONTROL,
    })
  );
  if (!res.UploadId) {
    throw new Error('R2 did not return a multipart UploadId.');
  }
  return {
    uploadId: res.UploadId,
    key: cleanKey,
    publicUrl: buildR2PublicObjectUrl(cfg.publicUrl, cleanKey),
  };
}

export async function listR2UploadedParts(
  cfg: R2S3Config,
  objectKey: string,
  uploadId: string
): Promise<{ partNumber: number; etag: string; size: number }[]> {
  const client = createR2S3Client(cfg);
  const cleanKey = objectKey.replace(/^\/+/, '');
  const parts: { partNumber: number; etag: string; size: number }[] = [];
  let marker: string | undefined;

  for (let page = 0; page < 10; page++) {
    try {
      const res = await client.send(
        new ListPartsCommand({
          Bucket: cfg.bucketName.trim(),
          Key: cleanKey,
          UploadId: uploadId,
          MaxParts: 1000,
          ...(marker ? { PartNumberMarker: marker } : {}),
        })
      );
      for (const p of res.Parts || []) {
        if (p.PartNumber && p.ETag) {
          parts.push({
            partNumber: p.PartNumber,
            etag: p.ETag,
            size: Number(p.Size || 0),
          });
        }
      }
      if (!res.IsTruncated || !res.NextPartNumberMarker) break;
      marker = String(res.NextPartNumberMarker);
    } catch {
      break;
    }
  }
  return parts;
}

export async function completeR2MultipartUpload(
  cfg: R2S3Config,
  objectKey: string,
  uploadId: string,
  parts: { partNumber?: number; PartNumber?: number; etag?: string; ETag?: string }[]
): Promise<{ publicUrl: string }> {
  const client = createR2S3Client(cfg);
  const cleanKey = objectKey.replace(/^\/+/, '');
  const normalized = parts
    .map((p) => ({
      PartNumber: Number(p.PartNumber ?? p.partNumber ?? 0),
      ETag: String(p.ETag ?? p.etag ?? '').trim(),
    }))
    .filter((p) => Number.isInteger(p.PartNumber) && p.PartNumber > 0 && Boolean(p.ETag))
    .sort((a, b) => a.PartNumber - b.PartNumber)
    .map((p) => ({
      PartNumber: p.PartNumber,
      ETag: p.ETag.startsWith('"') ? p.ETag : `"${p.ETag.replace(/"/g, '')}"`,
    }));

  if (normalized.length === 0) {
    throw new Error('No uploaded chunks were found to finalize.');
  }

  await client.send(
    new CompleteMultipartUploadCommand({
      Bucket: cfg.bucketName.trim(),
      Key: cleanKey,
      UploadId: uploadId,
      MultipartUpload: {
        Parts: normalized,
      },
    })
  );

  return {
    publicUrl: buildR2PublicObjectUrl(cfg.publicUrl, cleanKey),
  };
}

export async function abortR2MultipartUpload(
  cfg: R2S3Config,
  objectKey: string,
  uploadId: string
): Promise<boolean> {
  try {
    const client = createR2S3Client(cfg);
    await client.send(
      new AbortMultipartUploadCommand({
        Bucket: cfg.bucketName.trim(),
        Key: objectKey.replace(/^\/+/, ''),
        UploadId: uploadId,
      })
    );
    return true;
  } catch {
    return false;
  }
}
