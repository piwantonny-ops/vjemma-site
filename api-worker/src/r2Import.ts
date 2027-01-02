import {
  decryptJsonFromKv,
  decryptLegacyAesGcmEnvelope,
  encryptJsonForKv,
  fromHex,
  isEncryptedR2Envelope,
  utf8Bytes,
} from './crypto';
import type { Env } from './env';

export const DEFAULT_R2_BUCKET_NAME = 'vjemma-movies';

export const LEGACY_R2_KEYS = {
  movies: 'vjemma_db_movies_v1.json',
  series: 'vjemma_db_series_v1.json',
  settings: 'vjemma_db_settings_v1.json',
  media: 'vjemma_db_media_v1.json',
  social: 'vjemma_db_social_v1.json',
  requests: 'vjemma_db_requests_v1.json',
  notifications: 'vjemma_db_notifications_v1.json',
  stats: 'vjemma_db_stats_v1.json',
  payments: 'vjemma_db_payments_v1.json',
  integrations: 'vjemma_db_integrations_v1.json',
  adminAuth: 'vjemma_db_admin_auth_v1.json',
  users: 'vjemma_db_users_v1.json',
  sessionKey: 'vjemma_db_session_key_v1.json',
} as const;

const DEFAULT_LEGACY_R2_WORKER_URL = 'https://vjemma-upload.piwantonny.workers.dev';

export interface LoadedR2Catalog {
  source: 'legacy-r2-binding' | 'media-bucket' | 'r2-worker-http' | 'mixed' | 'empty';
  movies: Array<Record<string, unknown>>;
  seasons: Array<Record<string, unknown>>;
  episodes: Array<Record<string, unknown>>;
  banners: Array<Record<string, unknown>>;
  liveTvChannels: Array<Record<string, unknown>>;
  mediaItems: Array<Record<string, unknown>>;
  settings: Record<string, unknown> | null;
  likes: Record<string, unknown>;
  comments: Record<string, Array<Record<string, unknown>>>;
  requests: Array<Record<string, unknown>>;
  notifications: Array<Record<string, unknown>>;
  downloadCounts: Record<string, number>;
}

export interface ImportR2Result {
  ok: boolean;
  bucket: string;
  source: string;
  imported: {
    movies: number;
    seasons: number;
    episodes: number;
    banners: number;
    liveTvChannels: number;
    media: number;
    likes: number;
    comments: number;
    requests: number;
    notifications: number;
    downloadCounts: number;
    orders: number;
    payments: number;
    paymentPlans: number;
    users: number;
    settingsSaved: boolean;
    integrationsImported: boolean;
    adminAuthImported: boolean;
  };
  warnings: string[];
}

function getLegacyWorkerBase(env: Env): string {
  return (env.LEGACY_R2_WORKER_URL || DEFAULT_LEGACY_R2_WORKER_URL)
    .trim()
    .replace(/\/upload\/?$/i, '')
    .replace(/\/+$/, '');
}

function getKvEncryptionSecret(env: Env): string {
  return (env.SESSION_SECRET || env.ADMIN_SESSION_SECRET || env.R2_STORE_SECRET || '').trim();
}

function getLegacySecretCandidates(env: Env): string[] {
  const candidates = [
    (env.R2_STORE_SECRET || '').trim(),
    (env.ADMIN_SESSION_SECRET || '').trim(),
    (env.SESSION_SECRET || '').trim(),
  ].filter((s) => s.length >= 16);
  return Array.from(new Set(candidates));
}

function normalizeTagArray(primary: unknown, fallback: unknown): string[] {
  const source = Array.isArray(primary)
    ? primary
    : typeof primary === 'string' && primary.trim()
      ? primary.split(',')
      : Array.isArray(fallback)
        ? fallback
        : typeof fallback === 'string' && fallback.trim()
          ? fallback.split(',')
          : [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of source) {
    const clean = String(item || '').trim();
    if (!clean) continue;
    const low = clean.toLowerCase();
    if (seen.has(low)) continue;
    seen.add(low);
    out.push(clean);
  }
  return out;
}

function normalizeUgandaPhoneSimple(raw: string): string {
  const digits = String(raw || '').replace(/[^0-9]/g, '');
  if (!digits) return '';
  if (digits.startsWith('256') && digits.length >= 12) return `+${digits.slice(0, 12)}`;
  if (digits.startsWith('0') && digits.length >= 10) return `+256${digits.slice(1, 10)}`;
  if (digits.length === 9 && digits.startsWith('7')) return `+256${digits}`;
  return String(raw || '').trim();
}

function inferDaysSimple(planName: string, fallbackDays = 1): number {
  const low = String(planName || '').toLowerCase();
  if (low.includes('year') || low.includes('365')) return 365;
  if (low.includes('month') || low.includes('30')) return 30;
  if (low.includes('2 week') || low.includes('14')) return 14;
  if (low.includes('week') || low.includes('7')) return 7;
  if (low.includes('3 day')) return 3;
  if (low.includes('1 day') || low.includes('daily')) return 1;
  return Math.max(1, Math.min(3650, Math.round(fallbackDays || 1)));
}

/**
 * Preserves every field from the R2 JSON movie record while guaranteeing
 * consistent field aliases requested by the frontend and API.
 */
export function normalizeMovieFromR2(raw: unknown, fallbackIndex = 0): Record<string, unknown> | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const id = String(r.id || '').trim();
  const title = String(r.title || '').trim();
  if (!id && !title) return null;

  const categories = normalizeTagArray(r.categories, r.category);
  const category = String(r.category || categories.join(', ') || '').trim();
  const genres = normalizeTagArray(r.genres, r.genre);
  const genre = String(r.genre || genres.join(', ') || '').trim();
  const poster = String(r.poster || r.posterUrl || '').trim();
  const video = String(r.video || r.videoUrl || '').trim();
  const createdRaw = r.createdAt ?? r.created_at;
  const createdAt =
    typeof createdRaw === 'number' && Number.isFinite(createdRaw)
      ? createdRaw
      : typeof createdRaw === 'string' && createdRaw.trim()
        ? Number.isFinite(Number(createdRaw))
          ? Number(createdRaw)
          : Date.parse(createdRaw) || 0
        : 0;

  return {
    ...r,
    id: id || `mov_${fallbackIndex}`,
    title,
    year: r.year ?? '',
    duration: r.duration ?? '',
    rating: r.rating ?? '',
    category,
    categories,
    genre,
    genres,
    poster,
    posterUrl: String(r.posterUrl || poster).trim(),
    video,
    videoUrl: String(r.videoUrl || video).trim(),
    description: String(r.description || '').trim(),
    label: String(r.label || '').trim(),
    createdAt,
  };
}

