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

export async function clearOldCachesAndCheckUpdates(clearAll = false): Promise<void> {
  try {
    if (typeof window !== 'undefined' && 'caches' in window) {
      const cacheKeys = await window.caches.keys();
      await Promise.all(
        cacheKeys.map((key) => {
          if (clearAll || !key.startsWith('workbox-precache-v2')) {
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

export async function fetchRemoteBuildId(): Promise<string> {
  if (typeof fetch !== 'function') return '';
  try {
    const res = await fetch(`/version.json?t=${Date.now()}`, {
      method: 'GET',
      cache: 'no-store',
      headers: { 'Cache-Control': 'no-cache, no-store' },
    });
    if (res.ok) {
      const ct = (res.headers.get('content-type') || '').toLowerCase();
      if (ct.includes('json')) {
        const data = (await res.json().catch(() => null)) as { buildId?: string } | null;
        if (data?.buildId) return String(data.buildId).trim();
      }
    }
  } catch {
    // Fallback to /api/version below
  }

  try {
    const res = await fetch(`/api/version?t=${Date.now()}`, {
      method: 'GET',
      cache: 'no-store',
      headers: { 'Cache-Control': 'no-cache, no-store' },
    });
    if (res.ok) {
      const data = (await res.json().catch(() => null)) as { buildId?: string } | null;
      if (data?.buildId) return String(data.buildId).trim();
    }
  } catch {
    // Offline
  }
  return '';
}

export async function checkForAppBuildUpdate(): Promise<{
  updateAvailable: boolean;
  localBuildId: string;
  remoteBuildId: string;
}> {
  const localBuildId = getLocalAppBuildId();
  const remoteBuildId = await fetchRemoteBuildId();
  const updateAvailable = Boolean(
    remoteBuildId &&
      remoteBuildId !== 'vjemma-dev' &&
      localBuildId !== 'vjemma-dev' &&
      remoteBuildId !== localBuildId
  );
  return { updateAvailable, localBuildId, remoteBuildId };
}
