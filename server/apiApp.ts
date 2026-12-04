import crypto from 'crypto';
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
  type PesapalConfig,
  type PesapalEnv,
  getPesapalTransactionStatus,
  normalizePesapalEnv,
  registerPesapalIpn,
  requestPesapalToken,
  submitPesapalOrder,
  validatePesapalConfig,
} from './pesapal.js';
import {
  deletePesapalPending,
  deleteUploadResume,
  getPesapalPending,
  getUploadResume,
  getUserCart,
  getWatchProgress,
  setPesapalPending,
  setUploadResume,
  setUserCart,
  setWatchProgress,
  syncMoviesSql,
  syncPaymentsSql,
  syncSettingsSql,
  syncUsersSql,
} from './sqliteDb.js';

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
} as const;

const JWT_7_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_UPLOAD_BYTES = 10 * 1024 * 1024 * 1024; // 10 GB
const ALLOWED_UPLOAD_EXTENSIONS = new Set([
  '.mp4',
  '.mkv',
  '.avi',
  '.mov',
  '.webm',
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
  approveTokenHash?: string;
  rejectTokenHash?: string;
  pesapalOrderTrackingId?: string;
  pesapalMerchantRef?: string;
  pesapalConfirmationCode?: string;
}

interface IntegrationsConfig {
  r2: R2S3Config;
  pesapal: PesapalConfig;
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

function escapeHtml(raw: string): string {
  return String(raw || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderPaymentActionHtml(
  res: ExpressResponse,
  opts: {
    title: string;
    heading: string;
    accentColor: string;
    message: string;
    details?: { label: string; value: string }[];
  }
): void {
  const detailsHtml =
    opts.details && opts.details.length > 0
      ? `<div style="margin-top:16px;padding:12px;border-radius:10px;background:#08070d;border:1px solid rgba(212,175,55,0.28);text-align:left;font-size:13px;line-height:1.7;">
          ${opts.details
            .map(
              (d) =>
                `<div><span style="color:#f0cf65;font-weight:700;">${escapeHtml(d.label)}:</span> <span style="color:#ffffff;">${escapeHtml(d.value)}</span></div>`
            )
            .join('')}
        </div>`
      : '';

  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.status(200).send(`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>${escapeHtml(opts.title)} — VJ EMMA</title>
</head>
<body style="margin:0;min-height:100vh;background:#050507;color:#ffffff;font-family:system-ui,-apple-system,sans-serif;display:flex;align-items:center;justify-content:center;padding:20px;">
  <div style="width:100%;max-width:440px;background:#111018;border:2px solid ${escapeHtml(opts.accentColor)};border-radius:16px;padding:24px;text-align:center;box-shadow:0 20px 50px rgba(0,0,0,0.6);">
    <div style="font-size:12px;font-weight:800;letter-spacing:0.08em;color:#f0cf65;text-transform:uppercase;">VJ EMMA · TRUE LIGHT PRODUCTION</div>
    <h1 style="margin:10px 0 8px;font-size:22px;font-weight:900;color:${escapeHtml(opts.accentColor)};">${escapeHtml(opts.heading)}</h1>
    <p style="margin:0;font-size:14px;line-height:1.5;color:#e4e0ec;">${escapeHtml(opts.message)}</p>
    ${detailsHtml}
    <a href="/" style="display:inline-block;margin-top:20px;padding:12px 22px;border-radius:10px;background:linear-gradient(135deg,#d4af37,#f0cf65);color:#000000;font-weight:900;font-size:13px;text-decoration:none;">Open VJ EMMA</a>
  </div>
</body>
</html>`);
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
  const effectiveGenres = genresArr.length > 0 ? genresArr : categoriesArr;
  const effectiveCategories = categoriesArr.length > 0 ? categoriesArr : genresArr;
  const parsedCreated = Number(d.createdAt);
  const createdMs = Number.isFinite(parsedCreated) && parsedCreated > 0 ? parsedCreated : Date.now();
  const cleanPoster = (() => {
    const p = sanitizeAssetUrlServer(d.poster || d.posterUrl);
    if (id === 'grace-abounding' && !p) {
      return 'https://pub-479958c54a6249db913bbfa5a6ebb275.r2.dev/posters/grace-abounding.webp';
    }
    if (id === 'blood-river' && !p) {
      return 'https://pub-479958c54a6249db913bbfa5a6ebb275.r2.dev/posters/blood-river.webp';
    }
    if (id === 'god-of-war' && !p) {
      return 'https://pub-479958c54a6249db913bbfa5a6ebb275.r2.dev/posters/god-of-war.webp';
    }
    return p;
  })();
  const cleanVideo = sanitizeAssetUrlServer(d.video || d.videoUrl || d.downloadUrl);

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
    actors: typeof d.actors === 'string' ? d.actors : '',
    label: typeof d.label === 'string' ? d.label : typeof d.badge === 'string' ? d.badge : '',
    description: typeof d.description === 'string' ? d.description : '',
    poster: cleanPoster,
    posterUrl: cleanPoster,
    video: cleanVideo,
    videoUrl: cleanVideo,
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

  return {
    id: String(row.id ?? crypto.randomUUID()),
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
    ...(typeof row.approveTokenHash === 'string' ? { approveTokenHash: row.approveTokenHash } : {}),
    ...(typeof row.rejectTokenHash === 'string' ? { rejectTokenHash: row.rejectTokenHash } : {}),
    ...(typeof row.pesapalOrderTrackingId === 'string'
      ? { pesapalOrderTrackingId: row.pesapalOrderTrackingId }
      : {}),
    ...(typeof row.pesapalMerchantRef === 'string'
      ? { pesapalMerchantRef: row.pesapalMerchantRef }
      : {}),
    ...(typeof row.pesapalConfirmationCode === 'string'
      ? { pesapalConfirmationCode: row.pesapalConfirmationCode }
      : {}),
  };
}

function stripPublicPaymentFields(row: PaymentRow): Omit<PaymentRow, 'approveTokenHash' | 'rejectTokenHash'> {
  const { approveTokenHash: _a, rejectTokenHash: _r, ...publicRow } = row;
  return publicRow;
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
    pesapal: {
      consumerKey: '',
      consumerSecret: '',
      ipnId: '',
      environment: 'sandbox',
    },
    updatedAt: '',
  };
}

function maskSecretHint(secret: string): string {
  const clean = (secret || '').trim();
  if (!clean) return '';
  if (clean.length <= 6) return '••••••';
  return `${clean.slice(0, 3)}••••••${clean.slice(-3)}`;
}

async function deriveIntegrationsAesKey(): Promise<Buffer> {
  const base = await getSharedSessionSecretBytes();
  return crypto.createHash('sha256').update(Buffer.concat([Buffer.from('vjemma-int:'), base])).digest();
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
    try {
      const key = await deriveIntegrationsAesKey();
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
      parsed = JSON.parse(decrypted.toString('utf8')) as Partial<IntegrationsConfig>;
    } catch {
      parsed = null;
    }
  } else if ('r2' in (raw as Record<string, unknown>) || 'pesapal' in (raw as Record<string, unknown>)) {
    parsed = raw as Partial<IntegrationsConfig>;
  }

  if (!parsed || typeof parsed !== 'object') return def;
  const r2 = parsed.r2 && typeof parsed.r2 === 'object' ? parsed.r2 : ({} as Partial<R2S3Config>);
  const pp =
    parsed.pesapal && typeof parsed.pesapal === 'object'
      ? parsed.pesapal
      : ({} as Partial<PesapalConfig>);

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
    pesapal: {
      consumerKey: String(pp.consumerKey || '').trim(),
      consumerSecret: String(pp.consumerSecret || '').trim(),
      ipnId: String(pp.ipnId || '').trim(),
      environment: normalizePesapalEnv(pp.environment),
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
    return `Unsupported file extension "${ext || 'unknown'}". Allowed: .mp4, .mkv, .avi, .mov, .webm, .mp3, .jpg, .png, .webp.`;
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

async function saveUsersList(users: StoredUser[]): Promise<void> {
  await writePrivateDoc<UsersDoc>(R2_KEYS.users, 'users_v1.json', {
    version: 1,
    updatedAt: Date.now(),
    users,
  });
  syncUsersSql(users);
}

async function loadPaymentsList(bypassCache = false): Promise<PaymentRow[]> {
  const doc = await readPrivateDoc<PaymentsDoc>(R2_KEYS.payments, 'payments_v1.json', bypassCache);
  const rawRows = Array.isArray(doc?.rows) ? doc.rows : [];
  return rawRows.map((r) => normalizePaymentRow(r as unknown as Record<string, unknown>));
}

async function savePaymentsList(rows: PaymentRow[]): Promise<void> {
  await writePrivateDoc<PaymentsDoc>(R2_KEYS.payments, 'payments_v1.json', {
    version: 1,
    updatedAt: Date.now(),
    rows,
  });
  syncPaymentsSql(rows);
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
  syncMoviesSql(normalized);
  return writePublicDoc<MoviesDoc>(R2_KEYS.movies, 'movies_v1.json', {
    version: 1,
    updatedAt: Date.now(),
    deletedIds,
    items: normalized,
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

  const rawSeasons =
    Array.isArray(seriesDoc?.seasons) && seriesDoc.seasons.length > 0
      ? seriesDoc.seasons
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
      : SEED_SERIES.episodes.map((e) => ({ ...e }));

  const rawSettingsBase =
    settingsDoc?.settings && typeof settingsDoc.settings === 'object'
      ? settingsDoc.settings
      : settingsDoc && typeof settingsDoc === 'object' && 'appName' in settingsDoc
        ? settingsDoc
        : { ...SEED_SETTINGS };
  const rawSettings: Record<string, unknown> = {
    ...rawSettingsBase,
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
  const genreLine =
    settings && typeof settings.genreLine === 'string' && settings.genreLine.trim()
      ? settings.genreLine
      : SEED_SETTINGS.genreLine;
  const categoryLine =
    settings && typeof settings.categoryLine === 'string' && settings.categoryLine.trim()
      ? settings.categoryLine
      : SEED_SETTINGS.categoryLine;

  const genres = parseTagsServer(genreLine).map((name, idx) => ({ id: `gen_${idx}`, name }));
  const categories = parseTagsServer(categoryLine).map((name, idx) => ({ id: `cat_${idx}`, name }));
  return { categories, genres };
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
    if (req.path === '/pesapal/ipn') {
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
    const reqAny = req as unknown as { body?: unknown; _body?: boolean };
    if (reqAny.body !== undefined) {
      if (typeof reqAny.body === 'string') {
        try {
          reqAny.body = reqAny.body.trim() ? JSON.parse(reqAny.body) : {};
        } catch {
          reqAny.body = {};
        }
      } else if (Buffer.isBuffer(reqAny.body)) {
        try {
          const text = reqAny.body.toString('utf8').trim();
          reqAny.body = text ? JSON.parse(text) : {};
        } catch {
          reqAny.body = {};
        }
      }
      reqAny._body = true;
    }
    next();
  });

  router.use(express.json({ limit: '6mb' }));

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
        sendJson(req, res, {
          ok: true,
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
            ((resolvedPhone && r.client_phone === resolvedPhone) ||
              (resolvedPhoneKey && normalizePhoneKey(r.client_phone) === resolvedPhoneKey)))
      );

      if (prRows.some((r) => r.status === 'blocked')) {
        sendJson(req, res, { ok: false, error: 'Your account has been blocked by Admin.' }, 403);
        return;
      }

      const now = Date.now();
      const activePr = prRows.find((r) => r.status === 'approved' && r.expiry > now);
      const pendingPr = prRows.find((r) => r.status === 'pending');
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
        await saveUsersList([newUser, ...users]);
        activeUser = newUser;
      }

      const activePhoneKey = normalizePhoneKey(activeUser.phone || cleanPhone);
      const prRows = allPayments.filter(
        (r) =>
          (r.email && r.email.toLowerCase() === activeUser!.email.toLowerCase()) ||
          (r.client_phone &&
            (r.client_phone === activeUser!.phone ||
              (activePhoneKey && normalizePhoneKey(r.client_phone) === activePhoneKey)))
      );

      const now = Date.now();
      if (prRows.some((r) => r.status === 'blocked')) {
        sendJson(req, res, { ok: false, error: 'Your account has been blocked by Admin.' }, 403);
        return;
      }
      const activePr = prRows.find((r) => r.status === 'approved' && r.expiry > now);
      const pendingPr = prRows.find((r) => r.status === 'pending');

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

      for (const raw of incomingList) {
        const clean = normalizeMovieItem(raw);
        if (!clean) continue;
        map.set(String(clean.id), clean);
        deletedSet.delete(String(clean.id));
      }

      const nextMovies = Array.from(map.values()).sort(
        (a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0)
      );
      await saveMoviesList(nextMovies, Array.from(deletedSet));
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
      await saveMoviesList(nextMovies, nextDeleted);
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
      const auth = await verifyAdminToken(req);
      const qPhone = String(req.query.phone || '').trim();
      const qEmail = String(req.query.email || '').trim().toLowerCase();
      const reqLimit = Math.max(1, Math.min(100, Number(req.query.limit || 50) || 50));
      const reqOffset = Math.max(0, Number(req.query.offset || 0) || 0);

      if (!auth.ok && !qPhone && !qEmail) {
        sendJson(
          req,
          res,
          { ok: false, error: 'Admin authentication required to list all payment requests.' },
          401
        );
        return;
      }

      let rows = await loadPaymentsList(true);
      if (!auth.ok) {
        const qPhoneKey = normalizePhoneKey(qPhone);
        rows = rows.filter(
          (r) =>
            (qPhone &&
              (r.client_phone === qPhone ||
                (qPhoneKey && normalizePhoneKey(r.client_phone) === qPhoneKey))) ||
            (qEmail && r.email.toLowerCase() === qEmail)
        );
      }

      rows.sort((a, b) => {
        const ta = Date.parse(a.created_at);
        const tb = Date.parse(b.created_at);
        return (Number.isFinite(tb) ? tb : 0) - (Number.isFinite(ta) ? ta : 0);
      });

      const sliced = (auth.ok ? rows.slice(reqOffset, reqOffset + reqLimit) : rows.slice(0, 20)).map(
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
      const body = (req.body || {}) as Record<string, unknown>;
      const clientNameRaw = String(body.client_name ?? body.name ?? '').trim();
      const clientPhone = String(body.client_phone ?? body.phone ?? '').trim();
      const email = String(body.email ?? '').trim();
      const plan = String(body.plan ?? '').trim();
      const amount = Number(body.amount ?? 0);
      const days = Math.max(1, Number(body.days || inferDaysFromPlan(plan || 'Subscription')));
      const rawMethod = String(body.method ?? body.paymentMethod ?? 'momo_pay').trim();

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

      const auth = await verifyAdminToken(req);
      const requestedStatus = String(body.status || 'pending').trim().toLowerCase();
      const finalStatus: 'pending' | 'approved' | 'blocked' =
        auth.ok && requestedStatus === 'approved' ? 'approved' : 'pending';
      const finalExpiry =
        finalStatus === 'approved'
          ? Math.max(Date.now() + days * 86400000, Number(body.expiry || 0))
          : 0;
      const finalMethod = rawMethod || (auth.ok ? 'manual' : 'momo_pay');
      const nowIso = new Date().toISOString();

      const approveSecret = crypto.randomBytes(16).toString('hex');
      const rejectSecret = crypto.randomBytes(16).toString('hex');

      const row: PaymentRow = {
        id: crypto.randomUUID(),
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
        approveTokenHash: sha256Hex(approveSecret),
        rejectTokenHash: sha256Hex(rejectSecret),
      };

      const existingRows = await loadPaymentsList(true);
      await savePaymentsList([row, ...existingRows]);

      const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'https')
        .split(',')[0]
        .trim();
      const host = String(req.headers['x-forwarded-host'] || req.headers.host || '')
        .split(',')[0]
        .trim();
      const origin = (
        host ? `${proto}://${host}` : process.env.APP_URL || HARDCODED_APP_URL
      )
        .trim()
        .replace(/\/+$/, '');

      const approveUrl = `${origin}/api/payment-requests/action?pid=${encodeURIComponent(row.id)}&act=approve&k=${encodeURIComponent(approveSecret)}`;
      const rejectUrl = `${origin}/api/payment-requests/action?pid=${encodeURIComponent(row.id)}&act=reject&k=${encodeURIComponent(rejectSecret)}`;

      sendJson(
        req,
        res,
        { ok: true, row: stripPublicPaymentFields(row), approveUrl, rejectUrl },
        201
      );
    } catch (err) {
      sendJson(
        req,
        res,
        { ok: false, error: err instanceof Error ? err.message : 'Failed to save payment request.' },
        400
      );
    }
  });

  router.get('/payment-requests/action', async (req: ExpressRequest, res: ExpressResponse) => {
    const ua = String(req.headers['user-agent'] || '').toLowerCase();
    const purpose = String(req.headers.purpose || req.headers['sec-purpose'] || '').toLowerCase();
    const isPreviewBot =
      /whatsapp|facebookexternalhit|twitterbot|slackbot|telegrambot|discordbot|googlebot|bingbot|crawler|spider|preview/i.test(
        ua
      ) || purpose.includes('prefetch');

    if (isPreviewBot) {
      renderPaymentActionHtml(res, {
        title: 'Payment Approval Link',
        heading: 'VJ EMMA Payment Verification',
        accentColor: '#d4af37',
        message: 'Tap the link in WhatsApp to approve or reject this MTN MoMo subscription.',
      });
      return;
    }

    const pid = String(req.query.pid || '').trim();
    const act = String(req.query.act || '').trim();
    const secretKey = String(req.query.k || '').trim();

    if (!pid || (act !== 'approve' && act !== 'reject') || !secretKey) {
      renderPaymentActionHtml(res, {
        title: 'Invalid Link',
        heading: 'Invalid or Expired Link',
        accentColor: '#f43f5e',
        message: 'This approval link is invalid or expired. Use the Admin Panel as backup.',
      });
      return;
    }

    const rows = await loadPaymentsList(true);
    const idx = rows.findIndex((r) => String(r.id) === pid);
    if (idx === -1) {
      renderPaymentActionHtml(res, {
        title: 'Not Found',
        heading: 'Payment Request Not Found',
        accentColor: '#f43f5e',
        message: 'This payment request could not be found.',
      });
      return;
    }

    const existing = rows[idx];
    const providedHash = sha256Hex(secretKey);
    const expectedHash =
      act === 'approve' ? existing.approveTokenHash || '' : existing.rejectTokenHash || '';

    if (!expectedHash || !timingSafeEqualStrings(providedHash, expectedHash)) {
      renderPaymentActionHtml(res, {
        title: 'Invalid Link',
        heading: 'Invalid or Expired Link',
        accentColor: '#f43f5e',
        message: 'This approval link is invalid or expired. Use the Admin Panel as backup.',
      });
      return;
    }

    const days = Math.max(1, Number(existing.days || inferDaysFromPlan(existing.plan) || 1));

    if (act === 'approve') {
      const nextExpiry =
        existing.status === 'approved' && existing.expiry > Date.now()
          ? existing.expiry
          : Date.now() + days * 86400000;
      rows[idx] = {
        ...existing,
        status: 'approved',
        expiry: nextExpiry,
        days,
      };
      await savePaymentsList(rows);
      await bumpAppVersion();
      renderPaymentActionHtml(res, {
        title: 'Payment Approved',
        heading: 'PAYMENT APPROVED',
        accentColor: '#10b981',
        message: 'Customer now has full access to vjemma.site immediately.',
        details: [
          { label: 'Phone', value: existing.client_phone },
          { label: 'Plan', value: `${existing.plan} (${days} ${days === 1 ? 'Day' : 'Days'})` },
          { label: 'Amount', value: `UGX ${Number(existing.amount || 0).toLocaleString()}` },
          { label: 'Expires', value: new Date(nextExpiry).toLocaleString() },
        ],
      });
      return;
    }

    rows[idx] = {
      ...existing,
      status: 'blocked',
      expiry: 0,
    };
    await savePaymentsList(rows);
    await bumpAppVersion();
    renderPaymentActionHtml(res, {
      title: 'Payment Rejected',
      heading: 'PAYMENT REJECTED',
      accentColor: '#f43f5e',
      message: 'Payment request was rejected and access remains blocked.',
      details: [
        { label: 'Phone', value: existing.client_phone },
        { label: 'Plan', value: existing.plan },
        { label: 'Amount', value: `UGX ${Number(existing.amount || 0).toLocaleString()}` },
      ],
    });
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
      await savePaymentsList(rows);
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
      await savePaymentsList(nextRows);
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

      const [catalog, ver] = await Promise.all([loadCatalogAll(true), getAppVersion(true)]);
      const sliced = catalog.movies.slice(offset, offset + limit);
      const resolvedSettings = catalog.settings || { ...SEED_SETTINGS };
      const { categories, genres } = buildCategoriesAndGenresFromSettings(resolvedSettings);

      sendJson(req, res, {
        ok: true,
        version: ver.version,
        updatedAt: ver.updatedAt,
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
        seasons?: unknown[];
        episodes?: unknown[];
        settingsPatch?: Record<string, unknown>;
        banners?: unknown[];
        liveTvChannels?: unknown[];
        likesPatch?: Record<string, unknown>;
        commentsPatch?: Record<string, unknown>;
      };

      const hasAdminMutations =
        (Array.isArray(body.changedMovies) && body.changedMovies.length > 0) ||
        (Array.isArray(body.deletedMovieIds) && body.deletedMovieIds.length > 0) ||
        Array.isArray(body.seasons) ||
        Array.isArray(body.episodes) ||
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
            movieMap.set(String(clean.id), clean);
            deletedSet.delete(String(clean.id));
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
        await saveMoviesList(nextMovies, Array.from(deletedSet));
      }

      if (Array.isArray(body.seasons) || Array.isArray(body.episodes)) {
        const existing =
          (await readPublicDoc<{ seasons?: unknown[]; episodes?: unknown[] }>(
            R2_KEYS.series,
            'series_v1.json',
            true
          )) || {};
        await writePublicDoc(R2_KEYS.series, 'series_v1.json', {
          version: 1,
          updatedAt: Date.now(),
          seasons: Array.isArray(body.seasons) ? body.seasons : existing.seasons || [],
          episodes: Array.isArray(body.episodes) ? body.episodes : existing.episodes || [],
        });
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
        await writePublicDoc(R2_KEYS.settings, 'settings_v1.json', {
          version: 1,
          updatedAt: Date.now(),
          settings: nextSettings,
        });
        syncSettingsSql(nextSettings);
      }

      if (Array.isArray(body.banners) || Array.isArray(body.liveTvChannels)) {
        const existingMedia =
          (await readPublicDoc<{ banners?: unknown[]; liveTvChannels?: unknown[] }>(
            R2_KEYS.media,
            'media_v1.json',
            true
          )) || {};
        await writePublicDoc(R2_KEYS.media, 'media_v1.json', {
          version: 1,
          updatedAt: Date.now(),
          banners: Array.isArray(body.banners) ? body.banners : existingMedia.banners || [],
          liveTvChannels: Array.isArray(body.liveTvChannels)
            ? body.liveTvChannels
            : existingMedia.liveTvChannels || [],
        });
      }

      if (body.likesPatch || body.commentsPatch) {
        const existingSocial =
          (await readPublicDoc<{
            likes?: Record<string, unknown>;
            comments?: Record<string, unknown>;
          }>(R2_KEYS.social, 'social_v1.json', true)) || {};
        await writePublicDoc(R2_KEYS.social, 'social_v1.json', {
          version: 1,
          updatedAt: Date.now(),
          likes: { ...(existingSocial.likes || {}), ...(body.likesPatch || {}) },
          comments: { ...(existingSocial.comments || {}), ...(body.commentsPatch || {}) },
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
      const auth = await verifyAnyUserToken(req);
      if (!auth.ok) {
        sendJson(req, res, { ok: false, error: 'Please sign in to download movies.' }, 401);
        return;
      }

      if (!auth.isAdmin) {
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
        if (!activePr) {
          sendJson(
            req,
            res,
            { ok: false, error: 'Pay to Download: Please subscribe to download.' },
            403
          );
          return;
        }
      }

      const rawKey = String(req.query.key || '').trim();
      const rawUrl = String(req.query.url || '').trim();
      const rawFilename = String(req.query.filename || '').trim();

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
        ['video', 'videoUrl', 'downloadUrl'].some((k) => String(m[k] || '').trim() === targetStr)
      );
      const inEpisodes = catalog.episodes.some((ep) => {
        if (!ep || typeof ep !== 'object') return false;
        const rec = ep as Record<string, unknown>;
        return ['video', 'videoUrl', 'downloadUrl'].some(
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
  // ADMIN INTEGRATIONS: CLOUDFLARE R2 S3 & PESAPAL SETTINGS
  // =========================================================================
  function buildSafeIntegrationsView(cfg: IntegrationsConfig) {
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
      pesapal: {
        consumerKey: cfg.pesapal.consumerKey,
        hasConsumerSecret: Boolean(cfg.pesapal.consumerSecret),
        consumerSecretMasked: maskSecretHint(cfg.pesapal.consumerSecret),
        ipnId: cfg.pesapal.ipnId,
        environment: normalizePesapalEnv(cfg.pesapal.environment),
        configured: !validatePesapalConfig(cfg.pesapal, { requireIpnId: false }),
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
      ...buildSafeIntegrationsView(nextCfg),
    });
  });

  router.post('/admin/pesapal-settings', async (req: ExpressRequest, res: ExpressResponse) => {
    const auth = await verifyAdminToken(req);
    if (!auth.ok) {
      sendJson(req, res, { ok: false, error: 'Admin authentication required.' }, 401);
      return;
    }
    const body = (req.body || {}) as Partial<PesapalConfig>;
    const existing = await readIntegrationsConfig(true);

    const nextPesapal: PesapalConfig = {
      consumerKey: String(body.consumerKey ?? existing.pesapal.consumerKey ?? '').trim(),
      consumerSecret: isMaskedSecretInput(body.consumerSecret)
        ? existing.pesapal.consumerSecret || ''
        : String(body.consumerSecret).trim(),
      ipnId: String(body.ipnId ?? existing.pesapal.ipnId ?? '').trim(),
      environment: normalizePesapalEnv(
        (body.environment as PesapalEnv | undefined) ?? existing.pesapal.environment
      ),
    };

    const validationErr = validatePesapalConfig(nextPesapal, { requireIpnId: false });
    if (validationErr) {
      sendJson(req, res, { ok: false, error: validationErr }, 400);
      return;
    }

    const nextCfg: IntegrationsConfig = {
      ...existing,
      pesapal: nextPesapal,
      updatedAt: new Date().toISOString(),
    };
    const saved = await writeIntegrationsConfig(nextCfg);
    if (!saved) {
      sendJson(req, res, { ok: false, error: 'Could not persist Pesapal settings.' }, 500);
      return;
    }
    sendJson(req, res, {
      ok: true,
      message: 'Pesapal settings saved securely.',
      ...buildSafeIntegrationsView(nextCfg),
    });
  });

  router.post('/admin/pesapal-test', async (req: ExpressRequest, res: ExpressResponse) => {
    const auth = await verifyAdminToken(req);
    if (!auth.ok) {
      sendJson(req, res, { ok: false, error: 'Admin authentication required.' }, 401);
      return;
    }
    const body = (req.body || {}) as Partial<PesapalConfig>;
    const existing = await readIntegrationsConfig(true);

    const candidate: PesapalConfig = {
      consumerKey: String(body.consumerKey ?? existing.pesapal.consumerKey ?? '').trim(),
      consumerSecret: isMaskedSecretInput(body.consumerSecret)
        ? existing.pesapal.consumerSecret || ''
        : String(body.consumerSecret).trim(),
      ipnId: String(body.ipnId ?? existing.pesapal.ipnId ?? '').trim(),
      environment: normalizePesapalEnv(
        (body.environment as PesapalEnv | undefined) ?? existing.pesapal.environment
      ),
    };

    const validationErr = validatePesapalConfig(candidate, { requireIpnId: false });
    if (validationErr) {
      sendJson(req, res, { ok: false, error: validationErr }, 400);
      return;
    }

    try {
      const token = await requestPesapalToken(candidate);
      let ipnId = candidate.ipnId;
      let autoRegistered = false;
      if (!ipnId) {
        const origin = getRequestOrigin(req);
        const reg = await registerPesapalIpn(candidate, token, `${origin}/api/pesapal/ipn`);
        ipnId = reg.ipnId;
        autoRegistered = true;
      }

      const finalPesapal: PesapalConfig = {
        ...candidate,
        ipnId,
      };
      const nextCfg: IntegrationsConfig = {
        ...existing,
        pesapal: finalPesapal,
        updatedAt: new Date().toISOString(),
      };
      await writeIntegrationsConfig(nextCfg);

      sendJson(req, res, {
        ok: true,
        message: autoRegistered
          ? `Connected to Pesapal (${finalPesapal.environment.toUpperCase()}) & auto-registered IPN ID!`
          : `Connected to Pesapal (${finalPesapal.environment.toUpperCase()}) successfully!`,
        ipnId,
        environment: finalPesapal.environment,
        ...buildSafeIntegrationsView(nextCfg),
      });
    } catch (err) {
      sendJson(
        req,
        res,
        {
          ok: false,
          error: err instanceof Error ? err.message : 'Pesapal connection test failed.',
        },
        400
      );
    }
  });

  // =========================================================================
  // DIRECT BROWSER -> R2 PRESIGNED & 10MB MULTIPART CHUNKED UPLOAD ROUTES
  // =========================================================================
  const MULTIPART_CHUNK_SIZE = 10 * 1024 * 1024; // 10 MiB per chunk (5GB = 500 parts)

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
  // PESAPAL AUTOMATIC PAYMENT GATEWAY ROUTES (WORKS 24/7 EVEN WHEN ASLEEP)
  // =========================================================================
  async function settlePesapalTransaction(
    orderTrackingId: string,
    merchantReference = ''
  ): Promise<{
    ok: boolean;
    approved: boolean;
    failed: boolean;
    statusDescription: string;
    row?: Omit<PaymentRow, 'approveTokenHash' | 'rejectTokenHash'>;
    message: string;
  }> {
    const trackingId = String(orderTrackingId || '').trim();
    const mRef = String(merchantReference || '').trim();
    if (!trackingId) {
      return {
        ok: false,
        approved: false,
        failed: false,
        statusDescription: 'Missing Tracking ID',
        message: 'OrderTrackingId is required.',
      };
    }

    const rows = await loadPaymentsList(true);
    const idx = rows.findIndex(
      (r) =>
        (r.pesapalOrderTrackingId && r.pesapalOrderTrackingId === trackingId) ||
        (mRef && (r.pesapalMerchantRef === mRef || r.id === mRef))
    );

    if (idx >= 0 && rows[idx].status === 'approved' && rows[idx].expiry > Date.now()) {
      return {
        ok: true,
        approved: true,
        failed: false,
        statusDescription: 'Completed',
        row: stripPublicPaymentFields(rows[idx]),
        message: 'Payment approved and active!',
      };
    }

    const cfg = await readIntegrationsConfig(true);
    const cfgErr = validatePesapalConfig(cfg.pesapal, { requireIpnId: false });
    if (cfgErr) {
      return {
        ok: false,
        approved: false,
        failed: false,
        statusDescription: 'Not Configured',
        message: cfgErr,
      };
    }

    const token = await requestPesapalToken(cfg.pesapal);
    const statusInfo = await getPesapalTransactionStatus(cfg.pesapal, token, trackingId);

    const resolvedIdx =
      idx >= 0
        ? idx
        : rows.findIndex(
            (r) =>
              (statusInfo.merchantReference &&
                (r.pesapalMerchantRef === statusInfo.merchantReference ||
                  r.id === statusInfo.merchantReference)) ||
              r.pesapalOrderTrackingId === trackingId
          );

    if (resolvedIdx === -1) {
      return {
        ok: false,
        approved: false,
        failed: statusInfo.failed,
        statusDescription: statusInfo.statusDescription,
        message: 'Matching payment order was not found.',
      };
    }

    const existing = rows[resolvedIdx];
    const amountMatches =
      existing.amount <= 0 || statusInfo.amount + 1 >= Number(existing.amount || 0);

    if (statusInfo.completed && amountMatches) {
      const days = Math.max(1, Number(existing.days || inferDaysFromPlan(existing.plan) || 1));
      const nextExpiry = Math.max(Date.now() + days * 86400000, existing.expiry || 0);
      const updatedRow: PaymentRow = {
        ...existing,
        status: 'approved',
        expiry: nextExpiry,
        days,
        method: statusInfo.paymentMethod ? `pesapal_${statusInfo.paymentMethod}` : existing.method || 'pesapal',
        payment_method: statusInfo.paymentMethod ? `pesapal_${statusInfo.paymentMethod}` : existing.payment_method || 'pesapal',
        pesapalOrderTrackingId: trackingId,
        pesapalConfirmationCode: statusInfo.confirmationCode || existing.pesapalConfirmationCode,
      };
      rows[resolvedIdx] = updatedRow;
      await savePaymentsList(rows);
      await bumpAppVersion();
      return {
        ok: true,
        approved: true,
        failed: false,
        statusDescription: statusInfo.statusDescription,
        row: stripPublicPaymentFields(updatedRow),
        message: `Pesapal payment confirmed (${updatedRow.plan})! Full site access unlocked automatically.`,
      };
    }

    if (statusInfo.completed && !amountMatches) {
      return {
        ok: false,
        approved: false,
        failed: true,
        statusDescription: 'Amount Mismatch',
        row: stripPublicPaymentFields(existing),
        message: `Paid amount (${statusInfo.amount}) is less than plan price (${existing.amount}).`,
      };
    }

    return {
      ok: true,
      approved: false,
      failed: statusInfo.failed,
      statusDescription: statusInfo.statusDescription,
      row: stripPublicPaymentFields(existing),
      message: statusInfo.failed
        ? `Pesapal payment ${statusInfo.statusDescription.toLowerCase()}. Please try again.`
        : `Payment status is ${statusInfo.statusDescription}. Waiting for confirmation...`,
    };
  }

  router.get('/pesapal/public-status', async (req: ExpressRequest, res: ExpressResponse) => {
    const cfg = await readIntegrationsConfig(false);
    const enabled = !validatePesapalConfig(cfg.pesapal, { requireIpnId: false });
    sendJson(req, res, {
      ok: true,
      enabled,
      environment: cfg.pesapal.environment,
    });
  });

  router.post('/pesapal/initiate', async (req: ExpressRequest, res: ExpressResponse) => {
    try {
      const body = (req.body || {}) as {
        planName?: string;
        phone?: string;
        email?: string;
        name?: string;
      };
      const planNameInput = String(body.planName || '').trim();
      const cleanPhone = String(body.phone || '').trim();
      const cleanEmail = String(body.email || '').trim();
      const cleanName = String(body.name || '').trim();

      if (!planNameInput) {
        sendJson(req, res, { ok: false, error: 'Choose a subscription plan first.' }, 400);
        return;
      }
      if (!cleanPhone && !cleanEmail) {
        sendJson(req, res, { ok: false, error: 'Enter your phone number or email first.' }, 400);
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
        } else if (lower.includes('vip')) {
          serverAmount = Number(settingsObj.priceVip || SEED_SETTINGS.priceVip || 30000);
          serverDays = 30;
        } else if (lower.includes('month')) {
          serverAmount = Number(settingsObj.priceMonthly || SEED_SETTINGS.priceMonthly || 15000);
          serverDays = 30;
        }
      }

      if (!Number.isFinite(serverAmount) || serverAmount <= 0) {
        sendJson(req, res, { ok: false, error: 'Selected plan pricing could not be verified.' }, 400);
        return;
      }
      serverDays = Math.max(1, Math.round(serverDays || inferDaysFromPlan(planNameInput)));

      const cfg = await readIntegrationsConfig(true);
      const basicErr = validatePesapalConfig(cfg.pesapal, { requireIpnId: false });
      if (basicErr) {
        sendJson(
          req,
          res,
          {
            ok: false,
            error: 'Pesapal is not configured yet in Admin Settings. Please pay with MTN MoMo or contact Admin.',
          },
          400
        );
        return;
      }

      const token = await requestPesapalToken(cfg.pesapal);
      const origin = getRequestOrigin(req);
      let pesapalCfg = { ...cfg.pesapal };

      if (!pesapalCfg.ipnId) {
        const reg = await registerPesapalIpn(pesapalCfg, token, `${origin}/api/pesapal/ipn`);
        pesapalCfg = { ...pesapalCfg, ipnId: reg.ipnId };
        await writeIntegrationsConfig({
          ...cfg,
          pesapal: pesapalCfg,
          updatedAt: new Date().toISOString(),
        });
      }

      const rowId = crypto.randomUUID();
      const merchantRef = `VJE-${Date.now()}-${rowId.slice(0, 8).toUpperCase()}`;
      const resolvedEmail =
        cleanEmail || `${(cleanPhone || rowId).replace(/[^a-zA-Z0-9]/g, '') || 'client'}@vjemma.site`;

      const order = await submitPesapalOrder(pesapalCfg, token, {
        merchantReference: merchantRef,
        amount: serverAmount,
        currency: 'UGX',
        description: `VJ EMMA ${matchedPlan?.name || planNameInput} (${serverDays} Days)`,
        callbackUrl: `${origin}/?pesapal_callback=1`,
        phoneNumber: cleanPhone,
        emailAddress: resolvedEmail,
        firstName: cleanName || 'VJ EMMA Subscriber',
      });

      const newRow: PaymentRow = {
        id: rowId,
        client_name: cleanName || null,
        name: cleanName || null,
        client_phone: cleanPhone || resolvedEmail,
        phone: cleanPhone || resolvedEmail,
        email: resolvedEmail,
        plan: String(matchedPlan?.name || planNameInput),
        amount: serverAmount,
        days: serverDays,
        method: 'pesapal',
        payment_method: 'pesapal',
        status: 'pending',
        expiry: 0,
        created_at: new Date().toISOString(),
        pesapalOrderTrackingId: order.orderTrackingId,
        pesapalMerchantRef: order.merchantReference || merchantRef,
      };

      const existingRows = await loadPaymentsList(true);
      await savePaymentsList([newRow, ...existingRows]);

      sendJson(req, res, {
        ok: true,
        redirectUrl: order.redirectUrl,
        orderTrackingId: order.orderTrackingId,
        merchantReference: newRow.pesapalMerchantRef,
        row: stripPublicPaymentFields(newRow),
      });
    } catch (err) {
      sendJson(
        req,
        res,
        {
          ok: false,
          error: err instanceof Error ? err.message : 'Could not start Pesapal checkout.',
        },
        400
      );
    }
  });

  const handlePesapalIpn = async (req: ExpressRequest, res: ExpressResponse) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const orderTrackingId = String(
      req.query.OrderTrackingId ??
        req.query.orderTrackingId ??
        body.OrderTrackingId ??
        body.orderTrackingId ??
        ''
    ).trim();
    const merchantReference = String(
      req.query.OrderMerchantReference ??
        req.query.orderMerchantReference ??
        body.OrderMerchantReference ??
        body.orderMerchantReference ??
        ''
    ).trim();
    const notificationType = String(
      req.query.OrderNotificationType ?? body.OrderNotificationType ?? 'IPNCHANGE'
    ).trim();

    if (orderTrackingId) {
      try {
        await settlePesapalTransaction(orderTrackingId, merchantReference);
      } catch {
        // Always respond cleanly to Pesapal IPN ack
      }
    }

    sendJson(req, res, {
      orderNotificationType: notificationType,
      orderTrackingId,
      orderMerchantReference: merchantReference,
      status: 200,
    });
  };

  router.get('/pesapal/ipn', handlePesapalIpn);
  router.post('/pesapal/ipn', handlePesapalIpn);

  router.get('/pesapal/verify', async (req: ExpressRequest, res: ExpressResponse) => {
    try {
      const orderTrackingId = String(
        req.query.orderTrackingId ?? req.query.OrderTrackingId ?? ''
      ).trim();
      const merchantReference = String(
        req.query.merchantReference ?? req.query.OrderMerchantReference ?? ''
      ).trim();

      const result = await settlePesapalTransaction(orderTrackingId, merchantReference);
      sendJson(req, res, result, result.ok ? 200 : 400);
    } catch (err) {
      sendJson(
        req,
        res,
        {
          ok: false,
          approved: false,
          failed: false,
          message: err instanceof Error ? err.message : 'Could not verify Pesapal payment.',
        },
        400
      );
    }
  });

  // =========================================================================
  // SERVER-SIDE USER & UPLOAD STATE (NO BROWSER LOCALSTORAGE)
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
    const saved = getWatchProgress(ownerKey, mediaKey);
    sendJson(req, res, {
      ok: true,
      timeSec: saved?.timeSec || 0,
      durationSec: saved?.durationSec || 0,
    });
  });

  router.post('/watch-progress', async (req: ExpressRequest, res: ExpressResponse) => {
    const body = (req.body || {}) as {
      mediaKey?: string;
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
    setWatchProgress(
      ownerKey,
      mediaKey,
      Math.max(0, timeSec),
      Number.isFinite(durationSec) && durationSec > 0 ? durationSec : 0
    );
    sendJson(req, res, { ok: true });
  });

  router.get('/user/cart', async (req: ExpressRequest, res: ExpressResponse) => {
    const ownerKey = await resolveOwnerKey(req, res, false);
    if (!ownerKey) {
      sendJson(req, res, { ok: true, items: [] });
      return;
    }
    const items = getUserCart<string[]>(ownerKey);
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
    setUserCart(ownerKey, cleanItems);
    sendJson(req, res, { ok: true, items: cleanItems });
  });

  router.get('/pesapal/pending', async (req: ExpressRequest, res: ExpressResponse) => {
    const ownerKey = await resolveOwnerKey(req, res, false);
    if (!ownerKey) {
      sendJson(req, res, { ok: true, pending: null });
      return;
    }
    const pending = getPesapalPending<{
      orderTrackingId?: string;
      merchantReference?: string;
      planName?: string;
      createdAt?: number;
    }>(ownerKey);
    if (
      pending &&
      pending.createdAt &&
      Date.now() - Number(pending.createdAt) > 24 * 60 * 60 * 1000
    ) {
      deletePesapalPending(ownerKey);
      sendJson(req, res, { ok: true, pending: null });
      return;
    }
    sendJson(req, res, { ok: true, pending: pending || null });
  });

  router.post('/pesapal/pending', async (req: ExpressRequest, res: ExpressResponse) => {
    const body = (req.body || {}) as {
      orderTrackingId?: string;
      merchantReference?: string;
      planName?: string;
    };
    const orderTrackingId = String(body.orderTrackingId || '').trim();
    const merchantReference = String(body.merchantReference || '').trim();
    const planName = String(body.planName || '').trim();
    if (!orderTrackingId && !merchantReference) {
      sendJson(req, res, { ok: false, error: 'Missing Pesapal order reference.' }, 400);
      return;
    }
    const ownerKey = await resolveOwnerKey(req, res, true);
    const pending = {
      orderTrackingId,
      merchantReference,
      planName,
      createdAt: Date.now(),
    };
    setPesapalPending(ownerKey, pending);
    sendJson(req, res, { ok: true, pending });
  });

  router.delete('/pesapal/pending', async (req: ExpressRequest, res: ExpressResponse) => {
    const ownerKey = await resolveOwnerKey(req, res, false);
    if (ownerKey) {
      deletePesapalPending(ownerKey);
    }
    sendJson(req, res, { ok: true });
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
    const resume = getUploadResume<Record<string, unknown>>(fp);
    sendJson(req, res, { ok: true, resume: resume || null });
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
    setUploadResume(fp, {
      key,
      uploadId,
      publicUrl: String(body.publicUrl || ''),
      totalSize: Number(body.totalSize || 0),
      totalParts: Number(body.totalParts || 0),
      chunkSize: Number(body.chunkSize || 0),
      completedParts: Array.isArray(body.completedParts) ? body.completedParts : [],
      updatedAt: Date.now(),
    });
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
      deleteUploadResume(fp);
    }
    sendJson(req, res, { ok: true });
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
