import { R2_UPLOAD_WORKER_URL } from './r2Upload';
import {
  DEFAULT_CATEGORIES_LIST,
  DEFAULT_CATEGORY_LINE,
  DEFAULT_GENRES_LIST,
  DEFAULT_GENRE_LINE,
  mergeTagLines,
  normalizeSocialUrl,
  parseCategoryLine,
  parseGenreLine,
  parseMovieGenres,
  sanitizeAssetUrl,
} from './storage';
import type {
  AccountStatus,
  AppSettings,
  AppState,
  Banner,
  CommentItem,
  Episode,
  LikeRecord,
  LiveTvChannel,
  Movie,
  PaymentRequestRecord,
  Season,
  UserAccount,
  WalletTransaction,
} from './types';

// In-memory Admin & Customer Bearer tokens (never persisted in localStorage/sessionStorage)
let adminBearerToken: string | null = null;
let customerBearerToken: string | null = null;

export function setAdminBearerToken(token: string | null): void {
  adminBearerToken = token ? token.trim() : null;
}

export function setCustomerBearerToken(token: string | null): void {
  customerBearerToken = token ? token.trim() : null;
}

export function hasAdminBearerToken(): boolean {
  return Boolean(adminBearerToken);
}

export function hasCustomerBearerToken(): boolean {
  return Boolean(customerBearerToken);
}

function authHeaders(extra: Record<string, string> = {}): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...extra,
  };
  if (adminBearerToken) {
    headers.Authorization = `Bearer ${adminBearerToken}`;
  }
  return headers;
}

export async function checkAdminServerStatus(): Promise<{
  configured: boolean;
  envLocked: boolean;
  authenticated: boolean;
}> {
  try {
    const res = await fetch('/api/admin/status', {
      method: 'GET',
      cache: 'no-store',
      headers: adminBearerToken ? { Authorization: `Bearer ${adminBearerToken}` } : {},
    });
    if (!res.ok) return { configured: true, envLocked: false, authenticated: false };
    const data = (await res.json()) as {
      configured?: boolean;
      envLocked?: boolean;
      authenticated?: boolean;
    };
    return {
      configured: Boolean(data.configured),
      envLocked: Boolean(data.envLocked),
      authenticated: Boolean(data.authenticated),
    };
  } catch {
    return { configured: true, envLocked: false, authenticated: false };
  }
}

const CATALOG_CACHE_KEY = 'vj_emma_catalog_cache_v1';
const CATALOG_CACHE_TTL_MS = 5 * 60 * 1000;
const RETRY_DELAY_MS = 2000;

export interface CatalogPaginationInfo {
  total: number;
  hasMore: boolean;
  nextOffset: number;
}

interface CatalogCachePayload {
  cachedAt: number;
  movies: Movie[];
  allMovies?: Movie[];
  pagination: CatalogPaginationInfo;
  seasons: Season[];
  episodes: Episode[];
  settings: Partial<AppSettings>;
  banners: Banner[];
  liveTvChannels: LiveTvChannel[];
  likes: Record<string, LikeRecord>;
  comments: Record<string, CommentItem[]>;
}

let inMemoryCatalogCache: CatalogCachePayload | null = null;
let homepageFetchCount = 0;

export function getHomepageFetchCount(): number {
  return homepageFetchCount;
}

function waitMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isBusyResponse(status: number, body?: { error?: string } | null): boolean {
  if (status === 429 || status === 503) return true;
  const errText = (body?.error || '').toLowerCase();
  return (
    errText.includes('overloaded') ||
    errText.includes('too many') ||
    errText.includes('rate limit')
  );
}

export function invalidateCatalogCache(): void {
  inMemoryCatalogCache = null;
  try {
    localStorage.removeItem(CATALOG_CACHE_KEY);
  } catch {
    // Ignore storage errors
  }
}

