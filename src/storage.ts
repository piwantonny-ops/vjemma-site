import { useEffect, useState } from 'react';
import type { AppSettings, AppState, UserAccount } from './types';

export const BRAND_LOGO_URL =
  'https://pub-479958c54a6249db913bbfa5a6ebb275.r2.dev/logo/vjemma-logo.webp';
export const SUPPORT_PHONE = '0776043203';

export const WHATSAPP_NUMBERS = [
  {
    rank: 1 as const,
    label: 'WhatsApp 1 (MAIN)',
    displayPhone: '0776043203',
    intlDigits: '256776043203',
    href: 'https://wa.me/256776043203',
  },
  {
    rank: 2 as const,
    label: 'WhatsApp 2 (SECOND)',
    displayPhone: '0779818746',
    intlDigits: '256779818746',
    href: 'https://wa.me/256779818746',
  },
] as const;

export const LOCKED_ADMIN_EMAIL = 'piwantonny@gmail.com';
export const POSTER_BADGES_LIST = [
  'NEW',
  'VJ EMMA EXCLUSIVE',
  'VVIP',
  'FREE',
  'LUO',
  'FULL HD',
  'DATA SAVER',
  'TRENDING',
  'HOT',
  'COMING SOON',
] as const;

export const HOMEPAGE_SECTIONS_LIST = [
  'Fresh by VJ Emma',
  'Just Added Today',
  'VJ Emma Exclusives',
  'VVIP Early Access',
  'Trending Now',
  'Top 10 This Week',
  'Free Movies',
  'Coming Soon',
] as const;

export const CATEGORY_GROUPS: readonly { group: string; items: readonly string[] }[] = [
  {
    group: 'Recency & Popularity',
    items: [
      'New Releases',
      'Just Added Today',
      'Added This Week',
      'Trending Now',
      'Top 10 Today',
      'Most Watched This Month',
      'All-Time Favorites',
      'Box Office Hits',
      'Viral Hits',
      'Blockbusters',
      'Fresh Drops',
      'Recently Updated',
      'Fan Favorites',
      'Staff Picks',
      'Hidden Gems',
    ],
  },
  {
    group: 'Quality & Format',
    items: [
      '4K Ultra HD',
      '1080p Full HD',
      '720p HD',
      'Blu-Ray Rips',
      'WEB-DL Releases',
      'Cam / Cinema Recordings',
      'High Frame Rate (60fps)',
      'Small Size / Data Saver',
      'Mobile Friendly',
      'Fast Download',
    ],
  },
  {
    group: 'Access & Translation',
    items: [
      'VJ Emma Exclusives',
      'VVIP Members Only',
      'Free to Watch',
      'Luo Translated',
      'Luo Dubbed Series',
      'English Original',
      'Swahili Dubbed',
      'Korean (K-Movies)',
      'Chinese / Mandarin',
      'Hindi / Bollywood',
      'Dual Audio',
    ],
  },
  {
    group: 'Industry',
    items: [
      'Hollywood',
      'Nollywood (Nigerian)',
      'Ugawood (Ugandan)',
      'Northern Uganda / Luo Cinema',
      'Wakaliwood Action',
      'South African Cinema',
      'Kenyan Films',
      'Bollywood',
      'South Indian / Tollywood',
      'Asian Cinema',
      'European Cinema',
      'Latin American Films',
    ],
  },
  {
    group: 'Themes',
    items: [
      'Based on a True Story',
      'Book Adaptations',
      'Video Game Movies',
      'Revenge & Vengeance',
      'Heists & Robberies',
      'Survival & Isolation',
      'Time Travel',
      'Post-Apocalyptic',
      'Zombie Outbreak',
      'Alien Invasion',
      'Artificial Intelligence',
      'Spy & Espionage',
      'Serial Killers',
      'Courtroom & Legal',
      'Prison Break',
      'Underdog Sports Stories',
      'High School & Teen',
      'Road Trip Movies',
      'Plot Twist Endings',
      'Tearjerkers',
    ],
  },
  {
    group: 'Mood & Occasion',
    items: [
      'Family Movie Night',
      'Date Night Picks',
      'Kids & Toddlers',
      'Late Night Thrills',
      'Weekend Binge',
      'Feel-Good Movies',
      'Mind-Bending Movies',
      'Edge-of-Your-Seat',
      'Short Movies (Under 90 Mins)',
      'Epic Length (Over 2.5 Hours)',
      'Oscar Winners',
      'Critically Acclaimed',
      'Cult Classics',
      '80s Retro',
      '90s Throwbacks',
      '2000s Nostalgia',
      'Holiday & Christmas',
      'Halloween Spooky Picks',
      "Valentine's Romance",
      'Coming Soon',
    ],
  },
] as const;

