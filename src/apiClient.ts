import { setR2UploadAuthToken } from './r2Upload';
import {
  BRAND_LOGO_URL,
  DEFAULT_CATEGORIES_LIST,
  DEFAULT_CATEGORY_LINE,
  DEFAULT_COUNTRIES_LIST,
  DEFAULT_COUNTRY_LINE,
  DEFAULT_GENRES_LIST,
  DEFAULT_GENRE_LINE,
  clearStoredAuth,
  loadStoredAuth,
  mergeTagLines,
  normalizeSocialUrl,
  parseCategoryLine,
  parseGenreLine,
  parseMovieGenres,
  sanitizeAssetUrl,
  saveStoredAuth,
} from './storage';
import type {
  AccountStatus,
  AppNotification,
  AppSettings,
  AppState,
  Banner,
  CommentItem,
  Episode,
  LikeRecord,
  LiveTvChannel,
  Movie,
  MovieRequestItem,
  MovieRequestStatus,
  PaymentRequestRecord,
  Season,
  TopFanEntry,
  UserAccount,
  WalletTransaction,
  WatchProgressEntry,
} from './types';

let adminBearerToken: string | null = null;
let customerBearerToken: string | null = null;
let unauthorizedHandler: ((status: number) => void) | null = null;

export function setUnauthorizedHandler(handler: ((status: number) => void) | null): void {
  unauthorizedHandler = handler;
}

export function setAdminBearerToken(token: string | null): void {
  adminBearerToken = token ? token.trim() : null;
  setR2UploadAuthToken(adminBearerToken);
}

export function setCustomerBearerToken(token: string | null): void {
  customerBearerToken = token ? token.trim() : null;
}

export function logoutAuthSession(): void {
  adminBearerToken = null;
  customerBearerToken = null;
  setR2UploadAuthToken(null);
  clearStoredAuth();
  if (typeof fetch === 'function') {
    fetch('/api/logout', {
      method: 'POST',
      credentials: 'include',
      cache: 'no-store',
      headers: { 'X-Requested-With': 'XMLHttpRequest' },
    }).catch(() => undefined);
  }
}

export function getActiveBearerToken(): string | null {
  if (adminBearerToken) return adminBearerToken;
  if (customerBearerToken) return customerBearerToken;
  const stored = loadStoredAuth();
  if (stored?.token) {
    if (stored.isAdmin) {
      adminBearerToken = stored.token;
      setR2UploadAuthToken(stored.token);
    } else {
      customerBearerToken = stored.token;
    }
    return stored.token;
  }
  return null;
}

export function hasAdminBearerToken(): boolean {
  if (adminBearerToken) return true;
  const stored = loadStoredAuth();
  if (stored?.isAdmin) {
    if (stored.token) {
      adminBearerToken = stored.token;
      setR2UploadAuthToken(stored.token);
    }
    return true;
  }
  return false;
}

export function hasCustomerBearerToken(): boolean {
  return Boolean(customerBearerToken || loadStoredAuth()?.user);
}

function authHeaders(extra: Record<string, string> = {}): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'Cache-Control': 'no-cache, no-store',
    'X-Requested-With': 'XMLHttpRequest',
    ...extra,
  };
  const tok = getActiveBearerToken();
  if (tok && !headers.Authorization) {
    headers.Authorization = `Bearer ${tok}`;
  }
  return headers;
}