function readStaleCatalogCache(): CatalogCachePayload | null {
  if (
    inMemoryCatalogCache &&
    Array.isArray(inMemoryCatalogCache.movies) &&
    inMemoryCatalogCache.movies.length > 0
  ) {
    return inMemoryCatalogCache;
  }
  try {
    const raw = localStorage.getItem(CATALOG_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CatalogCachePayload;
    if (
      !parsed ||
      typeof parsed.cachedAt !== 'number' ||
      !Array.isArray(parsed.movies) ||
      parsed.movies.length === 0
    ) {
      return null;
    }
    inMemoryCatalogCache = parsed;
    return parsed;
  } catch {
    return null;
  }
}

function readFreshCatalogCache(): CatalogCachePayload | null {
  const now = Date.now();
  const cached = readStaleCatalogCache();
  if (!cached) return null;
  if (now - cached.cachedAt >= CATALOG_CACHE_TTL_MS) {
    return null;
  }
  return cached;
}

function writeRawCatalogCache(payload: CatalogCachePayload): void {
  if (!Array.isArray(payload.movies) || payload.movies.length === 0) {
    const existing = readStaleCatalogCache();
    if (existing && existing.movies.length > 0) {
      return;
    }
  }
  inMemoryCatalogCache = payload;
  try {
    localStorage.setItem(CATALOG_CACHE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore quota errors
  }
}

export function readCachedCatalogPatch(currentState: AppState): {
  patch: Partial<AppState>;
  pagination: CatalogPaginationInfo;
  isFresh: boolean;
} | null {
  const cached = readStaleCatalogCache();
  if (!cached) return null;
  return {
    patch: hydrateCatalogPatch(currentState, cached),
    pagination: cached.pagination,
    isFresh: Date.now() - cached.cachedAt < CATALOG_CACHE_TTL_MS,
  };
}

export async function loginAdmin(
  identifier: string,
  password: string,
  phone?: string
): Promise<{ ok: boolean; email?: string; phone?: string; error?: string }> {
  const bodyJson = JSON.stringify({
    identifier,
    email: identifier.includes('@') ? identifier : undefined,
    phone: phone?.trim() || undefined,
    password,
  });

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch('/api/admin/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        cache: 'no-store',
        body: bodyJson,
      });
      const contentType = (res.headers.get('content-type') || '').toLowerCase();
      const rawText = await res.text();
      if (contentType.includes('text/html') || rawText.trimStart().startsWith('<')) {
        if (attempt === 0 && res.status === 429) {
          await waitMs(RETRY_DELAY_MS);
          continue;
        }
        return {
          ok: false,
          error: 'Server returned an HTML error page during login. Please wait a moment and try again.',
        };
      }
      let data: {
        ok?: boolean;
        token?: string;
        email?: string;
        phone?: string;
        error?: string;
      } = {};
      try {
        data = rawText ? (JSON.parse(rawText) as typeof data) : {};
      } catch {
        data = {};
      }
      if (attempt === 0 && (isBusyResponse(res.status, data) || res.status >= 500)) {
        await waitMs(RETRY_DELAY_MS);
        continue;
      }
      if (!res.ok || !data.ok || !data.token) {
        return { ok: false, error: data.error || `Admin login failed (HTTP ${res.status}).` };
      }
      setAdminBearerToken(data.token);
      return { ok: true, email: data.email, phone: data.phone };
    } catch (err) {
      if (attempt === 0) {
        await waitMs(RETRY_DELAY_MS);
        continue;
      }
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to reach Admin login endpoint.',
      };
    }
  }
  return { ok: false, error: 'Unable to reach Admin login endpoint.' };
}

export async function loginCustomer(
  phone: string,
  email: string,
  password: string,
  name?: string
): Promise<{
  ok: boolean;
  user?: {
    id: string;
    name?: string;
    email: string;
    phone: string;
    role: 'customer';
    subscribed: boolean;
    plan: string | null;
    status: AccountStatus;
    expiry: number;
  };
  error?: string;
}> {
  try {
    const res = await fetch('/api/customer/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      cache: 'no-store',
      body: JSON.stringify({ phone, email, password, name }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      token?: string;
      user?: {
        id: string;
        name?: string;
        email: string;
        phone: string;
        role: 'customer';
        subscribed: boolean;
        plan: string | null;
        status: AccountStatus;
        expiry: number;
      };
      error?: string;
    };
    if (!res.ok || !data.ok || !data.user) {
      return { ok: false, error: data.error || `Customer login failed (HTTP ${res.status}).` };
    }
    if (data.token) {
      setCustomerBearerToken(data.token);
    }
    return { ok: true, user: data.user };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Unable to reach Customer login endpoint.',
    };
  }
}

export async function updateAdminPassword(
  newPassword: string
): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await fetch('/api/admin/password', {
      method: 'POST',
      headers: authHeaders(),
      cache: 'no-store',
      body: JSON.stringify({ newPassword }),
    });
    const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
    if (!res.ok || !data.ok) {
      return { ok: false, error: data.error || `Could not update Admin password (HTTP ${res.status}).` };
    }
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to update Admin password.',
    };
  }
}

function normalizePosterUrl(movieId: string, rawPoster?: string): string {
  const clean = rawPoster && !rawPoster.startsWith('idb://') ? sanitizeAssetUrl(rawPoster) : '';
  if (clean === '/assets/poster-1-2uyeHf5b.jpg' || (movieId === 'grace-abounding' && !clean)) {
    return '/posters/grace-abounding.jpg';
  }
  if (movieId === 'blood-river' && !clean) return '/posters/blood-river.jpg';
  if (movieId === 'god-of-war' && !clean) return '/posters/god-of-war.jpg';
  return clean;
}

