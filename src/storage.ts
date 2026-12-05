import { useEffect, useState } from 'react';
import type { AppSettings, AppState, UserAccount } from './types';

export const BRAND_LOGO_URL =
  'https://pub-479958c54a6249db913bbfa5a6ebb275.r2.dev/logo/vjemma-logo.webp';
export const WHATSAPP_DISPLAY_PHONE = '0776043203';
export const WHATSAPP_ADMIN_PHONE = '256776043203';
export const LOCKED_ADMIN_EMAIL = 'piwantonny@gmail.com';
export const DEFAULT_GENRES_LIST = [
  'Action',
  'Adventure',
  'Animation',
  'Comedy',
  'Crime',
  'Documentary',
  'Drama',
  'Family',
  'Fantasy',
  'History',
  'Horror',
  'Kids',
  'Musical',
  'Mystery',
  'Romance',
  'Sci-Fi',
  'Sport',
  'Thriller',
  'War',
  'Western',
  'Nollywood',
  'Bollywood',
  'Hollywood',
  'Ugandan Movies',
  'VJ Translated',
  'Korean Drama',
  'Chinese Drama',
  'Turkish Series',
  'Indian Series',
  'Anime',
] as const;

export const DEFAULT_CATEGORIES_LIST = [
  'New Releases',
  'Trending Now',
  'Top Rated',
  'Most Watched',
  'VJ Emma Exclusive',
  'Action Movies',
  'Comedy Movies',
  'Horror Movies',
  'Series & Seasons',
  'Live TV',
  'Coming Soon',
  'VIP Only',
] as const;

export const DEFAULT_GENRE_LINE = DEFAULT_GENRES_LIST.join(', ');
export const DEFAULT_CATEGORY_LINE = DEFAULT_CATEGORIES_LIST.join(', ');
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

export function mergeTagLines(savedLine: string | undefined, defaultsList: readonly string[]): string {
  const existing = savedLine ? parseGenreLine(savedLine, '') : [];
  const result: string[] = [];
  const seen = new Set<string>();
  for (const item of [...defaultsList, ...existing]) {
    const clean = item.trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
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

export function isVipLabel(label?: string): boolean {
  return (label || '').trim().toUpperCase().includes('VIP');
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
      whatsappUrl: 'https://wa.me/256776043203',
      youtubeUrl: '',
      facebookUrl: '',
      tiktokUrl: '',
      genreLine: DEFAULT_GENRE_LINE,
      categoryLine: DEFAULT_CATEGORY_LINE,
      movieTags: ['VIP'],
      paymentPlans: [
        { id: 'plan_weekly', name: 'Weekly', price: 5000, days: 7 },
        { id: 'plan_monthly', name: 'Monthly', price: 15000, days: 30 },
        { id: 'plan_vip', name: 'VIP', price: 30000, days: 30 },
      ],
      priceWeekly: 5000,
      priceMonthly: 15000,
      priceVip: 30000,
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
}

// Pure in-memory session mirror only; persistent auth lives in server HttpOnly cookies.
let memoryAuthRecord: StoredAuthRecord | null = null;

export function saveStoredAuth(
  token: string,
  user: UserAccount | null,
  isAdmin: boolean,
  _rememberMe = true
): void {
  memoryAuthRecord = {
    token,
    user: user ? ({ ...user, isAdmin } as UserAccount) : null,
    isAdmin,
  };
}

export function loadStoredAuth(): StoredAuthRecord | null {
  return memoryAuthRecord;
}

export function clearStoredAuth(): void {
  memoryAuthRecord = null;
}

export function loadState(): AppState {
  return createDefaultState();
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
  platformOrWhatsApp?: boolean | 'whatsapp' | 'youtube' | 'facebook' | 'tiktok'
): string {
  const val = (raw || '').trim();
  if (!val) return '';
  if (/^(javascript|vbscript|data):/i.test(val)) return '';
  const platform =
    platformOrWhatsApp === true
      ? 'whatsapp'
      : platformOrWhatsApp === false || !platformOrWhatsApp
        ? undefined
        : platformOrWhatsApp;

  if (platform === 'whatsapp' && /^[+\d\s()-]{7,20}$/.test(val)) {
    const digits = val.replace(/[^\d]/g, '');
    const intl = digits.startsWith('0') ? `256${digits.slice(1)}` : digits;
    return `https://wa.me/${intl}`;
  }
  if (/^https?:\/\//i.test(val)) return val;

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
  key: 'whatsapp' | 'youtube' | 'facebook' | 'tiktok';
  name: string;
  href: string;
  badgeClass: string;
}

export function getSocialPlatformItems(settings?: Partial<AppSettings>): SocialPlatformItem[] {
  const rawWhatsapp = settings?.whatsappUrl?.trim();
  return [
    {
      key: 'whatsapp',
      name: 'WhatsApp',
      href: normalizeSocialUrl(
        rawWhatsapp || `https://wa.me/${WHATSAPP_ADMIN_PHONE}`,
        'whatsapp'
      ),
      badgeClass: 'border-emerald-500/60 bg-emerald-950/60 text-emerald-300 hover:bg-emerald-900/70',
    },
    {
      key: 'youtube',
      name: 'YouTube',
      href: normalizeSocialUrl(settings?.youtubeUrl, 'youtube'),
      badgeClass: 'border-red-500/60 bg-red-950/60 text-red-300 hover:bg-red-900/70',
    },
    {
      key: 'facebook',
      name: 'Facebook',
      href: normalizeSocialUrl(settings?.facebookUrl, 'facebook'),
      badgeClass: 'border-blue-500/60 bg-blue-950/60 text-blue-300 hover:bg-blue-900/70',
    },
    {
      key: 'tiktok',
      name: 'TikTok',
      href: normalizeSocialUrl(settings?.tiktokUrl, 'tiktok'),
      badgeClass: 'border-[#d4af37]/70 bg-[#1a1326] text-[#f0cf65] hover:bg-[#6a0dad]/50',
    },
  ];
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
