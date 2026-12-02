import type { D1Database, D1Env } from './d1Types';
import {
  SEED_MEDIA,
  SEED_MOVIES,
  SEED_SERIES,
  SEED_SETTINGS,
  SEED_SOCIAL,
} from './seedCatalog';

const DEFAULT_R2_WORKER_URL = 'https://vjemma-upload.piwantonny.workers.dev';
const LOCKED_ADMIN_EMAIL = 'piwantonny@gmail.com';
const DEFAULT_ADMIN_PHONE = '+256776043203';

const ALLOWED_ORIGINS = new Set([
  'https://vjemma.site',
  'https://www.vjemma.site',
]);

let ephemeralSessionSecret: Uint8Array<ArrayBuffer> | null = null;
let cachedSessionSecretBytes: Uint8Array<ArrayBuffer> | null = null;
let schemaReadyDb: D1Database | null = null;
let schemaInitPromise: Promise<void> | null = null;

interface PaymentTableMeta {
  columns: Set<string>;
  idIsIntegerPk: boolean;
}

interface MoviesTableMeta {
  columns: Set<string>;
  hasDataJsonCol: boolean;
}

const REQUIRED_MOVIE_INDEXES = [
  'idx_movies_category',
  'idx_movies_genre',
  'idx_movies_created_at',
] as const;

interface MovieIndexCheckResult {
  indexesOk: boolean;
  indexesStatus: 'Indexes OK' | 'Indexes MISSING';
  present: string[];
  missing: string[];
}

let cachedUsersMeta: UsersTableMeta | null = null;
let cachedPaymentMeta: PaymentTableMeta | null = null;
let cachedMoviesMeta: MoviesTableMeta | null = null;
let cachedMovieIndexesStatus: MovieIndexCheckResult | null = null;

function isD1OverloadError(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err || '')).toLowerCase();
  return (
    msg.includes('overloaded') ||
    msg.includes('too many resources') ||
    msg.includes('too many requests') ||
    msg.includes('rate limit') ||
    msg.includes('sqlite_busy') ||
    msg.includes('database is locked') ||
    msg.includes('429')
  );
}

function getCorsHeaders(request: Request): Record<string, string> {
  const reqOrigin = (request.headers.get('Origin') || '').trim();
  const allowOrigin =
    ALLOWED_ORIGINS.has(reqOrigin) ||
    reqOrigin.endsWith('.vjemma.site') ||
    reqOrigin.endsWith('.pages.dev') ||
    reqOrigin.endsWith('.workers.dev') ||
    reqOrigin.endsWith('.run.app') ||
    reqOrigin.startsWith('http://localhost:') ||
    reqOrigin.startsWith('http://127.0.0.1:')
      ? reqOrigin
      : 'https://vjemma.site';

  return {
    'Access-Control-Allow-Origin': allowOrigin,
    Vary: 'Origin',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Requested-With',
  };
}

function jsonResponse(
  request: Request,
  body: unknown,
  status = 200,
  extraHeaders: Record<string, string> = {}
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store, no-cache, must-revalidate',
      ...getCorsHeaders(request),
      ...extraHeaders,
    },
  });
}

function resolveD1(env: D1Env): { db: D1Database | null; bindingName: string } {
  if (env.DB) return { db: env.DB, bindingName: 'DB' };
  if (env.vjemmadb) return { db: env.vjemmadb, bindingName: 'vjemmadb' };
  if (env.VJEMMADB) return { db: env.VJEMMADB, bindingName: 'VJEMMADB' };
  if (env.d1) return { db: env.d1, bindingName: 'd1' };
  return { db: null, bindingName: '' };
}

function randomHex(byteLen = 16): string {
  const bytes = new Uint8Array(byteLen);
  crypto.getRandomValues(bytes);
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function toBase64Url(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(str: string): Uint8Array<ArrayBuffer> | null {
  try {
    const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4);
    const bin = atob(padded);
    const out = new Uint8Array(new ArrayBuffer(bin.length));
    for (let i = 0; i < bin.length; i++) {
      out[i] = bin.charCodeAt(i);
    }
    return out;
  } catch {
    return null;
  }
}

function timingSafeEqualBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

function timingSafeEqualStrings(a: string, b: string): boolean {
  const enc = new TextEncoder();
  return timingSafeEqualBytes(enc.encode(a), enc.encode(b));
}

function encodeUtf8Buffer(str: string): Uint8Array<ArrayBuffer> {
  const encoded = new TextEncoder().encode(str);
  const buf = new Uint8Array(new ArrayBuffer(encoded.length));
  buf.set(encoded);
  return buf;
}

async function getSessionSecretBytes(
  env: D1Env,
  db?: D1Database | null
): Promise<Uint8Array<ArrayBuffer>> {
  if (cachedSessionSecretBytes) {
    return cachedSessionSecretBytes;
  }
  const configured = (env.ADMIN_SESSION_SECRET || '').trim();
  if (configured.length >= 16) {
    cachedSessionSecretBytes = encodeUtf8Buffer(configured);
    return cachedSessionSecretBytes;
  }
  if (db) {
    try {
      const existing = await readSiteSettingJson<{ secret?: string }>(db, 'admin_session_secret');
      if (existing?.secret && existing.secret.length >= 32) {
        cachedSessionSecretBytes = encodeUtf8Buffer(existing.secret);
        return cachedSessionSecretBytes;
      }
      const generated = randomHex(32);
      await writeSiteSettingJson(db, 'admin_session_secret', {
        secret: generated,
        createdAt: new Date().toISOString(),
      });
      cachedSessionSecretBytes = encodeUtf8Buffer(generated);
      return cachedSessionSecretBytes;
    } catch {
      // Fallback to isolate secret if D1 write fails
    }
  }
  if (!ephemeralSessionSecret) {
    ephemeralSessionSecret = new Uint8Array(new ArrayBuffer(32));
    crypto.getRandomValues(ephemeralSessionSecret);
  }
  return ephemeralSessionSecret;
}

async function hashPasswordPbkdf2(password: string, existingSaltHex?: string): Promise<string> {
  const saltHex = existingSaltHex || randomHex(16);
  const saltBytes = new Uint8Array(
    saltHex.match(/.{1,2}/g)?.map((h) => parseInt(h, 16)) || []
  );
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: saltBytes,
      iterations: 100000,
      hash: 'SHA-256',
    },
    keyMaterial,
    256
  );
  const hashHex = Array.from(new Uint8Array(bits))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return `pbkdf2$${saltHex}$${hashHex}`;
}

async function verifyPasswordPbkdf2(password: string, stored: string): Promise<boolean> {
  const parts = stored.split('$');
  if (parts.length !== 3 || parts[0] !== 'pbkdf2') return false;
  const candidate = await hashPasswordPbkdf2(password, parts[1]);
  return timingSafeEqualStrings(candidate, stored);
}

async function signAdminToken(
  env: D1Env,
  db: D1Database,
  email: string
): Promise<string> {
  const secretBytes = await getSessionSecretBytes(env, db);
  const key = await crypto.subtle.importKey(
    'raw',
    secretBytes,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const payloadObj = {
    sub: email,
    role: 'admin',
    exp: Date.now() + 12 * 60 * 60 * 1000,
  };
  const payloadBytes = new TextEncoder().encode(JSON.stringify(payloadObj));
  const payloadB64 = toBase64Url(payloadBytes);
  const sigBuf = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payloadB64));
  const sigB64 = toBase64Url(new Uint8Array(sigBuf));
  return `${payloadB64}.${sigB64}`;
}

async function signCustomerToken(
  env: D1Env,
  db: D1Database,
  input: { id: string; email: string; phone: string }
): Promise<string> {
  const secretBytes = await getSessionSecretBytes(env, db);
  const key = await crypto.subtle.importKey(
    'raw',
    secretBytes,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const payloadObj = {
    sub: input.id,
    email: input.email,
    phone: input.phone,
    role: 'customer',
    exp: Date.now() + 30 * 24 * 60 * 60 * 1000,
  };
  const payloadB64 = toBase64Url(new TextEncoder().encode(JSON.stringify(payloadObj)));
  const sigBuf = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payloadB64));
  const sigB64 = toBase64Url(new Uint8Array(sigBuf));
  return `${payloadB64}.${sigB64}`;
}

async function verifyAdminToken(
  request: Request,
  env: D1Env,
  db: D1Database
): Promise<{ ok: boolean; email?: string }> {
  const auth = (request.headers.get('Authorization') || '').trim();
  if (!auth.startsWith('Bearer ')) return { ok: false };
  const token = auth.slice(7).trim();
  const dotIdx = token.indexOf('.');
  if (dotIdx <= 0) return { ok: false };

  const payloadB64 = token.slice(0, dotIdx);
  const sigB64 = token.slice(dotIdx + 1);
  const sigBytes = fromBase64Url(sigB64);
  const payloadBytes = fromBase64Url(payloadB64);
  if (!sigBytes || !payloadBytes) return { ok: false };

  try {
    const secretBytes = await getSessionSecretBytes(env, db);
    const key = await crypto.subtle.importKey(
      'raw',
      secretBytes,
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['verify']
    );
    const valid = await crypto.subtle.verify(
      'HMAC',
      key,
      sigBytes,
      new TextEncoder().encode(payloadB64)
    );
    if (!valid) return { ok: false };
    const parsed = JSON.parse(new TextDecoder().decode(payloadBytes)) as {
      sub?: string;
      role?: string;
      exp?: number;
    };
    if (parsed.role !== 'admin' || !parsed.exp || Date.now() > parsed.exp) {
      return { ok: false };
    }
    return { ok: true, email: parsed.sub || LOCKED_ADMIN_EMAIL };
  } catch {
    return { ok: false };
  }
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

function htmlResponse(html: string, status = 200): Response {
  return new Response(html, {
    status,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store, no-cache, must-revalidate',
    },
  });
}

function renderPaymentActionHtml(opts: {
  title: string;
  heading: string;
  accentColor: string;
  message: string;
  details?: { label: string; value: string }[];
}): Response {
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

  return htmlResponse(
    `<!doctype html>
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
</html>`,
    200
  );
}

async function signPaymentActionToken(
  env: D1Env,
  db: D1Database,
  input: { id: string; action: 'approve' | 'reject'; days: number }
): Promise<string> {
  const secretBytes = await getSessionSecretBytes(env, db);
  const key = await crypto.subtle.importKey(
    'raw',
    secretBytes,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const payloadObj = {
    pid: String(input.id),
    act: input.action,
    days: Math.max(1, Number(input.days || 1)),
    exp: Date.now() + 14 * 24 * 60 * 60 * 1000,
  };
  const payloadB64 = toBase64Url(new TextEncoder().encode(JSON.stringify(payloadObj)));
  const sigBuf = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payloadB64));
  const sigB64 = toBase64Url(new Uint8Array(sigBuf));
  return `${payloadB64}.${sigB64}`;
}

