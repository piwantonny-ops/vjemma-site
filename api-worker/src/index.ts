import type { Env, ExecutionContext } from './env';
import {
  decryptJsonFromKv,
  encryptJsonForKv,
  hashPassword,
  hmacSha256Hex,
  maskSecret,
  randomToken,
  sha256Hex,
  timingSafeEqualStr,
  verifyPassword,
} from './crypto';
import {
  type GosentePayConfig,
  type IntesaPayConfig,
  type PaymentMode,
  checkGosentePayStatus,
  checkIntesaPayStatus,
  normalizeUgandaPhone,
  requestGosentePayToken,
  submitGosentePayDeposit,
  submitIntesaPayCollection,
  testIntesaPayConnection,
  validateGosentePayUrl,
  validateIntesaPayUrl,
  verifyIntesaPayWebhookSignature,
} from './payments';
import {
  DEFAULT_R2_BUCKET_NAME,
  type ImportR2Result,
  getR2MovieCount,
  importLegacyR2CatalogIntoD1,
  loadFullCatalogFromR2,
  normalizeMovieFromR2,
  shouldAutoImportFromR2,
} from './r2Import';

// Single-flight guard prevents duplicate concurrent auto-imports on cold start
let activeAutoImport: Promise<ImportR2Result> | null = null;
function runAutoImportOnce(env: Env): Promise<ImportR2Result> {
  if (!activeAutoImport) {
    activeAutoImport = importLegacyR2CatalogIntoD1(env).finally(() => {
      activeAutoImport = null;
    });
  }
  return activeAutoImport;
}

const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const CHUNK_SIZE_BYTES = 5 * 1024 * 1024;
const SESSION_COOKIE_NAME = 'vjemma_session';

const KV_KEYS = {
  siteSettings: 'site_settings_v1',
  integrations: 'integrations_v1',
  adminAuth: 'admin_auth_v1',
} as const;

interface StoredIntegrations {
  r2?: { publicUrl?: string; bucketName?: string };
  gosentepay?: {
    apiKey?: string;
    secretKey?: string;
    callbackUrl?: string;
    baseUrl?: string;
    mode?: PaymentMode;
  };
  instapay?: {
    apiKey?: string;
    externalMerchantId?: string;
    signingKey?: string;
    callbackUrl?: string;
    baseUrl?: string;
    mode?: PaymentMode;
  };
  updatedAt?: string;
}

interface SessionUser {
  id: string;
  role: 'admin' | 'customer';
  name: string;
  email: string;
  phone: string;
  token: string;
}

interface OrderRow {
  id: string;
  user_id: string;
  client_name: string | null;
  client_phone: string;
  email: string;
  plan: string;
  amount: number;
  days: number;
  method: string;
  provider: string;
  provider_ref: string;
  status: string;
  expiry: number;
  created_at: string;
  updated_at: string;
}

interface UserRow {
  id: string;
  role: string;
  name: string;
  email: string;
  phone: string;
  password_hash: string;
  status: string;
  subscribed: number;
  plan: string | null;
  expiry: number;
  created_at: string;
}

function getAllowedOrigins(env: Env): string[] {
  const raw = String(
    env.ALLOWED_ORIGINS ||
      'https://vjemma.site,https://www.vjemma.site,http://localhost:3000,http://localhost:5173'
  );
  const list = raw
    .split(',')
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter(Boolean);
  const appUrl = (env.APP_URL || '').trim().replace(/\/+$/, '');
  if (appUrl && !list.includes(appUrl)) list.push(appUrl);
  return list;
}

function buildCorsHeaders(req: Request, env: Env): Headers {
  const headers = new Headers();
  const origin = (req.headers.get('origin') || '').trim().replace(/\/+$/, '');
  const allowed = getAllowedOrigins(env);
  if (origin && (allowed.includes(origin) || origin.endsWith('.vjemma.site'))) {
    headers.set('Access-Control-Allow-Origin', origin);
    headers.set('Access-Control-Allow-Credentials', 'true');
    headers.set('Vary', 'Origin');
  }
  headers.set('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
  headers.set(
    'Access-Control-Allow-Headers',
    'Content-Type, Authorization, X-Requested-With, Cache-Control, Range'
  );
  headers.set('Access-Control-Expose-Headers', 'ETag, Content-Length, Content-Range, Accept-Ranges');
  headers.set('Access-Control-Max-Age', '86400');
  return headers;
}

function jsonResponse(
  req: Request,
  env: Env,
  body: unknown,
  status = 200,
  extraHeaders: Record<string, string> = {}
): Response {
  const headers = buildCorsHeaders(req, env);
  headers.set('Content-Type', 'application/json; charset=utf-8');
  headers.set('Cache-Control', 'no-store');
  for (const [k, v] of Object.entries(extraHeaders)) {
    headers.set(k, v);
  }
  return new Response(JSON.stringify(body), { status, headers });
}

function parseCookies(cookieHeader: string | null): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const pair of cookieHeader.split(';')) {
    const idx = pair.indexOf('=');
    if (idx <= 0) continue;
    const key = pair.slice(0, idx).trim();
    const val = pair.slice(idx + 1).trim();
    out[key] = decodeURIComponent(val);
  }
  return out;
}

function makeSessionCookie(token: string, maxAgeSec: number): string {
  return `${SESSION_COOKIE_NAME}=${encodeURIComponent(
    token
  )}; Path=/; HttpOnly; Secure; SameSite=None; Partitioned; Max-Age=${maxAgeSec}`;
}

function clearSessionCookie(): string {
  return `${SESSION_COOKIE_NAME}=; Path=/; HttpOnly; Secure; SameSite=None; Partitioned; Max-Age=0`;
}

function getApiOrigin(req: Request): string {
  const u = new URL(req.url);
  return u.origin;
}

function encodeKeyPath(key: string): string {
  return key
    .replace(/^\/+/, '')
    .split('/')
    .filter(Boolean)
    .map((seg) => encodeURIComponent(seg))
    .join('/');
}

function getPublicUrlForKey(req: Request, env: Env, key: string, kvPublicUrl?: string): string {
  const encoded = encodeKeyPath(key);
  const base = (kvPublicUrl || env.R2_PUBLIC_URL || '').trim().replace(/\/+$/, '');
  if (base) {
    return `${base}/${encoded}`;
  }
  return `${getApiOrigin(req)}/api/media/${encoded}`;
}

function isAllowedDownloadHost(hostname: string, env: Env, kvPublicUrl?: string): boolean {
  const host = hostname.trim().toLowerCase();
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    /^\d{1,3}(\.\d{1,3}){3}$/.test(host) ||
    host.includes(':')
  ) {
    return false;
  }
  if (
    host === 'vjemma.site' ||
    host.endsWith('.vjemma.site') ||
    host.endsWith('.r2.dev') ||
    host.endsWith('.r2.cloudflarestorage.com') ||
    host === 'vjemma-upload.piwantonny.workers.dev'
  ) {
    return true;
  }
  const pub = (kvPublicUrl || env.R2_PUBLIC_URL || '').trim();
  if (pub) {
    try {
      if (new URL(pub).hostname.toLowerCase() === host) return true;
    } catch {
      // Ignore
    }
  }
  return false;
}

function sanitizeKey(rawFolder: string, rawFileName: string): string {
  const folder = (rawFolder || 'movies').replace(/[^a-zA-Z0-9_-]/g, '') || 'movies';
  const name = (rawFileName || 'upload.bin')
    .trim()
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .replace(/_+/g, '_')
    .slice(0, 120);
  return `${folder}/${Date.now()}_${randomToken(4)}_${name || 'file.bin'}`;
}

function getSigningSecret(env: Env): string {
  return (env.SESSION_SECRET || '').trim();
}

async function getUploadTicketSecret(env: Env): Promise<string> {
  const fromEnv = getSigningSecret(env);
  if (fromEnv.length >= 16) return fromEnv;
  const existing = await env.SETTINGS_KV.get('internal_upload_hmac_v1');
  if (existing && existing.length >= 32) return existing;
  const generated = randomToken(32);
  await env.SETTINGS_KV.put('internal_upload_hmac_v1', generated);
  return generated;
}

async function readJsonBody<T = Record<string, unknown>>(req: Request): Promise<T> {
  const text = await req.text().catch(() => '');
  if (!text.trim()) return {} as T;
  try {
    return JSON.parse(text) as T;
  } catch {
    return {} as T;
  }
}

function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function getBearerOrCookieToken(req: Request): string {
  const authHeader = (req.headers.get('authorization') || '').trim();
  if (authHeader.toLowerCase().startsWith('bearer ')) {
    const tok = authHeader.slice(7).trim();
    if (tok) return tok;
  }
  const cookies = parseCookies(req.headers.get('cookie'));
  return (cookies[SESSION_COOKIE_NAME] || '').trim();
}