function sanitizeMovieForClient(movie: Movie): Movie {
  const genresArr = parseMovieGenres(movie.genres, movie.genre);
  const categoriesArr = parseMovieGenres(movie.categories, movie.category);
  const effectiveGenres = genresArr.length > 0 ? genresArr : categoriesArr;
  const effectiveCategories = categoriesArr.length > 0 ? categoriesArr : genresArr;
  const rawRecord = movie as unknown as Record<string, unknown>;
  const rawPoster =
    typeof rawRecord.poster === 'string'
      ? rawRecord.poster
      : typeof rawRecord.posterUrl === 'string'
        ? rawRecord.posterUrl
        : '';
  const rawVideo =
    typeof rawRecord.video === 'string'
      ? rawRecord.video
      : typeof rawRecord.videoUrl === 'string'
        ? rawRecord.videoUrl
        : '';
  return {
    ...movie,
    genres: effectiveGenres,
    genre: effectiveGenres.join(', '),
    categories: effectiveCategories,
    category: effectiveCategories.join(', '),
    poster: normalizePosterUrl(movie.id, rawPoster),
    video: rawVideo && !rawVideo.startsWith('idb://') ? sanitizeAssetUrl(rawVideo) : '',
    createdAt: Number(movie.createdAt || Date.now()),
  };
}

function sanitizePublicSettingsForClient(settings: AppSettings): Partial<AppSettings> {
  return {
    appName: settings.appName,
    whatsappUrl: settings.whatsappUrl,
    youtubeUrl: settings.youtubeUrl,
    facebookUrl: settings.facebookUrl,
    tiktokUrl: settings.tiktokUrl,
    socialLinks: settings.socialLinks,
    genreLine: settings.genreLine ?? DEFAULT_GENRE_LINE,
    categoryLine: settings.categoryLine ?? DEFAULT_CATEGORY_LINE,
    paymentPlans: settings.paymentPlans,
    priceWeekly: settings.priceWeekly,
    priceMonthly: settings.priceMonthly,
    priceVip: settings.priceVip,
    showPosterLabel: settings.showPosterLabel,
    showPosterRating: settings.showPosterRating,
    showPosterSocialBar: settings.showPosterSocialBar,
    showPosterYear: settings.showPosterYear,
    showPosterActors: settings.showPosterActors,
    showPosterDescription: settings.showPosterDescription,
    r2Endpoint: settings.r2Endpoint,
    r2Links: settings.r2Links,
  };
}

function buildCategoriesAndGenres(genreLine: string, categoryLine?: string) {
  const parsedGenres = parseGenreLine(genreLine);
  const parsedCategories = parseCategoryLine(categoryLine);
  return {
    categories: parsedCategories.map((name, idx) => ({ id: `cat_${idx}`, name })),
    genres: parsedGenres.map((name, idx) => ({ id: `gen_${idx}`, name })),
  };
}

interface CatalogApiResponse {
  ok?: boolean;
  error?: string;
  movies?: Movie[];
  pagination?: {
    limit?: number;
    offset?: number;
    total?: number;
    hasMore?: boolean;
    nextOffset?: number;
  };
  seasons?: Season[];
  episodes?: Episode[];
  settings?: Partial<AppSettings>;
  banners?: Banner[];
  liveTvChannels?: LiveTvChannel[];
  likes?: Record<string, LikeRecord>;
  comments?: Record<string, CommentItem[]>;
}

function hydrateCatalogPatch(
  currentState: AppState,
  data: {
    movies: Movie[];
    seasons?: Season[];
    episodes?: Episode[];
    settings?: Partial<AppSettings>;
    banners?: Banner[];
    liveTvChannels?: LiveTvChannel[];
    likes?: Record<string, LikeRecord>;
    comments?: Record<string, CommentItem[]>;
  }
): Partial<AppState> {
  const resolvedMovies = data.movies.map(sanitizeMovieForClient);
  const resolvedSeasons = Array.isArray(data.seasons) ? data.seasons : currentState.seasons;
  const resolvedEpisodes = Array.isArray(data.episodes) ? data.episodes : currentState.episodes;

  const cloudSet = data.settings && typeof data.settings === 'object' ? data.settings : {};
  const mergedR2 =
    Array.isArray(cloudSet.r2Links) && cloudSet.r2Links.some(Boolean)
      ? cloudSet.r2Links
      : currentState.settings.r2Links;

  const resolvedSettings: AppSettings = {
    ...currentState.settings,
    ...cloudSet,
    whatsappUrl:
      (cloudSet.whatsappUrl && normalizeSocialUrl(cloudSet.whatsappUrl, 'whatsapp')) ||
      currentState.settings.whatsappUrl,
    youtubeUrl: cloudSet.youtubeUrl ? normalizeSocialUrl(cloudSet.youtubeUrl, 'youtube') : '',
    facebookUrl: cloudSet.facebookUrl ? normalizeSocialUrl(cloudSet.facebookUrl, 'facebook') : '',
    tiktokUrl: cloudSet.tiktokUrl ? normalizeSocialUrl(cloudSet.tiktokUrl, 'tiktok') : '',
    r2Endpoint: (cloudSet.r2Endpoint && sanitizeAssetUrl(cloudSet.r2Endpoint)) || '',
    r2Links: mergedR2,
    genreLine: !cloudSet.categoryLine
      ? mergeTagLines(cloudSet.genreLine, DEFAULT_GENRES_LIST)
      : typeof cloudSet.genreLine === 'string' && cloudSet.genreLine.trim()
        ? cloudSet.genreLine
        : currentState.settings.genreLine || DEFAULT_GENRE_LINE,
    categoryLine:
      typeof cloudSet.categoryLine === 'string' && cloudSet.categoryLine.trim()
        ? cloudSet.categoryLine
        : mergeTagLines(undefined, DEFAULT_CATEGORIES_LIST),
    paymentPlans:
      Array.isArray(cloudSet.paymentPlans) && cloudSet.paymentPlans.length > 0
        ? cloudSet.paymentPlans
        : currentState.settings.paymentPlans,
  };

  const resolvedBanners = Array.isArray(data.banners) ? data.banners : currentState.banners;
  const resolvedChannels = Array.isArray(data.liveTvChannels)
    ? data.liveTvChannels
    : currentState.liveTvChannels;
  const resolvedLikes =
    data.likes && typeof data.likes === 'object' ? data.likes : currentState.likes;
  const resolvedComments =
    data.comments && typeof data.comments === 'object' ? data.comments : currentState.comments;

  const { categories, genres } = buildCategoriesAndGenres(
    resolvedSettings.genreLine || DEFAULT_GENRE_LINE,
    resolvedSettings.categoryLine || DEFAULT_CATEGORY_LINE
  );

  return {
    movies: resolvedMovies,
    seasons: resolvedSeasons,
    episodes: resolvedEpisodes,
    settings: resolvedSettings,
    categories,
    genres,
    banners: resolvedBanners,
    liveTvChannels: resolvedChannels,
    likes: resolvedLikes,
    comments: resolvedComments,
  };
}

