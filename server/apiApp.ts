import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { Readable } from 'stream';
import express from 'express';
import type { Request as ExpressRequest, Response as ExpressResponse, NextFunction } from 'express';
import {
  readPrivateDoc,
  readPublicDoc,
  resolveR2BucketName,
  resolveR2WorkerUrl,
  writePrivateDoc,
  writePublicDoc,
} from './r2JsonStore.js';
import {
  SEED_MEDIA,
  SEED_MOVIES,
  SEED_SERIES,
  SEED_SETTINGS,
  SEED_SOCIAL,
} from './seedCatalog.js';
import {
  type R2S3Config,
  R2_MEDIA_CACHE_CONTROL,
  abortR2MultipartUpload,
  buildR2PublicObjectUrl,
  completeR2MultipartUpload,
  createPresignedR2DownloadUrl,
  createPresignedR2PartUrl,
  createPresignedR2PutUrl,
  extractR2KeyFromUrl,
  initiateR2MultipartUpload,
  listR2UploadedParts,
  normalizeR2PublicUrl,
  sanitizeDownloadFilename,
  testR2S3Connection,
  validateR2Config,
} from './r2S3.js';
import {
  type InstaPayConfig,
  type InstaPayMode,
  DEFAULT_INSTAPAY_CALLBACK_URL,
  DEFAULT_INSTAPAY_SANDBOX_BASE_URL,
  checkInstaPayTransactionStatus,
  getDefaultInstaPayBaseUrl,
  normalizeInstaPayCallbackDisplay,
  normalizeInstaPayMode,
  submitInstaPayCollection,
  testInstaPayConnection,
  validateInstaPayBaseUrl,
  validateInstaPayConfig,
  verifyInstaPayWebhookSignature,
} from './instapay.js';
import {
  type GosentePayConfig,
  type GosentePayMode,
  DEFAULT_GOSENTEPAY_CALLBACK_URL,
  checkGosentePayTransactionStatus,
  normalizeGosentePayCallbackDisplay,
  normalizeGosentePayMode,
  normalizeUgandaPhone,
  requestGosentePayToken,
  submitGosentePayDeposit,
  validateGosentePayBaseUrl,
  validateGosentePayConfig,
} from './gosentepay.js';

const isCloudflareWorkersRuntime = (): boolean =>
  typeof navigator !== 'undefined' && navigator.userAgent === 'Cloudflare-Workers';

type ChildProcessModule = typeof import('node:child_process');
let cachedChildProcessMod: ChildProcessModule | null | undefined;

async function dynamicNodeImport<T = Record<string, unknown>>(specifier: string): Promise<T> {
  if (isCloudflareWorkersRuntime()) {
    throw new Error(`Module "${specifier}" is unavailable in Cloudflare Workers`);
  }
  // Constructed lazily behind the Workers guard so bundlers never statically pull in native/Node-only modules
  const loader = new Function('m', 'return import(m)') as (m: string) => Promise<T>;
  return loader(specifier);
}

async function getChildProcessModule(): Promise<ChildProcessModule | null> {
  if (isCloudflareWorkersRuntime()) return null;
  if (cachedChildProcessMod !== undefined) return cachedChildProcessMod;
  try {
    cachedChildProcessMod = await dynamicNodeImport<ChildProcessModule>('node:child_process');
  } catch {
    cachedChildProcessMod = null;
  }
  return cachedChildProcessMod;
}

const HARDCODED_APP_URL = 'https://vjemma.site';
const LOCKED_ADMIN_EMAIL = 'piwantonny@gmail.com';
const DEFAULT_ADMIN_PHONE = '+256776043203';

const R2_KEYS = {
  movies: 'vjemma_db_movies_v1.json',
  series: 'vjemma_db_series_v1.json',
  settings: 'vjemma_db_settings_v1.json',
  media: 'vjemma_db_media_v1.json',
  social: 'vjemma_db_social_v1.json',
  users: 'vjemma_db_users_v1.json',
  payments: 'vjemma_db_payments_v1.json',
  adminAuth: 'vjemma_db_admin_auth_v1.json',
  sessions: 'vjemma_db_sessions_v1.json',
  sessionKey: 'vjemma_db_session_key_v1.json',
  integrations: 'vjemma_db_integrations_v1.json',
  version: 'vjemma_db_version_v1.json',
  requests: 'vjemma_db_requests_v1.json',
  notifications: 'vjemma_db_notifications_v1.json',
  stats: 'vjemma_db_stats_v1.json',
  watchProgress: 'vjemma_db_watch_progress_v1.json',
  userLists: 'vjemma_db_user_lists_v1.json',
  uploadResumes: 'vjemma_db_upload_resumes_v1.json',
} as const;

let cachedServerBuildId = '';
function getServerBuildId(): string {
  if (cachedServerBuildId) return cachedServerBuildId;
  const envId = String(
    process.env.VJEMMA_BUILD_ID ||
      process.env.VERCEL_GIT_COMMIT_SHA ||
      process.env.RAILWAY_GIT_COMMIT_SHA ||
      ''
  ).trim();
  if (envId) {
    cachedServerBuildId = envId;
    return cachedServerBuildId;
  }
  try {
    const versionJsonPath = path.resolve(process.cwd(), 'dist', 'version.json');
    if (fs.existsSync(versionJsonPath)) {
      const parsed = JSON.parse(fs.readFileSync(versionJsonPath, 'utf8')) as { buildId?: string };
      if (parsed?.buildId) {
        cachedServerBuildId = String(parsed.buildId).trim();
        return cachedServerBuildId;
      }
    }
  } catch {
    // Ignore read failure
  }
  cachedServerBuildId = 'vjemma-dev';
  return cachedServerBuildId;
}

const JWT_7_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_UPLOAD_BYTES = 10 * 1024 * 1024 * 1024; // 10 GB
const ALLOWED_UPLOAD_EXTENSIONS = new Set([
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

interface AppVersionDoc {
  version: number;
  updatedAt: number;
}

let cachedAppVersion: AppVersionDoc = { version: 1, updatedAt: Date.now() };
let appVersionLoaded = false;
const sseClients = new Set<ExpressResponse>();

async function getAppVersion(bypassCache = false): Promise<AppVersionDoc> {
  if (appVersionLoaded && !bypassCache) {
    return cachedAppVersion;
  }
  try {
    const stored = await readPublicDoc<AppVersionDoc>(
      R2_KEYS.version,
      'version_v1.json',
      bypassCache
    );
    if (stored && Number.isFinite(Number(stored.version)) && Number(stored.version) >= 1) {
      cachedAppVersion = {
        version: Math.max(cachedAppVersion.version, Math.floor(Number(stored.version))),
        updatedAt: Number(stored.updatedAt) || cachedAppVersion.updatedAt || Date.now(),
      };
    }
    appVersionLoaded = true;
  } catch {
    appVersionLoaded = true;
  }
  return cachedAppVersion;
}

async function bumpAppVersion(): Promise<AppVersionDoc> {
  const current = await getAppVersion(true).catch(() => cachedAppVersion);
  const nextDoc: AppVersionDoc = {
    version: Math.max(current.version, cachedAppVersion.version) + 1,
    updatedAt: Date.now(),
  };
  cachedAppVersion = nextDoc;
  appVersionLoaded = true;

  writePublicDoc<AppVersionDoc>(R2_KEYS.version, 'version_v1.json', nextDoc).catch(() => {});

  const payload = `data: ${JSON.stringify({
    type: 'DATA_UPDATED',
    version: nextDoc.version,
    updatedAt: nextDoc.updatedAt,
  })}\n\n`;

  for (const client of Array.from(sseClients)) {
    try {
      client.write(payload);
    } catch {
      sseClients.delete(client);
    }
  }
  return nextDoc;
}

const ALLOWED_ORIGINS = new Set([
  'https://vjemma.site',
  'https://www.vjemma.site',
  'http://vjemma.site',
  'http://www.vjemma.site',
]);

let ephemeralSessionSecret: Buffer | null = null;
let cachedSessionSecretBytes: Buffer | null = null;

interface SessionKeyDoc {
  secret: string;
  updatedAt: string;
}

interface StoredUser {
  id: string;
  role: 'admin' | 'customer';
  name: string;
  email: string;
  phone: string;
  passwordHash: string;
  status: string;
  createdAt: string;
  updatedAt: string;
}

interface UsersDoc {
  version: number;
  updatedAt: number;
  users: StoredUser[];
}

interface PaymentRow {
  id: string;
  ref?: string;
  client_name: string | null;
  name: string | null;
  client_phone: string;
  phone: string;
  email: string;
  plan: string;
  amount: number;
  days: number;
  method: string;
  payment_method: string;
  status: 'pending' | 'approved' | 'blocked';
  expiry: number;
  created_at: string;
  instaPayRef?: string;
  instaPayTransactionId?: string;
  gosentePayRef?: string;
  gosentePayTransactionId?: string;
}

interface IntegrationsConfig {
  r2: R2S3Config;
  instapay: InstaPayConfig;
  gosentepay: GosentePayConfig;
  updatedAt: string;
}

interface EncryptedIntegrationsEnvelope {
  v: 1;
  enc: 'aes-256-gcm';
  iv: string;
  tag: string;
  data: string;
}

interface PaymentsDoc {
  version: number;
  updatedAt: number;
  rows: PaymentRow[];
}

interface AdminAuthDoc {
  hash: string;
  updatedAt: string;
}

interface SessionRecord {
  tokenHash: string;
  role: 'admin' | 'customer';
  sub: string;
  exp: number;
}

interface SessionsDoc {
  version: number;
  sessions: SessionRecord[];
}

interface MoviesDoc {
  version?: number;
  updatedAt?: number;
  deletedIds?: string[];
  items?: Record<string, unknown>[];
  movies?: Record<string, unknown>[];
}

interface StoredCommentItem {
  id?: string;
  author: string;
  text: string;
  time: number;
  likesCount?: number;
  likedBy?: string[];
  userKey?: string;
}

interface StoredMovieRequest {
  id: string;
  title: string;
  message: string;
  requesterName: string;
  userKey?: string;
  status: 'pending' | 'working' | 'added';
  likesCount: number;
  likedBy?: string[];
  createdAt: number;
  updatedAt: number;
}

interface RequestsDoc {
  version?: number;
  updatedAt?: number;
  requests: StoredMovieRequest[];
}

interface StoredNotification {
  id: string;
  type: 'new_release' | 'request_added' | 'coming_soon' | 'system';
  title: string;
  message: string;
  movieId?: string;
  requestId?: string;
  targetUserKey?: string;
  createdAt: number;
}

interface NotificationsDoc {
  version?: number;
  updatedAt?: number;
  notifications: StoredNotification[];
  comingSoonAlerts: Record<string, string[]>;
}

interface UserFanActivity {
  name: string;
  commentsCount: number;
  downloadsCount: number;
  updatedAt: number;
}

interface StatsDoc {
  version?: number;
  updatedAt?: number;
  dailyDownloads: Record<string, Record<string, number>>;
  totalDownloads: Record<string, number>;
  userActivity: Record<string, UserFanActivity>;
}

interface StoredWatchProgressEntry {
  mediaKey: string;
  itemId: string;
  kind: 'movie' | 'episode';
  seasonId?: string;
  episodeId?: string;
  episodeNumber?: number;
  title: string;
  poster?: string;
  timeSec: number;
  durationSec: number;
  updatedAt: number;
}

interface WatchProgressDoc {
  version?: number;
  updatedAt?: number;
  byOwner: Record<string, Record<string, StoredWatchProgressEntry>>;
}

interface UserListsDoc {
  version?: number;
  updatedAt?: number;
  lists: Record<string, string[]>;
}

interface UploadResumesDoc {
  version?: number;
  updatedAt?: number;
  resumes: Record<string, Record<string, unknown>>;
}

function isAllowedOrigin(origin: string): boolean {
  if (!origin) return false;
  if (ALLOWED_ORIGINS.has(origin)) return true;
  const vercelUrl = String(process.env.VERCEL_URL || '').trim();
  if (vercelUrl && origin === `https://${vercelUrl}`) return true;
  try {
    const parsed = new URL(origin);
    const host = parsed.hostname.toLowerCase();
    if (host === 'vjemma.site' || host.endsWith('.vjemma.site')) return true;
    if (host.endsWith('.vercel.app') && parsed.protocol === 'https:') return true;
    if (host.endsWith('.run.app') && parsed.protocol === 'https:') return true;
    if ((host === 'localhost' || host === '127.0.0.1') && parsed.protocol === 'http:') return true;
  } catch {
    return false;
  }
  return false;
}

function getCorsHeaders(req: ExpressRequest): Record<string, string> {
  const reqOrigin = String(req.headers.origin || '').trim();
  const matched = isAllowedOrigin(reqOrigin);
  const allowOrigin = matched ? reqOrigin : HARDCODED_APP_URL;

  const headers: Record<string, string> = {
    'Access-Control-Allow-Origin': allowOrigin,
    Vary: 'Origin',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Requested-With',
    'Access-Control-Max-Age': '86400',
  };
  if (matched) {
    headers['Access-Control-Allow-Credentials'] = 'true';
  }
  return headers;
}

function sendJson(
  req: ExpressRequest,
  res: ExpressResponse,
  body: unknown,
  status = 200
): void {
  const cors = getCorsHeaders(req);
  for (const [k, v] of Object.entries(cors)) {
    res.setHeader(k, v);
  }
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.status(status).json(body);
}

function parseCookies(req: ExpressRequest): Record<string, string> {
  const header = String(req.headers.cookie || '');
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const k = part.slice(0, eq).trim();
    const v = part.slice(eq + 1).trim();
    if (!k) continue;
    try {
      out[k] = decodeURIComponent(v);
    } catch {
      out[k] = v;
    }
  }
  return out;
}

function isSecureRequest(req: ExpressRequest): boolean {
  if (req.secure) return true;
  const xfProto = String(req.headers['x-forwarded-proto'] || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  return xfProto === 'https';
}

function buildCookieString(
  req: ExpressRequest,
  name: string,
  value: string,
  maxAgeSec: number
): string {
  const parts = [`${name}=${encodeURIComponent(value)}`, 'Path=/', `Max-Age=${maxAgeSec}`, 'HttpOnly'];
  if (isSecureRequest(req)) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  return parts.join('; ');
}

function isMaskedSecretInput(val: unknown): boolean {
  const s = String(val ?? '').trim();
  if (!s) return true;
  if (/^[*•]+$/.test(s)) return true;
  if (s.includes('••••••')) return true;
  return false;
}

function timingSafeEqualStrings(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function sha256Hex(raw: string): string {
  return crypto.createHash('sha256').update(raw, 'utf8').digest('hex');
}

function toBase64Url(buf: Buffer): string {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(str: string): Buffer | null {
  try {
    const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4);
    return Buffer.from(padded, 'base64');
  } catch {
    return null;
  }
}

async function getSharedSessionSecretBytes(): Promise<Buffer> {
  if (cachedSessionSecretBytes) return cachedSessionSecretBytes;
  const configured = String(process.env.ADMIN_SESSION_SECRET || '').trim();
  if (configured.length >= 16) {
    cachedSessionSecretBytes = Buffer.from(configured, 'utf8');
    return cachedSessionSecretBytes;
  }

  try {
    const stored = await readPrivateDoc<SessionKeyDoc>(
      R2_KEYS.sessionKey,
      'session_key_v1.json',
      true
    );
    if (stored?.secret && /^[0-9a-f]{64}$/i.test(stored.secret)) {
      cachedSessionSecretBytes = Buffer.from(stored.secret, 'hex');
      return cachedSessionSecretBytes;
    }

    const generatedHex = crypto.randomBytes(32).toString('hex');
    await writePrivateDoc<SessionKeyDoc>(R2_KEYS.sessionKey, 'session_key_v1.json', {
      secret: generatedHex,
      updatedAt: new Date().toISOString(),
    });
    cachedSessionSecretBytes = Buffer.from(generatedHex, 'hex');
    return cachedSessionSecretBytes;
  } catch {
    if (!ephemeralSessionSecret) {
      ephemeralSessionSecret = crypto.randomBytes(32);
    }
    return ephemeralSessionSecret;
  }
}

function hashPasswordPbkdf2(password: string, existingSaltHex?: string): string {
  const saltHex = existingSaltHex || crypto.randomBytes(16).toString('hex');
  const saltBuf = Buffer.from(saltHex, 'hex');
  const derived = crypto.pbkdf2Sync(password, saltBuf, 100000, 32, 'sha256');
  return `pbkdf2$${saltHex}$${derived.toString('hex')}`;
}

function verifyPasswordPbkdf2(password: string, stored: string): boolean {
  const parts = stored.split('$');
  if (parts.length !== 3 || parts[0] !== 'pbkdf2') return false;
  const candidate = hashPasswordPbkdf2(password, parts[1]);
  return timingSafeEqualStrings(candidate, stored);
}

async function saveSessionDigest(rec: SessionRecord): Promise<void> {
  try {
    const now = Date.now();
    const doc = await readPrivateDoc<SessionsDoc>(R2_KEYS.sessions, 'sessions_v1.json', true);
    const active = (Array.isArray(doc?.sessions) ? doc!.sessions : [])
      .filter((s) => s.exp > now)
      .slice(0, 60);
    active.unshift(rec);
    await writePrivateDoc<SessionsDoc>(R2_KEYS.sessions, 'sessions_v1.json', {
      version: 1,
      sessions: active,
    });
  } catch {
    // Non-fatal: shared HMAC verification remains valid
  }
}

async function issueAdminToken(email: string, rememberMe = true): Promise<string> {
  const ttlMs = rememberMe ? JWT_7_DAYS_MS : 24 * 60 * 60 * 1000;
  const exp = Date.now() + ttlMs;
  const secret = await getSharedSessionSecretBytes();
  const payloadObj = {
    sub: email,
    email,
    role: 'admin',
    isAdmin: true,
    jti: crypto.randomBytes(8).toString('hex'),
    exp,
  };
  const payloadB64 = toBase64Url(Buffer.from(JSON.stringify(payloadObj), 'utf8'));
  const sig = crypto.createHmac('sha256', secret).update(payloadB64).digest();
  const token = `${payloadB64}.${toBase64Url(sig)}`;
  await saveSessionDigest({
    tokenHash: sha256Hex(token),
    role: 'admin',
    sub: email,
    exp,
  });
  return token;
}

async function issueCustomerToken(input: {
  id: string;
  email: string;
  phone: string;
}): Promise<string> {
  const exp = Date.now() + JWT_7_DAYS_MS;
  const secret = await getSharedSessionSecretBytes();
  const payloadObj = {
    sub: input.id,
    email: input.email,
    phone: input.phone,
    role: 'customer',
    isAdmin: false,
    jti: crypto.randomBytes(8).toString('hex'),
    exp,
  };
  const payloadB64 = toBase64Url(Buffer.from(JSON.stringify(payloadObj), 'utf8'));
  const sig = crypto.createHmac('sha256', secret).update(payloadB64).digest();
  const token = `${payloadB64}.${toBase64Url(sig)}`;
  await saveSessionDigest({
    tokenHash: sha256Hex(token),
    role: 'customer',
    sub: input.id,
    exp,
  });
  return token;
}

interface VerifiedUserToken {
  ok: boolean;
  role?: 'admin' | 'customer';
  isAdmin?: boolean;
  sub?: string;
  email?: string;
  phone?: string;
}

async function revokeSessionToken(token: string): Promise<void> {
  if (!token) return;
  try {
    const targetHash = sha256Hex(token);
    const doc = await readPrivateDoc<SessionsDoc>(R2_KEYS.sessions, 'sessions_v1.json', true);
    const next = (Array.isArray(doc?.sessions) ? doc!.sessions : []).filter(
      (s) => !timingSafeEqualStrings(s.tokenHash, targetHash) && s.exp > Date.now()
    );
    await writePrivateDoc<SessionsDoc>(R2_KEYS.sessions, 'sessions_v1.json', {
      version: 1,
      sessions: next,
    });
  } catch {
    // Non-fatal
  }
}

async function verifyAnyUserToken(req: ExpressRequest): Promise<VerifiedUserToken> {
  const auth = String(req.headers.authorization || '').trim();
  const bearerToken = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  const cookieToken = String(parseCookies(req).vjemma_session || '').trim();
  const token = bearerToken || cookieToken;
  if (!token) return { ok: false };

  const dotIdx = token.indexOf('.');
  if (dotIdx > 0) {
    const payloadB64 = token.slice(0, dotIdx);
    const sigB64 = token.slice(dotIdx + 1);
    const sigBytes = fromBase64Url(sigB64);
    const payloadBytes = fromBase64Url(payloadB64);
    if (sigBytes && payloadBytes) {
      try {
        const secret = await getSharedSessionSecretBytes();
        const expectedSig = crypto.createHmac('sha256', secret).update(payloadB64).digest();
        if (sigBytes.length === expectedSig.length && crypto.timingSafeEqual(sigBytes, expectedSig)) {
          const parsed = JSON.parse(payloadBytes.toString('utf8')) as {
            sub?: string;
            email?: string;
            phone?: string;
            role?: string;
            exp?: number;
          };
          if (parsed.exp && Date.now() <= parsed.exp) {
            if (parsed.role === 'admin') {
              return {
                ok: true,
                role: 'admin',
                isAdmin: true,
                sub: parsed.sub || LOCKED_ADMIN_EMAIL,
                email: parsed.email || parsed.sub || LOCKED_ADMIN_EMAIL,
                phone: parsed.phone || DEFAULT_ADMIN_PHONE,
              };
            }
            if (parsed.role === 'customer') {
              return {
                ok: true,
                role: 'customer',
                isAdmin: false,
                sub: parsed.sub || '',
                email: parsed.email || '',
                phone: parsed.phone || '',
              };
            }
          }
          return { ok: false };
        }
      } catch {
        // Fall through to stored session digest verification
      }
    }
  }

  try {
    const tokenHash = sha256Hex(token);
    const sessionsDoc = await readPrivateDoc<SessionsDoc>(
      R2_KEYS.sessions,
      'sessions_v1.json',
      true
    );
    const now = Date.now();
    const match = (sessionsDoc?.sessions || []).find(
      (s) => s.exp > now && timingSafeEqualStrings(s.tokenHash, tokenHash)
    );
    if (match) {
      return {
        ok: true,
        role: match.role,
        isAdmin: match.role === 'admin',
        sub: match.sub,
        email: match.role === 'admin' ? match.sub || LOCKED_ADMIN_EMAIL : undefined,
      };
    }
  } catch {
    return { ok: false };
  }
  return { ok: false };
}

async function verifyAdminToken(req: ExpressRequest): Promise<{ ok: boolean; email?: string }> {
  const verified = await verifyAnyUserToken(req);
  if (verified.ok && verified.role === 'admin') {
    return { ok: true, email: verified.email || LOCKED_ADMIN_EMAIL };
  }
  return { ok: false };
}

async function resolveOwnerKey(
  req: ExpressRequest,
  res: ExpressResponse,
  createGuestIfMissing = true
): Promise<string> {
  const auth = await verifyAnyUserToken(req);
  if (auth.ok) {
    const cleanEmail = String(auth.email || '').trim().toLowerCase();
    const ident = auth.sub || cleanEmail || 'primary';
    return `user:${auth.role || 'customer'}:${ident}`;
  }
  const existingUid = String(parseCookies(req).vjemma_uid || '').trim();
  if (/^[a-zA-Z0-9_-]{12,72}$/.test(existingUid)) {
    return `guest:${existingUid}`;
  }
  if (!createGuestIfMissing) return '';
  const guestId = crypto.randomUUID();
  res.append('Set-Cookie', buildCookieString(req, 'vjemma_uid', guestId, 90 * 24 * 60 * 60));
  return `guest:${guestId}`;
}

function normalizePhoneKey(rawPhone: string): string {
  const digits = (rawPhone || '').replace(/\D+/g, '');
  if (!digits) return '';
  return digits.length >= 9 ? digits.slice(-9) : digits;
}

function normalizeRefKey(rawRef: unknown): string {
  return String(rawRef || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .replace(/^VJ/, '');
}

function generateShortPaymentRef(existingRows: PaymentRow[]): string {
  const used = new Set(existingRows.map((r) => normalizeRefKey(r.ref || r.id)));
  for (let i = 0; i < 20; i++) {
    const code = String(crypto.randomInt(100000, 999999));
    if (!used.has(code)) return code;
  }
  return String(Date.now()).slice(-6);
}

function inferDaysFromPlan(planName: string): number {
  const p = planName.toLowerCase();
  if (p.includes('week')) return 7;
  if (p.includes('month') || p.includes('vip')) return 30;
  if (p.includes('year')) return 365;
  return 1;
}

const LEGACY_MEDIA_MAP: Record<string, string> = {
  '/assets/poster-1-2uyeHf5b.jpg':
    'https://pub-479958c54a6249db913bbfa5a6ebb275.r2.dev/posters/grace-abounding.webp',
  '/posters/grace-abounding.jpg':
    'https://pub-479958c54a6249db913bbfa5a6ebb275.r2.dev/posters/grace-abounding.webp',
  '/posters/blood-river.jpg':
    'https://pub-479958c54a6249db913bbfa5a6ebb275.r2.dev/posters/blood-river.webp',
  '/posters/god-of-war.jpg':
    'https://pub-479958c54a6249db913bbfa5a6ebb275.r2.dev/posters/god-of-war.webp',
  '/posters/immortal-world.jpg':
    'https://pub-479958c54a6249db913bbfa5a6ebb275.r2.dev/posters/immortal-world.webp',
};

function sanitizeAssetUrlServer(raw?: unknown): string {
  const val = typeof raw === 'string' ? raw.trim() : '';
  if (!val) return '';
  if (/^(javascript|vbscript|data:text\/html):/i.test(val)) return '';
  if (LEGACY_MEDIA_MAP[val]) return LEGACY_MEDIA_MAP[val];
  if (
    val.startsWith('/') ||
    val.startsWith('blob:') ||
    val.startsWith('data:image/') ||
    /^https?:\/\//i.test(val)
  ) {
    return val;
  }
  return '';
}

function parseTagsServer(...sources: unknown[]): string[] {
  const tokens: string[] = [];
  for (const s of sources) {
    if (Array.isArray(s)) {
      for (const item of s) {
        if (typeof item === 'string') tokens.push(item);
      }
    } else if (typeof s === 'string') {
      tokens.push(...s.split(','));
    }
  }
  const seen = new Set<string>();
  const out: string[] = [];
  for (const t of tokens) {
    const clean = t.trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
  }
  return out;
}

function normalizeMovieItem(d: Record<string, unknown>): Record<string, unknown> | null {
  const id = String(d.id || '').trim();
  const title = String(d.title || '').trim();
  if (!id || !title) return null;

  const genresArr = parseTagsServer(d.genres, d.genre);
  const categoriesArr = parseTagsServer(d.categories, d.category);
  const badgesArr = parseTagsServer(d.badges);
  const sectionsArr = parseTagsServer(d.sections);
  const effectiveGenres = genresArr.length > 0 ? genresArr : categoriesArr;
  const effectiveCategories = categoriesArr.length > 0 ? categoriesArr : genresArr;
  const parsedCreated = Number(d.createdAt);
  const createdMs = Number.isFinite(parsedCreated) && parsedCreated > 0 ? parsedCreated : Date.now();
  const cleanPoster = (() => {
    const p = sanitizeAssetUrlServer(d.poster || d.posterUrl);
    if (id === 'grace-abounding' && (!p || p.startsWith('data:image/'))) {
      return 'https://pub-479958c54a6249db913bbfa5a6ebb275.r2.dev/posters/grace-abounding.webp';
    }
    if (id === 'blood-river' && (!p || p.startsWith('data:image/'))) {
      return 'https://pub-479958c54a6249db913bbfa5a6ebb275.r2.dev/posters/blood-river.webp';
    }
    if (id === 'god-of-war' && (!p || p.startsWith('data:image/'))) {
      return 'https://pub-479958c54a6249db913bbfa5a6ebb275.r2.dev/posters/god-of-war.webp';
    }
    return p;
  })();
  const cleanVideo = sanitizeAssetUrlServer(d.video || d.videoUrl || d.downloadUrl);
  const cleanDataSaverVideo = sanitizeAssetUrlServer(d.dataSaverVideo || d.dataSaverVideoUrl);
  const cleanPreviewVideo = sanitizeAssetUrlServer(d.previewVideo || d.trailerUrl);

  return {
    id,
    title,
    year: d.year !== undefined && d.year !== null ? String(d.year) : '',
    duration: typeof d.duration === 'string' ? d.duration : '',
    rating: d.rating !== undefined && d.rating !== null ? String(d.rating) : '',
    category: effectiveCategories.join(', '),
    categories: effectiveCategories,
    genre: effectiveGenres.join(', '),
    genres: effectiveGenres,
    ...(badgesArr.length > 0 ? { badges: badgesArr } : {}),
    ...(sectionsArr.length > 0 ? { sections: sectionsArr } : {}),
    country: typeof d.country === 'string' ? d.country.trim() : '',
    actors: typeof d.actors === 'string' ? d.actors : '',
    label: typeof d.label === 'string' ? d.label : typeof d.badge === 'string' ? d.badge : '',
    description: typeof d.description === 'string' ? d.description : '',
    poster: cleanPoster,
    posterUrl: cleanPoster,
    video: cleanVideo,
    videoUrl: cleanVideo,
    ...(cleanDataSaverVideo ? { dataSaverVideo: cleanDataSaverVideo } : {}),
    ...(cleanPreviewVideo ? { previewVideo: cleanPreviewVideo } : {}),
    createdAt: createdMs,
  };
}

function normalizePaymentRow(row: Record<string, unknown>): PaymentRow {
  const plan = String(row.plan || 'Subscription').trim();
  const days = Math.max(1, Number(row.days || inferDaysFromPlan(plan)));
  const rawCreated = row.created_at;
  let createdAtStr = new Date().toISOString();
  let createdMs = Date.now();
  if (typeof rawCreated === 'number' && Number.isFinite(rawCreated)) {
    createdMs = rawCreated > 1e12 ? rawCreated : rawCreated * 1000;
    createdAtStr = new Date(createdMs).toISOString();
  } else if (typeof rawCreated === 'string' && rawCreated.trim()) {
    const parsed = Date.parse(rawCreated);
    createdMs = Number.isFinite(parsed) ? parsed : Date.now();
    createdAtStr = Number.isFinite(parsed) ? new Date(parsed).toISOString() : rawCreated;
  }

  const status: 'pending' | 'approved' | 'blocked' =
    row.status === 'approved' || row.status === 'blocked' ? row.status : 'pending';
  const rawExpiry = Number(row.expiry || 0);
  const expiry =
    status === 'approved'
      ? rawExpiry > 0
        ? rawExpiry
        : createdMs + days * 86400000
      : 0;

  const rowId = String(row.id ?? crypto.randomUUID());
  const rawRef = String(row.ref || '').trim();
  const fallbackRef = rowId.replace(/[^a-zA-Z0-9]/g, '').slice(0, 6).toUpperCase();

  return {
    id: rowId,
    ref: rawRef || fallbackRef,
    client_name: row.client_name ? String(row.client_name) : row.name ? String(row.name) : null,
    name: row.client_name ? String(row.client_name) : row.name ? String(row.name) : null,
    client_phone: String(row.client_phone ?? row.phone ?? '').trim(),
    phone: String(row.client_phone ?? row.phone ?? '').trim(),
    email: String(row.email ?? '').trim(),
    plan,
    amount: Number(row.amount || 0),
    days,
    method: String(row.method ?? row.payment_method ?? 'momo_pay').trim(),
    payment_method: String(row.method ?? row.payment_method ?? 'momo_pay').trim(),
    status,
    expiry,
    created_at: createdAtStr,
    ...(typeof row.instaPayRef === 'string'
      ? { instaPayRef: row.instaPayRef }
      : {}),
    ...(typeof row.instaPayTransactionId === 'string'
      ? { instaPayTransactionId: row.instaPayTransactionId }
      : {}),
    ...(typeof row.gosentePayRef === 'string'
      ? { gosentePayRef: row.gosentePayRef }
      : {}),
    ...(typeof row.gosentePayTransactionId === 'string'
      ? { gosentePayTransactionId: row.gosentePayTransactionId }
      : {}),
  };
}

function stripPublicPaymentFields(row: PaymentRow): PaymentRow {
  return { ...row };
}

function emptyIntegrationsConfig(): IntegrationsConfig {
  return {
    r2: {
      accountId: '',
      accessKeyId: '',
      secretAccessKey: '',
      bucketName: resolveR2BucketName(),
      publicUrl: '',
    },
    instapay: {
      apiKey: '',
      externalMerchantId: '',
      apiSecret: '',
      signingKey: '',
      callbackUrl: DEFAULT_INSTAPAY_CALLBACK_URL,
      baseUrl: DEFAULT_INSTAPAY_SANDBOX_BASE_URL,
      mode: 'test',
    },
    gosentepay: {
      apiKey: '',
      secretKey: '',
      callbackUrl: DEFAULT_GOSENTEPAY_CALLBACK_URL,
      baseUrl: 'api.gosentepay.com',
      mode: 'test',
    },
    updatedAt: '',
  };
}

function maskSecretHint(secret: string): string {
  const clean = (secret || '').trim();
  if (!clean) return '';
  return '****';
}

async function deriveIntegrationsAesKey(): Promise<Buffer> {
  const base = await getSharedSessionSecretBytes();
  return crypto.createHash('sha256').update(Buffer.concat([Buffer.from('vjemma-int:'), base])).digest();
}

async function decryptIntegrationsWithBaseKey(
  envObj: Partial<EncryptedIntegrationsEnvelope>,
  baseSecret: Buffer
): Promise<Partial<IntegrationsConfig> | null> {
  if (
    envObj.v !== 1 ||
    envObj.enc !== 'aes-256-gcm' ||
    typeof envObj.iv !== 'string' ||
    typeof envObj.tag !== 'string' ||
    typeof envObj.data !== 'string'
  ) {
    return null;
  }
  try {
    const key = crypto
      .createHash('sha256')
      .update(Buffer.concat([Buffer.from('vjemma-int:'), baseSecret]))
      .digest();
    const decipher = crypto.createDecipheriv(
      'aes-256-gcm',
      key,
      Buffer.from(envObj.iv, 'base64')
    );
    decipher.setAuthTag(Buffer.from(envObj.tag, 'base64'));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(envObj.data, 'base64')),
      decipher.final(),
    ]);
    return JSON.parse(decrypted.toString('utf8')) as Partial<IntegrationsConfig>;
  } catch {
    return null;
  }
}

async function readIntegrationsConfig(bypassCache = false): Promise<IntegrationsConfig> {
  const raw = await readPrivateDoc<unknown>(
    R2_KEYS.integrations,
    'integrations_v1.json',
    bypassCache
  );
  const def = emptyIntegrationsConfig();
  if (!raw || typeof raw !== 'object') return def;

  let parsed: Partial<IntegrationsConfig> | null = null;
  const envObj = raw as Partial<EncryptedIntegrationsEnvelope>;
  if (
    envObj.v === 1 &&
    envObj.enc === 'aes-256-gcm' &&
    typeof envObj.iv === 'string' &&
    typeof envObj.tag === 'string' &&
    typeof envObj.data === 'string'
  ) {
    const primaryBase = await getSharedSessionSecretBytes();
    parsed = await decryptIntegrationsWithBaseKey(envObj, primaryBase);
    if (!parsed) {
      try {
        const storedSk = await readPrivateDoc<SessionKeyDoc>(
          R2_KEYS.sessionKey,
          'session_key_v1.json',
          true
        );
        if (storedSk?.secret && /^[0-9a-f]{64}$/i.test(storedSk.secret)) {
          parsed = await decryptIntegrationsWithBaseKey(
            envObj,
            Buffer.from(storedSk.secret, 'hex')
          );
        }
      } catch {
        parsed = null;
      }
    }
  } else if (
    'r2' in (raw as Record<string, unknown>) ||
    'instapay' in (raw as Record<string, unknown>) ||
    'gosentepay' in (raw as Record<string, unknown>) ||
    'pesapal' in (raw as Record<string, unknown>)
  ) {
    parsed = raw as Partial<IntegrationsConfig>;
  }

  if (!parsed || typeof parsed !== 'object') return def;
  const r2 = parsed.r2 && typeof parsed.r2 === 'object' ? parsed.r2 : ({} as Partial<R2S3Config>);
  const ip =
    parsed.instapay && typeof parsed.instapay === 'object'
      ? parsed.instapay
      : ({} as Partial<InstaPayConfig>);
  const ipMode = normalizeInstaPayMode(ip.mode);
  const ipBaseCheck = validateInstaPayBaseUrl(ip.baseUrl, ipMode);
  const gs =
    parsed.gosentepay && typeof parsed.gosentepay === 'object'
      ? parsed.gosentepay
      : ({} as Partial<GosentePayConfig>);
  const gsBaseCheck = validateGosentePayBaseUrl(gs.baseUrl);

  return {
    r2: {
      accountId: String(r2.accountId || process.env.R2_ACCOUNT_ID || '').trim(),
      accessKeyId: String(r2.accessKeyId || process.env.R2_ACCESS_KEY_ID || '').trim(),
      secretAccessKey: String(
        r2.secretAccessKey || process.env.R2_SECRET_ACCESS_KEY || ''
      ).trim(),
      bucketName:
        String(r2.bucketName || process.env.R2_BUCKET_NAME || resolveR2BucketName()).trim() ||
        resolveR2BucketName(),
      publicUrl: normalizeR2PublicUrl(String(r2.publicUrl || process.env.R2_PUBLIC_URL || '')),
    },
    instapay: {
      apiKey: String(ip.apiKey || '').trim(),
      externalMerchantId: String(ip.externalMerchantId || '').trim(),
      apiSecret: String(ip.apiSecret || '').trim(),
      signingKey: String(ip.signingKey || '').trim(),
      callbackUrl: normalizeInstaPayCallbackDisplay(
        ip.callbackUrl || DEFAULT_INSTAPAY_CALLBACK_URL
      ),
      baseUrl: ipBaseCheck.ok ? ipBaseCheck.displayUrl : getDefaultInstaPayBaseUrl(ipMode),
      mode: ipMode,
    },
    gosentepay: {
      apiKey: String(gs.apiKey || '').trim(),
      secretKey: String(gs.secretKey || '').trim(),
      callbackUrl: String(gs.callbackUrl || DEFAULT_GOSENTEPAY_CALLBACK_URL).trim(),
      baseUrl: gsBaseCheck.ok ? gsBaseCheck.displayHost : 'api.gosentepay.com',
      mode: normalizeGosentePayMode(gs.mode),
    },
    updatedAt: String(parsed.updatedAt || ''),
  };
}

async function writeIntegrationsConfig(cfg: IntegrationsConfig): Promise<boolean> {
  const key = await deriveIntegrationsAesKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const plain = Buffer.from(
    JSON.stringify({
      ...cfg,
      updatedAt: new Date().toISOString(),
    }),
    'utf8'
  );
  const encrypted = Buffer.concat([cipher.update(plain), cipher.final()]);
  const tag = cipher.getAuthTag();
  const envelope: EncryptedIntegrationsEnvelope = {
    v: 1,
    enc: 'aes-256-gcm',
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    data: encrypted.toString('base64'),
  };
  return writePrivateDoc<EncryptedIntegrationsEnvelope>(
    R2_KEYS.integrations,
    'integrations_v1.json',
    envelope
  );
}

function getRequestOrigin(req: ExpressRequest): string {
  const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'https')
    .split(',')[0]
    .trim();
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '')
    .split(',')[0]
    .trim();
  return (host ? `${proto}://${host}` : process.env.APP_URL || HARDCODED_APP_URL)
    .trim()
    .replace(/\/+$/, '');
}