export const DEFAULT_GENRES_LIST = [
  'Action',
  'Adventure',
  'Animation',
  'Anime',
  'Biographical (Biopic)',
  'Buddy Cop',
  'Comedy',
  'Coming-of-Age',
  'Crime',
  'Cyberpunk',
  'Dark Comedy',
  'Disaster',
  'Documentary',
  'Drama',
  'Dystopian',
  'Erotic Thriller',
  'Espionage',
  'Experimental',
  'Family',
  'Fantasy',
  'Film Noir',
  'Folk Horror',
  'Found Footage',
  'Gangster / Mafia',
  'Historical',
  'Horror',
  'Independent (Indie)',
  'Kaiju / Monster',
  'Kung Fu / Martial Arts',
  'Medical Drama',
  'Melodrama',
  'Mockumentary',
  'Music / Concert',
  'Musical',
  'Mystery',
  'Neo-Noir',
  'Paranormal / Supernatural',
  'Political Thriller',
  'Psychological Horror',
  'Psychological Thriller',
  'Romantic Comedy (Rom-Com)',
  'Romance',
  'Satire',
  'Science Fiction (Sci-Fi)',
  'Slasher',
  'Space Opera',
  'Sports',
  'Superhero',
  'War / Military',
  'Western',
] as const;

export const DEFAULT_CATEGORIES_LIST: readonly string[] = CATEGORY_GROUPS.flatMap(
  (g) => g.items
);

export const DEFAULT_GENRE_LINE = DEFAULT_GENRES_LIST.join(', ');
export const DEFAULT_CATEGORY_LINE = DEFAULT_CATEGORIES_LIST.join(', ');
export const DEFAULT_COUNTRIES_LIST = [
  'Uganda',
  'Nigeria',
  'Kenya',
  'Tanzania',
  'Ghana',
  'South Africa',
  'United States',
  'United Kingdom',
  'India',
  'South Korea',
  'China',
  'Japan',
  'Turkey',
  'France',
  'Canada',
] as const;
export const DEFAULT_COUNTRY_LINE = DEFAULT_COUNTRIES_LIST.join(', ');
export const LIVE_SYNC_CHANNEL = 'vj_emma_live_sync';

export function parseGenreLine(line?: string, fallbackLine: string = DEFAULT_GENRE_LINE): string[] {
  const source = line !== undefined ? line : fallbackLine;
  const result: string[] = [];
  const seen = new Set<string>();
  for (const part of source.split(',')) {
    const clean = part.trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(clean);
  }
  return result;
}

export function parseCategoryLine(line?: string): string[] {
  return parseGenreLine(line, DEFAULT_CATEGORY_LINE);
}

export function parseCountryLine(line?: string): string[] {
  return parseGenreLine(line, DEFAULT_COUNTRY_LINE);
}

const REMOVED_LEGACY_TAGS = new Set(['vj translated']);

export function mergeTagLines(savedLine: string | undefined, defaultsList: readonly string[]): string {
  const existing = savedLine ? parseGenreLine(savedLine, '') : [];
  const result: string[] = [];
  const seen = new Set<string>();
  for (const item of [...defaultsList, ...existing]) {
    const clean = item.trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (REMOVED_LEGACY_TAGS.has(key)) continue;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(clean);
  }
  return result.join(', ');
}