async function fetchJsonOptional<T>(url: string): Promise<T | null> {
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), 5000) : null;
  try {
    const res = await fetch(url, {
      method: 'GET',
      signal: controller ? controller.signal : undefined,
    });
    if (!res.ok) return null;
    const txt = await res.text();
    if (!txt || txt.trimStart().startsWith('<')) return null;
    return JSON.parse(txt) as T;
  } catch {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function fetchCatalogFromR2Worker(
  limit: number,
  offset: number
): Promise<{
  ok: boolean;
  allMovies: Movie[];
  data?: CatalogApiResponse;
}> {
  const base = R2_UPLOAD_WORKER_URL;
  const cacheBust = Date.now();
  const [r2Movies, r2Series, r2Settings, r2Media, r2Social] = await Promise.all([
    fetchJsonOptional<{ items?: Movie[]; movies?: Movie[] }>(
      `${base}/file/vjemma_db_movies_v1.json?t=${cacheBust}`
    ),
    fetchJsonOptional<{ seasons?: Season[]; episodes?: Episode[] }>(
      `${base}/file/vjemma_db_series_v1.json?t=${cacheBust}`
    ),
    fetchJsonOptional<{ settings?: Partial<AppSettings> }>(
      `${base}/file/vjemma_db_settings_v1.json?t=${cacheBust}`
    ),
    fetchJsonOptional<{ banners?: Banner[]; liveTvChannels?: LiveTvChannel[] }>(
      `${base}/file/vjemma_db_media_v1.json?t=${cacheBust}`
    ),
    fetchJsonOptional<{ likes?: Record<string, LikeRecord>; comments?: Record<string, CommentItem[]> }>(
      `${base}/file/vjemma_db_social_v1.json?t=${cacheBust}`
    ),
  ]);

  const rawItems = Array.isArray(r2Movies?.items)
    ? r2Movies.items
    : Array.isArray(r2Movies?.movies)
      ? r2Movies.movies
      : null;

  if (!rawItems || rawItems.length === 0) {
    return { ok: false, allMovies: [] };
  }

  const allMovies = rawItems
    .map(sanitizeMovieForClient)
    .filter((m) => Boolean(m.id && m.title))
    .sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0));

  const pageMovies = allMovies.slice(offset, offset + limit);
  return {
    ok: true,
    allMovies,
    data: {
      ok: true,
      movies: pageMovies,
      pagination: {
        limit,
        offset,
        total: allMovies.length,
        hasMore: offset + pageMovies.length < allMovies.length,
        nextOffset: offset + pageMovies.length,
      },
      seasons: Array.isArray(r2Series?.seasons) ? r2Series.seasons : undefined,
      episodes: Array.isArray(r2Series?.episodes) ? r2Series.episodes : undefined,
      settings: r2Settings?.settings,
      banners: Array.isArray(r2Media?.banners) ? r2Media.banners : undefined,
      liveTvChannels: Array.isArray(r2Media?.liveTvChannels)
        ? r2Media.liveTvChannels
        : undefined,
      likes: r2Social?.likes,
      comments: r2Social?.comments,
    },
  };
}

async function fetchCatalogFromApiFallback(url: string): Promise<{
  ok: boolean;
  busy: boolean;
  data?: CatalogApiResponse;
  error?: string;
}> {
  let lastError = '';
  let lastBusy = false;

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(url, { method: 'GET' });
      const data = (await res.json().catch(() => null)) as CatalogApiResponse | null;
      const busy = isBusyResponse(res.status, data);

      if (attempt === 0 && (!res.ok || !data || !data.ok || busy)) {
        lastBusy = busy;
        lastError = data?.error || `HTTP ${res.status}`;
        await waitMs(RETRY_DELAY_MS);
        continue;
      }

      if (!res.ok || !data || !data.ok) {
        return {
          ok: false,
          busy,
          error: data?.error || `Catalog load failed (HTTP ${res.status}).`,
        };
      }

      return { ok: true, busy: false, data };
    } catch (err) {
      lastError = err instanceof Error ? err.message : 'Network error loading catalog.';
      if (attempt === 0) {
        await waitMs(RETRY_DELAY_MS);
        continue;
      }
    }
  }

  return {
    ok: false,
    busy: lastBusy,
    error: lastError || 'Failed to load movies from R2 Worker or server.',
  };
}

