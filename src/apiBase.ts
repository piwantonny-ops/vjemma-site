const RAW_API_BASE = (import.meta.env.VITE_API_BASE_URL || '').trim().replace(/\/+$/, '');

export const API_BASE_URL = RAW_API_BASE;

/**
 * Resolves a backend API path against `VITE_API_BASE_URL` when deployed as a
 * pure static frontend on Cloudflare Workers Static Assets (`vjemma-site2`),
 * or keeps a relative `/api/...` path in local dev preview.
 */
export function apiUrl(path: string): string {
  if (!path) return API_BASE_URL || '/';
  if (/^https?:\/\//i.test(path)) return path;
  const normalized = path.startsWith('/') ? path : `/${path}`;
  return API_BASE_URL ? `${API_BASE_URL}${normalized}` : normalized;
}
