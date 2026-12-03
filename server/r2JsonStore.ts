import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

const DEFAULT_R2_WORKER_URL = 'https://vjemma-upload.piwantonny.workers.dev';
const DEFAULT_R2_BUCKET = 'vj-emma-movies';

export function resolveR2WorkerUrl(): string {
  return (process.env.VITE_R2_UPLOAD_WORKER_URL || DEFAULT_R2_WORKER_URL)
    .trim()
    .replace(/\/upload\/?$/i, '')
    .replace(/\/+$/, '');
}

export function resolveR2BucketName(): string {
  return (process.env.VITE_R2_BUCKET || DEFAULT_R2_BUCKET).trim() || DEFAULT_R2_BUCKET;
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
  writeLocalJson(localFileName, value);
  return uploadR2Json(r2Key, value);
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

  if (!skipRemoteR2) {
    const rawR2 = await fetchR2Json<unknown>(r2Key);
    if (rawR2 && typeof rawR2 === 'object') {
      const envObj = rawR2 as Partial<EncryptedEnvelope>;
      if (envObj.enc === 'aes-256-gcm') {
        if (encKey) {
          const decrypted = decryptFromR2<T>(rawR2, encKey);
          if (decrypted !== null) {
            memoryCache.set(cacheKey, { value: decrypted, fetchedAt: Date.now() });
            writeLocalJson(localFileName, rawR2);
            return decrypted;
          }
        }
      } else {
        memoryCache.set(cacheKey, { value: rawR2, fetchedAt: Date.now() });
        writeLocalJson(localFileName, rawR2);
        return rawR2 as T;
      }
    }
  }

  const localRaw = readLocalJson<unknown>(localFileName);
  if (localRaw !== null) {
    const envCheck = localRaw as Partial<EncryptedEnvelope>;
    if (envCheck.enc === 'aes-256-gcm') {
      if (encKey) {
        const decryptedLocal = decryptFromR2<T>(localRaw, encKey);
        if (decryptedLocal !== null) {
          memoryCache.set(cacheKey, { value: decryptedLocal, fetchedAt: Date.now() });
          return decryptedLocal;
        }
      }
    } else {
      memoryCache.set(cacheKey, { value: localRaw, fetchedAt: Date.now() });
      return localRaw as T;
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