export async function fetchPublicCatalog(
  currentState: AppState,
  options: {
    bypassCache?: boolean;
    preferCacheFirst?: boolean;
    isHomepage?: boolean;
    limit?: number;
    offset?: number;
  } = {}
): Promise<{
  ok: boolean;
  patch?: Partial<AppState>;
  pagination: CatalogPaginationInfo;
  fromCache: boolean;
  offlineMode?: boolean;
  overloaded?: boolean;
  error?: string;
}> {
  const limit = Math.max(1, Math.min(50, options.limit ?? 20));
  const offset = Math.max(0, options.offset ?? 0);

  if ((!options.bypassCache || options.preferCacheFirst) && offset === 0) {
    const cached = readFreshCatalogCache();
    if (cached) {
      if (options.isHomepage) {
        homepageFetchCount += 1;
        console.log('Homepage fetch count:', homepageFetchCount);
      }
      return {
        ok: true,
        patch: hydrateCatalogPatch(currentState, cached),
        pagination: cached.pagination,
        fromCache: true,
        offlineMode: false,
      };
    }
  }

  if (options.isHomepage) {
    homepageFetchCount += 1;
    console.log('Homepage fetch count:', homepageFetchCount);
  }

  // Primary movie list load: simple fetch from R2 Worker URL
  const r2Result = await fetchCatalogFromR2Worker(limit, offset);
  let data = r2Result.ok ? r2Result.data : undefined;
  let allMovies = r2Result.ok ? r2Result.allMovies : undefined;
  let busy = false;
  let lastErr: string | undefined;

  if (!data) {
    const params = new URLSearchParams({
      limit: String(limit),
      offset: String(offset),
      includeMeta: offset === 0 ? '1' : '0',
    });
    const fallbackRes = await fetchCatalogFromApiFallback(`/api/catalog?${params.toString()}`);
    if (fallbackRes.ok && fallbackRes.data) {
      data = fallbackRes.data;
    } else {
      busy = fallbackRes.busy;
      lastErr = fallbackRes.error;
    }
  }

  if (!data) {
    const stale = offset === 0 ? readStaleCatalogCache() : null;
    if (stale && stale.movies.length > 0) {
      return {
        ok: true,
        patch: hydrateCatalogPatch(currentState, stale),
        pagination: stale.pagination,
        fromCache: true,
        offlineMode: true,
        overloaded: busy,
        error: lastErr,
      };
    }
    return {
      ok: false,
      pagination: {
        total: currentState.movies.length,
        hasMore: false,
        nextOffset: currentState.movies.length,
      },
      fromCache: false,
      offlineMode: false,
      overloaded: busy,
      error: lastErr,
    };
  }

  const movies = Array.isArray(data.movies) ? data.movies.map(sanitizeMovieForClient) : [];
  const total = Number(data.pagination?.total ?? movies.length);
  const nextOffset = Number(data.pagination?.nextOffset ?? offset + movies.length);
  const hasMore = Boolean(data.pagination?.hasMore ?? nextOffset < total);
  const pagination: CatalogPaginationInfo = { total, hasMore, nextOffset };

  const patch = hydrateCatalogPatch(currentState, {
    movies,
    seasons: data.seasons,
    episodes: data.episodes,
    settings: data.settings,
    banners: data.banners,
    liveTvChannels: data.liveTvChannels,
    likes: data.likes,
    comments: data.comments,
  });

  writeRawCatalogCache({
    cachedAt: Date.now(),
    movies: (patch.movies as Movie[]) || movies,
    allMovies,
    pagination,
    seasons: (patch.seasons as Season[]) || [],
    episodes: (patch.episodes as Episode[]) || [],
    settings: (patch.settings as Partial<AppSettings>) || {},
    banners: (patch.banners as Banner[]) || [],
    liveTvChannels: (patch.liveTvChannels as LiveTvChannel[]) || [],
    likes: (patch.likes as Record<string, LikeRecord>) || {},
    comments: (patch.comments as Record<string, CommentItem[]>) || {},
  });

  return {
    ok: true,
    patch,
    pagination,
    fromCache: false,
    offlineMode: false,
  };
}