export async function apiFetch(
  input: string,
  init: RequestInit = {},
  options: { skipUnauthorizedRedirect?: boolean } = {}
): Promise<Response> {
  const headers = new Headers(init.headers || {});
  if (!headers.has('Cache-Control')) {
    headers.set('Cache-Control', 'no-cache, no-store');
  }
  if (!headers.has('X-Requested-With')) {
    headers.set('X-Requested-With', 'XMLHttpRequest');
  }
  const tok = getActiveBearerToken();
  if (tok && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${tok}`);
  }
  const res = await fetch(input, {
    ...init,
    credentials: 'include',
    cache: 'no-store',
    headers,
  });

  if (res.status === 401 && !options.skipUnauthorizedRedirect && (tok || loadStoredAuth()?.user)) {
    adminBearerToken = null;
    customerBearerToken = null;
    setR2UploadAuthToken(null);
    clearStoredAuth();
    unauthorizedHandler?.(401);
  }
  return res;
}

export interface MeUserPayload {
  id: string;
  name?: string;
  email: string;
  phone: string;
  role: 'admin' | 'customer';
  isAdmin: boolean;
  subscribed: boolean;
  plan: string | null;
  status: AccountStatus;
  expiry: number;
  subscription?: {
    active: boolean;
    plan: string | null;
    status: AccountStatus;
    expiry: number;
  };
}

export async function fetchCurrentMe(): Promise<{
  ok: boolean;
  status: number;
  user?: MeUserPayload;
  error?: string;
}> {
  const tok = getActiveBearerToken();
  try {
    const res = await apiFetch('/api/me', { method: 'GET' }, { skipUnauthorizedRedirect: true });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      token?: string;
      user?: MeUserPayload;
      error?: string;
    };
    if (res.status === 401) {
      adminBearerToken = null;
      customerBearerToken = null;
      setR2UploadAuthToken(null);
      clearStoredAuth();
      return { ok: false, status: 401, error: data.error || 'Session expired.' };
    }
    if (!res.ok || !data.ok || !data.user) {
      return {
        ok: false,
        status: res.status,
        error: data.error || `Session check returned HTTP ${res.status}.`,
      };
    }
    const resolvedTok = (data.token || tok || '').trim();
    if (data.user.isAdmin || data.user.role === 'admin') {
      if (resolvedTok) setAdminBearerToken(resolvedTok);
      saveStoredAuth(
        resolvedTok,
        {
          id: data.user.id || 'admin_primary',
          name: data.user.name || 'Admin',
          phone: data.user.phone || '',
          email: data.user.email || '',
          password: '',
          role: 'admin',
          subscribed: true,
          plan: 'Admin',
          status: 'approved',
          expiry: 0,
          createdAt: Date.now(),
        },
        true,
        true
      );
    } else {
      if (resolvedTok) setCustomerBearerToken(resolvedTok);
      saveStoredAuth(
        resolvedTok,
        {
          id: data.user.id,
          name: data.user.name,
          phone: data.user.phone,
          email: data.user.email,
          password: '',
          role: 'customer',
          subscribed: Boolean(data.user.subscribed),
          plan: data.user.plan,
          status: data.user.status || 'approved',
          expiry: Number(data.user.expiry || 0),
          createdAt: Date.now(),
        },
        false,
        true
      );
    }
    return { ok: true, status: res.status, user: data.user };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      error: err instanceof Error ? err.message : 'Network error checking session.',
    };
  }
}

export async function checkAdminServerStatus(): Promise<{
  configured: boolean;
  envLocked: boolean;
  authenticated: boolean;
}> {
  try {
    const res = await fetch('/api/admin/status', {
      method: 'GET',
      credentials: 'include',
      cache: 'no-store',
      headers: getActiveBearerToken() ? { Authorization: `Bearer ${getActiveBearerToken()}` } : {},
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

const RETRY_DELAY_MS = 2000;

export interface CatalogPaginationInfo {
  total: number;
  hasMore: boolean;
  nextOffset: number;
}

let sessionAllMovies: Movie[] = [];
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
  sessionAllMovies = [];
}

export async function loginAdmin(
  identifier: string,
  password: string,
  phone?: string,
  rememberMe = true
): Promise<{
  ok: boolean;
  token?: string;
  email?: string;
  phone?: string;
  user?: UserAccount;
  error?: string;
}> {
  const bodyJson = JSON.stringify({
    identifier,
    email: identifier.includes('@') ? identifier : undefined,
    phone: phone?.trim() || undefined,
    password,
    rememberMe,
  });

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch('/api/admin-login', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'Cache-Control': 'no-cache, no-store',
          'X-Requested-With': 'XMLHttpRequest',
        },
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
        user?: {
          id?: string;
          name?: string;
          email?: string;
          phone?: string;
          role?: 'admin';
          isAdmin?: boolean;
        };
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
      const adminUser: UserAccount = {
        id: data.user?.id || 'admin_primary',
        name: data.user?.name || 'Admin',
        email: data.user?.email || data.email || identifier,
        phone: data.user?.phone || data.phone || phone || '',
        password: '',
        role: 'admin',
        subscribed: true,
        plan: 'Admin',
        status: 'approved',
        expiry: 0,
        createdAt: Date.now(),
      };
      setAdminBearerToken(data.token);
      saveStoredAuth(data.token, adminUser, true, rememberMe);
      return {
        ok: true,
        token: data.token,
        email: adminUser.email,
        phone: adminUser.phone,
        user: adminUser,
      };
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
}> {
  const bodyJson = JSON.stringify({ phone, email, password, name });

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch('/api/customer-login', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'Cache-Control': 'no-cache, no-store',
          'X-Requested-With': 'XMLHttpRequest',
        },
        cache: 'no-store',
        body: bodyJson,
      });
      const contentType = (res.headers.get('content-type') || '').toLowerCase();
      const rawText = await res.text();
      if (contentType.includes('text/html') || rawText.trimStart().startsWith('<')) {
        if (attempt === 0) {
          await waitMs(RETRY_DELAY_MS);
          continue;
        }
        return {
          ok: false,
          error: 'Login service is temporarily unavailable. Please try again in a moment.',
        };
      }
      let data: {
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
      if (!res.ok || !data.ok || !data.user) {
        return { ok: false, error: data.error || `Customer login failed (HTTP ${res.status}).` };
      }
      if (data.token) {
        setCustomerBearerToken(data.token);
        saveStoredAuth(
          data.token,
          {
            ...data.user,
            password: '',
            createdAt: Date.now(),
          },
          false,
          true
        );
      }
      return { ok: true, token: data.token, user: data.user };
    } catch (err) {
      if (attempt === 0) {
        await waitMs(RETRY_DELAY_MS);
        continue;
      }
      const rawMsg = err instanceof Error ? err.message : '';
      const friendly =
        /failed to fetch|networkerror|load failed/i.test(rawMsg) || !rawMsg
          ? 'Network error connecting to sign-in server. Please check your connection and try again.'
          : rawMsg;
      return {
        ok: false,
        error: friendly,
      };
    }
  }
  return { ok: false, error: 'Unable to reach Customer login endpoint.' };
}

export async function updateAdminPassword(
  newPassword: string
): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await fetch('/api/admin/password', {
      method: 'POST',
      credentials: 'include',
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
  const clean = sanitizeAssetUrl(rawPoster);
  if (movieId === 'grace-abounding' && !clean) {
    return 'https://pub-479958c54a6249db913bbfa5a6ebb275.r2.dev/posters/grace-abounding.webp';
  }
  if (movieId === 'blood-river' && !clean) {
    return 'https://pub-479958c54a6249db913bbfa5a6ebb275.r2.dev/posters/blood-river.webp';
  }
  if (movieId === 'god-of-war' && !clean) {
    return 'https://pub-479958c54a6249db913bbfa5a6ebb275.r2.dev/posters/god-of-war.webp';
  }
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
  const badgesArr = parseMovieGenres(movie.badges);
  const sectionsArr = parseMovieGenres(movie.sections);
  return {
    ...movie,
    genres: effectiveGenres,
    genre: effectiveGenres.join(', '),
    categories: effectiveCategories,
    category: effectiveCategories.join(', '),
    ...(badgesArr.length > 0 ? { badges: badgesArr } : {}),
    ...(sectionsArr.length > 0 ? { sections: sectionsArr } : {}),
    country: typeof movie.country === 'string' ? movie.country.trim() : '',
    poster: normalizePosterUrl(movie.id, rawPoster),
    video: sanitizeAssetUrl(rawVideo),
    ...(movie.previewVideo ? { previewVideo: sanitizeAssetUrl(movie.previewVideo) } : {}),
    createdAt: Number(movie.createdAt || Date.now()),
  };
}

function sanitizePublicSettingsForClient(settings: AppSettings): Partial<AppSettings> {
  return {
    appName: settings.appName,
    logoUrl: sanitizeAssetUrl(settings.logoUrl) || BRAND_LOGO_URL,
    whatsappUrl: settings.whatsappUrl || '',
    telegramUrl: settings.telegramUrl || '',
    youtubeUrl: settings.youtubeUrl,
    facebookUrl: settings.facebookUrl,
    tiktokUrl: settings.tiktokUrl,
    socialLinks: settings.socialLinks,
    genreLine: settings.genreLine ?? DEFAULT_GENRE_LINE,
    categoryLine: settings.categoryLine ?? DEFAULT_CATEGORY_LINE,
    countryLine: settings.countryLine ?? DEFAULT_COUNTRY_LINE,
    paymentPlans: settings.paymentPlans,
    priceWeekly: settings.priceWeekly,
    priceMonthly: settings.priceMonthly,
    priceVip: settings.priceVip,
    priceVvip: settings.priceVvip,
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
  version?: number;
  updatedAt?: number;
  buildId?: string;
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
  requests?: MovieRequestItem[];
  notifications?: AppNotification[];
  trendingTodayIds?: { id: string; count: number }[];
  downloadCounts?: Record<string, number>;
  topFans?: TopFanEntry[];
}

export async function fetchAppVersion(): Promise<{
  ok: boolean;
  version: number;
  updatedAt: number;
  buildId?: string;
}> {
  try {
    const res = await fetch(`/api/version?t=${Date.now()}`, {
      method: 'GET',
      cache: 'no-store',
      headers: { 'Cache-Control': 'no-cache, no-store' },
    });
    if (!res.ok) return { ok: false, version: 0, updatedAt: 0 };
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      version?: number;
      updatedAt?: number;
      buildId?: string;
    };
    return {
      ok: Boolean(data.ok),
      version: Number(data.version || 0),
      updatedAt: Number(data.updatedAt || 0),
      buildId: data.buildId,
    };
  } catch {
    return { ok: false, version: 0, updatedAt: 0 };
  }
}

export async function requestPresignedDownloadUrl(
  videoUrlOrKey: string,
  fileName: string,
  itemId?: string
): Promise<{
  ok: boolean;
  status: number;
  downloadUrl?: string;
  requiresVvip?: boolean;
  error?: string;
}> {
  try {
    const params = new URLSearchParams({
      url: videoUrlOrKey,
      filename: fileName,
      t: String(Date.now()),
    });
    if (itemId) params.set('itemId', itemId);
    if (!/^https?:\/\//i.test(videoUrlOrKey)) {
      params.set('key', videoUrlOrKey);
    }
    const res = await apiFetch(`/api/download-url?${params.toString()}`, {
      method: 'GET',
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      downloadUrl?: string;
      requiresVvip?: boolean;
      error?: string;
    };
    if (!res.ok || !data.ok || !data.downloadUrl) {
      return {
        ok: false,
        status: res.status,
        requiresVvip: Boolean(data.requiresVvip),
        error: data.error || `Could not get download link (HTTP ${res.status}).`,
      };
    }
    return { ok: true, status: res.status, downloadUrl: data.downloadUrl };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      error: err instanceof Error ? err.message : 'Download link request failed.',
    };
  }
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
    requests?: MovieRequestItem[];
    notifications?: AppNotification[];
    trendingTodayIds?: { id: string; count: number }[];
    downloadCounts?: Record<string, number>;
    topFans?: TopFanEntry[];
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

  const mergedCategoryLine = mergeTagLines(
    typeof cloudSet.categoryLine === 'string' ? cloudSet.categoryLine : currentState.settings.categoryLine,
    DEFAULT_CATEGORIES_LIST
  );

  const resolvedSettings: AppSettings = {
    ...currentState.settings,
    ...cloudSet,
    logoUrl: sanitizeAssetUrl(cloudSet.logoUrl) || currentState.settings.logoUrl || BRAND_LOGO_URL,
    whatsappUrl: cloudSet.whatsappUrl ? normalizeSocialUrl(cloudSet.whatsappUrl, 'whatsapp') : '',
    telegramUrl: cloudSet.telegramUrl ? normalizeSocialUrl(cloudSet.telegramUrl, 'telegram') : '',
    youtubeUrl: cloudSet.youtubeUrl ? normalizeSocialUrl(cloudSet.youtubeUrl, 'youtube') : '',
    facebookUrl: cloudSet.facebookUrl ? normalizeSocialUrl(cloudSet.facebookUrl, 'facebook') : '',
    tiktokUrl: cloudSet.tiktokUrl ? normalizeSocialUrl(cloudSet.tiktokUrl, 'tiktok') : '',
    r2Endpoint:
      (cloudSet.r2Endpoint && sanitizeAssetUrl(cloudSet.r2Endpoint)) ||
      currentState.settings.r2Endpoint ||
      '',
    r2Links: mergedR2,
    genreLine: mergeTagLines(
      typeof cloudSet.genreLine === 'string' ? cloudSet.genreLine : currentState.settings.genreLine,
      DEFAULT_GENRES_LIST
    ),
    categoryLine: mergedCategoryLine,
    countryLine: mergeTagLines(
      typeof cloudSet.countryLine === 'string'
        ? cloudSet.countryLine
        : currentState.settings.countryLine,
      DEFAULT_COUNTRIES_LIST
    ),
    paymentPlans:
      Array.isArray(cloudSet.paymentPlans) && cloudSet.paymentPlans.length > 0
        ? cloudSet.paymentPlans
        : currentState.settings.paymentPlans,
    priceVvip:
      cloudSet.priceVvip !== undefined
        ? Number(cloudSet.priceVvip)
        : currentState.settings.priceVvip ?? 50000,
  };

  const resolvedBanners = Array.isArray(data.banners)
    ? data.banners.map((b) => ({ ...b, image: sanitizeAssetUrl(b.image) }))
    : currentState.banners;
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
    ...(Array.isArray(data.requests) ? { requests: data.requests } : {}),
    ...(Array.isArray(data.notifications) ? { notifications: data.notifications } : {}),
    ...(Array.isArray(data.trendingTodayIds) ? { trendingTodayIds: data.trendingTodayIds } : {}),
    ...(data.downloadCounts ? { downloadCounts: data.downloadCounts } : {}),
    ...(Array.isArray(data.topFans) ? { topFans: data.topFans } : {}),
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
      const res = await fetch(url, {
        method: 'GET',
        credentials: 'include',
        cache: 'no-store',
      });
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
    error: lastError || 'Failed to load catalog from server.',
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
    version?: number;
    onMoviesReady?: (patch: Partial<AppState>, pagination: CatalogPaginationInfo) => void;
  } = {}
): Promise<{
  ok: boolean;
  patch?: Partial<AppState>;
  pagination: CatalogPaginationInfo;
  version?: number;
  updatedAt?: number;
  fromCache: boolean;
  offlineMode?: boolean;
  overloaded?: boolean;
  error?: string;
}> {
  const limit = Math.max(1, Math.min(50, options.limit ?? 20));
  const offset = Math.max(0, options.offset ?? 0);

  if (options.isHomepage) {
    homepageFetchCount += 1;
  }

  let data: CatalogApiResponse | undefined;
  let busy = false;
  let lastErr: string | undefined;

  const params = new URLSearchParams({
    limit: String(limit),
    offset: String(offset),
    includeMeta: offset === 0 ? '1' : '0',
    t: String(Date.now()),
  });
  if (options.version) params.set('v', String(options.version));

  const apiRes = await fetchCatalogFromApiFallback(`/api/catalog?${params.toString()}`);
  if (apiRes.ok && apiRes.data) {
    data = apiRes.data;
  } else {
    const moviesFallback = await fetchCatalogFromApiFallback(
      `/api/movies?limit=${limit}&offset=${offset}&t=${Date.now()}`
    );
    if (moviesFallback.ok && moviesFallback.data) {
      data = moviesFallback.data;
    } else {
      busy = apiRes.busy || moviesFallback.busy;
      lastErr = moviesFallback.error || apiRes.error;
    }
  }

  if (!data) {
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
  sessionAllMovies = [];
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
    requests: data.requests,
    notifications: data.notifications,
    trendingTodayIds: data.trendingTodayIds,
    downloadCounts: data.downloadCounts,
    topFans: data.topFans,
  });

  return {
    ok: true,
    patch,
    pagination,
    version: data.version,
    updatedAt: data.updatedAt,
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

  if (sessionAllMovies.length > safeOffset) {
    const incoming = sessionAllMovies.slice(safeOffset, safeOffset + safeLimit);
    const seen = new Set(currentMovies.map((m) => m.id));
    const merged = [...currentMovies];
    for (const m of incoming) {
      if (!seen.has(m.id)) {
        seen.add(m.id);
        merged.push(m);
      }
    }
    const total = sessionAllMovies.length;
    const nextOffset = safeOffset + incoming.length;
    const hasMore = incoming.length > 0 && nextOffset < total;
    return { ok: true, movies: merged, pagination: { total, hasMore, nextOffset } };
  }

  const params = new URLSearchParams({
    limit: String(safeLimit),
    offset: String(safeOffset),
    includeMeta: '0',
    t: String(Date.now()),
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

  return {
    ok: true,
    movies: merged,
    pagination,
  };
}

let catalogSyncQueue: Promise<void> = Promise.resolve();

export async function syncStateChangesToServer(
  prev: AppState,
  next: AppState
): Promise<{ ok: boolean; version?: number; updatedAt?: number; error?: string }> {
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

  if (prev.seasons !== next.seasons) {
    const prevSeasonsMap = new Map(prev.seasons.map((s) => [s.id, s]));
    const nextSeasonIds = new Set(next.seasons.map((s) => s.id));
    const changedSeasons = next.seasons
      .filter((s) => {
        const old = prevSeasonsMap.get(s.id);
        return !old || JSON.stringify(old) !== JSON.stringify(s);
      })
      .map((s) => ({
        ...s,
        poster: sanitizeAssetUrl(s.poster) || s.poster || '',
      }));
    const deletedSeasonIds = prev.seasons
      .filter((s) => !nextSeasonIds.has(s.id))
      .map((s) => s.id);
    if (changedSeasons.length > 0) payload.changedSeasons = changedSeasons;
    if (deletedSeasonIds.length > 0) payload.deletedSeasonIds = deletedSeasonIds;
  }

  if (prev.episodes !== next.episodes) {
    const prevEpsMap = new Map(prev.episodes.map((ep) => [ep.id, ep]));
    const nextEpIds = new Set(next.episodes.map((ep) => ep.id));
    const changedEpisodes = next.episodes
      .filter((ep) => {
        const old = prevEpsMap.get(ep.id);
        return !old || JSON.stringify(old) !== JSON.stringify(ep);
      })
      .map((ep) => ({
        ...ep,
        video: sanitizeAssetUrl(ep.video) || ep.video || '',
      }));
    const deletedEpisodeIds = prev.episodes
      .filter((ep) => !nextEpIds.has(ep.id))
      .map((ep) => ep.id);
    if (changedEpisodes.length > 0) payload.changedEpisodes = changedEpisodes;
    if (deletedEpisodeIds.length > 0) payload.deletedEpisodeIds = deletedEpisodeIds;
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

  let resolveResult!: (val: { ok: boolean; version?: number; updatedAt?: number; error?: string }) => void;
  const resultPromise = new Promise<{ ok: boolean; version?: number; updatedAt?: number; error?: string }>((resolve) => {
    resolveResult = resolve;
  });

  catalogSyncQueue = catalogSyncQueue.then(async () => {
    try {
      const res = await apiFetch('/api/catalog/sync', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify(payload),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        version?: number;
        updatedAt?: number;
        error?: string;
      };
      if (!res.ok || !data.ok) {
        resolveResult({
          ok: false,
          error: data.error || `Could not save changes (HTTP ${res.status}).`,
        });
        return;
      }
      invalidateCatalogCache();
      resolveResult({ ok: true, version: data.version, updatedAt: data.updatedAt });
    } catch (err) {
      resolveResult({
        ok: false,
        error: err instanceof Error ? err.message : 'Server catalog sync failed.',
      });
    }
  });

  return resultPromise;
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

  const idStr = String(row.id);
  const refStr =
    typeof row.ref === 'string' && row.ref.trim()
      ? row.ref.trim()
      : idStr.replace(/[^a-zA-Z0-9]/g, '').slice(0, 6).toUpperCase();

  return {
    id: idStr,
    ref: refStr,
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
        credentials: 'include',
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
  const tok = getActiveBearerToken();
  if (!isAdmin && !tok) {
    return { ok: true, users: [], transactions: [], wallet: 0 };
  }

  const params = new URLSearchParams({ t: String(Date.now()) });
  const res = await fetchPaymentApi<{ rows?: PaymentRequestRecord[] }>(
    `/api/payment-requests?${params.toString()}`,
    {
      method: 'GET',
      headers: tok ? { Authorization: `Bearer ${tok}` } : {},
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
  ref?: string;
  user?: UserAccount;
  error?: string;
}> {
  const res = await fetchPaymentApi<{
    ref?: string;
    row?: PaymentRequestRecord;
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
  const mapped = mapPaymentRequestRowToUser(res.data.row);
  return {
    ok: true,
    status: res.status,
    ref: res.data.ref || mapped.ref,
    user: mapped,
  };
}

export async function checkPaymentStatusByPhoneAndRef(
  phone: string,
  ref: string
): Promise<{
  ok: boolean;
  found: boolean;
  status?: 'pending' | 'approved' | 'blocked' | 'expired' | 'failed';
  token?: string;
  user?: UserAccount;
  error?: string;
}> {
  const cleanPhone = phone.trim();
  const cleanRef = ref.trim();
  if (!cleanPhone || !cleanRef) {
    return {
      ok: false,
      found: false,
      error: 'Enter both your Phone Number and Ref code.',
    };
  }

  const params = new URLSearchParams({
    phone: cleanPhone,
    ref: cleanRef,
    t: String(Date.now()),
  });

  const res = await fetchPaymentApi<{
    found?: boolean;
    status?: 'pending' | 'approved' | 'blocked' | 'expired' | 'failed';
    token?: string;
    user?: {
      id?: string;
      name?: string;
      phone?: string;
      email?: string;
      plan?: string;
      expiry?: number;
    };
    payment?: PaymentRequestRecord;
    error?: string;
  }>(
    `/api/payment-requests/status?${params.toString()}`,
    { method: 'GET' },
    'Could not check payment status'
  );

  if (!res.ok || !res.data) {
    return {
      ok: false,
      found: false,
      error: res.error || 'Could not check payment status.',
    };
  }

  if (res.data.status === 'failed') {
    return {
      ok: true,
      found: true,
      status: 'failed',
      error:
        res.data.error ||
        'Your GosentePay transaction was cancelled or failed on your phone. Please try again.',
    };
  }

  if (!res.data.found || !res.data.payment) {
    return {
      ok: true,
      found: false,
      error: res.data.error || 'No payment found matching that Phone Number and Ref.',
    };
  }

  const mappedUser = mapPaymentRequestRowToUser(res.data.payment);
  const effectiveStatus = res.data.status || mappedUser.status || 'pending';

  if (effectiveStatus === 'approved' && res.data.token) {
    setCustomerBearerToken(res.data.token);
    const storedUser: UserAccount = {
      ...mappedUser,
      id: res.data.user?.id || mappedUser.id,
      name: res.data.user?.name || mappedUser.name,
      phone: res.data.user?.phone || mappedUser.phone,
      email: res.data.user?.email || mappedUser.email,
      role: 'customer',
      subscribed: true,
      plan: res.data.user?.plan || mappedUser.plan || 'VIP',
      status: 'approved',
      expiry: Number(res.data.user?.expiry || mappedUser.expiry || 0),
    };
    saveStoredAuth(res.data.token, storedUser, false, true);
    return {
      ok: true,
      found: true,
      status: 'approved',
      token: res.data.token,
      user: storedUser,
    };
  }

  return {
    ok: true,
    found: true,
    status: effectiveStatus,
    user: mappedUser,
    error: res.data.error,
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

export interface AdminIntegrationsView {
  r2: {
    accountId: string;
    accessKeyId: string;
    hasSecretKey: boolean;
    secretKeyMasked: string;
    bucketName: string;
    publicUrl: string;
    configured: boolean;
  };
  pesapal: {
    consumerKey: string;
    hasConsumerSecret: boolean;
    consumerSecretMasked: string;
    ipnId: string;
    environment: 'sandbox' | 'live';
    configured: boolean;
  };
  gosentepay: {
    apiKey: string;
    hasSecretKey: boolean;
    secretKeyMasked: string;
    callbackUrl: string;
    baseUrl: string;
    mode: 'test' | 'live';
    configured: boolean;
  };
  updatedAt: string;
}

const DEFAULT_GOSENTEPAY_VIEW = {
  apiKey: '',
  hasSecretKey: false,
  secretKeyMasked: '',
  callbackUrl: 'https://vjemma.site/api/gosentepay/callback',
  baseUrl: 'api.gosentepay.com',
  mode: 'test' as const,
  configured: false,
};

export async function fetchAdminIntegrations(): Promise<{
  ok: boolean;
  data?: AdminIntegrationsView;
  error?: string;
}> {
  try {
    const res = await apiFetch('/api/admin/integrations', {
      method: 'GET',
      headers: authHeaders(),
    });
    const parsed = (await res.json().catch(() => ({}))) as Partial<AdminIntegrationsView> & {
      ok?: boolean;
      error?: string;
    };
    if (!res.ok || !parsed.ok || !parsed.r2 || !parsed.pesapal) {
      return { ok: false, error: parsed.error || `Failed to load integrations (HTTP ${res.status}).` };
    }
    return {
      ok: true,
      data: {
        r2: parsed.r2,
        pesapal: parsed.pesapal,
        gosentepay: parsed.gosentepay || DEFAULT_GOSENTEPAY_VIEW,
        updatedAt: parsed.updatedAt || '',
      },
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to load integrations.',
    };
  }
}

export async function saveR2S3Settings(input: {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucketName: string;
  publicUrl: string;
}): Promise<{ ok: boolean; message?: string; data?: AdminIntegrationsView; error?: string }> {
  try {
    const res = await fetch('/api/admin/r2-settings', {
      method: 'POST',
      credentials: 'include',
      headers: authHeaders(),
      cache: 'no-store',
      body: JSON.stringify(input),
    });
    const parsed = (await res.json().catch(() => ({}))) as Partial<AdminIntegrationsView> & {
      ok?: boolean;
      message?: string;
      error?: string;
    };
    if (!res.ok || !parsed.ok) {
      return { ok: false, error: parsed.error || `Failed to save R2 settings (HTTP ${res.status}).` };
    }
    return {
      ok: true,
      message: parsed.message,
      data:
        parsed.r2 && parsed.pesapal
          ? {
              r2: parsed.r2,
              pesapal: parsed.pesapal,
              gosentepay: parsed.gosentepay || DEFAULT_GOSENTEPAY_VIEW,
              updatedAt: parsed.updatedAt || '',
            }
          : undefined,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Could not save R2 settings.',
    };
  }
}

export async function testR2S3Settings(input: {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucketName: string;
  publicUrl: string;
}): Promise<{
  ok: boolean;
  message?: string;
  corsConfigured?: boolean;
  data?: AdminIntegrationsView;
  error?: string;
}> {
  try {
    const res = await fetch('/api/admin/r2-test', {
      method: 'POST',
      credentials: 'include',
      headers: authHeaders(),
      cache: 'no-store',
      body: JSON.stringify(input),
    });
    const parsed = (await res.json().catch(() => ({}))) as Partial<AdminIntegrationsView> & {
      ok?: boolean;
      message?: string;
      corsConfigured?: boolean;
      error?: string;
    };
    if (!res.ok || !parsed.ok) {
      return { ok: false, error: parsed.error || `R2 connection test failed (HTTP ${res.status}).` };
    }
    return {
      ok: true,
      message: parsed.message,
      corsConfigured: parsed.corsConfigured,
      data:
        parsed.r2 && parsed.pesapal
          ? {
              r2: parsed.r2,
              pesapal: parsed.pesapal,
              gosentepay: parsed.gosentepay || DEFAULT_GOSENTEPAY_VIEW,
              updatedAt: parsed.updatedAt || '',
            }
          : undefined,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'R2 connection test failed.',
    };
  }
}

export async function savePesapalSettings(input: {
  consumerKey: string;
  consumerSecret: string;
  ipnId: string;
  environment: 'sandbox' | 'live';
}): Promise<{ ok: boolean; message?: string; data?: AdminIntegrationsView; error?: string }> {
  try {
    const res = await fetch('/api/admin/pesapal-settings', {
      method: 'POST',
      credentials: 'include',
      headers: authHeaders(),
      cache: 'no-store',
      body: JSON.stringify(input),
    });
    const parsed = (await res.json().catch(() => ({}))) as Partial<AdminIntegrationsView> & {
      ok?: boolean;
      message?: string;
      error?: string;
    };
    if (!res.ok || !parsed.ok) {
      return {
        ok: false,
        error: parsed.error || `Failed to save Pesapal settings (HTTP ${res.status}).`,
      };
    }
    return {
      ok: true,
      message: parsed.message,
      data:
        parsed.r2 && parsed.pesapal
          ? {
              r2: parsed.r2,
              pesapal: parsed.pesapal,
              gosentepay: parsed.gosentepay || DEFAULT_GOSENTEPAY_VIEW,
              updatedAt: parsed.updatedAt || '',
            }
          : undefined,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Could not save Pesapal settings.',
    };
  }
}

export async function testPesapalSettings(input: {
  consumerKey: string;
  consumerSecret: string;
  ipnId: string;
  environment: 'sandbox' | 'live';
}): Promise<{
  ok: boolean;
  message?: string;
  ipnId?: string;
  data?: AdminIntegrationsView;
  error?: string;
}> {
  try {
    const res = await fetch('/api/admin/pesapal-test', {
      method: 'POST',
      credentials: 'include',
      headers: authHeaders(),
      cache: 'no-store',
      body: JSON.stringify(input),
    });
    const parsed = (await res.json().catch(() => ({}))) as Partial<AdminIntegrationsView> & {
      ok?: boolean;
      message?: string;
      ipnId?: string;
      error?: string;
    };
    if (!res.ok || !parsed.ok) {
      return {
        ok: false,
        error: parsed.error || `Pesapal connection test failed (HTTP ${res.status}).`,
      };
    }
    return {
      ok: true,
      message: parsed.message,
      ipnId: parsed.ipnId,
      data:
        parsed.r2 && parsed.pesapal
          ? {
              r2: parsed.r2,
              pesapal: parsed.pesapal,
              gosentepay: parsed.gosentepay || DEFAULT_GOSENTEPAY_VIEW,
              updatedAt: parsed.updatedAt || '',
            }
          : undefined,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Pesapal connection test failed.',
    };
  }
}

export async function saveGosentePaySettings(input: {
  apiKey: string;
  secretKey: string;
  callbackUrl: string;
  baseUrl: string;
  mode: 'test' | 'live';
}): Promise<{ ok: boolean; message?: string; data?: AdminIntegrationsView; error?: string }> {
  try {
    const res = await fetch('/api/admin/gosentepay-settings', {
      method: 'POST',
      credentials: 'include',
      headers: authHeaders(),
      cache: 'no-store',
      body: JSON.stringify(input),
    });
    const parsed = (await res.json().catch(() => ({}))) as Partial<AdminIntegrationsView> & {
      ok?: boolean;
      message?: string;
      error?: string;
    };
    if (!res.ok || !parsed.ok) {
      return {
        ok: false,
        error: parsed.error || `Failed to save GosentePay settings (HTTP ${res.status}).`,
      };
    }
    return {
      ok: true,
      message: parsed.message,
      data:
        parsed.r2 && parsed.pesapal
          ? {
              r2: parsed.r2,
              pesapal: parsed.pesapal,
              gosentepay: parsed.gosentepay || DEFAULT_GOSENTEPAY_VIEW,
              updatedAt: parsed.updatedAt || '',
            }
          : undefined,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Could not save GosentePay settings.',
    };
  }
}

export async function testGosentePaySettings(input: {
  apiKey: string;
  secretKey: string;
  callbackUrl: string;
  baseUrl: string;
  mode: 'test' | 'live';
}): Promise<{
  ok: boolean;
  message?: string;
  data?: AdminIntegrationsView;
  error?: string;
}> {
  try {
    const res = await fetch('/api/admin/gosentepay-test', {
      method: 'POST',
      credentials: 'include',
      headers: authHeaders(),
      cache: 'no-store',
      body: JSON.stringify(input),
    });
    const parsed = (await res.json().catch(() => ({}))) as Partial<AdminIntegrationsView> & {
      ok?: boolean;
      message?: string;
      error?: string;
      details?: string;
    };
    if (!res.ok || !parsed.ok) {
      return {
        ok: false,
        error: parsed.error || 'GosentePay Not Working - Check Keys',
      };
    }
    return {
      ok: true,
      message: parsed.message || 'GosentePay Connected - Working',
      data:
        parsed.r2 && parsed.pesapal
          ? {
              r2: parsed.r2,
              pesapal: parsed.pesapal,
              gosentepay: parsed.gosentepay || DEFAULT_GOSENTEPAY_VIEW,
              updatedAt: parsed.updatedAt || '',
            }
          : undefined,
    };
  } catch {
    return {
      ok: false,
      error: 'GosentePay Not Working - Check Keys',
    };
  }
}

export async function initiateGosentePayDeposit(input: {
  planName: string;
  phone: string;
  amount: number;
  email?: string;
  name?: string;
}): Promise<{
  ok: boolean;
  ref?: string;
  transactionRef?: string;
  amount?: number;
  days?: number;
  message?: string;
  user?: UserAccount;
  error?: string;
}> {
  try {
    const res = await fetch('/api/gosentepay/deposit', {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest',
      },
      cache: 'no-store',
      body: JSON.stringify(input),
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      ref?: string;
      transactionRef?: string;
      amount?: number;
      days?: number;
      message?: string;
      row?: PaymentRequestRecord;
      error?: string;
    };
    if (!res.ok || !data.ok || !data.ref) {
      return {
        ok: false,
        error: data.error || `Could not start GosentePay payment (HTTP ${res.status}).`,
      };
    }
    return {
      ok: true,
      ref: data.ref,
      transactionRef: data.transactionRef,
      amount: data.amount,
      days: data.days,
      message: data.message,
      user: data.row ? mapPaymentRequestRowToUser(data.row) : undefined,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Could not connect to GosentePay payment service.',
    };
  }
}

export async function initiatePesapalPayment(input: {
  planName: string;
  phone: string;
  email?: string;
  name?: string;
}): Promise<{
  ok: boolean;
  redirectUrl?: string;
  orderTrackingId?: string;
  merchantReference?: string;
  user?: UserAccount;
  error?: string;
}> {
  try {
    const res = await fetch('/api/pesapal/initiate', {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest',
      },
      cache: 'no-store',
      body: JSON.stringify(input),
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      redirectUrl?: string;
      orderTrackingId?: string;
      merchantReference?: string;
      row?: PaymentRequestRecord;
      error?: string;
    };
    if (!res.ok || !data.ok || !data.redirectUrl) {
      return {
        ok: false,
        error: data.error || `Could not start Pesapal checkout (HTTP ${res.status}).`,
      };
    }
    return {
      ok: true,
      redirectUrl: data.redirectUrl,
      orderTrackingId: data.orderTrackingId,
      merchantReference: data.merchantReference,
      user: data.row ? mapPaymentRequestRowToUser(data.row) : undefined,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Could not connect to Pesapal payment service.',
    };
  }
}

export async function verifyPesapalPayment(
  orderTrackingId: string,
  merchantReference?: string
): Promise<{
  ok: boolean;
  approved: boolean;
  failed: boolean;
  statusDescription?: string;
  token?: string;
  user?: UserAccount;
  message?: string;
}> {
  try {
    const params = new URLSearchParams({
      orderTrackingId,
      t: String(Date.now()),
    });
    if (merchantReference) params.set('merchantReference', merchantReference);
    const res = await fetch(`/api/pesapal/verify?${params.toString()}`, {
      method: 'GET',
      credentials: 'include',
      cache: 'no-store',
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      approved?: boolean;
      failed?: boolean;
      statusDescription?: string;
      token?: string;
      row?: PaymentRequestRecord;
      message?: string;
      error?: string;
    };
    const mappedUser = data.row ? mapPaymentRequestRowToUser(data.row) : undefined;
    if (data.approved && data.token && mappedUser) {
      setCustomerBearerToken(data.token);
      saveStoredAuth(
        data.token,
        {
          ...mappedUser,
          role: 'customer',
          subscribed: true,
          status: 'approved',
        },
        false,
        true
      );
    }
    return {
      ok: Boolean(data.ok),
      approved: Boolean(data.approved),
      failed: Boolean(data.failed),
      statusDescription: data.statusDescription,
      token: data.token,
      user: mappedUser,
      message: data.message || data.error,
    };
  } catch (err) {
    return {
      ok: false,
      approved: false,
      failed: false,
      message: err instanceof Error ? err.message : 'Could not verify Pesapal payment.',
    };
  }
}

export async function fetchWatchProgress(mediaKey: string): Promise<number> {
  if (!mediaKey) return 0;
  try {
    const res = await fetch(`/api/watch-progress?mediaKey=${encodeURIComponent(mediaKey)}`, {
      method: 'GET',
      credentials: 'include',
      cache: 'no-store',
    });
    if (!res.ok) return 0;
    const data = (await res.json().catch(() => ({}))) as { timeSec?: number };
    return Number(data.timeSec || 0);
  } catch {
    return 0;
  }
}

export async function fetchWatchProgressList(): Promise<WatchProgressEntry[]> {
  try {
    const res = await fetch('/api/watch-progress/list', {
      method: 'GET',
      credentials: 'include',
      cache: 'no-store',
    });
    if (!res.ok) return [];
    const data = (await res.json().catch(() => ({}))) as { entries?: WatchProgressEntry[] };
    return Array.isArray(data.entries) ? data.entries : [];
  } catch {
    return [];
  }
}

export async function saveWatchProgress(
  mediaKey: string,
  timeSec: number,
  durationSec = 0,
  meta?: {
    itemId?: string;
    kind?: 'movie' | 'episode';
    seasonId?: string;
    episodeId?: string;
    episodeNumber?: number;
    title?: string;
    poster?: string;
  }
): Promise<void> {
  if (!mediaKey || !Number.isFinite(timeSec) || timeSec < 0) return;
  try {
    await fetch('/api/watch-progress', {
      method: 'POST',
      credentials: 'include',
      cache: 'no-store',
      headers: authHeaders(),
      body: JSON.stringify({ mediaKey, timeSec, durationSec, ...meta }),
    });
  } catch {
    // Non-fatal
  }
}

export async function fetchMyListApi(): Promise<string[]> {
  try {
    const res = await fetch('/api/my-list', {
      method: 'GET',
      credentials: 'include',
      cache: 'no-store',
    });
    if (!res.ok) return [];
    const data = (await res.json().catch(() => ({}))) as { items?: unknown[] };
    return Array.isArray(data.items) ? data.items.map((x) => String(x)).filter(Boolean) : [];
  } catch {
    return [];
  }
}

export async function toggleMyListApi(itemId: string): Promise<{
  ok: boolean;
  saved?: boolean;
  items?: string[];
  error?: string;
}> {
  try {
    const res = await fetch('/api/my-list/toggle', {
      method: 'POST',
      credentials: 'include',
      cache: 'no-store',
      headers: authHeaders(),
      body: JSON.stringify({ itemId }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      saved?: boolean;
      items?: string[];
      error?: string;
    };
    if (!res.ok || !data.ok) {
      return { ok: false, error: data.error || 'Failed to update My List.' };
    }
    return {
      ok: true,
      saved: Boolean(data.saved),
      items: Array.isArray(data.items) ? data.items : [],
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Network error.' };
  }
}

export async function postCommentApi(
  itemId: string,
  author: string,
  text: string
): Promise<{
  ok: boolean;
  comments?: CommentItem[];
  topFans?: TopFanEntry[];
  error?: string;
}> {
  try {
    const res = await fetch('/api/comments', {
      method: 'POST',
      credentials: 'include',
      cache: 'no-store',
      headers: authHeaders(),
      body: JSON.stringify({ itemId, author, text }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      comments?: CommentItem[];
      topFans?: TopFanEntry[];
      error?: string;
    };
    if (!res.ok || !data.ok) {
      return { ok: false, error: data.error || 'Failed to post comment.' };
    }
    return { ok: true, comments: data.comments || [], topFans: data.topFans };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Network error posting comment.' };
  }
}

export async function toggleCommentLikeApi(
  itemId: string,
  commentId?: string,
  index?: number
): Promise<{ ok: boolean; comments?: CommentItem[]; error?: string }> {
  try {
    const res = await fetch('/api/comments/like', {
      method: 'POST',
      credentials: 'include',
      cache: 'no-store',
      headers: authHeaders(),
      body: JSON.stringify({ itemId, commentId, index }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      comments?: CommentItem[];
      error?: string;
    };
    if (!res.ok || !data.ok) {
      return { ok: false, error: data.error || 'Failed to like comment.' };
    }
    return { ok: true, comments: data.comments || [] };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Network error liking comment.' };
  }
}

export async function adminDeleteCommentApi(
  itemId: string,
  commentId?: string,
  index?: number
): Promise<{ ok: boolean; comments?: CommentItem[]; error?: string }> {
  try {
    const res = await apiFetch('/api/comments', {
      method: 'DELETE',
      headers: authHeaders(),
      body: JSON.stringify({ itemId, commentId, index }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      comments?: CommentItem[];
      error?: string;
    };
    if (!res.ok || !data.ok) {
      return { ok: false, error: data.error || 'Failed to delete comment.' };
    }
    return { ok: true, comments: data.comments || [] };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Network error deleting comment.' };
  }
}

export async function fetchMovieRequestsApi(): Promise<MovieRequestItem[]> {
  try {
    const res = await fetch('/api/requests', {
      method: 'GET',
      credentials: 'include',
      cache: 'no-store',
    });
    if (!res.ok) return [];
    const data = (await res.json().catch(() => ({}))) as { requests?: MovieRequestItem[] };
    return Array.isArray(data.requests) ? data.requests : [];
  } catch {
    return [];
  }
}

export async function createMovieRequestApi(
  title: string,
  message: string,
  requesterName: string
): Promise<{ ok: boolean; requests?: MovieRequestItem[]; error?: string }> {
  try {
    const res = await fetch('/api/requests', {
      method: 'POST',
      credentials: 'include',
      cache: 'no-store',
      headers: authHeaders(),
      body: JSON.stringify({ title, message, requesterName }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      requests?: MovieRequestItem[];
      error?: string;
    };
    if (!res.ok || !data.ok) {
      return { ok: false, error: data.error || 'Failed to submit movie request.' };
    }
    return { ok: true, requests: data.requests || [] };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Failed to submit request.' };
  }
}

export async function toggleMovieRequestLikeApi(
  id: string
): Promise<{ ok: boolean; requests?: MovieRequestItem[]; error?: string }> {
  try {
    const res = await fetch(`/api/requests/${encodeURIComponent(id)}/like`, {
      method: 'POST',
      credentials: 'include',
      cache: 'no-store',
      headers: authHeaders(),
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      requests?: MovieRequestItem[];
      error?: string;
    };
    if (!res.ok || !data.ok) {
      return { ok: false, error: data.error || 'Failed to like request.' };
    }
    return { ok: true, requests: data.requests || [] };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Network error.' };
  }
}

export async function adminUpdateMovieRequestApi(
  id: string,
  status: MovieRequestStatus
): Promise<{ ok: boolean; requests?: MovieRequestItem[]; error?: string }> {
  try {
    const res = await apiFetch(`/api/requests/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: authHeaders(),
      body: JSON.stringify({ status }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      requests?: MovieRequestItem[];
      error?: string;
    };
    if (!res.ok || !data.ok) {
      return { ok: false, error: data.error || 'Failed to update request status.' };
    }
    return { ok: true, requests: data.requests || [] };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Network error.' };
  }
}

