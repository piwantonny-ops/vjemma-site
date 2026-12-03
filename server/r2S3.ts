import crypto from 'crypto';

export interface R2S3Config {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucketName: string;
  publicUrl: string;
}

function sha256Hex(data: string | Buffer): string {
  return crypto.createHash('sha256').update(data).digest('hex');
}

function hmacSha256(key: Buffer | string, data: string): Buffer {
  return crypto.createHmac('sha256', key).update(data, 'utf8').digest();
}

function getSignatureKey(
  secretAccessKey: string,
  dateStamp: string,
  region = 'auto',
  service = 's3'
): Buffer {
  const kDate = hmacSha256(`AWS4${secretAccessKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, region);
  const kService = hmacSha256(kRegion, service);
  return hmacSha256(kService, 'aws4_request');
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

function formatAmzDate(date = new Date()): { amzDate: string; dateStamp: string } {
  const iso = date.toISOString().replace(/[:-]|\.\d{3}/g, '');
  return {
    amzDate: iso,
    dateStamp: iso.slice(0, 8),
  };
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
    return '4. Bucket Name must be lowercase letters, numbers, or hyphens (e.g. vj-emma-movies).';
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

export function getR2EndpointHost(accountId: string): string {
  return `${accountId.trim().toLowerCase()}.r2.cloudflarestorage.com`;
}

export async function signedR2Fetch(
  cfg: R2S3Config,
  opts: {
    method: 'GET' | 'POST' | 'PUT' | 'DELETE' | 'HEAD';
    objectKey?: string;
    query?: Record<string, string>;
    body?: string | Buffer;
    contentType?: string;
    includeContentMd5?: boolean;
  }
): Promise<globalThis.Response> {
  const host = getR2EndpointHost(cfg.accountId);
  const bucketEncoded = rfc3986Encode(cfg.bucketName.trim());
  const keyPath = opts.objectKey ? `/${encodeS3KeyPath(opts.objectKey)}` : '';
  const canonicalUri = `/${bucketEncoded}${keyPath}`;

  const queryEntries = Object.entries(opts.query || {}).sort(([a], [b]) =>
    a < b ? -1 : a > b ? 1 : 0
  );
  const canonicalQueryString = queryEntries
    .map(([k, v]) => `${rfc3986Encode(k)}=${rfc3986Encode(v)}`)
    .join('&');

  const bodyBuf = opts.body
    ? typeof opts.body === 'string'
      ? Buffer.from(opts.body, 'utf8')
      : opts.body
    : Buffer.alloc(0);
  const payloadHash = sha256Hex(bodyBuf);
  const { amzDate, dateStamp } = formatAmzDate();

  const headerMap: Record<string, string> = {
    host,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
  };
  if (opts.contentType) {
    headerMap['content-type'] = opts.contentType;
  }
  if (opts.includeContentMd5) {
    headerMap['content-md5'] = crypto.createHash('md5').update(bodyBuf).digest('base64');
  }

  const sortedHeaderNames = Object.keys(headerMap).sort();
  const canonicalHeaders = sortedHeaderNames.map((k) => `${k}:${headerMap[k]}\n`).join('');
  const signedHeaders = sortedHeaderNames.join(';');

  const canonicalRequest = [
    opts.method,
    canonicalUri,
    canonicalQueryString,
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n');

  const credentialScope = `${dateStamp}/auto/s3/aws4_request`;
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join('\n');

  const signingKey = getSignatureKey(cfg.secretAccessKey.trim(), dateStamp, 'auto', 's3');
  const signature = crypto
    .createHmac('sha256', signingKey)
    .update(stringToSign, 'utf8')
    .digest('hex');

  const authorization = `AWS4-HMAC-SHA256 Credential=${cfg.accessKeyId.trim()}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;

  const fetchHeaders: Record<string, string> = {
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
    Authorization: authorization,
  };
  if (opts.contentType) {
    fetchHeaders['Content-Type'] = opts.contentType;
  }
  if (headerMap['content-md5']) {
    fetchHeaders['Content-MD5'] = headerMap['content-md5'];
  }

  const url = `https://${host}${canonicalUri}${canonicalQueryString ? `?${canonicalQueryString}` : ''}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    return await fetch(url, {
      method: opts.method,
      headers: fetchHeaders,
      body:
        opts.method === 'GET' || opts.method === 'HEAD' || opts.method === 'DELETE'
          ? undefined
          : bodyBuf
            ? new Uint8Array(bodyBuf)
            : undefined,
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

export function createPresignedR2PutUrl(
  cfg: R2S3Config,
  opts: {
    objectKey: string;
    query?: Record<string, string>;
    expiresSeconds?: number;
  }
): string {
  const host = getR2EndpointHost(cfg.accountId);
  const bucketEncoded = rfc3986Encode(cfg.bucketName.trim());
  const canonicalUri = `/${bucketEncoded}/${encodeS3KeyPath(opts.objectKey)}`;
  const { amzDate, dateStamp } = formatAmzDate();
  const expires = Math.min(86400, Math.max(60, opts.expiresSeconds || 3600));
  const credentialScope = `${dateStamp}/auto/s3/aws4_request`;

  const allParams: Record<string, string> = {
    ...(opts.query || {}),
    'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
    'X-Amz-Credential': `${cfg.accessKeyId.trim()}/${credentialScope}`,
    'X-Amz-Date': amzDate,
    'X-Amz-Expires': String(expires),
    'X-Amz-SignedHeaders': 'host',
  };

  const canonicalQueryString = Object.entries(allParams)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${rfc3986Encode(k)}=${rfc3986Encode(v)}`)
    .join('&');

  const canonicalRequest = [
    'PUT',
    canonicalUri,
    canonicalQueryString,
    `host:${host}\n`,
    'host',
    'UNSIGNED-PAYLOAD',
  ].join('\n');

  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join('\n');

  const signingKey = getSignatureKey(cfg.secretAccessKey.trim(), dateStamp, 'auto', 's3');
  const signature = crypto
    .createHmac('sha256', signingKey)
    .update(stringToSign, 'utf8')
    .digest('hex');

  return `https://${host}${canonicalUri}?${canonicalQueryString}&X-Amz-Signature=${signature}`;
}

