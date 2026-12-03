export const config = {
  runtime: 'edge',
};

const WORKER_BASE_URL = 'https://vjemma-upload.piwantonny.workers.dev';
const ALLOWED_MEDIA_HOSTS = new Set([
  'vjemma-upload.piwantonny.workers.dev',
]);

function sanitizeDownloadFileName(raw?: string | null): string {
  const base = String(raw || '')
    .split(/[\\/]/)
    .pop()
    ?.trim()
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .replace(/_+/g, '_')
    .slice(0, 140);
  if (!base || base === '.' || base === '..') return 'vj-emma-video.mp4';
  if (!/\.[a-z0-9]{2,5}$/i.test(base)) return `${base}.mp4`;
  return base;
}

function isDisallowedHostname(hostname: string): boolean {
  const host = hostname.trim().toLowerCase();
  if (!host) return true;
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.arpa')
  ) {
    return true;
  }
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return true;
  if (host.includes(':') || (host.startsWith('[') && host.endsWith(']'))) return true;
  return false;
}

function isSafePublicHttpsUrl(rawUrl: string): URL | null {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return null;
    if (parsed.username || parsed.password) return null;
    if (isDisallowedHostname(parsed.hostname)) return null;
    return parsed;
  } catch {
    return null;
  }
}

function isTrustedR2Host(hostname: string): boolean {
  const h = hostname.trim().toLowerCase();
  return (
    ALLOWED_MEDIA_HOSTS.has(h) ||
    h.endsWith('.r2.dev') ||
    h.endsWith('.r2.cloudflarestorage.com')
  );
}

async function isUrlPresentInCatalog(targetUrl: string): Promise<boolean> {
  const normalizedTarget = targetUrl.trim();
  const docs = [
    `${WORKER_BASE_URL}/file/vjemma_db_movies_v1.json`,
    `${WORKER_BASE_URL}/file/vjemma_db_series_v1.json`,
  ];

  for (const docUrl of docs) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 4500);
      const res = await fetch(docUrl, { signal: controller.signal });
      clearTimeout(timer);
      if (!res.ok) continue;
      const data = (await res.json()) as Record<string, unknown>;
      const collections = [
        data.items,
        data.movies,
        data.episodes,
      ];
      for (const list of collections) {
        if (!Array.isArray(list)) continue;
        for (const item of list) {
          if (!item || typeof item !== 'object') continue;
          const rec = item as Record<string, unknown>;
          for (const key of ['video', 'videoUrl', 'downloadUrl']) {
            if (typeof rec[key] === 'string' && rec[key].trim() === normalizedTarget) {
              return true;
            }
          }
        }
      }
    } catch {
      // Ignore individual lookup errors
    }
  }
  return false;
}

async function fetchWithSafeRedirects(
  initialUrl: URL,
  method: 'GET' | 'HEAD',
  rangeHeader: string | null
): Promise<Response> {
  let currentUrl = initialUrl;
  for (let hop = 0; hop < 4; hop++) {
    const reqHeaders = new Headers();
    if (rangeHeader) {
      reqHeaders.set('Range', rangeHeader);
    }
    const res = await fetch(currentUrl.toString(), {
      method,
      headers: reqHeaders,
      redirect: 'manual',
    });
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      if (!location) return res;
      const resolved = new URL(location, currentUrl.toString());
      const safeNext = isSafePublicHttpsUrl(resolved.toString());
      if (!safeNext) {
        throw new Error('Blocked unsafe redirect target.');
      }
      currentUrl = safeNext;
      continue;
    }
    return res;
  }
  throw new Error('Too many redirects while fetching video.');
}