async function createSession(
  env: Env,
  user: { id: string; role: 'admin' | 'customer'; name: string; email: string; phone: string }
): Promise<string> {
  const rawToken = randomToken(32);
  const tokenHash = await sha256Hex(rawToken);
  const expiresAt = Date.now() + SESSION_TTL_MS;
  await env.DB.prepare(
    `INSERT INTO sessions (token_hash, user_id, role, email, phone, name, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(tokenHash, user.id, user.role, user.email, user.phone, user.name, expiresAt)
    .run();
  return rawToken;
}

async function getSession(req: Request, env: Env): Promise<SessionUser | null> {
  const rawToken = getBearerOrCookieToken(req);
  if (!rawToken || rawToken.length < 16) return null;
  const tokenHash = await sha256Hex(rawToken);
  const row = await env.DB.prepare(
    `SELECT user_id, role, email, phone, name, expires_at FROM sessions WHERE token_hash = ? LIMIT 1`
  )
    .bind(tokenHash)
    .first<{
      user_id: string;
      role: string;
      email: string;
      phone: string;
      name: string;
      expires_at: number;
    }>();
  if (!row) return null;
  if (Number(row.expires_at) < Date.now()) {
    await env.DB.prepare(`DELETE FROM sessions WHERE token_hash = ?`).bind(tokenHash).run();
    return null;
  }
  return {
    id: row.user_id,
    role: row.role === 'admin' ? 'admin' : 'customer',
    name: row.name || '',
    email: row.email || '',
    phone: row.phone || '',
    token: rawToken,
  };
}

async function requireAdmin(req: Request, env: Env): Promise<SessionUser | null> {
  const session = await getSession(req, env);
  return session && session.role === 'admin' ? session : null;
}

async function readIntegrationsFromKv(env: Env): Promise<StoredIntegrations> {
  const raw = await env.SETTINGS_KV.get(KV_KEYS.integrations);
  const parsed = await decryptJsonFromKv<StoredIntegrations>(raw, getSigningSecret(env));
  return parsed && typeof parsed === 'object' ? parsed : {};
}

async function writeIntegrationsToKv(env: Env, data: StoredIntegrations): Promise<void> {
  const payload = { ...data, updatedAt: new Date().toISOString() };
  const encoded = await encryptJsonForKv(payload, getSigningSecret(env));
  await env.SETTINGS_KV.put(KV_KEYS.integrations, encoded);
}

async function resolveGosentePayConfig(req: Request, env: Env): Promise<GosentePayConfig> {
  const kv = await readIntegrationsFromKv(env);
  const mode: PaymentMode =
    String(env.GOSENTEPAY_MODE || kv.gosentepay?.mode || 'test').toLowerCase() === 'live'
      ? 'live'
      : 'test';
  return {
    apiKey: (env.GOSENTEPAY_API_KEY || kv.gosentepay?.apiKey || '').trim(),
    secretKey: (env.GOSENTEPAY_SECRET_KEY || kv.gosentepay?.secretKey || '').trim(),
    baseUrl: validateGosentePayUrl(env.GOSENTEPAY_BASE_URL || kv.gosentepay?.baseUrl),
    callbackUrl: kv.gosentepay?.callbackUrl || `${getApiOrigin(req)}/api/gosentepay/callback`,
    mode,
  };
}

async function resolveIntesaPayConfig(req: Request, env: Env): Promise<IntesaPayConfig> {
  const kv = await readIntegrationsFromKv(env);
  const mode: PaymentMode =
    String(env.INTESAPAY_MODE || kv.instapay?.mode || 'test').toLowerCase() === 'live'
      ? 'live'
      : 'test';
  // Read existing signing secret strictly read-only — never modify or overwrite it.
  const signingKey = (
    env.INTESAPAY_SIGNING_KEY ||
    env.INTESAPAY_WEBHOOK_SECRET ||
    env.INTENSAPAY_SIGNING_KEY ||
    kv.instapay?.signingKey ||
    ''
  ).trim();
  return {
    apiKey: (env.INTESAPAY_API_KEY || kv.instapay?.apiKey || '').trim(),
    externalMerchantId: (env.INTESAPAY_MERCHANT_ID || kv.instapay?.externalMerchantId || '').trim(),
    signingKey,
    baseUrl: validateIntesaPayUrl(env.INTESAPAY_BASE_URL || kv.instapay?.baseUrl, mode),
    callbackUrl: kv.instapay?.callbackUrl || `${getApiOrigin(req)}/api/intensapay/webhooks`,
    mode,
  };
}

function buildIntegrationsView(req: Request, env: Env, kv: StoredIntegrations) {
  const gsMode: PaymentMode =
    String(env.GOSENTEPAY_MODE || kv.gosentepay?.mode || 'test').toLowerCase() === 'live'
      ? 'live'
      : 'test';
  const gsApiKey = (env.GOSENTEPAY_API_KEY || kv.gosentepay?.apiKey || '').trim();
  const gsSecretKey = (env.GOSENTEPAY_SECRET_KEY || kv.gosentepay?.secretKey || '').trim();

  const ipMode: PaymentMode =
    String(env.INTESAPAY_MODE || kv.instapay?.mode || 'test').toLowerCase() === 'live'
      ? 'live'
      : 'test';
  const ipApiKey = (env.INTESAPAY_API_KEY || kv.instapay?.apiKey || '').trim();
  const ipSignKey = (
    env.INTESAPAY_SIGNING_KEY ||
    env.INTESAPAY_WEBHOOK_SECRET ||
    env.INTENSAPAY_SIGNING_KEY ||
    kv.instapay?.signingKey ||
    ''
  ).trim();
  const ipMerchant = (env.INTESAPAY_MERCHANT_ID || kv.instapay?.externalMerchantId || '').trim();

  const r2Pub = (kv.r2?.publicUrl || env.R2_PUBLIC_URL || '').trim();
  return {
    r2: {
      accountId: '',
      accessKeyIdMasked: 'Native R2 Binding',
      hasSecret: true,
      bucketName: kv.r2?.bucketName || DEFAULT_R2_BUCKET_NAME,
      publicUrl: r2Pub || `${getApiOrigin(req)}/api/media`,
      configured: true,
    },
    instapay: {
      apiKeyMasked: maskSecret(ipApiKey),
      hasApiKey: Boolean(ipApiKey),
      externalMerchantId: ipMerchant,
      signingKeyMasked: maskSecret(ipSignKey),
      hasSigningKey: Boolean(ipSignKey),
      callbackUrl: kv.instapay?.callbackUrl || `${getApiOrigin(req)}/api/intensapay/webhooks`,
      baseUrl: validateIntesaPayUrl(env.INTESAPAY_BASE_URL || kv.instapay?.baseUrl, ipMode),
      mode: ipMode,
      configured: Boolean(ipApiKey),
    },
    gosentepay: {
      apiKeyMasked: maskSecret(gsApiKey),
      hasApiKey: Boolean(gsApiKey),
      secretKeyMasked: maskSecret(gsSecretKey),
      hasSecretKey: Boolean(gsSecretKey),
      callbackUrl: kv.gosentepay?.callbackUrl || `${getApiOrigin(req)}/api/gosentepay/callback`,
      baseUrl: validateGosentePayUrl(env.GOSENTEPAY_BASE_URL || kv.gosentepay?.baseUrl),
      mode: gsMode,
      configured: Boolean(gsApiKey && gsSecretKey),
    },
    updatedAt: kv.updatedAt || '',
  };
}

function inferDaysFromPlan(planName: string, fallbackDays = 1): number {
  const low = planName.toLowerCase();
  if (low.includes('year') || low.includes('365')) return 365;
  if (low.includes('month') || low.includes('30')) return 30;
  if (low.includes('2 week') || low.includes('14')) return 14;
  if (low.includes('week') || low.includes('7')) return 7;
  if (low.includes('3 day')) return 3;
  if (low.includes('1 day') || low.includes('daily')) return 1;
  return Math.max(1, Math.min(3650, Math.round(fallbackDays || 1)));
}

function formatOrderAsRow(order: OrderRow) {
  return {
    id: order.id,
    ref: order.provider_ref || order.id,
    client_name: order.client_name,
    client_phone: order.client_phone,
    email: order.email,
    plan: order.plan,
    amount: order.amount,
    days: order.days,
    method: order.method,
    status: order.status,
    expiry: order.expiry,
    created_at: order.created_at,
  };
}

async function approveOrderAndActivateUser(
  env: Env,
  order: OrderRow,
  provider: string,
  externalRef: string,
  rawEvent: unknown
): Promise<OrderRow> {
  const now = Date.now();
  const days = Math.max(1, Number(order.days || 1));
  const expiry = Math.max(Number(order.expiry || 0), now + days * 86400000);

  await env.DB.prepare(
    `UPDATE orders SET status = 'approved', expiry = ?, provider = ?, provider_ref = ?, updated_at = datetime('now') WHERE id = ?`
  )
    .bind(expiry, provider, externalRef || order.provider_ref || order.id, order.id)
    .run();

  const payId = `pay_${order.id}`;
  await env.DB.prepare(
    `INSERT OR REPLACE INTO payments (id, order_id, provider, external_ref, merchant_ref, amount, currency, status, raw_event, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 'UGX', 'completed', ?, datetime('now'))`
  )
    .bind(payId, order.id, provider, externalRef || order.provider_ref || order.id, order.id, order.amount, JSON.stringify(rawEvent ?? {}))
    .run();

  const cleanPhone = normalizeUgandaPhone(order.client_phone);
  const existingUser = await env.DB.prepare(
    `SELECT id, expiry FROM users WHERE (id = ? AND ? != '') OR (phone = ? AND ? != '') OR (LOWER(email) = LOWER(?) AND ? != '') LIMIT 1`
  )
    .bind(order.user_id, order.user_id, cleanPhone, cleanPhone, order.email, order.email)
    .first<{ id: string; expiry: number }>();

  let resolvedUserId = order.user_id || '';
  if (existingUser) {
    resolvedUserId = existingUser.id;
    const newExpiry = Math.max(Number(existingUser.expiry || 0), expiry);
    await env.DB.prepare(
      `UPDATE users SET subscribed = 1, status = 'approved', plan = ?, expiry = ?, updated_at = datetime('now') WHERE id = ?`
    )
      .bind(order.plan, newExpiry, existingUser.id)
      .run();
  } else {
    resolvedUserId = `usr_${randomToken(8)}`;
    await env.DB.prepare(
      `INSERT INTO users (id, role, name, email, phone, password_hash, status, subscribed, plan, expiry)
       VALUES (?, 'customer', ?, ?, ?, '', 'approved', 1, ?, ?)`
    )
      .bind(resolvedUserId, order.client_name || 'Subscriber', order.email || '', cleanPhone || order.client_phone, order.plan, expiry)
      .run();
  }

  if (resolvedUserId && resolvedUserId !== order.user_id) {
    await env.DB.prepare(`UPDATE orders SET user_id = ? WHERE id = ?`).bind(resolvedUserId, order.id).run();
  }

  return {
    ...order,
    user_id: resolvedUserId,
    status: 'approved',
    expiry,
    provider,
    provider_ref: externalRef || order.provider_ref,
  };
}

async function bumpCatalogVersion(env: Env): Promise<{ version: number; updatedAt: number }> {
  const row = await env.DB.prepare(`SELECT value FROM app_meta WHERE key = 'catalog_version'`)
    .first<{ value: string }>();
  const nextVersion = (Number(row?.value || 0) || 0) + 1;
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare(
      `INSERT OR REPLACE INTO app_meta (key, value, updated_at) VALUES ('catalog_version', ?, datetime('now'))`
    ).bind(String(nextVersion)),
    env.DB.prepare(
      `INSERT OR REPLACE INTO app_meta (key, value, updated_at) VALUES ('catalog_updated_at', ?, datetime('now'))`
    ).bind(String(now)),
  ]);
  return { version: nextVersion, updatedAt: now };
}

async function getCatalogVersionInfo(env: Env): Promise<{ version: number; updatedAt: number }> {
  const rows = await env.DB.prepare(
    `SELECT key, value FROM app_meta WHERE key IN ('catalog_version', 'catalog_updated_at')`
  ).all<{ key: string; value: string }>();
  let version = 1;
  let updatedAt = 0;
  for (const r of rows.results || []) {
    if (r.key === 'catalog_version') version = Number(r.value || 1) || 1;
    if (r.key === 'catalog_updated_at') updatedAt = Number(r.value || 0) || 0;
  }
  return { version, updatedAt };
}

async function getAdminAuthStatus(env: Env): Promise<{ envLocked: boolean; configured: boolean; storedHash: string }> {
  const envPass = (env.ADMIN_PASSWORD || '').trim();
  if (envPass) {
    return { envLocked: true, configured: true, storedHash: '' };
  }
  const kvRaw = await env.SETTINGS_KV.get(KV_KEYS.adminAuth);
  const parsed = safeJsonParse<{ passwordHash?: string; hash?: string }>(kvRaw, {});
  let hash = (parsed.passwordHash || parsed.hash || '').trim();
  if (!hash) {
    const adminRow = await env.DB.prepare(
      `SELECT password_hash FROM users WHERE role = 'admin' AND password_hash != '' LIMIT 1`
    )
      .first<{ password_hash: string }>()
      .catch(() => null);
    hash = (adminRow?.password_hash || '').trim();
  }
  return { envLocked: false, configured: Boolean(hash), storedHash: hash };
}

function getUserKey(session: SessionUser | null): string {
  if (!session) return 'anon';
  return `${session.role}:${session.id}`;
}

export default {
  async fetch(req: Request, env: Env, ctx?: ExecutionContext): Promise<Response> {
    if (req.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: buildCorsHeaders(req, env) });
    }

    const url = new URL(req.url);
    const path = url.pathname.replace(/\/+$/, '') || '/';
    const method = req.method.toUpperCase();

    try {
      // ------------------------------------------------------------------
      // HEALTH & VERSION
      // ------------------------------------------------------------------
      if (path === '/' || path === '/api/health') {
        let schemaReady = false;
        let version = 0;
        let updatedAt = 0;
        let movieCount = 0;
        let seriesCount = 0;
        let mediaCount = 0;
        let notificationCount = 0;
        let orderCount = 0;
        let fullR2Imported = false;
        try {
          const info = await getCatalogVersionInfo(env);
          const [mCnt, sCnt, medCnt, nCnt, oCnt, impMeta] = await Promise.all([
            env.DB.prepare(`SELECT COUNT(*) as cnt FROM movies`).first<{ cnt: number }>(),
            env.DB.prepare(`SELECT COUNT(*) as cnt FROM series`).first<{ cnt: number }>(),
            env.DB.prepare(`SELECT COUNT(*) as cnt FROM media`).first<{ cnt: number }>(),
            env.DB.prepare(`SELECT COUNT(*) as cnt FROM notifications`).first<{ cnt: number }>(),
            env.DB.prepare(`SELECT COUNT(*) as cnt FROM orders`).first<{ cnt: number }>(),
            env.DB.prepare(`SELECT value FROM app_meta WHERE key = 'r2_full_import_v1' LIMIT 1`).first<{ value: string }>(),
          ]);
          version = info.version;
          updatedAt = info.updatedAt;
          movieCount = Number(mCnt?.cnt || 0);
          seriesCount = Number(sCnt?.cnt || 0);
          mediaCount = Number(medCnt?.cnt || 0);
          notificationCount = Number(nCnt?.cnt || 0);
          orderCount = Number(oCnt?.cnt || 0);
          fullR2Imported = Boolean(impMeta?.value);
          schemaReady = true;
        } catch {
          schemaReady = false;
        }
        const r2Info = await getR2MovieCount(env).catch(() => ({ count: 0, source: null }));
        return jsonResponse(req, env, {
          ok: true,
          service: 'vjemma-site2-api',
          bucket: DEFAULT_R2_BUCKET_NAME,
          storage: { d1: schemaReady, r2: Boolean(env.MEDIA_BUCKET), kv: Boolean(env.SETTINGS_KV) },
          schemaReady,
          movieCount,
          r2MovieCount: r2Info.count,
          r2Source: r2Info.source,
          outOfSync: r2Info.count > movieCount,
          seriesCount,
          mediaCount,
          notificationCount,
          orderCount,
          r2Imported: fullR2Imported,
          catalogVersion: version,
          updatedAt,
          ...(schemaReady ? {} : { hint: 'Run npm run cf:db:init to create D1 tables in vjemmadb.' }),
        });
      }

      if (path === '/api/version' && method === 'GET') {
        const info = await getCatalogVersionInfo(env);
        return jsonResponse(req, env, { ok: true, ...info, buildId: 'cf-api-v1' });
      }

      if (path === '/api/live' && method === 'GET') {
        const info = await getCatalogVersionInfo(env);
        const headers = buildCorsHeaders(req, env);
        headers.set('Content-Type', 'text/event-stream');
        headers.set('Cache-Control', 'no-cache');
        const body = `event: version\ndata: ${JSON.stringify(info)}\n\n`;
        return new Response(body, { status: 200, headers });
      }

      // ------------------------------------------------------------------
      // ADMIN STATUS & AUTH (PBKDF2 + D1 SESSIONS)
      // ------------------------------------------------------------------
      if (path === '/api/admin/status' && method === 'GET') {
        const status = await getAdminAuthStatus(env);
        const session = await getSession(req, env);
        return jsonResponse(req, env, {
          ok: true,
          configured: status.configured,
          envLocked: status.envLocked,
          authenticated: Boolean(session && session.role === 'admin'),
        });
      }

      if (path === '/api/admin-login' && method === 'POST') {
        const body = await readJsonBody<{
          identifier?: string;
          email?: string;
          phone?: string;
          password?: string;
        }>(req);
        const password = String(body.password || '');
        const emailInput = String(body.email || body.identifier || '').trim().toLowerCase();
        const adminEmail = (env.ADMIN_EMAIL || 'piwantonny@gmail.com').trim().toLowerCase();
        const adminPhone = (env.ADMIN_PHONE || '+256776043203').trim();

        if (!password || password.length < 4) {
          return jsonResponse(req, env, { ok: false, error: 'Enter your admin password (min 4 characters).' }, 400);
        }

        const status = await getAdminAuthStatus(env);
        let ok = false;

        if (status.envLocked) {
          ok = timingSafeEqualStr(password, (env.ADMIN_PASSWORD || '').trim());
        } else if (!status.configured) {
          // One-time first-run claim: locks immediately once saved in KV
          if (emailInput && emailInput !== adminEmail) {
            return jsonResponse(req, env, { ok: false, error: `First-run admin setup requires ${adminEmail}.` }, 403);
          }
          const newHash = await hashPassword(password);
          await env.SETTINGS_KV.put(
            KV_KEYS.adminAuth,
            JSON.stringify({ passwordHash: newHash, email: adminEmail, claimedAt: Date.now() })
          );
          ok = true;
        } else {
          ok = await verifyPassword(password, status.storedHash);
        }

        if (!ok) {
          return jsonResponse(req, env, { ok: false, error: 'Invalid admin password.' }, 401);
        }

        const adminUser = {
          id: 'admin_primary',
          role: 'admin' as const,
          name: 'VJ Emma Admin',
          email: adminEmail,
          phone: body.phone?.trim() || adminPhone,
        };
        const token = await createSession(env, adminUser);
        return jsonResponse(
          req,
          env,
          { ok: true, token, email: adminUser.email, phone: adminUser.phone, user: { ...adminUser, isAdmin: true } },
          200,
          { 'Set-Cookie': makeSessionCookie(token, SESSION_TTL_MS / 1000) }
        );
      }

      if (path === '/api/admin/password' && method === 'POST') {
        const admin = await requireAdmin(req, env);
        if (!admin) return jsonResponse(req, env, { ok: false, error: 'Admin access required.' }, 401);
        const status = await getAdminAuthStatus(env);
        if (status.envLocked) {
          return jsonResponse(
            req,
            env,
            { ok: false, error: 'ADMIN_PASSWORD is managed by Cloudflare Worker Secrets.' },
            400
          );
        }
        const body = await readJsonBody<{ newPassword?: string; password?: string }>(req);
        const nextPass = String(body.newPassword || body.password || '').trim();
        if (nextPass.length < 6) {
          return jsonResponse(req, env, { ok: false, error: 'New password must be at least 6 characters.' }, 400);
        }
        const newHash = await hashPassword(nextPass);
        await env.SETTINGS_KV.put(
          KV_KEYS.adminAuth,
          JSON.stringify({ passwordHash: newHash, email: admin.email, updatedAt: Date.now() })
        );
        return jsonResponse(req, env, { ok: true, message: 'Admin password updated permanently.' });
      }

      // ------------------------------------------------------------------
      // CUSTOMER SIGNUP / LOGIN (PBKDF2 + D1 PERSISTENCE)
      // ------------------------------------------------------------------
      if (path === '/api/customer-login' && method === 'POST') {
        const body = await readJsonBody<{
          phone?: string;
          email?: string;
          password?: string;
          name?: string;
        }>(req);
        const email = String(body.email || '').trim().toLowerCase();
        const phone = normalizeUgandaPhone(body.phone || '');
        const password = String(body.password || '');
        const name = String(body.name || '').trim();

        if (!email && !phone) {
          return jsonResponse(req, env, { ok: false, error: 'Enter your phone number or email address.' }, 400);
        }
        if (!password || password.length < 4) {
          return jsonResponse(req, env, { ok: false, error: 'Enter a password (at least 4 characters).' }, 400);
        }

        const existing = await env.DB.prepare(
          `SELECT * FROM users WHERE role = 'customer' AND ((email = ? AND ? != '') OR (phone = ? AND ? != '')) LIMIT 1`
        )
          .bind(email, email, phone, phone)
          .first<UserRow>();

        let userRow: UserRow;
        if (existing) {
          if (existing.password_hash) {
            const valid = await verifyPassword(password, existing.password_hash);
            if (!valid) {
              return jsonResponse(req, env, { ok: false, error: 'Incorrect password for this account.' }, 401);
            }
          } else {
            // Legacy subscriber created by payment webhook — set their password hash now
            const newHash = await hashPassword(password);
            await env.DB.prepare(
              `UPDATE users SET password_hash = ?, name = COALESCE(NULLIF(?, ''), name), updated_at = datetime('now') WHERE id = ?`
            )
              .bind(newHash, name, existing.id)
              .run();
          }
          userRow = existing;
        } else {
          const newId = `usr_${randomToken(8)}`;
          const passwordHash = await hashPassword(password);
          await env.DB.prepare(
            `INSERT INTO users (id, role, name, email, phone, password_hash, status, subscribed, plan, expiry)
             VALUES (?, 'customer', ?, ?, ?, ?, 'approved', 0, NULL, 0)`
          )
            .bind(newId, name || 'Member', email, phone, passwordHash)
            .run();
          userRow = {
            id: newId,
            role: 'customer',
            name: name || 'Member',
            email,
            phone,
            password_hash: passwordHash,
            status: 'approved',
            subscribed: 0,
            plan: null,
            expiry: 0,
            created_at: new Date().toISOString(),
          };
        }

        const isActive = Boolean(userRow.subscribed) && (userRow.expiry === 0 || userRow.expiry > Date.now());
        const sessionUser = {
          id: userRow.id,
          role: 'customer' as const,
          name: userRow.name || name || 'Member',
          email: userRow.email || email,
          phone: userRow.phone || phone,
        };
        const token = await createSession(env, sessionUser);
        return jsonResponse(
          req,
          env,
          {
            ok: true,
            token,
            user: {
              ...sessionUser,
              subscribed: isActive,
              plan: isActive ? userRow.plan : null,
              status: userRow.status || 'approved',
              expiry: Number(userRow.expiry || 0),
            },
          },
          200,
          { 'Set-Cookie': makeSessionCookie(token, SESSION_TTL_MS / 1000) }
        );
      }

      if (path === '/api/me' && method === 'GET') {
        const session = await getSession(req, env);
        if (!session) return jsonResponse(req, env, { ok: false, error: 'Not signed in.' }, 401);

        if (session.role === 'admin') {
          return jsonResponse(req, env, {
            ok: true,
            token: session.token,
            user: {
              id: session.id,
              name: session.name,
              email: session.email,
              phone: session.phone,
              role: 'admin',
              isAdmin: true,
              subscribed: true,
              plan: 'Admin',
              status: 'approved',
              expiry: 0,
              subscription: { active: true, plan: 'Admin', status: 'approved', expiry: 0 },
            },
          });
        }

        const userRow = await env.DB.prepare(`SELECT * FROM users WHERE id = ? LIMIT 1`)
          .bind(session.id)
          .first<UserRow>();
        if (!userRow) return jsonResponse(req, env, { ok: false, error: 'Account not found.' }, 401);
        const active = Boolean(userRow.subscribed) && (userRow.expiry === 0 || userRow.expiry > Date.now());
        return jsonResponse(req, env, {
          ok: true,
          token: session.token,
          user: {
            id: userRow.id,
            name: userRow.name,
            email: userRow.email,
            phone: userRow.phone,
            role: 'customer',
            isAdmin: false,
            subscribed: active,
            plan: active ? userRow.plan : null,
            status: userRow.status || 'approved',
            expiry: Number(userRow.expiry || 0),
            subscription: {
              active,
              plan: active ? userRow.plan : null,
              status: userRow.status || 'approved',
              expiry: Number(userRow.expiry || 0),
            },
          },
        });
      }

      if (path === '/api/logout' && method === 'POST') {
        const rawTok = getBearerOrCookieToken(req);
        if (rawTok) {
          const hash = await sha256Hex(rawTok);
          await env.DB.prepare(`DELETE FROM sessions WHERE token_hash = ?`).bind(hash).run();
        }
        return jsonResponse(req, env, { ok: true }, 200, { 'Set-Cookie': clearSessionCookie() });
      }

      // ------------------------------------------------------------------
      // NATIVE CLOUDFLARE R2 MEDIA STORAGE (vjemma-movies)
      // ------------------------------------------------------------------
      if (path === '/api/r2/upload-mode' && method === 'GET') {
        return jsonResponse(req, env, { ok: true, mode: 's3', chunkSize: CHUNK_SIZE_BYTES });
      }

      if (path === '/api/upload/single-url' && method === 'POST') {
        const admin = await requireAdmin(req, env);
        if (!admin) return jsonResponse(req, env, { ok: false, error: 'Admin access required.' }, 401);
        const body = await readJsonBody<{ folder?: string; fileName?: string; contentType?: string }>(req);
        const key = sanitizeKey(body.folder || 'movies', body.fileName || 'file.bin');
        const exp = Date.now() + 30 * 60 * 1000;
        const hmacSecret = await getUploadTicketSecret(env);
        const sig = await hmacSha256Hex(hmacSecret, `single|${key}|${exp}`);
        const kv = await readIntegrationsFromKv(env);
        const uploadUrl = `${getApiOrigin(req)}/api/upload/direct/${encodeKeyPath(key)}?exp=${exp}&sig=${sig}`;
        const publicUrl = getPublicUrlForKey(req, env, key, kv.r2?.publicUrl);
        return jsonResponse(req, env, {
          ok: true,
          key,
          uploadUrl,
          publicUrl,
          uploadHeaders: { 'Content-Type': body.contentType || 'application/octet-stream' },
        });
      }

      if (path.startsWith('/api/upload/direct/') && method === 'PUT') {
        const key = decodeURIComponent(path.slice('/api/upload/direct/'.length));
        if (!key || key.includes('..')) {
          return jsonResponse(req, env, { ok: false, error: 'Invalid upload key.' }, 400);
        }
        const exp = Number(url.searchParams.get('exp') || 0);
        const sig = (url.searchParams.get('sig') || '').trim();
        const hmacSecret = await getUploadTicketSecret(env);
        const expected = await hmacSha256Hex(hmacSecret, `single|${key}|${exp}`);
        if (!exp || Date.now() > exp || !timingSafeEqualStr(sig, expected)) {
          return jsonResponse(req, env, { ok: false, error: 'Invalid or expired upload URL.' }, 403);
        }
        if (!req.body) return jsonResponse(req, env, { ok: false, error: 'Empty upload body.' }, 400);
        const contentType = req.headers.get('content-type') || 'application/octet-stream';
        const contentLen = Number(req.headers.get('content-length') || 0);
        const bodyData: ArrayBuffer | ReadableStream<Uint8Array> =
          contentLen > 0 && contentLen <= 25 * 1024 * 1024 ? await req.arrayBuffer() : req.body;
        const saved = await env.MEDIA_BUCKET.put(key, bodyData, {
          httpMetadata: {
            contentType,
            cacheControl: 'public, max-age=31536000, immutable',
          },
        });
        const kv = await readIntegrationsFromKv(env);
        const publicUrl = getPublicUrlForKey(req, env, key, kv.r2?.publicUrl);
        await env.DB.prepare(
          `INSERT OR REPLACE INTO media (key, folder, file_name, content_type, size, public_url)
           VALUES (?, ?, ?, ?, ?, ?)`
        )
          .bind(key, key.split('/')[0] || 'movies', key.split('/').pop() || key, contentType, saved.size || 0, publicUrl)
          .run();
        return jsonResponse(req, env, { ok: true, key, publicUrl, etag: saved.etag });
      }

      if (path === '/api/upload/start' && method === 'POST') {
        const admin = await requireAdmin(req, env);
        if (!admin) return jsonResponse(req, env, { ok: false, error: 'Admin access required.' }, 401);
        const body = await readJsonBody<{ folder?: string; fileName?: string; contentType?: string }>(req);
        const key = sanitizeKey(body.folder || 'movies', body.fileName || 'video.mp4');
        const mpu = await env.MEDIA_BUCKET.createMultipartUpload(key, {
          httpMetadata: {
            contentType: body.contentType || 'application/octet-stream',
            cacheControl: 'public, max-age=31536000, immutable',
          },
        });
        const kv = await readIntegrationsFromKv(env);
        const publicUrl = getPublicUrlForKey(req, env, key, kv.r2?.publicUrl);
        return jsonResponse(req, env, {
          ok: true,
          key,
          uploadId: mpu.uploadId,
          publicUrl,
          chunkSize: CHUNK_SIZE_BYTES,
        });
      }

      if ((path === '/api/upload/part-url' || path === '/api/r2/multipart/sign-parts') && method === 'POST') {
        const admin = await requireAdmin(req, env);
        if (!admin) return jsonResponse(req, env, { ok: false, error: 'Admin access required.' }, 401);
        const body = await readJsonBody<{ key?: string; uploadId?: string; partNumber?: number; partNumbers?: number[] }>(req);
        const key = String(body.key || '').trim();
        const uploadId = String(body.uploadId || '').trim();
        if (!key || !uploadId) {
          return jsonResponse(req, env, { ok: false, error: 'Missing key or uploadId.' }, 400);
        }
        const hmacSecret = await getUploadTicketSecret(env);
        const exp = Date.now() + 2 * 60 * 60 * 1000;
        if (path === '/api/upload/part-url') {
          const partNumber = Math.max(1, Number(body.partNumber || 1));
          const sig = await hmacSha256Hex(hmacSecret, `part|${key}|${uploadId}|${partNumber}|${exp}`);
          return jsonResponse(req, env, {
            ok: true,
            url: `${getApiOrigin(req)}/api/upload/part/${encodeKeyPath(key)}?uploadId=${encodeURIComponent(uploadId)}&partNumber=${partNumber}&exp=${exp}&sig=${sig}`,
          });
        }
        const nums = Array.isArray(body.partNumbers) ? body.partNumbers : [];
        const urls: Record<string, string> = {};
        for (const n of nums) {
          const pn = Math.max(1, Number(n));
          const sig = await hmacSha256Hex(hmacSecret, `part|${key}|${uploadId}|${pn}|${exp}`);
          urls[String(pn)] = `${getApiOrigin(req)}/api/upload/part/${encodeKeyPath(key)}?uploadId=${encodeURIComponent(uploadId)}&partNumber=${pn}&exp=${exp}&sig=${sig}`;
        }
        return jsonResponse(req, env, { ok: true, urls });
      }

      if (path.startsWith('/api/upload/part/') && method === 'PUT') {
        const key = decodeURIComponent(path.slice('/api/upload/part/'.length));
        if (!key || key.includes('..')) {
          return jsonResponse(req, env, { ok: false, error: 'Invalid part key.' }, 400);
        }
        const uploadId = url.searchParams.get('uploadId') || '';
        const partNumber = Number(url.searchParams.get('partNumber') || 0);
        const exp = Number(url.searchParams.get('exp') || 0);
        const sig = url.searchParams.get('sig') || '';
        const hmacSecret = await getUploadTicketSecret(env);
        const expected = await hmacSha256Hex(hmacSecret, `part|${key}|${uploadId}|${partNumber}|${exp}`);
        if (!uploadId || !partNumber || !exp || Date.now() > exp || !timingSafeEqualStr(sig, expected)) {
          return jsonResponse(req, env, { ok: false, error: 'Invalid or expired part upload URL.' }, 403);
        }
        const partBuffer = await req.arrayBuffer();
        if (!partBuffer.byteLength) return jsonResponse(req, env, { ok: false, error: 'Empty part body.' }, 400);
        const mpu = env.MEDIA_BUCKET.resumeMultipartUpload(key, uploadId);
        const uploaded = await mpu.uploadPart(partNumber, partBuffer);
        const headers = buildCorsHeaders(req, env);
        headers.set('ETag', uploaded.etag);
        headers.set('Content-Type', 'application/json');
        return new Response(JSON.stringify({ ok: true, partNumber: uploaded.partNumber, etag: uploaded.etag }), {
          status: 200,
          headers,
        });
      }

      if (path === '/api/r2/multipart/parts' && method === 'POST') {
        const admin = await requireAdmin(req, env);
        if (!admin) return jsonResponse(req, env, { ok: false, error: 'Admin access required.' }, 401);
        const body = await readJsonBody<{ uploadId?: string }>(req);
        const resume = await env.DB.prepare(
          `SELECT completed_parts FROM upload_resumes WHERE upload_id = ? LIMIT 1`
        )
          .bind(String(body.uploadId || ''))
          .first<{ completed_parts: string }>();
        const list = safeJsonParse<Array<{ PartNumber: number; ETag: string }>>(resume?.completed_parts, []);
        return jsonResponse(req, env, {
          ok: true,
          parts: list.map((p) => ({ partNumber: p.PartNumber, etag: p.ETag, size: CHUNK_SIZE_BYTES })),
        });
      }

      if (path === '/api/upload/complete' && method === 'POST') {
        const admin = await requireAdmin(req, env);
        if (!admin) return jsonResponse(req, env, { ok: false, error: 'Admin access required.' }, 401);
        const body = await readJsonBody<{
          key?: string;
          uploadId?: string;
          parts?: Array<{ PartNumber: number; ETag: string }>;
        }>(req);
        const key = String(body.key || '').trim();
        const uploadId = String(body.uploadId || '').trim();
        const parts = (Array.isArray(body.parts) ? body.parts : [])
          .map((p) => ({ partNumber: Number(p.PartNumber), etag: String(p.ETag || '') }))
          .filter((p) => p.partNumber > 0 && p.etag)
          .sort((a, b) => a.partNumber - b.partNumber);
        if (!key || key.includes('..') || !uploadId || parts.length === 0) {
          return jsonResponse(req, env, { ok: false, error: 'Missing or invalid multipart completion details.' }, 400);
        }
        const mpu = env.MEDIA_BUCKET.resumeMultipartUpload(key, uploadId);
        await mpu.complete(parts);
        const kv = await readIntegrationsFromKv(env);
        const publicUrl = getPublicUrlForKey(req, env, key, kv.r2?.publicUrl);
        const head = await env.MEDIA_BUCKET.head(key).catch(() => null);
        await env.DB.prepare(
          `INSERT OR REPLACE INTO media (key, folder, file_name, content_type, size, public_url)
           VALUES (?, ?, ?, ?, ?, ?)`
        )
          .bind(
            key,
            key.split('/')[0] || 'movies',
            key.split('/').pop() || key,
            head?.httpMetadata?.contentType || 'video/mp4',
            head?.size || 0,
            publicUrl
          )
          .run();
        await env.DB.prepare(`DELETE FROM upload_resumes WHERE upload_id = ?`).bind(uploadId).run();
        return jsonResponse(req, env, { ok: true, key, publicUrl });
      }

      if (path === '/api/upload/abort' && method === 'POST') {
        const admin = await requireAdmin(req, env);
        if (!admin) return jsonResponse(req, env, { ok: false, error: 'Admin access required.' }, 401);
        const body = await readJsonBody<{ key?: string; uploadId?: string }>(req);
        if (body.key && body.uploadId) {
          await env.MEDIA_BUCKET.resumeMultipartUpload(body.key, body.uploadId).abort().catch(() => undefined);
          await env.DB.prepare(`DELETE FROM upload_resumes WHERE upload_id = ?`).bind(body.uploadId).run();
        }
        return jsonResponse(req, env, { ok: true });
      }

      if (path === '/api/upload/resume') {
        const admin = await requireAdmin(req, env);
        if (!admin) return jsonResponse(req, env, { ok: false, error: 'Admin access required.' }, 401);
        if (method === 'GET') {
          const fp = (url.searchParams.get('fingerprint') || '').trim();
          const row = await env.DB.prepare(`SELECT * FROM upload_resumes WHERE fingerprint = ? LIMIT 1`)
            .bind(fp)
            .first<Record<string, unknown>>();
          return jsonResponse(req, env, {
            ok: true,
            resume: row
              ? {
                  fingerprint: row.fingerprint,
                  key: row.key,
                  uploadId: row.upload_id,
                  publicUrl: row.public_url,
                  totalSize: row.total_size,
                  totalParts: row.total_parts,
                  chunkSize: row.chunk_size,
                  completedParts: safeJsonParse(String(row.completed_parts || '[]'), []),
                  updatedAt: row.updated_at,
                }
              : null,
          });
        }
        if (method === 'POST') {
          const b = await readJsonBody<Record<string, unknown>>(req);
          const fp = String(b.fingerprint || '').trim();
          if (!fp) return jsonResponse(req, env, { ok: false }, 400);
          await env.DB.prepare(
            `INSERT OR REPLACE INTO upload_resumes (fingerprint, key, upload_id, public_url, total_size, total_parts, chunk_size, completed_parts, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
            .bind(
              fp,
              String(b.key || ''),
              String(b.uploadId || ''),
              String(b.publicUrl || ''),
              Number(b.totalSize || 0),
              Number(b.totalParts || 0),
              Number(b.chunkSize || CHUNK_SIZE_BYTES),
              JSON.stringify(b.completedParts || []),
              Date.now()
            )
            .run();
          return jsonResponse(req, env, { ok: true });
        }
        if (method === 'DELETE') {
          const fp = (url.searchParams.get('fingerprint') || '').trim();
          if (fp) await env.DB.prepare(`DELETE FROM upload_resumes WHERE fingerprint = ?`).bind(fp).run();
          return jsonResponse(req, env, { ok: true });
        }
      }

      if (path.startsWith('/api/media/') && (method === 'GET' || method === 'HEAD')) {
        const key = decodeURIComponent(path.slice('/api/media/'.length));
        if (!key || key.includes('..')) return jsonResponse(req, env, { ok: false, error: 'Invalid key.' }, 400);

        const rangeHeader = req.headers.get('range');
        if (rangeHeader) {
          const head = await env.MEDIA_BUCKET.head(key);
          if (!head) return new Response('Not found', { status: 404, headers: buildCorsHeaders(req, env) });
          const match = rangeHeader.match(/bytes=(\d*)-(\d*)/);
          if (match) {
            let start = match[1] ? Number(match[1]) : 0;
            let end = match[2] ? Math.min(Number(match[2]), head.size - 1) : head.size - 1;
            if (!match[1] && match[2]) {
              // Suffix byte range: bytes=-500
              const suffixLen = Math.min(Number(match[2]), head.size);
              start = Math.max(0, head.size - suffixLen);
              end = head.size - 1;
            }
            if (start >= head.size || end < start) {
              const h = buildCorsHeaders(req, env);
              h.set('Content-Range', `bytes */${head.size}`);
              return new Response(null, { status: 416, headers: h });
            }
            const length = Math.max(0, end - start + 1);
            const obj = await env.MEDIA_BUCKET.get(key, { range: { offset: start, length } });
            if (!obj) return new Response('Not found', { status: 404, headers: buildCorsHeaders(req, env) });
            const headers = buildCorsHeaders(req, env);
            obj.writeHttpMetadata(headers);
            if (!headers.get('content-type')) headers.set('Content-Type', 'application/octet-stream');
            headers.set('Accept-Ranges', 'bytes');
            headers.set('Content-Range', `bytes ${start}-${end}/${head.size}`);
            headers.set('Content-Length', String(length));
            headers.set('Cache-Control', 'public, max-age=31536000, immutable');
            return new Response(method === 'HEAD' ? null : obj.body, { status: 206, headers });
          }
        }

        const obj = await env.MEDIA_BUCKET.get(key);
        if (!obj) return new Response('Not found', { status: 404, headers: buildCorsHeaders(req, env) });
        const headers = buildCorsHeaders(req, env);
        obj.writeHttpMetadata(headers);
        if (!headers.get('content-type')) headers.set('Content-Type', 'application/octet-stream');
        headers.set('Accept-Ranges', 'bytes');
        headers.set('Content-Length', String(obj.size));
        headers.set('Cache-Control', 'public, max-age=31536000, immutable');
        headers.set('ETag', obj.httpEtag);
        return new Response(method === 'HEAD' ? null : obj.body, { status: 200, headers });
      }

      if (path === '/api/download' && method === 'GET') {
        const rawUrl = (url.searchParams.get('url') || '').trim();
        const fileName = (url.searchParams.get('filename') || 'vj-emma-video.mp4')
          .replace(/[^a-zA-Z0-9._\s-]/g, '_')
          .slice(0, 140) || 'vj-emma-video.mp4';
        if (!rawUrl) return jsonResponse(req, env, { ok: false, error: 'Missing url.' }, 400);
        let parsed: URL;
        try {
          parsed = new URL(rawUrl);
        } catch {
          return jsonResponse(req, env, { ok: false, error: 'Invalid url.' }, 400);
        }
        const kv = await readIntegrationsFromKv(env);
        if (parsed.protocol !== 'https:' || !isAllowedDownloadHost(parsed.hostname, env, kv.r2?.publicUrl)) {
          return jsonResponse(req, env, { ok: false, error: 'Download host not allowed.' }, 403);
        }
        // Serve directly from R2 binding if URL points at our /api/media/ route
        const mediaPrefix = '/api/media/';
        if (parsed.pathname.startsWith(mediaPrefix)) {
          const r2Key = decodeURIComponent(parsed.pathname.slice(mediaPrefix.length));
          if (r2Key && !r2Key.includes('..')) {
            const obj = await env.MEDIA_BUCKET.get(r2Key);
            if (obj) {
              const h = buildCorsHeaders(req, env);
              obj.writeHttpMetadata(h);
              h.set('Content-Disposition', `attachment; filename="${fileName}"`);
              h.set('Content-Length', String(obj.size));
              return new Response(obj.body, { status: 200, headers: h });
            }
          }
        }
        const upstream = await fetch(parsed.toString());
        if (!upstream.ok || !upstream.body) {
          return jsonResponse(req, env, { ok: false, error: `Upstream HTTP ${upstream.status}` }, 502);
        }
        const h = buildCorsHeaders(req, env);
        h.set('Content-Type', upstream.headers.get('content-type') || 'application/octet-stream');
        const cl = upstream.headers.get('content-length');
        if (cl) h.set('Content-Length', cl);
        h.set('Content-Disposition', `attachment; filename="${fileName}"`);
        return new Response(upstream.body, { status: 200, headers: h });
      }

      if (path === '/api/download-url' && method === 'GET') {
        const rawUrl = (url.searchParams.get('url') || '').trim();
        if (!rawUrl || !/^https?:\/\//i.test(rawUrl)) {
          return jsonResponse(req, env, { ok: false, error: 'Invalid URL.' }, 400);
        }
        const kv = await readIntegrationsFromKv(env);
        const parsed = new URL(rawUrl);
        if (!isAllowedDownloadHost(parsed.hostname, env, kv.r2?.publicUrl)) {
          return jsonResponse(req, env, { ok: false, error: 'Download host not allowed.' }, 403);
        }
        return jsonResponse(req, env, { ok: true, url: rawUrl });
      }

      if (path === '/api/video/stream-check' && method === 'GET') {
        return jsonResponse(req, env, { ok: true, available: false });
      }

      // ------------------------------------------------------------------
      // CATALOG & SYNC (ALL PERMANENT IN D1 + KV)
      // ------------------------------------------------------------------
      if ((path === '/api/catalog' || path === '/api/movies') && method === 'GET') {
        const limit = Math.max(1, Math.min(200, Number(url.searchParams.get('limit') || 40)));
        const offset = Math.max(0, Number(url.searchParams.get('offset') || 0));
        const includeMeta = url.searchParams.get('includeMeta') !== '0' && path === '/api/catalog';
        const forceR2 = url.searchParams.get('source') === 'r2';
        const forceImportParam = (url.searchParams.get('force_import') || '').trim().toLowerCase();
        const forceImport =
          forceImportParam === '1' || forceImportParam === 'true' || forceImportParam === 'yes';

        let totalRow = await env.DB.prepare(`SELECT COUNT(*) as cnt FROM movies`)
          .first<{ cnt: number }>()
          .catch(() => ({ cnt: 0 }));
        const d1Before = Number(totalRow?.cnt || 0);
        let d1Total = d1Before;

        // Always compare D1 movie count against the live R2 vjemma_db_movies_v1.json count
        // so partial D1 states (e.g. D1 has 3 rows while R2 has the full catalog) ALWAYS trigger
        // a full non-destructive import/merge of ALL R2 backups without requiring admin login.
        const r2CountInfo = await getR2MovieCount(env).catch(() => ({ count: 0, source: null }));
        const needsAutoImport =
          forceImport ||
          (!forceR2 && (await shouldAutoImportFromR2(env, d1Total, r2CountInfo.count)));

        let importReport: Record<string, unknown> | undefined;
        if (needsAutoImport) {
          try {
            const importRes = await runAutoImportOnce(env);
            totalRow = await env.DB.prepare(`SELECT COUNT(*) as cnt FROM movies`)
              .first<{ cnt: number }>()
              .catch(() => ({ cnt: 0 }));
            d1Total = Number(totalRow?.cnt || 0);
            if (forceImport) {
              importReport = {
                ran: true,
                ok: importRes.ok,
                bucket: importRes.bucket,
                source: importRes.source,
                d1MovieCountBefore: d1Before,
                r2MovieCount: r2CountInfo.count,
                d1MovieCountAfter: d1Total,
                imported: importRes.imported,
                warnings: importRes.warnings,
              };
            }
          } catch (err) {
            if (forceImport) {
              importReport = {
                ran: true,
                ok: false,
                bucket: DEFAULT_R2_BUCKET_NAME,
                d1MovieCountBefore: d1Before,
                r2MovieCount: r2CountInfo.count,
                d1MovieCountAfter: d1Total,
                error: err instanceof Error ? err.message : String(err),
              };
            }
            // Fall through to direct public R2 read below so users still get the real catalog
          }
        }

        const versionInfo = await getCatalogVersionInfo(env).catch(() => ({ version: 1, updatedAt: 0 }));

        // If D1 is still behind R2 (or empty, or source=r2 is explicitly requested), read public
        // catalog directly from the real R2 JSON files in vjemma-movies (NO sample/mock data).
        if (forceR2 || d1Total === 0 || r2CountInfo.count > d1Total) {
          const r2Cat = await loadFullCatalogFromR2(env);
          if (r2Cat.movies.length > d1Total || (forceR2 && (r2Cat.seasons.length > 0 || r2Cat.banners.length > 0))) {
            const total = r2Cat.movies.length;
            const pageMovies = r2Cat.movies.slice(offset, offset + limit);
            const nextOffset = offset + pageMovies.length;

            if (!includeMeta) {
              return jsonResponse(req, env, {
                ok: true,
                source: r2Cat.source,
                movies: pageMovies,
                pagination: { total, hasMore: nextOffset < total, nextOffset },
                ...(importReport ? { importReport } : {}),
                ...versionInfo,
              });
            }

            const kvSettingsRaw = await env.SETTINGS_KV.get(KV_KEYS.siteSettings).catch(() => null);
            const kvSettings = safeJsonParse<Record<string, unknown>>(kvSettingsRaw, {});
            const mergedSettings =
              r2Cat.settings && Object.keys(r2Cat.settings).length > 0
                ? { ...r2Cat.settings, ...kvSettings }
                : kvSettings;

            return jsonResponse(req, env, {
              ok: true,
              source: r2Cat.source,
              movies: pageMovies,
              seasons: r2Cat.seasons,
              episodes: r2Cat.episodes,
              banners: r2Cat.banners,
              liveTvChannels: r2Cat.liveTvChannels,
              likes: r2Cat.likes,
              comments: r2Cat.comments,
              requests: r2Cat.requests,
              notifications: r2Cat.notifications,
              downloadCounts: r2Cat.downloadCounts,
              settings: mergedSettings,
              pagination: { total, hasMore: nextOffset < total, nextOffset },
              ...(importReport ? { importReport } : {}),
              ...versionInfo,
            });
          }
        }

        const total = d1Total;
        const movieRows = await env.DB.prepare(
          `SELECT data FROM movies ORDER BY sort_order ASC, created_at DESC LIMIT ? OFFSET ?`
        )
          .bind(limit, offset)
          .all<{ data: string }>();
        const movies = (movieRows.results || [])
          .map((r, i) => normalizeMovieFromR2(safeJsonParse<Record<string, unknown>>(r.data, {}), offset + i))
          .filter((m): m is Record<string, unknown> => Boolean(m));

        const nextOffset = offset + movies.length;

        if (!includeMeta) {
          return jsonResponse(req, env, {
            ok: true,
            source: 'd1',
            movies,
            pagination: { total, hasMore: nextOffset < total, nextOffset },
            ...(importReport ? { importReport } : {}),
            ...versionInfo,
          });
        }

        const [seriesRes, bannersRes, liveRes, likesRes, commentsRes, reqsRes, notifRes, dlRes, settingsRaw] =
          await Promise.all([
            env.DB.prepare(`SELECT kind, data FROM series ORDER BY sort_order ASC, created_at DESC`).all<{ kind: string; data: string }>(),
            env.DB.prepare(`SELECT data FROM banners ORDER BY sort_order ASC`).all<{ data: string }>(),
            env.DB.prepare(`SELECT data FROM live_tv ORDER BY sort_order ASC`).all<{ data: string }>(),
            env.DB.prepare(`SELECT item_id, data FROM social_likes`).all<{ item_id: string; data: string }>(),
            env.DB.prepare(`SELECT item_id, data FROM comments ORDER BY created_at DESC LIMIT 300`).all<{ item_id: string; data: string }>(),
            env.DB.prepare(`SELECT data FROM movie_requests ORDER BY created_at DESC LIMIT 100`).all<{ data: string }>(),
            env.DB.prepare(`SELECT data FROM notifications ORDER BY created_at DESC LIMIT 100`).all<{ data: string }>(),
            env.DB.prepare(`SELECT item_id, count FROM download_stats`).all<{ item_id: string; count: number }>(),
            env.SETTINGS_KV.get(KV_KEYS.siteSettings),
          ]);

        const seasons: unknown[] = [];
        const episodes: unknown[] = [];
        for (const r of seriesRes.results || []) {
          const item = safeJsonParse(r.data, null);
          if (!item) continue;
          if (r.kind === 'episode') episodes.push(item);
          else seasons.push(item);
        }

        const likes: Record<string, unknown> = {};
        for (const r of likesRes.results || []) {
          likes[r.item_id] = safeJsonParse(r.data, {});
        }
        const comments: Record<string, unknown[]> = {};
        for (const r of commentsRes.results || []) {
          if (!comments[r.item_id]) comments[r.item_id] = [];
          comments[r.item_id].push(safeJsonParse(r.data, {}));
        }
        const downloadCounts: Record<string, number> = {};
        for (const r of dlRes.results || []) {
          downloadCounts[r.item_id] = Number(r.count || 0);
        }

        return jsonResponse(req, env, {
          ok: true,
          source: 'd1',
          movies,
          seasons,
          episodes,
          banners: (bannersRes.results || []).map((r) => safeJsonParse(r.data, {})),
          liveTvChannels: (liveRes.results || []).map((r) => safeJsonParse(r.data, {})),
          likes,
          comments,
          requests: (reqsRes.results || []).map((r) => safeJsonParse(r.data, {})),
          notifications: (notifRes.results || []).map((r) => safeJsonParse(r.data, {})),
          downloadCounts,
          settings: safeJsonParse(settingsRaw, {}),
          pagination: { total, hasMore: nextOffset < total, nextOffset },
          ...(importReport ? { importReport } : {}),
          ...versionInfo,
        });
      }

      if (path === '/api/admin/import-r2-catalog' && method === 'POST') {
        const admin = await requireAdmin(req, env);
        if (!admin) return jsonResponse(req, env, { ok: false, error: 'Admin access required.' }, 401);
        const result = await importLegacyR2CatalogIntoD1(env);
        return jsonResponse(
          req,
          env,
          {
            ...result,
            message: result.ok
              ? `Imported from ${result.bucket}: ${result.imported.movies} movies, ${result.imported.seasons} seasons, ${result.imported.episodes} episodes, ${result.imported.media} media, ${result.imported.notifications} notifications, ${result.imported.orders} orders, ${result.imported.paymentPlans} payment plans (integrations: ${result.imported.integrationsImported ? 'yes' : 'skipped'}, admin auth: ${result.imported.adminAuthImported ? 'yes' : 'kept existing'}).`
              : `No backup items found in ${result.bucket}. Check R2 bucket binding or LEGACY_R2_WORKER_URL.`,
          },
          result.ok ? 200 : 404
        );
      }

      if (path === '/api/catalog/sync' && method === 'POST') {
        const body = await readJsonBody<{
          movies?: Array<Record<string, unknown>>;
          changedMovies?: Array<Record<string, unknown>>;
          deletedMovieIds?: string[];
          seasons?: Array<Record<string, unknown>>;
          changedSeasons?: Array<Record<string, unknown>>;
          deletedSeasonIds?: string[];
          episodes?: Array<Record<string, unknown>>;
          changedEpisodes?: Array<Record<string, unknown>>;
          deletedEpisodeIds?: string[];
          banners?: Array<Record<string, unknown>>;
          liveTvChannels?: Array<Record<string, unknown>>;
          settings?: Record<string, unknown>;
          settingsPatch?: Record<string, unknown>;
          likes?: Record<string, unknown>;
          likesPatch?: Record<string, unknown>;
          commentsPatch?: Record<string, Array<Record<string, unknown>>>;
        }>(req);

        const hasAdminMutations =
          Array.isArray(body.movies) ||
          (Array.isArray(body.changedMovies) && body.changedMovies.length > 0) ||
          (Array.isArray(body.deletedMovieIds) && body.deletedMovieIds.length > 0) ||
          Array.isArray(body.seasons) ||
          (Array.isArray(body.changedSeasons) && body.changedSeasons.length > 0) ||
          (Array.isArray(body.deletedSeasonIds) && body.deletedSeasonIds.length > 0) ||
          Array.isArray(body.episodes) ||
          (Array.isArray(body.changedEpisodes) && body.changedEpisodes.length > 0) ||
          (Array.isArray(body.deletedEpisodeIds) && body.deletedEpisodeIds.length > 0) ||
          Array.isArray(body.banners) ||
          Array.isArray(body.liveTvChannels) ||
          Boolean(body.settings) ||
          Boolean(body.settingsPatch && Object.keys(body.settingsPatch).length > 0);

        if (hasAdminMutations) {
          const admin = await requireAdmin(req, env);
          if (!admin) return jsonResponse(req, env, { ok: false, error: 'Admin access required.' }, 401);
        }

        const stmts: ReturnType<Env['DB']['prepare']>[] = [];

        // Movies: support safe diff upsert/delete AND full-array sync
        if (Array.isArray(body.changedMovies)) {
          body.changedMovies.forEach((m, i) => {
            const id = String(m.id || '').trim();
            if (!id) return;
            stmts.push(
              env.DB.prepare(
                `INSERT INTO movies (id, category, genre, data, sort_order, created_at, updated_at)
                 VALUES (?, ?, ?, ?, ?, datetime('now'), datetime('now'))
                 ON CONFLICT(id) DO UPDATE SET
                   category = excluded.category,
                   genre = excluded.genre,
                   data = excluded.data,
                   updated_at = datetime('now')`
              ).bind(id, String(m.category || ''), String(m.genre || ''), JSON.stringify(m), i)
            );
          });
        } else if (Array.isArray(body.movies)) {
          stmts.push(env.DB.prepare(`DELETE FROM movies`));
          body.movies.forEach((m, i) => {
            const id = String(m.id || `mov_${i}_${Date.now()}`);
            stmts.push(
              env.DB.prepare(
                `INSERT OR REPLACE INTO movies (id, category, genre, data, sort_order, updated_at)
                 VALUES (?, ?, ?, ?, ?, datetime('now'))`
              ).bind(id, String(m.category || ''), String(m.genre || ''), JSON.stringify(m), i)
            );
          });
        }
        if (Array.isArray(body.deletedMovieIds)) {
          for (const delId of body.deletedMovieIds) {
            const clean = String(delId || '').trim();
            if (clean) stmts.push(env.DB.prepare(`DELETE FROM movies WHERE id = ?`).bind(clean));
          }
        }

        // Seasons: safe diff upsert/delete AND full-array sync
        if (Array.isArray(body.changedSeasons)) {
          body.changedSeasons.forEach((s, i) => {
            const id = String(s.id || '').trim();
            if (!id) return;
            stmts.push(
              env.DB.prepare(
                `INSERT INTO series (id, kind, parent_id, data, sort_order, created_at, updated_at)
                 VALUES (?, 'season', '', ?, ?, datetime('now'), datetime('now'))
                 ON CONFLICT(id) DO UPDATE SET data = excluded.data, updated_at = datetime('now')`
              ).bind(id, JSON.stringify(s), i)
            );
          });
        } else if (Array.isArray(body.seasons)) {
          stmts.push(env.DB.prepare(`DELETE FROM series WHERE kind = 'season'`));
          body.seasons.forEach((s, i) => {
            const id = String(s.id || `sea_${i}_${Date.now()}`);
            stmts.push(
              env.DB.prepare(
                `INSERT OR REPLACE INTO series (id, kind, parent_id, data, sort_order, updated_at)
                 VALUES (?, 'season', '', ?, ?, datetime('now'))`
              ).bind(id, JSON.stringify(s), i)
            );
          });
        }
        if (Array.isArray(body.deletedSeasonIds)) {
          for (const delId of body.deletedSeasonIds) {
            const clean = String(delId || '').trim();
            if (clean) stmts.push(env.DB.prepare(`DELETE FROM series WHERE id = ? AND kind = 'season'`).bind(clean));
          }
        }

        // Episodes: safe diff upsert/delete AND full-array sync
        if (Array.isArray(body.changedEpisodes)) {
          body.changedEpisodes.forEach((e, i) => {
            const id = String(e.id || '').trim();
            if (!id) return;
            stmts.push(
              env.DB.prepare(
                `INSERT INTO series (id, kind, parent_id, data, sort_order, created_at, updated_at)
                 VALUES (?, 'episode', ?, ?, ?, datetime('now'), datetime('now'))
                 ON CONFLICT(id) DO UPDATE SET parent_id = excluded.parent_id, data = excluded.data, updated_at = datetime('now')`
              ).bind(id, String(e.seasonId || ''), JSON.stringify(e), i)
            );
          });
        } else if (Array.isArray(body.episodes)) {
          stmts.push(env.DB.prepare(`DELETE FROM series WHERE kind = 'episode'`));
          body.episodes.forEach((e, i) => {
            const id = String(e.id || `ep_${i}_${Date.now()}`);
            stmts.push(
              env.DB.prepare(
                `INSERT OR REPLACE INTO series (id, kind, parent_id, data, sort_order, updated_at)
                 VALUES (?, 'episode', ?, ?, ?, datetime('now'))`
              ).bind(id, String(e.seasonId || ''), JSON.stringify(e), i)
            );
          });
        }
        if (Array.isArray(body.deletedEpisodeIds)) {
          for (const delId of body.deletedEpisodeIds) {
            const clean = String(delId || '').trim();
            if (clean) stmts.push(env.DB.prepare(`DELETE FROM series WHERE id = ? AND kind = 'episode'`).bind(clean));
          }
        }

        if (Array.isArray(body.banners)) {
          stmts.push(env.DB.prepare(`DELETE FROM banners`));
          body.banners.forEach((b, i) => {
            const id = String(b.id || `ban_${i}_${Date.now()}`);
            stmts.push(
              env.DB.prepare(`INSERT OR REPLACE INTO banners (id, data, sort_order) VALUES (?, ?, ?)`)
                .bind(id, JSON.stringify(b), i)
            );
          });
        }
        if (Array.isArray(body.liveTvChannels)) {
          stmts.push(env.DB.prepare(`DELETE FROM live_tv`));
          body.liveTvChannels.forEach((c, i) => {
            const id = String(c.id || `tv_${i}_${Date.now()}`);
            stmts.push(
              env.DB.prepare(`INSERT OR REPLACE INTO live_tv (id, data, sort_order) VALUES (?, ?, ?)`)
                .bind(id, JSON.stringify(c), i)
            );
          });
        }

        const likesUpdate = body.likesPatch || body.likes;
        if (likesUpdate && typeof likesUpdate === 'object') {
          for (const [id, val] of Object.entries(likesUpdate)) {
            stmts.push(
              env.DB.prepare(`INSERT OR REPLACE INTO social_likes (item_id, data, updated_at) VALUES (?, ?, datetime('now'))`)
                .bind(id, JSON.stringify(val))
            );
          }
        }

        if (body.commentsPatch && typeof body.commentsPatch === 'object') {
          for (const [itemId, list] of Object.entries(body.commentsPatch)) {
            if (!Array.isArray(list)) continue;
            stmts.push(env.DB.prepare(`DELETE FROM comments WHERE item_id = ?`).bind(itemId));
            for (const c of list.slice(0, 200)) {
              const cid = String((c as Record<string, unknown>)?.id || `cmt_${Date.now()}_${randomToken(3)}`);
              stmts.push(
                env.DB.prepare(`INSERT OR REPLACE INTO comments (id, item_id, user_id, data) VALUES (?, ?, '', ?)`)
                  .bind(cid, itemId, JSON.stringify(c))
              );
            }
          }
        }

        if (stmts.length > 0) {
          for (let i = 0; i < stmts.length; i += 50) {
            await env.DB.batch(stmts.slice(i, i + 50));
          }
        }

        if (body.settingsPatch && typeof body.settingsPatch === 'object') {
          const existingRaw = await env.SETTINGS_KV.get(KV_KEYS.siteSettings);
          const existingSettings = safeJsonParse<Record<string, unknown>>(existingRaw, {});
          await env.SETTINGS_KV.put(
            KV_KEYS.siteSettings,
            JSON.stringify({ ...existingSettings, ...body.settingsPatch })
          );
        } else if (body.settings && typeof body.settings === 'object') {
          await env.SETTINGS_KV.put(KV_KEYS.siteSettings, JSON.stringify(body.settings));
        }

        const info = await bumpCatalogVersion(env);
        return jsonResponse(req, env, { ok: true, ...info });
      }

      // ------------------------------------------------------------------
      // ADMIN INTEGRATIONS & SETTINGS (KV + SECRETS)
      // ------------------------------------------------------------------
      if (path === '/api/admin/integrations' && method === 'GET') {
        const admin = await requireAdmin(req, env);
        if (!admin) return jsonResponse(req, env, { ok: false, error: 'Admin access required.' }, 401);
        const kv = await readIntegrationsFromKv(env);
        return jsonResponse(req, env, { ok: true, ...buildIntegrationsView(req, env, kv) });
      }

      if (path === '/api/admin/r2-settings' && method === 'POST') {
        const admin = await requireAdmin(req, env);
        if (!admin) return jsonResponse(req, env, { ok: false, error: 'Admin access required.' }, 401);
        const body = await readJsonBody<{ publicUrl?: string; bucketName?: string }>(req);
        const nextPub = String(body.publicUrl || '').trim().replace(/\/+$/, '');
        if (nextPub && !/^https?:\/\//i.test(nextPub)) {
          return jsonResponse(req, env, { ok: false, error: 'R2 Public URL must start with https:// or http://.' }, 400);
        }
        const kv = await readIntegrationsFromKv(env);
        kv.r2 = {
          publicUrl: nextPub || kv.r2?.publicUrl || '',
          bucketName: String(body.bucketName || DEFAULT_R2_BUCKET_NAME).trim() || DEFAULT_R2_BUCKET_NAME,
        };
        await writeIntegrationsToKv(env, kv);
        return jsonResponse(req, env, {
          ok: true,
          message: 'R2 public URL saved permanently in Cloudflare KV.',
          ...buildIntegrationsView(req, env, kv),
        });
      }

      if (path === '/api/media-list' && method === 'GET') {
        const admin = await requireAdmin(req, env);
        if (!admin) return jsonResponse(req, env, { ok: false, error: 'Admin access required.' }, 401);
        const rows = await env.DB.prepare(
          `SELECT key, folder, file_name as fileName, content_type as contentType, size, public_url as publicUrl, created_at as createdAt FROM media ORDER BY created_at DESC LIMIT 200`
        ).all();
        return jsonResponse(req, env, { ok: true, items: rows.results || [] });
      }

      if (path === '/api/admin/r2-test' && method === 'POST') {
        const admin = await requireAdmin(req, env);
        if (!admin) return jsonResponse(req, env, { ok: false, error: 'Admin access required.' }, 401);
        const testKey = `_healthcheck/${Date.now()}.txt`;
        await env.MEDIA_BUCKET.put(testKey, 'ok', { httpMetadata: { contentType: 'text/plain' } });
        await env.MEDIA_BUCKET.delete(testKey);
        return jsonResponse(req, env, { ok: true, message: `Connected to Cloudflare R2 bucket ${DEFAULT_R2_BUCKET_NAME}!` });
      }

      if (path === '/api/admin/instapay-settings' && method === 'POST') {
        const admin = await requireAdmin(req, env);
        if (!admin) return jsonResponse(req, env, { ok: false, error: 'Admin access required.' }, 401);
        const body = await readJsonBody<Record<string, unknown>>(req);
        const kv = await readIntegrationsFromKv(env);
        const mode: PaymentMode = String(body.mode || kv.instapay?.mode || 'test').toLowerCase() === 'live' ? 'live' : 'test';
        kv.instapay = {
          apiKey: String(body.apiKey || '').trim() || kv.instapay?.apiKey || '',
          externalMerchantId: String(body.externalMerchantId ?? kv.instapay?.externalMerchantId ?? '').trim(),
          signingKey: String(body.signingKey || '').trim() || kv.instapay?.signingKey || '',
          callbackUrl: String(body.callbackUrl || kv.instapay?.callbackUrl || `${getApiOrigin(req)}/api/intesapay/callback`).trim(),
          baseUrl: validateIntesaPayUrl(String(body.baseUrl || ''), mode),
          mode,
        };
        await writeIntegrationsToKv(env, kv);
        return jsonResponse(req, env, {
          ok: true,
          message: `IntesaPay (${mode.toUpperCase()}) settings saved in Cloudflare KV.`,
          ...buildIntegrationsView(req, env, kv),
        });
      }

      if (path === '/api/admin/instapay-test' && method === 'POST') {
        const admin = await requireAdmin(req, env);
        if (!admin) return jsonResponse(req, env, { ok: false, error: 'Admin access required.' }, 401);
        const body = await readJsonBody<Record<string, unknown>>(req);
        const baseCfg = await resolveIntesaPayConfig(req, env);
        const mode: PaymentMode = String(body.mode || baseCfg.mode).toLowerCase() === 'live' ? 'live' : 'test';
        const cfg: IntesaPayConfig = {
          ...baseCfg,
          mode,
          apiKey: String(body.apiKey || '').trim() || baseCfg.apiKey,
          externalMerchantId: String(body.externalMerchantId ?? baseCfg.externalMerchantId).trim(),
          baseUrl: validateIntesaPayUrl(String(body.baseUrl || baseCfg.baseUrl), mode),
        };
        const result = await testIntesaPayConnection(cfg);
        return jsonResponse(req, env, result, result.ok ? 200 : 400);
      }

      if (path === '/api/admin/gosentepay-settings' && method === 'POST') {
        const admin = await requireAdmin(req, env);
        if (!admin) return jsonResponse(req, env, { ok: false, error: 'Admin access required.' }, 401);
        const body = await readJsonBody<Record<string, unknown>>(req);
        const kv = await readIntegrationsFromKv(env);
        const mode: PaymentMode = String(body.mode || kv.gosentepay?.mode || 'test').toLowerCase() === 'live' ? 'live' : 'test';
        kv.gosentepay = {
          apiKey: String(body.apiKey || '').trim() || kv.gosentepay?.apiKey || '',
          secretKey: String(body.secretKey || '').trim() || kv.gosentepay?.secretKey || '',
          callbackUrl: String(body.callbackUrl || kv.gosentepay?.callbackUrl || `${getApiOrigin(req)}/api/gosentepay/callback`).trim(),
          baseUrl: validateGosentePayUrl(String(body.baseUrl || '')),
          mode,
        };
        await writeIntegrationsToKv(env, kv);
        return jsonResponse(req, env, {
          ok: true,
          message: `GosentePay (${mode.toUpperCase()}) settings saved in Cloudflare KV.`,
          ...buildIntegrationsView(req, env, kv),
        });
      }

      if (path === '/api/admin/gosentepay-test' && method === 'POST') {
        const admin = await requireAdmin(req, env);
        if (!admin) return jsonResponse(req, env, { ok: false, error: 'Admin access required.' }, 401);
        const body = await readJsonBody<Record<string, unknown>>(req);
        const baseCfg = await resolveGosentePayConfig(req, env);
        const cfg: GosentePayConfig = {
          ...baseCfg,
          apiKey: String(body.apiKey || '').trim() || baseCfg.apiKey,
          secretKey: String(body.secretKey || '').trim() || baseCfg.secretKey,
          baseUrl: validateGosentePayUrl(String(body.baseUrl || baseCfg.baseUrl)),
        };
        try {
          await requestGosentePayToken(cfg);
          return jsonResponse(req, env, { ok: true, message: 'GosentePay connected successfully!' });
        } catch (err) {
          return jsonResponse(req, env, { ok: false, error: err instanceof Error ? err.message : 'Connection failed.' }, 400);
        }
      }

      // ------------------------------------------------------------------
      // ORDERS & PAYMENTS (D1 + GOSENTEPAY + INTESAPAY + WEBHOOKS)
      // ------------------------------------------------------------------
      if (path === '/api/payment-requests' && method === 'GET') {
        const session = await getSession(req, env);
        if (!session) return jsonResponse(req, env, { ok: false, error: 'Sign in required.' }, 401);
        const rows =
          session.role === 'admin'
            ? await env.DB.prepare(`SELECT * FROM orders ORDER BY created_at DESC LIMIT 300`).all<OrderRow>()
            : await env.DB.prepare(
                `SELECT * FROM orders WHERE user_id = ? OR (client_phone = ? AND ? != '') OR (LOWER(email) = LOWER(?) AND ? != '') ORDER BY created_at DESC LIMIT 100`
              )
                .bind(session.id, normalizeUgandaPhone(session.phone), normalizeUgandaPhone(session.phone), session.email, session.email)
                .all<OrderRow>();
        return jsonResponse(req, env, { ok: true, rows: (rows.results || []).map(formatOrderAsRow) });
      }

      if (path === '/api/payment-requests' && method === 'POST') {
        const session = await getSession(req, env);
        const body = await readJsonBody<{
          client_name?: string;
          client_phone?: string;
          email?: string;
          plan?: string;
          amount?: number;
          days?: number;
          method?: string;
        }>(req);
        const phone = normalizeUgandaPhone(body.client_phone || session?.phone || '');
        if (!phone) return jsonResponse(req, env, { ok: false, error: 'Phone number is required.' }, 400);
        const id = `ord_${Date.now()}_${randomToken(4)}`;
        const plan = String(body.plan || '1 Day Pass').trim();
        const days = inferDaysFromPlan(plan, Number(body.days || 1));
        const amount = Math.max(0, Number(body.amount || 0));
        await env.DB.prepare(
          `INSERT INTO orders (id, user_id, client_name, client_phone, email, plan, amount, days, method, provider, provider_ref, status, expiry)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'manual', ?, 'pending', 0)`
        )
          .bind(
            id,
            session?.id || '',
            body.client_name || session?.name || null,
            phone,
            String(body.email || session?.email || '').trim(),
            plan,
            amount,
            days,
            String(body.method || 'momo_pay').trim(),
            id
          )
          .run();
        const order = await env.DB.prepare(`SELECT * FROM orders WHERE id = ?`).bind(id).first<OrderRow>();
        return jsonResponse(req, env, { ok: true, ref: id, row: order ? formatOrderAsRow(order) : null });
      }

      if (path.startsWith('/api/payment-requests/') && !path.endsWith('/status')) {
        const admin = await requireAdmin(req, env);
        if (!admin) return jsonResponse(req, env, { ok: false, error: 'Admin access required.' }, 401);
        const id = decodeURIComponent(path.slice('/api/payment-requests/'.length));
        if (method === 'PATCH') {
          const body = await readJsonBody<{ status?: string; expiry?: number }>(req);
          const order = await env.DB.prepare(`SELECT * FROM orders WHERE id = ?`).bind(id).first<OrderRow>();
          if (!order) return jsonResponse(req, env, { ok: false, error: 'Order not found.' }, 404);
          if (body.status === 'approved') {
            const updated = await approveOrderAndActivateUser(env, order, order.provider || 'manual', order.provider_ref || id, { manualAdminApproval: true });
            return jsonResponse(req, env, { ok: true, row: formatOrderAsRow(updated) });
          }
          await env.DB.prepare(`UPDATE orders SET status = ?, updated_at = datetime('now') WHERE id = ?`)
            .bind(String(body.status || order.status), id)
            .run();
          return jsonResponse(req, env, { ok: true });
        }
        if (method === 'DELETE') {
          await env.DB.prepare(`DELETE FROM orders WHERE id = ?`).bind(id).run();
          return jsonResponse(req, env, { ok: true });
        }
      }

      if (path === '/api/gosentepay/deposit' && method === 'POST') {
        const session = await getSession(req, env);
        const body = await readJsonBody<{
          planName?: string;
          phone?: string;
          amount?: number;
          email?: string;
          name?: string;
        }>(req);
        const cfg = await resolveGosentePayConfig(req, env);
        const phone = normalizeUgandaPhone(body.phone || '');
        const plan = String(body.planName || '1 Day Pass').trim();
        const amount = Math.round(Number(body.amount || 0));
        const days = inferDaysFromPlan(plan, 1);
        const email = String(body.email || session?.email || `${phone}@vjemma.site`).trim();
        const ref = `gs_${Date.now()}_${randomToken(4)}`;

        const token = await requestGosentePayToken(cfg);
        const result = await submitGosentePayDeposit(cfg, token, {
          phone,
          amount,
          email,
          ref,
          callbackUrl: cfg.callbackUrl,
        });

        await env.DB.prepare(
          `INSERT INTO orders (id, user_id, client_name, client_phone, email, plan, amount, days, method, provider, provider_ref, status, expiry)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'gosentepay', 'gosentepay', ?, 'pending', 0)`
        )
          .bind(ref, session?.id || '', body.name || session?.name || null, phone, email, plan, amount, days, result.transactionId || ref)
          .run();

        const order = await env.DB.prepare(`SELECT * FROM orders WHERE id = ?`).bind(ref).first<OrderRow>();
        return jsonResponse(req, env, {
          ok: true,
          ref,
          transactionRef: result.transactionId || ref,
          amount,
          days,
          message: result.message,
          row: order ? formatOrderAsRow(order) : null,
        });
      }

      if ((path === '/api/instapay/initiate' || path === '/api/intesapay/initiate') && method === 'POST') {
        const session = await getSession(req, env);
        const body = await readJsonBody<{
          planName?: string;
          phone?: string;
          amount?: number;
          email?: string;
          name?: string;
        }>(req);
        const cfg = await resolveIntesaPayConfig(req, env);
        const phone = normalizeUgandaPhone(body.phone || '');
        const plan = String(body.planName || '1 Day Pass').trim();
        const amount = Math.round(Number(body.amount || 0));
        const days = inferDaysFromPlan(plan, 1);
        const email = String(body.email || session?.email || `${phone}@vjemma.site`).trim();
        const ref = `ip_${Date.now()}_${randomToken(4)}`;

        const result = await submitIntesaPayCollection(cfg, {
          phone,
          amount,
          email,
          name: body.name || session?.name,
          ref,
          narration: `VJ Emma ${plan}`,
        });

        await env.DB.prepare(
          `INSERT INTO orders (id, user_id, client_name, client_phone, email, plan, amount, days, method, provider, provider_ref, status, expiry)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'intesapay', 'intesapay', ?, 'pending', 0)`
        )
          .bind(ref, session?.id || '', body.name || session?.name || null, phone, email, plan, amount, days, result.transactionId || ref)
          .run();

        const order = await env.DB.prepare(`SELECT * FROM orders WHERE id = ?`).bind(ref).first<OrderRow>();
        return jsonResponse(req, env, {
          ok: true,
          ref,
          transactionRef: result.transactionId || ref,
          redirectUrl: result.redirectUrl,
          amount,
          days,
          message: result.message,
          row: order ? formatOrderAsRow(order) : null,
        });
      }

      if (path === '/api/gosentepay/callback' && (method === 'POST' || method === 'GET')) {
        const body = method === 'POST' ? await readJsonBody<Record<string, unknown>>(req) : {};
        const nested = (body.data && typeof body.data === 'object' ? body.data : {}) as Record<string, unknown>;
        const ref = String(body.ref || nested.ref || url.searchParams.get('ref') || '').trim();
        if (!ref) return jsonResponse(req, env, { ok: false, error: 'Missing ref.' }, 400);

        const order = await env.DB.prepare(`SELECT * FROM orders WHERE id = ? OR provider_ref = ? LIMIT 1`)
          .bind(ref, ref)
          .first<OrderRow>();
        if (!order) return jsonResponse(req, env, { ok: true, ignored: true });

        if (order.status !== 'approved') {
          const cfg = await resolveGosentePayConfig(req, env);
          const token = await requestGosentePayToken(cfg).catch(() => '');
          if (token) {
            const st = await checkGosentePayStatus(cfg, token, order.id);
            if (st.completed) {
              await approveOrderAndActivateUser(env, order, 'gosentepay', st.transactionId || order.provider_ref, body);
            } else if (st.failed) {
              await env.DB.prepare(`UPDATE orders SET status = 'failed', updated_at = datetime('now') WHERE id = ?`)
                .bind(order.id)
                .run();
            }
          }
        }
        return jsonResponse(req, env, { ok: true });
      }

      const isIntesaWebhookPath =
        path === '/api/intensapay/webhooks' ||
        path === '/api/intensapay/webhook' ||
        path === '/api/intesapay/webhooks' ||
        path === '/api/intesapay/webhook';
      const isIntesaCallbackPath =
        path === '/api/intesapay/callback' || path === '/api/instapay/callback';

      if ((isIntesaWebhookPath || isIntesaCallbackPath) && (method === 'POST' || method === 'GET')) {
        const cfg = await resolveIntesaPayConfig(req, env);

        if (method === 'GET' && isIntesaWebhookPath) {
          return jsonResponse(req, env, {
            ok: true,
            endpoint: path,
            enabled: true,
            signingKeyConfigured: Boolean(cfg.signingKey),
          });
        }

        const rawBody = method === 'POST' ? await req.text() : '';
        let sigVerified = false;

        if (method === 'POST') {
          const sigHeader = (
            req.headers.get('x-intesapay-signature') ||
            req.headers.get('intesapay-signature') ||
            req.headers.get('x-intensapay-signature') ||
            req.headers.get('intensapay-signature') ||
            req.headers.get('x-webhook-signature') ||
            req.headers.get('x-instapay-signature') ||
            req.headers.get('x-signature') ||
            req.headers.get('signature') ||
            ''
          ).trim();
          const tsHeader = (
            req.headers.get('x-intesapay-timestamp') ||
            req.headers.get('x-intensapay-timestamp') ||
            req.headers.get('x-webhook-timestamp') ||
            ''
          ).trim();

          if (isIntesaWebhookPath && !cfg.signingKey) {
            return jsonResponse(
              req,
              env,
              {
                ok: false,
                error: 'IntesaPay signing secret is not configured in Worker Secrets (INTESAPAY_SIGNING_KEY).',
              },
              503
            );
          }

          if (cfg.signingKey) {
            sigVerified = await verifyIntesaPayWebhookSignature(
              rawBody,
              sigHeader,
              cfg.signingKey,
              tsHeader
            );
            if (!sigVerified) {
              return jsonResponse(req, env, { ok: false, error: 'Invalid webhook signature.' }, 401);
            }
          }
        }

        const body = rawBody ? safeJsonParse<Record<string, unknown>>(rawBody, {}) : {};
        const nested = (
          body.data && typeof body.data === 'object'
            ? body.data
            : body.payload && typeof body.payload === 'object'
              ? body.payload
              : {}
        ) as Record<string, unknown>;

        const ref = String(
          nested.merchantReference ||
            nested.merchant_reference ||
            body.merchantReference ||
            body.merchant_reference ||
            nested.internalReference ||
            nested.internal_reference ||
            body.internalReference ||
            body.internal_reference ||
            nested.externalReference ||
            body.externalReference ||
            nested.reference ||
            body.reference ||
            nested.paymentReference ||
            body.paymentReference ||
            nested.orderId ||
            body.orderId ||
            url.searchParams.get('ref') ||
            ''
        ).trim();

        const txId = String(
          nested.reference ||
            nested.paymentReference ||
            nested.transactionId ||
            nested.transaction_id ||
            body.reference ||
            body.paymentReference ||
            body.transactionId ||
            body.transaction_id ||
            nested.id ||
            body.id ||
            ref
        ).trim();

        const payloadAmount = Number(nested.amount ?? body.amount ?? 0);
        const payloadCurrency = String(nested.currency || body.currency || 'UGX').trim().toUpperCase();
        const eventStr = String(body.event || body.type || '').toLowerCase();
        const statusStr = String(
          nested.status || nested.paymentStatus || body.status || body.paymentStatus || ''
        ).toLowerCase();
        const combinedStatus = `${eventStr} ${statusStr}`.trim();

        const isSuccess = [
          'successful',
          'completed',
          'success',
          'paid',
          'payment.succeeded',
          'payment.successful',
          'payment.completed',
          'collection.succeeded',
          'collection.completed',
        ].some((k) => combinedStatus.includes(k));
        const isFail = [
          'failed',
          'cancelled',
          'canceled',
          'expired',
          'rejected',
          'payment.failed',
          'collection.failed',
        ].some((k) => combinedStatus.includes(k));
        const mappedStatus = isSuccess ? 'completed' : isFail ? 'failed' : 'pending';

        const order = ref
          ? await env.DB.prepare(
              `SELECT * FROM orders WHERE id = ? OR provider_ref = ? OR (? != '' AND provider_ref = ?) LIMIT 1`
            )
              .bind(ref, ref, txId, txId)
              .first<OrderRow>()
          : null;

        if (!order) {
          // Record verified unmatched webhook events (e.g. dashboard test pings or external collections) in D1
          if (method === 'POST' && (sigVerified || !isIntesaWebhookPath)) {
            const bodyHash = (await sha256Hex(rawBody || String(Date.now()))).slice(0, 16);
            const payId = `wh_${(txId || bodyHash).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64)}`;
            await env.DB.prepare(
              `INSERT OR REPLACE INTO payments
                 (id, order_id, provider, external_ref, merchant_ref, amount, currency, status, raw_event, updated_at)
               VALUES (?, ?, 'intesapay', ?, ?, ?, ?, ?, ?, datetime('now'))`
            )
              .bind(
                payId,
                ref || 'webhook_event',
                txId || bodyHash,
                ref || '',
                Number.isFinite(payloadAmount) ? payloadAmount : 0,
                payloadCurrency || 'UGX',
                mappedStatus,
                rawBody || JSON.stringify(body)
              )
              .run();
            return jsonResponse(req, env, {
              ok: true,
              received: true,
              verified: sigVerified,
              matchedOrder: false,
              paymentId: payId,
              status: mappedStatus,
            });
          }
          return jsonResponse(req, env, { ok: true, ignored: true });
        }

        if (order.status !== 'approved') {
          if (isSuccess && sigVerified) {
            if (
              Number.isFinite(payloadAmount) &&
              payloadAmount > 0 &&
              payloadAmount + 1 < Number(order.amount || 0)
            ) {
              return jsonResponse(
                req,
                env,
                { ok: false, error: 'Paid amount is less than the order amount.' },
                400
              );
            }
            await approveOrderAndActivateUser(
              env,
              order,
              'intesapay',
              txId || order.provider_ref || order.id,
              body
            );
          } else if (isFail && sigVerified) {
            await env.DB.batch([
              env.DB.prepare(
                `UPDATE orders SET status = 'failed', provider_ref = COALESCE(NULLIF(?, ''), provider_ref), updated_at = datetime('now') WHERE id = ?`
              ).bind(txId, order.id),
              env.DB.prepare(
                `INSERT OR REPLACE INTO payments
                   (id, order_id, provider, external_ref, merchant_ref, amount, currency, status, raw_event, updated_at)
                 VALUES (?, ?, 'intesapay', ?, ?, ?, ?, 'failed', ?, datetime('now'))`
              ).bind(
                `pay_${order.id}`,
                order.id,
                txId || order.provider_ref || order.id,
                order.id,
                Number.isFinite(payloadAmount) && payloadAmount > 0 ? payloadAmount : order.amount,
                payloadCurrency || 'UGX',
                rawBody || JSON.stringify(body)
              ),
            ]);
          } else if (sigVerified) {
            // Record intermediate/pending verified webhook event in D1
            await env.DB.prepare(
              `INSERT OR REPLACE INTO payments
                 (id, order_id, provider, external_ref, merchant_ref, amount, currency, status, raw_event, updated_at)
               VALUES (?, ?, 'intesapay', ?, ?, ?, ?, 'pending', ?, datetime('now'))`
            )
              .bind(
                `pay_${order.id}`,
                order.id,
                txId || order.provider_ref || order.id,
                order.id,
                Number.isFinite(payloadAmount) && payloadAmount > 0 ? payloadAmount : order.amount,
                payloadCurrency || 'UGX',
                rawBody || JSON.stringify(body)
              )
              .run();
          } else {
            // Legacy callback fallback without signing secret: confirm directly with IntesaPay status API
            let st = await checkIntesaPayStatus(cfg, order.provider_ref || order.id);
            if (!st.verified && order.provider_ref && order.provider_ref !== order.id) {
              st = await checkIntesaPayStatus(cfg, order.id);
            }
            if (st.completed) {
              await approveOrderAndActivateUser(env, order, 'intesapay', st.transactionId, body);
            } else if (st.failed || isFail) {
              await env.DB.prepare(
                `UPDATE orders SET status = 'failed', updated_at = datetime('now') WHERE id = ?`
              )
                .bind(order.id)
                .run();
            }
          }
        }
        return jsonResponse(req, env, {
          ok: true,
          received: true,
          verified: sigVerified,
          matchedOrder: true,
          orderId: order.id,
          status: order.status === 'approved' ? 'completed' : mappedStatus,
        });
      }

      if (path === '/api/payment-requests/status' && method === 'GET') {
        const phone = normalizeUgandaPhone(url.searchParams.get('phone') || '');
        const ref = String(url.searchParams.get('ref') || '').trim();
        if (!phone || !ref) {
          return jsonResponse(req, env, { ok: false, found: false, error: 'Phone and Ref are required.' }, 400);
        }
        let order = await env.DB.prepare(
          `SELECT * FROM orders WHERE (id = ? OR provider_ref = ?) AND (client_phone = ? OR client_phone LIKE ?) LIMIT 1`
        )
          .bind(ref, ref, phone, `%${phone.slice(-9)}`)
          .first<OrderRow>();
        if (!order) {
          return jsonResponse(req, env, { ok: true, found: false });
        }

        if (order.status === 'pending') {
          if (order.provider === 'intesapay') {
            const cfg = await resolveIntesaPayConfig(req, env);
            let st = await checkIntesaPayStatus(cfg, order.provider_ref || order.id);
            if (!st.verified && order.provider_ref && order.provider_ref !== order.id) {
              st = await checkIntesaPayStatus(cfg, order.id);
            }
            if (st.completed) {
              order = await approveOrderAndActivateUser(env, order, 'intesapay', st.transactionId, st);
            } else if (st.failed) {
              await env.DB.prepare(`UPDATE orders SET status = 'failed', updated_at = datetime('now') WHERE id = ?`).bind(order.id).run();
              order = { ...order, status: 'failed' };
            }
          } else if (order.provider === 'gosentepay') {
            const cfg = await resolveGosentePayConfig(req, env);
            const tok = await requestGosentePayToken(cfg).catch(() => '');
            if (tok) {
              const st = await checkGosentePayStatus(cfg, tok, order.id);
              if (st.completed) {
                order = await approveOrderAndActivateUser(env, order, 'gosentepay', st.transactionId, st);
              } else if (st.failed) {
                await env.DB.prepare(`UPDATE orders SET status = 'failed', updated_at = datetime('now') WHERE id = ?`).bind(order.id).run();
                order = { ...order, status: 'failed' };
              }
            }
          }
        }

        if (order.status === 'approved') {
          const user = {
            id: order.user_id || `usr_${order.id}`,
            role: 'customer' as const,
            name: order.client_name || 'Subscriber',
            email: order.email || '',
            phone: order.client_phone,
          };
          const token = await createSession(env, user);
          return jsonResponse(
            req,
            env,
            {
              ok: true,
              found: true,
              status: 'approved',
              token,
              user: { ...user, plan: order.plan, expiry: order.expiry },
              payment: formatOrderAsRow(order),
            },
            200,
            { 'Set-Cookie': makeSessionCookie(token, SESSION_TTL_MS / 1000) }
          );
        }

        return jsonResponse(req, env, {
          ok: true,
          found: true,
          status: order.status,
          payment: formatOrderAsRow(order),
        });
      }

      // ------------------------------------------------------------------
      // USER LISTS, WATCH PROGRESS, COMMENTS, REQUESTS, STATS (IN D1)
      // ------------------------------------------------------------------
      if (path === '/api/watch-progress' && method === 'GET') {
        const session = await getSession(req, env);
        const mediaKey = (url.searchParams.get('mediaKey') || '').trim();
        if (!session || !mediaKey) return jsonResponse(req, env, { ok: true, seconds: 0 });
        const row = await env.DB.prepare(
          `SELECT seconds FROM watch_progress WHERE user_key = ? AND media_key = ?`
        )
          .bind(getUserKey(session), mediaKey)
          .first<{ seconds: number }>();
        return jsonResponse(req, env, { ok: true, seconds: Number(row?.seconds || 0) });
      }

      if (path === '/api/watch-progress/list' && method === 'GET') {
        const session = await getSession(req, env);
        if (!session) return jsonResponse(req, env, { ok: true, items: [] });
        const rows = await env.DB.prepare(
          `SELECT media_key as mediaKey, seconds, duration, item_id as itemId, updated_at as updatedAt FROM watch_progress WHERE user_key = ? ORDER BY updated_at DESC LIMIT 50`
        )
          .bind(getUserKey(session))
          .all();
        return jsonResponse(req, env, { ok: true, items: rows.results || [] });
      }

      if (path === '/api/watch-progress' && method === 'POST') {
        const session = await getSession(req, env);
        if (!session) return jsonResponse(req, env, { ok: true });
        const body = await readJsonBody<{ mediaKey?: string; seconds?: number; duration?: number; itemId?: string }>(req);
        if (body.mediaKey) {
          await env.DB.prepare(
            `INSERT OR REPLACE INTO watch_progress (user_key, media_key, seconds, duration, item_id, updated_at)
             VALUES (?, ?, ?, ?, ?, ?)`
          )
            .bind(getUserKey(session), body.mediaKey, Number(body.seconds || 0), Number(body.duration || 0), body.itemId || '', Date.now())
            .run();
        }
        return jsonResponse(req, env, { ok: true });
      }

      if (path === '/api/my-list' && method === 'GET') {
        const session = await getSession(req, env);
        if (!session) return jsonResponse(req, env, { ok: true, items: [] });
        const row = await env.DB.prepare(`SELECT my_list FROM user_lists WHERE user_key = ?`)
          .bind(getUserKey(session))
          .first<{ my_list: string }>();
        return jsonResponse(req, env, { ok: true, items: safeJsonParse<string[]>(row?.my_list, []) });
      }

      if (path === '/api/my-list/toggle' && method === 'POST') {
        const session = await getSession(req, env);
        if (!session) return jsonResponse(req, env, { ok: false, error: 'Sign in required.' }, 401);
        const body = await readJsonBody<{ itemId?: string }>(req);
        const itemId = String(body.itemId || '').trim();
        const key = getUserKey(session);
        const row = await env.DB.prepare(`SELECT my_list FROM user_lists WHERE user_key = ?`)
          .bind(key)
          .first<{ my_list: string }>();
        const list = safeJsonParse<string[]>(row?.my_list, []);
        const idx = list.indexOf(itemId);
        const added = idx < 0;
        if (added) list.unshift(itemId);
        else list.splice(idx, 1);
        await env.DB.prepare(
          `INSERT INTO user_lists (user_key, my_list, updated_at) VALUES (?, ?, datetime('now'))
           ON CONFLICT(user_key) DO UPDATE SET my_list = excluded.my_list, updated_at = datetime('now')`
        )
          .bind(key, JSON.stringify(list))
          .run();
        return jsonResponse(req, env, { ok: true, added, items: list });
      }

      if (path === '/api/user/cart') {
        const session = await getSession(req, env);
        if (!session) return jsonResponse(req, env, { ok: true, items: [] });
        const key = getUserKey(session);
        if (method === 'GET') {
          const row = await env.DB.prepare(`SELECT cart FROM user_lists WHERE user_key = ?`)
            .bind(key)
            .first<{ cart: string }>();
          return jsonResponse(req, env, { ok: true, items: safeJsonParse<string[]>(row?.cart, []) });
        }
        if (method === 'POST') {
          const body = await readJsonBody<{ items?: string[] }>(req);
          await env.DB.prepare(
            `INSERT INTO user_lists (user_key, cart, updated_at) VALUES (?, ?, datetime('now'))
             ON CONFLICT(user_key) DO UPDATE SET cart = excluded.cart, updated_at = datetime('now')`
          )
            .bind(key, JSON.stringify(Array.isArray(body.items) ? body.items : []))
            .run();
          return jsonResponse(req, env, { ok: true });
        }
      }

      if (path === '/api/comments') {
        if (method === 'POST') {
          const session = await getSession(req, env);
          const body = await readJsonBody<Record<string, unknown>>(req);
          const itemId = String(body.itemId || '').trim();
          const text = String(body.text || '').trim().slice(0, 1000);
          if (!itemId || !text) return jsonResponse(req, env, { ok: false, error: 'Comment text required.' }, 400);
          const id = `cmt_${Date.now()}_${randomToken(3)}`;
          const comment = {
            id,
            itemId,
            text,
            author: String(body.author || session?.name || 'Guest').slice(0, 80),
            likes: 0,
            createdAt: Date.now(),
          };
          await env.DB.prepare(`INSERT INTO comments (id, item_id, user_id, data) VALUES (?, ?, ?, ?)`)
            .bind(id, itemId, session?.id || '', JSON.stringify(comment))
            .run();
          return jsonResponse(req, env, { ok: true, comment });
        }
        if (method === 'DELETE') {
          const admin = await requireAdmin(req, env);
          if (!admin) return jsonResponse(req, env, { ok: false, error: 'Admin access required.' }, 401);
          const body = await readJsonBody<{ commentId?: string; id?: string }>(req);
          const id = String(body.commentId || body.id || url.searchParams.get('id') || '').trim();
          if (id) await env.DB.prepare(`DELETE FROM comments WHERE id = ?`).bind(id).run();
          return jsonResponse(req, env, { ok: true });
        }
      }

      if (path === '/api/comments/like' && method === 'POST') {
        const body = await readJsonBody<{ commentId?: string }>(req);
        const id = String(body.commentId || '').trim();
        const row = await env.DB.prepare(`SELECT data FROM comments WHERE id = ?`).bind(id).first<{ data: string }>();
        if (row) {
          const data = safeJsonParse<Record<string, unknown>>(row.data, {});
          data.likes = Number(data.likes || 0) + 1;
          await env.DB.prepare(`UPDATE comments SET data = ? WHERE id = ?`).bind(JSON.stringify(data), id).run();
          return jsonResponse(req, env, { ok: true, likes: data.likes });
        }
        return jsonResponse(req, env, { ok: false }, 404);
      }

      if (path === '/api/requests') {
        if (method === 'GET') {
          const rows = await env.DB.prepare(`SELECT data FROM movie_requests ORDER BY created_at DESC LIMIT 100`).all<{ data: string }>();
          return jsonResponse(req, env, { ok: true, requests: (rows.results || []).map((r) => safeJsonParse(r.data, {})) });
        }
        if (method === 'POST') {
          const session = await getSession(req, env);
          const body = await readJsonBody<Record<string, unknown>>(req);
          const title = String(body.title || '').trim().slice(0, 140);
          if (!title) return jsonResponse(req, env, { ok: false, error: 'Movie title required.' }, 400);
          const id = `req_${Date.now()}_${randomToken(3)}`;
          const record = {
            id,
            title,
            note: String(body.note || '').trim().slice(0, 400),
            author: String(body.author || session?.name || 'Guest').slice(0, 80),
            status: 'pending',
            likes: 0,
            createdAt: Date.now(),
          };
          await env.DB.prepare(`INSERT INTO movie_requests (id, data) VALUES (?, ?)`)
            .bind(id, JSON.stringify(record))
            .run();
          return jsonResponse(req, env, { ok: true, request: record });
        }
      }

      if (path.startsWith('/api/requests/')) {
        const rest = path.slice('/api/requests/'.length);
        if (rest.endsWith('/like') && method === 'POST') {
          const id = decodeURIComponent(rest.slice(0, -'/like'.length));
          const row = await env.DB.prepare(`SELECT data FROM movie_requests WHERE id = ?`).bind(id).first<{ data: string }>();
          if (row) {
            const data = safeJsonParse<Record<string, unknown>>(row.data, {});
            data.likes = Number(data.likes || 0) + 1;
            await env.DB.prepare(`UPDATE movie_requests SET data = ?, updated_at = datetime('now') WHERE id = ?`)
              .bind(JSON.stringify(data), id)
              .run();
            return jsonResponse(req, env, { ok: true, likes: data.likes });
          }
          return jsonResponse(req, env, { ok: false }, 404);
        }
        const admin = await requireAdmin(req, env);
        if (!admin) return jsonResponse(req, env, { ok: false, error: 'Admin access required.' }, 401);
        const id = decodeURIComponent(rest);
        if (method === 'PATCH') {
          const body = await readJsonBody<{ status?: string }>(req);
          const row = await env.DB.prepare(`SELECT data FROM movie_requests WHERE id = ?`).bind(id).first<{ data: string }>();
          if (row) {
            const data = safeJsonParse<Record<string, unknown>>(row.data, {});
            if (body.status) data.status = body.status;
            await env.DB.prepare(`UPDATE movie_requests SET data = ?, updated_at = datetime('now') WHERE id = ?`)
              .bind(JSON.stringify(data), id)
              .run();
          }
          return jsonResponse(req, env, { ok: true });
        }
        if (method === 'DELETE') {
          await env.DB.prepare(`DELETE FROM movie_requests WHERE id = ?`).bind(id).run();
          return jsonResponse(req, env, { ok: true });
        }
      }

      if (path === '/api/notifications' && method === 'GET') {
        const rows = await env.DB.prepare(`SELECT data FROM notifications ORDER BY created_at DESC LIMIT 50`).all<{ data: string }>();
        return jsonResponse(req, env, { ok: true, notifications: (rows.results || []).map((r) => safeJsonParse(r.data, {})) });
      }

      if (path === '/api/coming-soon/notify' && method === 'POST') {
        return jsonResponse(req, env, { ok: true, subscribed: true });
      }

      if (path === '/api/stats/download' && method === 'POST') {
        const body = await readJsonBody<{ itemId?: string }>(req);
        const itemId = String(body.itemId || '').trim();
        if (itemId) {
          await env.DB.prepare(
            `INSERT INTO download_stats (item_id, count, updated_at) VALUES (?, 1, datetime('now'))
             ON CONFLICT(item_id) DO UPDATE SET count = count + 1, updated_at = datetime('now')`
          )
            .bind(itemId)
            .run();
        }
        return jsonResponse(req, env, { ok: true });
      }

      if (path === '/api/admin/check-updates' && method === 'POST') {
        const admin = await requireAdmin(req, env);
        if (!admin) return jsonResponse(req, env, { ok: false, error: 'Admin access required.' }, 401);
        const info = await bumpCatalogVersion(env);
        return jsonResponse(req, env, { ok: true, ...info, message: 'Update signal broadcast.' });
      }

      return jsonResponse(req, env, { ok: false, error: `Route not found: ${method} ${path}` }, 404);
    } catch (err) {
      return jsonResponse(
        req,
        env,
        { ok: false, error: err instanceof Error ? err.message : 'Internal API Worker error.' },
        500
      );
    }
  },
};