export function parseMovieGenres(...sources: (string | string[] | undefined)[]): string[] {
  const tokens: string[] = [];
  for (const src of sources) {
    if (!src) continue;
    if (Array.isArray(src)) {
      for (const item of src) {
        if (typeof item === 'string') tokens.push(item);
      }
    } else if (typeof src === 'string') {
      tokens.push(...src.split(','));
    }
  }
  const result: string[] = [];
  const seen = new Set<string>();
  for (const part of tokens) {
    const clean = part.trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(clean);
  }
  return result;
}

export function getEffectivePosterBadges(item?: {
  label?: string;
  badges?: string[];
  category?: string;
  categories?: string[];
  sections?: string[];
}): string[] {
  if (!item) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  const add = (raw?: string) => {
    const clean = (raw || '').trim().toUpperCase();
    if (!clean || clean === 'VJ TRANSLATED') return;
    if (seen.has(clean)) return;
    seen.add(clean);
    out.push(clean);
  };

  if (Array.isArray(item.badges)) {
    for (const b of item.badges) add(b);
  }

  const labelUp = (item.label || '').trim().toUpperCase();
  if (labelUp.includes('VVIP')) add('VVIP');
  else if (labelUp === 'FREE' || labelUp === 'FREE MOVIES') add('FREE');

  const cats = parseMovieGenres(item.categories, item.category).map((c) => c.toLowerCase());
  const secs = Array.isArray(item.sections) ? item.sections.map((s) => s.toLowerCase()) : [];

  if (!seen.has('VVIP') && (cats.some((c) => c.includes('vvip')) || secs.some((s) => s.includes('vvip')))) {
    add('VVIP');
  }
  if (
    !seen.has('VVIP') &&
    !seen.has('FREE') &&
    (cats.some((c) => c === 'free' || c === 'free movies' || c === 'free to watch') ||
      secs.some((s) => s === 'free movies'))
  ) {
    add('FREE');
  }

  return out;
}

export function isVvipItem(item?: {
  label?: string;
  badges?: string[];
  category?: string;
  categories?: string[];
  sections?: string[];
}): boolean {
  if (!item) return false;
  if (Array.isArray(item.badges) && item.badges.some((b) => b.trim().toUpperCase().includes('VVIP'))) {
    return true;
  }
  const labelUp = (item.label || '').trim().toUpperCase();
  if (labelUp.includes('VVIP')) return true;
  if (Array.isArray(item.sections) && item.sections.some((s) => s.toLowerCase().includes('vvip'))) {
    return true;
  }
  const cats = parseMovieGenres(item.categories, item.category);
  return cats.some((c) => c.toLowerCase().includes('vvip'));
}

export function isFreeItem(item?: {
  label?: string;
  badges?: string[];
  category?: string;
  categories?: string[];
  sections?: string[];
}): boolean {
  if (!item) return false;
  if (isVvipItem(item)) return false;
  if (Array.isArray(item.badges) && item.badges.some((b) => b.trim().toUpperCase() === 'FREE')) {
    return true;
  }
  const labelUp = (item.label || '').trim().toUpperCase();
  if (labelUp === 'FREE' || labelUp === 'FREE MOVIES') return true;
  if (
    Array.isArray(item.sections) &&
    item.sections.some((s) => s.trim().toLowerCase() === 'free movies')
  ) {
    return true;
  }
  const cats = parseMovieGenres(item.categories, item.category);
  return cats.some((c) => {
    const low = c.toLowerCase();
    return low === 'free' || low === 'free movies' || low === 'free to watch';
  });
}

export function isVipLabel(label?: string): boolean {
  return (label || '').trim().toUpperCase().includes('VIP');
}

export function isVipOnlyItem(item?: {
  label?: string;
  badges?: string[];
  category?: string;
  categories?: string[];
  sections?: string[];
}): boolean {
  if (!item || isVvipItem(item)) return false;
  if (isVipLabel(item.label)) return true;
  const cats = parseMovieGenres(item.categories, item.category);
  return cats.some((c) => c.toLowerCase().includes('vip only'));
}