export default async function handler(request: Request): Promise<Response> {
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204 });
  }

  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response(JSON.stringify({ ok: false, error: 'Method not allowed' }), {
      status: 405,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const reqUrl = new URL(request.url);
  const rawTarget = reqUrl.searchParams.get('url') || '';
  const safeName = sanitizeDownloadFileName(reqUrl.searchParams.get('filename'));
  const parsedTarget = isSafePublicHttpsUrl(rawTarget);

  if (!parsedTarget) {
    return new Response(JSON.stringify({ ok: false, error: 'Invalid video download URL.' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  if (!isTrustedR2Host(parsedTarget.hostname)) {
    const inCatalog = await isUrlPresentInCatalog(parsedTarget.toString());
    if (!inCatalog) {
      return new Response(JSON.stringify({ ok: false, error: 'Download URL not authorized.' }), {
        status: 403,
        headers: { 'Content-Type': 'application/json' },
      });
    }
  }

  const method = request.method === 'HEAD' ? 'HEAD' : 'GET';
  const rangeHeader = request.headers.get('range');

  try {
    let upstream = await fetchWithSafeRedirects(parsedTarget, method, rangeHeader);

    // Resilience: if R2 Worker root URL (/filename.mkv) returns worker status JSON instead of /file/filename.mkv,
    // or if R2 Worker returns JSON to HEAD requests, resolve via /file/ with GET Range probe for HEAD.
    const upstreamType = (upstream.headers.get('content-type') || '').toLowerCase();
    if (
      parsedTarget.hostname.toLowerCase() === 'vjemma-upload.piwantonny.workers.dev' &&
      upstreamType.includes('application/json')
    ) {
      const cleanKey = decodeURIComponent(
        parsedTarget.pathname.replace(/^\/file\//i, '').replace(/^\/+/, '')
      );
      const retryUrl = isSafePublicHttpsUrl(
        `${parsedTarget.origin}/file/${encodeURIComponent(cleanKey)}${parsedTarget.search}`
      );
      if (retryUrl) {
        if (method === 'HEAD') {
          const probe = await fetchWithSafeRedirects(retryUrl, 'GET', 'bytes=0-0');
          const probeType = (probe.headers.get('content-type') || '').toLowerCase();
          if ((probe.ok || probe.status === 206) && !probeType.includes('application/json')) {
            const headers = new Headers();
            headers.set(
              'Content-Disposition',
              `attachment; filename="${safeName}"; filename*=UTF-8''${encodeURIComponent(safeName)}`
            );
            headers.set('Content-Type', 'application/octet-stream');
            headers.set('X-Content-Type-Options', 'nosniff');
            headers.set('Cache-Control', 'private, no-store');
            const contentRange = probe.headers.get('content-range');
            const totalFromRange = contentRange?.split('/')[1];
            const len =
              totalFromRange && /^\d+$/.test(totalFromRange)
                ? totalFromRange
                : probe.status === 200
                  ? probe.headers.get('content-length')
                  : null;
            if (len) headers.set('Content-Length', len);
            const acceptRanges = probe.headers.get('accept-ranges');
            if (acceptRanges) headers.set('Accept-Ranges', acceptRanges);
            await probe.body?.cancel();
            return new Response(null, { status: 200, headers });
          }
          await probe.body?.cancel();
        } else {
          upstream = await fetchWithSafeRedirects(retryUrl, method, rangeHeader);
        }
      }
    }

    const finalType = (upstream.headers.get('content-type') || '').toLowerCase();
    if (
      (!upstream.ok && upstream.status !== 206) ||
      finalType.includes('text/html') ||
      finalType.includes('application/json')
    ) {
      return new Response(
        JSON.stringify({
          ok: false,
          error: 'Video file is currently unavailable for download.',
        }),
        {
          status: 404,
          headers: { 'Content-Type': 'application/json' },
        }
      );
    }

    const headers = new Headers();
    headers.set(
      'Content-Disposition',
      `attachment; filename="${safeName}"; filename*=UTF-8''${encodeURIComponent(safeName)}`
    );
    headers.set('Content-Type', 'application/octet-stream');
    headers.set('X-Content-Type-Options', 'nosniff');
    headers.set('Cache-Control', 'private, no-store');

    const contentLength = upstream.headers.get('content-length');
    if (contentLength) headers.set('Content-Length', contentLength);
    const contentRange = upstream.headers.get('content-range');
    if (contentRange) headers.set('Content-Range', contentRange);
    const acceptRanges = upstream.headers.get('accept-ranges');
    if (acceptRanges) headers.set('Accept-Ranges', acceptRanges);

    return new Response(method === 'HEAD' ? null : upstream.body, {
      status: upstream.status,
      headers,
    });
  } catch (err) {
    return new Response(
      JSON.stringify({
        ok: false,
        error: err instanceof Error ? err.message : 'Download stream failed.',
      }),
      {
        status: 502,
        headers: { 'Content-Type': 'application/json' },
      }
    );
  }
}