async function verifyPaymentActionToken(
  env: D1Env,
  db: D1Database,
  token: string
): Promise<{ ok: boolean; pid?: string; action?: 'approve' | 'reject'; days?: number }> {
  const clean = (token || '').trim();
  const dotIdx = clean.indexOf('.');
  if (dotIdx <= 0) return { ok: false };

  const payloadB64 = clean.slice(0, dotIdx);
  const sigB64 = clean.slice(dotIdx + 1);
  const sigBytes = fromBase64Url(sigB64);
  const payloadBytes = fromBase64Url(payloadB64);
  if (!sigBytes || !payloadBytes) return { ok: false };

  try {
    const secretBytes = await getSessionSecretBytes(env, db);
    const key = await crypto.subtle.importKey(
      'raw',
      secretBytes,
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['verify']
    );
    const valid = await crypto.subtle.verify(
      'HMAC',
      key,
      sigBytes,
      new TextEncoder().encode(payloadB64)
    );
    if (!valid) return { ok: false };
    const parsed = JSON.parse(new TextDecoder().decode(payloadBytes)) as {
      pid?: string;
      act?: string;
      days?: number;
      exp?: number;
    };
    if (
      !parsed.pid ||
      (parsed.act !== 'approve' && parsed.act !== 'reject') ||
      !parsed.exp ||
      Date.now() > parsed.exp
    ) {
      return { ok: false };
    }
    return {
      ok: true,
      pid: String(parsed.pid),
      action: parsed.act,
      days: Math.max(1, Number(parsed.days || 1)),
    };
  } catch {
    return { ok: false };
  }
}

interface UsersTableMeta {
  columns: Set<string>;
}

async function ensureD1Tables(db: D1Database): Promise<void> {
  if (schemaReadyDb === db) return;
  if (schemaInitPromise) {
    await schemaInitPromise;
    return;
  }

  schemaInitPromise = (async () => {
    await db
      .prepare(
        `CREATE TABLE IF NOT EXISTS users (
          id TEXT PRIMARY KEY,
          role TEXT NOT NULL DEFAULT 'customer',
          name TEXT DEFAULT '',
          email TEXT NOT NULL DEFAULT '',
          phone TEXT NOT NULL DEFAULT '',
          password_hash TEXT NOT NULL DEFAULT '',
          status TEXT NOT NULL DEFAULT 'approved',
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        )`
      )
      .run();

    await inspectUsersTable(db, true);

    for (const idxSql of [
      'CREATE INDEX IF NOT EXISTS idx_users_role ON users (role)',
      'CREATE INDEX IF NOT EXISTS idx_users_email ON users (email)',
      'CREATE INDEX IF NOT EXISTS idx_users_phone ON users (phone)',
    ]) {
      try {
        await db.prepare(idxSql).run();
      } catch {
        // Non-fatal if pre-existing table schema differs
      }
    }

    await db
      .prepare(
        `CREATE TABLE IF NOT EXISTS payment_requests (
          id TEXT PRIMARY KEY,
          client_name TEXT,
          client_phone TEXT NOT NULL,
          email TEXT DEFAULT '',
          plan TEXT NOT NULL,
          amount REAL NOT NULL DEFAULT 0,
          days INTEGER NOT NULL DEFAULT 1,
          method TEXT NOT NULL DEFAULT 'whatsapp',
          status TEXT NOT NULL DEFAULT 'pending',
          expiry INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        )`
      )
      .run();

    try {
      await db
        .prepare(
          'CREATE INDEX IF NOT EXISTS idx_payment_requests_created_at ON payment_requests (created_at DESC)'
        )
        .run();
    } catch {
      // Non-fatal if pre-existing table schema differs
    }

    await db
      .prepare(
        `CREATE TABLE IF NOT EXISTS movies (
          id TEXT PRIMARY KEY,
          category TEXT NOT NULL DEFAULT '',
          genre TEXT NOT NULL DEFAULT '',
          data TEXT NOT NULL,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        )`
      )
      .run();

    await inspectMoviesTable(db, true);

    for (const movieIdxSql of [
      'CREATE INDEX IF NOT EXISTS idx_movies_category ON movies (category)',
      'CREATE INDEX IF NOT EXISTS idx_movies_genre ON movies (genre)',
      'CREATE INDEX IF NOT EXISTS idx_movies_created_at ON movies (created_at DESC)',
    ]) {
      try {
        await db.prepare(movieIdxSql).run();
      } catch {
        // Non-fatal if pre-existing table schema differs
      }
    }

    await db
      .prepare(
        `CREATE TABLE IF NOT EXISTS site_settings (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL,
          updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        )`
      )
      .run();

    schemaReadyDb = db;
  })();

  try {
    await schemaInitPromise;
  } finally {
    schemaInitPromise = null;
  }
}

async function inspectUsersTable(db: D1Database, forceRefresh = false): Promise<UsersTableMeta> {
  if (cachedUsersMeta && !forceRefresh) return cachedUsersMeta;
  const res = await db.prepare('PRAGMA table_info(users)').all();
  const rows = Array.isArray(res.results) ? res.results : [];
  const columns = new Set<string>();
  for (const r of rows) {
    const colName = String(r.name || '').trim();
    if (colName) columns.add(colName);
  }
  const requiredCols: Array<[string, string]> = [
    ['role', "TEXT NOT NULL DEFAULT 'customer'"],
    ['name', "TEXT DEFAULT ''"],
    ['email', "TEXT NOT NULL DEFAULT ''"],
    ['phone', "TEXT NOT NULL DEFAULT ''"],
    ['password_hash', "TEXT NOT NULL DEFAULT ''"],
    ['status', "TEXT NOT NULL DEFAULT 'approved'"],
    ['updated_at', "TEXT NOT NULL DEFAULT ''"],
  ];
  for (const [col, def] of requiredCols) {
    if (!columns.has(col)) {
      try {
        await db.prepare(`ALTER TABLE users ADD COLUMN ${col} ${def}`).run();
        columns.add(col);
      } catch {
        // Ignore if concurrent or unsupported
      }
    }
  }
  cachedUsersMeta = { columns };
  return cachedUsersMeta;
}

interface StoredUserRow {
  id: string;
  role: 'admin' | 'customer';
  name: string;
  email: string;
  phone: string;
  passwordHash: string;
  legacyPlainPassword: string;
  status: string;
}

function mapUserRow(raw: Record<string, unknown>): StoredUserRow {
  const roleVal = String(raw.role || 'customer').trim().toLowerCase() === 'admin' ? 'admin' : 'customer';
  return {
    id: String(raw.id || ''),
    role: roleVal,
    name: String(raw.name || '').trim(),
    email: String(raw.email || '').trim(),
    phone: String(raw.phone ?? raw.client_phone ?? '').trim(),
    passwordHash: String(raw.password_hash || '').trim(),
    legacyPlainPassword: String(raw.password || '').trim(),
    status: String(raw.status || 'approved').trim().toLowerCase() || 'approved',
  };
}

async function listUsersByRole(db: D1Database, role?: 'admin' | 'customer'): Promise<StoredUserRow[]> {
  const res = role
    ? await db.prepare('SELECT * FROM users WHERE LOWER(role) = ? LIMIT 100').bind(role).all()
    : await db.prepare('SELECT * FROM users LIMIT 200').all();
  const rows = Array.isArray(res.results) ? res.results : [];
  return rows.map((r) => mapUserRow(r));
}

async function upsertUserRow(
  db: D1Database,
  input: {
    id: string;
    role: 'admin' | 'customer';
    name?: string;
    email: string;
    phone: string;
    passwordHash: string;
    status?: string;
  }
): Promise<void> {
  const meta = await inspectUsersTable(db);
  const nowIso = new Date().toISOString();
  const cols: string[] = ['id'];
  const vals: unknown[] = [input.id];

  if (meta.columns.has('role')) {
    cols.push('role');
    vals.push(input.role);
  }
  if (meta.columns.has('name')) {
    cols.push('name');
    vals.push(input.name ?? '');
  }
  if (meta.columns.has('email')) {
    cols.push('email');
    vals.push(input.email);
  }
  if (meta.columns.has('phone')) {
    cols.push('phone');
    vals.push(input.phone);
  }
  if (meta.columns.has('password_hash')) {
    cols.push('password_hash');
    vals.push(input.passwordHash);
  }
  if (meta.columns.has('status')) {
    cols.push('status');
    vals.push(input.status || 'approved');
  }
  if (meta.columns.has('created_at')) {
    cols.push('created_at');
    vals.push(nowIso);
  }
  if (meta.columns.has('updated_at')) {
    cols.push('updated_at');
    vals.push(nowIso);
  }

  const placeholders = cols.map(() => '?').join(', ');
  const updates = cols
    .filter((c) => c !== 'id' && c !== 'created_at')
    .map((c) => `${c} = excluded.${c}`)
    .join(', ');

  await db
    .prepare(
      `INSERT INTO users (${cols.join(', ')}) VALUES (${placeholders})
       ON CONFLICT(id) DO UPDATE SET ${updates}`
    )
    .bind(...vals)
    .run();
}

async function inspectPaymentTable(db: D1Database): Promise<PaymentTableMeta> {
  if (cachedPaymentMeta) return cachedPaymentMeta;
  const res = await db.prepare('PRAGMA table_info(payment_requests)').all();
  const rows = Array.isArray(res.results) ? res.results : [];
  const columns = new Set<string>();
  let idIsIntegerPk = false;
  for (const r of rows) {
    const colName = String(r.name || '').trim();
    if (!colName) continue;
    columns.add(colName);
    if (colName === 'id' && Number(r.pk) === 1 && String(r.type || '').toUpperCase().includes('INT')) {
      idIsIntegerPk = true;
    }
  }
  cachedPaymentMeta = { columns, idIsIntegerPk };
  return cachedPaymentMeta;
}

async function inspectMoviesTable(db: D1Database, forceRefresh = false): Promise<MoviesTableMeta> {
  if (cachedMoviesMeta && !forceRefresh) return cachedMoviesMeta;
  const res = await db.prepare('PRAGMA table_info(movies)').all();
  const rows = Array.isArray(res.results) ? res.results : [];
  const columns = new Set<string>();
  for (const r of rows) {
    const colName = String(r.name || '').trim();
    if (colName) columns.add(colName);
  }
  for (const [col, def] of [
    ['category', "TEXT NOT NULL DEFAULT ''"],
    ['genre', "TEXT NOT NULL DEFAULT ''"],
  ] as Array<[string, string]>) {
    if (!columns.has(col)) {
      try {
        await db.prepare(`ALTER TABLE movies ADD COLUMN ${col} ${def}`).run();
        columns.add(col);
      } catch {
        // Ignore if concurrent or unsupported
      }
    }
  }
  cachedMoviesMeta = { columns, hasDataJsonCol: columns.has('data') };
  return cachedMoviesMeta;
}