export function hasUserVvipAccess(
  user?: {
    role?: string;
    subscribed?: boolean;
    plan?: string | null;
    expiry?: number;
  } | null,
  isAdmin = false
): boolean {
  if (isAdmin || user?.role === 'admin') return true;
  if (!user || !user.subscribed || Number(user.expiry || 0) <= Date.now()) return false;
  return String(user.plan || '').toLowerCase().includes('vvip');
}

const LEGACY_R2_MEDIA_MAP: Record<string, string> = {
  '/assets/poster-1-2uyeHf5b.jpg':
    'https://pub-479958c54a6249db913bbfa5a6ebb275.r2.dev/posters/grace-abounding.webp',
  '/assets/aistudio/logo_c90328c3.jpg': BRAND_LOGO_URL,
  '/posters/grace-abounding.jpg':
    'https://pub-479958c54a6249db913bbfa5a6ebb275.r2.dev/posters/grace-abounding.webp',
  '/posters/blood-river.jpg':
    'https://pub-479958c54a6249db913bbfa5a6ebb275.r2.dev/posters/blood-river.webp',
  '/posters/god-of-war.jpg':
    'https://pub-479958c54a6249db913bbfa5a6ebb275.r2.dev/posters/god-of-war.webp',
  '/posters/immortal-world.jpg':
    'https://pub-479958c54a6249db913bbfa5a6ebb275.r2.dev/posters/immortal-world.webp',
  '/posters/immortal-world.webp':
    'https://pub-479958c54a6249db913bbfa5a6ebb275.r2.dev/posters/immortal-world.webp',
  '/posters/banner-true-luo.jpg':
    'https://pub-479958c54a6249db913bbfa5a6ebb275.r2.dev/banners/banner-true-luo.webp',
};

export async function resolveMediaUrl(ref?: string): Promise<string> {
  return sanitizeAssetUrl(ref);
}

export function useResolvedMedia(ref?: string): string {
  const [url, setUrl] = useState<string>(() => sanitizeAssetUrl(ref));

  useEffect(() => {
    setUrl(sanitizeAssetUrl(ref));
  }, [ref]);

  return url;
}

export function createDefaultState(): AppState {
  const parsedGenres = parseGenreLine(DEFAULT_GENRE_LINE);
  const parsedCategories = parseCategoryLine(DEFAULT_CATEGORY_LINE);
  return {
    wallet: 0,
    walletTransactions: [],
    clients: 0,
    users: [],
    movies: [],
    banners: [],
    seasons: [],
    episodes: [],
    liveTvChannels: [],
    categories: parsedCategories.map((name, idx) => ({ id: `cat_${idx}`, name })),
    genres: parsedGenres.map((name, idx) => ({ id: `gen_${idx}`, name })),
    likes: {},
    comments: {},
    adminEmail: LOCKED_ADMIN_EMAIL,
    adminPassword: '',
    currentUser: null,
    isAdminLoggedIn: false,
    settings: {
      appName: 'VJ EMMA - TRUE LIGHT PRODUCTION',
      logoUrl: BRAND_LOGO_URL,
      r2Endpoint: 'https://pub-479958c54a6249db913bbfa5a6ebb275.r2.dev',
      r2Links: ['https://pub-479958c54a6249db913bbfa5a6ebb275.r2.dev', '', '', '', ''],
      whatsappKey: '',
      socialLinks: '',
      whatsappUrl: '',
      telegramUrl: '',
      youtubeUrl: '',
      facebookUrl: '',
      tiktokUrl: '',
      genreLine: DEFAULT_GENRE_LINE,
      categoryLine: DEFAULT_CATEGORY_LINE,
      countryLine: DEFAULT_COUNTRY_LINE,
      movieTags: ['VIP', 'VVIP', 'FREE'],
      paymentPlans: [
        { id: 'plan_weekly', name: 'Weekly', price: 5000, days: 7 },
        { id: 'plan_monthly', name: 'Monthly', price: 15000, days: 30 },
        { id: 'plan_vip', name: 'VIP', price: 30000, days: 30 },
        { id: 'plan_vvip', name: 'VVIP', price: 50000, days: 30 },
      ],
      priceWeekly: 5000,
      priceMonthly: 15000,
      priceVip: 30000,
      priceVvip: 50000,
      showPosterLabel: true,
      showPosterRating: true,
      showPosterSocialBar: true,
      showPosterYear: true,
      showPosterActors: true,
      showPosterDescription: true,
    },
  };
}