function sanitizeR2ObjectKey(folder: string, fileName: string): string {
  const cleanFolder = (folder || 'movies').replace(/[^a-zA-Z0-9_-]/g, '') || 'movies';
  const baseName = (fileName || 'video.mp4')
    .split(/[\\/]/)
    .pop()!
    .trim()
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .replace(/_+/g, '_')
    .slice(0, 120);
  const rand = crypto.randomBytes(3).toString('hex');
  return `${cleanFolder}/${Date.now()}-${rand}-${baseName || 'upload.bin'}`;
}

function validateUploadRequestParams(fileName: string, fileSize?: unknown): string | null {
  const extMatch = String(fileName || '')
    .trim()
    .toLowerCase()
    .match(/\.[a-z0-9]+$/);
  const ext = extMatch ? extMatch[0] : '';
  if (!ext || !ALLOWED_UPLOAD_EXTENSIONS.has(ext)) {
    return `Unsupported file extension "${ext || 'unknown'}". Allowed: .mp4, .mkv, .avi, .mov, .webm, .flv, .wmv, .3gp, .ts, .mp3, .jpg, .png, .webp.`;
  }
  if (fileSize !== undefined && fileSize !== null && fileSize !== '') {
    const sizeNum = Number(fileSize);
    if (!Number.isFinite(sizeNum) || sizeNum < 0 || sizeNum > MAX_UPLOAD_BYTES) {
      return 'File size exceeds the maximum 10GB limit.';
    }
  }
  return null;
}

async function loadUsersList(bypassCache = false): Promise<StoredUser[]> {
  const doc = await readPrivateDoc<UsersDoc>(R2_KEYS.users, 'users_v1.json', bypassCache);
  return Array.isArray(doc?.users) ? doc.users : [];
}

async function saveUsersList(users: StoredUser[]): Promise<boolean> {
  return writePrivateDoc<UsersDoc>(R2_KEYS.users, 'users_v1.json', {
    version: 1,
    updatedAt: Date.now(),
    users,
  });
}

async function loadPaymentsList(bypassCache = false): Promise<PaymentRow[]> {
  const doc = await readPrivateDoc<PaymentsDoc>(R2_KEYS.payments, 'payments_v1.json', bypassCache);
  const rawRows = Array.isArray(doc?.rows) ? doc.rows : [];
  return rawRows.map((r) => normalizePaymentRow(r as unknown as Record<string, unknown>));
}

async function savePaymentsList(rows: PaymentRow[]): Promise<boolean> {
  return writePrivateDoc<PaymentsDoc>(R2_KEYS.payments, 'payments_v1.json', {
    version: 1,
    updatedAt: Date.now(),
    rows,
  });
}

async function loadMoviesList(bypassCache = false): Promise<{
  movies: Record<string, unknown>[];
  deletedIds: string[];
}> {
  const doc = await readPublicDoc<MoviesDoc>(R2_KEYS.movies, 'movies_v1.json', bypassCache);
  const rawList = Array.isArray(doc?.items)
    ? doc.items
    : Array.isArray(doc?.movies)
      ? doc.movies
      : [];
  const deletedIds = Array.isArray(doc?.deletedIds)
    ? doc.deletedIds.map((x) => String(x).trim()).filter(Boolean)
    : [];

  let hadLegacyAsset = false;
  for (const item of rawList) {
    const p = String((item as Record<string, unknown>)?.poster || (item as Record<string, unknown>)?.posterUrl || '');
    if (LEGACY_MEDIA_MAP[p]) {
      hadLegacyAsset = true;
      break;
    }
  }

  let movies = rawList
    .map((m) => normalizeMovieItem(m))
    .filter((x): x is Record<string, unknown> => Boolean(x));

  if (movies.length === 0) {
    const deletedSet = new Set(deletedIds);
    movies = SEED_MOVIES.filter((m) => !deletedSet.has(m.id))
      .map((m) => normalizeMovieItem({ ...m }))
      .filter((x): x is Record<string, unknown> => Boolean(x));
  }

  movies.sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0));
  if (hadLegacyAsset && rawList.length > 0) {
    saveMoviesList(movies, deletedIds).catch(() => {});
  }
  return { movies, deletedIds };
}

async function saveMoviesList(
  movies: Record<string, unknown>[],
  deletedIds: string[] = []
): Promise<boolean> {
  const normalized = movies
    .map((m) => normalizeMovieItem(m))
    .filter((x): x is Record<string, unknown> => Boolean(x));
  return writePublicDoc<MoviesDoc>(R2_KEYS.movies, 'movies_v1.json', {
    version: 1,
    updatedAt: Date.now(),
    deletedIds,
    items: normalized,
  });
}

function getTodayDateKey(): string {
  // Kampala UTC+3
  const kampala = new Date(Date.now() + 3 * 60 * 60 * 1000);
  return kampala.toISOString().slice(0, 10);
}

async function loadRequestsDoc(bypassCache = false): Promise<RequestsDoc> {
  const doc = await readPublicDoc<RequestsDoc>(R2_KEYS.requests, 'requests_v1.json', bypassCache);
  return {
    version: 1,
    updatedAt: Number(doc?.updatedAt || 0),
    requests: Array.isArray(doc?.requests) ? doc.requests : [],
  };
}

async function saveRequestsDoc(requests: StoredMovieRequest[]): Promise<boolean> {
  return writePublicDoc<RequestsDoc>(R2_KEYS.requests, 'requests_v1.json', {
    version: 1,
    updatedAt: Date.now(),
    requests,
  });
}

async function loadNotificationsDoc(bypassCache = false): Promise<NotificationsDoc> {
  const doc = await readPublicDoc<NotificationsDoc>(
    R2_KEYS.notifications,
    'notifications_v1.json',
    bypassCache
  );
  return {
    version: 1,
    updatedAt: Number(doc?.updatedAt || 0),
    notifications: Array.isArray(doc?.notifications) ? doc.notifications : [],
    comingSoonAlerts:
      doc?.comingSoonAlerts && typeof doc.comingSoonAlerts === 'object' ? doc.comingSoonAlerts : {},
  };
}

async function pushNotificationEntry(
  entry: Omit<StoredNotification, 'id' | 'createdAt'>
): Promise<boolean> {
  try {
    const doc = await loadNotificationsDoc(true);
    const nextItem: StoredNotification = {
      id: `notif_${crypto.randomUUID()}`,
      createdAt: Date.now(),
      ...entry,
    };
    const nextList = [nextItem, ...doc.notifications].slice(0, 120);
    return writePublicDoc<NotificationsDoc>(R2_KEYS.notifications, 'notifications_v1.json', {
      version: 1,
      updatedAt: Date.now(),
      notifications: nextList,
      comingSoonAlerts: doc.comingSoonAlerts,
    });
  } catch {
    return false;
  }
}

async function loadStatsDoc(bypassCache = false): Promise<StatsDoc> {
  const doc = await readPublicDoc<StatsDoc>(R2_KEYS.stats, 'stats_v1.json', bypassCache);
  return {
    version: 1,
    updatedAt: Number(doc?.updatedAt || 0),
    dailyDownloads:
      doc?.dailyDownloads && typeof doc.dailyDownloads === 'object' ? doc.dailyDownloads : {},
    totalDownloads:
      doc?.totalDownloads && typeof doc.totalDownloads === 'object' ? doc.totalDownloads : {},
    userActivity: doc?.userActivity && typeof doc.userActivity === 'object' ? doc.userActivity : {},
  };
}

function buildHighlightsFromStats(stats: StatsDoc) {
  const todayKey = getTodayDateKey();
  const todayMap = stats.dailyDownloads[todayKey] || {};
  const trendingTodayIds = Object.entries(todayMap)
    .filter(([, cnt]) => Number(cnt) > 0)
    .sort((a, b) => Number(b[1]) - Number(a[1]))
    .slice(0, 10)
    .map(([id, count]) => ({ id, count: Number(count) }));

  const topFans = Object.entries(stats.userActivity || {})
    .map(([userKey, info]) => {
      const commentsCount = Number(info?.commentsCount || 0);
      const downloadsCount = Number(info?.downloadsCount || 0);
      return {
        userKey,
        name: String(info?.name || 'Fan'),
        commentsCount,
        downloadsCount,
        score: commentsCount * 3 + downloadsCount * 2,
      };
    })
    .filter((f) => f.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 20);

  return {
    trendingTodayIds,
    downloadCounts: stats.totalDownloads || {},
    topFans,
  };
}

async function recordStatsActivity(input: {
  downloadItemId?: string;
  commentUserKey?: string;
  downloadUserKey?: string;
  displayName?: string;
}): Promise<ReturnType<typeof buildHighlightsFromStats>> {
  const stats = await loadStatsDoc(true);
  const todayKey = getTodayDateKey();

  // Keep only last 14 days of daily buckets to stay lean
  const sortedDays = Object.keys(stats.dailyDownloads).sort();
  if (sortedDays.length > 14) {
    for (const oldDay of sortedDays.slice(0, sortedDays.length - 14)) {
      delete stats.dailyDownloads[oldDay];
    }
  }

  if (input.downloadItemId) {
    const cleanItemId = String(input.downloadItemId).trim();
    if (cleanItemId) {
      if (!stats.dailyDownloads[todayKey]) stats.dailyDownloads[todayKey] = {};
      stats.dailyDownloads[todayKey][cleanItemId] =
        Number(stats.dailyDownloads[todayKey][cleanItemId] || 0) + 1;
      stats.totalDownloads[cleanItemId] = Number(stats.totalDownloads[cleanItemId] || 0) + 1;
    }
  }

  const fanKey = (input.commentUserKey || input.downloadUserKey || '').trim();
  if (fanKey) {
    const prev = stats.userActivity[fanKey] || {
      name: input.displayName || 'Fan',
      commentsCount: 0,
      downloadsCount: 0,
      updatedAt: Date.now(),
    };
    const nextName =
      input.displayName && input.displayName.trim() && input.displayName !== 'Guest'
        ? input.displayName.trim().slice(0, 60)
        : prev.name;
    stats.userActivity[fanKey] = {
      name: nextName,
      commentsCount: prev.commentsCount + (input.commentUserKey ? 1 : 0),
      downloadsCount: prev.downloadsCount + (input.downloadUserKey ? 1 : 0),
      updatedAt: Date.now(),
    };
  }

  await writePublicDoc<StatsDoc>(R2_KEYS.stats, 'stats_v1.json', {
    version: 1,
    updatedAt: Date.now(),
    dailyDownloads: stats.dailyDownloads,
    totalDownloads: stats.totalDownloads,
    userActivity: stats.userActivity,
  });

  return buildHighlightsFromStats(stats);
}

function itemHasVvipTag(item?: Record<string, unknown> | null): boolean {
  if (!item) return false;
  const label = String(item.label || '').toUpperCase();
  if (label.includes('VVIP')) return true;
  const tags = parseTagsServer(item.categories, item.category);
  return tags.some((t) => t.toLowerCase().includes('vvip'));
}

function itemHasFreeTag(item?: Record<string, unknown> | null): boolean {
  if (!item || itemHasVvipTag(item)) return false;
  const label = String(item.label || '').toUpperCase();
  if (label === 'FREE' || label === 'FREE MOVIES') return true;
  const tags = parseTagsServer(item.categories, item.category);
  return tags.some((t) => {
    const low = t.toLowerCase();
    return low === 'free' || low === 'free movies';
  });
}

async function loadCatalogAll(bypassCache = false) {
  const [moviesResult, seriesDoc, settingsDoc, mediaDoc, socialDoc] = await Promise.all([
    loadMoviesList(bypassCache),
    readPublicDoc<{ seasons?: unknown[]; episodes?: unknown[] }>(
      R2_KEYS.series,
      'series_v1.json',
      bypassCache
    ),
    readPublicDoc<{ settings?: Record<string, unknown> } & Record<string, unknown>>(
      R2_KEYS.settings,
      'settings_v1.json',
      bypassCache
    ),
    readPublicDoc<{ banners?: unknown[]; liveTvChannels?: unknown[] }>(
      R2_KEYS.media,
      'media_v1.json',
      bypassCache
    ),
    readPublicDoc<{ likes?: Record<string, unknown>; comments?: Record<string, unknown> }>(
      R2_KEYS.social,
      'social_v1.json',
      bypassCache
    ),
  ]);

  const deletedSeasonIds = Array.isArray((seriesDoc as { deletedSeasonIds?: unknown[] } | null)?.deletedSeasonIds)
    ? ((seriesDoc as { deletedSeasonIds?: unknown[] }).deletedSeasonIds || [])
        .map((x) => String(x).trim())
        .filter(Boolean)
    : [];
  const deletedEpisodeIds = Array.isArray((seriesDoc as { deletedEpisodeIds?: unknown[] } | null)?.deletedEpisodeIds)
    ? ((seriesDoc as { deletedEpisodeIds?: unknown[] }).deletedEpisodeIds || [])
        .map((x) => String(x).trim())
        .filter(Boolean)
    : [];
  const hasStoredSeriesDoc = Boolean(
    seriesDoc && (Array.isArray(seriesDoc.seasons) || Array.isArray(seriesDoc.episodes))
  );

  const rawSeasons =
    Array.isArray(seriesDoc?.seasons) && seriesDoc.seasons.length > 0
      ? seriesDoc.seasons
      : hasStoredSeriesDoc && deletedSeasonIds.length > 0
        ? []
        : SEED_SERIES.seasons.map((s) => ({ ...s }));
  const seasons = rawSeasons.map((s) => {
    if (!s || typeof s !== 'object') return s;
    const rec = s as Record<string, unknown>;
    const p = sanitizeAssetUrlServer(rec.poster);
    return p && p !== rec.poster ? { ...rec, poster: p } : rec;
  });
  const episodes =
    Array.isArray(seriesDoc?.episodes) && seriesDoc.episodes.length > 0
      ? seriesDoc.episodes
      : hasStoredSeriesDoc && (deletedEpisodeIds.length > 0 || deletedSeasonIds.length > 0)
        ? []
        : SEED_SERIES.episodes.map((e) => ({ ...e }));

  const rawSettingsBase =
    settingsDoc?.settings && typeof settingsDoc.settings === 'object'
      ? settingsDoc.settings
      : settingsDoc && typeof settingsDoc === 'object' && 'appName' in settingsDoc
        ? settingsDoc
        : { ...SEED_SETTINGS };
  const mergeServerTags = (saved: unknown, defaults: string) => {
    const out: string[] = [];
    const seen = new Set<string>();
    for (const item of [
      ...parseTagsServer(defaults),
      ...parseTagsServer(typeof saved === 'string' ? saved : ''),
    ]) {
      const clean = item.trim();
      if (!clean) continue;
      const key = clean.toLowerCase();
      if (key === 'vj translated') continue;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(clean);
    }
    return out.join(', ');
  };
  const mergedCatLine = mergeServerTags(rawSettingsBase.categoryLine, SEED_SETTINGS.categoryLine);
  const mergedGenreLine = mergeServerTags(rawSettingsBase.genreLine, SEED_SETTINGS.genreLine);
  const existingPlans = Array.isArray(rawSettingsBase.paymentPlans)
    ? (rawSettingsBase.paymentPlans as { id?: string; name?: string; price?: number; days?: number }[])
    : [];
  const hasVvipPlan = existingPlans.some((p) => String(p?.name || '').toLowerCase().includes('vvip'));
  const resolvedPlans =
    existingPlans.length > 0
      ? hasVvipPlan || rawSettingsBase.priceVvip !== undefined
        ? existingPlans
        : [...existingPlans, { id: 'plan_vvip', name: 'VVIP', price: 50000, days: 30 }]
      : SEED_SETTINGS.paymentPlans;

  const rawSettings: Record<string, unknown> = {
    ...rawSettingsBase,
    genreLine: mergedGenreLine,
    categoryLine: mergedCatLine,
    paymentPlans: resolvedPlans,
    priceVvip:
      rawSettingsBase.priceVvip !== undefined
        ? Number(rawSettingsBase.priceVvip)
        : SEED_SETTINGS.priceVvip,
    logoUrl: sanitizeAssetUrlServer(rawSettingsBase.logoUrl) || SEED_SETTINGS.logoUrl,
  };

  const rawBanners =
    Array.isArray(mediaDoc?.banners) && mediaDoc.banners.length > 0
      ? mediaDoc.banners
      : SEED_MEDIA.banners.map((b) => ({ ...b }));
  const banners = rawBanners.map((b) => {
    if (!b || typeof b !== 'object') return b;
    const rec = b as Record<string, unknown>;
    const img = sanitizeAssetUrlServer(rec.image);
    return img && img !== rec.image ? { ...rec, image: img } : rec;
  });
  const liveTvChannels = Array.isArray(mediaDoc?.liveTvChannels) ? mediaDoc.liveTvChannels : [];

  const likes =
    socialDoc?.likes && typeof socialDoc.likes === 'object'
      ? socialDoc.likes
      : { ...SEED_SOCIAL.likes };
  const comments =
    socialDoc?.comments && typeof socialDoc.comments === 'object'
      ? socialDoc.comments
      : { ...SEED_SOCIAL.comments };

  return {
    movies: moviesResult.movies,
    deletedIds: moviesResult.deletedIds,
    seasons,
    episodes,
    settings: rawSettings,
    banners,
    liveTvChannels,
    likes,
    comments,
  };
}

function buildCategoriesAndGenresFromSettings(settings: Record<string, unknown> | null) {
  const mergeUnique = (defaultsLine: string, savedLine: string) => {
    const out: string[] = [];
    const seen = new Set<string>();
    for (const item of [...parseTagsServer(defaultsLine), ...parseTagsServer(savedLine)]) {
      const clean = item.trim();
      if (!clean) continue;
      const key = clean.toLowerCase();
      if (key === 'vj translated') continue;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(clean);
    }
    return out;
  };
  const savedGenreLine =
    settings && typeof settings.genreLine === 'string' && settings.genreLine.trim()
      ? settings.genreLine
      : '';
  const savedCategoryLine =
    settings && typeof settings.categoryLine === 'string' && settings.categoryLine.trim()
      ? settings.categoryLine
      : '';

  const genres = mergeUnique(SEED_SETTINGS.genreLine, savedGenreLine).map((name, idx) => ({
    id: `gen_${idx}`,
    name,
  }));
  const categories = mergeUnique(SEED_SETTINGS.categoryLine, savedCategoryLine).map((name, idx) => ({
    id: `cat_${idx}`,
    name,
  }));
  return { categories, genres };
}

export interface ResolvedShareMetadata {
  found: boolean;
  itemId: string;
  title: string;
  description: string;
  posterUrl: string;
  rawPosterUrl: string;
  imageMime: string;
  imageWidth?: number;
  imageHeight?: number;
  ogType: string;
  appName: string;
}

const sharePosterGlobalCache = new Map<
  string,
  { buf: Buffer; mime: string; width?: number; height?: number; at: number }
>();

let globalFfmpegAvailable: boolean | null = null;
async function hasFfmpegBinary(): Promise<boolean> {
  if (isCloudflareWorkersRuntime()) return false;
  if (globalFfmpegAvailable !== null) return globalFfmpegAvailable;
  try {
    const cp = await getChildProcessModule();
    if (!cp) {
      globalFfmpegAvailable = false;
      return false;
    }
    cp.execFileSync('ffmpeg', ['-version'], { stdio: 'ignore', timeout: 1500 });
    globalFfmpegAvailable = true;
  } catch {
    globalFfmpegAvailable = false;
  }
  return globalFfmpegAvailable;
}

export async function getConvertedSharePoster(
  src: string,
  origin: string,
  mode: 'card' | 'poster' = 'card'
): Promise<{ buf: Buffer; mime: string; width?: number; height?: number } | null> {
  const cacheKey = `${mode}::${src}`;
  const cached = sharePosterGlobalCache.get(cacheKey);
  if (cached && Date.now() - cached.at < 30 * 60 * 1000) {
    return cached;
  }

  let rawBuf: Buffer | null = null;
  let rawMime = 'image/jpeg';

  if (src.startsWith('data:image/')) {
    const match = src.match(/^data:(image\/[a-z0-9.+-]+);base64,(.+)$/i);
    if (match) {
      rawMime = match[1].toLowerCase();
      rawBuf = Buffer.from(match[2], 'base64');
    }
  } else if (/^https?:\/\//i.test(src)) {
    try {
      const imgResp = await fetch(src, {
        headers: { Accept: 'image/*,*/*;q=0.8' },
      });
      if (imgResp.ok) {
        rawMime = (imgResp.headers.get('content-type') || 'image/jpeg')
          .split(';')[0]
          .trim()
          .toLowerCase();
        rawBuf = Buffer.from(await imgResp.arrayBuffer());
      }
    } catch {
      rawBuf = null;
    }
  }

  if (!rawBuf || rawBuf.length === 0) return null;

  let outBuf = rawBuf;
  let outMime = rawMime;
  let outWidth: number | undefined;
  let outHeight: number | undefined;

  try {
    if (isCloudflareWorkersRuntime()) {
      throw new Error('sharp unavailable in Cloudflare Workers');
    }
    const sharpMod = await dynamicNodeImport<{ default?: typeof import('sharp').default }>('sharp');
    const sharp = (sharpMod.default ?? sharpMod) as typeof import('sharp').default;
    const normalizedInput = await sharp(rawBuf).rotate().toBuffer();
    const imgMeta = await sharp(normalizedInput).metadata();

    if (mode === 'card') {
      // Standard 1200x630 OpenGraph / WhatsApp / Facebook / X summary_large_image card:
      // blurred dark poster backdrop + full uncropped sharp poster centered cleanly
      const cardW = 1200;
      const cardH = 630;
      const fgBuf = await sharp(normalizedInput)
        .resize({
          width: 1120,
          height: 590,
          fit: 'inside',
          withoutEnlargement: false,
        })
        .flatten({ background: '#050507' })
        .png()
        .toBuffer();

      const fgMeta = await sharp(fgBuf).metadata();
      const fgW = fgMeta.width || 400;
      const fgH = fgMeta.height || 590;
      const framePad = 4;
      const frameSvg = Buffer.from(
        `<svg width="${fgW + framePad * 2}" height="${fgH + framePad * 2}" xmlns="http://www.w3.org/2000/svg">` +
          `<rect x="0" y="0" width="${fgW + framePad * 2}" height="${fgH + framePad * 2}" rx="12" fill="rgba(212,175,55,0.65)"/>` +
          `</svg>`
      );

      const bgBuf = await sharp(normalizedInput)
        .resize(cardW, cardH, { fit: 'cover', position: 'center' })
        .blur(26)
        .modulate({ brightness: 0.34, saturation: 1.15 })
        .toBuffer();

      const converted = await sharp(bgBuf)
        .composite([
          { input: frameSvg, gravity: 'center' },
          { input: fgBuf, gravity: 'center' },
        ])
        .jpeg({ quality: 82, progressive: false, chromaSubsampling: '4:2:0' })
        .toBuffer({ resolveWithObject: true });

      if (converted.data.length > 0) {
        outBuf = converted.data;
        outMime = 'image/jpeg';
        outWidth = converted.info.width;
        outHeight = converted.info.height;
      }
    } else {
      // Uncropped crisp poster JPEG for direct file attachment & download
      const needsUpscale = Boolean(imgMeta.width && imgMeta.width < 600);
      const converted = await sharp(normalizedInput)
        .resize({
          width: needsUpscale ? 640 : 900,
          height: 1200,
          fit: 'inside',
          withoutEnlargement: !needsUpscale,
        })
        .flatten({ background: '#050507' })
        .jpeg({ quality: 88, progressive: false, chromaSubsampling: '4:2:0' })
        .toBuffer({ resolveWithObject: true });
      if (converted.data.length > 0) {
        outBuf = converted.data;
        outMime = 'image/jpeg';
        outWidth = converted.info.width;
        outHeight = converted.info.height;
      }
    }
  } catch {
    if (rawMime.includes('webp') && (await hasFfmpegBinary())) {
      try {
        const cp = await getChildProcessModule();
        if (!cp) throw new Error('child_process unavailable');
        const converted = await new Promise<Buffer | null>((resolve) => {
          const ff = cp.spawn(
            'ffmpeg',
            [
              '-hide_banner',
              '-loglevel',
              'error',
              '-f',
              'webp_pipe',
              '-i',
              'pipe:0',
              '-frames:v',
              '1',
              '-q:v',
              '3',
              '-f',
              'image2',
              '-c:v',
              'mjpeg',
              'pipe:1',
            ],
            { stdio: ['pipe', 'pipe', 'ignore'] }
          );
          const chunks: Buffer[] = [];
          let done = false;
          const timer = setTimeout(() => {
            if (!done) {
              done = true;
              try {
                ff.kill('SIGKILL');
              } catch {
                // Ignore
              }
              resolve(null);
            }
          }, 4000);
          ff.stdout.on('data', (c: Buffer) => chunks.push(c));
          ff.on('error', () => {
            if (!done) {
              done = true;
              clearTimeout(timer);
              resolve(null);
            }
          });
          ff.on('close', (code) => {
            if (!done) {
              done = true;
              clearTimeout(timer);
              resolve(code === 0 && chunks.length > 0 ? Buffer.concat(chunks) : null);
            }
          });
          ff.stdin.write(rawBuf);
          ff.stdin.end();
        });
        if (converted && converted.length > 0) {
          outBuf = converted;
          outMime = 'image/jpeg';
        }
      } catch {
        // Keep original buffer if conversion fails
      }
    }
  }

  if (sharePosterGlobalCache.size > 80) {
    const oldestKey = sharePosterGlobalCache.keys().next().value;
    if (oldestKey) sharePosterGlobalCache.delete(oldestKey);
  }
  const entry = {
    buf: outBuf,
    mime: outMime,
    width: outWidth,
    height: outHeight,
    at: Date.now(),
  };
  sharePosterGlobalCache.set(cacheKey, entry);
  void origin;
  return entry;
}

