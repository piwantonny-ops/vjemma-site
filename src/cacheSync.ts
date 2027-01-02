import { apiUrl } from './apiBase';

declare const __APP_BUILD_ID__: string | undefined;

let swRegistrationRef: ServiceWorkerRegistration | undefined;

export function getLocalAppBuildId(): string {
  try {
    return typeof __APP_BUILD_ID__ === 'string' && __APP_BUILD_ID__ ? __APP_BUILD_ID__ : 'vjemma-dev';
  } catch {
    return 'vjemma-dev';
  }
}

export function setSwRegistration(reg: ServiceWorkerRegistration | undefined): void {
  swRegistrationRef = reg;
}

const PRESERVED_IMAGE_CACHES = new Set([
  'r2-images-cache',
  'site-images-cache',
  'google-fonts-cache',
  'gstatic-fonts-cache',
]);

export function getSwRegistration(): ServiceWorkerRegistration | undefined {
  return swRegistrationRef;
}

export async function clearOldCachesAndCheckUpdates(clearAll = false): Promise<void> {
  try {
    if (typeof window !== 'undefined' && 'caches' in window) {
      const cacheKeys = await window.caches.keys();
      await Promise.all(
        cacheKeys.map((key) => {
          if (PRESERVED_IMAGE_CACHES.has(key)) {
            return Promise.resolve(false);
          }
          if (clearAll || key.includes('html') || key.includes('precache')) {
            return window.caches.delete(key);
          }
          return Promise.resolve(false);
        })
      );
    }
  } catch {
    // Ignore Cache Storage restrictions
  }

  try {
    if (swRegistrationRef) {
      await swRegistrationRef.update();
      if (clearAll && swRegistrationRef.waiting) {
        swRegistrationRef.waiting.postMessage({ type: 'SKIP_WAITING' });
      }
    } else if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg) {
        swRegistrationRef = reg;
        await reg.update();
        if (clearAll && reg.waiting) {
          reg.waiting.postMessage({ type: 'SKIP_WAITING' });
        }
      }
    }
  } catch {
    // Ignore offline SW check errors
  }
}

export async function fetchRemoteBuildId(): Promise<{
  buildId: string;
  assetVersion?: string;
}> {
  if (typeof fetch !== 'function') return { buildId: '' };
  try {
    const res = await fetch(`/version.json?t=${Date.now()}`, {
      method: 'GET',
      cache: 'no-store',
      headers: { 'Cache-Control': 'no-cache, no-store' },
    });
    if (res.ok) {
      const ct = (res.headers.get('content-type') || '').toLowerCase();
      if (ct.includes('json')) {
        const data = (await res.json().catch(() => null)) as {
          buildId?: string;
          assetVersion?: string;
        } | null;
        if (data?.buildId) {
          return {
            buildId: String(data.buildId).trim(),
            assetVersion: data.assetVersion ? String(data.assetVersion).trim() : undefined,
          };
        }
      }
    }
  } catch {
    // Fallback to /api/version below
  }

  try {
    const res = await fetch(apiUrl(`/api/version?t=${Date.now()}`), {
      method: 'GET',
      cache: 'no-store',
      headers: { 'Cache-Control': 'no-cache, no-store' },
    });
    if (res.ok) {
      const data = (await res.json().catch(() => null)) as { buildId?: string } | null;
      if (data?.buildId) return { buildId: String(data.buildId).trim() };
    }
  } catch {
    // Offline
  }
  return { buildId: '' };
}

export async function checkForAppBuildUpdate(): Promise<{
  updateAvailable: boolean;
  localBuildId: string;
  remoteBuildId: string;
  swWaiting: boolean;
}> {
  try {
    if (swRegistrationRef) {
      await swRegistrationRef.update();
    } else if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg) {
        swRegistrationRef = reg;
        await reg.update();
      }
    }
  } catch {
    // Non-fatal
  }

  const swWaiting = Boolean(swRegistrationRef?.waiting);
  const localBuildId = getLocalAppBuildId();
  const remote = await fetchRemoteBuildId();
  const buildChanged = Boolean(
    remote.buildId &&
      remote.buildId !== 'vjemma-dev' &&
      localBuildId !== 'vjemma-dev' &&
      remote.buildId !== localBuildId
  );

  return {
    updateAvailable: buildChanged || swWaiting,
    localBuildId,
    remoteBuildId: remote.buildId,
    swWaiting,
  };
}