export interface StoredAuthRecord {
  token: string;
  user: UserAccount | null;
  isAdmin: boolean;
  expiresAt?: number;
}

const AUTH_TOKEN_KEY = 'vjemma_token';
const AUTH_USER_KEY = 'vjemma_user';
const AUTH_ADMIN_KEY = 'vjemma_is_admin';
const AUTH_EXP_KEY = 'vjemma_auth_exp';
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
const ONE_DAY_MS = 24 * 60 * 60 * 1000;

let memoryAuthRecord: StoredAuthRecord | null = null;

export function saveStoredAuth(
  token: string,
  user: UserAccount | null,
  isAdmin: boolean,
  rememberMe = true
): void {
  const expiresAt = Date.now() + (rememberMe ? SEVEN_DAYS_MS : ONE_DAY_MS);
  const cleanUser = user ? ({ ...user, isAdmin } as UserAccount) : null;
  memoryAuthRecord = {
    token,
    user: cleanUser,
    isAdmin,
    expiresAt,
  };
  if (typeof window === 'undefined') return;
  try {
    const primary = rememberMe ? window.localStorage : window.sessionStorage;
    const secondary = rememberMe ? window.sessionStorage : window.localStorage;
    secondary.removeItem(AUTH_TOKEN_KEY);
    secondary.removeItem(AUTH_USER_KEY);
    secondary.removeItem(AUTH_ADMIN_KEY);
    secondary.removeItem(AUTH_EXP_KEY);

    if (token) {
      primary.setItem(AUTH_TOKEN_KEY, token);
    } else {
      primary.removeItem(AUTH_TOKEN_KEY);
    }
    if (cleanUser) {
      primary.setItem(AUTH_USER_KEY, JSON.stringify(cleanUser));
    } else {
      primary.removeItem(AUTH_USER_KEY);
    }
    primary.setItem(AUTH_ADMIN_KEY, isAdmin ? '1' : '0');
    primary.setItem(AUTH_EXP_KEY, String(expiresAt));
  } catch {
    // Non-fatal if storage quota/sandbox blocks storage
  }
}

export function loadStoredAuth(): StoredAuthRecord | null {
  if (typeof window !== 'undefined') {
    for (const store of [window.localStorage, window.sessionStorage]) {
      try {
        const token = (store.getItem(AUTH_TOKEN_KEY) || '').trim();
        const userRaw = store.getItem(AUTH_USER_KEY);
        const isAdminRaw = store.getItem(AUTH_ADMIN_KEY);
        const expRaw = Number(store.getItem(AUTH_EXP_KEY) || 0);
        if (!token && !userRaw) continue;
        if (expRaw > 0 && Date.now() > expRaw) {
          store.removeItem(AUTH_TOKEN_KEY);
          store.removeItem(AUTH_USER_KEY);
          store.removeItem(AUTH_ADMIN_KEY);
          store.removeItem(AUTH_EXP_KEY);
          continue;
        }
        const parsedUser = userRaw ? (JSON.parse(userRaw) as UserAccount) : null;
        const isAdmin =
          isAdminRaw === '1' ||
          parsedUser?.role === 'admin' ||
          Boolean((parsedUser as (UserAccount & { isAdmin?: boolean }) | null)?.isAdmin);
        const record: StoredAuthRecord = {
          token,
          user: parsedUser,
          isAdmin,
          expiresAt: expRaw || undefined,
        };
        memoryAuthRecord = record;
        return record;
      } catch {
        // Continue checking fallback store
      }
    }
  }
  if (memoryAuthRecord?.expiresAt && Date.now() > memoryAuthRecord.expiresAt) {
    memoryAuthRecord = null;
    return null;
  }
  return memoryAuthRecord;
}

