import type { Env } from './env';

export const LEGACY_R2_KEYS = {
  movies: 'vjemma_db_movies_v1.json',
  series: 'vjemma_db_series_v1.json',
  settings: 'vjemma_db_settings_v1.json',
  media: 'vjemma_db_media_v1.json',
  social: 'vjemma_db_social_v1.json',
  requests: 'vjemma_db_requests_v1.json',
  notifications: 'vjemma_db_notifications_v1.json',
  stats: 'vjemma_db_stats_v1.json',
} as const;

const DEFAULT_LEGACY_R2_WORKER_URL = 'https://vjemma-upload.piwantonny.workers.dev';

export interface LoadedR2Catalog {
  source: 'legacy-r2-binding' | 'media-bucket' | 'r2-worker-http' | 'mixed' | 'empty';
  movies: Array<Record<string, unknown>>;
  seasons: Array<Record<string, unknown>>;
  episodes: Array<Record<string, unknown>>;
  banners: Array<Record<string, unknown>>;
  liveTvChannels: Array<Record<string, unknown>>;
  settings: Record<string, unknown> | null;
  likes: Record<string, unknown>;
  comments: Record<string, Array<Record<string, unknown>>>;
  requests: Array<Record<string, unknown>>;
  notifications: Array<Record<string, unknown>>;
  downloadCounts: Record<string, number>;
}

export interface ImportR2Result {
  ok: boolean;
  source: string;
  imported: {
    movies: number;
    seasons: number;
    episodes: number;
    banners: number;
    liveTvChannels: number;
    likes: number;
    comments: number;
    requests: number;
    notifications: number;
    downloadCounts: number;
    settingsSaved: boolean;
  };
}

function getLegacyWorkerBase(env: Env): string {
  return (env.LEGACY_R2_WORKER_URL || DEFAULT_LEGACY_R2_WORKER_URL)
    .trim()
    .replace(/\/upload\/?$/i, '')
    .replace(/\/+$/, '');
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
): Promise<{ data: T | null; source: 'legacy-r2-binding' | 'media-bucket' | 'r2-worker-http' | null }> {
  const fromLegacy = await readJsonFromBucket(env.LEGACY_R2_BUCKET, key);
  if (fromLegacy && typeof fromLegacy === 'object') {
    return { data: fromLegacy as T, source: 'legacy-r2-binding' };
  }

  const fromMedia = await readJsonFromBucket(env.MEDIA_BUCKET, key);
  if (fromMedia && typeof fromMedia === 'object') {
    return { data: fromMedia as T, source: 'media-bucket' };
  }

  const fromHttp = await readJsonFromWorkerHttp(env, key);
  if (fromHttp && typeof fromHttp === 'object') {
    return { data: fromHttp as T, source: 'r2-worker-http' };
  }

  return { data: null, source: null };
}

/**
 * Loads the complete real catalog from the R2 JSON files in `vjemma-movies`
 * (NO sample/mock data).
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
    [moviesDoc.source, seriesDoc.source, mediaDoc.source, settingsDoc.source].filter(Boolean)
  );
  const source: LoadedR2Catalog['source'] =
    usedSources.size === 0
      ? 'empty'
      : usedSources.size > 1
        ? 'mixed'
        : (Array.from(usedSources)[0] as LoadedR2Catalog['source']);

  const rawMovies = Array.isArray(moviesDoc.data?.items)
    ? (moviesDoc.data?.items as unknown[])
    : Array.isArray(moviesDoc.data?.movies)
      ? (moviesDoc.data?.movies as unknown[])
      : [];
  const deletedMovieIds = new Set(
    Array.isArray(moviesDoc.data?.deletedIds)
      ? (moviesDoc.data?.deletedIds as unknown[]).map((x) => String(x || '').trim()).filter(Boolean)
      : []
  );

  const movies = rawMovies
    .map((m, i) => normalizeMovieFromR2(m, i))
    .filter((m): m is Record<string, unknown> => Boolean(m && !deletedMovieIds.has(String(m.id))))
    .sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0));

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
    Array.isArray(notifDoc.data?.notifications) ? notifDoc.data?.notifications : []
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
    settings,
    likes,
    comments,
    requests,
    notifications,
    downloadCounts,
  };
}

/**
 * One-time (or repeatable safe upsert) import from the R2 JSON files into D1 + KV.
 * Preserves every existing field and never inserts sample/mock data.
 */