async function readJsonFromBucket(
  bucket: Env['MEDIA_BUCKET'] | undefined,
  key: string
): Promise<unknown | null> {
  if (!bucket) return null;
  try {
    const obj = await bucket.get(key);
    if (!obj) return null;
    const text = await new Response(obj.body).text();
    if (!text || text.trimStart().startsWith('<')) return null;
    return JSON.parse(text);
  } catch {
    return null;
  }
}

async function readJsonFromWorkerHttp(env: Env, key: string): Promise<unknown | null> {
  const base = getLegacyWorkerBase(env);
  if (!base) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    const res = await fetch(`${base}/file/${encodeURIComponent(key)}?t=${Date.now()}`, {
      method: 'GET',
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const text = await res.text();
    if (!text || text.trimStart().startsWith('<')) return null;
    return JSON.parse(text);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function readLegacyR2Doc<T = Record<string, unknown>>(
  env: Env,
  key: string
): Promise<{ data: T | null; source: 'media-bucket' | 'legacy-r2-binding' | 'r2-worker-http' | null }> {
  // Primary: MEDIA_BUCKET (now directly bound to vjemma-movies)
  const fromMedia = await readJsonFromBucket(env.MEDIA_BUCKET, key);
  if (fromMedia && typeof fromMedia === 'object') {
    return { data: fromMedia as T, source: 'media-bucket' };
  }

  // Secondary: optional LEGACY_R2_BUCKET binding
  const fromLegacy = await readJsonFromBucket(env.LEGACY_R2_BUCKET, key);
  if (fromLegacy && typeof fromLegacy === 'object') {
    return { data: fromLegacy as T, source: 'legacy-r2-binding' };
  }

  // Tertiary: public R2 Worker HTTP fallback
  const fromHttp = await readJsonFromWorkerHttp(env, key);
  if (fromHttp && typeof fromHttp === 'object') {
    return { data: fromHttp as T, source: 'r2-worker-http' };
  }

  return { data: null, source: null };
}

/**
 * Unwraps a private R2 JSON doc saved by server/r2JsonStore.ts.
 * Supports plain JSON as well as `{ v: 1, enc: 'aes-256-gcm', iv, tag, data }`.
 */
async function unwrapPrivateR2Doc<T>(
  rawObj: unknown,
  env: Env,
  label: string,
  warnings: string[]
): Promise<{ data: T | null; encryptedLocked: boolean }> {
  if (!rawObj || typeof rawObj !== 'object') {
    return { data: null, encryptedLocked: false };
  }
  if (!isEncryptedR2Envelope(rawObj)) {
    return { data: rawObj as T, encryptedLocked: false };
  }
  const secrets = getLegacySecretCandidates(env);
  for (const s of secrets) {
    const dec = await decryptLegacyAesGcmEnvelope<T>(rawObj, utf8Bytes(s), 'vjemma_store:');
    if (dec && typeof dec === 'object') {
      return { data: dec, encryptedLocked: false };
    }
  }
  if (rawObj.storeEnc !== true) {
    // Inner envelope (e.g. integrations_v1 encrypted with vjemma-int:)
    return { data: rawObj as T, encryptedLocked: false };
  }
  warnings.push(
    `${label} is encrypted with AES-256-GCM; set R2_STORE_SECRET or ADMIN_SESSION_SECRET in Worker Secrets to import it.`
  );
  return { data: null, encryptedLocked: true };
}

async function readPrivateLegacyR2Doc<T = Record<string, unknown>>(
  env: Env,
  key: string,
  label: string,
  warnings: string[]
): Promise<{ data: T | null; source: 'media-bucket' | 'legacy-r2-binding' | 'r2-worker-http' | null; encryptedLocked: boolean }> {
  const res = await readLegacyR2Doc<unknown>(env, key);
  if (!res.data) {
    return { data: null, source: null, encryptedLocked: false };
  }
  const unwrapped = await unwrapPrivateR2Doc<T>(res.data, env, label, warnings);
  return { data: unwrapped.data, source: res.source, encryptedLocked: unwrapped.encryptedLocked };
}

function extractMoviesFromDoc(rawDoc: unknown): Array<Record<string, unknown>> {
  const docObj = rawDoc && typeof rawDoc === 'object' && !Array.isArray(rawDoc)
    ? (rawDoc as Record<string, unknown>)
    : null;
  const rawMovies = Array.isArray(docObj?.items)
    ? (docObj.items as unknown[])
    : Array.isArray(docObj?.movies)
      ? (docObj.movies as unknown[])
      : Array.isArray(docObj?.data)
        ? (docObj.data as unknown[])
        : Array.isArray(rawDoc)
          ? (rawDoc as unknown[])
          : [];
  const deletedMovieIds = new Set(
    Array.isArray(docObj?.deletedIds)
      ? (docObj.deletedIds as unknown[]).map((x) => String(x || '').trim()).filter(Boolean)
      : []
  );

  return rawMovies
    .map((m, i) => normalizeMovieFromR2(m, i))
    .filter((m): m is Record<string, unknown> => Boolean(m && !deletedMovieIds.has(String(m.id))))
    .sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0));
}

/**
 * Lightweight read of ONLY vjemma_db_movies_v1.json to compare the real R2 movie count
 * against D1 so partial D1 imports (e.g. 3 rows in D1 vs full R2 catalog) are always healed.
 */
export async function getR2MovieCount(env: Env): Promise<{ count: number; source: string | null }> {
  const moviesDoc = await readLegacyR2Doc<unknown>(env, LEGACY_R2_KEYS.movies);
  if (!moviesDoc.data) return { count: 0, source: null };
  return { count: extractMoviesFromDoc(moviesDoc.data).length, source: moviesDoc.source };
}

/**
 * Loads the complete public catalog from the R2 JSON files in `vjemma-movies`
 * (NO sample/mock data, NO secrets or private rows).
 */
export async function loadFullCatalogFromR2(env: Env): Promise<LoadedR2Catalog> {
  const [moviesDoc, seriesDoc, mediaDoc, settingsDoc, socialDoc, requestsDoc, notifDoc, statsDoc] =
    await Promise.all([
      readLegacyR2Doc<Record<string, unknown>>(env, LEGACY_R2_KEYS.movies),
      readLegacyR2Doc<Record<string, unknown>>(env, LEGACY_R2_KEYS.series),
      readLegacyR2Doc<Record<string, unknown>>(env, LEGACY_R2_KEYS.media),
      readLegacyR2Doc<Record<string, unknown>>(env, LEGACY_R2_KEYS.settings),
      readLegacyR2Doc<Record<string, unknown>>(env, LEGACY_R2_KEYS.social),
      readLegacyR2Doc<Record<string, unknown>>(env, LEGACY_R2_KEYS.requests),
      readLegacyR2Doc<Record<string, unknown>>(env, LEGACY_R2_KEYS.notifications),
      readLegacyR2Doc<Record<string, unknown>>(env, LEGACY_R2_KEYS.stats),
    ]);

  const usedSources = new Set(
    [
      moviesDoc.source,
      seriesDoc.source,
      mediaDoc.source,
      settingsDoc.source,
      notifDoc.source,
    ].filter(Boolean)
  );
  const source: LoadedR2Catalog['source'] =
    usedSources.size === 0
      ? 'empty'
      : usedSources.size > 1
        ? 'mixed'
        : (Array.from(usedSources)[0] as LoadedR2Catalog['source']);

  const movies = extractMoviesFromDoc(moviesDoc.data);

  const seasons = (Array.isArray(seriesDoc.data?.seasons) ? seriesDoc.data?.seasons : []).filter(
    (s): s is Record<string, unknown> => Boolean(s && typeof s === 'object')
  );
  const episodes = (Array.isArray(seriesDoc.data?.episodes) ? seriesDoc.data?.episodes : []).filter(
    (e): e is Record<string, unknown> => Boolean(e && typeof e === 'object')
  );

  const banners = (Array.isArray(mediaDoc.data?.banners) ? mediaDoc.data?.banners : []).filter(
    (b): b is Record<string, unknown> => Boolean(b && typeof b === 'object')
  );
  const liveTvChannels = (
    Array.isArray(mediaDoc.data?.liveTvChannels) ? mediaDoc.data?.liveTvChannels : []
  ).filter((c): c is Record<string, unknown> => Boolean(c && typeof c === 'object'));
  const mediaItems = (
    Array.isArray(mediaDoc.data?.media)
      ? mediaDoc.data?.media
      : Array.isArray(mediaDoc.data?.items)
        ? mediaDoc.data?.items
        : Array.isArray(mediaDoc.data?.files)
          ? mediaDoc.data?.files
          : []
  ).filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object'));

  const rawSettings = settingsDoc.data;
  const settings =
    rawSettings?.settings && typeof rawSettings.settings === 'object'
      ? (rawSettings.settings as Record<string, unknown>)
      : rawSettings && typeof rawSettings === 'object'
        ? rawSettings
        : null;

  const likes =
    socialDoc.data?.likes && typeof socialDoc.data.likes === 'object'
      ? (socialDoc.data.likes as Record<string, unknown>)
      : {};
  const rawComments =
    socialDoc.data?.comments && typeof socialDoc.data.comments === 'object'
      ? (socialDoc.data.comments as Record<string, unknown>)
      : {};
  const comments: Record<string, Array<Record<string, unknown>>> = {};
  for (const [itemId, list] of Object.entries(rawComments)) {
    if (Array.isArray(list)) {
      comments[itemId] = list.filter((c): c is Record<string, unknown> => Boolean(c && typeof c === 'object'));
    }
  }

  const requests = (
    Array.isArray(requestsDoc.data?.requests) ? requestsDoc.data?.requests : []
  ).filter((r): r is Record<string, unknown> => Boolean(r && typeof r === 'object'));
  const notifications = (
    Array.isArray(notifDoc.data?.notifications)
      ? notifDoc.data?.notifications
      : Array.isArray(notifDoc.data?.items)
        ? notifDoc.data?.items
        : Array.isArray(notifDoc.data)
          ? (notifDoc.data as unknown[])
          : []
  ).filter((n): n is Record<string, unknown> => Boolean(n && typeof n === 'object'));

  const rawTotals =
    statsDoc.data?.totalDownloads && typeof statsDoc.data.totalDownloads === 'object'
      ? (statsDoc.data.totalDownloads as Record<string, unknown>)
      : {};
  const downloadCounts: Record<string, number> = {};
  for (const [id, cnt] of Object.entries(rawTotals)) {
    const n = Number(cnt || 0);
    if (Number.isFinite(n) && n > 0) downloadCounts[id] = n;
  }

  return {
    source,
    movies,
    seasons,
    episodes,
    banners,
    liveTvChannels,
    mediaItems,
    settings,
    likes,
    comments,
    requests,
    notifications,
    downloadCounts,
  };
}

/**
 * Checks whether the Worker should run an automatic full R2 → D1 import on GET /api/catalog.
 * Runs without admin login whenever:
 *   1. D1 is empty (0 movies), OR
 *   2. D1 movie count is LESS than R2 vjemma_db_movies_v1.json count (never skips just because D1 has 3 rows!), OR
 *   3. The full import marker is missing in D1 app_meta.
 */
export async function shouldAutoImportFromR2(
  env: Env,
  d1MovieCount: number,
  r2MovieCount = 0
): Promise<boolean> {
  if (d1MovieCount === 0) return true;
  if (r2MovieCount > d1MovieCount) return true;
  const marker = await env.DB.prepare(
    `SELECT value FROM app_meta WHERE key = 'r2_full_import_v1' LIMIT 1`
  )
    .first<{ value: string }>()
    .catch(() => null);
  return !marker?.value;
}

/**
 * Executes D1 statements per table group in chunks of 25 with row-level fallback on error
 * so a single bad row in one table never blocks movies or any other backup from importing.
 */
async function executeD1GroupResilient(
  env: Env,
  groupName: string,
  stmts: ReturnType<Env['DB']['prepare']>[],
  warnings: string[]
): Promise<number> {
  if (stmts.length === 0) return 0;
  let succeeded = 0;
  let failed = 0;
  let firstError = '';
  for (let i = 0; i < stmts.length; i += 25) {
    const chunk = stmts.slice(i, i + 25);
    try {
      await env.DB.batch(chunk);
      succeeded += chunk.length;
    } catch (batchErr) {
      if (!firstError) firstError = batchErr instanceof Error ? batchErr.message : String(batchErr);
      for (const stmt of chunk) {
        try {
          await stmt.run();
          succeeded++;
        } catch (rowErr) {
          failed++;
          if (!firstError) firstError = rowErr instanceof Error ? rowErr.message : String(rowErr);
        }
      }
    }
  }
  if (failed > 0) {
    warnings.push(`${groupName}: ${failed} row(s) skipped (${firstError.slice(0, 120)})`);
  }
  return succeeded;
}

/**
 * Full (idempotent, non-destructive) import of ALL R2 backups in `vjemma-movies` into D1 + KV:
 *   - vjemma_db_movies_v1.json        → D1 movies + media
 *   - vjemma_db_series_v1.json        → D1 series (season/episode) + media
 *   - vjemma_db_media_v1.json         → D1 banners, live_tv, media
 *   - vjemma_db_notifications_v1.json → D1 notifications
 *   - vjemma_db_payments_v1.json      → D1 orders + payments + payment plans (app_meta & site_settings_v1)
 *   - vjemma_db_integrations_v1.json  → KV integrations_v1 (R2 + IntesaPay + GosentePay)
 *   - vjemma_db_admin_auth_v1.json    → KV admin_auth_v1 + D1 users admin row
 *   - vjemma_db_users_v1.json         → D1 users (non-destructive)
 *   - vjemma_db_settings/social/requests/stats_v1.json → KV/D1
 */
export async function importLegacyR2CatalogIntoD1(env: Env): Promise<ImportR2Result> {
  const warnings: string[] = [];

  const [catalog, paymentsDoc, integrationsDoc, adminAuthDoc, usersDoc] = await Promise.all([
    loadFullCatalogFromR2(env),
    readPrivateLegacyR2Doc<Record<string, unknown>>(
      env,
      LEGACY_R2_KEYS.payments,
      'vjemma_db_payments_v1.json',
      warnings
    ),
    readPrivateLegacyR2Doc<Record<string, unknown>>(
      env,
      LEGACY_R2_KEYS.integrations,
      'vjemma_db_integrations_v1.json',
      warnings
    ),
    readPrivateLegacyR2Doc<Record<string, unknown>>(
      env,
      LEGACY_R2_KEYS.adminAuth,
      'vjemma_db_admin_auth_v1.json',
      warnings
    ),
    readPrivateLegacyR2Doc<Record<string, unknown>>(
      env,
      LEGACY_R2_KEYS.users,
      'vjemma_db_users_v1.json',
      warnings
    ),
  ]);

  const movieStmts: ReturnType<Env['DB']['prepare']>[] = [];
  const seriesStmts: ReturnType<Env['DB']['prepare']>[] = [];
  const bannerStmts: ReturnType<Env['DB']['prepare']>[] = [];
  const liveTvStmts: ReturnType<Env['DB']['prepare']>[] = [];
  const mediaStmts: ReturnType<Env['DB']['prepare']>[] = [];
  const socialStmts: ReturnType<Env['DB']['prepare']>[] = [];
  const requestStmts: ReturnType<Env['DB']['prepare']>[] = [];
  const notifStmts: ReturnType<Env['DB']['prepare']>[] = [];
  const statsStmts: ReturnType<Env['DB']['prepare']>[] = [];
  const orderStmts: ReturnType<Env['DB']['prepare']>[] = [];
  const paymentStmts: ReturnType<Env['DB']['prepare']>[] = [];
  const userStmts: ReturnType<Env['DB']['prepare']>[] = [];
  const metaStmts: ReturnType<Env['DB']['prepare']>[] = [];

  // 1. Movies
  catalog.movies.forEach((m, i) => {
    const id = String(m.id || '').trim();
    if (!id) return;
    movieStmts.push(
      env.DB.prepare(
        `INSERT INTO movies (id, category, genre, data, sort_order, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, datetime('now'), datetime('now'))
         ON CONFLICT(id) DO UPDATE SET
           category = excluded.category,
           genre = excluded.genre,
           data = excluded.data,
           sort_order = excluded.sort_order,
           updated_at = datetime('now')`
      ).bind(id, String(m.category || ''), String(m.genre || ''), JSON.stringify(m), i)
    );
  });

  // 2. Series (seasons + episodes)
  catalog.seasons.forEach((s, i) => {
    const id = String(s.id || `season_${i}`).trim();
    if (!id) return;
    seriesStmts.push(
      env.DB.prepare(
        `INSERT OR REPLACE INTO series (id, kind, parent_id, data, sort_order, updated_at)
         VALUES (?, 'season', '', ?, ?, datetime('now'))`
      ).bind(id, JSON.stringify(s), i)
    );
  });
  catalog.episodes.forEach((ep, i) => {
    const id = String(ep.id || `ep_${i}`).trim();
    if (!id) return;
    seriesStmts.push(
      env.DB.prepare(
        `INSERT OR REPLACE INTO series (id, kind, parent_id, data, sort_order, updated_at)
         VALUES (?, 'episode', ?, ?, ?, datetime('now'))`
      ).bind(id, String(ep.seasonId || ''), JSON.stringify(ep), i)
    );
  });

  // 3. Banners, Live TV, and Media table
  catalog.banners.forEach((b, i) => {
    const id = String(b.id || `ban_${i}`).trim();
    bannerStmts.push(
      env.DB.prepare(
        `INSERT OR REPLACE INTO banners (id, data, sort_order, updated_at)
         VALUES (?, ?, ?, datetime('now'))`
      ).bind(id, JSON.stringify(b), i)
    );
  });
  catalog.liveTvChannels.forEach((c, i) => {
    const id = String(c.id || `tv_${i}`).trim();
    liveTvStmts.push(
      env.DB.prepare(
        `INSERT OR REPLACE INTO live_tv (id, data, sort_order, updated_at)
         VALUES (?, ?, ?, datetime('now'))`
      ).bind(id, JSON.stringify(c), i)
    );
  });

  const seenMedia = new Set<string>();
  let mediaCount = 0;
  const addMediaRow = (
    urlStr: string,
    folder: string,
    titleHint: string,
    explicitKey?: string,
    contentType?: string,
    size = 0
  ) => {
    const clean = urlStr.trim();
    if (!clean || !/^https?:\/\//i.test(clean) || seenMedia.has(clean)) return;
    seenMedia.add(clean);
    const fileName = decodeURIComponent(clean.split('?')[0].split('/').pop() || titleHint || folder);
    const mediaKey = (explicitKey && explicitKey.trim()) || `r2_import/${folder}/${fileName}`.slice(0, 220);
    mediaStmts.push(
      env.DB.prepare(
        `INSERT OR IGNORE INTO media (key, folder, file_name, content_type, size, public_url, uploaded_by)
         VALUES (?, ?, ?, ?, ?, ?, 'r2-import')`
      ).bind(
        mediaKey,
        folder,
        fileName.slice(0, 140),
        contentType || (folder === 'posters' || folder === 'banners' ? 'image/webp' : 'video/mp4'),
        Number.isFinite(size) && size > 0 ? Math.round(size) : 0,
        clean
      )
    );
    mediaCount++;
  };
  for (const m of catalog.movies) {
    addMediaRow(String(m.poster || m.posterUrl || ''), 'posters', String(m.title || 'poster'));
    addMediaRow(String(m.video || m.videoUrl || ''), 'movies', String(m.title || 'movie'));
  }
  for (const ep of catalog.episodes) {
    addMediaRow(String(ep.video || ep.videoUrl || ''), 'episodes', String(ep.title || 'episode'));
  }
  for (const b of catalog.banners) {
    addMediaRow(String(b.image || b.imageUrl || ''), 'banners', String(b.title || 'banner'));
  }
  for (const item of catalog.mediaItems) {
    const u = String(item.publicUrl || item.url || '').trim();
    const folder = String(item.folder || 'media').trim() || 'media';
    addMediaRow(
      u,
      folder,
      String(item.fileName || item.name || item.title || folder),
      String(item.key || ''),
      String(item.contentType || item.type || ''),
      Number(item.size || 0)
    );
  }

  // 4. Likes, comments, requests, notifications, download stats
  for (const [id, val] of Object.entries(catalog.likes)) {
    socialStmts.push(
      env.DB.prepare(
        `INSERT OR REPLACE INTO social_likes (item_id, data, updated_at) VALUES (?, ?, datetime('now'))`
      ).bind(id, JSON.stringify(val))
    );
  }
  let commentCount = 0;
  for (const [itemId, list] of Object.entries(catalog.comments)) {
    for (const c of list) {
      const cid = String(c.id || `cmt_${itemId}_${commentCount}`);
      socialStmts.push(
        env.DB.prepare(
          `INSERT OR REPLACE INTO comments (id, item_id, user_id, data) VALUES (?, ?, '', ?)`
        ).bind(cid, itemId, JSON.stringify(c))
      );
      commentCount++;
    }
  }
  for (const r of catalog.requests) {
    const id = String(r.id || '').trim();
    if (!id) continue;
    requestStmts.push(
      env.DB.prepare(
        `INSERT OR REPLACE INTO movie_requests (id, data, updated_at) VALUES (?, ?, datetime('now'))`
      ).bind(id, JSON.stringify(r))
    );
  }
  for (const n of catalog.notifications) {
    const id = String(n.id || '').trim();
    if (!id) continue;
    notifStmts.push(
      env.DB.prepare(`INSERT OR REPLACE INTO notifications (id, data) VALUES (?, ?)`).bind(
        id,
        JSON.stringify(n)
      )
    );
  }
  for (const [itemId, count] of Object.entries(catalog.downloadCounts)) {
    statsStmts.push(
      env.DB.prepare(
        `INSERT OR REPLACE INTO download_stats (item_id, count, updated_at) VALUES (?, ?, datetime('now'))`
      ).bind(itemId, count)
    );
  }

  // 5. Payments backup (vjemma_db_payments_v1.json) → orders + payments + payment plans
  let ordersCount = 0;
  let paymentsCount = 0;
  let importedPlans: unknown = null;
  if (paymentsDoc.data && typeof paymentsDoc.data === 'object') {
    const pData = paymentsDoc.data;
    const rawRows = Array.isArray(pData.rows)
      ? (pData.rows as unknown[])
      : Array.isArray(pData.orders)
        ? (pData.orders as unknown[])
        : Array.isArray(pData.payments)
          ? (pData.payments as unknown[])
          : Array.isArray(pData)
            ? (pData as unknown[])
            : [];

    for (let i = 0; i < rawRows.length; i++) {
      const row = rawRows[i];
      if (!row || typeof row !== 'object') continue;
      const r = row as Record<string, unknown>;
      const id = String(r.id || `r2_ord_${i}`).trim();
      if (!id) continue;
      const plan = String(r.plan || 'Subscription').trim();
      const days = Math.max(1, Number(r.days || inferDaysSimple(plan)));
      const rawStatus = String(r.status || 'pending').toLowerCase();
      const status =
        rawStatus === 'approved' || rawStatus === 'completed' || rawStatus === 'paid'
          ? 'approved'
          : rawStatus === 'blocked' || rawStatus === 'failed' || rawStatus === 'rejected'
            ? 'blocked'
            : 'pending';
      const method = String(r.method || r.payment_method || 'momo_pay').trim();
      const provider = String(
        r.provider ||
          (r.instaPayRef || r.instapay_ref || method.includes('inta') || method.includes('intesa')
            ? 'intesapay'
            : r.gosentePayRef || method.includes('gosente')
              ? 'gosentepay'
              : 'legacy-r2')
      ).trim();
      const providerRef = String(
        r.provider_ref || r.instaPayRef || r.gosentePayRef || r.ref || id
      ).trim();
      const amount = Number(r.amount || 0);
      const clientPhone = normalizeUgandaPhoneSimple(String(r.client_phone ?? r.phone ?? ''));
      const clientName = String(r.client_name ?? r.name ?? '').trim() || null;
      const email = String(r.email || '').trim().toLowerCase();
      const expiry = Number(r.expiry || 0);
      const createdAtRaw = r.created_at ?? r.createdAt;
      const createdAtIso =
        typeof createdAtRaw === 'number' && Number.isFinite(createdAtRaw)
          ? new Date(createdAtRaw > 1e12 ? createdAtRaw : createdAtRaw * 1000).toISOString()
          : typeof createdAtRaw === 'string' && createdAtRaw.trim()
            ? createdAtRaw.trim()
            : new Date().toISOString();

      orderStmts.push(
        env.DB.prepare(
          `INSERT OR IGNORE INTO orders
             (id, user_id, client_name, client_phone, email, plan, amount, days, method, provider, provider_ref, status, expiry, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))`
        ).bind(
          id,
          String(r.user_id || r.userId || ''),
          clientName,
          clientPhone || String(r.client_phone ?? r.phone ?? '').trim(),
          email,
          plan,
          Number.isFinite(amount) ? amount : 0,
          days,
          method,
          provider,
          providerRef,
          status,
          Number.isFinite(expiry) ? expiry : 0,
          createdAtIso
        )
      );
      ordersCount++;

      if (status === 'approved' || status === 'blocked') {
        paymentStmts.push(
          env.DB.prepare(
            `INSERT OR IGNORE INTO payments
               (id, order_id, provider, external_ref, merchant_ref, amount, currency, status, raw_event, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))`
          ).bind(
            `pay_${id}`,
            id,
            provider,
            providerRef,
            String(r.ref || id),
            Number.isFinite(amount) ? amount : 0,
            String(r.currency || 'UGX'),
            status === 'approved' ? 'completed' : 'failed',
            JSON.stringify({ source: 'r2-import', ref: r.ref || id, method }),
            createdAtIso
          )
        );
        paymentsCount++;
      }
    }

    // Preserve any payment plans defined inside vjemma_db_payments_v1.json
    if (Array.isArray(pData.plans) && pData.plans.length > 0) {
      importedPlans = pData.plans;
    } else if (Array.isArray(pData.paymentPlans) && pData.paymentPlans.length > 0) {
      importedPlans = pData.paymentPlans;
    } else if (pData.plans && typeof pData.plans === 'object') {
      importedPlans = pData.plans;
    }
  }

  // Fallback: payment plans stored inside vjemma_db_settings_v1.json
  if (!importedPlans && catalog.settings) {
    if (Array.isArray(catalog.settings.paymentPlans) && catalog.settings.paymentPlans.length > 0) {
      importedPlans = catalog.settings.paymentPlans;
    } else if (Array.isArray(catalog.settings.plans) && catalog.settings.plans.length > 0) {
      importedPlans = catalog.settings.plans;
    }
  }

  const paymentPlansCount = Array.isArray(importedPlans)
    ? importedPlans.length
    : importedPlans && typeof importedPlans === 'object'
      ? Object.keys(importedPlans as Record<string, unknown>).length
      : 0;

  if (importedPlans) {
    metaStmts.push(
      env.DB.prepare(
        `INSERT OR REPLACE INTO app_meta (key, value, updated_at) VALUES ('payment_plans_v1', ?, datetime('now'))`
      ).bind(JSON.stringify(importedPlans))
    );
  }

  // 6. Bonus: Users backup (vjemma_db_users_v1.json) → D1 users (non-destructive)
  let usersCount = 0;
  let adminFromUsersHash = '';
  let adminFromUsersEmail = '';
  let adminFromUsersPhone = '';
  if (usersDoc.data && typeof usersDoc.data === 'object') {
    const rawUsers = Array.isArray(usersDoc.data.users) ? (usersDoc.data.users as unknown[]) : [];
    for (let i = 0; i < rawUsers.length; i++) {
      const u = rawUsers[i];
      if (!u || typeof u !== 'object') continue;
      const r = u as Record<string, unknown>;
      const id = String(r.id || `r2_usr_${i}`).trim();
      const role = String(r.role || 'customer').toLowerCase() === 'admin' ? 'admin' : 'customer';
      const email = String(r.email || '').trim().toLowerCase();
      const phone = normalizeUgandaPhoneSimple(String(r.phone || ''));
      const pwHash = String(r.passwordHash || r.password_hash || '').trim();
      if (role === 'admin') {
        if (pwHash && !adminFromUsersHash) adminFromUsersHash = pwHash;
        if (email && !adminFromUsersEmail) adminFromUsersEmail = email;
        if (phone && !adminFromUsersPhone) adminFromUsersPhone = phone;
      }
      userStmts.push(
        env.DB.prepare(
          `INSERT OR IGNORE INTO users
             (id, role, name, email, phone, password_hash, status, subscribed, plan, expiry, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))`
        ).bind(
          id,
          role,
          String(r.name || (role === 'admin' ? 'VJ Emma Admin' : 'Member')).trim(),
          email,
          phone || String(r.phone || '').trim(),
          pwHash,
          String(r.status || 'approved'),
          r.subscribed || role === 'admin' ? 1 : 0,
          r.plan ? String(r.plan) : null,
          Number(r.expiry || 0) || 0,
          typeof r.createdAt === 'string' && r.createdAt.trim() ? r.createdAt : new Date().toISOString()
        )
      );
      usersCount++;
    }
  }

  // Execute per table group so one bad row never blocks movies or any other backup
  const moviesWritten = await executeD1GroupResilient(env, 'movies', movieStmts, warnings);
  await executeD1GroupResilient(env, 'series', seriesStmts, warnings);
  await executeD1GroupResilient(env, 'banners', bannerStmts, warnings);
  await executeD1GroupResilient(env, 'live_tv', liveTvStmts, warnings);
  await executeD1GroupResilient(env, 'media', mediaStmts, warnings);
  await executeD1GroupResilient(env, 'social', socialStmts, warnings);
  await executeD1GroupResilient(env, 'movie_requests', requestStmts, warnings);
  await executeD1GroupResilient(env, 'notifications', notifStmts, warnings);
  await executeD1GroupResilient(env, 'download_stats', statsStmts, warnings);
  await executeD1GroupResilient(env, 'orders', orderStmts, warnings);
  await executeD1GroupResilient(env, 'payments', paymentStmts, warnings);
  await executeD1GroupResilient(env, 'users', userStmts, warnings);
  await executeD1GroupResilient(env, 'app_meta', metaStmts, warnings);

  // Merge site_settings_v1 + paymentPlans into KV (never overwrite newer KV keys)
  let settingsSaved = false;
  if (
    (catalog.settings && Object.keys(catalog.settings).length > 0) ||
    importedPlans !== null
  ) {
    const existingRaw = await env.SETTINGS_KV.get('site_settings_v1');
    let existing: Record<string, unknown> = {};
    try {
      existing = existingRaw ? (JSON.parse(existingRaw) as Record<string, unknown>) : {};
    } catch {
      existing = {};
    }
    const mergedSettings: Record<string, unknown> = {
      ...(catalog.settings || {}),
      ...existing,
    };
    if (importedPlans && !existing.paymentPlans) {
      mergedSettings.paymentPlans = importedPlans;
    }
    await env.SETTINGS_KV.put('site_settings_v1', JSON.stringify(mergedSettings));
    settingsSaved = true;
  }

  // 7. Integrations backup (vjemma_db_integrations_v1.json) → KV integrations_v1 (non-destructive)
  let integrationsImported = false;
  if (integrationsDoc.data && typeof integrationsDoc.data === 'object') {
    let parsedInt: Record<string, unknown> | null = null;
    const rawInt = integrationsDoc.data;

    if (isEncryptedR2Envelope(rawInt)) {
      const secrets = getLegacySecretCandidates(env);
      for (const s of secrets) {
        const dec = await decryptLegacyAesGcmEnvelope<Record<string, unknown>>(
          rawInt,
          utf8Bytes(s),
          'vjemma-int:'
        );
        if (dec && typeof dec === 'object') {
          parsedInt = dec;
          break;
        }
      }
      // Fallback: check legacy session_key_v1.json if present
      if (!parsedInt) {
        const skRes = await readPrivateLegacyR2Doc<{ secret?: string }>(
          env,
          LEGACY_R2_KEYS.sessionKey,
          'vjemma_db_session_key_v1.json',
          warnings
        );
        const hexSecret = String(skRes.data?.secret || '').trim();
        const hexBytes = /^[0-9a-f]{64}$/i.test(hexSecret) ? fromHex(hexSecret) : null;
        if (hexBytes) {
          parsedInt = await decryptLegacyAesGcmEnvelope<Record<string, unknown>>(
            rawInt,
            hexBytes,
            'vjemma-int:'
          );
        }
      }
      if (!parsedInt) {
        warnings.push(
          'vjemma_db_integrations_v1.json is encrypted; set ADMIN_SESSION_SECRET / R2_STORE_SECRET matching your old server to import IntesaPay/GosentePay keys.'
        );
      }
    } else if (
      'r2' in rawInt ||
      'instapay' in rawInt ||
      'intesapay' in rawInt ||
      'gosentepay' in rawInt
    ) {
      parsedInt = rawInt;
    }

    if (parsedInt) {
      const kvSecret = getKvEncryptionSecret(env);
      const existingRaw = await env.SETTINGS_KV.get('integrations_v1');
      const existingKv = (await decryptJsonFromKv<Record<string, unknown>>(existingRaw, kvSecret)) || {};
      const exR2 = (existingKv.r2 && typeof existingKv.r2 === 'object' ? existingKv.r2 : {}) as Record<string, unknown>;
      const exIp = (existingKv.instapay && typeof existingKv.instapay === 'object' ? existingKv.instapay : {}) as Record<string, unknown>;
      const exGs = (existingKv.gosentepay && typeof existingKv.gosentepay === 'object' ? existingKv.gosentepay : {}) as Record<string, unknown>;

      const inR2 = (parsedInt.r2 && typeof parsedInt.r2 === 'object' ? parsedInt.r2 : {}) as Record<string, unknown>;
      const inIpRaw = parsedInt.instapay ?? parsedInt.intesapay;
      const inIp = (inIpRaw && typeof inIpRaw === 'object' ? inIpRaw : {}) as Record<string, unknown>;
      const inGs = (parsedInt.gosentepay && typeof parsedInt.gosentepay === 'object' ? parsedInt.gosentepay : {}) as Record<string, unknown>;

      const mergedIntegrations = {
        r2: {
          publicUrl: String(exR2.publicUrl || inR2.publicUrl || env.R2_PUBLIC_URL || '').trim().replace(/\/+$/, ''),
          bucketName: DEFAULT_R2_BUCKET_NAME,
        },
        instapay: {
          apiKey: String(exIp.apiKey || inIp.apiKey || '').trim(),
          externalMerchantId: String(exIp.externalMerchantId || inIp.externalMerchantId || '').trim(),
          signingKey: String(exIp.signingKey || inIp.signingKey || '').trim(),
          callbackUrl: String(exIp.callbackUrl || inIp.callbackUrl || '').trim(),
          baseUrl: String(exIp.baseUrl || inIp.baseUrl || '').trim(),
          mode: String(exIp.mode || inIp.mode || 'test').toLowerCase() === 'live' ? 'live' : 'test',
        },
        gosentepay: {
          apiKey: String(exGs.apiKey || inGs.apiKey || '').trim(),
          secretKey: String(exGs.secretKey || inGs.secretKey || '').trim(),
          callbackUrl: String(exGs.callbackUrl || inGs.callbackUrl || '').trim(),
          baseUrl: String(exGs.baseUrl || inGs.baseUrl || '').trim(),
          mode: String(exGs.mode || inGs.mode || 'test').toLowerCase() === 'live' ? 'live' : 'test',
        },
        updatedAt: new Date().toISOString(),
      };

      const encoded = await encryptJsonForKv(mergedIntegrations, kvSecret);
      await env.SETTINGS_KV.put('integrations_v1', encoded);
      await env.DB.prepare(
        `INSERT OR REPLACE INTO app_meta (key, value, updated_at) VALUES ('integrations_status_v1', ?, datetime('now'))`
      )
        .bind(
          JSON.stringify({
            bucketName: DEFAULT_R2_BUCKET_NAME,
            hasIntesaPay: Boolean(mergedIntegrations.instapay.apiKey),
            hasGosentePay: Boolean(
              mergedIntegrations.gosentepay.apiKey && mergedIntegrations.gosentepay.secretKey
            ),
            hasR2PublicUrl: Boolean(mergedIntegrations.r2.publicUrl),
            importedAt: Date.now(),
          })
        )
        .run();
      integrationsImported = true;
    }
  }

  // 8. Admin Auth backup (vjemma_db_admin_auth_v1.json) → KV admin_auth_v1 (only if not yet configured!)
  let adminAuthImported = false;
  const candidateAdminHash = String(
    adminAuthDoc.data?.hash || adminAuthDoc.data?.passwordHash || adminFromUsersHash || ''
  ).trim();
  const candidateAdminEmail = String(
    adminAuthDoc.data?.email || adminFromUsersEmail || env.ADMIN_EMAIL || 'piwantonny@gmail.com'
  )
    .trim()
    .toLowerCase();

  if (candidateAdminHash) {
    // Store non-destructive admin row in D1 users table
    await env.DB.prepare(
      `INSERT OR IGNORE INTO users
         (id, role, name, email, phone, password_hash, status, subscribed, plan, expiry, updated_at)
       VALUES ('admin_primary', 'admin', 'VJ Emma Admin', ?, ?, ?, 'approved', 1, 'Admin', 0, datetime('now'))`
    )
      .bind(
        candidateAdminEmail,
        adminFromUsersPhone || String(env.ADMIN_PHONE || '+256776043203').trim(),
        candidateAdminHash
      )
      .run();

    // Only write KV admin_auth_v1 if no password is already set (and ADMIN_PASSWORD env isn't overriding)
    const existingAuthRaw = await env.SETTINGS_KV.get('admin_auth_v1');
    let existingHash = '';
    try {
      const parsed = existingAuthRaw ? (JSON.parse(existingAuthRaw) as Record<string, unknown>) : {};
      existingHash = String(parsed.passwordHash || parsed.hash || '').trim();
    } catch {
      existingHash = '';
    }
    if (!existingHash && !(env.ADMIN_PASSWORD || '').trim()) {
      await env.SETTINGS_KV.put(
        'admin_auth_v1',
        JSON.stringify({
          passwordHash: candidateAdminHash,
          email: candidateAdminEmail,
          importedFromR2: true,
          updatedAt: Date.now(),
        })
      );
      adminAuthImported = true;
    }
  }

  // Record import completion marker in D1 app_meta + KV
  const importedAt = Date.now();
  const hasAnyCatalogData =
    catalog.movies.length > 0 ||
    catalog.seasons.length > 0 ||
    catalog.banners.length > 0 ||
    catalog.notifications.length > 0 ||
    ordersCount > 0 ||
    integrationsImported ||
    adminAuthImported;

  if (hasAnyCatalogData && moviesWritten >= catalog.movies.length) {
    await env.DB.batch([
      env.DB.prepare(
        `INSERT OR REPLACE INTO app_meta (key, value, updated_at) VALUES ('catalog_updated_at', ?, datetime('now'))`
      ).bind(String(importedAt)),
      env.DB.prepare(
        `INSERT OR REPLACE INTO app_meta (key, value, updated_at) VALUES ('r2_catalog_imported_at', ?, datetime('now'))`
      ).bind(String(importedAt)),
      env.DB.prepare(
        `INSERT OR REPLACE INTO app_meta (key, value, updated_at) VALUES ('r2_full_import_v1', ?, datetime('now'))`
      ).bind(
        JSON.stringify({
          at: importedAt,
          bucket: DEFAULT_R2_BUCKET_NAME,
          source: catalog.source,
          movies: moviesWritten,
          r2Movies: catalog.movies.length,
          seasons: catalog.seasons.length,
          episodes: catalog.episodes.length,
          banners: catalog.banners.length,
          media: mediaCount,
          notifications: catalog.notifications.length,
          orders: ordersCount,
          paymentPlans: paymentPlansCount,
          integrationsImported,
          adminAuthImported,
        })
      ),
    ]);
    await env.SETTINGS_KV.put(
      'r2_catalog_imported_v1',
      JSON.stringify({
        at: importedAt,
        bucket: DEFAULT_R2_BUCKET_NAME,
        movies: moviesWritten,
        source: catalog.source,
      })
    );
  }

  return {
    ok: hasAnyCatalogData,
    bucket: DEFAULT_R2_BUCKET_NAME,
    source: catalog.source,
    imported: {
      movies: moviesWritten,
      seasons: catalog.seasons.length,
      episodes: catalog.episodes.length,
      banners: catalog.banners.length,
      liveTvChannels: catalog.liveTvChannels.length,
      media: mediaCount,
      likes: Object.keys(catalog.likes).length,
      comments: commentCount,
      requests: catalog.requests.length,
      notifications: catalog.notifications.length,
      downloadCounts: Object.keys(catalog.downloadCounts).length,
      orders: ordersCount,
      payments: paymentsCount,
      paymentPlans: paymentPlansCount,
      users: usersCount,
      settingsSaved,
      integrationsImported,
      adminAuthImported,
    },
    warnings,
  };
}