function inferDaysFromPlan(planName: string): number {
  const p = planName.toLowerCase();
  if (p.includes('week')) return 7;
  if (p.includes('month') || p.includes('vip')) return 30;
  if (p.includes('year')) return 365;
  return 1;
}

function normalizePaymentRow(row: Record<string, unknown>) {
  const plan = String(row.plan || 'Subscription').trim();
  const days = Math.max(1, Number(row.days || inferDaysFromPlan(plan)));
  const rawCreated = row.created_at;
  let createdAtStr = new Date().toISOString();
  let createdMs = Date.now();
  if (typeof rawCreated === 'number' && Number.isFinite(rawCreated)) {
    createdMs = rawCreated > 1e12 ? rawCreated : rawCreated * 1000;
    createdAtStr = new Date(createdMs).toISOString();
  } else if (typeof rawCreated === 'string' && rawCreated.trim()) {
    const parsed = Date.parse(rawCreated.includes('T') ? rawCreated : rawCreated.replace(' ', 'T') + 'Z');
    const altParsed = Date.parse(rawCreated);
    createdMs = Number.isFinite(parsed) ? parsed : Number.isFinite(altParsed) ? altParsed : Date.now();
    createdAtStr = Number.isFinite(parsed) ? new Date(parsed).toISOString() : rawCreated;
  }

  const status =
    row.status === 'approved' || row.status === 'blocked' ? row.status : 'pending';
  const rawExpiry = Number(row.expiry || 0);
  const expiry =
    status === 'approved'
      ? rawExpiry > 0
        ? rawExpiry
        : createdMs + days * 86400000
      : 0;

  return {
    id: String(row.id ?? ''),
    client_name: row.client_name ?? row.name ?? null,
    name: row.client_name ?? row.name ?? null,
    client_phone: String(row.client_phone ?? row.phone ?? '').trim(),
    phone: String(row.client_phone ?? row.phone ?? '').trim(),
    email: String(row.email ?? '').trim(),
    plan,
    amount: Number(row.amount || 0),
    days,
    method: String(row.method ?? row.payment_method ?? 'whatsapp').trim(),
    payment_method: String(row.method ?? row.payment_method ?? 'whatsapp').trim(),
    status,
    expiry,
    created_at: createdAtStr,
  };
}

async function readSiteSettingJson<T>(db: D1Database, key: string): Promise<T | null> {
  const row = await db
    .prepare('SELECT value FROM site_settings WHERE key = ?')
    .bind(key)
    .first<{ value?: string }>();
  if (!row || typeof row.value !== 'string') return null;
  try {
    return JSON.parse(row.value) as T;
  } catch {
    return null;
  }
}

