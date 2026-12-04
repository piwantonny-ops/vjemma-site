import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { getKvDoc, isSqliteEnabled, setKvDoc } from './sqliteDb.js';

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

function resolveLocalStoreDir(): string {
  if (process.env.STORE_DATA_DIR && process.env.STORE_DATA_DIR.trim()) {
    return path.resolve(process.env.STORE_DATA_DIR.trim());
  }
  if (process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME) {
    return '/tmp/vjemma_store';
  }
  return path.resolve(process.cwd(), '.data', 'vjemma_store');
}

function safeLocalFilePath(fileName: string): string {
  const baseDir = resolveLocalStoreDir();
  const cleanName = path.basename(fileName).replace(/[^a-zA-Z0-9._-]/g, '_');
  const resolved = path.resolve(baseDir, cleanName || 'store.json');
  if (!resolved.startsWith(baseDir + path.sep)) {
    throw new Error('Invalid store file path');
  }
  return resolved;
}

const memoryCache = new Map<string, { value: unknown; fetchedAt: number }>();
const CACHE_TTL_MS = 3000;

function readLocalJson<T>(fileName: string): T | null {
  try {
    const filePath = safeLocalFilePath(fileName);
    if (!fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, 'utf8');
    if (!raw.trim()) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function writeLocalJson(fileName: string, value: unknown): void {
  try {
    const filePath = safeLocalFilePath(fileName);
    const dir = path.dirname(filePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    fs.writeFileSync(filePath, JSON.stringify(value), 'utf8');
  } catch {
    // Non-fatal on restricted filesystems
  }
}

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
    const timer = controller ? setTimeout(() => controller.abort(), 5000) : null;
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
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), 6000) : null;
  try {
    const jsonText = JSON.stringify(payload);
    const form = new FormData();
    form.append('file', new Blob([jsonText], { type: 'application/json' }), key);
    form.append('key', key);
    form.append('bucket', resolveR2BucketName());

    const res = await fetch(`${base}/upload`, {
      method: 'POST',
      body: form,
      signal: controller ? controller.signal : undefined,
    });
    return res.ok;
  } catch {
    return false;
  } finally {
    if (timer) clearTimeout(timer);
  }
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

  // On Node/self-hosted, SQLite is the single persistent source of truth (NO settings/catalog JSON in R2)
  if (isSqliteEnabled()) {
    const fromDb = getKvDoc<T>(r2Key);
    if (fromDb && typeof fromDb === 'object') {
      memoryCache.set(cacheKey, { value: fromDb, fetchedAt: Date.now() });
      return fromDb;
    }

    const fromLocal = readLocalJson<T>(localFileName);
    if (fromLocal && typeof fromLocal === 'object') {
      setKvDoc(r2Key, fromLocal);
      memoryCache.set(cacheKey, { value: fromLocal, fetchedAt: Date.now() });
      return fromLocal;
    }

    const skipRemoteR2 = Boolean(process.env.STORE_DATA_DIR && process.env.STORE_DATA_DIR.trim());
    if (!skipRemoteR2) {
      // One-time bootstrap migration from R2 Worker into SQLite
      const fromR2 = await fetchR2Json<T>(r2Key);
      if (fromR2 && typeof fromR2 === 'object') {
        setKvDoc(r2Key, fromR2);
        memoryCache.set(cacheKey, { value: fromR2, fetchedAt: Date.now() });
        return fromR2;
      }
    }

    return cached ? (cached.value as T) : null;
  }

  const fromR2 = await fetchR2Json<T>(r2Key);
  if (fromR2 && typeof fromR2 === 'object') {
    memoryCache.set(cacheKey, { value: fromR2, fetchedAt: Date.now() });
    writeLocalJson(localFileName, fromR2);
    return fromR2;
  }

  const fromLocal = readLocalJson<T>(localFileName);
  if (fromLocal !== null) {
    memoryCache.set(cacheKey, { value: fromLocal, fetchedAt: Date.now() });
    return fromLocal;
  }

  return cached ? (cached.value as T) : null;
}

export async function writePublicDoc<T>(
  r2Key: string,
  localFileName: string,
  value: T
): Promise<boolean> {
  const cacheKey = `pub:${r2Key}`;
  memoryCache.set(cacheKey, { value, fetchedAt: Date.now() });

  if (isSqliteEnabled()) {
    // Store ONLY in server SQLite DB; R2 keeps ONLY heavy media files
    return setKvDoc(r2Key, value);
  }

  writeLocalJson(localFileName, value);
  return uploadR2Json(r2Key, value);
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
  const skipRemoteR2 = Boolean(process.env.STORE_DATA_DIR && process.env.STORE_DATA_DIR.trim() && !encKey);

  if (isSqliteEnabled()) {
    const dbRaw = getKvDoc<unknown>(r2Key);
    if (dbRaw !== null) {
      const unwrapped = unwrapPrivatePayload<T>(dbRaw, encKey);
      if (unwrapped !== null) {
        memoryCache.set(cacheKey, { value: unwrapped, fetchedAt: Date.now() });
        return unwrapped;
      }
    }

    const localRaw = readLocalJson<unknown>(localFileName);
    if (localRaw !== null) {
      const unwrapped = unwrapPrivatePayload<T>(localRaw, encKey);
      if (unwrapped !== null) {
        setKvDoc(r2Key, localRaw);
        memoryCache.set(cacheKey, { value: unwrapped, fetchedAt: Date.now() });
        return unwrapped;
      }
    }

    if (!skipRemoteR2) {
      // One-time bootstrap migration from R2 worker into SQLite
      const rawR2 = await fetchR2Json<unknown>(r2Key);
      if (rawR2 && typeof rawR2 === 'object') {
        const unwrapped = unwrapPrivatePayload<T>(rawR2, encKey);
        if (unwrapped !== null) {
          setKvDoc(r2Key, rawR2);
          memoryCache.set(cacheKey, { value: unwrapped, fetchedAt: Date.now() });
          return unwrapped;
        }
      }
    }

    return cached ? (cached.value as T) : null;
  }

  if (!skipRemoteR2) {
    const rawR2 = await fetchR2Json<unknown>(r2Key);
    if (rawR2 && typeof rawR2 === 'object') {
      const unwrapped = unwrapPrivatePayload<T>(rawR2, encKey);
      if (unwrapped !== null) {
        memoryCache.set(cacheKey, { value: unwrapped, fetchedAt: Date.now() });
        writeLocalJson(localFileName, rawR2);
        return unwrapped;
      }
    }
  }

  const localRaw = readLocalJson<unknown>(localFileName);
  if (localRaw !== null) {
    const unwrapped = unwrapPrivatePayload<T>(localRaw, encKey);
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
  memoryCache.set(cacheKey, { value, fetchedAt: Date.now() });

  const encKey = getOptionalEncryptionKey();
  const payload = encKey ? encryptForR2(value, encKey) : value;

  if (isSqliteEnabled()) {
    return setKvDoc(r2Key, payload);
  }

  writeLocalJson(localFileName, payload);

  const skipRemoteR2 = Boolean(process.env.STORE_DATA_DIR && process.env.STORE_DATA_DIR.trim() && !encKey);
  if (skipRemoteR2) {
    return true;
  }
  return uploadR2Json(r2Key, payload);
}

export function clearStoreMemoryCache(): void {
  memoryCache.clear();
}