export function clearStoredAuth(): void {
  memoryAuthRecord = null;
  if (typeof window === 'undefined') return;
  for (const store of [window.localStorage, window.sessionStorage]) {
    try {
      store.removeItem(AUTH_TOKEN_KEY);
      store.removeItem(AUTH_USER_KEY);
      store.removeItem(AUTH_ADMIN_KEY);
      store.removeItem(AUTH_EXP_KEY);
    } catch {
      // Non-fatal
    }
  }
}

export function loadState(): AppState {
  const base = createDefaultState();
  const stored = loadStoredAuth();
  if (stored?.token && stored.user) {
    const isAdmin = Boolean(stored.isAdmin || stored.user.role === 'admin');
    return {
      ...base,
      isAdminLoggedIn: isAdmin,
      currentUser: {
        id: stored.user.id,
        name: stored.user.name,
        phone: stored.user.phone || '',
        email: stored.user.email || '',
        role: isAdmin ? 'admin' : 'customer',
        subscribed: Boolean(stored.user.subscribed),
        plan: stored.user.plan ?? null,
        status: stored.user.status || 'approved',
        expiry: Number(stored.user.expiry || 0),
      },
    };
  }
  return base;
}

export function saveState(_state: AppState): void {
  try {
    if (typeof window !== 'undefined' && 'BroadcastChannel' in window) {
      const ch = new BroadcastChannel(LIVE_SYNC_CHANNEL);
      ch.postMessage({ type: 'state-updated', at: Date.now() });
      ch.close();
    }
  } catch {
    // Non-fatal
  }
}

export function sanitizeAssetUrl(raw?: string): string {
  const val = (raw || '').trim();
  if (!val) return '';
  if (/^(javascript|vbscript|data:text\/html):/i.test(val)) return '';
  if (LEGACY_R2_MEDIA_MAP[val]) return LEGACY_R2_MEDIA_MAP[val];
  if (
    val.startsWith('/') ||
    val.startsWith('blob:') ||
    val.startsWith('data:image/') ||
    /^https?:\/\//i.test(val)
  ) {
    return val;
  }
  if (/^[a-z0-9.-]+\.[a-z]{2,}(\/|$)/i.test(val)) {
    return `https://${val}`;
  }
  return '';
}