function shortShareHash(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return `4_${(hash >>> 0).toString(36)}`;
}

function isShareBotUserAgent(uaRaw?: string): boolean {
  const ua = String(uaRaw || '').toLowerCase();
  if (!ua) return false;
  return /whatsapp|facebookexternalhit|facebot|meta-externalagent|twitterbot|telegrambot|slackbot|discordbot|linkedinbot|applebot|pinterest|skypeuripreview|googlebot|bingbot|embedly|redditbot|snapchat|viber|line-poker|vkshare|outbrain|quora|curl|wget|python-requests|go-http-client|bot\b|crawler|spider|preview/i.test(
    ua
  );
}

function escapeHtmlAttr(val: string): string {
  return String(val || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function resolveRequestOriginForShare(req: ExpressRequest): string {
  const host = String(req.get('x-forwarded-host') || req.get('host') || '').trim();
  const protoRaw = String(req.get('x-forwarded-proto') || req.protocol || 'https')
    .split(',')[0]
    .trim();
  const proto = protoRaw === 'http' || protoRaw === 'https' ? protoRaw : 'https';
  if (host) {
    return `${proto}://${host}`;
  }
  return HARDCODED_APP_URL;
}

export async function resolveShareItemMetadata(
  rawItemId: string,
  originInput?: string,
  warmPosterMeta = false
): Promise<ResolvedShareMetadata> {
  const origin = (originInput || HARDCODED_APP_URL).replace(/\/+$/, '');
  const itemId = String(rawItemId || '').trim();
  const defaultTitle = 'VJ Emma - True Light Production | The Pride of Luo';
  const defaultDesc =
    'Watch Indian, Asian, Christian, Comedy, Horror & Action movies dubbed in Luo. VJ Emma True Light Production - The Pride of Luo.';
  const defaultLogo = `${origin}/pwa-512x512.png`;

  try {
    const findMatched = (cat: Awaited<ReturnType<typeof loadCatalogAll>>) => {
      const movie = cat.movies.find((m) => String(m.id || '').trim() === itemId);
      const season = !movie
        ? (cat.seasons.find(
            (s) => s && typeof s === 'object' && String((s as Record<string, unknown>).id || '').trim() === itemId
          ) as Record<string, unknown> | undefined)
        : undefined;
      const channel =
        !movie && !season
          ? (cat.liveTvChannels.find(
              (c) => c && typeof c === 'object' && String((c as Record<string, unknown>).id || '').trim() === itemId
            ) as Record<string, unknown> | undefined)
          : undefined;
      return { movie, season, channel, matched: movie || season || channel };
    };

    let catalog = await loadCatalogAll(false);
    let { movie, season, channel, matched } = itemId
      ? findMatched(catalog)
      : { movie: undefined, season: undefined, channel: undefined, matched: undefined };

    if (itemId && !matched) {
      catalog = await loadCatalogAll(true);
      ({ movie, season, channel, matched } = findMatched(catalog));
    }

    const appName = String(catalog.settings?.appName || 'VJ Emma - True Light Production').trim();
    const fallbackLogoRaw = sanitizeAssetUrlServer(catalog.settings?.logoUrl);
    const fallbackLogo = fallbackLogoRaw.startsWith('http')
      ? fallbackLogoRaw
      : defaultLogo;

    if (!itemId || !matched) {
      return {
        found: false,
        itemId,
        title: defaultTitle,
        description: defaultDesc,
        posterUrl: fallbackLogo,
        rawPosterUrl: fallbackLogo,
        imageMime: fallbackLogo.toLowerCase().endsWith('.webp') ? 'image/webp' : 'image/png',
        ogType: 'website',
        appName,
      };
    }

    const title = movie
      ? `${String(movie.title || 'Movie')} — ${appName}`
      : season
        ? `${String(season.seriesTitle || 'Series')} (Season ${String(season.seasonNumber || '1')}) — ${appName}`
        : `${String(channel?.name || 'Live TV')} (LIVE TV) — ${appName}`;

    const rawDesc = movie
      ? String(movie.description || '')
      : season
        ? String(season.description || '')
        : String(channel?.category ? `Live Broadcast · ${channel.category}` : 'Watch Live TV');
    const trimmedRaw = rawDesc.trim();
    const clippedRaw =
      trimmedRaw.length > 155
        ? `${trimmedRaw.slice(0, 155).replace(/\s+\S*$/, '')}...`
        : trimmedRaw;
    const contactSuffix = 'WhatsApp or Call: 0776043203 / 0779818746.';
    const baseDesc =
      clippedRaw ||
      `Watch & download "${movie ? String(movie.title) : season ? String(season.seriesTitle) : String(channel?.name)}" dubbed in Luo on ${appName}.`;
    const description = `${baseDesc} ${contactSuffix}`.slice(0, 220);

    const rawPosterField = String(matched.poster || matched.posterUrl || '').trim();
    let absRawPoster = fallbackLogo;
    if (/^https?:\/\//i.test(rawPosterField)) {
      absRawPoster = rawPosterField;
    } else if (rawPosterField.startsWith('data:image/')) {
      absRawPoster = rawPosterField;
    } else if (rawPosterField.startsWith('/')) {
      absRawPoster = `${origin}${rawPosterField}`;
    } else if (rawPosterField) {
      absRawPoster = `${origin}/${rawPosterField}`;
    }

    const hasOwnPoster = Boolean(rawPosterField);
    const posterVer = shortShareHash(absRawPoster);
    const posterEndpointUrl = hasOwnPoster
      ? `${origin}/share-poster/${encodeURIComponent(itemId)}__v${posterVer}.jpg`
      : fallbackLogo;

    let imageWidth: number | undefined = hasOwnPoster ? 1200 : undefined;
    let imageHeight: number | undefined = hasOwnPoster ? 630 : undefined;
    if (hasOwnPoster && warmPosterMeta) {
      const converted = await getConvertedSharePoster(absRawPoster, origin, 'card').catch(() => null);
      if (converted?.width && converted?.height) {
        imageWidth = converted.width;
        imageHeight = converted.height;
      }
    }

    return {
      found: true,
      itemId,
      title,
      description,
      posterUrl: posterEndpointUrl,
      rawPosterUrl: absRawPoster,
      imageMime: hasOwnPoster ? 'image/jpeg' : 'image/png',
      imageWidth,
      imageHeight,
      ogType: 'website',
      appName,
    };
  } catch {
    return {
      found: false,
      itemId,
      title: defaultTitle,
      description: defaultDesc,
      posterUrl: defaultLogo,
      rawPosterUrl: defaultLogo,
      imageMime: 'image/png',
      ogType: 'website',
      appName: 'VJ Emma - True Light Production',
    };
  }
}

export function buildShareBotHtml(
  meta: ResolvedShareMetadata,
  originInput?: string,
  userAgentInput?: string,
  versionTag?: string
): string {
  const origin = (originInput || HARDCODED_APP_URL).replace(/\/+$/, '');
  const cleanVer = String(versionTag || '').trim().replace(/[^a-zA-Z0-9_-]/g, '');
  const sharePageUrl = meta.itemId
    ? `${origin}/share/${encodeURIComponent(meta.itemId)}${cleanVer ? `/${encodeURIComponent(cleanVer)}` : ''}`
    : `${origin}/`;
  const openAppUrl = meta.itemId
    ? `${origin}/?open=${encodeURIComponent(meta.itemId)}`
    : `${origin}/`;
  const isBot = isShareBotUserAgent(userAgentInput);

  const dimensionTags =
    meta.imageWidth && meta.imageHeight
      ? `\n    <meta property="og:image:width" content="${meta.imageWidth}" />\n    <meta property="og:image:height" content="${meta.imageHeight}" />`
      : '';

  const humanRedirectScript = isBot
    ? ''
    : `\n    <script>
      (function () {
        try {
          var ua = (navigator && navigator.userAgent) || '';
          if (/whatsapp|facebookexternalhit|facebot|meta-externalagent|twitterbot|telegrambot|slackbot|discordbot|linkedinbot|applebot|pinterest|googlebot|bingbot|bot\\b|crawler|spider|preview/i.test(ua)) return;
          window.setTimeout(function () {
            window.location.replace(${JSON.stringify(openAppUrl)});
          }, 60);
        } catch (e) {}
      })();
    </script>`;

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${escapeHtmlAttr(meta.title)}</title>
    <meta name="description" content="${escapeHtmlAttr(meta.description)}" />
    <meta property="og:site_name" content="${escapeHtmlAttr(meta.appName)}" />
    <meta property="og:type" content="${escapeHtmlAttr(meta.ogType)}" />
    <meta property="og:url" content="${escapeHtmlAttr(sharePageUrl)}" />
    <meta property="og:title" content="${escapeHtmlAttr(meta.title)}" />
    <meta property="og:description" content="${escapeHtmlAttr(meta.description)}" />
    <meta property="og:image" content="${escapeHtmlAttr(meta.posterUrl)}" />
    <meta property="og:image:secure_url" content="${escapeHtmlAttr(meta.posterUrl)}" />
    <meta property="og:image:type" content="${escapeHtmlAttr(meta.imageMime)}" />${dimensionTags}
    <meta property="og:image:alt" content="${escapeHtmlAttr(meta.title)}" />
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:title" content="${escapeHtmlAttr(meta.title)}" />
    <meta name="twitter:description" content="${escapeHtmlAttr(meta.description)}" />
    <meta name="twitter:image" content="${escapeHtmlAttr(meta.posterUrl)}" />
    <link rel="canonical" href="${escapeHtmlAttr(sharePageUrl)}" />
  </head>
  <body style="margin:0;min-height:100vh;background:#050507;color:#fff;font-family:system-ui,sans-serif;display:flex;align-items:center;justify-content:center;padding:24px;text-align:center;">
    <div style="max-width:420px;">
      <img src="${escapeHtmlAttr(meta.posterUrl)}" alt="${escapeHtmlAttr(meta.title)}" style="max-width:360px;width:100%;border-radius:12px;border:1px solid #d4af37;margin-bottom:16px;" />
      <h1 style="font-size:18px;margin:0 0 8px;color:#f0cf65;">${escapeHtmlAttr(meta.title)}</h1>
      <p style="font-size:13px;line-height:1.5;color:#c7bfdc;margin:0 0 18px;">${escapeHtmlAttr(meta.description)}</p>
      <a href="${escapeHtmlAttr(openAppUrl)}" style="display:inline-block;background:linear-gradient(135deg,#d4af37,#f0cf65);color:#000;text-decoration:none;font-weight:800;font-size:13px;padding:12px 24px;border-radius:10px;">Watch / Download Now</a>
    </div>${humanRedirectScript}
  </body>
</html>`;
}

export async function injectShareMetaIntoSpaHtml(
  baseHtml: string,
  rawItemId: string,
  originInput?: string
): Promise<string> {
  const meta = await resolveShareItemMetadata(rawItemId, originInput);
  if (!meta.found) return baseHtml;
  const origin = (originInput || HARDCODED_APP_URL).replace(/\/+$/, '');
  const shareUrl = `${origin}/share/${encodeURIComponent(meta.itemId)}`;

  let out = baseHtml;
  const replaceTag = (pattern: RegExp, replacement: string) => {
    if (pattern.test(out)) {
      out = out.replace(pattern, replacement);
    } else {
      out = out.replace('</head>', `    ${replacement}\n  </head>`);
    }
  };

  replaceTag(/<title>[\s\S]*?<\/title>/i, `<title>${escapeHtmlAttr(meta.title)}</title>`);
  replaceTag(
    /<meta\s+name=["']description["'][^>]*>/i,
    `<meta name="description" content="${escapeHtmlAttr(meta.description)}" />`
  );
  replaceTag(
    /<meta\s+property=["']og:title["'][^>]*>/i,
    `<meta property="og:title" content="${escapeHtmlAttr(meta.title)}" />`
  );
  replaceTag(
    /<meta\s+property=["']og:description["'][^>]*>/i,
    `<meta property="og:description" content="${escapeHtmlAttr(meta.description)}" />`
  );
  replaceTag(
    /<meta\s+property=["']og:type["'][^>]*>/i,
    `<meta property="og:type" content="${escapeHtmlAttr(meta.ogType)}" />`
  );
  replaceTag(
    /<meta\s+property=["']og:image["'][^>]*>/i,
    `<meta property="og:image" content="${escapeHtmlAttr(meta.posterUrl)}" />`
  );
  replaceTag(
    /<meta\s+property=["']og:image:secure_url["'][^>]*>/i,
    `<meta property="og:image:secure_url" content="${escapeHtmlAttr(meta.posterUrl)}" />`
  );
  replaceTag(
    /<meta\s+property=["']og:url["'][^>]*>/i,
    `<meta property="og:url" content="${escapeHtmlAttr(shareUrl)}" />`
  );
  replaceTag(
    /<meta\s+name=["']twitter:title["'][^>]*>/i,
    `<meta name="twitter:title" content="${escapeHtmlAttr(meta.title)}" />`
  );
  replaceTag(
    /<meta\s+name=["']twitter:description["'][^>]*>/i,
    `<meta name="twitter:description" content="${escapeHtmlAttr(meta.description)}" />`
  );
  replaceTag(
    /<meta\s+name=["']twitter:image["'][^>]*>/i,
    `<meta name="twitter:image" content="${escapeHtmlAttr(meta.posterUrl)}" />`
  );

  return out;
}

export function createApiRouter(): express.Router {
  const router = express.Router();

  router.use((req: ExpressRequest, res: ExpressResponse, next: NextFunction) => {
    const cors = getCorsHeaders(req);
    for (const [k, v] of Object.entries(cors)) {
      res.setHeader(k, v);
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  // CSRF guard for cookie-backed mutating endpoints
  router.use((req: ExpressRequest, res: ExpressResponse, next: NextFunction) => {
    if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method.toUpperCase())) {
      next();
      return;
    }
    if (
      req.path === '/intesapay/callback' ||
      req.path === '/instapay/callback' ||
      req.path === '/gosentepay/callback'
    ) {
      next();
      return;
    }
    const xrw = String(req.headers['x-requested-with'] || '').trim().toLowerCase();
    if (xrw === 'xmlhttprequest') {
      next();
      return;
    }
    const reqOrigin = String(req.headers.origin || '').trim();
    const reqReferer = String(req.headers.referer || '').trim();
    const reqHost = String(req.headers['x-forwarded-host'] || req.headers.host || '')
      .split(',')[0]
      .trim()
      .toLowerCase();

    let originValid = false;
    const candidateOrigin =
      reqOrigin ||
      (() => {
        try {
          return reqReferer ? new URL(reqReferer).origin : '';
        } catch {
          return '';
        }
      })();

    if (candidateOrigin) {
      if (isAllowedOrigin(candidateOrigin)) {
        originValid = true;
      } else if (reqHost) {
        try {
          originValid = new URL(candidateOrigin).host.toLowerCase() === reqHost;
        } catch {
          originValid = false;
        }
      }
    } else if (String(req.headers.authorization || '').startsWith('Bearer ')) {
      originValid = true;
    }

    if (!originValid) {
      sendJson(req, res, { ok: false, error: 'Cross-site request blocked (CSRF check).' }, 403);
      return;
    }
    next();
  });

  router.use((req: ExpressRequest, _res: ExpressResponse, next: NextFunction) => {
    const reqAny = req as unknown as { body?: unknown; _body?: boolean; rawBody?: string };
    if (reqAny.body !== undefined) {
      if (typeof reqAny.body === 'string') {
        reqAny.rawBody = reqAny.body;
        try {
          reqAny.body = reqAny.body.trim() ? JSON.parse(reqAny.body) : {};
        } catch {
          reqAny.body = {};
        }
      } else if (Buffer.isBuffer(reqAny.body)) {
        const text = reqAny.body.toString('utf8');
        reqAny.rawBody = text;
        try {
          reqAny.body = text.trim() ? JSON.parse(text) : {};
        } catch {
          reqAny.body = {};
        }
      }
      reqAny._body = true;
    }
    next();
  });

  router.use(
    express.json({
      limit: '6mb',
      verify: (req, _res, buf) => {
        if (buf && buf.length > 0) {
          (req as unknown as { rawBody?: string }).rawBody = buf.toString('utf8');
        }
      },
    })
  );

  router.get('/', (req: ExpressRequest, res: ExpressResponse) => {
    sendJson(req, res, { ok: true, service: 'vjemma-api' });
  });

  router.get('/health', async (_req: ExpressRequest, res: ExpressResponse) => {
    const ver = await getAppVersion(false);
    sendJson(_req, res, {
      ok: true,
      platform: process.env.VERCEL ? 'vercel' : 'node',
      appUrl: (process.env.APP_URL || HARDCODED_APP_URL).trim(),
      r2WorkerUrl: resolveR2WorkerUrl(),
      r2Bucket: resolveR2BucketName(),
      version: ver.version,
      updatedAt: ver.updatedAt,
    });
  });

  router.get('/version', async (req: ExpressRequest, res: ExpressResponse) => {
    const ver = await getAppVersion(true);
    sendJson(req, res, {
      ok: true,
      version: ver.version,
      updatedAt: ver.updatedAt,
      buildId: getServerBuildId(),
    });
  });

  router.post('/admin/check-updates', async (req: ExpressRequest, res: ExpressResponse) => {
    const auth = await verifyAdminToken(req);
    if (!auth.ok) {
      sendJson(req, res, { ok: false, error: 'Admin authentication required.' }, 401);
      return;
    }
    const nextDoc = await bumpAppVersion();
    sendJson(req, res, {
      ok: true,
      version: nextDoc.version,
      updatedAt: nextDoc.updatedAt,
      buildId: getServerBuildId(),
      message: `Live version v${nextDoc.version} pushed to all online users.`,
    });
  });

  router.get('/live', async (req: ExpressRequest, res: ExpressResponse) => {
    const cors = getCorsHeaders(req);
    for (const [k, v] of Object.entries(cors)) {
      res.setHeader(k, v);
    }
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-store, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    if (typeof (res as unknown as { flushHeaders?: () => void }).flushHeaders === 'function') {
      (res as unknown as { flushHeaders: () => void }).flushHeaders();
    }

    const ver = await getAppVersion(true);
    sseClients.add(res);
    res.write(
      `data: ${JSON.stringify({
        type: 'CONNECTED',
        version: ver.version,
        updatedAt: ver.updatedAt,
      })}\n\n`
    );

    const heartbeat = setInterval(() => {
      try {
        res.write(': keepalive\n\n');
      } catch {
        clearInterval(heartbeat);
        sseClients.delete(res);
      }
    }, 25000);

    req.on('close', () => {
      clearInterval(heartbeat);
      sseClients.delete(res);
    });
  });

  router.post('/admin/broadcast-update', async (req: ExpressRequest, res: ExpressResponse) => {
    const auth = await verifyAdminToken(req);
    if (!auth.ok) {
      sendJson(req, res, { ok: false, error: 'Admin authentication required.' }, 401);
      return;
    }
    const ver = await bumpAppVersion();
    sendJson(req, res, { ok: true, version: ver.version, updatedAt: ver.updatedAt });
  });

  router.get('/me', async (req: ExpressRequest, res: ExpressResponse) => {
    try {
      const authHeader = String(req.headers.authorization || '').trim();
      const rawBearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
      const rawCookie = String(parseCookies(req).vjemma_session || '').trim();
      const activeRawToken = rawBearer || rawCookie;

      const verified = await verifyAnyUserToken(req);
      if (!verified.ok) {
        sendJson(req, res, { ok: false, error: 'Session expired or unauthorized.' }, 401);
        return;
      }

      if (verified.role === 'admin') {
        const users = await loadUsersList(false).catch(() => [] as StoredUser[]);
        const adminRow = users.find((u) => u.role === 'admin') || null;
        const email = verified.email || adminRow?.email || LOCKED_ADMIN_EMAIL;
        const phone = verified.phone || adminRow?.phone || DEFAULT_ADMIN_PHONE;
        if (activeRawToken) {
          res.append('Set-Cookie', buildCookieString(req, 'vjemma_session', activeRawToken, 7 * 86400));
        }
        sendJson(req, res, {
          ok: true,
          ...(activeRawToken ? { token: activeRawToken } : {}),
          user: {
            id: adminRow?.id || 'admin_primary',
            name: adminRow?.name || 'Admin',
            email,
            phone,
            role: 'admin',
            isAdmin: true,
            subscribed: true,
            plan: 'Admin',
            status: 'approved',
            expiry: 0,
            subscription: {
              active: true,
              plan: 'Admin',
              status: 'approved',
              expiry: 0,
            },
          },
        });
        return;
      }

      const [users, allPayments] = await Promise.all([
        loadUsersList(false).catch(() => [] as StoredUser[]),
        loadPaymentsList(true).catch(() => [] as PaymentRow[]),
      ]);

      const cleanEmail = String(verified.email || '').trim().toLowerCase();
      const phoneKey = normalizePhoneKey(String(verified.phone || ''));
      const matchedUser =
        users.find(
          (u) =>
            u.role === 'customer' &&
            ((verified.sub && u.id === verified.sub) ||
              (cleanEmail && u.email.toLowerCase() === cleanEmail))
        ) || null;

      if (matchedUser?.status === 'blocked') {
        sendJson(req, res, { ok: false, error: 'Your account has been blocked by Admin.' }, 403);
        return;
      }

      const resolvedEmail = matchedUser?.email || verified.email || '';
      const resolvedPhone = matchedUser?.phone || verified.phone || '';
      const resolvedPhoneKey = normalizePhoneKey(resolvedPhone) || phoneKey;

      const prRows = allPayments.filter(
        (r) =>
          (resolvedEmail && r.email && r.email.toLowerCase() === resolvedEmail.toLowerCase()) ||
          (r.client_phone &&
            (!r.email || r.email.toLowerCase() === resolvedEmail.toLowerCase()) &&
            ((resolvedPhone && r.client_phone === resolvedPhone) ||
              (resolvedPhoneKey && normalizePhoneKey(r.client_phone) === resolvedPhoneKey)))
      );

      if (prRows.some((r) => r.status === 'blocked')) {
        sendJson(req, res, { ok: false, error: 'Your account has been blocked by Admin.' }, 403);
        return;
      }

      const now = Date.now();
      let activePr = prRows.find((r) => r.status === 'approved' && r.expiry > now);
      let pendingPr = prRows.find((r) => r.status === 'pending');
      if (
        !activePr &&
        pendingPr &&
        (pendingPr.method === 'gosentepay' || Boolean(pendingPr.gosentePayRef))
      ) {
        const settled = await settleGosentePayTransaction(
          pendingPr.gosentePayRef || pendingPr.id
        ).catch(() => ({ ok: false, approved: false, failed: false, row: undefined }));
        if (settled.approved && settled.row) {
          activePr = settled.row;
          pendingPr = undefined;
        } else if (settled.failed) {
          pendingPr = undefined;
        }
      } else if (
        !activePr &&
        pendingPr &&
        (pendingPr.method === 'instapay' || Boolean(pendingPr.instaPayRef))
      ) {
        const settled = await settleInstaPayTransaction(
          pendingPr.instaPayRef || pendingPr.id
        ).catch(() => ({ ok: false, approved: false, failed: false, row: undefined }));
        if (settled.approved && settled.row) {
          activePr = settled.row;
          pendingPr = undefined;
        } else if (settled.failed) {
          pendingPr = undefined;
        }
      }
      const status = activePr ? 'approved' : pendingPr ? 'pending' : 'approved';

      sendJson(req, res, {
        ok: true,
        user: {
          id: matchedUser?.id || verified.sub || `cust_${resolvedEmail || resolvedPhone}`,
          name: matchedUser?.name || (resolvedEmail ? resolvedEmail.split('@')[0] : 'Customer'),
          email: resolvedEmail,
          phone: resolvedPhone,
          role: 'customer',
          isAdmin: false,
          subscribed: Boolean(activePr),
          plan: activePr ? activePr.plan : null,
          status,
          expiry: activePr ? activePr.expiry : 0,
          subscription: {
            active: Boolean(activePr),
            plan: activePr ? activePr.plan : null,
            status,
            expiry: activePr ? activePr.expiry : 0,
          },
        },
      });
    } catch (err) {
      sendJson(
        req,
        res,
        { ok: false, error: err instanceof Error ? err.message : 'Failed to verify session.' },
        401
      );
    }
  });

  router.get('/admin/status', async (req: ExpressRequest, res: ExpressResponse) => {
    try {
      const envPwd = String(process.env.ADMIN_PASSWORD || '').trim();
      const [users, storedAuth, authCheck] = await Promise.all([
        loadUsersList(),
        readPrivateDoc<AdminAuthDoc>(R2_KEYS.adminAuth, 'admin_auth_v1.json'),
        verifyAdminToken(req),
      ]);
      const adminRow = users.find((u) => u.role === 'admin') || null;
      const configured = Boolean(envPwd || adminRow?.passwordHash || storedAuth?.hash);
      sendJson(req, res, {
        ok: true,
        configured,
        needsSetup: !configured,
        envLocked: Boolean(envPwd),
        authenticated: authCheck.ok,
        email: authCheck.email || null,
        phoneConfigured: Boolean(adminRow?.phone),
      });
    } catch {
      const envPwd = String(process.env.ADMIN_PASSWORD || '').trim();
      sendJson(req, res, {
        ok: true,
        configured: Boolean(envPwd),
        needsSetup: !envPwd,
        envLocked: Boolean(envPwd),
        authenticated: false,
        email: null,
        phoneConfigured: false,
      });
    }
  });

  const handleAdminLogin = async (req: ExpressRequest, res: ExpressResponse) => {
    try {
      const body = (req.body || {}) as {
        identifier?: string;
        email?: string;
        phone?: string;
        password?: string;
        rememberMe?: boolean;
      };
      const rememberMe = body.rememberMe !== false;
      const rawIdentifier = String(body.identifier || body.email || body.phone || '').trim();
      const identifierLower = rawIdentifier.toLowerCase();
      const providedEmail = String(body.email || '').trim().toLowerCase();
      const providedPhone = String(body.phone || '').trim();
      const password = String(body.password || '');

      if (!rawIdentifier || !password) {
        sendJson(
          req,
          res,
          { ok: false, error: 'Enter Admin Email or Phone Number and Password.' },
          400
        );
        return;
      }

      const [users, storedAuth] = await Promise.all([
        loadUsersList(true),
        readPrivateDoc<AdminAuthDoc>(R2_KEYS.adminAuth, 'admin_auth_v1.json', true),
      ]);
      const adminRow = users.find((u) => u.role === 'admin') || null;
      const allowedAdminEmail = (adminRow?.email || LOCKED_ADMIN_EMAIL).toLowerCase();
      const allowedAdminPhone =
        adminRow?.phone || String(process.env.ADMIN_PHONE || DEFAULT_ADMIN_PHONE).trim();
      const allowedPhoneKey = normalizePhoneKey(allowedAdminPhone);
      const idPhoneKey = normalizePhoneKey(rawIdentifier);
      const bodyPhoneKey = normalizePhoneKey(providedPhone);

      const idMatchesAdmin =
        identifierLower === 'admin' ||
        identifierLower === LOCKED_ADMIN_EMAIL.toLowerCase() ||
        identifierLower === allowedAdminEmail ||
        (Boolean(idPhoneKey) &&
          (idPhoneKey === allowedPhoneKey ||
            idPhoneKey === normalizePhoneKey(DEFAULT_ADMIN_PHONE)));

      if (!idMatchesAdmin) {
        sendJson(req, res, { ok: false, error: 'Access denied: Invalid Admin credentials.' }, 401);
        return;
      }
      if (
        providedEmail &&
        providedEmail !== LOCKED_ADMIN_EMAIL.toLowerCase() &&
        providedEmail !== allowedAdminEmail
      ) {
        sendJson(req, res, { ok: false, error: 'Access denied: Admin email mismatch.' }, 401);
        return;
      }
      if (
        adminRow?.phone &&
        bodyPhoneKey &&
        bodyPhoneKey !== normalizePhoneKey(adminRow.phone) &&
        bodyPhoneKey !== normalizePhoneKey(DEFAULT_ADMIN_PHONE)
      ) {
        sendJson(req, res, { ok: false, error: 'Access denied: Admin phone mismatch.' }, 401);
        return;
      }

      const envPwd = String(process.env.ADMIN_PASSWORD || '').trim();
      const effectivePhone =
        providedPhone || adminRow?.phone || (idPhoneKey ? rawIdentifier : DEFAULT_ADMIN_PHONE);
      const effectiveEmail =
        adminRow?.email ||
        (providedEmail && providedEmail.includes('@') ? providedEmail : LOCKED_ADMIN_EMAIL);

      const nowIso = new Date().toISOString();
      if (envPwd) {
        if (!timingSafeEqualStrings(password, envPwd)) {
          sendJson(req, res, { ok: false, error: 'Incorrect Admin Password.' }, 401);
          return;
        }
        if (!adminRow || !adminRow.passwordHash) {
          const hash = hashPasswordPbkdf2(envPwd);
          const nextUsers = users.filter((u) => u.role !== 'admin');
          nextUsers.unshift({
            id: adminRow?.id || 'admin_primary',
            role: 'admin',
            name: 'Admin',
            email: effectiveEmail,
            phone: effectivePhone,
            passwordHash: hash,
            status: 'approved',
            createdAt: adminRow?.createdAt || nowIso,
            updatedAt: nowIso,
          });
          await saveUsersList(nextUsers);
        }
      } else if (storedAuth?.hash) {
        if (!verifyPasswordPbkdf2(password, storedAuth.hash)) {
          sendJson(req, res, { ok: false, error: 'Incorrect Admin Password.' }, 401);
          return;
        }
      } else if (adminRow?.passwordHash) {
        if (!verifyPasswordPbkdf2(password, adminRow.passwordHash)) {
          sendJson(req, res, { ok: false, error: 'Incorrect Admin Password.' }, 401);
          return;
        }
      } else {
        // First-run setup: save hashed password directly into R2 config (vjemma_db_admin_auth_v1.json)
        if (password.length < 4) {
          sendJson(
            req,
            res,
            { ok: false, error: 'Admin password must be at least 4 characters.' },
            400
          );
          return;
        }
        const hash = hashPasswordPbkdf2(password);
        const nextUsers = users.filter((u) => u.role !== 'admin');
        nextUsers.unshift({
          id: 'admin_primary',
          role: 'admin',
          name: 'Admin',
          email: effectiveEmail,
          phone: effectivePhone,
          passwordHash: hash,
          status: 'approved',
          createdAt: nowIso,
          updatedAt: nowIso,
        });
        await Promise.all([
          saveUsersList(nextUsers),
          writePrivateDoc<AdminAuthDoc>(R2_KEYS.adminAuth, 'admin_auth_v1.json', {
            hash,
            updatedAt: nowIso,
          }),
        ]);
      }

      const token = await issueAdminToken(effectiveEmail, rememberMe);
      res.append(
        'Set-Cookie',
        buildCookieString(req, 'vjemma_session', token, rememberMe ? 7 * 86400 : 86400)
      );
      sendJson(req, res, {
        ok: true,
        token,
        email: effectiveEmail,
        phone: effectivePhone,
        user: {
          id: adminRow?.id || 'admin_primary',
          name: adminRow?.name || 'Admin',
          email: effectiveEmail,
          phone: effectivePhone,
          role: 'admin',
          isAdmin: true,
          subscribed: true,
          plan: 'Admin',
          status: 'approved',
          expiry: 0,
          subscription: {
            active: true,
            plan: 'Admin',
            status: 'approved',
            expiry: 0,
          },
        },
      });
    } catch (err) {
      sendJson(
        req,
        res,
        { ok: false, error: err instanceof Error ? err.message : 'Admin login failed.' },
        400
      );
    }
  };

  router.post('/admin/login', handleAdminLogin);
  router.post('/admin-login', handleAdminLogin);
  router.get('/admin/login', (req: ExpressRequest, res: ExpressResponse) => {
    sendJson(req, res, { ok: true, endpoint: '/api/admin/login', ready: true });
  });
  router.get('/admin-login', (req: ExpressRequest, res: ExpressResponse) => {
    sendJson(req, res, { ok: true, endpoint: '/api/admin-login', ready: true });
  });

  router.post('/admin/password', async (req: ExpressRequest, res: ExpressResponse) => {
    try {
      const auth = await verifyAdminToken(req);
      if (!auth.ok) {
        sendJson(req, res, { ok: false, error: 'Admin authentication required.' }, 401);
        return;
      }
      if (String(process.env.ADMIN_PASSWORD || '').trim()) {
        sendJson(
          req,
          res,
          { ok: false, error: 'Admin password is managed by server environment setting.' },
          400
        );
        return;
      }
      const body = (req.body || {}) as { newPassword?: string };
      const nextPwd = String(body.newPassword || '').trim();
      if (nextPwd.length < 6) {
        sendJson(req, res, { ok: false, error: 'Admin password must be at least 6 characters.' }, 400);
        return;
      }

      const users = await loadUsersList(true);
      const adminRow = users.find((u) => u.role === 'admin') || null;
      const hash = hashPasswordPbkdf2(nextPwd);
      const nowIso = new Date().toISOString();
      const nextUsers = users.filter((u) => u.role !== 'admin');
      nextUsers.unshift({
        id: adminRow?.id || 'admin_primary',
        role: 'admin',
        name: adminRow?.name || 'Admin',
        email: adminRow?.email || LOCKED_ADMIN_EMAIL,
        phone: adminRow?.phone || DEFAULT_ADMIN_PHONE,
        passwordHash: hash,
        status: 'approved',
        createdAt: adminRow?.createdAt || nowIso,
        updatedAt: nowIso,
      });

      await Promise.all([
        saveUsersList(nextUsers),
        writePrivateDoc<AdminAuthDoc>(R2_KEYS.adminAuth, 'admin_auth_v1.json', {
          hash,
          updatedAt: nowIso,
        }),
      ]);
      sendJson(req, res, { ok: true });
    } catch (err) {
      sendJson(
        req,
        res,
        { ok: false, error: err instanceof Error ? err.message : 'Could not update Admin password.' },
        400
      );
    }
  });

  const handleCustomerLogin = async (req: ExpressRequest, res: ExpressResponse) => {
    try {
      const body = (req.body || {}) as {
        phone?: string;
        email?: string;
        password?: string;
        name?: string;
      };
      const cleanPhone = String(body.phone || '').trim();
      const cleanEmail = String(body.email || '').trim().toLowerCase();
      const password = String(body.password || '');
      const cleanName = String(body.name || '').trim();
      const phoneKey = normalizePhoneKey(cleanPhone);

      if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
        sendJson(req, res, { ok: false, error: 'Enter a valid Email Address.' }, 400);
        return;
      }
      if (!password || password.length < 4) {
        sendJson(
          req,
          res,
          { ok: false, error: 'Password must be at least 4 characters.' },
          400
        );
        return;
      }

      const [users, allPayments] = await Promise.all([
        loadUsersList(true).catch(() => [] as StoredUser[]),
        loadPaymentsList(true).catch(() => [] as PaymentRow[]),
      ]);

      const customerRows = users.filter((u) => u.role === 'customer');
      const emailMatches = customerRows.filter((u) => u.email.toLowerCase() === cleanEmail);
      const phoneMatches = phoneKey
        ? customerRows.filter(
            (u) => u.phone === cleanPhone || normalizePhoneKey(u.phone) === phoneKey
          )
        : [];

      const matchedMap = new Map<string, StoredUser>();
      for (const row of [...emailMatches, ...phoneMatches]) {
        if (row.id) matchedMap.set(row.id, row);
      }
      const matchedUsers = Array.from(matchedMap.values());

      if (matchedUsers.some((u) => u.status === 'blocked')) {
        sendJson(req, res, { ok: false, error: 'Your account has been blocked by Admin.' }, 403);
        return;
      }

      let activeUser: StoredUser | null = null;
      if (matchedUsers.length > 0) {
        for (const candidate of matchedUsers) {
          if (candidate.passwordHash && verifyPasswordPbkdf2(password, candidate.passwordHash)) {
            activeUser = candidate;
            break;
          }
        }
        if (!activeUser) {
          sendJson(
            req,
            res,
            { ok: false, error: 'Incorrect password for this Email or Phone Number.' },
            401
          );
          return;
        }
      } else {
        if (!cleanPhone || phoneKey.length < 7) {
          sendJson(
            req,
            res,
            { ok: false, error: 'Enter a valid Phone Number to create your account.' },
            400
          );
          return;
        }
        const nowIso = new Date().toISOString();
        const passwordHash = hashPasswordPbkdf2(password);
        const newUser: StoredUser = {
          id: `cust_${crypto.randomUUID()}`,
          role: 'customer',
          name: cleanName || cleanEmail.split('@')[0],
          email: cleanEmail,
          phone: cleanPhone,
          passwordHash,
          status: 'approved',
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        const usersSaved = await saveUsersList([newUser, ...users]);
        if (!usersSaved) {
          sendJson(
            req,
            res,
            { ok: false, error: 'Failed to save customer account directly to Cloudflare R2.' },
            500
          );
          return;
        }
        activeUser = newUser;
      }

      const activePhoneKey = normalizePhoneKey(activeUser.phone || cleanPhone);
      const isNewSignup = matchedUsers.length === 0;
      const prRows = allPayments.filter((r) => {
        const emailMatched = Boolean(
          r.email && r.email.toLowerCase() === activeUser!.email.toLowerCase()
        );
        if (emailMatched) return true;
        // Never allow a brand-new signup to claim another customer's payment just by typing their phone number
        if (isNewSignup) return false;
        return Boolean(
          r.client_phone &&
            (!r.email || r.email.endsWith('@vjemma.site')) &&
            (r.client_phone === activeUser!.phone ||
              (activePhoneKey && normalizePhoneKey(r.client_phone) === activePhoneKey))
        );
      });

      const now = Date.now();
      if (prRows.some((r) => r.status === 'blocked')) {
        sendJson(req, res, { ok: false, error: 'Your account has been blocked by Admin.' }, 403);
        return;
      }
      let activePr = prRows.find((r) => r.status === 'approved' && r.expiry > now);
      let pendingPr = prRows.find((r) => r.status === 'pending');
      if (
        !activePr &&
        pendingPr &&
        (pendingPr.method === 'gosentepay' || Boolean(pendingPr.gosentePayRef))
      ) {
        const settled = await settleGosentePayTransaction(
          pendingPr.gosentePayRef || pendingPr.id
        ).catch(() => ({ ok: false, approved: false, failed: false, row: undefined }));
        if (settled.approved && settled.row) {
          activePr = settled.row;
          pendingPr = undefined;
        } else if (settled.failed) {
          pendingPr = undefined;
        }
      } else if (
        !activePr &&
        pendingPr &&
        (pendingPr.method === 'instapay' || Boolean(pendingPr.instaPayRef))
      ) {
        const settled = await settleInstaPayTransaction(
          pendingPr.instaPayRef || pendingPr.id
        ).catch(() => ({ ok: false, approved: false, failed: false, row: undefined }));
        if (settled.approved && settled.row) {
          activePr = settled.row;
          pendingPr = undefined;
        } else if (settled.failed) {
          pendingPr = undefined;
        }
      }

      const token = await issueCustomerToken({
        id: activeUser.id,
        email: activeUser.email,
        phone: activeUser.phone,
      });
      res.append('Set-Cookie', buildCookieString(req, 'vjemma_session', token, 7 * 86400));

      sendJson(req, res, {
        ok: true,
        token,
        user: {
          id: activeUser.id,
          name: activeUser.name,
          email: activeUser.email,
          phone: activeUser.phone,
          role: 'customer',
          isAdmin: false,
          subscribed: Boolean(activePr),
          plan: activePr ? activePr.plan : null,
          status: activePr ? 'approved' : pendingPr ? 'pending' : 'approved',
          expiry: activePr ? activePr.expiry : 0,
          subscription: {
            active: Boolean(activePr),
            plan: activePr ? activePr.plan : null,
            status: activePr ? 'approved' : pendingPr ? 'pending' : 'approved',
            expiry: activePr ? activePr.expiry : 0,
          },
        },
      });
    } catch (err) {
      sendJson(
        req,
        res,
        {
          ok: false,
          error:
            err instanceof Error ? err.message : 'Unable to sign in right now. Please try again.',
        },
        400
      );
    }
  };

  router.post('/customer/login', handleCustomerLogin);
  router.post('/customer-login', handleCustomerLogin);
  router.post('/auth/login', handleCustomerLogin);
  router.post('/signup', handleCustomerLogin);
  router.post('/logout', async (req: ExpressRequest, res: ExpressResponse) => {
    const auth = String(req.headers.authorization || '').trim();
    const bearer = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
    const cookieTok = String(parseCookies(req).vjemma_session || '').trim();
    await Promise.all([revokeSessionToken(bearer), revokeSessionToken(cookieTok)]);
    res.append('Set-Cookie', buildCookieString(req, 'vjemma_session', '', 0));
    sendJson(req, res, { ok: true });
  });
  router.get('/customer/login', (req: ExpressRequest, res: ExpressResponse) => {
    sendJson(req, res, { ok: true, endpoint: '/api/customer/login', ready: true });
  });
  router.get('/customer-login', (req: ExpressRequest, res: ExpressResponse) => {
    sendJson(req, res, { ok: true, endpoint: '/api/customer-login', ready: true });
  });
  router.get('/auth/login', (req: ExpressRequest, res: ExpressResponse) => {
    sendJson(req, res, { ok: true, endpoint: '/api/auth/login', ready: true });
  });
  router.get('/signup', (req: ExpressRequest, res: ExpressResponse) => {
    sendJson(req, res, { ok: true, endpoint: '/api/signup', ready: true });
  });

  router.get('/movies', async (req: ExpressRequest, res: ExpressResponse) => {
    try {
      const limitParam = Number(req.query.limit || 20);
      const offsetParam = Number(req.query.offset || 0);
      const limit =
        Number.isFinite(limitParam) && limitParam > 0 ? Math.min(100, Math.floor(limitParam)) : 20;
      const offset = Number.isFinite(offsetParam) && offsetParam >= 0 ? Math.floor(offsetParam) : 0;

      const { movies } = await loadMoviesList(true);
      const sliced = movies.slice(offset, offset + limit);
      sendJson(req, res, {
        ok: true,
        movies: sliced,
        items: sliced,
        pagination: {
          limit,
          offset,
          total: movies.length,
          hasMore: offset + sliced.length < movies.length,
          nextOffset: offset + sliced.length,
        },
      });
    } catch {
      const fallback = SEED_MOVIES.map((m) => normalizeMovieItem({ ...m })).filter(Boolean);
      sendJson(req, res, {
        ok: true,
        movies: fallback,
        items: fallback,
        pagination: {
          limit: 20,
          offset: 0,
          total: fallback.length,
          hasMore: false,
          nextOffset: fallback.length,
        },
      });
    }
  });

  router.post('/movies', async (req: ExpressRequest, res: ExpressResponse) => {
    try {
      const auth = await verifyAdminToken(req);
      if (!auth.ok) {
        sendJson(req, res, { ok: false, error: 'Admin authentication required.' }, 401);
        return;
      }
      const body = (req.body || {}) as {
        movie?: Record<string, unknown>;
        movies?: Record<string, unknown>[];
      } & Record<string, unknown>;

      const incomingList = Array.isArray(body.movies)
        ? body.movies
        : body.movie && typeof body.movie === 'object'
          ? [body.movie]
          : body.id && body.title
            ? [body]
            : [];

      if (incomingList.length === 0) {
        sendJson(req, res, { ok: false, error: 'Movie payload is required.' }, 400);
        return;
      }

      const { movies, deletedIds } = await loadMoviesList(true);
      const map = new Map<string, Record<string, unknown>>(
        movies.map((m) => [String(m.id), m])
      );
      const deletedSet = new Set(deletedIds);
      const addedTitles: { id: string; title: string }[] = [];

      for (const raw of incomingList) {
        const clean = normalizeMovieItem(raw);
        if (!clean) continue;
        const cleanId = String(clean.id);
        if (!map.has(cleanId)) {
          addedTitles.push({ id: cleanId, title: String(clean.title || 'New Movie') });
        }
        map.set(cleanId, clean);
        deletedSet.delete(cleanId);
      }

      const nextMovies = Array.from(map.values()).sort(
        (a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0)
      );
      const moviesSaved = await saveMoviesList(nextMovies, Array.from(deletedSet));
      if (!moviesSaved) {
        sendJson(
          req,
          res,
          { ok: false, error: 'Failed to save movies directly to Cloudflare R2. Please retry.' },
          500
        );
        return;
      }
      for (const item of addedTitles) {
        await pushNotificationEntry({
          type: 'new_release',
          title: 'New Release',
          message: `🔥 NEW: ${item.title} is now on VJ Emma`,
          movieId: item.id,
        });
      }
      const ver = await bumpAppVersion();
      sendJson(req, res, { ok: true, movies: nextMovies, version: ver.version, updatedAt: ver.updatedAt });
    } catch (err) {
      sendJson(
        req,
        res,
        { ok: false, error: err instanceof Error ? err.message : 'Could not save movies.' },
        400
      );
    }
  });

  router.delete('/movies/:id', async (req: ExpressRequest, res: ExpressResponse) => {
    try {
      const auth = await verifyAdminToken(req);
      if (!auth.ok) {
        sendJson(req, res, { ok: false, error: 'Admin authentication required.' }, 401);
        return;
      }
      const delId = String(req.params.id || '').trim();
      if (!delId) {
        sendJson(req, res, { ok: false, error: 'Missing movie id.' }, 400);
        return;
      }
      const { movies, deletedIds } = await loadMoviesList(true);
      const nextMovies = movies.filter((m) => String(m.id) !== delId);
      const nextDeleted = Array.from(new Set([...deletedIds, delId]));
      const deletedSaved = await saveMoviesList(nextMovies, nextDeleted);
      if (!deletedSaved) {
        sendJson(
          req,
          res,
          { ok: false, error: 'Failed to delete movie directly from Cloudflare R2.' },
          500
        );
        return;
      }
      const ver = await bumpAppVersion();
      sendJson(req, res, { ok: true, version: ver.version, updatedAt: ver.updatedAt });
    } catch (err) {
      sendJson(
        req,
        res,
        { ok: false, error: err instanceof Error ? err.message : 'Could not delete movie.' },
        400
      );
    }
  });

  router.get('/payment-requests', async (req: ExpressRequest, res: ExpressResponse) => {
    try {
      const adminAuth = await verifyAdminToken(req);
      const userAuth = adminAuth.ok ? null : await verifyAnyUserToken(req);
      const reqLimit = Math.max(1, Math.min(100, Number(req.query.limit || 50) || 50));
      const reqOffset = Math.max(0, Number(req.query.offset || 0) || 0);

      if (!adminAuth.ok && (!userAuth || !userAuth.ok)) {
        sendJson(
          req,
          res,
          { ok: false, error: 'Authentication required to view payment requests.' },
          401
        );
        return;
      }

      let rows = await loadPaymentsList(true);
      if (!adminAuth.ok && userAuth) {
        const authEmail = String(userAuth.email || '').trim().toLowerCase();
        const authPhone = String(userAuth.phone || '').trim();
        const authPhoneKey = normalizePhoneKey(authPhone);
        const matchesUser = (r: PaymentRow) => {
          const emailMatch = Boolean(authEmail && r.email.toLowerCase() === authEmail);
          if (emailMatch) return true;
          return Boolean(
            r.email.endsWith('@vjemma.site') &&
              ((authPhone && r.client_phone === authPhone) ||
                (authPhoneKey && normalizePhoneKey(r.client_phone) === authPhoneKey))
          );
        };
        const latestPendingGsp = rows.find(
          (r) =>
            matchesUser(r) &&
            r.status === 'pending' &&
            (r.method === 'gosentepay' || Boolean(r.gosentePayRef))
        );
        if (latestPendingGsp) {
          await settleGosentePayTransaction(latestPendingGsp.gosentePayRef || latestPendingGsp.id).catch(
            () => undefined
          );
          rows = await loadPaymentsList(true);
        }
        const latestPendingIp = rows.find(
          (r) =>
            matchesUser(r) &&
            r.status === 'pending' &&
            (r.method === 'instapay' || Boolean(r.instaPayRef))
        );
        if (latestPendingIp) {
          await settleInstaPayTransaction(latestPendingIp.instaPayRef || latestPendingIp.id).catch(
            () => undefined
          );
          rows = await loadPaymentsList(true);
        }
        rows = rows.filter(matchesUser);
      }

      rows.sort((a, b) => {
        const ta = Date.parse(a.created_at);
        const tb = Date.parse(b.created_at);
        return (Number.isFinite(tb) ? tb : 0) - (Number.isFinite(ta) ? ta : 0);
      });

      const sliced = (adminAuth.ok ? rows.slice(reqOffset, reqOffset + reqLimit) : rows.slice(0, 20)).map(
        stripPublicPaymentFields
      );
      sendJson(req, res, { ok: true, rows: sliced });
    } catch (err) {
      sendJson(
        req,
        res,
        { ok: false, error: err instanceof Error ? err.message : 'Failed to load payment requests.' },
        400
      );
    }
  });

  router.post('/payment-requests', async (req: ExpressRequest, res: ExpressResponse) => {
    try {
      const auth = await verifyAdminToken(req);
      if (!auth.ok) {
        sendJson(
          req,
          res,
          {
            ok: false,
            error:
              'Direct payment self-submission is disabled. Use GosentePay or IntesaPay checkout, or contact Admin for manual activation.',
          },
          401
        );
        return;
      }

      const body = (req.body || {}) as Record<string, unknown>;
      const clientNameRaw = String(body.client_name ?? body.name ?? '').trim();
      const clientPhone = String(body.client_phone ?? body.phone ?? '').trim();
      const email = String(body.email ?? '').trim();
      const plan = String(body.plan ?? '').trim();
      const amount = Number(body.amount ?? 0);
      const days = Math.max(1, Number(body.days || inferDaysFromPlan(plan || 'Subscription')));
      const rawMethod = String(body.method ?? body.paymentMethod ?? 'manual').trim();

      if (!clientPhone) {
        sendJson(req, res, { ok: false, error: 'Phone number is required.' }, 400);
        return;
      }
      if (!plan) {
        sendJson(req, res, { ok: false, error: 'Subscription plan is required.' }, 400);
        return;
      }
      if (!Number.isFinite(amount) || amount < 0) {
        sendJson(req, res, { ok: false, error: 'Amount must be a valid number.' }, 400);
        return;
      }

      const requestedStatus = String(body.status || 'approved').trim().toLowerCase();
      const finalStatus: 'pending' | 'approved' | 'blocked' =
        requestedStatus === 'pending'
          ? 'pending'
          : requestedStatus === 'blocked'
            ? 'blocked'
            : 'approved';
      const finalExpiry =
        finalStatus === 'approved'
          ? Math.max(Date.now() + days * 86400000, Number(body.expiry || 0))
          : 0;
      const finalMethod = rawMethod || 'manual';
      const nowIso = new Date().toISOString();

      const existingRows = await loadPaymentsList(true);
      const shortRef = generateShortPaymentRef(existingRows);
      const row: PaymentRow = {
        id: crypto.randomUUID(),
        ref: shortRef,
        client_name: clientNameRaw || null,
        name: clientNameRaw || null,
        client_phone: clientPhone,
        phone: clientPhone,
        email: email || `${clientPhone.replace(/[^a-zA-Z0-9]/g, '') || 'client'}@vjemma.site`,
        plan,
        amount,
        days,
        method: finalMethod,
        payment_method: finalMethod,
        status: finalStatus,
        expiry: finalExpiry,
        created_at: nowIso,
      };

      const paymentSaved = await savePaymentsList([row, ...existingRows]);
      if (!paymentSaved) {
        sendJson(
          req,
          res,
          { ok: false, error: 'Failed to save payment request directly to Cloudflare R2.' },
          500
        );
        return;
      }
      await bumpAppVersion();

      sendJson(req, res, { ok: true, ref: shortRef, row: stripPublicPaymentFields(row) }, 201);
    } catch (err) {
      sendJson(
        req,
        res,
        { ok: false, error: err instanceof Error ? err.message : 'Failed to save payment request.' },
        400
      );
    }
  });

  router.get('/payment-requests/status', async (req: ExpressRequest, res: ExpressResponse) => {
    try {
      const qPhone = String(req.query.phone || '').trim();
      const qRef = String(req.query.ref || req.query.id || '').trim();
      const qPhoneKey = normalizePhoneKey(qPhone);
      const qRefKey = normalizeRefKey(qRef);

      if (!qPhone || qPhoneKey.length < 7) {
        sendJson(req, res, { ok: false, error: 'Enter your valid phone number.' }, 400);
        return;
      }
      if (!qRef || qRefKey.length < 4) {
        sendJson(req, res, { ok: false, error: 'Enter your full payment Ref code.' }, 400);
        return;
      }

      const rows = await loadPaymentsList(true);
      rows.sort((a, b) => {
        const ta = Date.parse(a.created_at);
        const tb = Date.parse(b.created_at);
        return (Number.isFinite(tb) ? tb : 0) - (Number.isFinite(ta) ? ta : 0);
      });

      const match = rows.find((r) => {
        const phoneMatched =
          r.client_phone.trim() === qPhone ||
          (qPhoneKey && normalizePhoneKey(r.client_phone) === qPhoneKey);
        if (!phoneMatched) return false;

        const rowRefKey = normalizeRefKey(r.ref || '');
        const rowIdLower = r.id.toLowerCase();
        const refLower = qRef.toLowerCase();
        return (rowRefKey && rowRefKey === qRefKey) || rowIdLower === refLower;
      });

      if (!match) {
        sendJson(req, res, {
          ok: true,
          found: false,
          error: 'No payment found for that Phone Number and Ref.',
        });
        return;
      }

      let resolvedMatch: PaymentRow = match;
      if (
        match.status === 'pending' &&
        (match.method === 'gosentepay' || Boolean(match.gosentePayRef))
      ) {
        const settled = await settleGosentePayTransaction(match.gosentePayRef || match.id).catch(
          () => ({
            ok: false,
            approved: false,
            failed: false,
            row: undefined as PaymentRow | undefined,
            message: '',
          })
        );
        if (settled.approved && settled.row) {
          resolvedMatch = settled.row;
        } else if (settled.failed) {
          sendJson(req, res, {
            ok: true,
            found: true,
            status: 'failed',
            error:
              settled.message ||
              'Your GosentePay transaction was cancelled or failed on your phone. Please try again.',
          });
          return;
        }
      } else if (
        match.status === 'pending' &&
        (match.method === 'instapay' || Boolean(match.instaPayRef))
      ) {
        const settled = await settleInstaPayTransaction(match.instaPayRef || match.id).catch(
          () => ({
            ok: false,
            approved: false,
            failed: false,
            row: undefined as PaymentRow | undefined,
            message: '',
          })
        );
        if (settled.approved && settled.row) {
          resolvedMatch = settled.row;
        } else if (settled.failed) {
          sendJson(req, res, {
            ok: true,
            found: true,
            status: 'failed',
            error:
              settled.message ||
              'Your IntesaPay transaction was cancelled or failed on your phone. Please try again.',
          });
          return;
        }
      }

      const now = Date.now();
      if (resolvedMatch.status === 'blocked') {
        sendJson(req, res, {
          ok: true,
          found: true,
          status: 'blocked',
          payment: stripPublicPaymentFields(resolvedMatch),
        });
        return;
      }

      if (resolvedMatch.status === 'approved') {
        const isExpired = resolvedMatch.expiry <= 0 || resolvedMatch.expiry <= now;
        if (isExpired) {
          sendJson(req, res, {
            ok: true,
            found: true,
            status: 'expired',
            payment: stripPublicPaymentFields(resolvedMatch),
          });
          return;
        }

        const effectiveExpiry = resolvedMatch.expiry;
        const effectiveEmail =
          resolvedMatch.email ||
          `${resolvedMatch.client_phone.replace(/[^a-zA-Z0-9]/g, '') || 'client'}@vjemma.site`;
        const token = await issueCustomerToken({
          id: resolvedMatch.id,
          email: effectiveEmail,
          phone: resolvedMatch.client_phone,
        });
        res.append('Set-Cookie', buildCookieString(req, 'vjemma_session', token, 7 * 86400));

        sendJson(req, res, {
          ok: true,
          found: true,
          status: 'approved',
          token,
          user: {
            id: resolvedMatch.id,
            name: resolvedMatch.client_name || undefined,
            phone: resolvedMatch.client_phone,
            email: effectiveEmail,
            role: 'customer',
            subscribed: true,
            plan: resolvedMatch.plan,
            status: 'approved',
            expiry: effectiveExpiry,
          },
          payment: stripPublicPaymentFields({ ...resolvedMatch, expiry: effectiveExpiry }),
        });
        return;
      }

      sendJson(req, res, {
        ok: true,
        found: true,
        status: 'pending',
        payment: stripPublicPaymentFields(resolvedMatch),
      });
    } catch (err) {
      sendJson(
        req,
        res,
        { ok: false, error: err instanceof Error ? err.message : 'Failed to check payment status.' },
        400
      );
    }
  });

  router.patch('/payment-requests/:id', async (req: ExpressRequest, res: ExpressResponse) => {
    try {
      const auth = await verifyAdminToken(req);
      if (!auth.ok) {
        sendJson(
          req,
          res,
          { ok: false, error: 'Admin login required to modify payment requests.' },
          401
        );
        return;
      }

      const rawId = String(req.params.id || '').trim();
      if (!rawId) {
        sendJson(req, res, { ok: false, error: 'Missing payment request id.' }, 400);
        return;
      }

      const rows = await loadPaymentsList(true);
      const idx = rows.findIndex((r) => String(r.id) === rawId);
      if (idx === -1) {
        sendJson(req, res, { ok: false, error: 'Payment request not found.' }, 404);
        return;
      }

      const body = (req.body || {}) as Record<string, unknown>;
      const updated: PaymentRow = { ...rows[idx] };

      if (body.status !== undefined) {
        updated.status =
          body.status === 'approved' || body.status === 'blocked' ? body.status : 'pending';
      }
      if (body.plan !== undefined) {
        updated.plan = String(body.plan);
      }
      if (body.amount !== undefined) {
        updated.amount = Number(body.amount || 0);
      }
      if (body.days !== undefined) {
        updated.days = Math.max(1, Number(body.days || 1));
      }
      if (body.expiry !== undefined) {
        updated.expiry = Number(body.expiry || 0);
      }
      if (body.method !== undefined) {
        updated.method = String(body.method);
        updated.payment_method = String(body.method);
      }

      rows[idx] = updated;
      const paymentUpdated = await savePaymentsList(rows);
      if (!paymentUpdated) {
        sendJson(
          req,
          res,
          { ok: false, error: 'Failed to save payment update directly to Cloudflare R2.' },
          500
        );
        return;
      }
      await bumpAppVersion();
      sendJson(req, res, { ok: true, row: stripPublicPaymentFields(updated) });
    } catch (err) {
      sendJson(
        req,
        res,
        { ok: false, error: err instanceof Error ? err.message : 'Failed to update payment request.' },
        400
      );
    }
  });

  router.delete('/payment-requests/:id', async (req: ExpressRequest, res: ExpressResponse) => {
    try {
      const auth = await verifyAdminToken(req);
      if (!auth.ok) {
        sendJson(
          req,
          res,
          { ok: false, error: 'Admin login required to delete payment requests.' },
          401
        );
        return;
      }

      const rawId = String(req.params.id || '').trim();
      if (!rawId) {
        sendJson(req, res, { ok: false, error: 'Missing payment request id.' }, 400);
        return;
      }
      const rows = await loadPaymentsList(true);
      const nextRows = rows.filter((r) => String(r.id) !== rawId);
      const paymentDeleted = await savePaymentsList(nextRows);
      if (!paymentDeleted) {
        sendJson(
          req,
          res,
          { ok: false, error: 'Failed to delete payment directly from Cloudflare R2.' },
          500
        );
        return;
      }
      await bumpAppVersion();
      sendJson(req, res, { ok: true });
    } catch (err) {
      sendJson(
        req,
        res,
        { ok: false, error: err instanceof Error ? err.message : 'Failed to delete payment request.' },
        400
      );
    }
  });

  const handleSeed = async (req: ExpressRequest, res: ExpressResponse) => {
    try {
      const catalog = await loadCatalogAll(true);
      sendJson(req, res, {
        ok: true,
        moviesCount: catalog.movies.length,
        seasonsCount: catalog.seasons.length,
        episodesCount: catalog.episodes.length,
        bannersCount: catalog.banners.length,
      });
    } catch (err) {
      sendJson(
        req,
        res,
        { ok: false, error: err instanceof Error ? err.message : 'Failed to check catalog.' },
        400
      );
    }
  };

  router.get('/seed', handleSeed);
  router.post('/seed', handleSeed);

  router.get('/catalog', async (req: ExpressRequest, res: ExpressResponse) => {
    try {
      const limitParam = Number(req.query.limit || 20);
      const offsetParam = Number(req.query.offset || 0);
      const limit =
        Number.isFinite(limitParam) && limitParam > 0 ? Math.min(50, Math.floor(limitParam)) : 20;
      const offset = Number.isFinite(offsetParam) && offsetParam >= 0 ? Math.floor(offsetParam) : 0;
      const includeMeta = req.query.includeMeta !== '0' && offset === 0;

      const [catalog, ver, requestsDoc, notifDoc, statsDoc] = await Promise.all([
        loadCatalogAll(true),
        getAppVersion(true),
        includeMeta
          ? loadRequestsDoc(false).catch(() => ({ requests: [] }))
          : Promise.resolve({ requests: [] }),
        includeMeta
          ? loadNotificationsDoc(false).catch(() => ({ notifications: [], comingSoonAlerts: {} }))
          : Promise.resolve({ notifications: [], comingSoonAlerts: {} }),
        includeMeta
          ? loadStatsDoc(false).catch(() => ({
              dailyDownloads: {},
              totalDownloads: {},
              userActivity: {},
            }))
          : Promise.resolve({ dailyDownloads: {}, totalDownloads: {}, userActivity: {} }),
      ]);
      const sliced = catalog.movies.slice(offset, offset + limit);
      const resolvedSettings = catalog.settings || { ...SEED_SETTINGS };
      const { categories, genres } = buildCategoriesAndGenresFromSettings(resolvedSettings);
      const highlights = includeMeta ? buildHighlightsFromStats(statsDoc) : null;

      sendJson(req, res, {
        ok: true,
        version: ver.version,
        updatedAt: ver.updatedAt,
        buildId: getServerBuildId(),
        movies: sliced,
        pagination: {
          limit,
          offset,
          total: catalog.movies.length,
          hasMore: offset + sliced.length < catalog.movies.length,
          nextOffset: offset + sliced.length,
        },
        ...(includeMeta
          ? {
              seasons: catalog.seasons,
              episodes: catalog.episodes,
              settings: resolvedSettings,
              banners: catalog.banners,
              liveTvChannels: catalog.liveTvChannels,
              likes: catalog.likes,
              comments: catalog.comments,
              categories,
              genres,
              requests: requestsDoc.requests,
              notifications: notifDoc.notifications,
              trendingTodayIds: highlights?.trendingTodayIds || [],
              downloadCounts: highlights?.downloadCounts || {},
              topFans: highlights?.topFans || [],
            }
          : {}),
      });
    } catch {
      const fallback = SEED_MOVIES.map((m) => normalizeMovieItem({ ...m })).filter(Boolean);
      const { categories, genres } = buildCategoriesAndGenresFromSettings({ ...SEED_SETTINGS });
      sendJson(req, res, {
        ok: true,
        version: cachedAppVersion.version,
        updatedAt: cachedAppVersion.updatedAt,
        movies: fallback,
        pagination: {
          limit: 20,
          offset: 0,
          total: fallback.length,
          hasMore: false,
          nextOffset: fallback.length,
        },
        seasons: SEED_SERIES.seasons,
        episodes: SEED_SERIES.episodes,
        settings: SEED_SETTINGS,
        banners: SEED_MEDIA.banners,
        liveTvChannels: [],
        likes: SEED_SOCIAL.likes,
        comments: SEED_SOCIAL.comments,
        categories,
        genres,
      });
    }
  });

  router.post('/catalog/sync', async (req: ExpressRequest, res: ExpressResponse) => {
    try {
      const body = (req.body || {}) as {
        changedMovies?: Record<string, unknown>[];
        deletedMovieIds?: string[];
        changedSeasons?: Record<string, unknown>[];
        deletedSeasonIds?: string[];
        changedEpisodes?: Record<string, unknown>[];
        deletedEpisodeIds?: string[];
        seasons?: Record<string, unknown>[];
        episodes?: Record<string, unknown>[];
        settingsPatch?: Record<string, unknown>;
        banners?: unknown[];
        liveTvChannels?: unknown[];
        likesPatch?: Record<string, unknown>;
        commentsPatch?: Record<string, unknown>;
      };

      const hasSeriesDelta =
        (Array.isArray(body.changedSeasons) && body.changedSeasons.length > 0) ||
        (Array.isArray(body.deletedSeasonIds) && body.deletedSeasonIds.length > 0) ||
        (Array.isArray(body.changedEpisodes) && body.changedEpisodes.length > 0) ||
        (Array.isArray(body.deletedEpisodeIds) && body.deletedEpisodeIds.length > 0) ||
        Array.isArray(body.seasons) ||
        Array.isArray(body.episodes);

      const hasAdminMutations =
        (Array.isArray(body.changedMovies) && body.changedMovies.length > 0) ||
        (Array.isArray(body.deletedMovieIds) && body.deletedMovieIds.length > 0) ||
        hasSeriesDelta ||
        (body.settingsPatch && Object.keys(body.settingsPatch).length > 0) ||
        Array.isArray(body.banners) ||
        Array.isArray(body.liveTvChannels);

      if (hasAdminMutations) {
        const auth = await verifyAdminToken(req);
        if (!auth.ok) {
          sendJson(
            req,
            res,
            { ok: false, error: 'Admin authentication required to save catalog or settings.' },
            401
          );
          return;
        }
      }

      const addedNewNotifications: { title: string; movieId: string }[] = [];

      if (
        (Array.isArray(body.changedMovies) && body.changedMovies.length > 0) ||
        (Array.isArray(body.deletedMovieIds) && body.deletedMovieIds.length > 0)
      ) {
        const current = await loadMoviesList(true);
        const movieMap = new Map<string, Record<string, unknown>>(
          current.movies.map((m) => [String(m.id), m])
        );
        const deletedSet = new Set(current.deletedIds);

        if (Array.isArray(body.changedMovies)) {
          for (const raw of body.changedMovies) {
            const clean = normalizeMovieItem(raw);
            if (!clean) continue;
            const cleanId = String(clean.id);
            const prevMovie = movieMap.get(cleanId);
            if (!prevMovie) {
              addedNewNotifications.push({
                movieId: cleanId,
                title: String(clean.title || 'New Movie'),
              });
            } else {
              const prevCats = parseTagsServer(prevMovie.categories, prevMovie.category).map((x) =>
                x.toLowerCase()
              );
              const nextCats = parseTagsServer(clean.categories, clean.category).map((x) =>
                x.toLowerCase()
              );
              const hadComingSoon = prevCats.some((c) => c.includes('coming soon'));
              const stillComingSoon = nextCats.some((c) => c.includes('coming soon'));
              const nowHasVideo = Boolean(clean.video && !prevMovie.video);
              if ((hadComingSoon && !stillComingSoon) || nowHasVideo) {
                addedNewNotifications.push({
                  movieId: cleanId,
                  title: String(clean.title || 'New Release'),
                });
              }
            }
            movieMap.set(cleanId, clean);
            deletedSet.delete(cleanId);
          }
        }
        if (Array.isArray(body.deletedMovieIds)) {
          for (const delId of body.deletedMovieIds) {
            const cleanId = String(delId).trim();
            if (!cleanId) continue;
            movieMap.delete(cleanId);
            deletedSet.add(cleanId);
          }
        }

        const nextMovies = Array.from(movieMap.values()).sort(
          (a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0)
        );
        const moviesSaved = await saveMoviesList(nextMovies, Array.from(deletedSet));
        if (!moviesSaved) {
          sendJson(
            req,
            res,
            { ok: false, error: 'Failed to save movies directly to Cloudflare R2. Please retry.' },
            500
          );
          return;
        }
      }

      if (hasSeriesDelta) {
        const existing =
          (await readPublicDoc<{
            seasons?: Record<string, unknown>[];
            episodes?: Record<string, unknown>[];
            deletedSeasonIds?: string[];
            deletedEpisodeIds?: string[];
          }>(R2_KEYS.series, 'series_v1.json', true)) || {};

        const existingSeasons = Array.isArray(existing.seasons)
          ? existing.seasons
          : SEED_SERIES.seasons.map((s) => ({ ...s })) as Record<string, unknown>[];
        const existingEpisodes = Array.isArray(existing.episodes)
          ? existing.episodes
          : SEED_SERIES.episodes.map((e) => ({ ...e })) as Record<string, unknown>[];

        const seasonMap = new Map<string, Record<string, unknown>>(
          existingSeasons
            .filter((s) => s && typeof s === 'object' && String(s.id || '').trim())
            .map((s) => [String(s.id).trim(), s])
        );
        const episodeMap = new Map<string, Record<string, unknown>>(
          existingEpisodes
            .filter((ep) => ep && typeof ep === 'object' && String(ep.id || '').trim())
            .map((ep) => [String(ep.id).trim(), ep])
        );
        const deletedSeasonsSet = new Set(
          Array.isArray(existing.deletedSeasonIds)
            ? existing.deletedSeasonIds.map((x) => String(x).trim()).filter(Boolean)
            : []
        );
        const deletedEpisodesSet = new Set(
          Array.isArray(existing.deletedEpisodeIds)
            ? existing.deletedEpisodeIds.map((x) => String(x).trim()).filter(Boolean)
            : []
        );

        const usedExplicitDelta =
          Array.isArray(body.changedSeasons) ||
          Array.isArray(body.deletedSeasonIds) ||
          Array.isArray(body.changedEpisodes) ||
          Array.isArray(body.deletedEpisodeIds);

        if (usedExplicitDelta) {
          if (Array.isArray(body.changedSeasons)) {
            for (const rawSeason of body.changedSeasons) {
              if (!rawSeason || typeof rawSeason !== 'object') continue;
              const sId = String(rawSeason.id || '').trim();
              if (!sId) continue;
              if (!seasonMap.has(sId)) {
                const sTitle = String(rawSeason.seriesTitle || 'New Series');
                const sNum = String(rawSeason.seasonNumber || '1');
                addedNewNotifications.push({
                  movieId: sId,
                  title: `${sTitle} Season ${sNum}`,
                });
              }
              const posterClean = sanitizeAssetUrlServer(rawSeason.poster);
              seasonMap.set(sId, {
                ...rawSeason,
                id: sId,
                poster: posterClean || String(rawSeason.poster || ''),
              });
              deletedSeasonsSet.delete(sId);
            }
          }
          if (Array.isArray(body.deletedSeasonIds)) {
            for (const rawDelId of body.deletedSeasonIds) {
              const delId = String(rawDelId).trim();
              if (!delId) continue;
              seasonMap.delete(delId);
              deletedSeasonsSet.add(delId);
              for (const [epId, ep] of Array.from(episodeMap.entries())) {
                if (String(ep.seasonId || '').trim() === delId) {
                  episodeMap.delete(epId);
                  deletedEpisodesSet.add(epId);
                }
              }
            }
          }
          if (Array.isArray(body.changedEpisodes)) {
            for (const rawEp of body.changedEpisodes) {
              if (!rawEp || typeof rawEp !== 'object') continue;
              const epId = String(rawEp.id || '').trim();
              if (!epId) continue;
              const videoClean = sanitizeAssetUrlServer(rawEp.video);
              const dsVideoClean = sanitizeAssetUrlServer(
                rawEp.dataSaverVideo || rawEp.dataSaverVideoUrl
              );
              episodeMap.set(epId, {
                ...rawEp,
                id: epId,
                video: videoClean || String(rawEp.video || ''),
                ...(dsVideoClean ? { dataSaverVideo: dsVideoClean } : {}),
              });
              deletedEpisodesSet.delete(epId);
            }
          }
          if (Array.isArray(body.deletedEpisodeIds)) {
            for (const rawDelId of body.deletedEpisodeIds) {
              const delId = String(rawDelId).trim();
              if (!delId) continue;
              episodeMap.delete(delId);
              deletedEpisodesSet.add(delId);
            }
          }
        } else {
          // Legacy full-array callers: merge incoming items safely rather than deleting unseen items
          if (Array.isArray(body.seasons)) {
            for (const rawSeason of body.seasons) {
              if (!rawSeason || typeof rawSeason !== 'object') continue;
              const sId = String(rawSeason.id || '').trim();
              if (!sId) continue;
              seasonMap.set(sId, rawSeason);
              deletedSeasonsSet.delete(sId);
            }
          }
          if (Array.isArray(body.episodes)) {
            for (const rawEp of body.episodes) {
              if (!rawEp || typeof rawEp !== 'object') continue;
              const epId = String(rawEp.id || '').trim();
              if (!epId) continue;
              episodeMap.set(epId, rawEp);
              deletedEpisodesSet.delete(epId);
            }
          }
        }

        const seriesSaved = await writePublicDoc(R2_KEYS.series, 'series_v1.json', {
          version: 1,
          updatedAt: Date.now(),
          deletedSeasonIds: Array.from(deletedSeasonsSet),
          deletedEpisodeIds: Array.from(deletedEpisodesSet),
          seasons: Array.from(seasonMap.values()),
          episodes: Array.from(episodeMap.values()),
        });
        if (!seriesSaved) {
          sendJson(
            req,
            res,
            { ok: false, error: 'Failed to save series & episodes directly to Cloudflare R2.' },
            500
          );
          return;
        }
      }

      if (body.settingsPatch && typeof body.settingsPatch === 'object') {
        const existingSettingsDoc =
          (await readPublicDoc<{ settings?: Record<string, unknown> }>(
            R2_KEYS.settings,
            'settings_v1.json',
            true
          )) || {};
        const prevSettings =
          existingSettingsDoc.settings && typeof existingSettingsDoc.settings === 'object'
            ? existingSettingsDoc.settings
            : { ...SEED_SETTINGS };
        const nextSettings = {
          ...prevSettings,
          ...body.settingsPatch,
        };
        const settingsSaved = await writePublicDoc(R2_KEYS.settings, 'settings_v1.json', {
          version: 1,
          updatedAt: Date.now(),
          settings: nextSettings,
        });
        if (!settingsSaved) {
          sendJson(
            req,
            res,
            { ok: false, error: 'Failed to save settings directly to Cloudflare R2.' },
            500
          );
          return;
        }
      }

      if (Array.isArray(body.banners) || Array.isArray(body.liveTvChannels)) {
        const existingMedia =
          (await readPublicDoc<{ banners?: unknown[]; liveTvChannels?: unknown[] }>(
            R2_KEYS.media,
            'media_v1.json',
            true
          )) || {};
        const mediaSaved = await writePublicDoc(R2_KEYS.media, 'media_v1.json', {
          version: 1,
          updatedAt: Date.now(),
          banners: Array.isArray(body.banners) ? body.banners : existingMedia.banners || [],
          liveTvChannels: Array.isArray(body.liveTvChannels)
            ? body.liveTvChannels
            : existingMedia.liveTvChannels || [],
        });
        if (!mediaSaved) {
          sendJson(
            req,
            res,
            { ok: false, error: 'Failed to save banners/Live TV directly to Cloudflare R2.' },
            500
          );
          return;
        }
      }

      if (body.likesPatch || body.commentsPatch) {
        const existingSocial =
          (await readPublicDoc<{
            likes?: Record<string, unknown>;
            comments?: Record<string, unknown>;
          }>(R2_KEYS.social, 'social_v1.json', true)) || {};
        const socialSaved = await writePublicDoc(R2_KEYS.social, 'social_v1.json', {
          version: 1,
          updatedAt: Date.now(),
          likes: { ...(existingSocial.likes || {}), ...(body.likesPatch || {}) },
          comments: { ...(existingSocial.comments || {}), ...(body.commentsPatch || {}) },
        });
        if (!socialSaved) {
          sendJson(
            req,
            res,
            { ok: false, error: 'Failed to save likes/comments directly to Cloudflare R2.' },
            500
          );
          return;
        }
      }

      for (const notif of addedNewNotifications) {
        await pushNotificationEntry({
          type: 'new_release',
          title: 'New Release',
          message: `🔥 NEW: ${notif.title} is now on VJ Emma`,
          movieId: notif.movieId,
        });
      }

      const didMutate =
        hasAdminMutations || Boolean(body.likesPatch || body.commentsPatch);
      const ver = didMutate ? await bumpAppVersion() : await getAppVersion(false);
      sendJson(req, res, { ok: true, version: ver.version, updatedAt: ver.updatedAt });
    } catch (err) {
      sendJson(
        req,
        res,
        { ok: false, error: err instanceof Error ? err.message : 'Failed to save catalog changes.' },
        400
      );
    }
  });

  // =========================================================================
  // PRESIGNED 10-MINUTE ATTACHMENT DOWNLOAD URL (NO PLAYER, NO BUFFERING)
  // =========================================================================
  router.get('/download-url', async (req: ExpressRequest, res: ExpressResponse) => {
    try {
      const rawKey = String(req.query.key || '').trim();
      const rawUrl = String(req.query.url || '').trim();
      const rawFilename = String(req.query.filename || '').trim();
      const rawItemId = String(req.query.itemId || '').trim();

      // Identify catalog item to enforce VVIP / FREE access accurately
      const catalog = await loadCatalogAll(false).catch(() => null);
      let matchedCatalogItem: Record<string, unknown> | null = null;
      if (catalog) {
        if (rawItemId) {
          matchedCatalogItem =
            catalog.movies.find((m) => String(m.id) === rawItemId) ||
            (catalog.seasons.find(
              (s) => s && typeof s === 'object' && String((s as Record<string, unknown>).id) === rawItemId
            ) as Record<string, unknown> | undefined) ||
            null;
        }
        if (!matchedCatalogItem && rawUrl) {
          matchedCatalogItem =
            catalog.movies.find((m) =>
              ['video', 'videoUrl', 'dataSaverVideo', 'dataSaverVideoUrl'].some(
                (k) => String(m[k] || '').trim() === rawUrl
              )
            ) || null;
          if (!matchedCatalogItem) {
            const matchedEp = catalog.episodes.find((ep) => {
              if (!ep || typeof ep !== 'object') return false;
              const rec = ep as Record<string, unknown>;
              return ['video', 'videoUrl', 'dataSaverVideo', 'dataSaverVideoUrl'].some(
                (k) => String(rec[k] || '').trim() === rawUrl
              );
            }) as Record<string, unknown> | undefined;
            if (matchedEp?.seasonId) {
              matchedCatalogItem =
                (catalog.seasons.find(
                  (s) =>
                    s &&
                    typeof s === 'object' &&
                    String((s as Record<string, unknown>).id) === String(matchedEp.seasonId)
                ) as Record<string, unknown> | undefined) || null;
            }
          }
        }
      }

      const isItemFree = itemHasFreeTag(matchedCatalogItem);
      const isItemVvip = itemHasVvipTag(matchedCatalogItem);

      const auth = await verifyAnyUserToken(req);
      if (!auth.ok && !isItemFree) {
        sendJson(req, res, { ok: false, error: 'Please sign in to download movies.' }, 401);
        return;
      }

      if (auth.ok && !auth.isAdmin) {
        const [users, allPayments] = await Promise.all([
          loadUsersList(false).catch(() => [] as StoredUser[]),
          loadPaymentsList(true).catch(() => [] as PaymentRow[]),
        ]);
        const cleanEmail = String(auth.email || '').trim().toLowerCase();
        const phoneKey = normalizePhoneKey(String(auth.phone || ''));
        const matchedUser =
          users.find(
            (u) =>
              u.role === 'customer' &&
              ((auth.sub && u.id === auth.sub) ||
                (cleanEmail && u.email.toLowerCase() === cleanEmail))
          ) || null;

        if (matchedUser?.status === 'blocked') {
          sendJson(req, res, { ok: false, error: 'Your account has been blocked by Admin.' }, 403);
          return;
        }

        const prRows = allPayments.filter(
          (r) =>
            (cleanEmail && r.email && r.email.toLowerCase() === cleanEmail) ||
            (r.client_phone &&
              ((auth.phone && r.client_phone === auth.phone) ||
                (phoneKey && normalizePhoneKey(r.client_phone) === phoneKey)))
        );
        if (prRows.some((r) => r.status === 'blocked')) {
          sendJson(req, res, { ok: false, error: 'Your account has been blocked by Admin.' }, 403);
          return;
        }
        const now = Date.now();
        const activePr = prRows.find((r) => r.status === 'approved' && r.expiry > now);
        if (!isItemFree && !activePr) {
          sendJson(
            req,
            res,
            {
              ok: false,
              requiresVvip: false,
              error: 'Pay to Download: Please subscribe to any plan to unlock.',
            },
            403
          );
          return;
        }
      }

      const cfg = await readIntegrationsConfig(true);
      const r2Err = validateR2Config(cfg.r2);
      const extractedKey = extractR2KeyFromUrl(rawKey || rawUrl, cfg.r2.publicUrl);

      if (!extractedKey || extractedKey.includes('..')) {
        if (rawUrl && /^https?:\/\//i.test(rawUrl)) {
          const safeName = sanitizeDownloadFilename(rawFilename || 'vj-emma-video.mp4');
          const fallbackUrl = `/api/download?url=${encodeURIComponent(rawUrl)}&filename=${encodeURIComponent(safeName)}`;
          sendJson(req, res, {
            ok: true,
            downloadUrl: fallbackUrl,
            key: '',
            expiresIn: 600,
            direct: false,
          });
          return;
        }
        sendJson(req, res, { ok: false, error: 'Missing valid file key or URL.' }, 400);
        return;
      }

      if (!r2Err) {
        const downloadUrl = await createPresignedR2DownloadUrl(cfg.r2, {
          key: extractedKey,
          fileName: rawFilename || extractedKey.split('/').pop(),
          expiresSeconds: 600,
        });
        sendJson(req, res, {
          ok: true,
          downloadUrl,
          key: extractedKey,
          expiresIn: 600,
          direct: true,
        });
        return;
      }

      const targetUrl =
        rawUrl && /^https?:\/\//i.test(rawUrl)
          ? rawUrl
          : `${resolveR2WorkerUrl().replace(/\/+$/, '')}/file/${encodeURIComponent(extractedKey)}`;
      const safeName = sanitizeDownloadFilename(rawFilename || extractedKey.split('/').pop());
      const fallbackUrl = `/api/download?url=${encodeURIComponent(targetUrl)}&filename=${encodeURIComponent(safeName)}`;
      sendJson(req, res, {
        ok: true,
        downloadUrl: fallbackUrl,
        key: extractedKey,
        expiresIn: 600,
        direct: false,
      });
    } catch (err) {
      sendJson(
        req,
        res,
        { ok: false, error: err instanceof Error ? err.message : 'Could not prepare download link.' },
        400
      );
    }
  });

  router.get('/download', async (req: ExpressRequest, res: ExpressResponse) => {
    const rawTarget = String(req.query.url || '').trim();
    const rawFile = String(req.query.filename || '')
      .split(/[\\/]/)
      .pop()
      ?.trim()
      .replace(/[^a-zA-Z0-9._-]/g, '_')
      .replace(/_+/g, '_')
      .slice(0, 140);
    const safeName =
      !rawFile || rawFile === '.' || rawFile === '..'
        ? 'vj-emma-video.mp4'
        : /\.[a-z0-9]{2,5}$/i.test(rawFile)
          ? rawFile
          : `${rawFile}.mp4`;

    let parsedTarget: URL | null = null;
    try {
      const candidate = new URL(rawTarget);
      const host = candidate.hostname.trim().toLowerCase();
      const disallowed =
        !host ||
        host === 'localhost' ||
        host.endsWith('.localhost') ||
        host.endsWith('.local') ||
        host.endsWith('.internal') ||
        host.endsWith('.arpa') ||
        /^\d{1,3}(\.\d{1,3}){3}$/.test(host) ||
        host.includes(':');
      if (candidate.protocol === 'https:' && !candidate.username && !candidate.password && !disallowed) {
        parsedTarget = candidate;
      }
    } catch {
      parsedTarget = null;
    }

    if (!parsedTarget) {
      sendJson(req, res, { ok: false, error: 'Invalid video download URL.' }, 400);
      return;
    }

    const hostLower = parsedTarget.hostname.trim().toLowerCase();
    let customR2PublicHost = '';
    try {
      const cfg = await readIntegrationsConfig();
      if (cfg.r2.publicUrl) {
        customR2PublicHost = new URL(cfg.r2.publicUrl).hostname.trim().toLowerCase();
      }
    } catch {
      customR2PublicHost = '';
    }
    const trustedR2 =
      hostLower === 'vjemma-upload.piwantonny.workers.dev' ||
      hostLower.endsWith('.r2.dev') ||
      hostLower.endsWith('.r2.cloudflarestorage.com') ||
      Boolean(customR2PublicHost && hostLower === customR2PublicHost);

    if (!trustedR2) {
      const catalog = await loadCatalogAll();
      const targetStr = parsedTarget.toString();
      const inMovies = catalog.movies.some((m) =>
        ['video', 'videoUrl', 'downloadUrl', 'dataSaverVideo', 'dataSaverVideoUrl'].some(
          (k) => String(m[k] || '').trim() === targetStr
        )
      );
      const inEpisodes = catalog.episodes.some((ep) => {
        if (!ep || typeof ep !== 'object') return false;
        const rec = ep as Record<string, unknown>;
        return ['video', 'videoUrl', 'downloadUrl', 'dataSaverVideo', 'dataSaverVideoUrl'].some(
          (k) => String(rec[k] || '').trim() === targetStr
        );
      });
      if (!inMovies && !inEpisodes) {
        sendJson(req, res, { ok: false, error: 'Download URL not authorized.' }, 403);
        return;
      }
    }

    const isSafeHttpsRedirect = (candidateRaw: string): URL | null => {
      try {
        const candidate = new URL(candidateRaw);
        const host = candidate.hostname.trim().toLowerCase();
        const disallowed =
          !host ||
          host === 'localhost' ||
          host.endsWith('.localhost') ||
          host.endsWith('.local') ||
          host.endsWith('.internal') ||
          host.endsWith('.arpa') ||
          /^\d{1,3}(\.\d{1,3}){3}$/.test(host) ||
          host.includes(':');
        if (
          candidate.protocol === 'https:' &&
          !candidate.username &&
          !candidate.password &&
          !disallowed
        ) {
          return candidate;
        }
        return null;
      } catch {
        return null;
      }
    };

    const fetchSafeUpstream = async (
      startUrl: URL,
      rangeVal?: string
    ): Promise<globalThis.Response> => {
      let current = startUrl;
      for (let hop = 0; hop < 4; hop++) {
        const headers: Record<string, string> = rangeVal ? { Range: rangeVal } : {};
        const resp = await fetch(current.toString(), { headers, redirect: 'manual' });
        if (resp.status >= 300 && resp.status < 400) {
          const loc = resp.headers.get('location');
          if (!loc) return resp;
          const next = isSafeHttpsRedirect(new URL(loc, current.toString()).toString());
          if (!next) throw new Error('Blocked unsafe redirect target.');
          current = next;
          continue;
        }
        return resp;
      }
      throw new Error('Too many redirects while fetching video.');
    };

    try {
      const rangeHeader = typeof req.headers.range === 'string' ? req.headers.range : undefined;
      let upstream = await fetchSafeUpstream(parsedTarget, rangeHeader);

      const firstType = (upstream.headers.get('content-type') || '').toLowerCase();
      if (
        hostLower === 'vjemma-upload.piwantonny.workers.dev' &&
        !parsedTarget.pathname.startsWith('/file/') &&
        firstType.includes('application/json')
      ) {
        const cleanKey = decodeURIComponent(parsedTarget.pathname.replace(/^\/+/, ''));
        const retryUrl = isSafeHttpsRedirect(
          `${parsedTarget.origin}/file/${encodeURIComponent(cleanKey)}${parsedTarget.search}`
        );
        if (retryUrl) {
          upstream = await fetchSafeUpstream(retryUrl, rangeHeader);
        }
      }

      const finalType = (upstream.headers.get('content-type') || '').toLowerCase();
      if (
        (!upstream.ok && upstream.status !== 206) ||
        !upstream.body ||
        finalType.includes('text/html') ||
        finalType.includes('application/json')
      ) {
        sendJson(req, res, { ok: false, error: 'Video file is currently unavailable for download.' }, 404);
        return;
      }

      res.status(upstream.status);
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${safeName}"; filename*=UTF-8''${encodeURIComponent(safeName)}`
      );
      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'private, no-store');
      const contentLength = upstream.headers.get('content-length');
      if (contentLength) res.setHeader('Content-Length', contentLength);
      const contentRange = upstream.headers.get('content-range');
      if (contentRange) res.setHeader('Content-Range', contentRange);
      const acceptRanges = upstream.headers.get('accept-ranges');
      if (acceptRanges) res.setHeader('Accept-Ranges', acceptRanges);

      const nodeStream = Readable.fromWeb(upstream.body as never);
      res.on('close', () => {
        nodeStream.destroy();
      });
      nodeStream.pipe(res);
    } catch (err) {
      if (!res.headersSent) {
        sendJson(
          req,
          res,
          { ok: false, error: err instanceof Error ? err.message : 'Download stream failed.' },
          502
        );
      }
    }
  });

  // =========================================================================
  // ALL-FORMAT IN-SITE VIDEO TRANSCODE STREAM (FFMPEG -> FRAGMENTED MP4)
  // =========================================================================
  let cachedServerFfmpegAvailable: boolean | null = null;
  const hasServerFfmpeg = async (): Promise<boolean> => {
    if (isCloudflareWorkersRuntime()) return false;
    if (cachedServerFfmpegAvailable !== null) return cachedServerFfmpegAvailable;
    try {
      const cp = await getChildProcessModule();
      if (!cp) {
        cachedServerFfmpegAvailable = false;
        return false;
      }
      cp.execFileSync('ffmpeg', ['-version'], { stdio: 'ignore', timeout: 1500 });
      cachedServerFfmpegAvailable = true;
    } catch {
      cachedServerFfmpegAvailable = false;
    }
    return cachedServerFfmpegAvailable;
  };

  const validateSafeVideoStreamTarget = async (rawTarget: string): Promise<URL | null> => {
    let parsed: URL | null = null;
    try {
      const candidate = new URL(rawTarget);
      const host = candidate.hostname.trim().toLowerCase();
      const disallowed =
        !host ||
        host === 'localhost' ||
        host.endsWith('.localhost') ||
        host.endsWith('.local') ||
        host.endsWith('.internal') ||
        host.endsWith('.arpa') ||
        /^\d{1,3}(\.\d{1,3}){3}$/.test(host) ||
        host.includes(':');
      if (candidate.protocol === 'https:' && !candidate.username && !candidate.password && !disallowed) {
        parsed = candidate;
      }
    } catch {
      parsed = null;
    }
    if (!parsed) return null;

    const hostLower = parsed.hostname.trim().toLowerCase();
    let customR2PublicHost = '';
    try {
      const cfg = await readIntegrationsConfig();
      if (cfg.r2.publicUrl) {
        customR2PublicHost = new URL(cfg.r2.publicUrl).hostname.trim().toLowerCase();
      }
    } catch {
      customR2PublicHost = '';
    }
    const trustedR2 =
      hostLower === 'vjemma-upload.piwantonny.workers.dev' ||
      hostLower.endsWith('.r2.dev') ||
      hostLower.endsWith('.r2.cloudflarestorage.com') ||
      Boolean(customR2PublicHost && hostLower === customR2PublicHost);

    if (trustedR2) return parsed;

    const catalog = await loadCatalogAll().catch(() => null);
    if (!catalog) return null;
    const targetStr = parsed.toString();
    const inMovies = catalog.movies.some((m) =>
      ['video', 'videoUrl', 'downloadUrl', 'dataSaverVideo', 'dataSaverVideoUrl'].some(
        (k) => String(m[k] || '').trim() === targetStr
      )
    );
    const inEpisodes = catalog.episodes.some((ep) => {
      if (!ep || typeof ep !== 'object') return false;
      const rec = ep as Record<string, unknown>;
      return ['video', 'videoUrl', 'downloadUrl', 'dataSaverVideo', 'dataSaverVideoUrl'].some(
        (k) => String(rec[k] || '').trim() === targetStr
      );
    });
    return inMovies || inEpisodes ? parsed : null;
  };

  router.get('/video/stream-check', async (req: ExpressRequest, res: ExpressResponse) => {
    try {
      if (!(await hasServerFfmpeg())) {
        sendJson(req, res, { ok: true, available: false });
        return;
      }
      const rawUrl = String(req.query.url || '').trim();
      const rawItemId = String(req.query.itemId || '').trim();
      if (!rawUrl || !/^https:\/\//i.test(rawUrl)) {
        sendJson(req, res, { ok: true, available: false });
        return;
      }

      const catalog = await loadCatalogAll(false).catch(() => null);
      let matchedCatalogItem: Record<string, unknown> | null = null;
      if (catalog && rawItemId) {
        matchedCatalogItem =
          catalog.movies.find((m) => String(m.id) === rawItemId) ||
          (catalog.seasons.find(
            (s) => s && typeof s === 'object' && String((s as Record<string, unknown>).id) === rawItemId
          ) as Record<string, unknown> | undefined) ||
          null;
      }
      const isItemFree = itemHasFreeTag(matchedCatalogItem);
      const auth = await verifyAnyUserToken(req);
      if (!auth.ok && !isItemFree) {
        sendJson(req, res, { ok: false, available: false, error: 'Authentication required.' }, 401);
        return;
      }

      const safeUrl = await validateSafeVideoStreamTarget(rawUrl);
      if (!safeUrl) {
        sendJson(req, res, { ok: true, available: false });
        return;
      }

      const exp = Date.now() + 2 * 60 * 60 * 1000;
      const secret = await getSharedSessionSecretBytes();
      const sig = crypto
        .createHmac('sha256', secret)
        .update(`${safeUrl.toString()}|${exp}`)
        .digest('hex');

      const streamUrl = `/api/video/stream?url=${encodeURIComponent(safeUrl.toString())}&exp=${exp}&sig=${sig}`;
      sendJson(req, res, { ok: true, available: true, streamUrl });
    } catch {
      sendJson(req, res, { ok: true, available: false });
    }
  });

  router.get('/video/stream', async (req: ExpressRequest, res: ExpressResponse) => {
    if (!(await hasServerFfmpeg())) {
      sendJson(req, res, { ok: false, fallback: 'browser' }, 501);
      return;
    }

    const rawUrl = String(req.query.url || '').trim();
    const exp = Number(req.query.exp || 0);
    const sig = String(req.query.sig || '').trim();
    if (!rawUrl || !exp || Date.now() > exp || !sig) {
      sendJson(req, res, { ok: false, error: 'Expired or invalid video stream token.' }, 403);
      return;
    }

    const secret = await getSharedSessionSecretBytes();
    const expectedSig = crypto
      .createHmac('sha256', secret)
      .update(`${rawUrl}|${exp}`)
      .digest('hex');
    const sigBuf = Buffer.from(sig, 'utf8');
    const expBuf = Buffer.from(expectedSig, 'utf8');
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      sendJson(req, res, { ok: false, error: 'Invalid video stream signature.' }, 403);
      return;
    }

    const safeUrl = await validateSafeVideoStreamTarget(rawUrl);
    if (!safeUrl) {
      sendJson(req, res, { ok: false, error: 'Video source not authorized.' }, 403);
      return;
    }

    const cp = await getChildProcessModule();
    if (!cp) {
      sendJson(req, res, { ok: false, fallback: 'browser' }, 501);
      return;
    }
    const ffmpegProc = cp.spawn(
      'ffmpeg',
      [
        '-hide_banner',
        '-loglevel',
        'error',
        '-reconnect',
        '1',
        '-reconnect_streamed',
        '1',
        '-reconnect_delay_max',
        '4',
        '-i',
        safeUrl.toString(),
        '-map',
        '0:v:0',
        '-map',
        '0:a:0?',
        '-c:v',
        'libx264',
        '-preset',
        'ultrafast',
        '-tune',
        'zerolatency',
        '-crf',
        '25',
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'aac',
        '-b:a',
        '128k',
        '-ac',
        '2',
        '-f',
        'mp4',
        '-movflags',
        'frag_keyframe+empty_moov+default_base_moof',
        'pipe:1',
      ],
      { stdio: ['ignore', 'pipe', 'pipe'] }
    );

    let streamStarted = false;
    let closed = false;
    const cleanupProc = () => {
      if (closed) return;
      closed = true;
      try {
        ffmpegProc.kill('SIGKILL');
      } catch {
        // Ignore
      }
    };

    res.on('close', cleanupProc);
    ffmpegProc.stdout.on('data', (chunk: Buffer) => {
      if (closed) return;
      if (!streamStarted) {
        streamStarted = true;
        res.status(200);
        res.setHeader('Content-Type', 'video/mp4');
        res.setHeader('Cache-Control', 'private, no-store');
      }
      if (!res.write(chunk)) {
        ffmpegProc.stdout.pause();
      }
    });
    res.on('drain', () => {
      if (!closed) {
        ffmpegProc.stdout.resume();
      }
    });
    ffmpegProc.stdout.on('end', () => {
      if (!closed && !res.writableEnded) {
        res.end();
      }
    });
    ffmpegProc.on('error', () => {
      cleanupProc();
      if (!res.headersSent) {
        sendJson(req, res, { ok: false, error: 'Video transcode failed.' }, 502);
      } else if (!res.writableEnded) {
        res.end();
      }
    });
    ffmpegProc.on('close', (code) => {
      if (!streamStarted && code !== 0 && !res.headersSent) {
        sendJson(req, res, { ok: false, error: 'Unsupported or unreadable video stream.' }, 502);
      } else if (!res.writableEnded) {
        res.end();
      }
    });
  });

  // =========================================================================
  // ADMIN INTEGRATIONS: CLOUDFLARE R2 S3, INSTAPAY & GOSENTEPAY SETTINGS
  // =========================================================================
  function buildSafeIntegrationsView(cfg: IntegrationsConfig) {
    const ipMode = normalizeInstaPayMode(cfg.instapay.mode);
    return {
      r2: {
        accountId: cfg.r2.accountId,
        accessKeyId: cfg.r2.accessKeyId,
        hasSecretKey: Boolean(cfg.r2.secretAccessKey),
        secretKeyMasked: maskSecretHint(cfg.r2.secretAccessKey),
        bucketName: cfg.r2.bucketName || resolveR2BucketName(),
        publicUrl: cfg.r2.publicUrl,
        configured: !validateR2Config(cfg.r2),
      },
      instapay: {
        hasApiKey: Boolean(cfg.instapay.apiKey),
        apiKeyMasked: maskSecretHint(cfg.instapay.apiKey),
        externalMerchantId: cfg.instapay.externalMerchantId || '',
        hasSigningKey: Boolean(cfg.instapay.signingKey),
        signingKeyMasked: maskSecretHint(cfg.instapay.signingKey),
        callbackUrl: cfg.instapay.callbackUrl || DEFAULT_INSTAPAY_CALLBACK_URL,
        baseUrl: cfg.instapay.baseUrl || getDefaultInstaPayBaseUrl(ipMode),
        mode: ipMode,
        configured: !validateInstaPayConfig(cfg.instapay),
      },
      gosentepay: {
        apiKey: cfg.gosentepay.apiKey,
        hasSecretKey: Boolean(cfg.gosentepay.secretKey),
        secretKeyMasked: maskSecretHint(cfg.gosentepay.secretKey),
        callbackUrl: cfg.gosentepay.callbackUrl || DEFAULT_GOSENTEPAY_CALLBACK_URL,
        baseUrl: cfg.gosentepay.baseUrl || 'api.gosentepay.com',
        mode: normalizeGosentePayMode(cfg.gosentepay.mode),
        configured: !validateGosentePayConfig(cfg.gosentepay, { requireSecretKey: false }),
      },
      updatedAt: cfg.updatedAt,
    };
  }

  router.get('/admin/integrations', async (req: ExpressRequest, res: ExpressResponse) => {
    const auth = await verifyAdminToken(req);
    if (!auth.ok) {
      sendJson(req, res, { ok: false, error: 'Admin authentication required.' }, 401);
      return;
    }
    const cfg = await readIntegrationsConfig(true);
    sendJson(req, res, { ok: true, ...buildSafeIntegrationsView(cfg) });
  });

  router.post('/admin/r2-settings', async (req: ExpressRequest, res: ExpressResponse) => {
    const auth = await verifyAdminToken(req);
    if (!auth.ok) {
      sendJson(req, res, { ok: false, error: 'Admin authentication required.' }, 401);
      return;
    }
    const body = (req.body || {}) as Partial<R2S3Config>;
    const existing = await readIntegrationsConfig(true);

    const nextR2: R2S3Config = {
      accountId: String(body.accountId ?? existing.r2.accountId ?? '').trim(),
      accessKeyId: String(body.accessKeyId ?? existing.r2.accessKeyId ?? '').trim(),
      secretAccessKey: isMaskedSecretInput(body.secretAccessKey)
        ? existing.r2.secretAccessKey || ''
        : String(body.secretAccessKey).trim(),
      bucketName:
        String(body.bucketName ?? existing.r2.bucketName ?? resolveR2BucketName()).trim() ||
        resolveR2BucketName(),
      publicUrl: normalizeR2PublicUrl(String(body.publicUrl ?? existing.r2.publicUrl ?? '')),
    };

    const validationErr = validateR2Config(nextR2);
    if (validationErr) {
      sendJson(req, res, { ok: false, error: validationErr }, 400);
      return;
    }

    const nextCfg: IntegrationsConfig = {
      ...existing,
      r2: nextR2,
      updatedAt: new Date().toISOString(),
    };
    const saved = await writeIntegrationsConfig(nextCfg);
    if (!saved) {
      sendJson(req, res, { ok: false, error: 'Could not persist R2 settings.' }, 500);
      return;
    }
    sendJson(req, res, {
      ok: true,
      message: `Saved R2 settings for bucket ${nextR2.bucketName}`,
      ...buildSafeIntegrationsView(nextCfg),
    });
  });

  router.post('/admin/r2-test', async (req: ExpressRequest, res: ExpressResponse) => {
    const auth = await verifyAdminToken(req);
    if (!auth.ok) {
      sendJson(req, res, { ok: false, error: 'Admin authentication required.' }, 401);
      return;
    }
    const body = (req.body || {}) as Partial<R2S3Config>;
    const existing = await readIntegrationsConfig(true);

    const candidate: R2S3Config = {
      accountId: String(body.accountId ?? existing.r2.accountId ?? '').trim(),
      accessKeyId: String(body.accessKeyId ?? existing.r2.accessKeyId ?? '').trim(),
      secretAccessKey: isMaskedSecretInput(body.secretAccessKey)
        ? existing.r2.secretAccessKey || ''
        : String(body.secretAccessKey).trim(),
      bucketName:
        String(body.bucketName ?? existing.r2.bucketName ?? resolveR2BucketName()).trim() ||
        resolveR2BucketName(),
      publicUrl: normalizeR2PublicUrl(String(body.publicUrl ?? existing.r2.publicUrl ?? '')),
    };

    const result = await testR2S3Connection(candidate);
    if (!result.ok) {
      sendJson(req, res, { ok: false, error: result.message }, 400);
      return;
    }

    const nextCfg: IntegrationsConfig = {
      ...existing,
      r2: candidate,
      updatedAt: new Date().toISOString(),
    };
    await writeIntegrationsConfig(nextCfg);
    sendJson(req, res, {
      ok: true,
      message: result.message,
      corsConfigured: Boolean(result.corsConfigured),
      ...(result.corsError ? { corsError: result.corsError } : {}),
      ...buildSafeIntegrationsView(nextCfg),
    });
  });

  router.post('/admin/instapay-settings', async (req: ExpressRequest, res: ExpressResponse) => {
    const auth = await verifyAdminToken(req);
    if (!auth.ok) {
      sendJson(req, res, { ok: false, error: 'Admin authentication required.' }, 401);
      return;
    }
    const body = (req.body || {}) as Partial<InstaPayConfig>;
    const existing = await readIntegrationsConfig(true);
    const nextMode = normalizeInstaPayMode(
      (body.mode as InstaPayMode | undefined) ?? existing.instapay.mode
    );
    const baseCheck = validateInstaPayBaseUrl(body.baseUrl ?? existing.instapay.baseUrl, nextMode);
    if (!baseCheck.ok) {
      sendJson(req, res, { ok: false, error: baseCheck.error }, 400);
      return;
    }

    const nextInstaPay: InstaPayConfig = {
      apiKey: isMaskedSecretInput(body.apiKey)
        ? existing.instapay.apiKey || ''
        : String(body.apiKey).trim(),
      externalMerchantId: String(
        body.externalMerchantId ?? existing.instapay.externalMerchantId ?? ''
      ).trim(),
      apiSecret: existing.instapay.apiSecret || '',
      signingKey: isMaskedSecretInput(body.signingKey)
        ? existing.instapay.signingKey || ''
        : String(body.signingKey).trim(),
      callbackUrl:
        normalizeInstaPayCallbackDisplay(
          body.callbackUrl ?? existing.instapay.callbackUrl ?? DEFAULT_INSTAPAY_CALLBACK_URL
        ),
      baseUrl: baseCheck.displayUrl,
      mode: nextMode,
    };

    const validationErr = validateInstaPayConfig(nextInstaPay);
    if (validationErr) {
      sendJson(req, res, { ok: false, error: validationErr }, 400);
      return;
    }

    const nextCfg: IntegrationsConfig = {
      ...existing,
      instapay: nextInstaPay,
      updatedAt: new Date().toISOString(),
    };
    const saved = await writeIntegrationsConfig(nextCfg);
    if (!saved) {
      sendJson(req, res, { ok: false, error: 'Could not persist IntesaPay settings.' }, 500);
      return;
    }
    sendJson(req, res, {
      ok: true,
      message: 'IntesaPay settings saved securely.',
      ...buildSafeIntegrationsView(nextCfg),
    });
  });

  router.post('/admin/instapay-test', async (req: ExpressRequest, res: ExpressResponse) => {
    const auth = await verifyAdminToken(req);
    if (!auth.ok) {
      sendJson(req, res, { ok: false, error: 'Admin authentication required.' }, 401);
      return;
    }
    const body = (req.body || {}) as Partial<InstaPayConfig>;
    const existing = await readIntegrationsConfig(true);
    const nextMode = normalizeInstaPayMode(
      (body.mode as InstaPayMode | undefined) ?? existing.instapay.mode
    );
    const baseCheck = validateInstaPayBaseUrl(body.baseUrl ?? existing.instapay.baseUrl, nextMode);
    if (!baseCheck.ok) {
      sendJson(req, res, { ok: false, error: baseCheck.error }, 400);
      return;
    }

    const candidate: InstaPayConfig = {
      apiKey: isMaskedSecretInput(body.apiKey)
        ? existing.instapay.apiKey || ''
        : String(body.apiKey).trim(),
      externalMerchantId: String(
        body.externalMerchantId ?? existing.instapay.externalMerchantId ?? ''
      ).trim(),
      apiSecret: existing.instapay.apiSecret || '',
      signingKey: isMaskedSecretInput(body.signingKey)
        ? existing.instapay.signingKey || ''
        : String(body.signingKey).trim(),
      callbackUrl:
        normalizeInstaPayCallbackDisplay(
          body.callbackUrl ?? existing.instapay.callbackUrl ?? DEFAULT_INSTAPAY_CALLBACK_URL
        ),
      baseUrl: baseCheck.displayUrl,
      mode: nextMode,
    };

    const result = await testInstaPayConnection(candidate);
    if (!result.ok) {
      sendJson(
        req,
        res,
        { ok: false, error: result.message, ...(result.details ? { details: result.details } : {}) },
        400
      );
      return;
    }

    const nextCfg: IntegrationsConfig = {
      ...existing,
      instapay: candidate,
      updatedAt: new Date().toISOString(),
    };
    await writeIntegrationsConfig(nextCfg);

    sendJson(req, res, {
      ok: true,
      message: result.message,
      ...(result.details ? { details: result.details } : {}),
      ...buildSafeIntegrationsView(nextCfg),
    });
  });

  router.post('/admin/gosentepay-settings', async (req: ExpressRequest, res: ExpressResponse) => {
    const auth = await verifyAdminToken(req);
    if (!auth.ok) {
      sendJson(req, res, { ok: false, error: 'Admin authentication required.' }, 401);
      return;
    }
    const body = (req.body || {}) as Partial<GosentePayConfig>;
    const existing = await readIntegrationsConfig(true);

    const baseCheck = validateGosentePayBaseUrl(body.baseUrl ?? existing.gosentepay.baseUrl);
    if (!baseCheck.ok) {
      sendJson(req, res, { ok: false, error: baseCheck.error }, 400);
      return;
    }

    const nextGosentePay: GosentePayConfig = {
      apiKey: String(body.apiKey ?? existing.gosentepay.apiKey ?? '').trim(),
      secretKey: isMaskedSecretInput(body.secretKey)
        ? existing.gosentepay.secretKey || ''
        : String(body.secretKey).trim(),
      callbackUrl:
        String(body.callbackUrl ?? existing.gosentepay.callbackUrl ?? DEFAULT_GOSENTEPAY_CALLBACK_URL).trim() ||
        DEFAULT_GOSENTEPAY_CALLBACK_URL,
      baseUrl: baseCheck.displayHost,
      mode: normalizeGosentePayMode(
        (body.mode as GosentePayMode | undefined) ?? existing.gosentepay.mode
      ),
    };

    const validationErr = validateGosentePayConfig(nextGosentePay, { requireSecretKey: false });
    if (validationErr) {
      sendJson(req, res, { ok: false, error: validationErr }, 400);
      return;
    }

    const nextCfg: IntegrationsConfig = {
      ...existing,
      gosentepay: nextGosentePay,
      updatedAt: new Date().toISOString(),
    };
    const saved = await writeIntegrationsConfig(nextCfg);
    if (!saved) {
      sendJson(req, res, { ok: false, error: 'Could not persist GosentePay settings.' }, 500);
      return;
    }
    sendJson(req, res, {
      ok: true,
      message: 'GosentePay settings saved securely.',
      ...buildSafeIntegrationsView(nextCfg),
    });
  });

  router.post('/admin/gosentepay-test', async (req: ExpressRequest, res: ExpressResponse) => {
    const auth = await verifyAdminToken(req);
    if (!auth.ok) {
      sendJson(req, res, { ok: false, error: 'Admin authentication required.' }, 401);
      return;
    }
    const body = (req.body || {}) as Partial<GosentePayConfig>;
    const existing = await readIntegrationsConfig(true);

    const baseCheck = validateGosentePayBaseUrl(body.baseUrl ?? existing.gosentepay.baseUrl);
    if (!baseCheck.ok) {
      sendJson(
        req,
        res,
        { ok: false, error: 'GosentePay Not Working - Check Keys', details: baseCheck.error },
        400
      );
      return;
    }

    const candidate: GosentePayConfig = {
      apiKey: String(body.apiKey ?? existing.gosentepay.apiKey ?? '').trim(),
      secretKey: isMaskedSecretInput(body.secretKey)
        ? existing.gosentepay.secretKey || ''
        : String(body.secretKey).trim(),
      callbackUrl:
        String(body.callbackUrl ?? existing.gosentepay.callbackUrl ?? DEFAULT_GOSENTEPAY_CALLBACK_URL).trim() ||
        DEFAULT_GOSENTEPAY_CALLBACK_URL,
      baseUrl: baseCheck.displayHost,
      mode: normalizeGosentePayMode(
        (body.mode as GosentePayMode | undefined) ?? existing.gosentepay.mode
      ),
    };

    const validationErr = validateGosentePayConfig(candidate, { requireSecretKey: false });
    if (validationErr) {
      sendJson(
        req,
        res,
        { ok: false, error: 'GosentePay Not Working - Check Keys', details: validationErr },
        400
      );
      return;
    }

    try {
      await requestGosentePayToken(candidate);
      const nextCfg: IntegrationsConfig = {
        ...existing,
        gosentepay: candidate,
        updatedAt: new Date().toISOString(),
      };
      await writeIntegrationsConfig(nextCfg);

      sendJson(req, res, {
        ok: true,
        message: 'GosentePay Connected - Working',
        ...buildSafeIntegrationsView(nextCfg),
      });
    } catch (err) {
      sendJson(
        req,
        res,
        {
          ok: false,
          error: 'GosentePay Not Working - Check Keys',
          details: err instanceof Error ? err.message : 'Authorization failed.',
        },
        400
      );
    }
  });

  // =========================================================================
  // DIRECT BROWSER -> R2 PRESIGNED & 5MB MULTIPART CHUNKED UPLOAD ROUTES
  // =========================================================================
  const MULTIPART_CHUNK_SIZE = 5 * 1024 * 1024; // 5 MiB per chunk (S3/R2 minimum — fast low-internet resume)

  router.post('/upload/single-url', async (req: ExpressRequest, res: ExpressResponse) => {
    const auth = await verifyAdminToken(req);
    if (!auth.ok) {
      sendJson(req, res, { ok: false, error: 'Admin authentication required.' }, 401);
      return;
    }
    const cfg = await readIntegrationsConfig(true);
    const err = validateR2Config(cfg.r2);
    if (err) {
      sendJson(req, res, { ok: false, error: err }, 400);
      return;
    }
    try {
      const body = (req.body || {}) as {
        folder?: string;
        fileName?: string;
        contentType?: string;
        fileSize?: number;
      };
      const valErr = validateUploadRequestParams(String(body.fileName || ''), body.fileSize);
      if (valErr) {
        sendJson(req, res, { ok: false, error: valErr }, 400);
        return;
      }
      const objectKey = sanitizeR2ObjectKey(
        String(body.folder || 'movies'),
        String(body.fileName || 'video.mp4')
      );
      const uploadUrl = await createPresignedR2PutUrl(cfg.r2, {
        objectKey,
        contentType: String(body.contentType || 'application/octet-stream'),
        expiresSeconds: 1800,
      });
      const publicUrl = buildR2PublicObjectUrl(cfg.r2.publicUrl, objectKey);
      sendJson(req, res, {
        ok: true,
        key: objectKey,
        uploadUrl,
        publicUrl,
        uploadHeaders: { 'Cache-Control': R2_MEDIA_CACHE_CONTROL },
      });
    } catch (e) {
      sendJson(
        req,
        res,
        { ok: false, error: e instanceof Error ? e.message : 'Could not presign upload.' },
        400
      );
    }
  });

  router.post('/upload/start', async (req: ExpressRequest, res: ExpressResponse) => {
    const auth = await verifyAdminToken(req);
    if (!auth.ok) {
      sendJson(req, res, { ok: false, error: 'Admin authentication required.' }, 401);
      return;
    }
    const cfg = await readIntegrationsConfig(true);
    const err = validateR2Config(cfg.r2);
    if (err) {
      sendJson(req, res, { ok: false, error: err }, 400);
      return;
    }
    try {
      const body = (req.body || {}) as {
        folder?: string;
        fileName?: string;
        contentType?: string;
        fileSize?: number;
      };
      const valErr = validateUploadRequestParams(String(body.fileName || ''), body.fileSize);
      if (valErr) {
        sendJson(req, res, { ok: false, error: valErr }, 400);
        return;
      }
      const objectKey = sanitizeR2ObjectKey(
        String(body.folder || 'movies'),
        String(body.fileName || 'video.mp4')
      );
      const started = await initiateR2MultipartUpload(
        cfg.r2,
        objectKey,
        String(body.contentType || 'application/octet-stream')
      );
      sendJson(req, res, {
        ok: true,
        uploadId: started.uploadId,
        key: started.key,
        publicUrl: started.publicUrl,
        chunkSize: MULTIPART_CHUNK_SIZE,
      });
    } catch (e) {
      sendJson(
        req,
        res,
        { ok: false, error: e instanceof Error ? e.message : 'Could not start R2 upload.' },
        400
      );
    }
  });

  router.post('/upload/part-url', async (req: ExpressRequest, res: ExpressResponse) => {
    const auth = await verifyAdminToken(req);
    if (!auth.ok) {
      sendJson(req, res, { ok: false, error: 'Admin authentication required.' }, 401);
      return;
    }
    const cfg = await readIntegrationsConfig(true);
    const err = validateR2Config(cfg.r2);
    if (err) {
      sendJson(req, res, { ok: false, error: err }, 400);
      return;
    }
    try {
      const body = (req.body || {}) as {
        key?: string;
        uploadId?: string;
        partNumber?: number;
      };
      const key = String(body.key || '').trim().replace(/^\/+/, '');
      const uploadId = String(body.uploadId || '').trim();
      const partNumber = Number(body.partNumber || 0);
      if (!key || !uploadId || !Number.isInteger(partNumber) || partNumber < 1 || partNumber > 10000) {
        sendJson(
          req,
          res,
          { ok: false, error: 'Valid key, uploadId, and partNumber (1-10000) are required.' },
          400
        );
        return;
      }
      const url = await createPresignedR2PartUrl(cfg.r2, {
        key,
        uploadId,
        partNumber,
        expiresSeconds: 3600,
      });
      sendJson(req, res, { ok: true, url, partNumber });
    } catch (e) {
      sendJson(
        req,
        res,
        { ok: false, error: e instanceof Error ? e.message : 'Could not presign upload part.' },
        400
      );
    }
  });

  router.post('/upload/complete', async (req: ExpressRequest, res: ExpressResponse) => {
    const auth = await verifyAdminToken(req);
    if (!auth.ok) {
      sendJson(req, res, { ok: false, error: 'Admin authentication required.' }, 401);
      return;
    }
    const cfg = await readIntegrationsConfig(true);
    const err = validateR2Config(cfg.r2);
    if (err) {
      sendJson(req, res, { ok: false, error: err }, 400);
      return;
    }
    try {
      const body = (req.body || {}) as {
        key?: string;
        uploadId?: string;
        parts?: { partNumber?: number; PartNumber?: number; etag?: string; ETag?: string }[];
      };
      const key = String(body.key || '').trim().replace(/^\/+/, '');
      const uploadId = String(body.uploadId || '').trim();
      const parts = Array.isArray(body.parts) ? body.parts : [];
      if (!key || !uploadId || parts.length === 0) {
        sendJson(req, res, { ok: false, error: 'key, uploadId, and parts are required.' }, 400);
        return;
      }
      const done = await completeR2MultipartUpload(cfg.r2, key, uploadId, parts);
      sendJson(req, res, { ok: true, key, publicUrl: done.publicUrl });
    } catch (e) {
      sendJson(
        req,
        res,
        { ok: false, error: e instanceof Error ? e.message : 'Could not complete R2 upload.' },
        400
      );
    }
  });

  router.post('/upload/abort', async (req: ExpressRequest, res: ExpressResponse) => {
    const auth = await verifyAdminToken(req);
    if (!auth.ok) {
      sendJson(req, res, { ok: false, error: 'Admin authentication required.' }, 401);
      return;
    }
    const cfg = await readIntegrationsConfig(true);
    if (validateR2Config(cfg.r2)) {
      sendJson(req, res, { ok: true });
      return;
    }
    const body = (req.body || {}) as { key?: string; uploadId?: string };
    const key = String(body.key || '').trim().replace(/^\/+/, '');
    const uploadId = String(body.uploadId || '').trim();
    if (key && uploadId) {
      await abortR2MultipartUpload(cfg.r2, key, uploadId);
    }
    sendJson(req, res, { ok: true });
  });

  router.get('/r2/upload-mode', async (req: ExpressRequest, res: ExpressResponse) => {
    const auth = await verifyAdminToken(req);
    if (!auth.ok) {
      sendJson(req, res, { ok: false, error: 'Admin authentication required.' }, 401);
      return;
    }
    const cfg = await readIntegrationsConfig(true);
    const err = validateR2Config(cfg.r2);
    sendJson(req, res, {
      ok: true,
      mode: err ? 'worker' : 's3',
      bucketName: cfg.r2.bucketName || resolveR2BucketName(),
      publicUrl: cfg.r2.publicUrl || '',
      chunkSize: MULTIPART_CHUNK_SIZE,
      ...(err ? { reason: err } : {}),
    });
  });

  router.post('/r2/presign-single', async (req: ExpressRequest, res: ExpressResponse) => {
    const auth = await verifyAdminToken(req);
    if (!auth.ok) {
      sendJson(req, res, { ok: false, error: 'Admin authentication required.' }, 401);
      return;
    }
    const cfg = await readIntegrationsConfig(true);
    const err = validateR2Config(cfg.r2);
    if (err) {
      sendJson(req, res, { ok: false, error: err }, 400);
      return;
    }

    const body = (req.body || {}) as { folder?: string; fileName?: string; contentType?: string };
    const objectKey = sanitizeR2ObjectKey(String(body.folder || 'movies'), String(body.fileName || 'file.bin'));
    const uploadUrl = await createPresignedR2PutUrl(cfg.r2, {
      objectKey,
      contentType: body.contentType,
      expiresSeconds: 1800,
    });
    const publicUrl = buildR2PublicObjectUrl(cfg.r2.publicUrl, objectKey);
    sendJson(req, res, {
      ok: true,
      key: objectKey,
      uploadUrl,
      publicUrl,
      uploadHeaders: { 'Cache-Control': R2_MEDIA_CACHE_CONTROL },
    });
  });

  router.post('/r2/multipart/create', async (req: ExpressRequest, res: ExpressResponse) => {
    const auth = await verifyAdminToken(req);
    if (!auth.ok) {
      sendJson(req, res, { ok: false, error: 'Admin authentication required.' }, 401);
      return;
    }
    const cfg = await readIntegrationsConfig(true);
    const err = validateR2Config(cfg.r2);
    if (err) {
      sendJson(req, res, { ok: false, error: err }, 400);
      return;
    }

    try {
      const body = (req.body || {}) as {
        folder?: string;
        fileName?: string;
        contentType?: string;
      };
      const objectKey = sanitizeR2ObjectKey(
        String(body.folder || 'movies'),
        String(body.fileName || 'video.mp4')
      );
      const started = await initiateR2MultipartUpload(
        cfg.r2,
        objectKey,
        String(body.contentType || 'application/octet-stream')
      );
      sendJson(req, res, {
        ok: true,
        uploadId: started.uploadId,
        key: started.key,
        publicUrl: started.publicUrl,
        chunkSize: MULTIPART_CHUNK_SIZE,
      });
    } catch (e) {
      sendJson(
        req,
        res,
        { ok: false, error: e instanceof Error ? e.message : 'Could not initiate R2 upload.' },
        400
      );
    }
  });

  router.post('/r2/multipart/sign-parts', async (req: ExpressRequest, res: ExpressResponse) => {
    const auth = await verifyAdminToken(req);
    if (!auth.ok) {
      sendJson(req, res, { ok: false, error: 'Admin authentication required.' }, 401);
      return;
    }
    const cfg = await readIntegrationsConfig(true);
    const err = validateR2Config(cfg.r2);
    if (err) {
      sendJson(req, res, { ok: false, error: err }, 400);
      return;
    }

    const body = (req.body || {}) as {
      key?: string;
      uploadId?: string;
      partNumbers?: number[];
    };
    const key = String(body.key || '').trim().replace(/^\/+/, '');
    const uploadId = String(body.uploadId || '').trim();
    const rawParts = Array.isArray(body.partNumbers) ? body.partNumbers : [];
    const partNumbers = rawParts
      .map((n) => Number(n))
      .filter((n) => Number.isInteger(n) && n >= 1 && n <= 10000)
      .slice(0, 80);

    if (!key || !uploadId || partNumbers.length === 0) {
      sendJson(req, res, { ok: false, error: 'key, uploadId, and partNumbers are required.' }, 400);
      return;
    }

    const urls: Record<string, string> = {};
    for (const partNumber of partNumbers) {
      urls[String(partNumber)] = await createPresignedR2PartUrl(cfg.r2, {
        key,
        uploadId,
        partNumber,
        expiresSeconds: 3600,
      });
    }
    sendJson(req, res, { ok: true, urls });
  });

  router.post('/r2/multipart/parts', async (req: ExpressRequest, res: ExpressResponse) => {
    const auth = await verifyAdminToken(req);
    if (!auth.ok) {
      sendJson(req, res, { ok: false, error: 'Admin authentication required.' }, 401);
      return;
    }
    const cfg = await readIntegrationsConfig(true);
    const err = validateR2Config(cfg.r2);
    if (err) {
      sendJson(req, res, { ok: false, error: err }, 400);
      return;
    }

    const body = (req.body || {}) as { key?: string; uploadId?: string };
    const key = String(body.key || '').trim().replace(/^\/+/, '');
    const uploadId = String(body.uploadId || '').trim();
    if (!key || !uploadId) {
      sendJson(req, res, { ok: false, error: 'key and uploadId are required.' }, 400);
      return;
    }

    const parts = await listR2UploadedParts(cfg.r2, key, uploadId);
    sendJson(req, res, { ok: true, parts });
  });

  router.post('/r2/multipart/complete', async (req: ExpressRequest, res: ExpressResponse) => {
    const auth = await verifyAdminToken(req);
    if (!auth.ok) {
      sendJson(req, res, { ok: false, error: 'Admin authentication required.' }, 401);
      return;
    }
    const cfg = await readIntegrationsConfig(true);
    const err = validateR2Config(cfg.r2);
    if (err) {
      sendJson(req, res, { ok: false, error: err }, 400);
      return;
    }

    const body = (req.body || {}) as {
      key?: string;
      uploadId?: string;
      parts?: { partNumber: number; etag: string }[];
    };
    const key = String(body.key || '').trim().replace(/^\/+/, '');
    const uploadId = String(body.uploadId || '').trim();
    const parts = Array.isArray(body.parts) ? body.parts : [];
    if (!key || !uploadId || parts.length === 0) {
      sendJson(req, res, { ok: false, error: 'key, uploadId, and parts are required.' }, 400);
      return;
    }

    try {
      const done = await completeR2MultipartUpload(cfg.r2, key, uploadId, parts);
      sendJson(req, res, { ok: true, key, publicUrl: done.publicUrl });
    } catch (e) {
      sendJson(
        req,
        res,
        { ok: false, error: e instanceof Error ? e.message : 'Could not complete R2 upload.' },
        400
      );
    }
  });

  router.post('/r2/multipart/abort', async (req: ExpressRequest, res: ExpressResponse) => {
    const auth = await verifyAdminToken(req);
    if (!auth.ok) {
      sendJson(req, res, { ok: false, error: 'Admin authentication required.' }, 401);
      return;
    }
    const cfg = await readIntegrationsConfig(true);
    if (validateR2Config(cfg.r2)) {
      sendJson(req, res, { ok: true });
      return;
    }
    const body = (req.body || {}) as { key?: string; uploadId?: string };
    const key = String(body.key || '').trim().replace(/^\/+/, '');
    const uploadId = String(body.uploadId || '').trim();
    if (key && uploadId) {
      await abortR2MultipartUpload(cfg.r2, key, uploadId);
    }
    sendJson(req, res, { ok: true });
  });

  // =========================================================================
  // INSTAPAY MOBILE MONEY COLLECTION & AUTO-APPROVAL WEBHOOK ROUTES
  // =========================================================================
  async function settleInstaPayTransaction(refOrId: string): Promise<{
    ok: boolean;
    approved: boolean;
    failed: boolean;
    row?: PaymentRow;
    message: string;
  }> {
    const key = String(refOrId || '').trim();
    if (!key) {
      return { ok: false, approved: false, failed: false, message: 'Missing transaction reference.' };
    }

    const rows = await loadPaymentsList(true);
    const idx = rows.findIndex(
      (r) =>
        (r.instaPayRef && r.instaPayRef === key) ||
        r.id === key ||
        (r.ref && r.ref === key)
    );
    if (idx === -1) {
      return { ok: false, approved: false, failed: false, message: 'Order not found.' };
    }

    const existing = rows[idx];
    if (existing.status === 'approved' && existing.expiry > Date.now()) {
      return { ok: true, approved: true, failed: false, row: existing, message: 'Approved.' };
    }
    if (existing.status === 'blocked') {
      return { ok: true, approved: false, failed: false, row: existing, message: 'Blocked.' };
    }

    const cfg = await readIntegrationsConfig(true);
    if (validateInstaPayConfig(cfg.instapay)) {
      return { ok: false, approved: false, failed: false, row: existing, message: 'IntesaPay not configured.' };
    }

    const lookupRef =
      existing.instaPayTransactionId || existing.instaPayRef || existing.ref || existing.id;
    const check = await checkInstaPayTransactionStatus(cfg.instapay, lookupRef);

    if (check.verified && check.completed) {
      const effectiveAmount = check.amount > 0 ? check.amount : existing.amount;
      const effectiveCurrency = check.currency || 'UGX';
      if (
        effectiveCurrency !== 'UGX' ||
        effectiveAmount < 500 ||
        effectiveAmount + 1 < Number(existing.amount || 0)
      ) {
        return {
          ok: false,
          approved: false,
          failed: true,
          row: existing,
          message: 'Paid amount or currency did not match plan price.',
        };
      }

      const days = Math.max(1, Number(existing.days || inferDaysFromPlan(existing.plan) || 30));
      const nextExpiry = Math.max(Date.now() + days * 86400000, existing.expiry || 0);
      const updatedRow: PaymentRow = {
        ...existing,
        status: 'approved',
        days,
        expiry: nextExpiry,
        method: 'instapay',
        payment_method: 'instapay',
        instaPayTransactionId: check.transactionId || existing.instaPayTransactionId,
      };
      rows[idx] = updatedRow;
      await savePaymentsList(rows);
      await bumpAppVersion();
      return {
        ok: true,
        approved: true,
        failed: false,
        row: updatedRow,
        message: 'IntesaPay payment confirmed automatically!',
      };
    }

    if (check.verified && check.failed) {
      await savePaymentsList(rows.filter((r) => r.id !== existing.id));
      return {
        ok: true,
        approved: false,
        failed: true,
        message: 'Your IntesaPay transaction was cancelled or failed on your phone. Please try again.',
      };
    }

    return {
      ok: true,
      approved: false,
      failed: false,
      row: existing,
      message: 'Waiting for phone PIN confirmation...',
    };
  }

  async function signInstaPayCallbackRef(apiKey: string, ref: string): Promise<string> {
    const serverSecret = await getSharedSessionSecretBytes();
    return crypto
      .createHmac('sha256', Buffer.concat([serverSecret, Buffer.from(`:${apiKey}`, 'utf8')]))
      .update(`intesapay:${ref}`, 'utf8')
      .digest('hex');
  }

  router.get('/instapay/public-status', async (req: ExpressRequest, res: ExpressResponse) => {
    const cfg = await readIntegrationsConfig(false);
    const enabled = !validateInstaPayConfig(cfg.instapay);
    sendJson(req, res, {
      ok: true,
      enabled,
      mode: cfg.instapay.mode,
    });
  });

  router.post('/instapay/initiate', async (req: ExpressRequest, res: ExpressResponse) => {
    try {
      const body = (req.body || {}) as {
        planName?: string;
        phone?: string;
        amount?: number;
        email?: string;
        name?: string;
      };
      const planNameInput = String(body.planName || 'VVIP').trim();
      const rawPhone = String(body.phone || '').trim();
      const normalizedPhone = normalizeUgandaPhone(rawPhone);
      const cleanEmail = String(body.email || '').trim();
      const cleanName = String(body.name || '').trim();
      const requestedAmount = Number(body.amount);

      if (!normalizedPhone || normalizedPhone.length < 9) {
        sendJson(
          req,
          res,
          { ok: false, error: 'Enter a valid Ugandan mobile money number (e.g. 0770XXXXXX).' },
          400
        );
        return;
      }

      const catalog = await loadCatalogAll(false);
      const settingsObj = catalog.settings || {};
      const plansRaw = Array.isArray(settingsObj.paymentPlans)
        ? (settingsObj.paymentPlans as { name?: string; price?: number; days?: number }[])
        : SEED_SETTINGS.paymentPlans;

      const matchedPlan = plansRaw.find(
        (p) => String(p.name || '').trim().toLowerCase() === planNameInput.toLowerCase()
      );
      let serverAmount = Number(matchedPlan?.price || 0);
      let serverDays = Number(matchedPlan?.days || 0);

      if (!matchedPlan || serverAmount <= 0) {
        const lower = planNameInput.toLowerCase();
        if (lower.includes('week')) {
          serverAmount = Number(settingsObj.priceWeekly || SEED_SETTINGS.priceWeekly || 5000);
          serverDays = 7;
        } else if (lower.includes('vvip')) {
          serverAmount = Number(settingsObj.priceVvip || SEED_SETTINGS.priceVvip || 50000);
          serverDays = 30;
        } else if (lower.includes('vip')) {
          serverAmount = Number(settingsObj.priceVip || SEED_SETTINGS.priceVip || 30000);
          serverDays = 30;
        } else {
          serverAmount = Number(settingsObj.priceMonthly || SEED_SETTINGS.priceMonthly || 15000);
          serverDays = 30;
        }
      }

      serverAmount = Math.max(500, Math.round(serverAmount));
      serverDays = Math.max(1, Math.round(serverDays || inferDaysFromPlan(planNameInput) || 30));

      if (Number.isFinite(requestedAmount) && requestedAmount > 0 && requestedAmount < serverAmount) {
        sendJson(
          req,
          res,
          {
            ok: false,
            error: `Selected ${matchedPlan?.name || planNameInput} plan requires at least UGX ${serverAmount.toLocaleString()}.`,
          },
          400
        );
        return;
      }

      const finalAmount =
        Number.isFinite(requestedAmount) && requestedAmount >= serverAmount
          ? Math.round(requestedAmount)
          : serverAmount;

      const cfg = await readIntegrationsConfig(true);
      const cfgErr = validateInstaPayConfig(cfg.instapay);
      if (cfgErr) {
        sendJson(
          req,
          res,
          {
            ok: false,
            error: 'IntesaPay is not configured yet in Admin Settings. Save your IntesaPay API Key first, or pay with GosentePay.',
          },
          400
        );
        return;
      }

      const allRows = await loadPaymentsList(true);
      const normalizedPhoneKey = normalizePhoneKey(rawPhone);
      const existingRows = allRows.filter((r) => {
        const isSamePhonePendingIp =
          r.status === 'pending' &&
          (r.method === 'instapay' || Boolean(r.instaPayRef)) &&
          normalizedPhoneKey &&
          normalizePhoneKey(r.client_phone) === normalizedPhoneKey;
        return !isSamePhonePendingIp;
      });
      const shortRef = generateShortPaymentRef(existingRows);
      const rowId = crypto.randomUUID();
      const instaPayRef = `ISP-${Date.now()}-${shortRef}`;
      const resolvedEmail =
        cleanEmail || `${normalizedPhone.replace(/[^a-zA-Z0-9]/g, '') || 'fan'}@vjemma.site`;

      const sig = await signInstaPayCallbackRef(cfg.instapay.apiKey, instaPayRef);
      const origin = getRequestOrigin(req);
      const isLocalOrigin = /:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/i.test(origin);
      const callbackBase =
        origin && !isLocalOrigin
          ? `${origin}/api/intesapay/callback`
          : normalizeInstaPayCallbackDisplay(cfg.instapay.callbackUrl);
      const sep = callbackBase.includes('?') ? '&' : '?';
      const signedCallbackUrl = `${callbackBase}${sep}sig=${encodeURIComponent(sig)}`;

      const newRow: PaymentRow = {
        id: rowId,
        ref: shortRef,
        client_name: cleanName || null,
        name: cleanName || null,
        client_phone: rawPhone,
        phone: rawPhone,
        email: resolvedEmail,
        plan: String(matchedPlan?.name || planNameInput),
        amount: finalAmount,
        days: serverDays,
        method: 'instapay',
        payment_method: 'instapay',
        status: 'pending',
        expiry: 0,
        created_at: new Date().toISOString(),
        instaPayRef,
      };

      await savePaymentsList([newRow, ...existingRows]);

      let collectResult: {
        ok: boolean;
        ref: string;
        message: string;
        transactionId?: string;
        redirectUrl?: string;
      };
      try {
        collectResult = await submitInstaPayCollection(cfg.instapay, {
          phone: normalizedPhone,
          amount: finalAmount,
          email: resolvedEmail,
          name: cleanName || undefined,
          ref: instaPayRef,
          narration: `VJ EMMA ${matchedPlan?.name || planNameInput} (${serverDays} Days)`,
          callbackUrl: signedCallbackUrl,
        });
      } catch (payErr) {
        const latestRows = await loadPaymentsList(true);
        await savePaymentsList(latestRows.filter((r) => r.id !== rowId));
        throw payErr;
      }

      if (collectResult.transactionId) {
        const latestRows = await loadPaymentsList(true);
        const savedIdx = latestRows.findIndex((r) => r.id === rowId);
        if (savedIdx >= 0) {
          latestRows[savedIdx] = {
            ...latestRows[savedIdx],
            instaPayTransactionId: collectResult.transactionId,
          };
          await savePaymentsList(latestRows);
        }
      }

      sendJson(req, res, {
        ok: true,
        ref: shortRef,
        transactionRef: instaPayRef,
        amount: finalAmount,
        days: serverDays,
        currency: 'UGX',
        redirectUrl: collectResult.redirectUrl,
        message: collectResult.message,
        row: stripPublicPaymentFields(newRow),
      });
    } catch (err) {
      sendJson(
        req,
        res,
        {
          ok: false,
          error: err instanceof Error ? err.message : 'Could not initiate IntesaPay payment.',
        },
        400
      );
    }
  });

  const handleInstaPayCallback = async (req: ExpressRequest, res: ExpressResponse) => {
    if (req.method.toUpperCase() === 'GET') {
      sendJson(req, res, { ok: true, service: 'intesapay-callback', domain: 'vjemma.site' });
      return;
    }

    try {
      const rawBodyObj =
        req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
      const nestedData =
        rawBodyObj.data && typeof rawBodyObj.data === 'object'
          ? (rawBodyObj.data as Record<string, unknown>)
          : rawBodyObj.payment && typeof rawBodyObj.payment === 'object'
            ? (rawBodyObj.payment as Record<string, unknown>)
            : {};
      const capturedRawBody = (req as unknown as { rawBody?: string }).rawBody;
      const rawBodyStr =
        typeof capturedRawBody === 'string' && capturedRawBody.length > 0
          ? capturedRawBody
          : JSON.stringify(rawBodyObj);

      const eventType = String(rawBodyObj.event || rawBodyObj.type || '').trim().toLowerCase();

      const ref = String(
        nestedData.merchantReference ||
          rawBodyObj.merchantReference ||
          nestedData.reference ||
          rawBodyObj.reference ||
          nestedData.internalReference ||
          rawBodyObj.internalReference ||
          nestedData.paymentReference ||
          rawBodyObj.paymentReference ||
          nestedData.idempotencyKey ||
          rawBodyObj.idempotencyKey ||
          nestedData.merchantRef ||
          rawBodyObj.merchantRef ||
          nestedData.merchant_reference ||
          rawBodyObj.merchant_reference ||
          nestedData.ref ||
          rawBodyObj.ref ||
          req.query.ref ||
          ''
      ).trim();

      const statusRaw = String(
        nestedData.status ||
          rawBodyObj.status ||
          nestedData.paymentStatus ||
          rawBodyObj.paymentStatus ||
          nestedData.transactionStatus ||
          rawBodyObj.transactionStatus ||
          nestedData.transaction_status ||
          rawBodyObj.transaction_status ||
          nestedData.payment_status ||
          rawBodyObj.payment_status ||
          ''
      )
        .trim()
        .toLowerCase();

      const txId = String(
        nestedData.reference ||
          rawBodyObj.reference ||
          nestedData.paymentId ||
          rawBodyObj.paymentId ||
          nestedData.transactionId ||
          rawBodyObj.transactionId ||
          nestedData.transaction_id ||
          rawBodyObj.transaction_id ||
          nestedData.id ||
          rawBodyObj.id ||
          ''
      ).trim();

      const payloadAmount = Number(nestedData.amount ?? rawBodyObj.amount ?? NaN);
      const payloadCurrency = String(nestedData.currency || rawBodyObj.currency || 'UGX')
        .trim()
        .toUpperCase();

      if (!ref && !txId) {
        sendJson(req, res, { ok: true, received: true, ignored: 'missing_ref' });
        return;
      }

      const rows = await loadPaymentsList(true);
      const idx = rows.findIndex(
        (r) =>
          (ref &&
            ((r.instaPayRef && r.instaPayRef === ref) ||
              (r.instaPayTransactionId && r.instaPayTransactionId === ref) ||
              r.id === ref ||
              (r.ref && r.ref === ref))) ||
          (txId &&
            ((r.instaPayTransactionId && r.instaPayTransactionId === txId) ||
              (r.instaPayRef && r.instaPayRef === txId)))
      );

      if (idx === -1) {
        sendJson(req, res, { ok: true, approved: false, ignored: 'order_not_found' });
        return;
      }

      const existing = rows[idx];
      if (existing.status === 'approved' && existing.expiry > Date.now()) {
        sendJson(req, res, {
          ok: true,
          approved: true,
          ref: existing.ref,
          plan: existing.plan,
          expiry: existing.expiry,
        });
        return;
      }

      const cfg = await readIntegrationsConfig(true);
      const lookupRef = existing.instaPayTransactionId || existing.instaPayRef || ref;

      // Verify webhook signature (header HMAC using whsec_ signingKey OR signed callback ref) OR live GET /api/v1/payments/{ref}
      const headerSig = String(
        req.headers['x-intesapay-signature'] ||
          req.headers['intesapay-signature'] ||
          req.headers['x-webhook-signature'] ||
          req.headers['x-signature'] ||
          req.headers['x-instapay-signature'] ||
          ''
      ).trim();

      let sigVerified = false;
      if (headerSig && cfg.instapay.signingKey) {
        sigVerified = verifyInstaPayWebhookSignature(rawBodyStr, headerSig, cfg.instapay.signingKey);
      }
      if (!sigVerified) {
        const sigParam = String(req.query.sig || rawBodyObj.sig || '').trim();
        if (sigParam && cfg.instapay.apiKey) {
          const expectedSig = await signInstaPayCallbackRef(
            cfg.instapay.apiKey,
            existing.instaPayRef || lookupRef
          );
          sigVerified = timingSafeEqualStrings(sigParam, expectedSig);
        }
      }

      let upstreamCompleted = false;
      let upstreamFailed = false;
      let upstreamAmount = 0;
      let upstreamCurrency = 'UGX';
      let upstreamTxId = txId;

      if (!validateInstaPayConfig(cfg.instapay)) {
        try {
          const check = await checkInstaPayTransactionStatus(cfg.instapay, lookupRef);
          if (check.verified) {
            upstreamCompleted = check.completed;
            upstreamFailed = check.failed;
            upstreamAmount = check.amount;
            upstreamCurrency = check.currency;
            if (check.transactionId) upstreamTxId = check.transactionId;
          }
        } catch {
          // Optional upstream fallback when signature is verified
        }
      }

      const isCallbackSuccessful =
        statusRaw === 'successful' ||
        statusRaw === 'completed' ||
        statusRaw === 'success' ||
        statusRaw === 'paid' ||
        eventType === 'payment.succeeded' ||
        eventType === 'payment.successful' ||
        eventType === 'payment.completed';

      const verifiedSuccess =
        upstreamCompleted || (sigVerified && isCallbackSuccessful && !upstreamFailed);

      if (!verifiedSuccess) {
        if (!sigVerified && !upstreamCompleted) {
          sendJson(req, res, { ok: false, approved: false, error: 'Webhook verification failed.' }, 403);
          return;
        }
        sendJson(req, res, { ok: true, approved: false, status: statusRaw || eventType || 'pending' });
        return;
      }

      const effectivePaidAmount =
        upstreamCompleted && upstreamAmount > 0
          ? upstreamAmount
          : Number.isFinite(payloadAmount)
            ? payloadAmount
            : existing.amount;
      const effectiveCurrency = upstreamCompleted ? upstreamCurrency : payloadCurrency;

      if (
        effectiveCurrency !== 'UGX' ||
        effectivePaidAmount < 500 ||
        effectivePaidAmount + 1 < Number(existing.amount || 0)
      ) {
        sendJson(
          req,
          res,
          { ok: false, approved: false, error: 'Amount or currency mismatch.' },
          400
        );
        return;
      }

      const days = Math.max(1, Number(existing.days || inferDaysFromPlan(existing.plan) || 30));
      const nextExpiry = Math.max(Date.now() + days * 86400000, existing.expiry || 0);

      rows[idx] = {
        ...existing,
        status: 'approved',
        days,
        expiry: nextExpiry,
        method: 'instapay',
        payment_method: 'instapay',
        instaPayTransactionId: upstreamTxId || existing.instaPayTransactionId,
      };
      await savePaymentsList(rows);
      await bumpAppVersion();

      sendJson(req, res, {
        ok: true,
        approved: true,
        ref: existing.ref,
        plan: existing.plan,
        days,
        expiry: nextExpiry,
      });
    } catch (err) {
      sendJson(
        req,
        res,
        {
          ok: false,
          error: err instanceof Error ? err.message : 'IntesaPay callback error.',
        },
        400
      );
    }
  };

  router.get('/intesapay/callback', handleInstaPayCallback);
  router.post('/intesapay/callback', handleInstaPayCallback);
  router.get('/instapay/callback', handleInstaPayCallback);
  router.post('/instapay/callback', handleInstaPayCallback);

  router.get('/instapay/status', async (req: ExpressRequest, res: ExpressResponse) => {
    try {
      const ref = String(req.query.ref || req.query.transactionRef || '').trim();
      const result = await settleInstaPayTransaction(ref);
      sendJson(req, res, result, result.ok ? 200 : 400);
    } catch (err) {
      sendJson(
        req,
        res,
        {
          ok: false,
          approved: false,
          failed: false,
          message: err instanceof Error ? err.message : 'Could not verify IntesaPay payment.',
        },
        400
      );
    }
  });

  // =========================================================================
  // GOSENTEPAY STK PUSH DEPOSIT & AUTO-APPROVAL CALLBACK ROUTES
  // =========================================================================
  async function settleGosentePayTransaction(refOrId: string): Promise<{
    ok: boolean;
    approved: boolean;
    failed: boolean;
    row?: PaymentRow;
    message: string;
  }> {
    const key = String(refOrId || '').trim();
    if (!key) {
      return { ok: false, approved: false, failed: false, message: 'Missing transaction reference.' };
    }

    const rows = await loadPaymentsList(true);
    const idx = rows.findIndex(
      (r) =>
        (r.gosentePayRef && r.gosentePayRef === key) ||
        r.id === key ||
        (r.ref && r.ref === key)
    );
    if (idx === -1) {
      return { ok: false, approved: false, failed: false, message: 'Order not found.' };
    }

    const existing = rows[idx];
    if (existing.status === 'approved' && existing.expiry > Date.now()) {
      return { ok: true, approved: true, failed: false, row: existing, message: 'Approved.' };
    }
    if (existing.status === 'blocked') {
      return { ok: true, approved: false, failed: false, row: existing, message: 'Blocked.' };
    }

    const cfg = await readIntegrationsConfig(true);
    if (validateGosentePayConfig(cfg.gosentepay, { requireSecretKey: false })) {
      return { ok: false, approved: false, failed: false, row: existing, message: 'GosentePay not configured.' };
    }

    const token = await requestGosentePayToken(cfg.gosentepay);
    const lookupRef = existing.gosentePayRef || existing.ref || existing.id;
    const check = await checkGosentePayTransactionStatus(cfg.gosentepay, token, lookupRef);

    if (check.verified && check.completed) {
      const effectiveAmount = check.amount > 0 ? check.amount : existing.amount;
      const effectiveCurrency = check.currency || 'UGX';
      if (
        effectiveCurrency !== 'UGX' ||
        effectiveAmount < 500 ||
        effectiveAmount + 1 < Number(existing.amount || 0)
      ) {
        return {
          ok: false,
          approved: false,
          failed: true,
          row: existing,
          message: 'Paid amount or currency did not match plan price.',
        };
      }

      const days = Math.max(1, Number(existing.days || inferDaysFromPlan(existing.plan) || 30));
      const nextExpiry = Math.max(Date.now() + days * 86400000, existing.expiry || 0);
      const updatedRow: PaymentRow = {
        ...existing,
        status: 'approved',
        days,
        expiry: nextExpiry,
        method: 'gosentepay',
        payment_method: 'gosentepay',
        gosentePayTransactionId: check.transactionId || existing.gosentePayTransactionId,
      };
      rows[idx] = updatedRow;
      await savePaymentsList(rows);
      await bumpAppVersion();
      return {
        ok: true,
        approved: true,
        failed: false,
        row: updatedRow,
        message: 'GosentePay payment confirmed automatically!',
      };
    }

    if (check.verified && check.failed) {
      await savePaymentsList(rows.filter((r) => r.id !== existing.id));
      return {
        ok: true,
        approved: false,
        failed: true,
        message: 'Your GosentePay transaction was cancelled or failed on your phone. Please try again.',
      };
    }

    return {
      ok: true,
      approved: false,
      failed: false,
      row: existing,
      message: 'Waiting for phone PIN confirmation...',
    };
  }

  async function signGosentePayCallbackRef(secretKey: string, ref: string): Promise<string> {
    const serverSecret = await getSharedSessionSecretBytes();
    return crypto
      .createHmac('sha256', Buffer.concat([serverSecret, Buffer.from(`:${secretKey}`, 'utf8')]))
      .update(`gosentepay:${ref}`, 'utf8')
      .digest('hex');
  }

  router.get('/gosentepay/public-status', async (req: ExpressRequest, res: ExpressResponse) => {
    const cfg = await readIntegrationsConfig(false);
    const enabled = !validateGosentePayConfig(cfg.gosentepay, { requireSecretKey: true });
    sendJson(req, res, {
      ok: true,
      enabled,
      mode: cfg.gosentepay.mode,
    });
  });

  router.post('/gosentepay/deposit', async (req: ExpressRequest, res: ExpressResponse) => {
    try {
      const body = (req.body || {}) as {
        planName?: string;
        phone?: string;
        amount?: number;
        email?: string;
        name?: string;
      };
      const planNameInput = String(body.planName || 'VVIP').trim();
      const rawPhone = String(body.phone || '').trim();
      const normalizedPhone = normalizeUgandaPhone(rawPhone);
      const cleanEmail = String(body.email || '').trim();
      const cleanName = String(body.name || '').trim();
      const requestedAmount = Number(body.amount);

      if (!normalizedPhone || normalizedPhone.length < 9) {
        sendJson(
          req,
          res,
          { ok: false, error: 'Enter a valid Ugandan mobile money number (e.g. 0770XXXXXX).' },
          400
        );
        return;
      }

      if (body.amount !== undefined && body.amount !== null && String(body.amount).trim() !== '') {
        if (!Number.isFinite(requestedAmount) || requestedAmount < 500) {
          sendJson(
            req,
            res,
            { ok: false, error: 'Minimum amount for GosentePay is UGX 500.' },
            400
          );
          return;
        }
      }

      const catalog = await loadCatalogAll(false);
      const settingsObj = catalog.settings || {};
      const plansRaw = Array.isArray(settingsObj.paymentPlans)
        ? (settingsObj.paymentPlans as { name?: string; price?: number; days?: number }[])
        : SEED_SETTINGS.paymentPlans;

      const matchedPlan = plansRaw.find(
        (p) => String(p.name || '').trim().toLowerCase() === planNameInput.toLowerCase()
      );
      let serverAmount = Number(matchedPlan?.price || 0);
      let serverDays = Number(matchedPlan?.days || 0);

      if (!matchedPlan || serverAmount <= 0) {
        const lower = planNameInput.toLowerCase();
        if (lower.includes('week')) {
          serverAmount = Number(settingsObj.priceWeekly || SEED_SETTINGS.priceWeekly || 5000);
          serverDays = 7;
        } else if (lower.includes('vvip')) {
          serverAmount = Number(settingsObj.priceVvip || SEED_SETTINGS.priceVvip || 50000);
          serverDays = 30;
        } else if (lower.includes('vip')) {
          serverAmount = Number(settingsObj.priceVip || SEED_SETTINGS.priceVip || 30000);
          serverDays = 30;
        } else {
          serverAmount = Number(settingsObj.priceMonthly || SEED_SETTINGS.priceMonthly || 15000);
          serverDays = 30;
        }
      }

      serverAmount = Math.max(500, Math.round(serverAmount));
      serverDays = Math.max(1, Math.round(serverDays || inferDaysFromPlan(planNameInput) || 30));

      if (Number.isFinite(requestedAmount) && requestedAmount > 0 && requestedAmount < serverAmount) {
        sendJson(
          req,
          res,
          {
            ok: false,
            error: `Selected ${matchedPlan?.name || planNameInput} plan requires at least UGX ${serverAmount.toLocaleString()}.`,
          },
          400
        );
        return;
      }

      const finalAmount =
        Number.isFinite(requestedAmount) && requestedAmount >= serverAmount
          ? Math.round(requestedAmount)
          : serverAmount;

      const cfg = await readIntegrationsConfig(true);
      const cfgErr = validateGosentePayConfig(cfg.gosentepay, { requireSecretKey: true });
      if (cfgErr) {
        sendJson(
          req,
          res,
          {
            ok: false,
            error: 'GosentePay is not configured yet in Admin Settings. Please save API Key and Secret Key first.',
          },
          400
        );
        return;
      }

      const allRows = await loadPaymentsList(true);
      const normalizedPhoneKey = normalizePhoneKey(rawPhone);
      const existingRows = allRows.filter((r) => {
        const isSamePhonePendingGsp =
          r.status === 'pending' &&
          (r.method === 'gosentepay' || Boolean(r.gosentePayRef)) &&
          normalizedPhoneKey &&
          normalizePhoneKey(r.client_phone) === normalizedPhoneKey;
        return !isSamePhonePendingGsp;
      });
      const shortRef = generateShortPaymentRef(existingRows);
      const rowId = crypto.randomUUID();
      const gosentePayRef = `GSP-${Date.now()}-${shortRef}`;
      const resolvedEmail =
        cleanEmail || `${normalizedPhone.replace(/[^a-zA-Z0-9]/g, '') || 'fan'}@vjemma.site`;

      const sig = await signGosentePayCallbackRef(cfg.gosentepay.secretKey, gosentePayRef);
      const origin = getRequestOrigin(req);
      const isLocalOrigin = /:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/i.test(origin);
      const callbackBase =
        origin && !isLocalOrigin
          ? `${origin}/api/gosentepay/callback`
          : normalizeGosentePayCallbackDisplay(cfg.gosentepay.callbackUrl);
      const sep = callbackBase.includes('?') ? '&' : '?';
      const signedCallbackUrl = `${callbackBase}${sep}sig=${encodeURIComponent(sig)}`;

      const token = await requestGosentePayToken(cfg.gosentepay);

      const newRow: PaymentRow = {
        id: rowId,
        ref: shortRef,
        client_name: cleanName || null,
        name: cleanName || null,
        client_phone: rawPhone,
        phone: rawPhone,
        email: resolvedEmail,
        plan: String(matchedPlan?.name || planNameInput),
        amount: finalAmount,
        days: serverDays,
        method: 'gosentepay',
        payment_method: 'gosentepay',
        status: 'pending',
        expiry: 0,
        created_at: new Date().toISOString(),
        gosentePayRef,
      };

      await savePaymentsList([newRow, ...existingRows]);

      let depositResult: { ok: boolean; ref: string; message: string; transactionId?: string };
      try {
        depositResult = await submitGosentePayDeposit(cfg.gosentepay, token, {
          phone: normalizedPhone,
          amount: finalAmount,
          email: resolvedEmail,
          ref: gosentePayRef,
          callbackUrl: signedCallbackUrl,
        });
      } catch (stkErr) {
        // Roll back unsent pending order so customer isn't stuck waiting on a failed STK push
        const latestRows = await loadPaymentsList(true);
        await savePaymentsList(latestRows.filter((r) => r.id !== rowId));
        throw stkErr;
      }

      if (depositResult.transactionId) {
        const latestRows = await loadPaymentsList(true);
        const savedIdx = latestRows.findIndex((r) => r.id === rowId);
        if (savedIdx >= 0) {
          latestRows[savedIdx] = {
            ...latestRows[savedIdx],
            gosentePayTransactionId: depositResult.transactionId,
          };
          await savePaymentsList(latestRows);
        }
      }

      sendJson(req, res, {
        ok: true,
        ref: shortRef,
        transactionRef: gosentePayRef,
        amount: finalAmount,
        days: serverDays,
        currency: 'UGX',
        message: depositResult.message,
        row: stripPublicPaymentFields(newRow),
      });
    } catch (err) {
      sendJson(
        req,
        res,
        {
          ok: false,
          error: err instanceof Error ? err.message : 'Could not initiate GosentePay STK push.',
        },
        400
      );
    }
  });

  const handleGosentePayCallback = async (req: ExpressRequest, res: ExpressResponse) => {
    if (req.method.toUpperCase() === 'GET') {
      sendJson(req, res, { ok: true, service: 'gosentepay-callback', domain: 'vjemma.site' });
      return;
    }

    try {
      const rawBody = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const nestedData =
        rawBody.data && typeof rawBody.data === 'object'
          ? (rawBody.data as Record<string, unknown>)
          : {};

      const ref = String(
        nestedData.ref ||
          rawBody.ref ||
          nestedData.tx_ref ||
          rawBody.tx_ref ||
          nestedData.merchant_reference ||
          rawBody.merchant_reference ||
          nestedData.order_id ||
          rawBody.order_id ||
          nestedData.reference ||
          rawBody.reference ||
          req.query.ref ||
          ''
      ).trim();

      const statusRaw = String(
        nestedData.status ||
          rawBody.status ||
          nestedData.transaction_status ||
          rawBody.transaction_status ||
          nestedData.payment_status ||
          rawBody.payment_status ||
          nestedData.state ||
          rawBody.state ||
          ''
      )
        .trim()
        .toLowerCase();

      const txId = String(
        nestedData.transaction_id ||
          rawBody.transaction_id ||
          nestedData.id ||
          rawBody.id ||
          ''
      ).trim();

      const payloadAmount = Number(nestedData.amount ?? rawBody.amount ?? NaN);
      const payloadCurrency = String(
        nestedData.currency || rawBody.currency || 'UGX'
      )
        .trim()
        .toUpperCase();

      if (!ref && !txId) {
        sendJson(req, res, { ok: false, error: 'Missing transaction ref.' }, 400);
        return;
      }

      const rows = await loadPaymentsList(true);
      const idx = rows.findIndex(
        (r) =>
          (ref &&
            ((r.gosentePayRef && r.gosentePayRef === ref) ||
              r.id === ref ||
              (r.ref && r.ref === ref))) ||
          (txId && r.gosentePayTransactionId && r.gosentePayTransactionId === txId)
      );

      if (idx === -1) {
        sendJson(req, res, { ok: true, approved: false, ignored: 'order_not_found' });
        return;
      }

      const existing = rows[idx];
      if (existing.status === 'approved' && existing.expiry > Date.now()) {
        sendJson(req, res, {
          ok: true,
          approved: true,
          ref: existing.ref,
          plan: existing.plan,
          expiry: existing.expiry,
        });
        return;
      }

      const cfg = await readIntegrationsConfig(true);
      const lookupRef = existing.gosentePayRef || ref;

      // Require cryptographic callback signature OR live upstream verification from GosentePay
      let sigVerified = false;
      const sigParam = String(req.query.sig || rawBody.sig || '').trim();
      if (sigParam && cfg.gosentepay.secretKey) {
        const expectedSig = await signGosentePayCallbackRef(cfg.gosentepay.secretKey, lookupRef);
        sigVerified = timingSafeEqualStrings(sigParam, expectedSig);
      }

      let upstreamCompleted = false;
      let upstreamFailed = false;
      let upstreamAmount = 0;
      let upstreamCurrency = 'UGX';
      let upstreamTxId = txId;

      if (!validateGosentePayConfig(cfg.gosentepay, { requireSecretKey: false })) {
        try {
          const token = await requestGosentePayToken(cfg.gosentepay);
          const check = await checkGosentePayTransactionStatus(cfg.gosentepay, token, lookupRef);
          if (check.verified) {
            upstreamCompleted = check.completed;
            upstreamFailed = check.failed;
            upstreamAmount = check.amount;
            upstreamCurrency = check.currency;
            if (check.transactionId) upstreamTxId = check.transactionId;
          }
        } catch {
          // Live status endpoint optional fallback when HMAC signature is verified
        }
      }

      const isCallbackSuccessful =
        statusRaw === 'successful' ||
        statusRaw === 'completed' ||
        statusRaw === 'success' ||
        statusRaw === 'paid';

      const verifiedSuccess =
        upstreamCompleted || (sigVerified && isCallbackSuccessful && !upstreamFailed);

      if (!verifiedSuccess) {
        if (!sigVerified && !upstreamCompleted) {
          sendJson(req, res, { ok: false, approved: false, error: 'Callback verification failed.' }, 403);
          return;
        }
        sendJson(req, res, { ok: true, approved: false, status: statusRaw || 'pending' });
        return;
      }

      const effectivePaidAmount =
        upstreamCompleted && upstreamAmount > 0
          ? upstreamAmount
          : Number.isFinite(payloadAmount)
            ? payloadAmount
            : existing.amount;
      const effectiveCurrency = upstreamCompleted ? upstreamCurrency : payloadCurrency;

      if (
        effectiveCurrency !== 'UGX' ||
        effectivePaidAmount < 500 ||
        effectivePaidAmount + 1 < Number(existing.amount || 0)
      ) {
        sendJson(
          req,
          res,
          { ok: false, approved: false, error: 'Amount or currency mismatch.' },
          400
        );
        return;
      }

      const days = Math.max(1, Number(existing.days || inferDaysFromPlan(existing.plan) || 30));
      const nextExpiry = Math.max(Date.now() + days * 86400000, existing.expiry || 0);

      rows[idx] = {
        ...existing,
        status: 'approved',
        days,
        expiry: nextExpiry,
        method: 'gosentepay',
        payment_method: 'gosentepay',
        gosentePayTransactionId: upstreamTxId || existing.gosentePayTransactionId,
      };
      await savePaymentsList(rows);
      await bumpAppVersion();

      sendJson(req, res, {
        ok: true,
        approved: true,
        ref: existing.ref,
        plan: existing.plan,
        days,
        expiry: nextExpiry,
      });
    } catch (err) {
      sendJson(
        req,
        res,
        {
          ok: false,
          error: err instanceof Error ? err.message : 'Callback processing error.',
        },
        400
      );
    }
  };

  router.get('/gosentepay/callback', handleGosentePayCallback);
  router.post('/gosentepay/callback', handleGosentePayCallback);

  // =========================================================================
  // COMMENTS (NAME + COMMENT + TIME + LIKES + ADMIN DELETE) — R2 ONLY
  // =========================================================================
  router.post('/comments', async (req: ExpressRequest, res: ExpressResponse) => {
    try {
      const body = (req.body || {}) as {
        itemId?: string;
        author?: string;
        text?: string;
      };
      const itemId = String(body.itemId || '').trim().slice(0, 120);
      const author = String(body.author || 'Guest').trim().slice(0, 60) || 'Guest';
      const text = String(body.text || '').trim().slice(0, 800);
      if (!itemId || !text) {
        sendJson(req, res, { ok: false, error: 'Comment text and movie id are required.' }, 400);
        return;
      }

      const ownerKey = await resolveOwnerKey(req, res, true);
      const existingSocial =
        (await readPublicDoc<{
          likes?: Record<string, unknown>;
          comments?: Record<string, StoredCommentItem[]>;
        }>(R2_KEYS.social, 'social_v1.json', true)) || {};

      const existingComments = { ...(existingSocial.comments || {}) };
      const itemList = Array.isArray(existingComments[itemId]) ? [...existingComments[itemId]] : [];
      const newComment: StoredCommentItem = {
        id: `cmt_${crypto.randomUUID()}`,
        author,
        text,
        time: Date.now(),
        likesCount: 0,
        likedBy: [],
        userKey: ownerKey,
      };
      itemList.push(newComment);
      existingComments[itemId] = itemList;

      const saved = await writePublicDoc(R2_KEYS.social, 'social_v1.json', {
        version: 1,
        updatedAt: Date.now(),
        likes: existingSocial.likes || {},
        comments: existingComments,
      });
      if (!saved) {
        sendJson(
          req,
          res,
          { ok: false, error: 'Failed to save comment directly to Cloudflare R2.' },
          500
        );
        return;
      }

      const highlights = await recordStatsActivity({
        commentUserKey: ownerKey,
        displayName: author,
      }).catch(() => null);
      await bumpAppVersion();

      sendJson(req, res, {
        ok: true,
        comment: newComment,
        comments: itemList,
        ...(highlights ? { topFans: highlights.topFans } : {}),
      });
    } catch (err) {
      sendJson(
        req,
        res,
        { ok: false, error: err instanceof Error ? err.message : 'Failed to post comment.' },
        400
      );
    }
  });

  router.post('/comments/like', async (req: ExpressRequest, res: ExpressResponse) => {
    try {
      const body = (req.body || {}) as {
        itemId?: string;
        commentId?: string;
        index?: number;
      };
      const itemId = String(body.itemId || '').trim().slice(0, 120);
      const commentId = String(body.commentId || '').trim();
      const index = Number(body.index ?? -1);
      if (!itemId) {
        sendJson(req, res, { ok: false, error: 'Movie id is required.' }, 400);
        return;
      }
      const ownerKey = await resolveOwnerKey(req, res, true);
      const existingSocial =
        (await readPublicDoc<{
          likes?: Record<string, unknown>;
          comments?: Record<string, StoredCommentItem[]>;
        }>(R2_KEYS.social, 'social_v1.json', true)) || {};

      const existingComments = { ...(existingSocial.comments || {}) };
      const itemList = Array.isArray(existingComments[itemId]) ? [...existingComments[itemId]] : [];
      const targetIdx = commentId
        ? itemList.findIndex((c) => c.id === commentId)
        : index >= 0 && index < itemList.length
          ? index
          : -1;
      if (targetIdx === -1) {
        sendJson(req, res, { ok: false, error: 'Comment not found.' }, 404);
        return;
      }

      const prev = itemList[targetIdx];
      const prevLikedBy = Array.isArray(prev.likedBy) ? [...prev.likedBy] : [];
      const already = prevLikedBy.includes(ownerKey);
      const nextLikedBy = already
        ? prevLikedBy.filter((k) => k !== ownerKey)
        : [...prevLikedBy, ownerKey];
      itemList[targetIdx] = {
        ...prev,
        id: prev.id || `cmt_${targetIdx}_${prev.time}`,
        likedBy: nextLikedBy,
        likesCount: nextLikedBy.length,
      };
      existingComments[itemId] = itemList;

      const saved = await writePublicDoc(R2_KEYS.social, 'social_v1.json', {
        version: 1,
        updatedAt: Date.now(),
        likes: existingSocial.likes || {},
        comments: existingComments,
      });
      if (!saved) {
        sendJson(req, res, { ok: false, error: 'Failed to save like to Cloudflare R2.' }, 500);
        return;
      }

      sendJson(req, res, { ok: true, comments: itemList });
    } catch (err) {
      sendJson(
        req,
        res,
        { ok: false, error: err instanceof Error ? err.message : 'Failed to like comment.' },
        400
      );
    }
  });

  router.delete('/comments', async (req: ExpressRequest, res: ExpressResponse) => {
    try {
      const auth = await verifyAdminToken(req);
      if (!auth.ok) {
        sendJson(req, res, { ok: false, error: 'Admin authentication required.' }, 401);
        return;
      }
      const body = (req.body || {}) as {
        itemId?: string;
        commentId?: string;
        index?: number;
      };
      const itemId = String(body.itemId || req.query.itemId || '').trim().slice(0, 120);
      const commentId = String(body.commentId || req.query.commentId || '').trim();
      const index = Number(body.index ?? req.query.index ?? -1);
      if (!itemId) {
        sendJson(req, res, { ok: false, error: 'Movie id is required.' }, 400);
        return;
      }

      const existingSocial =
        (await readPublicDoc<{
          likes?: Record<string, unknown>;
          comments?: Record<string, StoredCommentItem[]>;
        }>(R2_KEYS.social, 'social_v1.json', true)) || {};

      const existingComments = { ...(existingSocial.comments || {}) };
      const itemList = Array.isArray(existingComments[itemId]) ? [...existingComments[itemId]] : [];
      const nextList = commentId
        ? itemList.filter((c, i) => (c.id ? c.id !== commentId : i !== index))
        : index >= 0 && index < itemList.length
          ? itemList.filter((_, i) => i !== index)
          : itemList;

      existingComments[itemId] = nextList;
      const saved = await writePublicDoc(R2_KEYS.social, 'social_v1.json', {
        version: 1,
        updatedAt: Date.now(),
        likes: existingSocial.likes || {},
        comments: existingComments,
      });
      if (!saved) {
        sendJson(req, res, { ok: false, error: 'Failed to delete comment from Cloudflare R2.' }, 500);
        return;
      }
      await bumpAppVersion();
      sendJson(req, res, { ok: true, comments: nextList });
    } catch (err) {
      sendJson(
        req,
        res,
        { ok: false, error: err instanceof Error ? err.message : 'Failed to delete comment.' },
        400
      );
    }
  });

  // =========================================================================
  // MOVIE REQUEST WALL (PUBLIC WALL + LIKES + ADMIN STATUS) — R2 ONLY
  // =========================================================================
  router.get('/requests', async (req: ExpressRequest, res: ExpressResponse) => {
    const doc = await loadRequestsDoc(true).catch(() => ({ requests: [] }));
    sendJson(req, res, { ok: true, requests: doc.requests });
  });

  router.post('/requests', async (req: ExpressRequest, res: ExpressResponse) => {
    try {
      const body = (req.body || {}) as {
        title?: string;
        message?: string;
        requesterName?: string;
      };
      const title = String(body.title || '').trim().slice(0, 120);
      const message = String(body.message || '').trim().slice(0, 500);
      const requesterName = String(body.requesterName || 'Customer').trim().slice(0, 60) || 'Customer';
      if (!title) {
        sendJson(req, res, { ok: false, error: 'Please enter the Movie / Series Name.' }, 400);
        return;
      }
      const ownerKey = await resolveOwnerKey(req, res, true);
      const doc = await loadRequestsDoc(true);
      const now = Date.now();
      const newReq: StoredMovieRequest = {
        id: `req_${crypto.randomUUID()}`,
        title,
        message,
        requesterName,
        userKey: ownerKey,
        status: 'pending',
        likesCount: 0,
        likedBy: [],
        createdAt: now,
        updatedAt: now,
      };
      const nextRequests = [newReq, ...doc.requests].slice(0, 300);
      const saved = await saveRequestsDoc(nextRequests);
      if (!saved) {
        sendJson(
          req,
          res,
          { ok: false, error: 'Failed to save movie request directly to Cloudflare R2.' },
          500
        );
        return;
      }
      await bumpAppVersion();
      sendJson(req, res, { ok: true, request: newReq, requests: nextRequests }, 201);
    } catch (err) {
      sendJson(
        req,
        res,
        { ok: false, error: err instanceof Error ? err.message : 'Failed to submit movie request.' },
        400
      );
    }
  });

  router.post('/requests/:id/like', async (req: ExpressRequest, res: ExpressResponse) => {
    try {
      const reqId = String(req.params.id || '').trim();
      if (!reqId) {
        sendJson(req, res, { ok: false, error: 'Request ID is required.' }, 400);
        return;
      }
      const ownerKey = await resolveOwnerKey(req, res, true);
      const doc = await loadRequestsDoc(true);
      const idx = doc.requests.findIndex((r) => r.id === reqId);
      if (idx === -1) {
        sendJson(req, res, { ok: false, error: 'Movie request not found.' }, 404);
        return;
      }
      const prev = doc.requests[idx];
      const likedBy = Array.isArray(prev.likedBy) ? [...prev.likedBy] : [];
      const already = likedBy.includes(ownerKey);
      const nextLikedBy = already ? likedBy.filter((k) => k !== ownerKey) : [...likedBy, ownerKey];
      const updated: StoredMovieRequest = {
        ...prev,
        likedBy: nextLikedBy,
        likesCount: nextLikedBy.length,
        updatedAt: Date.now(),
      };
      const nextRequests = [...doc.requests];
      nextRequests[idx] = updated;

      const saved = await saveRequestsDoc(nextRequests);
      if (!saved) {
        sendJson(req, res, { ok: false, error: 'Failed to save like directly to Cloudflare R2.' }, 500);
        return;
      }
      sendJson(req, res, { ok: true, request: updated, requests: nextRequests });
    } catch (err) {
      sendJson(
        req,
        res,
        { ok: false, error: err instanceof Error ? err.message : 'Failed to like request.' },
        400
      );
    }
  });

  router.patch('/requests/:id', async (req: ExpressRequest, res: ExpressResponse) => {
    try {
      const auth = await verifyAdminToken(req);
      if (!auth.ok) {
        sendJson(req, res, { ok: false, error: 'Admin authentication required.' }, 401);
        return;
      }
      const reqId = String(req.params.id || '').trim();
      const body = (req.body || {}) as { status?: string };
      const status =
        body.status === 'working' || body.status === 'added' ? body.status : 'pending';

      const doc = await loadRequestsDoc(true);
      const idx = doc.requests.findIndex((r) => r.id === reqId);
      if (idx === -1) {
        sendJson(req, res, { ok: false, error: 'Movie request not found.' }, 404);
        return;
      }
      const prev = doc.requests[idx];
      const updated: StoredMovieRequest = {
        ...prev,
        status,
        updatedAt: Date.now(),
      };
      const nextRequests = [...doc.requests];
      nextRequests[idx] = updated;

      const saved = await saveRequestsDoc(nextRequests);
      if (!saved) {
        sendJson(req, res, { ok: false, error: 'Failed to update request in Cloudflare R2.' }, 500);
        return;
      }
      if (status === 'added' && prev.status !== 'added') {
        await pushNotificationEntry({
          type: 'request_added',
          title: 'Requested Movie Added ✅',
          message: `✅ Added: "${prev.title}" requested by ${prev.requesterName || 'Customer'} is now on VJ Emma!`,
          requestId: prev.id,
          targetUserKey: prev.userKey,
        });
      }
      await bumpAppVersion();
      sendJson(req, res, { ok: true, request: updated, requests: nextRequests });
    } catch (err) {
      sendJson(
        req,
        res,
        { ok: false, error: err instanceof Error ? err.message : 'Failed to update request.' },
        400
      );
    }
  });

  router.delete('/requests/:id', async (req: ExpressRequest, res: ExpressResponse) => {
    try {
      const auth = await verifyAdminToken(req);
      if (!auth.ok) {
        sendJson(req, res, { ok: false, error: 'Admin authentication required.' }, 401);
        return;
      }
      const reqId = String(req.params.id || '').trim();
      const doc = await loadRequestsDoc(true);
      const nextRequests = doc.requests.filter((r) => r.id !== reqId);
      const saved = await saveRequestsDoc(nextRequests);
      if (!saved) {
        sendJson(req, res, { ok: false, error: 'Failed to delete request from Cloudflare R2.' }, 500);
        return;
      }
      await bumpAppVersion();
      sendJson(req, res, { ok: true, requests: nextRequests });
    } catch (err) {
      sendJson(
        req,
        res,
        { ok: false, error: err instanceof Error ? err.message : 'Failed to delete request.' },
        400
      );
    }
  });

  // =========================================================================
  // NOTIFICATIONS, COMING SOON ALERTS, STATS (TRENDING TODAY & TOP FANS)
  // =========================================================================
  router.get('/notifications', async (req: ExpressRequest, res: ExpressResponse) => {
    const ownerKey = await resolveOwnerKey(req, res, false);
    const doc = await loadNotificationsDoc(true).catch(() => ({
      notifications: [],
      comingSoonAlerts: {},
    }));
    const comingSoonAlertIds = ownerKey
      ? Object.entries(doc.comingSoonAlerts || {})
          .filter(([, keys]) => Array.isArray(keys) && keys.includes(ownerKey))
          .map(([movieId]) => movieId)
      : [];
    sendJson(req, res, {
      ok: true,
      notifications: doc.notifications,
      comingSoonAlertIds,
    });
  });

  router.post('/coming-soon/notify', async (req: ExpressRequest, res: ExpressResponse) => {
    try {
      const body = (req.body || {}) as { movieId?: string; title?: string };
      const movieId = String(body.movieId || '').trim().slice(0, 120);
      if (!movieId) {
        sendJson(req, res, { ok: false, error: 'Missing movieId.' }, 400);
        return;
      }
      const ownerKey = await resolveOwnerKey(req, res, true);
      const doc = await loadNotificationsDoc(true);
      const alertsMap = { ...(doc.comingSoonAlerts || {}) };
      const existingKeys = Array.isArray(alertsMap[movieId]) ? [...alertsMap[movieId]] : [];
      const already = existingKeys.includes(ownerKey);
      const nextKeys = already
        ? existingKeys.filter((k) => k !== ownerKey)
        : [...existingKeys, ownerKey];
      alertsMap[movieId] = nextKeys;

      const saved = await writePublicDoc<NotificationsDoc>(
        R2_KEYS.notifications,
        'notifications_v1.json',
        {
          version: 1,
          updatedAt: Date.now(),
          notifications: doc.notifications,
          comingSoonAlerts: alertsMap,
        }
      );
      if (!saved) {
        sendJson(req, res, { ok: false, error: 'Failed to save alert preference to R2.' }, 500);
        return;
      }
      const comingSoonAlertIds = Object.entries(alertsMap)
        .filter(([, keys]) => Array.isArray(keys) && keys.includes(ownerKey))
        .map(([id]) => id);
      sendJson(req, res, {
        ok: true,
        subscribed: !already,
        comingSoonAlertIds,
      });
    } catch (err) {
      sendJson(
        req,
        res,
        { ok: false, error: err instanceof Error ? err.message : 'Failed to toggle alert.' },
        400
      );
    }
  });

  router.post('/stats/download', async (req: ExpressRequest, res: ExpressResponse) => {
    try {
      const body = (req.body || {}) as { itemId?: string; displayName?: string };
      const itemId = String(body.itemId || '').trim().slice(0, 120);
      if (!itemId) {
        sendJson(req, res, { ok: false, error: 'itemId is required.' }, 400);
        return;
      }
      const ownerKey = await resolveOwnerKey(req, res, true);
      const displayName = String(body.displayName || '').trim().slice(0, 60);
      const highlights = await recordStatsActivity({
        downloadItemId: itemId,
        downloadUserKey: ownerKey,
        displayName,
      });
      sendJson(req, res, { ok: true, ...highlights });
    } catch {
      sendJson(req, res, { ok: true });
    }
  });

  router.get('/highlights', async (req: ExpressRequest, res: ExpressResponse) => {
    const stats = await loadStatsDoc(false).catch(() => ({
      dailyDownloads: {},
      totalDownloads: {},
      userActivity: {},
    }));
    sendJson(req, res, { ok: true, ...buildHighlightsFromStats(stats) });
  });

  // =========================================================================
  // SERVER-SIDE USER & UPLOAD STATE (ALL CLOUDFLARE R2 — NO LOCAL STORAGE)
  // =========================================================================
  router.get('/watch-progress', async (req: ExpressRequest, res: ExpressResponse) => {
    const mediaKey = String(req.query.mediaKey || '').trim().slice(0, 400);
    if (!mediaKey) {
      sendJson(req, res, { ok: true, timeSec: 0, durationSec: 0 });
      return;
    }
    const ownerKey = await resolveOwnerKey(req, res, false);
    if (!ownerKey) {
      sendJson(req, res, { ok: true, timeSec: 0, durationSec: 0 });
      return;
    }
    const doc = await readPublicDoc<WatchProgressDoc>(
      R2_KEYS.watchProgress,
      'watch_progress_v1.json',
      false
    ).catch(() => null);
    const saved = doc?.byOwner?.[ownerKey]?.[mediaKey];
    sendJson(req, res, {
      ok: true,
      timeSec: saved?.timeSec || 0,
      durationSec: saved?.durationSec || 0,
    });
  });

  router.get('/watch-progress/list', async (req: ExpressRequest, res: ExpressResponse) => {
    const ownerKey = await resolveOwnerKey(req, res, false);
    if (!ownerKey) {
      sendJson(req, res, { ok: true, entries: [] });
      return;
    }
    const doc = await readPublicDoc<WatchProgressDoc>(
      R2_KEYS.watchProgress,
      'watch_progress_v1.json',
      false
    ).catch(() => null);
    const userMap = doc?.byOwner?.[ownerKey] || {};
    const entries = Object.values(userMap).sort(
      (a, b) => Number(b.updatedAt || 0) - Number(a.updatedAt || 0)
    );
    sendJson(req, res, { ok: true, entries });
  });

  router.post('/watch-progress', async (req: ExpressRequest, res: ExpressResponse) => {
    const body = (req.body || {}) as {
      mediaKey?: string;
      itemId?: string;
      kind?: 'movie' | 'episode';
      seasonId?: string;
      episodeId?: string;
      episodeNumber?: number;
      title?: string;
      poster?: string;
      timeSec?: number;
      durationSec?: number;
    };
    const mediaKey = String(body.mediaKey || '').trim().slice(0, 400);
    const timeSec = Number(body.timeSec || 0);
    const durationSec = Number(body.durationSec || 0);
    if (!mediaKey || !Number.isFinite(timeSec) || timeSec < 0) {
      sendJson(req, res, { ok: false, error: 'Invalid watch progress parameters.' }, 400);
      return;
    }
    const ownerKey = await resolveOwnerKey(req, res, true);
    const doc =
      (await readPublicDoc<WatchProgressDoc>(
        R2_KEYS.watchProgress,
        'watch_progress_v1.json',
        true
      )) || { version: 1, byOwner: {} };

    const byOwner = { ...(doc.byOwner || {}) };
    const prevUserMap = { ...(byOwner[ownerKey] || {}) };
    const existingEntry = prevUserMap[mediaKey];
    prevUserMap[mediaKey] = {
      mediaKey,
      itemId: String(body.itemId || existingEntry?.itemId || mediaKey).slice(0, 120),
      kind: body.kind === 'episode' || existingEntry?.kind === 'episode' ? 'episode' : 'movie',
      ...(body.seasonId || existingEntry?.seasonId
        ? { seasonId: String(body.seasonId || existingEntry?.seasonId).slice(0, 120) }
        : {}),
      ...(body.episodeId || existingEntry?.episodeId
        ? { episodeId: String(body.episodeId || existingEntry?.episodeId).slice(0, 120) }
        : {}),
      ...(Number.isFinite(Number(body.episodeNumber ?? existingEntry?.episodeNumber))
        ? { episodeNumber: Number(body.episodeNumber ?? existingEntry?.episodeNumber) }
        : {}),
      title: String(body.title || existingEntry?.title || '').slice(0, 160),
      poster: String(body.poster || existingEntry?.poster || '').slice(0, 400),
      timeSec: Math.max(0, timeSec),
      durationSec: Number.isFinite(durationSec) && durationSec > 0 ? durationSec : 0,
      updatedAt: Date.now(),
    };
    byOwner[ownerKey] = prevUserMap;

    const saved = await writePublicDoc<WatchProgressDoc>(
      R2_KEYS.watchProgress,
      'watch_progress_v1.json',
      { version: 1, updatedAt: Date.now(), byOwner }
    );
    if (!saved) {
      sendJson(req, res, { ok: false, error: 'Failed to save watch progress to R2.' }, 500);
      return;
    }
    sendJson(req, res, { ok: true, entry: prevUserMap[mediaKey] });
  });

  router.get('/my-list', async (req: ExpressRequest, res: ExpressResponse) => {
    const ownerKey = await resolveOwnerKey(req, res, false);
    if (!ownerKey) {
      sendJson(req, res, { ok: true, items: [] });
      return;
    }
    const doc = await readPublicDoc<UserListsDoc>(
      R2_KEYS.userLists,
      'user_lists_v1.json',
      false
    ).catch(() => null);
    const items = doc?.lists?.[ownerKey];
    sendJson(req, res, { ok: true, items: Array.isArray(items) ? items : [] });
  });

  router.post('/my-list/toggle', async (req: ExpressRequest, res: ExpressResponse) => {
    try {
      const body = (req.body || {}) as { itemId?: string };
      const itemId = String(body.itemId || '').trim().slice(0, 120);
      if (!itemId) {
        sendJson(req, res, { ok: false, error: 'itemId is required.' }, 400);
        return;
      }
      const ownerKey = await resolveOwnerKey(req, res, true);
      const doc =
        (await readPublicDoc<UserListsDoc>(R2_KEYS.userLists, 'user_lists_v1.json', true)) || {
          version: 1,
          lists: {},
        };
      const lists = { ...(doc.lists || {}) };
      const prev = Array.isArray(lists[ownerKey]) ? [...lists[ownerKey]] : [];
      const exists = prev.includes(itemId);
      const next = exists ? prev.filter((id) => id !== itemId) : [itemId, ...prev].slice(0, 200);
      lists[ownerKey] = next;

      const saved = await writePublicDoc<UserListsDoc>(R2_KEYS.userLists, 'user_lists_v1.json', {
        version: 1,
        updatedAt: Date.now(),
        lists,
      });
      if (!saved) {
        sendJson(req, res, { ok: false, error: 'Failed to save My List to Cloudflare R2.' }, 500);
        return;
      }
      sendJson(req, res, { ok: true, saved: !exists, items: next });
    } catch (err) {
      sendJson(
        req,
        res,
        { ok: false, error: err instanceof Error ? err.message : 'Failed to update My List.' },
        400
      );
    }
  });

  router.get('/user/cart', async (req: ExpressRequest, res: ExpressResponse) => {
    const ownerKey = await resolveOwnerKey(req, res, false);
    if (!ownerKey) {
      sendJson(req, res, { ok: true, items: [] });
      return;
    }
    const doc = await readPublicDoc<UserListsDoc>(
      R2_KEYS.userLists,
      'user_lists_v1.json',
      false
    ).catch(() => null);
    const items = doc?.lists?.[ownerKey];
    sendJson(req, res, { ok: true, items: Array.isArray(items) ? items : [] });
  });

  router.post('/user/cart', async (req: ExpressRequest, res: ExpressResponse) => {
    const body = (req.body || {}) as { items?: unknown };
    const cleanItems = Array.isArray(body.items)
      ? body.items
          .map((x) => String(x || '').trim().slice(0, 120))
          .filter(Boolean)
          .slice(0, 100)
      : [];
    const ownerKey = await resolveOwnerKey(req, res, true);
    const doc =
      (await readPublicDoc<UserListsDoc>(R2_KEYS.userLists, 'user_lists_v1.json', true)) || {
        version: 1,
        lists: {},
      };
    const lists = { ...(doc.lists || {}), [ownerKey]: cleanItems };
    const saved = await writePublicDoc<UserListsDoc>(R2_KEYS.userLists, 'user_lists_v1.json', {
      version: 1,
      updatedAt: Date.now(),
      lists,
    });
    if (!saved) {
      sendJson(req, res, { ok: false, error: 'Failed to save list to Cloudflare R2.' }, 500);
      return;
    }
    sendJson(req, res, { ok: true, items: cleanItems });
  });



  router.get('/upload/resume', async (req: ExpressRequest, res: ExpressResponse) => {
    const auth = await verifyAdminToken(req);
    if (!auth.ok) {
      sendJson(req, res, { ok: false, error: 'Admin authentication required.' }, 401);
      return;
    }
    const fp = String(req.query.fingerprint || '').trim().slice(0, 200);
    if (!fp) {
      sendJson(req, res, { ok: true, resume: null });
      return;
    }
    const doc = await readPrivateDoc<UploadResumesDoc>(
      R2_KEYS.uploadResumes,
      'upload_resumes_v1.json',
      false
    ).catch(() => null);
    const resume = doc?.resumes?.[fp] || null;
    sendJson(req, res, { ok: true, resume });
  });

  router.post('/upload/resume', async (req: ExpressRequest, res: ExpressResponse) => {
    const auth = await verifyAdminToken(req);
    if (!auth.ok) {
      sendJson(req, res, { ok: false, error: 'Admin authentication required.' }, 401);
      return;
    }
    const body = (req.body || {}) as Record<string, unknown>;
    const fp = String(body.fingerprint || '').trim().slice(0, 200);
    const key = String(body.key || '').trim();
    const uploadId = String(body.uploadId || '').trim();
    if (!fp || !key || !uploadId) {
      sendJson(req, res, { ok: false, error: 'Missing resume fingerprint, key, or uploadId.' }, 400);
      return;
    }
    const doc =
      (await readPrivateDoc<UploadResumesDoc>(
        R2_KEYS.uploadResumes,
        'upload_resumes_v1.json',
        true
      )) || { version: 1, resumes: {} };
    const resumes = { ...(doc.resumes || {}) };
    resumes[fp] = {
      key,
      uploadId,
      publicUrl: String(body.publicUrl || ''),
      totalSize: Number(body.totalSize || 0),
      totalParts: Number(body.totalParts || 0),
      chunkSize: Number(body.chunkSize || 0),
      completedParts: Array.isArray(body.completedParts) ? body.completedParts : [],
      updatedAt: Date.now(),
    };
    await writePrivateDoc<UploadResumesDoc>(
      R2_KEYS.uploadResumes,
      'upload_resumes_v1.json',
      { version: 1, updatedAt: Date.now(), resumes }
    );
    sendJson(req, res, { ok: true });
  });

  router.delete('/upload/resume', async (req: ExpressRequest, res: ExpressResponse) => {
    const auth = await verifyAdminToken(req);
    if (!auth.ok) {
      sendJson(req, res, { ok: false, error: 'Admin authentication required.' }, 401);
      return;
    }
    const fp = String(req.query.fingerprint || '').trim().slice(0, 200);
    if (fp) {
      const doc = await readPrivateDoc<UploadResumesDoc>(
        R2_KEYS.uploadResumes,
        'upload_resumes_v1.json',
        true
      ).catch(() => null);
      if (doc?.resumes?.[fp]) {
        const resumes = { ...doc.resumes };
        delete resumes[fp];
        await writePrivateDoc<UploadResumesDoc>(
          R2_KEYS.uploadResumes,
          'upload_resumes_v1.json',
          { version: 1, updatedAt: Date.now(), resumes }
        ).catch(() => {});
      }
    }
    sendJson(req, res, { ok: true });
  });

  // =========================================================================
  // SOCIAL SHARE OPENGRAPH PREVIEW & POSTER IMAGE ROUTES
  // =========================================================================
  const handleSharePageRoute = async (req: ExpressRequest, res: ExpressResponse) => {
    const rawId = decodeURIComponent(String(req.params.id || '').trim());
    const rawVer = decodeURIComponent(String(req.params.ver || '').trim());
    const origin = resolveRequestOriginForShare(req);
    const userAgent = String(req.get('user-agent') || '');
    const meta = await resolveShareItemMetadata(rawId, origin, isShareBotUserAgent(userAgent));
    const html = buildShareBotHtml(meta, origin, userAgent, rawVer);
    res.status(200);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Vary', 'User-Agent');
    res.setHeader('Cache-Control', 'public, max-age=60');
    res.send(html);
  };

  router.get('/share/:id', handleSharePageRoute);
  router.get('/share/:id/:ver', handleSharePageRoute);

  router.get('/share-poster/:file', async (req: ExpressRequest, res: ExpressResponse) => {
    try {
      const rawFile = decodeURIComponent(String(req.params.file || '').trim());
      const withoutExt = rawFile.replace(/\.(jpe?g|png|webp)$/i, '');
      const itemId = withoutExt.replace(/__v[a-z0-9_]+$/i, '');
      const modeParam = String(req.query.mode || '').toLowerCase();
      const mode: 'card' | 'poster' =
        modeParam === 'poster' || modeParam === 'raw' ? 'poster' : 'card';
      const origin = resolveRequestOriginForShare(req);
      const meta = await resolveShareItemMetadata(itemId, origin, false);
      const src = meta.rawPosterUrl || `${origin}/pwa-512x512.png`;

      const converted = await getConvertedSharePoster(src, origin, mode);
      if (!converted || converted.buf.length === 0) {
        res.redirect(302, `${origin}/pwa-512x512.png`);
        return;
      }

      res.status(200);
      res.setHeader('Content-Type', converted.mime);
      res.setHeader('Content-Length', String(converted.buf.length));
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Disposition', 'inline; filename="poster.jpg"');
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.send(converted.buf);
    } catch {
      res.redirect(302, '/pwa-512x512.png');
    }
  });

  router.use((req: ExpressRequest, res: ExpressResponse) => {
    sendJson(req, res, { ok: false, error: `Unknown API route: ${req.originalUrl}` }, 404);
  });

  router.use((err: unknown, req: ExpressRequest, res: ExpressResponse, _next: NextFunction) => {
    sendJson(
      req,
      res,
      {
        ok: false,
        error: err instanceof Error ? err.message : 'Request failed. Please try again.',
      },
      400
    );
  });

  return router;
}