export async function importLegacyR2CatalogIntoD1(env: Env): Promise<ImportR2Result> {
  const catalog = await loadFullCatalogFromR2(env);
  const stmts: ReturnType<Env['DB']['prepare']>[] = [];

  // Import movies (ordered newest first)
  catalog.movies.forEach((m, i) => {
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
           sort_order = excluded.sort_order,
           updated_at = datetime('now')`
      ).bind(id, String(m.category || ''), String(m.genre || ''), JSON.stringify(m), i)
    );
  });

  // Import seasons
  catalog.seasons.forEach((s, i) => {
    const id = String(s.id || `season_${i}`).trim();
    if (!id) return;
    stmts.push(
      env.DB.prepare(
        `INSERT OR REPLACE INTO series (id, kind, parent_id, data, sort_order, updated_at)
         VALUES (?, 'season', '', ?, ?, datetime('now'))`
      ).bind(id, JSON.stringify(s), i)
    );
  });

  // Import episodes
  catalog.episodes.forEach((ep, i) => {
    const id = String(ep.id || `ep_${i}`).trim();
    if (!id) return;
    stmts.push(
      env.DB.prepare(
        `INSERT OR REPLACE INTO series (id, kind, parent_id, data, sort_order, updated_at)
         VALUES (?, 'episode', ?, ?, ?, datetime('now'))`
      ).bind(id, String(ep.seasonId || ''), JSON.stringify(ep), i)
    );
  });

  // Import banners + live TV
  catalog.banners.forEach((b, i) => {
    const id = String(b.id || `ban_${i}`).trim();
    stmts.push(
      env.DB.prepare(
        `INSERT OR REPLACE INTO banners (id, data, sort_order, updated_at)
         VALUES (?, ?, ?, datetime('now'))`
      ).bind(id, JSON.stringify(b), i)
    );
  });
  catalog.liveTvChannels.forEach((c, i) => {
    const id = String(c.id || `tv_${i}`).trim();
    stmts.push(
      env.DB.prepare(
        `INSERT OR REPLACE INTO live_tv (id, data, sort_order, updated_at)
         VALUES (?, ?, ?, datetime('now'))`
      ).bind(id, JSON.stringify(c), i)
    );
  });

  // Index R2 poster/video URLs into media table for quick admin lookup
  const seenMedia = new Set<string>();
  const addMediaRow = (urlStr: string, folder: string, titleHint: string) => {
    const clean = urlStr.trim();
    if (!clean || !/^https?:\/\//i.test(clean) || seenMedia.has(clean)) return;
    seenMedia.add(clean);
    const fileName = decodeURIComponent(clean.split('?')[0].split('/').pop() || titleHint || folder);
    stmts.push(
      env.DB.prepare(
        `INSERT OR IGNORE INTO media (key, folder, file_name, content_type, size, public_url, uploaded_by)
         VALUES (?, ?, ?, ?, 0, ?, 'r2-import')`
      ).bind(
        `r2_import/${folder}/${fileName}`.slice(0, 220),
        folder,
        fileName.slice(0, 140),
        folder === 'posters' || folder === 'banners' ? 'image/webp' : 'video/mp4',
        clean
      )
    );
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

  // Import likes, comments, requests, notifications, download stats
  for (const [id, val] of Object.entries(catalog.likes)) {
    stmts.push(
      env.DB.prepare(
        `INSERT OR REPLACE INTO social_likes (item_id, data, updated_at) VALUES (?, ?, datetime('now'))`
      ).bind(id, JSON.stringify(val))
    );
  }
  let commentCount = 0;
  for (const [itemId, list] of Object.entries(catalog.comments)) {
    for (const c of list) {
      const cid = String(c.id || `cmt_${itemId}_${commentCount}`);
      stmts.push(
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
    stmts.push(
      env.DB.prepare(
        `INSERT OR REPLACE INTO movie_requests (id, data, updated_at) VALUES (?, ?, datetime('now'))`
      ).bind(id, JSON.stringify(r))
    );
  }
  for (const n of catalog.notifications) {
    const id = String(n.id || '').trim();
    if (!id) continue;
    stmts.push(
      env.DB.prepare(
        `INSERT OR REPLACE INTO notifications (id, data) VALUES (?, ?)`
      ).bind(id, JSON.stringify(n))
    );
  }
  for (const [itemId, count] of Object.entries(catalog.downloadCounts)) {
    stmts.push(
      env.DB.prepare(
        `INSERT OR REPLACE INTO download_stats (item_id, count, updated_at) VALUES (?, ?, datetime('now'))`
      ).bind(itemId, count)
    );
  }

  // Batch execute safely in chunks of 40 statements
  for (let i = 0; i < stmts.length; i += 40) {
    await env.DB.batch(stmts.slice(i, i + 40));
  }

  let settingsSaved = false;
  if (catalog.settings && Object.keys(catalog.settings).length > 0) {
    const existingRaw = await env.SETTINGS_KV.get('site_settings_v1');
    let existing: Record<string, unknown> = {};
    try {
      existing = existingRaw ? (JSON.parse(existingRaw) as Record<string, unknown>) : {};
    } catch {
      existing = {};
    }
    await env.SETTINGS_KV.put('site_settings_v1', JSON.stringify({ ...catalog.settings, ...existing }));
    settingsSaved = true;
  }

  // Bump version + record import completion marker
  const importedAt = Date.now();
  await env.DB.batch([
    env.DB.prepare(
      `INSERT OR REPLACE INTO app_meta (key, value, updated_at) VALUES ('catalog_updated_at', ?, datetime('now'))`
    ).bind(String(importedAt)),
    env.DB.prepare(
      `INSERT OR REPLACE INTO app_meta (key, value, updated_at) VALUES ('r2_catalog_imported_at', ?, datetime('now'))`
    ).bind(String(importedAt)),
  ]);
  await env.SETTINGS_KV.put(
    'r2_catalog_imported_v1',
    JSON.stringify({ at: importedAt, movies: catalog.movies.length, source: catalog.source })
  );

  return {
    ok: catalog.movies.length > 0 || catalog.seasons.length > 0 || catalog.banners.length > 0,
    source: catalog.source,
    imported: {
      movies: catalog.movies.length,
      seasons: catalog.seasons.length,
      episodes: catalog.episodes.length,
      banners: catalog.banners.length,
      liveTvChannels: catalog.liveTvChannels.length,
      likes: Object.keys(catalog.likes).length,
      comments: commentCount,
      requests: catalog.requests.length,
      notifications: catalog.notifications.length,
      downloadCounts: Object.keys(catalog.downloadCounts).length,
      settingsSaved,
    },
  };
}