export async function fetchMoreMovies(
  currentMovies: Movie[],
  offset: number,
  limit = 20
): Promise<{
  ok: boolean;
  movies: Movie[];
  pagination: CatalogPaginationInfo;
  overloaded?: boolean;
  error?: string;
}> {
  const safeLimit = Math.max(1, Math.min(50, limit));
  const safeOffset = Math.max(0, offset);

  const existingCache = readStaleCatalogCache();
  if (existingCache?.allMovies && existingCache.allMovies.length > safeOffset) {
    const incoming = existingCache.allMovies.slice(safeOffset, safeOffset + safeLimit);
    const seen = new Set(currentMovies.map((m) => m.id));
    const merged = [...currentMovies];
    for (const m of incoming) {
      if (!seen.has(m.id)) {
        seen.add(m.id);
        merged.push(m);
      }
    }
    const total = existingCache.allMovies.length;
    const nextOffset = safeOffset + incoming.length;
    const hasMore = incoming.length > 0 && nextOffset < total;
    const pagination: CatalogPaginationInfo = { total, hasMore, nextOffset };
    writeRawCatalogCache({
      ...existingCache,
      movies: merged,
      pagination,
    });
    return { ok: true, movies: merged, pagination };
  }

  const params = new URLSearchParams({
    limit: String(safeLimit),
    offset: String(safeOffset),
    includeMeta: '0',
  });
  const result = await fetchCatalogFromApiFallback(`/api/catalog?${params.toString()}`);
  if (!result.ok || !result.data) {
    return {
      ok: false,
      movies: currentMovies,
      pagination: {
        total: currentMovies.length,
        hasMore: false,
        nextOffset: currentMovies.length,
      },
      overloaded: result.busy,
      error: result.error,
    };
  }

  const incoming = Array.isArray(result.data.movies)
    ? result.data.movies.map(sanitizeMovieForClient)
    : [];
  const seen = new Set(currentMovies.map((m) => m.id));
  const merged = [...currentMovies];
  for (const m of incoming) {
    if (!seen.has(m.id)) {
      seen.add(m.id);
      merged.push(m);
    }
  }

  const total = Number(result.data.pagination?.total ?? merged.length);
  const nextOffset = Number(result.data.pagination?.nextOffset ?? safeOffset + incoming.length);
  const hasMore = Boolean(
    result.data.pagination?.hasMore ?? (incoming.length > 0 && nextOffset < total)
  );
  const pagination: CatalogPaginationInfo = { total, hasMore, nextOffset };

  if (existingCache) {
    writeRawCatalogCache({
      ...existingCache,
      movies: merged,
      pagination,
    });
  }

  return {
    ok: true,
    movies: merged,
    pagination,
  };
}

export async function syncStateChangesToServer(
  prev: AppState,
  next: AppState
): Promise<{ ok: boolean; error?: string }> {
  try {
    const payload: Record<string, unknown> = {};

    if (prev.movies !== next.movies) {
      const prevMap = new Map(prev.movies.map((m) => [m.id, m]));
      const nextIds = new Set(next.movies.map((m) => m.id));
      const changedMovies = next.movies
        .filter((m) => {
          const old = prevMap.get(m.id);
          return !old || JSON.stringify(old) !== JSON.stringify(m);
        })
        .map((ch) => {
          const prevLocal = prevMap.get(ch.id);
          const clean = sanitizeMovieForClient(ch);
          const explicitlyClearedPoster = Boolean(prevLocal?.poster && !clean.poster);
          const explicitlyClearedVideo = Boolean(prevLocal?.video && !clean.video);
          return {
            ...clean,
            poster: explicitlyClearedPoster ? '' : clean.poster || prevLocal?.poster || '',
            video: explicitlyClearedVideo ? '' : clean.video || prevLocal?.video || '',
          };
        });
      const deletedMovieIds = prev.movies.filter((m) => !nextIds.has(m.id)).map((m) => m.id);
      if (changedMovies.length > 0) payload.changedMovies = changedMovies;
      if (deletedMovieIds.length > 0) payload.deletedMovieIds = deletedMovieIds;
    }

    if (prev.seasons !== next.seasons || prev.episodes !== next.episodes) {
      payload.seasons = next.seasons.map((s) => ({
        ...s,
        poster: sanitizeAssetUrl(s.poster),
      }));
      payload.episodes = next.episodes.map((ep) => ({
        ...ep,
        video: sanitizeAssetUrl(ep.video),
      }));
    }

    if (prev.settings !== next.settings) {
      const prevPublic = sanitizePublicSettingsForClient(prev.settings) as Record<string, unknown>;
      const nextPublic = sanitizePublicSettingsForClient(next.settings) as Record<string, unknown>;
      const settingsPatch: Record<string, unknown> = {};
      for (const key of Object.keys(nextPublic)) {
        if (JSON.stringify(prevPublic[key]) !== JSON.stringify(nextPublic[key])) {
          settingsPatch[key] = nextPublic[key];
        }
      }
      if (Object.keys(settingsPatch).length > 0) {
        payload.settingsPatch = settingsPatch;
      }
    }

    if (prev.banners !== next.banners) {
      payload.banners = next.banners.map((b) => ({
        ...b,
        image: sanitizeAssetUrl(b.image),
      }));
    }
    if (prev.liveTvChannels !== next.liveTvChannels) {
      payload.liveTvChannels = (next.liveTvChannels || []).map((c) => ({
        ...c,
        poster: sanitizeAssetUrl(c.poster),
      }));
    }

    if (prev.likes !== next.likes) {
      const likesPatch: Record<string, LikeRecord> = {};
      for (const [id, rec] of Object.entries(next.likes)) {
        if (JSON.stringify(prev.likes[id]) !== JSON.stringify(rec)) {
          likesPatch[id] = rec;
        }
      }
      if (Object.keys(likesPatch).length > 0) payload.likesPatch = likesPatch;
    }
    if (prev.comments !== next.comments) {
      const commentsPatch: Record<string, CommentItem[]> = {};
      for (const [id, list] of Object.entries(next.comments)) {
        if (JSON.stringify(prev.comments[id]) !== JSON.stringify(list)) {
          commentsPatch[id] = list;
        }
      }
      if (Object.keys(commentsPatch).length > 0) payload.commentsPatch = commentsPatch;
    }

    if (Object.keys(payload).length === 0) return { ok: true };

    const res = await fetch('/api/catalog/sync', {
      method: 'POST',
      headers: authHeaders(),
      cache: 'no-store',
      body: JSON.stringify(payload),
    });
    const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
    if (!res.ok || !data.ok) {
      return { ok: false, error: data.error || `Could not save changes (HTTP ${res.status}).` };
    }
    invalidateCatalogCache();
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Server catalog sync failed.',
    };
  }
}

