import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

const DEFAULT_R2_WORKER_URL = 'https://vjemma-upload.piwantonny.workers.dev';
const DEFAULT_R2_BUCKET = 'vjemma-movies';

export function resolveR2WorkerUrl(): string {
  return (process.env.VITE_R2_UPLOAD_WORKER_URL || DEFAULT_R2_WORKER_URL)
    .trim()
    .replace(/\/upload\/?$/i, '')
    .replace(/\/+$/, '');
}

export function resolveR2BucketName(): string {
  const raw = (process.env.VITE_R2_BUCKET || '').trim();
  if (!raw || raw === 'vj-emma-movies') return DEFAULT_R2_BUCKET;
  return raw;
}

function isIsolatedTestMode(): boolean {
  return Boolean(process.env.STORE_DATA_DIR && process.env.STORE_DATA_DIR.trim());
}

function resolveIsolatedTestFile(fileName: string): string {
  const baseDir = path.resolve((process.env.STORE_DATA_DIR || '/tmp/vjemma_test_store').trim());
  const cleanName = path.basename(fileName).replace(/[^a-zA-Z0-9._-]/g, '_');
  const resolved = path.resolve(baseDir, cleanName || 'store.json');
  if (!resolved.startsWith(baseDir + path.sep)) {
    throw new Error('Invalid store file path');
  }
  return resolved;
}