export function normalizeSocialUrl(
  raw?: string,
  platform?: 'whatsapp' | 'telegram' | 'youtube' | 'facebook' | 'tiktok'
): string {
  const val = (raw || '').trim();
  if (!val) return '';
  if (/^(javascript|vbscript|data):/i.test(val)) return '';
  if (/^https?:\/\//i.test(val)) return val;

  if (platform === 'whatsapp') {
    const digits = val.replace(/[^\d]/g, '');
    if (digits.length >= 9 && digits.length <= 15 && !val.includes('.')) {
      const normalized = digits.startsWith('0') ? `256${digits.slice(1)}` : digits;
      return `https://wa.me/${normalized}`;
    }
    return `https://${val.replace(/^\/+/, '')}`;
  }
  if (platform === 'telegram' && !val.includes('.') && !val.includes('/')) {
    const clean = val.replace(/^@/, '');
    return `https://t.me/${clean}`;
  }
  if (platform === 'youtube' && !val.includes('.') && !val.includes('/')) {
    const clean = val.startsWith('@') ? val : `@${val}`;
    return `https://www.youtube.com/${clean}`;
  }
  if (platform === 'tiktok' && !val.includes('.') && !val.includes('/')) {
    const clean = val.startsWith('@') ? val : `@${val}`;
    return `https://www.tiktok.com/${clean}`;
  }
  if (platform === 'facebook' && !val.includes('.') && !val.includes('/')) {
    const clean = val.replace(/^@/, '');
    return `https://www.facebook.com/${clean}`;
  }

  return `https://${val}`;
}

export interface SocialPlatformItem {
  key: 'whatsapp' | 'telegram' | 'tiktok' | 'facebook' | 'youtube';
  name: string;
  href: string;
  badgeClass: string;
}

export function getSocialPlatformItems(settings?: Partial<AppSettings>): SocialPlatformItem[] {
  return [
    {
      key: 'whatsapp',
      name: 'WhatsApp',
      href: normalizeSocialUrl(settings?.whatsappUrl, 'whatsapp'),
      badgeClass: 'border-[#25D366]/70 bg-[#0d2818] text-[#25D366] hover:bg-[#133b23]',
    },
    {
      key: 'telegram',
      name: 'Telegram',
      href: normalizeSocialUrl(settings?.telegramUrl, 'telegram'),
      badgeClass: 'border-sky-400/70 bg-sky-950/70 text-sky-300 hover:bg-sky-900/80',
    },
    {
      key: 'tiktok',
      name: 'TikTok',
      href: normalizeSocialUrl(settings?.tiktokUrl, 'tiktok'),
      badgeClass: 'border-[#d4af37]/70 bg-[#1a1326] text-[#f0cf65] hover:bg-[#6a0dad]/50',
    },
    {
      key: 'facebook',
      name: 'Facebook',
      href: normalizeSocialUrl(settings?.facebookUrl, 'facebook'),
      badgeClass: 'border-blue-500/60 bg-blue-950/60 text-blue-300 hover:bg-blue-900/70',
    },
    {
      key: 'youtube',
      name: 'YouTube',
      href: normalizeSocialUrl(settings?.youtubeUrl, 'youtube'),
      badgeClass: 'border-red-500/60 bg-red-950/60 text-red-300 hover:bg-red-900/70',
    },
  ];
}

export interface PendingPaymentMemo {
  phone: string;
  ref: string;
  planName: string;
  amount: number;
  days: number;
  createdAt: number;
}

let inMemoryPendingPayment: PendingPaymentMemo | null = null;

export function savePendingPaymentMemo(memo: PendingPaymentMemo): void {
  inMemoryPendingPayment = { ...memo };
}

export function loadPendingPaymentMemo(): PendingPaymentMemo | null {
  return inMemoryPendingPayment;
}

export function clearPendingPaymentMemo(): void {
  inMemoryPendingPayment = null;
}

export function sanitizeDownloadFileName(raw?: string): string {
  const clean = (raw || 'vj-emma-video.mp4')
    .split(/[\\/]/)
    .pop()
    ?.trim()
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .replace(/_+/g, '_')
    .slice(0, 140);
  if (!clean || clean === '.' || clean === '..') return 'vj-emma-video.mp4';
  return /\.[a-z0-9]{2,5}$/i.test(clean) ? clean : `${clean}.mp4`;
}

export function triggerDirectFileDownload(videoUrl: string, fileName: string): void {
  const trimmed = (videoUrl || '').trim();
  if (!trimmed || typeof document === 'undefined' || typeof window === 'undefined') return;

  const safeName = sanitizeDownloadFileName(fileName);
  let href = trimmed;

  if (!trimmed.startsWith('blob:') && !trimmed.startsWith('data:')) {
    try {
      const parsed = new URL(trimmed, window.location.href);
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return;
      if (parsed.origin !== window.location.origin) {
        href = `/api/download?url=${encodeURIComponent(parsed.toString())}&filename=${encodeURIComponent(safeName)}`;
      } else {
        href = parsed.toString();
      }
    } catch {
      return;
    }
  }

  const a = document.createElement('a');
  a.href = href;
  a.download = safeName;
  a.rel = 'noopener';
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  window.setTimeout(() => {
    if (a.parentNode) {
      a.parentNode.removeChild(a);
    }
  }, 1500);
}

export function triggerUrlDownloadOnly(downloadUrl: string, fileName: string): void {
  const cleanUrl = (downloadUrl || '').trim();
  if (!cleanUrl || typeof document === 'undefined' || typeof window === 'undefined') return;
  const safeName = sanitizeDownloadFileName(fileName);
  const a = document.createElement('a');
  a.href = cleanUrl;
  a.download = safeName;
  a.rel = 'noopener noreferrer';
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  window.setTimeout(() => {
    if (a.parentNode) {
      a.parentNode.removeChild(a);
    }
  }, 2000);
}