async function writeSiteSettingJson(db: D1Database, key: string, value: unknown): Promise<void> {
  const nowIso = new Date().toISOString();
  const payload = JSON.stringify(value);
  await db
    .prepare(
      `INSERT INTO site_settings (key, value, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
    )
    .bind(key, payload, nowIso)
    .run();
}

async function readSiteSettingsBatch(
  db: D1Database,
  keys: readonly string[]
): Promise<Record<string, unknown>> {
  if (keys.length === 0) return {};
  const placeholders = keys.map(() => '?').join(', ');
  const res = await db
    .prepare(`SELECT key, value FROM site_settings WHERE key IN (${placeholders})`)
    .bind(...keys)
    .all();
  const rows = Array.isArray(res.results) ? res.results : [];
  const out: Record<string, unknown> = {};
  for (const r of rows) {
    const k = String(r.key || '').trim();
    const rawVal = r.value;
    if (!k || typeof rawVal !== 'string') continue;
    try {
      out[k] = JSON.parse(rawVal);
    } catch {
      // Ignore malformed JSON row
    }
  }
  return out;
}

async function checkAndEnsureMovieIndexes(
  db: D1Database,
  forceRefresh = false
): Promise<MovieIndexCheckResult> {
  if (cachedMovieIndexesStatus?.indexesOk && !forceRefresh) {
    return cachedMovieIndexesStatus;
  }

  const readIndexes = async (): Promise<Set<string>> => {
    const res = await db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'movies'")
      .all();
    const rows = Array.isArray(res.results) ? res.results : [];
    const set = new Set<string>();
    for (const r of rows) {
      const n = String(r.name || '').trim();
      if (n) set.add(n);
    }
    return set;
  };

  let presentSet = await readIndexes();
  let missing = REQUIRED_MOVIE_INDEXES.filter((idx) => !presentSet.has(idx));

  if (missing.length > 0) {
    const createMap: Record<(typeof REQUIRED_MOVIE_INDEXES)[number], string> = {
      idx_movies_category: 'CREATE INDEX IF NOT EXISTS idx_movies_category ON movies (category)',
      idx_movies_genre: 'CREATE INDEX IF NOT EXISTS idx_movies_genre ON movies (genre)',
      idx_movies_created_at:
        'CREATE INDEX IF NOT EXISTS idx_movies_created_at ON movies (created_at DESC)',
    };
    for (const idxName of missing) {
      try {
        await db.prepare(createMap[idxName]).run();
      } catch {
        // Non-fatal if concurrent or schema mismatch
      }
    }
    presentSet = await readIndexes();
    missing = REQUIRED_MOVIE_INDEXES.filter((idx) => !presentSet.has(idx));
  }

  const indexesOk = missing.length === 0;
  const result: MovieIndexCheckResult = {
    indexesOk,
    indexesStatus: indexesOk ? 'Indexes OK' : 'Indexes MISSING',
    present: Array.from(presentSet),
    missing,
  };
  if (indexesOk) {
    cachedMovieIndexesStatus = result;
  }
  return result;
}

function sanitizeAssetUrlServer(raw?: unknown): string {
  const val = typeof raw === 'string' ? raw.trim() : '';
  if (!val) return '';
  if (/^(javascript|vbscript|data:text\/html):/i.test(val)) return '';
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

function normalizeMovieRowFromD1(row: Record<string, unknown>): Record<string, unknown> | null {
  let d: Record<string, unknown> = row;
  if (typeof row.data === 'string' && row.data.trim()) {
    try {
      const parsed = JSON.parse(row.data) as Record<string, unknown>;
      if (parsed && typeof parsed === 'object') d = { ...row, ...parsed };
    } catch {
      // keep row fields
    }
  }
  const id = String(d.id || row.id || '').trim();
  const title = String(d.title || '').trim();
  if (!id || !title) return null;

  const genresArr = parseTagsServer(d.genres, d.genre);
  const categoriesArr = parseTagsServer(d.categories, d.category);
  const effectiveGenres = genresArr.length > 0 ? genresArr : categoriesArr;
  const effectiveCategories = categoriesArr.length > 0 ? categoriesArr : genresArr;
  const parsedCreated = Number(d.createdAt);
  const createdMs =
    Number.isFinite(parsedCreated) && parsedCreated > 0
      ? parsedCreated
      : typeof row.created_at === 'string' && Number.isFinite(Date.parse(row.created_at))
        ? Date.parse(row.created_at)
        : Date.now();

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
    poster: (() => {
      const p = sanitizeAssetUrlServer(d.poster || d.posterUrl);
      if (p === '/assets/poster-1-2uyeHf5b.jpg' || (id === 'grace-abounding' && !p)) {
        return '/posters/grace-abounding.jpg';
      }
      return p;
    })(),
    video: sanitizeAssetUrlServer(d.video || d.videoUrl || d.downloadUrl),
    createdAt: createdMs,
  };
}

async function upsertMovieInD1(
  db: D1Database,
  meta: MoviesTableMeta,
  movie: Record<string, unknown>
): Promise<void> {
  const id = String(movie.id || '').trim();
  if (!id) return;
  const nowIso = new Date().toISOString();
  const genresArr = parseTagsServer(movie.genres, movie.genre);
  const categoriesArr = parseTagsServer(movie.categories, movie.category);
  const cleanPoster = sanitizeAssetUrlServer(movie.poster);
  const cleanVideo = sanitizeAssetUrlServer(movie.video);

  const parsedCreatedMs = Number(movie.createdAt);
  const createdMs = Number.isFinite(parsedCreatedMs) && parsedCreatedMs > 0 ? parsedCreatedMs : Date.now();
  const createdIso = new Date(Math.min(createdMs, Date.now() + 86400000 * 3650)).toISOString();

  const normalizedDoc = {
    id,
    title: String(movie.title || '').trim(),
    year: String(movie.year || ''),
    duration: String(movie.duration || ''),
    rating: String(movie.rating || ''),
    category: categoriesArr.join(', '),
    categories: categoriesArr,
    genre: genresArr.join(', '),
    genres: genresArr,
    actors: String(movie.actors || ''),
    label: String(movie.label || ''),
    description: String(movie.description || ''),
    poster: cleanPoster,
    posterUrl: cleanPoster,
    video: cleanVideo,
    videoUrl: cleanVideo,
    createdAt: createdMs,
  };

  if (meta.hasDataJsonCol) {
    const cols = ['id', 'data'];
    const vals: unknown[] = [id, JSON.stringify(normalizedDoc)];
    const updateParts = ['data = excluded.data'];
    if (meta.columns.has('category')) {
      cols.push('category');
      vals.push(normalizedDoc.category);
      updateParts.push('category = excluded.category');
    }
    if (meta.columns.has('genre')) {
      cols.push('genre');
      vals.push(normalizedDoc.genre);
      updateParts.push('genre = excluded.genre');
    }
    if (meta.columns.has('created_at')) {
      cols.push('created_at');
      vals.push(createdIso);
    }
    if (meta.columns.has('updated_at')) {
      cols.push('updated_at');
      vals.push(nowIso);
      updateParts.push('updated_at = excluded.updated_at');
    }
    const placeholders = cols.map(() => '?').join(', ');
    await db
      .prepare(
        `INSERT INTO movies (${cols.join(', ')})
         VALUES (${placeholders})
         ON CONFLICT(id) DO UPDATE SET ${updateParts.join(', ')}`
      )
      .bind(...vals)
      .run();
    return;
  }

  // Flat-column fallback if user created custom flat columns on `movies`
  const candidateCols: Record<string, unknown> = {
    id,
    title: normalizedDoc.title,
    year: normalizedDoc.year,
    duration: normalizedDoc.duration,
    rating: normalizedDoc.rating,
    category: normalizedDoc.category,
    categories: JSON.stringify(categoriesArr),
    genre: normalizedDoc.genre,
    genres: JSON.stringify(genresArr),
    actors: normalizedDoc.actors,
    label: normalizedDoc.label,
    description: normalizedDoc.description,
    poster: cleanPoster,
    poster_url: cleanPoster,
    video: cleanVideo,
    video_url: cleanVideo,
    created_at: nowIso,
    updated_at: nowIso,
  };

  const activeCols = Object.keys(candidateCols).filter((c) => meta.columns.has(c));
  if (!activeCols.includes('id')) return;

  const placeholders = activeCols.map(() => '?').join(', ');
  const updates = activeCols
    .filter((c) => c !== 'id' && c !== 'created_at')
    .map((c) => `${c} = excluded.${c}`)
    .join(', ');
  const values = activeCols.map((c) => candidateCols[c]);

  const sql = updates
    ? `INSERT INTO movies (${activeCols.join(', ')}) VALUES (${placeholders}) ON CONFLICT(id) DO UPDATE SET ${updates}`
    : `INSERT OR REPLACE INTO movies (${activeCols.join(', ')}) VALUES (${placeholders})`;

  await db.prepare(sql).bind(...values).run();
}

async function readR2JsonDocOptional<T>(r2WorkerBase: string, key: string): Promise<T | null> {
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), 2500) : null;
  try {
    const url = `${r2WorkerBase}/file/${encodeURIComponent(key)}?t=${Date.now()}`;
    const res = await fetch(url, {
      method: 'GET',
      signal: controller ? controller.signal : undefined,
    });
    if (!res.ok) return null;
    const raw = await res.text();
    if (!raw || raw.trim().startsWith('<')) return null;
    const parsed = JSON.parse(raw) as T;
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function seedCatalogIntoD1(
  db: D1Database,
  env: D1Env,
  options: { forceMissing?: boolean } = {}
): Promise<{
  movies: Record<string, unknown>[];
  seasons: unknown[];
  episodes: unknown[];
  settings: Record<string, unknown> | null;
  banners: unknown[];
  liveTvChannels: unknown[];
  likes: Record<string, unknown>;
  comments: Record<string, unknown>;
  didSeed: boolean;
}> {
  const [moviesRes, seriesDoc, settingsDoc, mediaDoc, socialDoc, seedMarker] = await Promise.all([
    db.prepare('SELECT * FROM movies').all(),
    readSiteSettingJson<{ seasons?: unknown[]; episodes?: unknown[] }>(db, 'series_v1'),
    readSiteSettingJson<Record<string, unknown>>(db, 'settings_v1'),
    readSiteSettingJson<{ banners?: unknown[]; liveTvChannels?: unknown[] }>(db, 'media_v1'),
    readSiteSettingJson<{ likes?: Record<string, unknown>; comments?: Record<string, unknown> }>(
      db,
      'social_v1'
    ),
    readSiteSettingJson<{ seeded?: boolean }>(db, 'catalog_seed_v1'),
  ]);

  let movieRows = Array.isArray(moviesRes.results) ? moviesRes.results : [];
  let movies = movieRows
    .map((r) => normalizeMovieRowFromD1(r))
    .filter((x): x is Record<string, unknown> => Boolean(x));

  let seasons = Array.isArray(seriesDoc?.seasons) ? seriesDoc!.seasons : [];
  let episodes = Array.isArray(seriesDoc?.episodes) ? seriesDoc!.episodes : [];
  let settings = settingsDoc && typeof settingsDoc === 'object' ? settingsDoc : null;
  let banners = Array.isArray(mediaDoc?.banners) ? mediaDoc!.banners : [];
  let liveTvChannels = Array.isArray(mediaDoc?.liveTvChannels) ? mediaDoc!.liveTvChannels : [];
  let likes = socialDoc?.likes && typeof socialDoc.likes === 'object' ? socialDoc.likes : {};
  let comments =
    socialDoc?.comments && typeof socialDoc.comments === 'object' ? socialDoc.comments : {};

  let didSeed = false;
  const shouldSeedMovies =
    (movies.length === 0 && !seedMarker?.seeded) || Boolean(options.forceMissing);

  if (shouldSeedMovies) {
    const r2Base = (env.VITE_R2_UPLOAD_WORKER_URL || DEFAULT_R2_WORKER_URL)
      .trim()
      .replace(/\/upload\/?$/i, '')
      .replace(/\/+$/, '');
    const [r2Movies, r2Series, r2Settings, r2Media, r2Social] = await Promise.all([
      readR2JsonDocOptional<{ items?: Record<string, unknown>[] }>(r2Base, 'vjemma_db_movies_v1.json'),
      readR2JsonDocOptional<{ seasons?: unknown[]; episodes?: unknown[] }>(
        r2Base,
        'vjemma_db_series_v1.json'
      ),
      readR2JsonDocOptional<{ settings?: Record<string, unknown> }>(
        r2Base,
        'vjemma_db_settings_v1.json'
      ),
      readR2JsonDocOptional<{ banners?: unknown[]; liveTvChannels?: unknown[] }>(
        r2Base,
        'vjemma_db_media_v1.json'
      ),
      readR2JsonDocOptional<{
        likes?: Record<string, unknown>;
        comments?: Record<string, unknown>;
      }>(r2Base, 'vjemma_db_social_v1.json'),
    ]);

    const mMeta = await inspectMoviesTable(db);
    const existingMovieIds = new Set(movies.map((m) => String(m.id || '').trim()));
    const seedById = new Map<string, Record<string, unknown>>(
      SEED_MOVIES.map((m) => [m.id, { ...m }])
    );
    const rawSourceMovies =
      Array.isArray(r2Movies?.items) && r2Movies!.items.length > 0
        ? r2Movies!.items
        : SEED_MOVIES.map((m) => ({ ...m }));

    for (const rawItem of rawSourceMovies) {
      const itemId = String(rawItem.id || '').trim();
      if (!itemId || existingMovieIds.has(itemId)) continue;
      const staticSeed = seedById.get(itemId);
      const itemToSave: Record<string, unknown> = { ...rawItem };
      if (staticSeed) {
        const curPoster = String(itemToSave.poster || '').trim();
        if (
          !curPoster ||
          curPoster === '/assets/poster-1-2uyeHf5b.jpg' ||
          curPoster.startsWith('data:')
        ) {
          itemToSave.poster = staticSeed.poster;
          itemToSave.posterUrl = staticSeed.poster;
        }
      }
      await upsertMovieInD1(db, mMeta, itemToSave);
      existingMovieIds.add(itemId);
      didSeed = true;
    }

    for (const staticMovie of SEED_MOVIES) {
      if (!existingMovieIds.has(staticMovie.id)) {
        await upsertMovieInD1(db, mMeta, { ...staticMovie });
        existingMovieIds.add(staticMovie.id);
        didSeed = true;
      }
    }

    const seededRes = await db.prepare('SELECT * FROM movies').all();
    movieRows = Array.isArray(seededRes.results) ? seededRes.results : [];
    movies = movieRows
      .map((r) => normalizeMovieRowFromD1(r))
      .filter((x): x is Record<string, unknown> => Boolean(x));

    if (seasons.length === 0 && episodes.length === 0) {
      const r2Seasons = Array.isArray(r2Series?.seasons) ? r2Series!.seasons : [];
      const r2Episodes = Array.isArray(r2Series?.episodes) ? r2Series!.episodes : [];
      seasons = r2Seasons.length > 0 ? r2Seasons : SEED_SERIES.seasons.map((s) => ({ ...s }));
      episodes = r2Episodes.length > 0 ? r2Episodes : SEED_SERIES.episodes.map((e) => ({ ...e }));
      await writeSiteSettingJson(db, 'series_v1', { seasons, episodes });
      didSeed = true;
    }

    if (!settings || Object.keys(settings).length === 0) {
      settings =
        r2Settings?.settings && typeof r2Settings.settings === 'object'
          ? r2Settings.settings
          : { ...SEED_SETTINGS };
      await writeSiteSettingJson(db, 'settings_v1', settings);
      didSeed = true;
    }

    if (banners.length === 0 && liveTvChannels.length === 0) {
      const r2Banners = Array.isArray(r2Media?.banners) ? r2Media!.banners : [];
      const r2Channels = Array.isArray(r2Media?.liveTvChannels) ? r2Media!.liveTvChannels : [];
      banners = r2Banners.length > 0 ? r2Banners : SEED_MEDIA.banners.map((b) => ({ ...b }));
      liveTvChannels = r2Channels;
      await writeSiteSettingJson(db, 'media_v1', { banners, liveTvChannels });
      didSeed = true;
    }

    if (Object.keys(likes).length === 0 && Object.keys(comments).length === 0) {
      likes = r2Social?.likes || { ...SEED_SOCIAL.likes };
      comments = r2Social?.comments || { ...SEED_SOCIAL.comments };
      await writeSiteSettingJson(db, 'social_v1', { likes, comments });
      didSeed = true;
    }

    if (movies.length > 0) {
      await writeSiteSettingJson(db, 'catalog_seed_v1', {
        seeded: true,
        version: 1,
        seededAt: new Date().toISOString(),
      });
    }
  }

  movies.sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0));

  return {
    movies,
    seasons,
    episodes,
    settings,
    banners,
    liveTvChannels,
    likes,
    comments,
    didSeed,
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

async function fetchPaginatedCatalogFromD1(
  db: D1Database,
  env: D1Env,
  options: { limit: number; offset: number; includeMeta: boolean }
): Promise<{
  movies: Record<string, unknown>[];
  totalMovies: number;
  hasMore: boolean;
  nextOffset: number;
  indexesOk: boolean;
  indexesStatus: 'Indexes OK' | 'Indexes MISSING';
  missingIndexes: string[];
  seasons?: unknown[];
  episodes?: unknown[];
  settings?: Record<string, unknown>;
  banners?: unknown[];
  liveTvChannels?: unknown[];
  likes?: Record<string, unknown>;
  comments?: Record<string, unknown>;
  categories?: { id: string; name: string }[];
  genres?: { id: string; name: string }[];
}> {
  const limit = Math.max(1, Math.min(50, options.limit));
  const offset = Math.max(0, options.offset);

  const countRow = await db.prepare('SELECT COUNT(*) AS total FROM movies').first<{ total?: number }>();
  const totalMovies = Number(countRow?.total || 0);

  if (totalMovies === 0 && offset === 0) {
    const seedMarker = await readSiteSettingJson<{ seeded?: boolean }>(db, 'catalog_seed_v1');
    if (!seedMarker?.seeded) {
      const [seeded, idxCheck] = await Promise.all([
        seedCatalogIntoD1(db, env, { forceMissing: false }),
        checkAndEnsureMovieIndexes(db),
      ]);
      const sliced = seeded.movies.slice(offset, offset + limit);
      const { categories, genres } = buildCategoriesAndGenresFromSettings(seeded.settings);
      return {
        movies: sliced,
        totalMovies: seeded.movies.length,
        hasMore: offset + sliced.length < seeded.movies.length,
        nextOffset: offset + sliced.length,
        indexesOk: idxCheck.indexesOk,
        indexesStatus: idxCheck.indexesStatus,
        missingIndexes: idxCheck.missing,
        seasons: seeded.seasons,
        episodes: seeded.episodes,
        settings: seeded.settings || { ...SEED_SETTINGS },
        banners: seeded.banners,
        liveTvChannels: seeded.liveTvChannels,
        likes: seeded.likes,
        comments: seeded.comments,
        categories,
        genres,
      };
    }
  }

  const moviesPromise = db
    .prepare('SELECT * FROM movies ORDER BY created_at DESC, rowid DESC LIMIT ? OFFSET ?')
    .bind(limit, offset)
    .all();

  if (!options.includeMeta) {
    const [moviesRes, idxCheck] = await Promise.all([
      moviesPromise,
      checkAndEnsureMovieIndexes(db),
    ]);
    const rows = Array.isArray(moviesRes.results) ? moviesRes.results : [];
    const movies = rows
      .map((r) => normalizeMovieRowFromD1(r))
      .filter((x): x is Record<string, unknown> => Boolean(x));
    return {
      movies,
      totalMovies,
      hasMore: offset + movies.length < totalMovies,
      nextOffset: offset + movies.length,
      indexesOk: idxCheck.indexesOk,
      indexesStatus: idxCheck.indexesStatus,
      missingIndexes: idxCheck.missing,
    };
  }

  // Single batch query for all site_settings docs instead of 4 separate D1 round-trips
  const [moviesRes, settingsBatch, idxCheck] = await Promise.all([
    moviesPromise,
    readSiteSettingsBatch(db, ['series_v1', 'settings_v1', 'media_v1', 'social_v1']),
    checkAndEnsureMovieIndexes(db),
  ]);

  const seriesDoc = settingsBatch.series_v1 as
    | { seasons?: unknown[]; episodes?: unknown[] }
    | undefined;
  const settingsDoc = settingsBatch.settings_v1 as Record<string, unknown> | undefined;
  const mediaDoc = settingsBatch.media_v1 as
    | { banners?: unknown[]; liveTvChannels?: unknown[] }
    | undefined;
  const socialDoc = settingsBatch.social_v1 as
    | { likes?: Record<string, unknown>; comments?: Record<string, unknown> }
    | undefined;

  const rows = Array.isArray(moviesRes.results) ? moviesRes.results : [];
  const movies = rows
    .map((r) => normalizeMovieRowFromD1(r))
    .filter((x): x is Record<string, unknown> => Boolean(x));

  const resolvedSettings =
    settingsDoc && typeof settingsDoc === 'object' ? settingsDoc : { ...SEED_SETTINGS };
  const { categories, genres } = buildCategoriesAndGenresFromSettings(resolvedSettings);

  return {
    movies,
    totalMovies,
    hasMore: offset + movies.length < totalMovies,
    nextOffset: offset + movies.length,
    indexesOk: idxCheck.indexesOk,
    indexesStatus: idxCheck.indexesStatus,
    missingIndexes: idxCheck.missing,
    seasons: Array.isArray(seriesDoc?.seasons) ? seriesDoc!.seasons : [],
    episodes: Array.isArray(seriesDoc?.episodes) ? seriesDoc!.episodes : [],
    settings: resolvedSettings,
    banners: Array.isArray(mediaDoc?.banners) ? mediaDoc!.banners : [],
    liveTvChannels: Array.isArray(mediaDoc?.liveTvChannels) ? mediaDoc!.liveTvChannels : [],
    likes: socialDoc?.likes && typeof socialDoc.likes === 'object' ? socialDoc.likes : {},
    comments: socialDoc?.comments && typeof socialDoc.comments === 'object' ? socialDoc.comments : {},
    categories,
    genres,
  };
}

async function insertPaymentRowInD1(
  db: D1Database,
  meta: PaymentTableMeta,
  input: {
    client_name: string | null;
    client_phone: string;
    email: string;
    plan: string;
    amount: number;
    days: number;
    method: string;
    status: 'pending' | 'approved' | 'blocked';
    expiry: number;
  }
) {
  const nowIso = new Date().toISOString();
  const cols: string[] = [];
  const vals: unknown[] = [];
  let generatedUuid: string | null = null;

  if (meta.columns.has('id') && !meta.idIsIntegerPk) {
    generatedUuid = crypto.randomUUID();
    cols.push('id');
    vals.push(generatedUuid);
  }
  if (meta.columns.has('client_name')) {
    cols.push('client_name');
    vals.push(input.client_name);
  }
  if (meta.columns.has('name')) {
    cols.push('name');
    vals.push(input.client_name);
  }
  if (meta.columns.has('client_phone')) {
    cols.push('client_phone');
    vals.push(input.client_phone);
  }
  if (meta.columns.has('phone')) {
    cols.push('phone');
    vals.push(input.client_phone);
  }
  if (meta.columns.has('email')) {
    cols.push('email');
    vals.push(input.email);
  }
  if (meta.columns.has('plan')) {
    cols.push('plan');
    vals.push(input.plan);
  }
  if (meta.columns.has('amount')) {
    cols.push('amount');
    vals.push(input.amount);
  }
  if (meta.columns.has('days')) {
    cols.push('days');
    vals.push(input.days);
  }
  if (meta.columns.has('method')) {
    cols.push('method');
    vals.push(input.method);
  }
  if (meta.columns.has('payment_method')) {
    cols.push('payment_method');
    vals.push(input.method);
  }
  if (meta.columns.has('status')) {
    cols.push('status');
    vals.push(input.status);
  }
  if (meta.columns.has('expiry')) {
    cols.push('expiry');
    vals.push(input.expiry);
  }
  if (meta.columns.has('created_at')) {
    cols.push('created_at');
    vals.push(nowIso);
  }

  const placeholders = cols.map(() => '?').join(', ');
  const insertSql = `INSERT INTO payment_requests (${cols.join(', ')}) VALUES (${placeholders})`;
  const insertResult = await db.prepare(insertSql).bind(...vals).run();

  let savedRow: Record<string, unknown> | null = null;
  if (generatedUuid) {
    savedRow = await db
      .prepare('SELECT * FROM payment_requests WHERE id = ?')
      .bind(generatedUuid)
      .first();
  } else if (insertResult.meta?.last_row_id !== undefined) {
    savedRow = await db
      .prepare('SELECT * FROM payment_requests WHERE rowid = ?')
      .bind(insertResult.meta.last_row_id)
      .first();
  }

  if (!savedRow) {
    return normalizePaymentRow({
      id: generatedUuid || String(insertResult.meta?.last_row_id || crypto.randomUUID()),
      client_name: input.client_name,
      client_phone: input.client_phone,
      email: input.email,
      plan: input.plan,
      amount: input.amount,
      days: input.days,
      method: input.method,
      status: input.status,
      expiry: input.expiry,
      created_at: nowIso,
    });
  }
  return normalizePaymentRow(savedRow);
}

export async function handleD1ApiRequest(request: Request, env: D1Env): Promise<Response> {
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: getCorsHeaders(request) });
  }

  try {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, '') || '/';
    const { db, bindingName } = resolveD1(env);

    if (path === '/api/health') {
      let d1Ready = false;
      let d1Error: string | null = null;
      let indexStatus: MovieIndexCheckResult | null = null;
      if (db) {
        try {
          await ensureD1Tables(db);
          indexStatus = await checkAndEnsureMovieIndexes(db, true);
          d1Ready = true;
        } catch (err) {
          d1Ready = false;
          d1Error = err instanceof Error ? err.message : 'D1 initialization failed';
        }
      }
      return jsonResponse(request, {
        ok: true,
        database: 'cloudflare-d1',
        binding: bindingName || null,
        d1Ready,
        indexesOk: indexStatus ? indexStatus.indexesOk : false,
        indexesStatus: indexStatus ? indexStatus.indexesStatus : 'Indexes MISSING',
        missingIndexes: indexStatus ? indexStatus.missing : [...REQUIRED_MOVIE_INDEXES],
        ...(d1Error ? { d1Error } : {}),
      });
    }

    // All /api/* endpoints require Cloudflare D1 (`vjemmadb`)
    if (!db) {
      return jsonResponse(
        request,
        {
          error:
            'Cloudflare D1 binding "DB" (vjemmadb) is not connected. Bind D1 "DB" -> "vjemmadb" in wrangler.toml and Worker/Pages Settings.',
        },
        503
      );
    }

    await ensureD1Tables(db);

  // ADMIN AUTH ROUTES (backed by D1 users table + ADMIN_PASSWORD override)
  if (path === '/api/admin/status' && request.method === 'GET') {
    const envPwd = (env.ADMIN_PASSWORD || '').trim();
    const adminRows = await listUsersByRole(db, 'admin');
    const adminRow = adminRows[0] || null;
    const storedAuth = await readSiteSettingJson<{ hash?: string }>(db, 'admin_auth');
    const authCheck = await verifyAdminToken(request, env, db);
    return jsonResponse(request, {
      ok: true,
      configured: Boolean(envPwd || adminRow?.passwordHash || storedAuth?.hash),
      envLocked: Boolean(envPwd),
      authenticated: authCheck.ok,
      email: authCheck.email || null,
      phoneConfigured: Boolean(adminRow?.phone),
    });
  }

  if (path === '/api/admin/login' && request.method === 'POST') {
    const body = (await request.json().catch(() => ({}))) as {
      identifier?: string;
      email?: string;
      phone?: string;
      password?: string;
    };
    const rawIdentifier = String(body.identifier || body.email || body.phone || '').trim();
    const identifierLower = rawIdentifier.toLowerCase();
    const providedEmail = String(body.email || '').trim().toLowerCase();
    const providedPhone = String(body.phone || '').trim();
    const password = String(body.password || '');

    if (!rawIdentifier || !password) {
      return jsonResponse(request, { error: 'Enter Admin Email or Phone Number and Password.' }, 400);
    }

    // Isolated Admin login query: ONLY checks `users` table (never touches movies/categories/genres/payments)
    const adminRes = await db
      .prepare("SELECT * FROM users WHERE LOWER(role) = 'admin' LIMIT 5")
      .all();
    const adminRows = (Array.isArray(adminRes.results) ? adminRes.results : []).map((r) =>
      mapUserRow(r)
    );
    const adminRow = adminRows[0] || null;
    const allowedAdminEmail = (adminRow?.email || LOCKED_ADMIN_EMAIL).toLowerCase();
    const allowedAdminPhone = adminRow?.phone || (env.ADMIN_PHONE || DEFAULT_ADMIN_PHONE).trim();
    const allowedPhoneKey = normalizePhoneKey(allowedAdminPhone);
    const idPhoneKey = normalizePhoneKey(rawIdentifier);
    const bodyPhoneKey = normalizePhoneKey(providedPhone);

    const idMatchesAdmin =
      identifierLower === 'admin' ||
      identifierLower === LOCKED_ADMIN_EMAIL.toLowerCase() ||
      identifierLower === allowedAdminEmail ||
      (Boolean(idPhoneKey) &&
        (idPhoneKey === allowedPhoneKey || idPhoneKey === normalizePhoneKey(DEFAULT_ADMIN_PHONE)));

    if (!idMatchesAdmin) {
      return jsonResponse(request, { error: 'Access denied: Invalid Admin credentials.' }, 401);
    }
    if (providedEmail && providedEmail !== LOCKED_ADMIN_EMAIL.toLowerCase() && providedEmail !== allowedAdminEmail) {
      return jsonResponse(request, { error: 'Access denied: Admin email mismatch.' }, 401);
    }
    if (
      adminRow?.phone &&
      bodyPhoneKey &&
      bodyPhoneKey !== normalizePhoneKey(adminRow.phone) &&
      bodyPhoneKey !== normalizePhoneKey(DEFAULT_ADMIN_PHONE)
    ) {
      return jsonResponse(request, { error: 'Access denied: Admin phone mismatch.' }, 401);
    }

    const envPwd = (env.ADMIN_PASSWORD || '').trim();
    const effectivePhone =
      providedPhone || adminRow?.phone || (idPhoneKey ? rawIdentifier : DEFAULT_ADMIN_PHONE);
    const effectiveEmail =
      adminRow?.email ||
      (providedEmail && providedEmail.includes('@') ? providedEmail : LOCKED_ADMIN_EMAIL);

    if (envPwd) {
      if (!timingSafeEqualStrings(password, envPwd)) {
        return jsonResponse(request, { error: 'Incorrect Admin Password.' }, 401);
      }
      if (!adminRow || !adminRow.passwordHash) {
        const hash = await hashPasswordPbkdf2(envPwd);
        await upsertUserRow(db, {
          id: adminRow?.id || 'admin_primary',
          role: 'admin',
          name: 'Admin',
          email: effectiveEmail,
          phone: effectivePhone,
          passwordHash: hash,
          status: 'approved',
        });
      }
    } else if (adminRow?.passwordHash) {
      const ok = await verifyPasswordPbkdf2(password, adminRow.passwordHash);
      if (!ok) {
        return jsonResponse(request, { error: 'Incorrect Admin Password.' }, 401);
      }
      if (providedPhone && !adminRow.phone) {
        await upsertUserRow(db, {
          id: adminRow.id,
          role: 'admin',
          name: adminRow.name || 'Admin',
          email: effectiveEmail,
          phone: providedPhone,
          passwordHash: adminRow.passwordHash,
          status: 'approved',
        });
      }
    } else {
      const storedAuth = await readSiteSettingJson<{ hash?: string }>(db, 'admin_auth');
      if (storedAuth?.hash) {
        const ok = await verifyPasswordPbkdf2(password, storedAuth.hash);
        if (!ok) {
          return jsonResponse(request, { error: 'Incorrect Admin Password.' }, 401);
        }
        await upsertUserRow(db, {
          id: adminRow?.id || 'admin_primary',
          role: 'admin',
          name: 'Admin',
          email: effectiveEmail,
          phone: effectivePhone,
          passwordHash: storedAuth.hash,
          status: 'approved',
        });
      } else {
        // First-time claim: hash & persist chosen admin password securely in D1 users table
        if (password.length < 4) {
          return jsonResponse(request, { error: 'Admin password must be at least 4 characters.' }, 400);
        }
        const hash = await hashPasswordPbkdf2(password);
        await upsertUserRow(db, {
          id: 'admin_primary',
          role: 'admin',
          name: 'Admin',
          email: effectiveEmail,
          phone: effectivePhone,
          passwordHash: hash,
          status: 'approved',
        });
        await writeSiteSettingJson(db, 'admin_auth', {
          hash,
          claimedAt: new Date().toISOString(),
        });
      }
    }

    const token = await signAdminToken(env, db, effectiveEmail);
    return jsonResponse(request, {
      ok: true,
      token,
      email: effectiveEmail,
      phone: effectivePhone,
    });
  }

  if (path === '/api/admin/password' && request.method === 'POST') {
    const auth = await verifyAdminToken(request, env, db);
    if (!auth.ok) {
      return jsonResponse(request, { error: 'Admin authentication required.' }, 401);
    }
    if ((env.ADMIN_PASSWORD || '').trim()) {
      return jsonResponse(
        request,
        { error: 'Admin password is managed by server ADMIN_PASSWORD environment secret.' },
        400
      );
    }
    const body = (await request.json().catch(() => ({}))) as {
      newPassword?: string;
    };
    const nextPwd = String(body.newPassword || '').trim();
    if (nextPwd.length < 6) {
      return jsonResponse(request, { error: 'Admin password must be at least 6 characters.' }, 400);
    }
    const hash = await hashPasswordPbkdf2(nextPwd);
    const adminRows = await listUsersByRole(db, 'admin');
    const adminRow = adminRows[0];
    await upsertUserRow(db, {
      id: adminRow?.id || 'admin_primary',
      role: 'admin',
      name: adminRow?.name || 'Admin',
      email: adminRow?.email || LOCKED_ADMIN_EMAIL,
      phone: adminRow?.phone || DEFAULT_ADMIN_PHONE,
      passwordHash: hash,
      status: 'approved',
    });
    await writeSiteSettingJson(db, 'admin_auth', {
      hash,
      updatedAt: new Date().toISOString(),
    });
    return jsonResponse(request, { ok: true });
  }

  // CUSTOMER AUTH ROUTE (D1 vjemmadb.users + subscription check in payment_requests)
  if ((path === '/api/customer/login' || path === '/api/auth/login') && request.method === 'POST') {
    try {
      const body = (await request.json().catch(() => ({}))) as {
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

      if (!cleanPhone || phoneKey.length < 7) {
        return jsonResponse(request, { ok: false, error: 'Enter a valid Phone Number.' }, 400);
      }
      if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
        return jsonResponse(request, { ok: false, error: 'Enter a valid Email Address.' }, 400);
      }
      if (!password || password.length < 4) {
        return jsonResponse(
          request,
          { ok: false, error: 'Password must be at least 4 characters.' },
          400
        );
      }

      const customerRows = await listUsersByRole(db, 'customer');
      const emailMatches = customerRows.filter((u) => u.email.toLowerCase() === cleanEmail);
      const phoneMatches = customerRows.filter(
        (u) => u.phone === cleanPhone || (phoneKey && normalizePhoneKey(u.phone) === phoneKey)
      );

      // Deduplicate matched rows preserving order
      const matchedMap = new Map<string, StoredUserRow>();
      for (const row of [...emailMatches, ...phoneMatches]) {
        if (row.id) matchedMap.set(row.id, row);
      }
      const matchedUsers = Array.from(matchedMap.values());

      if (matchedUsers.some((u) => u.status === 'blocked')) {
        return jsonResponse(
          request,
          { ok: false, error: 'Your account has been blocked by Admin.' },
          403
        );
      }

      let activeUser: StoredUserRow | null = null;
      if (matchedUsers.length > 0) {
        for (const candidate of matchedUsers) {
          let passwordMatches = false;
          if (candidate.passwordHash) {
            passwordMatches = await verifyPasswordPbkdf2(password, candidate.passwordHash);
          } else if (candidate.legacyPlainPassword) {
            passwordMatches = timingSafeEqualStrings(password, candidate.legacyPlainPassword);
          }
          if (passwordMatches) {
            activeUser = candidate;
            break;
          }
        }
        if (!activeUser) {
          return jsonResponse(
            request,
            {
              ok: false,
              error: 'Incorrect password for this Email or Phone Number.',
            },
            401
          );
        }

        const nextHash = activeUser.passwordHash || (await hashPasswordPbkdf2(password));
        const nextEmail = activeUser.email || cleanEmail;
        const nextPhone = activeUser.phone || cleanPhone;
        const nextName = activeUser.name || cleanName || cleanEmail.split('@')[0];
        if (!activeUser.passwordHash || !activeUser.email || !activeUser.phone) {
          await upsertUserRow(db, {
            id: activeUser.id,
            role: 'customer',
            name: nextName,
            email: nextEmail,
            phone: nextPhone,
            passwordHash: nextHash,
            status: activeUser.status || 'approved',
          });
          activeUser = {
            ...activeUser,
            name: nextName,
            email: nextEmail,
            phone: nextPhone,
            passwordHash: nextHash,
          };
        }
      } else {
        const passwordHash = await hashPasswordPbkdf2(password);
        const newId = `cust_${crypto.randomUUID()}`;
        const newName = cleanName || cleanEmail.split('@')[0];
        await upsertUserRow(db, {
          id: newId,
          role: 'customer',
          name: newName,
          email: cleanEmail,
          phone: cleanPhone,
          passwordHash,
          status: 'approved',
        });
        activeUser = {
          id: newId,
          role: 'customer',
          name: newName,
          email: cleanEmail,
          phone: cleanPhone,
          passwordHash,
          legacyPlainPassword: '',
          status: 'approved',
        };
      }

      // Check payment_requests for live subscription status matching email or phone
      const prRes = await db.prepare('SELECT * FROM payment_requests').all();
      const rawPrRows = Array.isArray(prRes.results) ? prRes.results : [];
      const prRows = rawPrRows
        .map((r) => normalizePaymentRow(r))
        .filter(
          (r) =>
            (r.email && r.email.toLowerCase() === activeUser!.email.toLowerCase()) ||
            (r.client_phone &&
              (r.client_phone === activeUser!.phone ||
                (phoneKey && normalizePhoneKey(r.client_phone) === phoneKey)))
        );

      const now = Date.now();
      const blockedPr = prRows.find((r) => r.status === 'blocked');
      if (blockedPr) {
        return jsonResponse(
          request,
          { ok: false, error: 'Your account has been blocked by Admin.' },
          403
        );
      }
      const activePr = prRows.find((r) => r.status === 'approved' && r.expiry > now);
      const pendingPr = prRows.find((r) => r.status === 'pending');

      const token = await signCustomerToken(env, db, {
        id: activeUser.id,
        email: activeUser.email,
        phone: activeUser.phone,
      });

      return jsonResponse(request, {
        ok: true,
        token,
        user: {
          id: activeUser.id,
          name: activeUser.name,
          email: activeUser.email,
          phone: activeUser.phone,
          role: 'customer',
          subscribed: Boolean(activePr),
          plan: activePr ? activePr.plan : null,
          status: activePr ? 'approved' : pendingPr ? 'pending' : 'approved',
          expiry: activePr ? activePr.expiry : 0,
        },
      });
    } catch (err) {
      return jsonResponse(
        request,
        {
          ok: false,
          error: err instanceof Error ? err.message : 'Customer sign-in failed.',
        },
        500
      );
    }
  }

  // PAYMENT REQUESTS (D1 vjemmadb.payment_requests — bounded with LIMIT & OFFSET)
  if (path === '/api/payment-requests' && request.method === 'GET') {
    try {
      const auth = await verifyAdminToken(request, env, db);
      const qPhone = String(url.searchParams.get('phone') || '').trim();
      const qEmail = String(url.searchParams.get('email') || '').trim().toLowerCase();
      const reqLimit = Math.max(1, Math.min(100, Number(url.searchParams.get('limit') || 50) || 50));
      const reqOffset = Math.max(0, Number(url.searchParams.get('offset') || 0) || 0);

      if (!auth.ok && !qPhone && !qEmail) {
        return jsonResponse(
          request,
          { ok: false, error: 'Admin authentication required to list all payment requests.' },
          401
        );
      }

      const pMeta = await inspectPaymentTable(db);
      const orderCol = pMeta.columns.has('created_at') ? 'created_at DESC, rowid DESC' : 'rowid DESC';
      let rawRows: Record<string, unknown>[] = [];
      try {
        if (!auth.ok && (qPhone || qEmail)) {
          const conditions: string[] = [];
          const bindings: unknown[] = [];
          const qPhoneKey = normalizePhoneKey(qPhone);
          if (qPhone) {
            if (pMeta.columns.has('client_phone')) {
              conditions.push('client_phone = ?');
              bindings.push(qPhone);
              if (qPhoneKey) {
                conditions.push('client_phone LIKE ?');
                bindings.push(`%${qPhoneKey}`);
              }
            }
            if (pMeta.columns.has('phone')) {
              conditions.push('phone = ?');
              bindings.push(qPhone);
            }
          }
          if (qEmail && pMeta.columns.has('email')) {
            conditions.push('LOWER(email) = ?');
            bindings.push(qEmail);
          }
          const whereClause = conditions.length > 0 ? `WHERE (${conditions.join(' OR ')})` : '';
          const result = await db
            .prepare(`SELECT * FROM payment_requests ${whereClause} ORDER BY ${orderCol} LIMIT 20`)
            .bind(...bindings)
            .all();
          rawRows = Array.isArray(result.results) ? result.results : [];
        } else {
          const result = await db
            .prepare(`SELECT * FROM payment_requests ORDER BY ${orderCol} LIMIT ? OFFSET ?`)
            .bind(reqLimit, reqOffset)
            .all();
          rawRows = Array.isArray(result.results) ? result.results : [];
        }
      } catch {
        const fallbackRes = await db
          .prepare('SELECT * FROM payment_requests LIMIT ? OFFSET ?')
          .bind(reqLimit, reqOffset)
          .all();
        rawRows = Array.isArray(fallbackRes.results) ? fallbackRes.results : [];
      }

      let rows = rawRows.map((r) => normalizePaymentRow(r));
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

      return jsonResponse(request, {
        ok: true,
        rows,
      });
    } catch (err) {
      const overloaded = isD1OverloadError(err);
      return jsonResponse(
        request,
        {
          ok: false,
          overloaded,
          error: overloaded
            ? 'D1 DB Is overloaded. Wait 2 seconds and retry.'
            : err instanceof Error
              ? err.message
              : 'Failed to query D1 payment_requests.',
        },
        overloaded ? 503 : 500
      );
    }
  }

  if (path === '/api/payment-requests' && request.method === 'POST') {
    try {
      const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      const clientNameRaw = String(body.client_name ?? body.name ?? '').trim();
      const clientPhone = String(body.client_phone ?? body.phone ?? '').trim();
      const email = String(body.email ?? '').trim();
      const plan = String(body.plan ?? '').trim();
      const amount = Number(body.amount ?? 0);
      const days = Math.max(1, Number(body.days || inferDaysFromPlan(plan || 'Subscription')));
      const rawMethod = String(body.method ?? body.paymentMethod ?? 'whatsapp').trim();

      if (!clientPhone) {
        return jsonResponse(request, { ok: false, error: 'client_phone is required.' }, 400);
      }
      if (!plan) {
        return jsonResponse(request, { ok: false, error: 'plan is required.' }, 400);
      }
      if (!Number.isFinite(amount) || amount < 0) {
        return jsonResponse(request, { ok: false, error: 'amount must be a valid number.' }, 400);
      }

      const auth = await verifyAdminToken(request, env, db);
      const requestedStatus = String(body.status || 'pending').trim().toLowerCase();
      // Only authenticated Admin ("Add Manual Payment") can directly create an 'approved' row;
      // customer submissions ALWAYS start as status='pending' with expiry=0.
      const finalStatus: 'pending' | 'approved' | 'blocked' =
        auth.ok && requestedStatus === 'approved' ? 'approved' : 'pending';
      const finalExpiry =
        finalStatus === 'approved'
          ? Math.max(Date.now() + days * 86400000, Number(body.expiry || 0))
          : 0;
      const finalMethod =
        rawMethod.toLowerCase() === 'whatsapp' || rawMethod.toLowerCase().includes('whatsapp')
          ? 'whatsapp'
          : rawMethod || (auth.ok ? 'manual' : 'whatsapp');

      const pMeta = await inspectPaymentTable(db);
      const row = await insertPaymentRowInD1(db, pMeta, {
        client_name: clientNameRaw || null,
        client_phone: clientPhone,
        email: email || `${clientPhone.replace(/[^a-zA-Z0-9]/g, '') || 'client'}@vjemma.site`,
        plan,
        amount,
        days,
        method: finalMethod,
        status: finalStatus,
        expiry: finalExpiry,
      });

      const origin = (
        url.origin && url.origin !== 'null' ? url.origin : env.APP_URL || ''
      )
        .trim()
        .replace(/\/+$/, '');
      const [approveToken, rejectToken] = await Promise.all([
        signPaymentActionToken(env, db, { id: String(row.id), action: 'approve', days: row.days }),
        signPaymentActionToken(env, db, { id: String(row.id), action: 'reject', days: row.days }),
      ]);
      const approveUrl = `${origin}/api/payment-requests/action?token=${encodeURIComponent(approveToken)}`;
      const rejectUrl = `${origin}/api/payment-requests/action?token=${encodeURIComponent(rejectToken)}`;

      return jsonResponse(request, { ok: true, row, approveUrl, rejectUrl }, 201);
    } catch (err) {
      return jsonResponse(
        request,
        { ok: false, error: err instanceof Error ? err.message : 'Failed to save payment_requests row to D1.' },
        500
      );
    }
  }

  // ONE-TAP WHATSAPP APPROVE / REJECT LINK (NO ADMIN LOGIN REQUIRED)
  if (path === '/api/payment-requests/action' && request.method === 'GET') {
    const ua = (request.headers.get('User-Agent') || '').toLowerCase();
    const purpose = (
      request.headers.get('Purpose') ||
      request.headers.get('Sec-Purpose') ||
      ''
    ).toLowerCase();
    const isPreviewBot =
      /whatsapp|facebookexternalhit|twitterbot|slackbot|telegrambot|discordbot|googlebot|bingbot|crawler|spider|preview/i.test(
        ua
      ) || purpose.includes('prefetch');

    if (isPreviewBot) {
      return renderPaymentActionHtml({
        title: 'Payment Approval Link',
        heading: 'VJ EMMA Payment Verification',
        accentColor: '#d4af37',
        message: 'Tap the link in WhatsApp to approve or reject this MTN MoMo subscription.',
      });
    }

    const token = String(url.searchParams.get('token') || '').trim();
    const verified = await verifyPaymentActionToken(env, db, token);
    if (!verified.ok || !verified.pid || !verified.action) {
      return renderPaymentActionHtml({
        title: 'Invalid Link',
        heading: 'Invalid or Expired Link',
        accentColor: '#f43f5e',
        message: 'This approval link is invalid or expired. Use the Admin Panel as backup.',
      });
    }

    const pMeta = await inspectPaymentTable(db);
    const idParam: string | number =
      pMeta.idIsIntegerPk && /^\d+$/.test(verified.pid) ? Number(verified.pid) : verified.pid;
    const existingRaw = await db
      .prepare('SELECT * FROM payment_requests WHERE id = ?')
      .bind(idParam)
      .first();

    if (!existingRaw) {
      return renderPaymentActionHtml({
        title: 'Not Found',
        heading: 'Payment Request Not Found',
        accentColor: '#f43f5e',
        message: 'This payment request could not be found in Cloudflare D1.',
      });
    }

    const existing = normalizePaymentRow(existingRaw);
    const days = Math.max(
      1,
      Number(existing.days || verified.days || inferDaysFromPlan(existing.plan) || 1)
    );

    if (verified.action === 'approve') {
      const nextExpiry =
        existing.status === 'approved' && existing.expiry > Date.now()
          ? existing.expiry
          : Date.now() + days * 86400000;
      const setClauses: string[] = [];
      const setVals: unknown[] = [];
      if (pMeta.columns.has('status')) {
        setClauses.push('status = ?');
        setVals.push('approved');
      }
      if (pMeta.columns.has('expiry')) {
        setClauses.push('expiry = ?');
        setVals.push(nextExpiry);
      }
      if (pMeta.columns.has('days')) {
        setClauses.push('days = ?');
        setVals.push(days);
      }
      if (setClauses.length > 0) {
        await db
          .prepare(`UPDATE payment_requests SET ${setClauses.join(', ')} WHERE id = ?`)
          .bind(...setVals, idParam)
          .run();
      }
      return renderPaymentActionHtml({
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
    }

    const rejClauses: string[] = [];
    const rejVals: unknown[] = [];
    if (pMeta.columns.has('status')) {
      rejClauses.push('status = ?');
      rejVals.push('blocked');
    }
    if (pMeta.columns.has('expiry')) {
      rejClauses.push('expiry = ?');
      rejVals.push(0);
    }
    if (rejClauses.length > 0) {
      await db
        .prepare(`UPDATE payment_requests SET ${rejClauses.join(', ')} WHERE id = ?`)
        .bind(...rejVals, idParam)
        .run();
    }
    return renderPaymentActionHtml({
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
  }

  if (path.startsWith('/api/payment-requests/') && (request.method === 'PATCH' || request.method === 'DELETE')) {
    const auth = await verifyAdminToken(request, env, db);
    if (!auth.ok) {
      return jsonResponse(request, { ok: false, error: 'Admin login required to modify payment requests.' }, 401);
    }

    const rawId = decodeURIComponent(path.slice('/api/payment-requests/'.length)).trim();
    if (!rawId) {
      return jsonResponse(request, { ok: false, error: 'Missing payment request id.' }, 400);
    }
    const pMeta = await inspectPaymentTable(db);
    const idParam: string | number = pMeta.idIsIntegerPk && /^\d+$/.test(rawId) ? Number(rawId) : rawId;

    if (request.method === 'DELETE') {
      try {
        await db.prepare('DELETE FROM payment_requests WHERE id = ?').bind(idParam).run();
        return jsonResponse(request, { ok: true });
      } catch (err) {
        return jsonResponse(
          request,
          { ok: false, error: err instanceof Error ? err.message : 'Failed to delete payment request from D1.' },
          500
        );
      }
    }

    // PATCH
    try {
      const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      const setClauses: string[] = [];
      const setValues: unknown[] = [];

      if (body.status !== undefined && pMeta.columns.has('status')) {
        const nextStatus =
          body.status === 'approved' || body.status === 'blocked' ? body.status : 'pending';
        setClauses.push('status = ?');
        setValues.push(nextStatus);
      }
      if (body.plan !== undefined && pMeta.columns.has('plan')) {
        setClauses.push('plan = ?');
        setValues.push(String(body.plan));
      }
      if (body.amount !== undefined && pMeta.columns.has('amount')) {
        setClauses.push('amount = ?');
        setValues.push(Number(body.amount || 0));
      }
      if (body.days !== undefined && pMeta.columns.has('days')) {
        setClauses.push('days = ?');
        setValues.push(Math.max(1, Number(body.days || 1)));
      }
      if (body.expiry !== undefined && pMeta.columns.has('expiry')) {
        setClauses.push('expiry = ?');
        setValues.push(Number(body.expiry || 0));
      }
      if (body.method !== undefined && pMeta.columns.has('method')) {
        setClauses.push('method = ?');
        setValues.push(String(body.method));
      }
      if (body.method !== undefined && pMeta.columns.has('payment_method')) {
        setClauses.push('payment_method = ?');
        setValues.push(String(body.method));
      }

      if (setClauses.length === 0) {
        return jsonResponse(request, { ok: false, error: 'No updatable columns provided.' }, 400);
      }

      await db
        .prepare(`UPDATE payment_requests SET ${setClauses.join(', ')} WHERE id = ?`)
        .bind(...setValues, idParam)
        .run();

      const updated = await db
        .prepare('SELECT * FROM payment_requests WHERE id = ?')
        .bind(idParam)
        .first();

      if (!updated) {
        return jsonResponse(request, { ok: false, error: 'Payment request not found.' }, 404);
      }
      return jsonResponse(request, { ok: true, row: normalizePaymentRow(updated) });
    } catch (err) {
      return jsonResponse(
        request,
        { ok: false, error: err instanceof Error ? err.message : 'Failed to update payment_requests row in D1.' },
        500
      );
    }
  }

  // ONE-CLICK IDEMPOTENT SEED ENDPOINT (fills missing built-in catalog items without deleting existing data)
  if (path === '/api/seed' && (request.method === 'GET' || request.method === 'POST')) {
    const seedSecret = (env.SEED_SECRET || '').trim();
    if (seedSecret) {
      const providedKey = String(url.searchParams.get('key') || '').trim();
      const adminAuth = await verifyAdminToken(request, env, db);
      if (!adminAuth.ok && !timingSafeEqualStrings(providedKey, seedSecret)) {
        return jsonResponse(request, { ok: false, error: 'Unauthorized seed key.' }, 401);
      }
    }
    try {
      const seeded = await seedCatalogIntoD1(db, env, { forceMissing: true });
      return jsonResponse(request, {
        ok: true,
        didSeed: seeded.didSeed,
        moviesCount: seeded.movies.length,
        seasonsCount: seeded.seasons.length,
        episodesCount: seeded.episodes.length,
        bannersCount: seeded.banners.length,
        movies: seeded.movies.map((m) => ({ id: m.id, title: m.title, poster: m.poster })),
      });
    } catch (err) {
      return jsonResponse(
        request,
        { ok: false, error: err instanceof Error ? err.message : 'Failed to seed D1 catalog.' },
        500
      );
    }
  }

  // PUBLIC CATALOG READ (SINGLE HOMEPAGE FETCH LIMIT 20 + OFFSET, BATCHED SETTINGS & INDEX CHECK)
  if (path === '/api/catalog' && request.method === 'GET') {
    try {
      const limitParam = Number(url.searchParams.get('limit') || 20);
      const offsetParam = Number(url.searchParams.get('offset') || 0);
      const limit = Number.isFinite(limitParam) && limitParam > 0 ? Math.min(50, Math.floor(limitParam)) : 20;
      const offset = Number.isFinite(offsetParam) && offsetParam >= 0 ? Math.floor(offsetParam) : 0;
      const includeMeta = url.searchParams.get('includeMeta') !== '0' && offset === 0;

      const catalog = await fetchPaginatedCatalogFromD1(db, env, {
        limit,
        offset,
        includeMeta,
      });

      return jsonResponse(request, {
        ok: true,
        movies: catalog.movies,
        indexesOk: catalog.indexesOk,
        indexesStatus: catalog.indexesStatus,
        missingIndexes: catalog.missingIndexes,
        pagination: {
          limit,
          offset,
          total: catalog.totalMovies,
          hasMore: catalog.hasMore,
          nextOffset: catalog.nextOffset,
        },
        ...(includeMeta
          ? {
              seasons: catalog.seasons,
              episodes: catalog.episodes,
              settings: catalog.settings || {},
              banners: catalog.banners,
              liveTvChannels: catalog.liveTvChannels,
              likes: catalog.likes,
              comments: catalog.comments,
              categories: catalog.categories,
              genres: catalog.genres,
            }
          : {}),
      });
    } catch (err) {
      const overloaded = isD1OverloadError(err);
      return jsonResponse(
        request,
        {
          ok: false,
          overloaded,
          error: overloaded
            ? 'D1 DB Is overloaded. Wait 2 seconds and retry.'
            : err instanceof Error
              ? err.message
              : 'Failed to load catalog from D1.',
        },
        overloaded ? 503 : 500
      );
    }
  }

  // PARTITIONED CATALOG SYNC TO D1
  if (path === '/api/catalog/sync' && request.method === 'POST') {
    try {
      const body = (await request.json().catch(() => ({}))) as {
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
        const auth = await verifyAdminToken(request, env, db);
        if (!auth.ok) {
          return jsonResponse(
            request,
            { ok: false, error: 'Admin authentication required to save catalog or settings.' },
            401
          );
        }
      }

      // 1. Movies (partitioned row-by-row upsert/delete)
      if (
        (Array.isArray(body.changedMovies) && body.changedMovies.length > 0) ||
        (Array.isArray(body.deletedMovieIds) && body.deletedMovieIds.length > 0)
      ) {
        const mMeta = await inspectMoviesTable(db);
        if (Array.isArray(body.changedMovies)) {
          for (const m of body.changedMovies) {
            await upsertMovieInD1(db, mMeta, m);
          }
        }
        if (Array.isArray(body.deletedMovieIds)) {
          for (const delId of body.deletedMovieIds) {
            await db.prepare('DELETE FROM movies WHERE id = ?').bind(String(delId)).run();
          }
        }
      }

      // 2. Series (Seasons & Episodes)
      if (Array.isArray(body.seasons) || Array.isArray(body.episodes)) {
        const existing =
          (await readSiteSettingJson<{ seasons?: unknown[]; episodes?: unknown[] }>(db, 'series_v1')) || {};
        await writeSiteSettingJson(db, 'series_v1', {
          seasons: Array.isArray(body.seasons) ? body.seasons : existing.seasons || [],
          episodes: Array.isArray(body.episodes) ? body.episodes : existing.episodes || [],
        });
      }

      // 3. Settings (Merge only changed keys, never overwrite movies or series)
      if (body.settingsPatch && typeof body.settingsPatch === 'object') {
        const existingSettings =
          (await readSiteSettingJson<Record<string, unknown>>(db, 'settings_v1')) || {};
        const merged = { ...existingSettings, ...body.settingsPatch };
        await writeSiteSettingJson(db, 'settings_v1', merged);
      }

      // 4. Media (Banners & Live TV)
      if (Array.isArray(body.banners) || Array.isArray(body.liveTvChannels)) {
        const existingMedia =
          (await readSiteSettingJson<{ banners?: unknown[]; liveTvChannels?: unknown[] }>(
            db,
            'media_v1'
          )) || {};
        await writeSiteSettingJson(db, 'media_v1', {
          banners: Array.isArray(body.banners) ? body.banners : existingMedia.banners || [],
          liveTvChannels: Array.isArray(body.liveTvChannels)
            ? body.liveTvChannels
            : existingMedia.liveTvChannels || [],
        });
      }

      // 5. Public Likes & Comments
      if (body.likesPatch || body.commentsPatch) {
        const existingSocial =
          (await readSiteSettingJson<{
            likes?: Record<string, unknown>;
            comments?: Record<string, unknown>;
          }>(db, 'social_v1')) || {};
        await writeSiteSettingJson(db, 'social_v1', {
          likes: { ...(existingSocial.likes || {}), ...(body.likesPatch || {}) },
          comments: { ...(existingSocial.comments || {}), ...(body.commentsPatch || {}) },
        });
      }

      return jsonResponse(request, { ok: true });
    } catch (err) {
      const overloaded = isD1OverloadError(err);
      return jsonResponse(
        request,
        {
          ok: false,
          overloaded,
          error: overloaded
            ? 'D1 DB Is overloaded. Wait 2 seconds and retry.'
            : err instanceof Error
              ? err.message
              : 'Failed to sync changes to D1.',
        },
        overloaded ? 503 : 500
      );
    }
  }

    return jsonResponse(request, { error: `Unknown API route: ${path}` }, 404);
  } catch (err) {
    const overloaded = isD1OverloadError(err);
    return jsonResponse(
      request,
      {
        ok: false,
        overloaded,
        error: overloaded
          ? 'D1 DB Is overloaded. Wait 2 seconds and retry.'
          : err instanceof Error
            ? err.message
            : 'Unexpected server error.',
      },
      overloaded ? 503 : 500
    );
  }
}