function readIsolatedTestJson<T>(fileName: string): T | null {
  if (!isIsolatedTestMode()) return null;
  try {
    const filePath = resolveIsolatedTestFile(fileName);
    if (!fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, 'utf8');
    if (!raw.trim()) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function writeIsolatedTestJson(fileName: string, value: unknown): boolean {
  if (!isIsolatedTestMode()) return false;
  if (process.env.VJEMMA_TEST_FAIL_R2 === '1') return false;
  try {
    const filePath = resolveIsolatedTestFile(fileName);
    const dir = path.dirname(filePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    fs.writeFileSync(filePath, JSON.stringify(value), 'utf8');
    return true;
  } catch {
    return false;
  }
}

const memoryCache = new Map<string, { value: unknown; fetchedAt: number }>();
const CACHE_TTL_MS = 3000;

function getOptionalEncryptionKey(): Buffer | null {
  const secret = String(
    process.env.R2_STORE_SECRET || process.env.ADMIN_SESSION_SECRET || ''
  ).trim();
  if (secret.length < 16) return null;
  return crypto.createHash('sha256').update(`vjemma_store:${secret}`).digest();
}

interface EncryptedEnvelope {
  v: 1;
  enc: 'aes-256-gcm';
  storeEnc?: boolean;
  iv: string;
  tag: string;
  data: string;
}

function encryptForR2(payload: unknown, key: Buffer): EncryptedEnvelope {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const plain = Buffer.from(JSON.stringify(payload), 'utf8');
  const encrypted = Buffer.concat([cipher.update(plain), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    v: 1,
    enc: 'aes-256-gcm',
    storeEnc: true,
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    data: encrypted.toString('base64'),
  };
}

function decryptFromR2<T>(rawObj: unknown, key: Buffer): T | null {
  if (!rawObj || typeof rawObj !== 'object') return null;
  const env = rawObj as Partial<EncryptedEnvelope>;
  if (
    env.v !== 1 ||
    env.enc !== 'aes-256-gcm' ||
    typeof env.iv !== 'string' ||
    typeof env.tag !== 'string' ||
    typeof env.data !== 'string'
  ) {
    return null;
  }
  try {
    const decipher = crypto.createDecipheriv(
      'aes-256-gcm',
      key,
      Buffer.from(env.iv, 'base64')
    );
    decipher.setAuthTag(Buffer.from(env.tag, 'base64'));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(env.data, 'base64')),
      decipher.final(),
    ]);
    return JSON.parse(decrypted.toString('utf8')) as T;
  } catch {
    return null;
  }
}

async function fetchR2Json<T>(key: string): Promise<T | null> {
  const base = resolveR2WorkerUrl();
  for (let attempt = 0; attempt < 2; attempt++) {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), 7000) : null;
    try {
      const res = await fetch(`${base}/file/${encodeURIComponent(key)}?t=${Date.now()}`, {
        method: 'GET',
        signal: controller ? controller.signal : undefined,
      });
      if (res.status === 404) return null;
      if (!res.ok) {
        if (attempt === 0) continue;
        return null;
      }
      const text = await res.text();
      if (!text || text.trimStart().startsWith('<')) return null;
      return JSON.parse(text) as T;
    } catch {
      if (attempt === 0) continue;
      return null;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
  return null;
}

async function uploadR2Json(key: string, payload: unknown): Promise<boolean> {
  const base = resolveR2WorkerUrl();
  const jsonText = JSON.stringify(payload);
  for (let attempt = 0; attempt < 2; attempt++) {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), 10000) : null;
    try {
      const form = new FormData();
      form.append('file', new Blob([jsonText], { type: 'application/json' }), key);
      form.append('key', key);
      form.append('bucket', resolveR2BucketName());

      const res = await fetch(`${base}/upload`, {
        method: 'POST',
        body: form,
        signal: controller ? controller.signal : undefined,
      });
      if (res.ok) return true;
    } catch {
      // Retry once below
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
  return false;
}

export async function readPublicDoc<T>(
  r2Key: string,
  localFileName: string,
  bypassCache = false
): Promise<T | null> {
  const cacheKey = `pub:${r2Key}`;
  const cached = memoryCache.get(cacheKey);
  if (!bypassCache && cached && Date.now() - cached.fetchedAt < CACHE_TTL_MS) {
    return cached.value as T;
  }

  if (isIsolatedTestMode()) {
    const testDoc = readIsolatedTestJson<T>(localFileName);
    if (testDoc !== null) {
      memoryCache.set(cacheKey, { value: testDoc, fetchedAt: Date.now() });
      return testDoc;
    }
    return cached ? (cached.value as T) : null;
  }

  const fromR2 = await fetchR2Json<T>(r2Key);
  if (fromR2 && typeof fromR2 === 'object') {
    memoryCache.set(cacheKey, { value: fromR2, fetchedAt: Date.now() });
    return fromR2;
  }

  return cached ? (cached.value as T) : null;
}

export async function writePublicDoc<T>(
  r2Key: string,
  localFileName: string,
  value: T
): Promise<boolean> {
  const cacheKey = `pub:${r2Key}`;

  if (isIsolatedTestMode()) {
    const ok = writeIsolatedTestJson(localFileName, value);
    if (ok) {
      memoryCache.set(cacheKey, { value, fetchedAt: Date.now() });
    }
    return ok;
  }

  // Write to Cloudflare R2 FIRST and await confirmation before reporting success
  const r2Ok = await uploadR2Json(r2Key, value);
  if (!r2Ok) {
    memoryCache.delete(cacheKey);
    return false;
  }

  memoryCache.set(cacheKey, { value, fetchedAt: Date.now() });
  return true;
}

function unwrapPrivatePayload<T>(rawObj: unknown, encKey: Buffer | null): T | null {
  if (!rawObj || typeof rawObj !== 'object') return null;
  const envObj = rawObj as Partial<EncryptedEnvelope>;
  if (envObj.enc === 'aes-256-gcm') {
    if (encKey) {
      const decrypted = decryptFromR2<T>(rawObj, encKey);
      if (decrypted !== null) return decrypted;
    }
    if (envObj.storeEnc !== true) {
      return rawObj as T;
    }
    return null;
  }
  return rawObj as T;
}

export async function readPrivateDoc<T>(
  r2Key: string,
  localFileName: string,
  bypassCache = false
): Promise<T | null> {
  const cacheKey = `priv:${r2Key}`;
  const cached = memoryCache.get(cacheKey);
  if (!bypassCache && cached && Date.now() - cached.fetchedAt < CACHE_TTL_MS) {
    return cached.value as T;
  }

  const encKey = getOptionalEncryptionKey();

  if (isIsolatedTestMode()) {
    const testRaw = readIsolatedTestJson<unknown>(localFileName);
    if (testRaw !== null) {
      const unwrapped = unwrapPrivatePayload<T>(testRaw, encKey);
      if (unwrapped !== null) {
        memoryCache.set(cacheKey, { value: unwrapped, fetchedAt: Date.now() });
        return unwrapped;
      }
    }
    return cached ? (cached.value as T) : null;
  }

  const rawR2 = await fetchR2Json<unknown>(r2Key);
  if (rawR2 && typeof rawR2 === 'object') {
    const unwrapped = unwrapPrivatePayload<T>(rawR2, encKey);
    if (unwrapped !== null) {
      memoryCache.set(cacheKey, { value: unwrapped, fetchedAt: Date.now() });
      return unwrapped;
    }
  }

  return cached ? (cached.value as T) : null;
}

export async function writePrivateDoc<T>(
  r2Key: string,
  localFileName: string,
  value: T
): Promise<boolean> {
  const cacheKey = `priv:${r2Key}`;
  const encKey = getOptionalEncryptionKey();
  const payload = encKey ? encryptForR2(value, encKey) : value;

  if (isIsolatedTestMode()) {
    const ok = writeIsolatedTestJson(localFileName, payload);
    if (ok) {
      memoryCache.set(cacheKey, { value, fetchedAt: Date.now() });
    }
    return ok;
  }

  // Write to Cloudflare R2 FIRST and await confirmation
  const r2Ok = await uploadR2Json(r2Key, payload);
  if (!r2Ok) {
    memoryCache.delete(cacheKey);
    return false;
  }

  memoryCache.set(cacheKey, { value, fetchedAt: Date.now() });
  return true;
}

export function clearStoreMemoryCache(): void {
  memoryCache.clear();
}