function mapPaymentRequestRowToUser(row: PaymentRequestRecord): UserAccount {
  const status: AccountStatus =
    row.status === 'approved' || row.status === 'blocked' ? row.status : 'pending';
  const createdMs = row.created_at ? Date.parse(row.created_at) : NaN;
  const createdAt = Number.isFinite(createdMs) ? createdMs : Date.now();
  const days = Math.max(1, Number(row.days || 1));
  const rawExpiry = Number(row.expiry || 0);
  const expiry =
    status === 'approved'
      ? rawExpiry > 0
        ? rawExpiry
        : createdAt + days * 86400000
      : 0;
  const amount = Number(row.amount || 0);
  const clientName = row.client_name ?? row.name ?? null;
  const clientPhone = String(row.client_phone ?? row.phone ?? '').trim();
  const method = String(row.method ?? row.payment_method ?? 'momo_pay').trim();

  return {
    id: String(row.id),
    name: clientName ? String(clientName) : undefined,
    phone: clientPhone,
    email: String(row.email || '').trim(),
    password: '',
    subscribed: status === 'approved',
    plan: status === 'approved' ? String(row.plan || 'VIP') : null,
    pendingPlan: status === 'pending' ? String(row.plan || 'Subscription') : null,
    pendingAmount: amount,
    pendingDays: days,
    paymentMethod: method,
    status,
    expiry,
    createdAt,
  };
}

async function fetchPaymentApi<T>(
  url: string,
  init: RequestInit,
  fallbackError: string
): Promise<{ ok: boolean; status: number; data?: T; error?: string }> {
  let lastNetworkErr: unknown = null;

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(url, {
        ...init,
        cache: 'no-store',
      });
      const contentType = (res.headers.get('content-type') || '').toLowerCase();
      const rawText = await res.text();

      if (contentType.includes('text/html') || rawText.trimStart().startsWith('<')) {
        if (attempt === 0 && res.status === 429) {
          await waitMs(RETRY_DELAY_MS);
          continue;
        }
        return {
          ok: false,
          status: res.status,
          error: 'API (/api/payment-requests) returned HTML instead of JSON. Check Vercel /api routing.',
        };
      }

      let parsed: (T & { ok?: boolean; error?: string }) | null = null;
      try {
        parsed = rawText ? (JSON.parse(rawText) as T & { ok?: boolean; error?: string }) : null;
      } catch {
        parsed = null;
      }

      if (attempt === 0 && (isBusyResponse(res.status, parsed) || res.status >= 500)) {
        await waitMs(RETRY_DELAY_MS);
        continue;
      }

      if (!res.ok || !parsed || parsed.ok === false) {
        const msg =
          parsed?.error ||
          (res.status === 401
            ? 'Admin session expired or missing. Please sign in to /admin again.'
            : `${fallbackError} (HTTP ${res.status}).`);
        return { ok: false, status: res.status, error: msg };
      }

      return { ok: true, status: res.status, data: parsed };
    } catch (err) {
      lastNetworkErr = err;
      if (attempt === 0) {
        await waitMs(RETRY_DELAY_MS);
      }
    }
  }

  const rawMsg = lastNetworkErr instanceof Error ? lastNetworkErr.message : '';
  const isNetworkFetchError =
    /failed to fetch|networkerror|load failed/i.test(rawMsg) || !rawMsg;
  return {
    ok: false,
    status: 0,
    error: isNetworkFetchError
      ? 'Could not reach API (/api/payment-requests). Check your connection or reload.'
      : rawMsg,
  };
}