export async function adminDeleteMovieRequestApi(
  id: string
): Promise<{ ok: boolean; requests?: MovieRequestItem[]; error?: string }> {
  try {
    const res = await apiFetch(`/api/requests/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers: authHeaders(),
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      requests?: MovieRequestItem[];
      error?: string;
    };
    if (!res.ok || !data.ok) {
      return { ok: false, error: data.error || 'Failed to delete request.' };
    }
    return { ok: true, requests: data.requests || [] };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Network error.' };
  }
}

export async function fetchNotificationsApi(): Promise<{
  notifications: AppNotification[];
  comingSoonAlertIds: string[];
}> {
  try {
    const res = await fetch('/api/notifications', {
      method: 'GET',
      credentials: 'include',
      cache: 'no-store',
    });
    if (!res.ok) return { notifications: [], comingSoonAlertIds: [] };
    const data = (await res.json().catch(() => ({}))) as {
      notifications?: AppNotification[];
      comingSoonAlertIds?: string[];
    };
    return {
      notifications: Array.isArray(data.notifications) ? data.notifications : [],
      comingSoonAlertIds: Array.isArray(data.comingSoonAlertIds) ? data.comingSoonAlertIds : [],
    };
  } catch {
    return { notifications: [], comingSoonAlertIds: [] };
  }
}

export async function toggleComingSoonNotifyApi(
  movieId: string,
  title: string
): Promise<{ ok: boolean; subscribed?: boolean; comingSoonAlertIds?: string[]; error?: string }> {
  try {
    const res = await fetch('/api/coming-soon/notify', {
      method: 'POST',
      credentials: 'include',
      cache: 'no-store',
      headers: authHeaders(),
      body: JSON.stringify({ movieId, title }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      subscribed?: boolean;
      comingSoonAlertIds?: string[];
      error?: string;
    };
    if (!res.ok || !data.ok) {
      return { ok: false, error: data.error || 'Could not update Notify Me.' };
    }
    return {
      ok: true,
      subscribed: Boolean(data.subscribed),
      comingSoonAlertIds: Array.isArray(data.comingSoonAlertIds) ? data.comingSoonAlertIds : [],
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Network error.' };
  }
}

export async function recordDownloadStatApi(
  itemId: string,
  displayName?: string
): Promise<{
  trendingTodayIds?: { id: string; count: number }[];
  downloadCounts?: Record<string, number>;
  topFans?: TopFanEntry[];
}> {
  try {
    const res = await fetch('/api/stats/download', {
      method: 'POST',
      credentials: 'include',
      cache: 'no-store',
      headers: authHeaders(),
      body: JSON.stringify({ itemId, displayName }),
    });
    if (!res.ok) return {};
    return (await res.json().catch(() => ({}))) as {
      trendingTodayIds?: { id: string; count: number }[];
      downloadCounts?: Record<string, number>;
      topFans?: TopFanEntry[];
    };
  } catch {
    return {};
  }
}

export async function fetchUserCart(): Promise<string[]> {
  try {
    const res = await fetch('/api/user/cart', {
      method: 'GET',
      credentials: 'include',
      cache: 'no-store',
    });
    if (!res.ok) return [];
    const data = (await res.json().catch(() => ({}))) as { items?: unknown[] };
    return Array.isArray(data.items) ? data.items.map((x) => String(x)).filter(Boolean) : [];
  } catch {
    return [];
  }
}

export async function saveUserCart(items: string[]): Promise<void> {
  try {
    await fetch('/api/user/cart', {
      method: 'POST',
      credentials: 'include',
      cache: 'no-store',
      headers: authHeaders(),
      body: JSON.stringify({ items }),
    });
  } catch {
    // Non-fatal
  }
}

export interface PendingPesapalRef {
  orderTrackingId?: string;
  merchantReference?: string;
  planName?: string;
  createdAt?: number;
}

export async function fetchPesapalPendingServer(): Promise<PendingPesapalRef | null> {
  try {
    const res = await fetch('/api/pesapal/pending', {
      method: 'GET',
      credentials: 'include',
      cache: 'no-store',
    });
    if (!res.ok) return null;
    const data = (await res.json().catch(() => ({}))) as { pending?: PendingPesapalRef | null };
    return data.pending || null;
  } catch {
    return null;
  }
}

export async function savePesapalPendingServer(pending: PendingPesapalRef): Promise<void> {
  try {
    await fetch('/api/pesapal/pending', {
      method: 'POST',
      credentials: 'include',
      cache: 'no-store',
      headers: authHeaders(),
      body: JSON.stringify(pending),
    });
  } catch {
    // Non-fatal
  }
}

export async function clearPesapalPendingServer(): Promise<void> {
  try {
    await fetch('/api/pesapal/pending', {
      method: 'DELETE',
      credentials: 'include',
      cache: 'no-store',
      headers: authHeaders(),
    });
  } catch {
    // Non-fatal
  }
}

export async function triggerAdminCheckUpdates(): Promise<{
  ok: boolean;
  version?: number;
  buildId?: string;
  message?: string;
  error?: string;
}> {
  try {
    const res = await fetch('/api/admin/check-updates', {
      method: 'POST',
      credentials: 'include',
      cache: 'no-store',
      headers: authHeaders(),
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      version?: number;
      buildId?: string;
      message?: string;
      error?: string;
    };
    if (!res.ok || !data.ok) {
      return { ok: false, error: data.error || 'Could not check for updates.' };
    }
    return {
      ok: true,
      version: data.version,
      buildId: data.buildId,
      message: data.message,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Update check failed.',
    };
  }
}