function extractXmlTag(xml: string, tag: string): string {
  const match = xml.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, 'i'));
  return match ? match[1].trim() : '';
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export async function applyR2BucketCors(cfg: R2S3Config): Promise<boolean> {
  const corsXml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<CORSConfiguration>',
    '  <CORSRule>',
    '    <AllowedOrigin>*</AllowedOrigin>',
    '    <AllowedMethod>GET</AllowedMethod>',
    '    <AllowedMethod>HEAD</AllowedMethod>',
    '    <AllowedMethod>PUT</AllowedMethod>',
    '    <AllowedMethod>POST</AllowedMethod>',
    '    <AllowedMethod>DELETE</AllowedMethod>',
    '    <AllowedHeader>*</AllowedHeader>',
    '    <ExposeHeader>ETag</ExposeHeader>',
    '    <ExposeHeader>Content-Length</ExposeHeader>',
    '    <ExposeHeader>Content-Type</ExposeHeader>',
    '    <ExposeHeader>Accept-Ranges</ExposeHeader>',
    '    <MaxAgeSeconds>86400</MaxAgeSeconds>',
    '  </CORSRule>',
    '</CORSConfiguration>',
  ].join('\n');

  try {
    const res = await signedR2Fetch(cfg, {
      method: 'PUT',
      query: { cors: '' },
      body: corsXml,
      contentType: 'application/xml',
      includeContentMd5: true,
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function testR2S3Connection(cfg: R2S3Config): Promise<{
  ok: boolean;
  message: string;
  corsConfigured?: boolean;
}> {
  const validationErr = validateR2Config(cfg);
  if (validationErr) {
    return { ok: false, message: validationErr };
  }

  try {
    const listRes = await signedR2Fetch(cfg, {
      method: 'GET',
      query: { 'list-type': '2', 'max-keys': '1' },
    });
    const text = await listRes.text();
    if (!listRes.ok) {
      const code = extractXmlTag(text, 'Code');
      const msg = extractXmlTag(text, 'Message');
      return {
        ok: false,
        message:
          msg ||
          (code
            ? `R2 rejected connection (${code}). Check Account ID, Access Key, Secret, and Bucket Name.`
            : `R2 returned HTTP ${listRes.status}.`),
      };
    }

    const corsOk = await applyR2BucketCors(cfg);
    return {
      ok: true,
      message: `Connected to bucket ${cfg.bucketName.trim()}`,
      corsConfigured: corsOk,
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

export async function initiateR2MultipartUpload(
  cfg: R2S3Config,
  objectKey: string,
  contentType: string
): Promise<{ uploadId: string; key: string; publicUrl: string }> {
  const res = await signedR2Fetch(cfg, {
    method: 'POST',
    objectKey,
    query: { uploads: '' },
    contentType: contentType || 'application/octet-stream',
  });
  const xml = await res.text();
  if (!res.ok) {
    const msg = extractXmlTag(xml, 'Message') || extractXmlTag(xml, 'Code') || `HTTP ${res.status}`;
    throw new Error(`Could not start R2 multipart upload: ${msg}`);
  }
  const uploadId = extractXmlTag(xml, 'UploadId');
  if (!uploadId) {
    throw new Error('R2 did not return a multipart UploadId.');
  }
  return {
    uploadId,
    key: objectKey,
    publicUrl: buildR2PublicObjectUrl(cfg.publicUrl, objectKey),
  };
}

export async function listR2UploadedParts(
  cfg: R2S3Config,
  objectKey: string,
  uploadId: string
): Promise<{ partNumber: number; etag: string; size: number }[]> {
  const parts: { partNumber: number; etag: string; size: number }[] = [];
  let marker = '';

  for (let page = 0; page < 10; page++) {
    const query: Record<string, string> = { uploadId, 'max-parts': '1000' };
    if (marker) query['part-number-marker'] = marker;

    const res = await signedR2Fetch(cfg, {
      method: 'GET',
      objectKey,
      query,
    });
    if (!res.ok) break;
    const xml = await res.text();
    const partBlocks = xml.match(/<Part>[\s\S]*?<\/Part>/gi) || [];
    for (const block of partBlocks) {
      const partNumber = Number(extractXmlTag(block, 'PartNumber'));
      const etag = extractXmlTag(block, 'ETag').replace(/&quot;/g, '"');
      const size = Number(extractXmlTag(block, 'Size'));
      if (Number.isFinite(partNumber) && partNumber > 0 && etag) {
        parts.push({ partNumber, etag, size: Number.isFinite(size) ? size : 0 });
      }
    }
    const isTruncated = extractXmlTag(xml, 'IsTruncated').toLowerCase() === 'true';
    const nextMarker = extractXmlTag(xml, 'NextPartNumberMarker');
    if (!isTruncated || !nextMarker) break;
    marker = nextMarker;
  }

  return parts;
}

export async function completeR2MultipartUpload(
  cfg: R2S3Config,
  objectKey: string,
  uploadId: string,
  parts: { partNumber: number; etag: string }[]
): Promise<{ publicUrl: string }> {
  const sorted = [...parts]
    .filter((p) => Number.isFinite(p.partNumber) && p.partNumber > 0 && p.etag)
    .sort((a, b) => a.partNumber - b.partNumber);

  if (sorted.length === 0) {
    throw new Error('No uploaded chunks were found to finalize.');
  }

  const xmlBody = [
    '<CompleteMultipartUpload>',
    ...sorted.map((p) => {
      const cleanTag = p.etag.startsWith('"') ? p.etag : `"${p.etag.replace(/"/g, '')}"`;
      return `  <Part><PartNumber>${p.partNumber}</PartNumber><ETag>${escapeXml(cleanTag)}</ETag></Part>`;
    }),
    '</CompleteMultipartUpload>',
  ].join('\n');

  const res = await signedR2Fetch(cfg, {
    method: 'POST',
    objectKey,
    query: { uploadId },
    body: xmlBody,
    contentType: 'application/xml',
  });
  const xml = await res.text();
  if (!res.ok) {
    const msg = extractXmlTag(xml, 'Message') || extractXmlTag(xml, 'Code') || `HTTP ${res.status}`;
    throw new Error(`Could not finalize R2 upload: ${msg}`);
  }

  return {
    publicUrl: buildR2PublicObjectUrl(cfg.publicUrl, objectKey),
  };
}

export async function abortR2MultipartUpload(
  cfg: R2S3Config,
  objectKey: string,
  uploadId: string
): Promise<boolean> {
  try {
    const res = await signedR2Fetch(cfg, {
      method: 'DELETE',
      objectKey,
      query: { uploadId },
    });
    return res.ok || res.status === 404;
  } catch {
    return false;
  }
}
