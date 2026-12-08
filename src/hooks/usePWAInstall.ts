import { useEffect, useState } from 'react';

export interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

declare global {
  interface Window {
    __vjemmaDeferredInstallPrompt?: BeforeInstallPromptEvent | null;
    __vjemmaAppInstalled?: boolean;
  }
}

export type InstallPlatform = 'ios' | 'android' | 'desktop';

function detectStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    window.matchMedia('(display-mode: window-controls-overlay)').matches ||
    (window.navigator as unknown as { standalone?: boolean }).standalone === true ||
    document.referrer.startsWith('android-app://')
  );
}

function detectPlatform(): InstallPlatform {
  if (typeof window === 'undefined') return 'desktop';
  const ua = window.navigator.userAgent.toLowerCase();
  const isIOS =
    /iphone|ipad|ipod/.test(ua) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (isIOS) return 'ios';
  if (/android/.test(ua)) return 'android';
  return 'desktop';
}

let initialized = false;
let sharedPrompt: BeforeInstallPromptEvent | null = null;
let sharedInstalled = false;
const listeners = new Set<() => void>();

function notifyListeners() {
  for (const listener of Array.from(listeners)) {
    listener();
  }
}

function ensureGlobalListeners() {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;

  if (window.__vjemmaDeferredInstallPrompt) {
    sharedPrompt = window.__vjemmaDeferredInstallPrompt;
  }
  if (window.__vjemmaAppInstalled || detectStandalone()) {
    sharedInstalled = true;
  }

  window.addEventListener('beforeinstallprompt', (e: Event) => {
    e.preventDefault();
    sharedPrompt = e as BeforeInstallPromptEvent;
    window.__vjemmaDeferredInstallPrompt = sharedPrompt;
    notifyListeners();
  });

  window.addEventListener('vjemma:pwa-install-ready', () => {
    if (window.__vjemmaDeferredInstallPrompt) {
      sharedPrompt = window.__vjemmaDeferredInstallPrompt;
      notifyListeners();
    }
  });

  window.addEventListener('appinstalled', () => {
    sharedInstalled = true;
    sharedPrompt = null;
    window.__vjemmaAppInstalled = true;
    window.__vjemmaDeferredInstallPrompt = null;
    notifyListeners();
  });

  window.addEventListener('vjemma:pwa-installed', () => {
    sharedInstalled = true;
    sharedPrompt = null;
    notifyListeners();
  });

  try {
    const mq = window.matchMedia('(display-mode: standalone)');
    const onDisplayModeChange = (ev: MediaQueryListEvent) => {
      if (ev.matches) {
        sharedInstalled = true;
        sharedPrompt = null;
        notifyListeners();
      }
    };
    mq.addEventListener?.('change', onDisplayModeChange);
  } catch {
    // Non-fatal
  }
}

ensureGlobalListeners();

export function usePWAInstall() {
  const [, setTick] = useState(0);
  const [platform, setPlatform] = useState<InstallPlatform>(() => detectPlatform());

  useEffect(() => {
    ensureGlobalListeners();
    setPlatform(detectPlatform());
    const onSync = () => setTick((t) => t + 1);
    listeners.add(onSync);
    // Sync immediately in case an early event arrived right before mount
    onSync();
    return () => {
      listeners.delete(onSync);
    };
  }, []);

  const install = async (): Promise<'accepted' | 'dismissed' | 'unavailable'> => {
    const promptEvent = sharedPrompt || window.__vjemmaDeferredInstallPrompt || null;
    if (!promptEvent) return 'unavailable';

    sharedPrompt = null;
    window.__vjemmaDeferredInstallPrompt = null;
    notifyListeners();

    try {
      await promptEvent.prompt();
      const { outcome } = await promptEvent.userChoice;
      if (outcome === 'accepted') {
        sharedInstalled = true;
        window.__vjemmaAppInstalled = true;
        notifyListeners();
        return 'accepted';
      }
      return 'dismissed';
    } catch {
      return 'unavailable';
    }
  };

  const isInstalled = sharedInstalled || detectStandalone();
  const isInstallable = Boolean(sharedPrompt || (typeof window !== 'undefined' && window.__vjemmaDeferredInstallPrompt));

  return {
    isInstallable,
    isInstalled,
    isIOS: platform === 'ios',
    platform,
    install,
  };
}

export function useOnlineStatus() {
  const [isOnline, setIsOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  return isOnline;
}