export async function fetchPaymentRequests(lookup?: {
  phone?: string;
  email?: string;
  forceAdmin?: boolean;
}): Promise<{
  ok: boolean;
  status?: number;
  users: UserAccount[];
  transactions: WalletTransaction[];
  wallet: number;
  error?: string;
}> {
  const isAdmin = Boolean(lookup?.forceAdmin || hasAdminBearerToken());
  const cleanPhone = (lookup?.phone || '').trim();
  const cleanEmail = (lookup?.email || '').trim();
  if (!isAdmin && !cleanPhone && !cleanEmail) {
    return { ok: true, users: [], transactions: [], wallet: 0 };
  }

  const params = new URLSearchParams({ t: String(Date.now()) });
  if (!isAdmin) {
    if (cleanPhone) params.set('phone', cleanPhone);
    if (cleanEmail) params.set('email', cleanEmail);
  }

  const res = await fetchPaymentApi<{ rows?: PaymentRequestRecord[] }>(
    `/api/payment-requests?${params.toString()}`,
    {
      method: 'GET',
      headers: adminBearerToken ? { Authorization: `Bearer ${adminBearerToken}` } : {},
    },
    'Failed to load payment requests'
  );

  if (!res.ok || !res.data) {
    return {
      ok: false,
      status: res.status,
      users: [],
      transactions: [],
      wallet: 0,
      error: res.error || 'Failed to load payment requests.',
    };
  }

  const rows = Array.isArray(res.data.rows) ? res.data.rows : [];
  const users = rows.map(mapPaymentRequestRowToUser);
  let wallet = 0;
  const transactions: WalletTransaction[] = rows.map((row) => {
    const amount = Number(row.amount || 0);
    const createdMs = row.created_at ? Date.parse(row.created_at) : NaN;
    const isApproved = row.status === 'approved';
    if (isApproved && Number.isFinite(amount) && amount > 0) {
      wallet += amount;
    }
    return {
      id: `tx_${row.id}`,
      name: (row.client_name ?? row.name) ? String(row.client_name ?? row.name) : undefined,
      phone: String(row.client_phone ?? row.phone ?? '').trim(),
      email: String(row.email || '').trim(),
      plan: String(row.plan || 'Subscription'),
      amount,
      method: String(row.method ?? row.payment_method ?? 'momo_pay'),
      status: isApproved ? 'completed' : 'pending',
      createdAt: Number.isFinite(createdMs) ? createdMs : Date.now(),
    };
  });

  return { ok: true, status: res.status, users, transactions, wallet };
}

export async function insertPaymentRequest(input: {
  client_name?: string;
  client_phone: string;
  email?: string;
  plan: string;
  amount: number;
  days: number;
  method: string;
  status?: AccountStatus;
  expiry?: number;
}): Promise<{
  ok: boolean;
  status?: number;
  user?: UserAccount;
  approveUrl?: string;
  rejectUrl?: string;
  error?: string;
}> {
  const res = await fetchPaymentApi<{
    row?: PaymentRequestRecord;
    approveUrl?: string;
    rejectUrl?: string;
  }>(
    '/api/payment-requests',
    {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({
        client_name: input.client_name?.trim() || null,
        client_phone: input.client_phone.trim(),
        email: input.email?.trim() || '',
        plan: input.plan.trim(),
        amount: Number(input.amount || 0),
        days: Math.max(1, Number(input.days || 1)),
        method: input.method.trim() || 'momo_pay',
        status: input.status || 'pending',
        expiry: Number(input.expiry || 0),
      }),
    },
    'Could not save payment request'
  );

  if (!res.ok || !res.data?.row) {
    return {
      ok: false,
      status: res.status,
      error: res.error || 'Failed to save payment request.',
    };
  }
  return {
    ok: true,
    status: res.status,
    user: mapPaymentRequestRowToUser(res.data.row),
    approveUrl: res.data.approveUrl,
    rejectUrl: res.data.rejectUrl,
  };
}

export async function updatePaymentRequest(
  id: string,
  patch: Partial<{
    status: AccountStatus;
    expiry: number;
    plan: string;
    amount: number;
    days: number;
    method: string;
  }>
): Promise<{ ok: boolean; status?: number; user?: UserAccount; error?: string }> {
  const res = await fetchPaymentApi<{ row?: PaymentRequestRecord }>(
    `/api/payment-requests/${encodeURIComponent(id)}`,
    {
      method: 'PATCH',
      headers: authHeaders(),
      body: JSON.stringify(patch),
    },
    'Could not update payment request'
  );

  if (!res.ok || !res.data?.row) {
    return {
      ok: false,
      status: res.status,
      error: res.error || 'Failed to update payment request.',
    };
  }
  return { ok: true, status: res.status, user: mapPaymentRequestRowToUser(res.data.row) };
}

export async function deletePaymentRequest(
  id: string
): Promise<{ ok: boolean; status?: number; error?: string }> {
  const res = await fetchPaymentApi<{ ok?: boolean }>(
    `/api/payment-requests/${encodeURIComponent(id)}`,
    {
      method: 'DELETE',
      headers: authHeaders(),
    },
    'Could not delete payment request'
  );

  if (!res.ok) {
    return {
      ok: false,
      status: res.status,
      error: res.error || 'Failed to delete payment request.',
    };
  }
  return { ok: true, status: res.status };
}
