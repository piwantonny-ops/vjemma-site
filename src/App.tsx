import { useCallback, useEffect, useRef, useState } from 'react';
import { Film, Home, Radio, Search, Tv, User } from 'lucide-react';
import { AdminPanel } from './components/AdminPanel';
import { HomeView, LiveTvView, MoviesView, ProfileView, SearchView, SeriesView } from './components/CustomerViews';
import {
  AdminLoginPage,
  AuthModal,
  CommentsModal,
  InfoModal,
  MovieDetailsModal,
  PaymentCheckoutModal,
  PlansModal,
  PlayerModal,
  VipPaymentPopupModal,
} from './components/Modals';
import { OfflineIndicator } from './components/PWAInstallButton';
import {
  BRAND_LOGO_URL,
  isVipLabel,
  loadState,
  LOCKED_ADMIN_EMAIL,
  resolveMediaUrl,
  saveState,
  triggerDirectFileDownload,
  triggerUrlDownloadOnly,
} from './storage';
import { clearOldCachesAndCheckUpdates } from './cacheSync';
import {
  clearPesapalPendingServer,
  deletePaymentRequest,
  fetchAppVersion,
  fetchCurrentMe,
  fetchMoreMovies,
  fetchPaymentRequests,
  fetchPesapalPendingServer,
  fetchPublicCatalog,
  initiatePesapalPayment,
  insertPaymentRequest,
  loginAdmin,
  loginCustomer,
  logoutAuthSession,
  requestPresignedDownloadUrl,
  savePesapalPendingServer,
  setUnauthorizedHandler,
  syncStateChangesToServer,
  updatePaymentRequest,
  verifyPesapalPayment,
} from './apiClient';
import type {
  AppState,
  AppView,
  InfoModalType,
  LiveTvChannel,
  PendingPlan,
  PlayerMedia,
  Season,
  UserAccount,
} from './types';

function normalizePhoneMatchKey(phone?: string): string {
  const digits = (phone || '').replace(/\D+/g, '');
  if (!digits) return '';
  return digits.length >= 9 ? digits.slice(-9) : digits;
}

export default function App() {
  const [state, setState] = useState<AppState>(() => loadState());
  const [currentView, setCurrentView] = useState<AppView>('home');
  const [isAdminRoute, setIsAdminRoute] = useState<boolean>(() =>
    typeof window !== 'undefined' && window.location.pathname.toLowerCase().startsWith('/admin')
  );
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [pendingPlansAfterAuth, setPendingPlansAfterAuth] = useState(false);
  const [pendingVipTitle, setPendingVipTitle] = useState<string | undefined>(undefined);
  const [plansModalOpen, setPlansModalOpen] = useState(false);
  const [vipPopupOpen, setVipPopupOpen] = useState(false);
  const [vipPopupTitle, setVipPopupTitle] = useState<string | undefined>(undefined);
  const [pendingPlan, setPendingPlan] = useState<PendingPlan | null>(null);
  const [pendingCheckoutMode, setPendingCheckoutMode] = useState<'momo' | 'pesapal' | 'lookup'>('momo');
  const [pendingTargetMedia, setPendingTargetMedia] = useState<{
    kind: 'movie' | 'episode' | 'livetv';
    id: string;
    title: string;
  } | null>(null);
  const [detailsMovieId, setDetailsMovieId] = useState<string | null>(null);
  const [detailsSeasonId, setDetailsSeasonId] = useState<string | null>(null);
  const [activePlayerMedia, setActivePlayerMedia] = useState<PlayerMedia | null>(null);
  const [commentsMovieId, setCommentsMovieId] = useState<string | null>(null);
  const [infoModalType, setInfoModalType] = useState<InfoModalType | null>(null);
  const [adminEditMovieId, setAdminEditMovieId] = useState<string | null>(null);
  const [adminEditChannelId, setAdminEditChannelId] = useState<string | null>(null);
  const [isCatalogLoading, setIsCatalogLoading] = useState(() =>
    typeof window !== 'undefined' && window.location.pathname.toLowerCase().startsWith('/admin')
      ? false
      : true
  );
  const [hasMoreMovies, setHasMoreMovies] = useState(false);
  const [nextMoviesOffset, setNextMoviesOffset] = useState(0);
  const [isLoadingMoreMovies, setIsLoadingMoreMovies] = useState(false);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [isOfflineMode, setIsOfflineMode] = useState(false);
  const [retryCooldownSeconds, setRetryCooldownSeconds] = useState(0);
  const [paymentRequestsError, setPaymentRequestsError] = useState<string | null>(null);
  const [authLoading, setAuthLoading] = useState<boolean>(true);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<number>(() => Date.now());
  const latestStateRef = useRef<AppState>(state);
  latestStateRef.current = state;
  const initialMountFetchedRef = useRef(false);
  const isFetchingCatalogRef = useRef(false);
  const isLoadingMoreRef = useRef(false);
  const knownVersionRef = useRef<number>(0);
  const suppressNextLiveToastRef = useRef<boolean>(false);

  useEffect(() => {
    if (retryCooldownSeconds <= 0) return;
    const timer = window.setTimeout(() => {
      setRetryCooldownSeconds((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [retryCooldownSeconds]);

  const refreshCatalog = useCallback(
    async (options?: {
      bypassCache?: boolean;
      preferCacheFirst?: boolean;
      isHomepage?: boolean;
      limit?: number;
      version?: number;
    }) => {
      if (isFetchingCatalogRef.current && !options?.bypassCache) return false;
      isFetchingCatalogRef.current = true;
      try {
        const res = await fetchPublicCatalog(latestStateRef.current, {
          bypassCache: Boolean(options?.bypassCache),
          preferCacheFirst: Boolean(options?.preferCacheFirst),
          isHomepage: Boolean(options?.isHomepage),
          limit: options?.limit ?? 20,
          offset: 0,
          version: options?.version,
          onMoviesReady: (moviesPatch, pagination) => {
            setCatalogError(null);
            setIsOfflineMode(false);
            setHasMoreMovies(pagination.hasMore);
            setNextMoviesOffset(pagination.nextOffset);
            setState((prev) => {
              const next: AppState = {
                ...prev,
                ...moviesPatch,
              };
              latestStateRef.current = next;
              return next;
            });
            setIsCatalogLoading(false);
          },
        });
        if (!res.ok || !res.patch) {
          setIsOfflineMode(false);
          setCatalogError(
            res.overloaded
              ? 'Catalog service is busy right now. Please tap Retry.'
              : res.error || null
          );
          return false;
        }
        if (typeof res.version === 'number' && res.version > knownVersionRef.current) {
          knownVersionRef.current = res.version;
        }
        if (typeof res.updatedAt === 'number' && res.updatedAt > 0) {
          setLastUpdatedAt(res.updatedAt);
        } else {
          setLastUpdatedAt(Date.now());
        }
        setCatalogError(null);
        setIsOfflineMode(false);
        setHasMoreMovies(res.pagination.hasMore);
        setNextMoviesOffset(res.pagination.nextOffset);
        setState((prev) => {
          const next: AppState = {
            ...prev,
            ...res.patch,
            isAdminLoggedIn: prev.isAdminLoggedIn,
            currentUser: prev.currentUser,
            users: prev.users,
            wallet: prev.wallet,
            walletTransactions: prev.walletTransactions,
            adminEmail: prev.adminEmail,
            adminPassword: prev.adminPassword,
          };
          latestStateRef.current = next;
          return next;
        });
        return true;
      } finally {
        isFetchingCatalogRef.current = false;
      }
    },
    []
  );

  const handleLoadMoreMovies = useCallback(async () => {
    if (isLoadingMoreRef.current || !hasMoreMovies) return;
    isLoadingMoreRef.current = true;
    setIsLoadingMoreMovies(true);
    try {
      const res = await fetchMoreMovies(
        latestStateRef.current.movies,
        nextMoviesOffset,
        20
      );
      if (res.ok) {
        setHasMoreMovies(res.pagination.hasMore);
        setNextMoviesOffset(res.pagination.nextOffset);
        setState((prev) => {
          const next: AppState = {
            ...prev,
            movies: res.movies,
          };
          latestStateRef.current = next;
          return next;
        });
      }
    } finally {
      isLoadingMoreRef.current = false;
      setIsLoadingMoreMovies(false);
    }
  }, [hasMoreMovies, nextMoviesOffset]);

  const refreshPaymentRequests = useCallback(
    async (overrideLookup?: { phone?: string; email?: string; forceAdmin?: boolean }) => {
      const curUser = latestStateRef.current.currentUser;
      const isAdminSession = Boolean(overrideLookup?.forceAdmin || latestStateRef.current.isAdminLoggedIn);
      const lookup = isAdminSession
        ? { forceAdmin: true }
        : overrideLookup ||
          (curUser && curUser.role !== 'admin'
            ? { phone: curUser.phone, email: curUser.email }
            : undefined);
      let res = await fetchPaymentRequests(lookup);
      if (!res.ok && res.status === 401 && isAdminSession) {
        await new Promise((resolve) => window.setTimeout(resolve, 350));
        res = await fetchPaymentRequests(lookup);
      }
      if (!res.ok) {
        if (res.status === 401 && latestStateRef.current.isAdminLoggedIn) {
          logoutAuthSession();
          setState((prev) => ({
            ...prev,
            isAdminLoggedIn: false,
            currentUser: null,
          }));
          setToastMessage('Admin session expired. Please sign in again.');
        }
        setPaymentRequestsError(res.error || 'Could not load payment requests.');
        return false;
      }
    setPaymentRequestsError(null);
    const now = Date.now();
    const activeClientsCount = res.users.filter(
      (u) => u.status === 'approved' && u.subscribed && u.expiry > now
    ).length;

    setState((prev) => {
      let nextCurrentUser = prev.currentUser;
      let justApproved = false;
      if (prev.currentUser && prev.currentUser.role !== 'admin') {
        const curEmail = prev.currentUser.email.toLowerCase();
        const curPhone = prev.currentUser.phone;
        const curPhoneKey = normalizePhoneMatchKey(curPhone);
        const matches = res.users.filter(
          (u) =>
            (prev.currentUser?.id && u.id === prev.currentUser.id) ||
            (curEmail && u.email.toLowerCase() === curEmail) ||
            (curPhone &&
              (u.phone === curPhone ||
                (curPhoneKey && normalizePhoneMatchKey(u.phone) === curPhoneKey)))
        );
        if (matches.length > 0) {
          const blockedMatch = matches.find((u) => u.status === 'blocked');
          const activeMatch = matches.find(
            (u) => u.status === 'approved' && u.subscribed && u.expiry > now
          );
          const pendingMatch = matches.find((u) => u.status === 'pending');
          const bestMatch = blockedMatch || activeMatch || pendingMatch || matches[0];
          if (prev.currentUser.status === 'pending' && activeMatch) {
            justApproved = true;
          }
          nextCurrentUser = {
            ...prev.currentUser,
            id: bestMatch.id,
            name: bestMatch.name || prev.currentUser.name,
            subscribed: Boolean(activeMatch),
            plan: activeMatch ? activeMatch.plan : null,
            status: blockedMatch
              ? 'blocked'
              : activeMatch
                ? 'approved'
                : pendingMatch
                  ? 'pending'
                  : bestMatch.status,
            expiry: activeMatch ? activeMatch.expiry : 0,
          };
        }
      }

      const next: AppState = {
        ...prev,
        users: res.users,
        walletTransactions: res.transactions,
        wallet: res.wallet,
        clients: activeClientsCount,
        currentUser: nextCurrentUser,
      };
      latestStateRef.current = next;
      saveState(next);
      if (justApproved) {
        window.setTimeout(() => {
          setToastMessage('Payment approved! Full site access is now active.');
        }, 0);
      }
      return next;
    });
    return true;
  }, []);

  // FIX 4: Restore and verify stored JWT session via /api/me on page load (401 ONLY clears auth)
  useEffect(() => {
    setUnauthorizedHandler(() => {
      setState((prev) => {
        const next: AppState = {
          ...prev,
          isAdminLoggedIn: false,
          currentUser: null,
        };
        latestStateRef.current = next;
        saveState(next);
        return next;
      });
      setToastMessage('Session expired. Please sign in again.');
    });

    let cancelled = false;
    (async () => {
      try {
        const res = await fetchCurrentMe();
        if (cancelled) return;
        if (res.ok && res.user) {
          const u = res.user;
          setState((prev) => {
            const next: AppState = u.isAdmin
              ? {
                  ...prev,
                  isAdminLoggedIn: true,
                  adminEmail: u.email || prev.adminEmail || LOCKED_ADMIN_EMAIL,
                  currentUser: {
                    id: u.id || 'admin_primary',
                    name: u.name || 'Admin',
                    phone: u.phone || 'Admin',
                    email: u.email || LOCKED_ADMIN_EMAIL,
                    role: 'admin',
                    subscribed: true,
                    plan: 'Admin',
                    status: 'approved',
                    expiry: Date.now() + 365 * 86400000,
                  },
                }
              : {
                  ...prev,
                  isAdminLoggedIn: false,
                  currentUser: {
                    id: u.id,
                    name: u.name,
                    phone: u.phone,
                    email: u.email,
                    role: 'customer',
                    subscribed: Boolean(u.subscribed),
                    plan: u.plan,
                    status: u.status || 'approved',
                    expiry: Number(u.expiry || 0),
                  },
                };
            latestStateRef.current = next;
            saveState(next);
            return next;
          });
        } else if (res.status === 401) {
          // Only HTTP 401 clears stored token and redirects to Signin
          setState((prev) => {
            const next: AppState = {
              ...prev,
              isAdminLoggedIn: false,
              currentUser: null,
            };
            latestStateRef.current = next;
            saveState(next);
            return next;
          });
        }
        // On 403 or network/5xx error: keep hydrated local session rather than bouncing to Signin
      } finally {
        if (!cancelled) {
          setAuthLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
      setUnauthorizedHandler(null);
    };
  }, []);

  // FETCH MOVIES ONCE WHEN HOMEPAGE OPENS OR ADMIN AUTH IS VERIFIED (NEVER BEFORE AUTH CHECK FINISHES ON /admin)
  useEffect(() => {
    if (isAdminRoute && authLoading) return;
    if (isAdminRoute && !state.isAdminLoggedIn) {
      setIsCatalogLoading(false);
      return;
    }
    if (initialMountFetchedRef.current) return;
    initialMountFetchedRef.current = true;

    setIsCatalogLoading(true);
    let paymentTimer: number | undefined;
    refreshCatalog({ limit: 20, isHomepage: true }).finally(() => {
      setIsCatalogLoading(false);
      const curUser = latestStateRef.current.currentUser;
      if (curUser && curUser.role !== 'admin') {
        paymentTimer = window.setTimeout(() => {
          refreshPaymentRequests();
        }, 500);
      }
    });
    return () => {
      if (paymentTimer) window.clearTimeout(paymentTimer);
    };
  }, [isAdminRoute, authLoading, state.isAdminLoggedIn, refreshCatalog, refreshPaymentRequests]);

  // FIX 5: Instant real-time SSE (/api/live) + 10s /api/version fallback polling for zero-delay catalog sync
  useEffect(() => {
    if (typeof window === 'undefined') return;
    let es: EventSource | null = null;
    let reconnectTimer: number | undefined;
    let closed = false;

    const applyRemoteVersion = (incomingVersion: number, incomingUpdatedAt: number, isMutationEvent: boolean) => {
      if (!Number.isFinite(incomingVersion) || incomingVersion <= 0) return;
      if (incomingVersion <= knownVersionRef.current) return;

      const hadVersionBefore = knownVersionRef.current > 0;
      knownVersionRef.current = incomingVersion;
      if (incomingUpdatedAt > 0) {
        setLastUpdatedAt(incomingUpdatedAt);
      }

      if (isMutationEvent && hadVersionBefore) {
        if (suppressNextLiveToastRef.current) {
          suppressNextLiveToastRef.current = false;
        } else {
          setToastMessage('New update - VJ Emma just added something!');
        }
        refreshCatalog({
          bypassCache: true,
          version: incomingVersion,
          limit: Math.max(20, latestStateRef.current.movies.length || 20),
        });
        if (latestStateRef.current.isAdminLoggedIn) {
          refreshPaymentRequests({ forceAdmin: true });
        }
      }
    };

    const connectSse = () => {
      if (closed || typeof EventSource === 'undefined') return;
      try {
        es = new EventSource('/api/live');
        const handleSsePayload = (raw: string, fallbackType?: 'CONNECTED' | 'DATA_UPDATED') => {
          try {
            const payload = JSON.parse(raw || '{}') as {
              type?: string;
              version?: number;
              updatedAt?: number;
            };
            const kind = payload.type || fallbackType || 'DATA_UPDATED';
            if (kind === 'CONNECTED') {
              if (payload.version && payload.version > knownVersionRef.current) {
                const isMutation = knownVersionRef.current > 0;
                applyRemoteVersion(
                  Number(payload.version),
                  Number(payload.updatedAt || Date.now()),
                  isMutation
                );
              }
            } else if (kind === 'DATA_UPDATED') {
              applyRemoteVersion(
                Number(payload.version || knownVersionRef.current + 1),
                Number(payload.updatedAt || Date.now()),
                true
              );
            }
          } catch {
            // Ignore malformed SSE payload
          }
        };

        es.onmessage = (ev) => handleSsePayload(ev.data);
        es.addEventListener('CONNECTED', (ev) => handleSsePayload((ev as MessageEvent).data, 'CONNECTED'));
        es.addEventListener('DATA_UPDATED', (ev) => handleSsePayload((ev as MessageEvent).data, 'DATA_UPDATED'));
        es.onerror = () => {
          es?.close();
          es = null;
          if (!closed && !reconnectTimer) {
            reconnectTimer = window.setTimeout(() => {
              reconnectTimer = undefined;
              connectSse();
            }, 3000);
          }
        };
      } catch {
        // Fallback polling below keeps updates flowing even if EventSource fails
      }
    };

    connectSse();

    const versionPollInterval = window.setInterval(async () => {
      const info = await fetchAppVersion();
      if (info.ok && info.version > knownVersionRef.current) {
        const isMutation = knownVersionRef.current > 0;
        applyRemoteVersion(info.version, info.updatedAt || Date.now(), isMutation);
      }
    }, 10000);

    return () => {
      closed = true;
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      window.clearInterval(versionPollInterval);
      es?.close();
    };
  }, [refreshCatalog]);

  useEffect(() => {
    const onPopState = () => {
      setIsAdminRoute(window.location.pathname.toLowerCase().startsWith('/admin'));
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  useEffect(() => {
    document.title = 'VJ Emma - True Light Production | The Pride of Luo';
  }, []);

  // Preload active brand logo + first 3 movie posters cleanly for instant visual load
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const upsertPreload = (slot: string, href?: string) => {
      const clean = (href || '').trim();
      const existing = document.head.querySelector(`link[data-vjemma-preload="${slot}"]`) as HTMLLinkElement | null;
      if (!clean || !/^https?:\/\//i.test(clean)) {
        if (existing) existing.remove();
        return;
      }
      if (existing) {
        if (existing.href !== clean) existing.href = clean;
        return;
      }
      const link = document.createElement('link');
      link.rel = 'preload';
      link.as = 'image';
      link.href = clean;
      link.setAttribute('fetchpriority', 'high');
      link.setAttribute('data-vjemma-preload', slot);
      document.head.appendChild(link);
    };

    upsertPreload('logo', state.settings.logoUrl || BRAND_LOGO_URL);
    for (let i = 0; i < 3; i++) {
      upsertPreload(`poster-${i}`, state.movies[i]?.poster);
    }
  }, [state.settings.logoUrl, state.movies]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const trackingId =
      params.get('OrderTrackingId') ||
      params.get('orderTrackingId') ||
      '';
    const merchantRef =
      params.get('OrderMerchantReference') ||
      params.get('merchantReference') ||
      '';
    const isCallback = params.get('pesapal_callback') === '1' || Boolean(trackingId);
    if (!isCallback) return;

    try {
      window.history.replaceState({}, '', window.location.pathname || '/');
    } catch {
      // Ignore history API errors
    }

    let cancelled = false;
    setToastMessage('Confirming Pesapal payment...');

    (async () => {
      let resolvedTrackingId = trackingId;
      let resolvedMerchantRef = merchantRef;
      if (!resolvedTrackingId) {
        const pendingServer = await fetchPesapalPendingServer();
        if (cancelled) return;
        if (pendingServer) {
          resolvedTrackingId = pendingServer.orderTrackingId || '';
          resolvedMerchantRef = resolvedMerchantRef || pendingServer.merchantReference || '';
        }
      }
      if (!resolvedTrackingId) return;

      for (let attempt = 0; attempt < 4 && !cancelled; attempt++) {
        if (attempt > 0) {
          await new Promise((resolve) => window.setTimeout(resolve, 2500));
          if (cancelled) return;
        }

        const verification = await verifyPesapalPayment(resolvedTrackingId, resolvedMerchantRef || undefined);
        if (cancelled) return;

        if (verification.approved && verification.user) {
          void clearPesapalPendingServer();
          const approvedRow = verification.user;
          setState((prev) => {
            const nextCurrentUser = {
              id: approvedRow.id,
              name: approvedRow.name || prev.currentUser?.name,
              phone: approvedRow.phone || prev.currentUser?.phone || '',
              email: approvedRow.email || prev.currentUser?.email || '',
              role: 'customer' as const,
              subscribed: true,
              plan: approvedRow.plan || 'VIP',
              status: 'approved' as const,
              expiry: approvedRow.expiry > Date.now() ? approvedRow.expiry : Date.now() + Math.max(1, Number(approvedRow.pendingDays || 30)) * 86400000,
            };
            const existingIdx = prev.users.findIndex((u) => u.id === approvedRow.id);
            const nextUsers =
              existingIdx >= 0
                ? prev.users.map((u, idx) => (idx === existingIdx ? approvedRow : u))
                : [approvedRow, ...prev.users];
            const next: AppState = {
              ...prev,
              users: nextUsers,
              currentUser: nextCurrentUser,
            };
            latestStateRef.current = next;
            saveState(next);
            return next;
          });
          refreshPaymentRequests({ phone: approvedRow.phone, email: approvedRow.email });
          setToastMessage(verification.message || 'Pesapal payment confirmed! Whole site unlocked.');
          return;
        }

        if (verification.failed) {
          void clearPesapalPendingServer();
          setToastMessage(verification.message || 'Pesapal payment failed or was cancelled.');
          return;
        }
      }

      refreshPaymentRequests();
      setToastMessage('Pesapal payment is still confirming. Check Profile shortly to unlock.');
    })();

    return () => {
      cancelled = true;
    };
  }, [refreshPaymentRequests]);

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
  }, []);

  const handleRetryCatalog = useCallback(async () => {
    if (retryCooldownSeconds > 0) return;
    setRetryCooldownSeconds(30);

    setIsCatalogLoading(true);
    try {
      await refreshCatalog({ bypassCache: true, limit: 20 });
    } finally {
      setIsCatalogLoading(false);
    }
  }, [retryCooldownSeconds, refreshCatalog]);

  const handleManualRefresh = useCallback(async () => {
    await clearOldCachesAndCheckUpdates();
    setIsCatalogLoading(true);
    try {
      const tasks: Promise<unknown>[] = [refreshCatalog({ bypassCache: true, limit: 20 })];
      if (latestStateRef.current.isAdminLoggedIn || latestStateRef.current.currentUser) {
        tasks.push(refreshPaymentRequests());
      }
      const [updated] = await Promise.all(tasks);
      showToast(updated ? 'Updated with latest movies & series!' : 'Catalog is up to date.');
    } finally {
      setIsCatalogLoading(false);
    }
  }, [refreshCatalog, refreshPaymentRequests, showToast]);

  useEffect(() => {
    if (!toastMessage) return;
    const timer = window.setTimeout(() => setToastMessage(null), 3200);
    return () => window.clearTimeout(timer);
  }, [toastMessage]);

  const updateState = useCallback(
    (updater: (prev: AppState) => AppState): Promise<{ ok: boolean; error?: string }> => {
      const prev = latestStateRef.current;
      const next = updater(prev);
      latestStateRef.current = next;
      saveState(next);
      setState(next);
      if (next.isAdminLoggedIn) {
        suppressNextLiveToastRef.current = true;
      }
      return syncStateChangesToServer(prev, next).then((res) => {
        if (!res.ok) {
          if (next.isAdminLoggedIn) {
            showToast(`Save error: ${res.error || 'Could not sync to server'}`);
          }
          return { ok: false, error: res.error };
        }
        if (typeof res.version === 'number' && res.version > 0) {
          knownVersionRef.current = Math.max(knownVersionRef.current, res.version);
          if (typeof res.updatedAt === 'number' && res.updatedAt > 0) {
            setLastUpdatedAt(res.updatedAt);
          } else {
            setLastUpdatedAt(Date.now());
          }
          if (next.isAdminLoggedIn) {
            showToast('Saved! Live for all viewers.');
          }
        }
        return { ok: true };
      });
    },
    [showToast]
  );

  const switchView = useCallback(
    (viewName: AppView) => {
      if (viewName === 'admin') {
        try {
          window.history.pushState({}, '', '/admin');
        } catch {
          // Ignore pushState restrictions
        }
        setIsAdminRoute(true);
        if (state.isAdminLoggedIn) {
          setCurrentView('admin');
        }
        window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
        return;
      }

      if (isAdminRoute) {
        try {
          window.history.pushState({}, '', '/');
        } catch {
          // Ignore pushState restrictions
        }
        setIsAdminRoute(false);
      }

      setCurrentView(viewName);
      window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
    },
    [isAdminRoute, state.isAdminLoggedIn]
  );

  const paymentPlans =
    Array.isArray(state.settings.paymentPlans) && state.settings.paymentPlans.length > 0
      ? state.settings.paymentPlans
      : [
          {
            id: 'plan_weekly',
            name: 'Weekly',
            price: Number(state.settings.priceWeekly || 5000),
            days: 7,
          },
          {
            id: 'plan_monthly',
            name: 'Monthly',
            price: Number(state.settings.priceMonthly || 15000),
            days: 30,
          },
          {
            id: 'plan_vip',
            name: 'VIP',
            price: Number(state.settings.priceVip || 30000),
            days: 30,
          },
        ];

  const nowTs = Date.now();
  const curUserPhoneKey = normalizePhoneMatchKey(state.currentUser?.phone);
  const matchingCustomerRows =
    state.currentUser && state.currentUser.role !== 'admin'
      ? state.users.filter(
          (u) =>
            (state.currentUser?.id && u.id === state.currentUser.id) ||
            (state.currentUser?.email &&
              u.email.toLowerCase() === state.currentUser.email.toLowerCase()) ||
            (state.currentUser?.phone &&
              (u.phone === state.currentUser.phone ||
                (curUserPhoneKey && normalizePhoneMatchKey(u.phone) === curUserPhoneKey)))
        )
      : [];

  const blockedCustomerRow = matchingCustomerRows.find((u) => u.status === 'blocked');
  const activeApprovedRow = matchingCustomerRows.find(
    (u) => u.status === 'approved' && u.subscribed && u.expiry > nowTs
  );
  const pendingCustomerRow = matchingCustomerRows.find((u) => u.status === 'pending');
  const liveCustomerAccount =
    blockedCustomerRow || activeApprovedRow || pendingCustomerRow || matchingCustomerRows[0];

  const isBlocked = Boolean(
    state.currentUser &&
      state.currentUser.role !== 'admin' &&
      (blockedCustomerRow || state.currentUser.status === 'blocked')
  );

  const isPendingApproval = Boolean(
    state.currentUser &&
      state.currentUser.role !== 'admin' &&
      !isBlocked &&
      !activeApprovedRow &&
      (pendingCustomerRow ||
        (state.currentUser.status === 'pending' &&
          (!state.currentUser.subscribed || state.currentUser.expiry <= nowTs)))
  );

  const isSubscribed = Boolean(
    state.isAdminLoggedIn ||
      (state.currentUser &&
        !isBlocked &&
        (activeApprovedRow ||
          (!liveCustomerAccount &&
            state.currentUser.subscribed &&
            state.currentUser.expiry > nowTs)))
  );

  const handleHeaderAction = () => {
    if (state.isAdminLoggedIn) {
      switchView('admin');
      return;
    }
    if (state.currentUser) {
      switchView('profile');
      return;
    }
    setPendingPlansAfterAuth(false);
    setAuthModalOpen(true);
  };

  const handleAdminRefreshPaymentRequests = useCallback(async () => {
    await refreshPaymentRequests({ forceAdmin: true });
  }, [refreshPaymentRequests]);

  const handleAdminLoginSubmit = async (
    email: string,
    password: string,
    phone?: string,
    rememberMe = true
  ) => {
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !password) {
      showToast('Enter Admin Email or Phone Number and Password.');
      return;
    }

    // 1. Login checks credentials & persists 7-day HttpOnly session cookie on server
    const res = await loginAdmin(cleanEmail, password, phone, rememberMe);
    if (!res.ok) {
      showToast(res.error || 'Invalid Admin credentials.');
      return;
    }

    const adminUser = {
      id: res.user?.id || 'admin_primary',
      name: res.user?.name || 'Admin',
      phone: res.phone || 'Admin',
      email: res.email || LOCKED_ADMIN_EMAIL,
      role: 'admin' as const,
      subscribed: true,
      plan: 'Admin',
      status: 'approved' as const,
      expiry: Date.now() + 365 * 86400000,
    };
    const nextAdminState: AppState = {
      ...latestStateRef.current,
      adminEmail: adminUser.email || LOCKED_ADMIN_EMAIL,
      isAdminLoggedIn: true,
      currentUser: adminUser,
    };
    latestStateRef.current = nextAdminState;
    saveState(nextAdminState);
    setState(nextAdminState);
    setAuthLoading(false);
    setPendingPlansAfterAuth(false);
    setAuthModalOpen(false);
    setIsAdminRoute(true);
    setCurrentView('admin');
    showToast('Welcome Admin');

    // 2. Load dashboard catalog (with LIMIT) AFTER login succeeds
    if (latestStateRef.current.movies.length === 0) {
      initialMountFetchedRef.current = true;
      refreshCatalog({ limit: 20 });
    }
  };

  const handleAuthSubmit = async (phone: string, email: string, password: string) => {
    const cleanPhone = phone.trim();
    const cleanEmail = email.trim();
    if (!cleanPhone || !cleanEmail || !password) {
      showToast('Enter Phone, Email, and Password.');
      return;
    }

    const authRes = await loginCustomer(cleanPhone, cleanEmail, password);
    if (!authRes.ok || !authRes.user) {
      showToast(authRes.error || 'Customer sign-in failed.');
      return;
    }

    const signedInUser = authRes.user;
    const signedInRecordSubscribed = Boolean(signedInUser.subscribed);
    const signedInRecordPending = Boolean(
      signedInUser.status === 'pending' && !signedInRecordSubscribed
    );

    updateState((prev) => ({
      ...prev,
      isAdminLoggedIn: false,
      currentUser: {
        id: signedInUser.id,
        name: signedInUser.name,
        phone: signedInUser.phone,
        email: signedInUser.email,
        role: 'customer',
        subscribed: signedInRecordSubscribed,
        plan: signedInUser.plan,
        status: signedInUser.status,
        expiry: signedInUser.expiry,
      },
    }));

    const openPlansNow = pendingPlansAfterAuth;
    const queuedVipTitle = pendingVipTitle;
    setPendingPlansAfterAuth(false);
    setPendingVipTitle(undefined);
    setAuthModalOpen(false);
    refreshPaymentRequests({ phone: signedInUser.phone, email: signedInUser.email });
    showToast('Signed in successfully.');

    if (openPlansNow && !signedInRecordSubscribed) {
      if (signedInRecordPending) {
        showToast('Your MTN MoMo payment is pending Admin approval.');
        switchView('profile');
      } else if (queuedVipTitle) {
        setVipPopupTitle(queuedVipTitle);
        setVipPopupOpen(true);
      } else {
        setPlansModalOpen(true);
      }
    }
  };

  const handleLogout = () => {
    logoutAuthSession();
    const next: AppState = {
      ...latestStateRef.current,
      currentUser: null,
      isAdminLoggedIn: false,
    };
    latestStateRef.current = next;
    saveState(next);
    setState(next);
    setPendingPlansAfterAuth(false);
    setPendingVipTitle(undefined);
    setPlansModalOpen(false);
    setVipPopupOpen(false);
    setPendingPlan(null);
    showToast('Signed out.');
    setCurrentView('home');
  };

  const recordMomoOrder = async (
    planObj: PendingPlan,
    phone: string,
    email = '',
    method = 'momo_pay',
    name?: string
  ): Promise<{ ok: boolean; paymentId?: string; ref?: string; error?: string }> => {
    const cleanPhone = phone.trim();
    const cleanEmail = email.trim();
    const cleanPhoneKey = normalizePhoneMatchKey(cleanPhone);
    if (!cleanPhone) {
      const msg = 'Enter your phone number first.';
      showToast(msg);
      return { ok: false, error: msg };
    }

    const existingBlocked = state.users.find(
      (u) =>
        (u.phone === cleanPhone ||
          (cleanPhoneKey && normalizePhoneMatchKey(u.phone) === cleanPhoneKey) ||
          (cleanEmail && u.email.toLowerCase() === cleanEmail.toLowerCase())) &&
        u.status === 'blocked'
    );
    if (existingBlocked) {
      const msg = 'This account has been blocked by Admin.';
      showToast(msg);
      return { ok: false, error: msg };
    }

    const insertRes = await insertPaymentRequest({
      client_name: name?.trim() || undefined,
      client_phone: cleanPhone,
      email: cleanEmail,
      plan: planObj.planName,
      amount: Number(planObj.amount),
      days: Math.max(1, Number(planObj.days || 1)),
      method: method || 'momo_pay',
      status: 'pending',
      expiry: 0,
    });

    if (!insertRes.ok || !insertRes.user) {
      const errMsg = insertRes.error || 'Could not save payment request.';
      setPaymentRequestsError(errMsg);
      showToast(`Payment submit failed: ${errMsg}`);
      return { ok: false, error: errMsg };
    }

    const savedRow = insertRes.user;
    setPaymentRequestsError(null);

    setState((prev) => {
      const nextTx = {
        id: `tx_${savedRow.id}`,
        name: savedRow.name,
        phone: savedRow.phone,
        email: savedRow.email,
        plan: savedRow.pendingPlan || planObj.planName,
        amount: Number(savedRow.pendingAmount || planObj.amount),
        method: savedRow.paymentMethod || 'momo_pay',
        status: 'pending' as const,
        createdAt: savedRow.createdAt || Date.now(),
      };
      const hasActive = Boolean(
        prev.currentUser &&
          prev.currentUser.role !== 'admin' &&
          prev.currentUser.subscribed &&
          (prev.currentUser.expiry || 0) > Date.now()
      );
      const nextCurrent =
        prev.currentUser && prev.currentUser.role !== 'admin'
          ? {
              ...prev.currentUser,
              id: savedRow.id,
              phone: savedRow.phone,
              subscribed: hasActive,
              status: hasActive ? ('approved' as const) : ('pending' as const),
            }
          : {
              id: savedRow.id,
              name: savedRow.name,
              phone: savedRow.phone,
              email: savedRow.email,
              role: 'customer' as const,
              subscribed: false,
              plan: null,
              status: 'pending' as const,
              expiry: 0,
            };

      const next: AppState = {
        ...prev,
        users: [savedRow, ...prev.users],
        walletTransactions: [nextTx, ...(prev.walletTransactions || [])],
        currentUser: nextCurrent,
      };
      latestStateRef.current = next;
      saveState(next);
      return next;
    });

    refreshPaymentRequests({ phone: cleanPhone, email: cleanEmail });
    showToast('Payment saved! Waiting for Admin approval...');
    return {
      ok: true,
      paymentId: savedRow.id,
      ref: savedRow.ref,
    };
  };

  const handleSubmitMomoPayment = async (
    phone: string,
    email = '',
    method = 'momo_pay',
    name?: string
  ): Promise<{ ok: boolean; paymentId?: string; ref?: string; error?: string }> => {
    if (!pendingPlan) {
      return { ok: false, error: 'No subscription plan selected.' };
    }
    return recordMomoOrder(pendingPlan, phone, email, method, name);
  };

  const handlePaymentApproved = useCallback(
    (approvedUser: UserAccount) => {
      const effectiveExpiry =
        approvedUser.expiry > Date.now()
          ? approvedUser.expiry
          : Date.now() + Math.max(1, Number(approvedUser.pendingDays || 30)) * 86400000;
      setState((prev) => {
        const nextCurrentUser = {
          id: approvedUser.id,
          ref: approvedUser.ref,
          name: approvedUser.name || prev.currentUser?.name,
          phone: approvedUser.phone || prev.currentUser?.phone || '',
          email: approvedUser.email || prev.currentUser?.email || '',
          role: 'customer' as const,
          subscribed: true,
          plan: approvedUser.plan || 'VIP',
          status: 'approved' as const,
          expiry: effectiveExpiry,
        };
        const existingIdx = prev.users.findIndex((u) => u.id === approvedUser.id);
        const nextUsers =
          existingIdx >= 0
            ? prev.users.map((u, idx) => (idx === existingIdx ? approvedUser : u))
            : [approvedUser, ...prev.users];
        const next: AppState = {
          ...prev,
          users: nextUsers,
          currentUser: nextCurrentUser,
        };
        latestStateRef.current = next;
        saveState(next);
        return next;
      });
    },
    []
  );

  const handlePesapalPayment = async (
    phone: string,
    email = '',
    name?: string
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!pendingPlan) {
      return { ok: false, error: 'No subscription plan selected.' };
    }
    const cleanPhone = phone.trim();
    const cleanEmail = email.trim();
    const res = await initiatePesapalPayment({
      planName: pendingPlan.planName,
      phone: cleanPhone,
      email: cleanEmail || undefined,
      name: name?.trim() || undefined,
    });
    if (!res.ok || !res.redirectUrl) {
      const errMsg = res.error || 'Could not start Pesapal payment.';
      showToast(errMsg);
      return { ok: false, error: errMsg };
    }

    if (res.user) {
      const savedRow = res.user;
      setState((prev) => {
        const hasActive = Boolean(
          prev.currentUser &&
            prev.currentUser.role !== 'admin' &&
            prev.currentUser.subscribed &&
            (prev.currentUser.expiry || 0) > Date.now()
        );
        const nextCurrentUser =
          prev.currentUser && prev.currentUser.role !== 'admin'
            ? {
                ...prev.currentUser,
                id: savedRow.id,
                phone: savedRow.phone,
                email: savedRow.email || prev.currentUser.email,
                subscribed: hasActive,
                status: hasActive ? ('approved' as const) : ('pending' as const),
              }
            : {
                id: savedRow.id,
                name: savedRow.name,
                phone: savedRow.phone,
                email: savedRow.email,
                role: 'customer' as const,
                subscribed: false,
                plan: null,
                status: 'pending' as const,
                expiry: 0,
              };
        const next: AppState = {
          ...prev,
          users: [savedRow, ...prev.users],
          currentUser: nextCurrentUser,
        };
        latestStateRef.current = next;
        saveState(next);
        return next;
      });
    }

    await savePesapalPendingServer({
      orderTrackingId: res.orderTrackingId || '',
      merchantReference: res.merchantReference || '',
      planName: pendingPlan.planName,
    });

    showToast('Redirecting to Pesapal checkout...');
    window.location.href = res.redirectUrl;
    return { ok: true };
  };

  const handleApprovePaymentRequest = useCallback(
    async (userId: string, overridePlan?: string): Promise<{ ok: boolean; error?: string }> => {
      const target = latestStateRef.current.users.find((u) => u.id === userId);
      if (!target) return { ok: false, error: 'Payment request row not found.' };

      const chosenPlan =
        overridePlan ||
        target.pendingPlan ||
        target.plan ||
        paymentPlans[0]?.name ||
        'Monthly';
      const matched = paymentPlans.find(
        (p) => p.name.toLowerCase() === chosenPlan.toLowerCase()
      );
      const days = Math.max(1, Number(target.pendingDays || matched?.days || 1));
      const amount = Number(target.pendingAmount || matched?.price || 0);
      const expiry = Date.now() + days * 86400000;

      const res = await updatePaymentRequest(userId, {
        status: 'approved',
        plan: chosenPlan,
        amount,
        days,
        expiry,
      });
      if (!res.ok) return { ok: false, error: res.error };
      await refreshPaymentRequests();
      return { ok: true };
    },
    [paymentPlans, refreshPaymentRequests]
  );

  const handleBlockPaymentRequest = useCallback(
    async (userId: string): Promise<{ ok: boolean; error?: string }> => {
      const res = await updatePaymentRequest(userId, {
        status: 'blocked',
        expiry: 0,
      });
      if (!res.ok) return { ok: false, error: res.error };
      await refreshPaymentRequests();
      return { ok: true };
    },
    [refreshPaymentRequests]
  );

  const handleDeletePaymentRequest = useCallback(
    async (userId: string): Promise<{ ok: boolean; error?: string }> => {
      const res = await deletePaymentRequest(userId);
      if (!res.ok) return { ok: false, error: res.error };
      await refreshPaymentRequests();
      return { ok: true };
    },
    [refreshPaymentRequests]
  );

  const handleAddManualPaymentRequest = useCallback(
    async (input: {
      name?: string;
      phone: string;
      email: string;
      plan: string;
      amount: number;
      days: number;
    }): Promise<{ ok: boolean; error?: string }> => {
      const days = Math.max(1, Number(input.days || 1));
      const res = await insertPaymentRequest({
        client_name: input.name,
        client_phone: input.phone,
        email: input.email,
        plan: input.plan,
        amount: Number(input.amount || 0),
        days,
        method: 'manual',
        status: 'approved',
        expiry: Date.now() + days * 86400000,
      });
      if (!res.ok) return { ok: false, error: res.error };
      await refreshPaymentRequests();
      return { ok: true };
    },
    [refreshPaymentRequests]
  );

  const buildDownloadFileName = (title: string, videoUrl: string): string => {
    const base = (title || 'vj-emma-video').replace(/[^a-zA-Z0-9._-]/g, '_');
    const cleanUrl = (videoUrl || '').split(/[?#]/)[0];
    const extMatch = cleanUrl.match(/\.(mp4|mkv|avi|mov|webm|m4v|flv|wmv|3gp|ts|ogg|ogv|mpeg|mpg)$/i);
    return extMatch ? `${base}.${extMatch[1].toLowerCase()}` : `${base}.mp4`;
  };

  const triggerDirectDownload = async (
    rawVideoUrl: string,
    fileName: string,
    itemTitle?: string
  ) => {
    if (!rawVideoUrl) {
      showToast('No downloadable video source attached.');
      return;
    }
    // Never open PlayerModal when downloading! Resolve presigned R2 attachment link first.
    if (rawVideoUrl.startsWith('blob:')) {
      const localResolved = await resolveMediaUrl(rawVideoUrl);
      if (localResolved) {
        triggerDirectFileDownload(localResolved, fileName);
        showToast('Starting download...');
      }
      return;
    }

    showToast('Preparing direct download...');
    const presigned = await requestPresignedDownloadUrl(rawVideoUrl, fileName);
    if (presigned.ok && presigned.downloadUrl) {
      triggerUrlDownloadOnly(presigned.downloadUrl, fileName);
      showToast('Download started!');
      return;
    }

    if (presigned.status === 401 || presigned.status === 403) {
      setVipPopupTitle(itemTitle || fileName);
      setVipPopupOpen(true);
      showToast(presigned.error || 'Pay to Download — Choose a subscription plan.');
      return;
    }

    // Fallback for external/direct HTTP links if R2 key presign was not applicable
    triggerDirectFileDownload(rawVideoUrl, fileName);
    showToast('Starting direct download...');
  };

  const guardPlaybackAccess = (
    label: string,
    isVipPoster = false,
    itemTitle?: string,
    targetMedia?: { kind: 'movie' | 'episode' | 'livetv'; id: string; title: string }
  ): boolean => {
    if (isBlocked) {
      showToast('Your account is blocked by Admin.');
      switchView('profile');
      return false;
    }
    if (!isSubscribed) {
      if (targetMedia) {
        setPendingTargetMedia(targetMedia);
      }
      if (isPendingApproval) {
        setPendingVipTitle(itemTitle);
        setPendingCheckoutMode('lookup');
        setPendingPlan(
          paymentPlans[0]
            ? {
                planName: paymentPlans[0].name,
                amount: Number(paymentPlans[0].price),
                days: Number(paymentPlans[0].days || 1),
              }
            : null
        );
        showToast('Waiting for Admin approval — enter or check your Phone + Ref.');
        return false;
      }
      if (isVipPoster) {
        setVipPopupTitle(itemTitle);
        setVipPopupOpen(true);
      } else {
        setPlansModalOpen(true);
      }
      showToast(`Choose a plan to unlock ${label} & the whole site.`);
      return false;
    }
    return true;
  };

  const openUnlockedTargetVideoPlayer = async () => {
    const target = pendingTargetMedia;
    if (target?.kind === 'episode') {
      const ep = state.episodes.find((x) => x.id === target.id);
      if (ep) {
        const url = await resolveMediaUrl(ep.video);
        if (url) {
          setDetailsSeasonId(null);
          setActivePlayerMedia({
            title: `Ep ${ep.episodeNumber}: ${ep.title}`,
            videoUrl: url,
            description: '',
            fileName: buildDownloadFileName(ep.title, url),
          });
          return;
        }
      }
    }
    if (target?.kind === 'livetv') {
      const ch = (state.liveTvChannels || []).find((x) => x.id === target.id);
      if (ch && ch.streamUrl) {
        setActivePlayerMedia({
          title: `${ch.name} (LIVE TV)`,
          videoUrl: ch.streamUrl,
          description: ch.category ? `Live Broadcast · ${ch.category}` : 'Live Broadcast',
          fileName: buildDownloadFileName(ch.name, ch.streamUrl),
          isLive: true,
        });
        return;
      }
    }
    const chosenMovie =
      (target?.kind === 'movie'
        ? state.movies.find((x) => x.id === target.id)
        : undefined) || state.movies.find((m) => Boolean((m.video || '').trim()));
    if (!chosenMovie) {
      showToast('Full site unlocked! Pick any movie to watch.');
      return;
    }
    const url = await resolveMediaUrl(chosenMovie.video);
    if (!url) {
      showToast('No video source attached to this title.');
      return;
    }
    setDetailsMovieId(null);
    setActivePlayerMedia({
      title: chosenMovie.title,
      videoUrl: url,
      description: chosenMovie.description || '',
      fileName: buildDownloadFileName(chosenMovie.title, url),
    });
  };

  const triggerUnlockedTargetDownload = async () => {
    const target = pendingTargetMedia;
    if (target?.kind === 'episode') {
      const ep = state.episodes.find((x) => x.id === target.id);
      const rawEpUrl = (ep?.video || '').trim();
      if (ep && rawEpUrl) {
        await triggerDirectDownload(rawEpUrl, buildDownloadFileName(ep.title, rawEpUrl), ep.title);
        return;
      }
    }
    const chosenMovie =
      (target?.kind === 'movie'
        ? state.movies.find((x) => x.id === target.id)
        : undefined) || state.movies.find((m) => Boolean((m.video || '').trim()));
    const rawUrl = (chosenMovie?.video || '').trim();
    if (!chosenMovie || !rawUrl) {
      showToast('Open any movie to start downloading.');
      return;
    }
    await triggerDirectDownload(rawUrl, buildDownloadFileName(chosenMovie.title, rawUrl), chosenMovie.title);
  };

  const handleRequestWatchMovie = async (movieId: string) => {
    const m = state.movies.find((x) => x.id === movieId);
    if (!m) return;
    const isVipPoster = isVipLabel(m.label);
    if (!guardPlaybackAccess('movies', isVipPoster, m.title, { kind: 'movie', id: m.id, title: m.title })) {
      return;
    }
    const url = await resolveMediaUrl(m.video);
    if (!url) {
      showToast('No video source attached to this title.');
      return;
    }
    setDetailsMovieId(null);
    setActivePlayerMedia({
      title: m.title,
      videoUrl: url,
      description: m.description || '',
      fileName: buildDownloadFileName(m.title, url),
    });
  };

  const handleRequestDownloadMovie = async (movieId: string, quality?: string) => {
    const m = state.movies.find((x) => x.id === movieId);
    if (!m) return;
    const isVipPoster = isVipLabel(m.label);
    if (!guardPlaybackAccess('downloads', isVipPoster, m.title, { kind: 'movie', id: m.id, title: m.title })) {
      return;
    }
    const rawUrl = (m.video || '').trim();
    if (!rawUrl) {
      showToast('No downloadable video source attached to this title.');
      return;
    }
    const labelSuffix = quality ? `_${quality.replace(/\s+/g, '')}` : '';
    await triggerDirectDownload(rawUrl, buildDownloadFileName(`${m.title}${labelSuffix}`, rawUrl), m.title);
  };

  const handleRequestWatchEpisode = async (episodeId: string) => {
    const ep = state.episodes.find((x) => x.id === episodeId);
    if (!ep) return;
    const season = state.seasons.find((s) => s.id === ep.seasonId);
    const isVipSeason = isVipLabel(season?.label);
    const titleLabel = season ? `${season.seriesTitle} · Ep ${ep.episodeNumber}` : ep.title;
    if (!guardPlaybackAccess('episodes', isVipSeason, titleLabel, { kind: 'episode', id: ep.id, title: titleLabel })) {
      return;
    }
    const url = await resolveMediaUrl(ep.video);
    if (!url) {
      showToast('No video source attached to this episode.');
      return;
    }
    setDetailsSeasonId(null);
    setActivePlayerMedia({
      title: `Ep ${ep.episodeNumber}: ${ep.title}`,
      videoUrl: url,
      description: season?.description || '',
      fileName: buildDownloadFileName(ep.title, url),
    });
  };

  const handleRequestDownloadEpisode = async (episodeId: string, quality?: string) => {
    const ep = state.episodes.find((x) => x.id === episodeId);
    if (!ep) return;
    const season = state.seasons.find((s) => s.id === ep.seasonId);
    const isVipSeason = isVipLabel(season?.label);
    const titleLabel = season ? `${season.seriesTitle} · Ep ${ep.episodeNumber}` : ep.title;
    if (!guardPlaybackAccess('downloads', isVipSeason, titleLabel, { kind: 'episode', id: ep.id, title: titleLabel })) {
      return;
    }
    const rawUrl = (ep.video || '').trim();
    if (!rawUrl) {
      showToast('No downloadable video source attached to this episode.');
      return;
    }
    const labelSuffix = quality ? `_${quality.replace(/\s+/g, '')}` : '';
    await triggerDirectDownload(rawUrl, buildDownloadFileName(`${ep.title}${labelSuffix}`, rawUrl), titleLabel);
  };

  const handleRequestDownloadSelectedEpisodes = async (episodeIds: string[], quality: string) => {
    const targets = episodeIds
      .map((id) => state.episodes.find((ep) => ep.id === id))
      .filter((ep): ep is NonNullable<typeof ep> => Boolean(ep));
    if (targets.length === 0) {
      showToast('No episodes selected.');
      return;
    }
    const firstEp = targets[0];
    const season = state.seasons.find((s) => s.id === firstEp.seasonId);
    const isVipSeason = isVipLabel(season?.label);
    const titleLabel = season
      ? `${season.seriesTitle} · Season ${season.seasonNumber}`
      : firstEp.title;

    if (
      !guardPlaybackAccess('downloads', isVipSeason, titleLabel, {
        kind: 'episode',
        id: firstEp.id,
        title: titleLabel,
      })
    ) {
      return;
    }

    const downloadable = targets.filter((ep) => Boolean((ep.video || '').trim()));
    if (downloadable.length === 0) {
      showToast('No downloadable video sources attached to the selected episodes.');
      return;
    }

    showToast(`Downloading ${downloadable.length} episode(s) in ${quality}...`);
    const labelSuffix = quality ? `_${quality.replace(/\s+/g, '')}` : '';
    for (let i = 0; i < downloadable.length; i++) {
      const ep = downloadable[i];
      const rawUrl = (ep.video || '').trim();
      await triggerDirectDownload(
        rawUrl,
        buildDownloadFileName(`${ep.title}_Ep${ep.episodeNumber}${labelSuffix}`, rawUrl),
        `${titleLabel} · Ep ${ep.episodeNumber}`
      );
      if (i < downloadable.length - 1) {
        await new Promise((r) => window.setTimeout(r, 450));
      }
    }
  };

  const handleTapLockedVipSeason = (season: Season) => {
    const firstEp = state.episodes.find((ep) => ep.seasonId === season.id);
    const title = `${season.seriesTitle} · Season ${season.seasonNumber}`;
    guardPlaybackAccess(
      'episodes',
      isVipLabel(season.label),
      title,
      firstEp ? { kind: 'episode', id: firstEp.id, title } : undefined
    );
  };

  const handleRequestWatchLiveTv = (channel: LiveTvChannel) => {
    if (!guardPlaybackAccess('Live TV', false, channel.name, { kind: 'livetv', id: channel.id, title: channel.name })) {
      return;
    }
    if (!channel.streamUrl) {
      showToast('No Live TV stream link attached to this channel.');
      return;
    }
    setActivePlayerMedia({
      title: `${channel.name} (LIVE TV)`,
      videoUrl: channel.streamUrl,
      description: channel.category ? `Live Broadcast · ${channel.category}` : 'Live Broadcast',
      fileName: buildDownloadFileName(channel.name, channel.streamUrl),
      isLive: true,
    });
  };

  const handleToggleLike = (movieId: string) => {
    updateState((prev) => {
      const current = prev.likes[movieId] || { count: 0, liked: false };
      const nextLiked = !current.liked;
      return {
        ...prev,
        likes: {
          ...prev.likes,
          [movieId]: {
            liked: nextLiked,
            count: nextLiked ? current.count + 1 : Math.max(0, current.count - 1),
          },
        },
      };
    });
  };

  const handleShareMovie = (itemId: string) => {
    const m = state.movies.find((x) => x.id === itemId);
    const s = !m ? state.seasons.find((x) => x.id === itemId) : undefined;
    const ch = !m && !s ? (state.liveTvChannels || []).find((x) => x.id === itemId) : undefined;
    const itemTitle = m
      ? m.title
      : s
      ? `${s.seriesTitle} - Season ${s.seasonNumber}`
      : ch
      ? ch.name
      : '';
    if (!itemTitle) return;
    const shareText = `Watch "${itemTitle}" on ${state.settings.appName}`;
    if (navigator.share) {
      navigator.share({ title: itemTitle, text: shareText, url: window.location.href }).catch(() => {});
    } else if (navigator.clipboard) {
      navigator.clipboard
        .writeText(`${shareText} - ${window.location.href}`)
        .then(() => showToast('Link copied to share.'))
        .catch(() => showToast('Ready to share!'));
    } else {
      showToast(shareText);
    }
  };

  const handlePostComment = (text: string) => {
    if (!commentsMovieId) return;
    const author = state.currentUser ? state.currentUser.email.split('@')[0] : 'Viewer';
    updateState((prev) => {
      const existing = prev.comments[commentsMovieId] || [];
      return {
        ...prev,
        comments: {
          ...prev.comments,
          [commentsMovieId]: [{ author, text, time: Date.now() }, ...existing],
        },
      };
    });
  };

  const handleAdminEditMovie = useCallback(
    (movieId: string) => {
      if (!state.isAdminLoggedIn) return;
      setAdminEditMovieId(movieId);
      setCurrentView('admin');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    },
    [state.isAdminLoggedIn]
  );

  const handleAdminDeleteMovie = useCallback(
    (movieId: string) => {
      if (!state.isAdminLoggedIn) return;
      updateState((prev) => ({
        ...prev,
        movies: prev.movies.filter((m) => m.id !== movieId),
      }));
      showToast('Movie deleted.');
    },
    [state.isAdminLoggedIn, updateState, showToast]
  );

  const handleAdminEditChannel = useCallback(
    (channelId: string) => {
      if (!state.isAdminLoggedIn) return;
      setAdminEditChannelId(channelId);
      setCurrentView('admin');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    },
    [state.isAdminLoggedIn]
  );

  const handleAdminDeleteChannel = useCallback(
    (channelId: string) => {
      if (!state.isAdminLoggedIn) return;
      updateState((prev) => ({
        ...prev,
        liveTvChannels: (prev.liveTvChannels || []).filter((ch) => ch.id !== channelId),
      }));
      showToast('Live TV channel deleted.');
    },
    [state.isAdminLoggedIn, updateState, showToast]
  );

  const fullAppName = state.settings.appName || 'VJ EMMA - TRUE LIGHT PRODUCTION';
  const brandTitle = (fullAppName.split('-')[0] || 'VJ EMMA').trim();

  const headerBtnLabel = state.isAdminLoggedIn
    ? 'Admin'
    : state.currentUser
    ? 'Account'
    : 'Sign In';

  const activeCommentsMovie = commentsMovieId
    ? state.movies.find((m) => m.id === commentsMovieId)
    : undefined;
  const activeCommentsSeason =
    commentsMovieId && !activeCommentsMovie
      ? state.seasons.find((s) => s.id === commentsMovieId)
      : undefined;
  const activeCommentsChannel =
    commentsMovieId && !activeCommentsMovie && !activeCommentsSeason
      ? (state.liveTvChannels || []).find((ch) => ch.id === commentsMovieId)
      : undefined;
  const activeCommentsTitle = activeCommentsMovie
    ? activeCommentsMovie.title
    : activeCommentsSeason
    ? `${activeCommentsSeason.seriesTitle} (Season ${activeCommentsSeason.seasonNumber})`
    : activeCommentsChannel
    ? activeCommentsChannel.name
    : '';

  return (
    <div className="min-h-screen bg-black text-white">
      {/* TOP HEADER: LOGO + VJ EMMA LEFT, SEARCH + SIGN IN RIGHT */}
      <header className="fixed inset-x-0 top-0 z-[900] flex h-16 items-center justify-between gap-2 border-b-2 border-[#6a0dad]/80 bg-gradient-to-r from-[#050507] via-[#130820] to-[#050507] px-2.5 sm:px-3.5 backdrop-blur-md">
        <button
          type="button"
          onClick={() => switchView('home')}
          className="flex min-w-0 shrink items-center gap-1.5 sm:gap-2.5 text-left"
        >
          <img
            src={state.settings.logoUrl || BRAND_LOGO_URL}
            alt="VJ EMMA Logo"
            loading="eager"
            fetchPriority="high"
            decoding="async"
            referrerPolicy="no-referrer"
            className="h-9 w-9 sm:h-11 sm:w-11 shrink-0 rounded-full border-2 border-[#d4af37] bg-[#050507] object-cover shadow"
          />
          <span className="whitespace-nowrap font-brand text-[15px] sm:text-xl font-bold tracking-[0.02em] sm:tracking-[0.06em] text-[#f0cf65]">
            {brandTitle}
          </span>
        </button>

        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          <button
            type="button"
            onClick={() => switchView('search')}
            aria-label="Search movies and series"
            className={`flex min-h-[38px] sm:min-h-[40px] items-center gap-1 whitespace-nowrap rounded-full border px-2.5 sm:px-3.5 py-1.5 text-[11px] sm:text-xs font-semibold transition-colors active:scale-95 ${
              currentView === 'search' && !isAdminRoute
                ? 'border-[#d4af37] bg-[#d4af37] text-black'
                : 'border-[#6a0dad] bg-[#140d22] text-white hover:border-[#d4af37]'
            }`}
          >
            <Search className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
            <span>Search</span>
          </button>

          <button
            type="button"
            onClick={handleHeaderAction}
            className="min-h-[38px] sm:min-h-[40px] shrink-0 whitespace-nowrap rounded-full border border-[#d4af37] bg-gradient-to-r from-[#6a0dad] to-[#4a077a] px-3 sm:px-4 py-1.5 text-[11px] sm:text-xs font-semibold text-white shadow transition-transform active:scale-95"
          >
            {headerBtnLabel}
          </button>
        </div>
      </header>

      {/* TOAST NOTIFICATION */}
      {toastMessage && (
        <div className="fixed left-1/2 top-[74px] z-[1600] max-w-[90%] -translate-x-1/2 rounded-full border border-[#d4af37] bg-[#6a0dad] px-4 py-2 text-center text-xs font-bold text-white shadow-xl">
          {toastMessage}
        </div>
      )}

      {/* MAIN CONTAINER */}
      <main className="mx-auto min-h-screen w-full max-w-[1200px] pb-[84px] pt-16">
        {(isAdminRoute || currentView === 'admin') && authLoading ? (
          <div className="flex min-h-[60vh] flex-col items-center justify-center gap-3 px-4 text-center">
            <div className="h-10 w-10 animate-spin rounded-full border-4 border-[#6a0dad] border-t-[#d4af37]" />
            <div className="font-display text-sm font-bold text-[#f0cf65]">
              Verifying session...
            </div>
          </div>
        ) : isAdminRoute && !state.isAdminLoggedIn ? (
          <AdminLoginPage
            onSubmit={handleAdminLoginSubmit}
            onReturnSite={() => switchView('home')}
          />
        ) : (isAdminRoute || currentView === 'admin') && state.isAdminLoggedIn ? (
          <AdminPanel
            state={state}
            updateState={updateState}
            onViewSite={() => switchView('home')}
            onLogout={() => {
              try {
                window.history.pushState({}, '', '/');
              } catch {
                // Ignore pushState restrictions
              }
              setIsAdminRoute(false);
              handleLogout();
            }}
            onNotify={showToast}
            paymentRequestsError={paymentRequestsError}
            onRefreshPaymentRequests={handleAdminRefreshPaymentRequests}
            onApprovePaymentRequest={handleApprovePaymentRequest}
            onBlockPaymentRequest={handleBlockPaymentRequest}
            onDeletePaymentRequest={handleDeletePaymentRequest}
            onAddManualPaymentRequest={handleAddManualPaymentRequest}
            initialEditMovieId={adminEditMovieId}
            onClearInitialEditMovie={() => setAdminEditMovieId(null)}
            initialEditChannelId={adminEditChannelId}
            onClearInitialEditChannel={() => setAdminEditChannelId(null)}
          />
        ) : (
          <>
            {currentView === 'home' && (
              <HomeView
                state={state}
                lastUpdatedAt={lastUpdatedAt}
                isSubscribed={isSubscribed}
                isCatalogLoading={isCatalogLoading}
                hasMoreMovies={hasMoreMovies}
                isLoadingMoreMovies={isLoadingMoreMovies}
                catalogError={catalogError}
                isOfflineMode={isOfflineMode}
                retryCooldownSeconds={retryCooldownSeconds}
                onRetry={handleRetryCatalog}
                onLoadMoreMovies={handleLoadMoreMovies}
                onWatchMovie={handleRequestWatchMovie}
                onOpenMovieDetails={(id) => {
                  setDetailsSeasonId(null);
                  setDetailsMovieId(id);
                }}
                onOpenSeasonDetails={(id) => {
                  setDetailsMovieId(null);
                  setDetailsSeasonId(id);
                }}
                onTapLockedVipSeason={handleTapLockedVipSeason}
                onLikeMovie={handleToggleLike}
                onShareMovie={handleShareMovie}
                onOpenComments={(id) => setCommentsMovieId(id)}
                onOpenInfo={(type) => setInfoModalType(type)}
                onBannerAction={() => switchView('movies')}
                onNotify={showToast}
                onAdminEditMovie={handleAdminEditMovie}
                onAdminDeleteMovie={handleAdminDeleteMovie}
                onRefresh={handleManualRefresh}
              />
            )}

            {currentView === 'movies' && (
              <MoviesView
                state={state}
                lastUpdatedAt={lastUpdatedAt}
                isSubscribed={isSubscribed}
                isCatalogLoading={isCatalogLoading}
                hasMoreMovies={hasMoreMovies}
                isLoadingMoreMovies={isLoadingMoreMovies}
                onLoadMoreMovies={handleLoadMoreMovies}
                onWatchMovie={handleRequestWatchMovie}
                onOpenMovieDetails={(id) => {
                  setDetailsSeasonId(null);
                  setDetailsMovieId(id);
                }}
                onLikeMovie={handleToggleLike}
                onShareMovie={handleShareMovie}
                onOpenComments={(id) => setCommentsMovieId(id)}
                onOpenInfo={(type) => setInfoModalType(type)}
                onNotify={showToast}
                onAdminEditMovie={handleAdminEditMovie}
                onAdminDeleteMovie={handleAdminDeleteMovie}
              />
            )}

            {currentView === 'series' && (
              <SeriesView
                state={state}
                lastUpdatedAt={lastUpdatedAt}
                seasons={state.seasons}
                episodes={state.episodes}
                socialLinksRaw={state.settings.socialLinks}
                isSubscribed={isSubscribed}
                onWatchEpisode={handleRequestWatchEpisode}
                onDownloadEpisode={handleRequestDownloadEpisode}
                onOpenSeasonDetails={(id) => {
                  setDetailsMovieId(null);
                  setDetailsSeasonId(id);
                }}
                onTapLockedVipSeason={handleTapLockedVipSeason}
                onLike={handleToggleLike}
                onShare={handleShareMovie}
                onOpenComments={(id) => setCommentsMovieId(id)}
                onOpenInfo={(type) => setInfoModalType(type)}
                onNotify={showToast}
              />
            )}

            {currentView === 'livetv' && (
              <LiveTvView
                state={state}
                lastUpdatedAt={lastUpdatedAt}
                onWatchChannel={handleRequestWatchLiveTv}
                onLike={handleToggleLike}
                onShare={handleShareMovie}
                onOpenComments={(id) => setCommentsMovieId(id)}
                onOpenInfo={(type) => setInfoModalType(type)}
                onNotify={showToast}
                onAdminEditChannel={handleAdminEditChannel}
                onAdminDeleteChannel={handleAdminDeleteChannel}
              />
            )}

            {currentView === 'search' && (
              <SearchView
                state={state}
                isSubscribed={isSubscribed}
                onWatchMovie={handleRequestWatchMovie}
                onOpenMovieDetails={(id) => {
                  setDetailsSeasonId(null);
                  setDetailsMovieId(id);
                }}
                onWatchEpisode={handleRequestWatchEpisode}
                onLikeMovie={handleToggleLike}
                onShareMovie={handleShareMovie}
                onOpenComments={(id) => setCommentsMovieId(id)}
                onAdminEditMovie={handleAdminEditMovie}
                onAdminDeleteMovie={handleAdminDeleteMovie}
              />
            )}

            {currentView === 'profile' && (
              <ProfileView
                state={state}
                isSubscribed={isSubscribed}
                onOpenAuth={() => {
                  setPendingPlansAfterAuth(false);
                  setAuthModalOpen(true);
                }}
                onLogout={handleLogout}
                onOpenAdmin={() => switchView('admin')}
                onPaymentApproved={handlePaymentApproved}
                onOpenFeaturedVideoPlayer={openUnlockedTargetVideoPlayer}
                onTriggerFeaturedDownload={triggerUnlockedTargetDownload}
                onNotify={showToast}
              />
            )}
          </>
        )}
      </main>

      {/* FIXED BOTTOM NAVIGATION (5 BUTTONS ALWAYS VISIBLE - LIVE TV REPLACED BOTTOM SEARCH) */}
      <nav
        aria-label="Primary Navigation"
        className="fixed inset-x-0 bottom-0 z-[1200] grid h-16 grid-cols-5 border-t-2 border-[#6a0dad] bg-[#0a0712]/95 backdrop-blur-md"
      >
        {(
          [
            ['home', 'Home', Home],
            ['movies', 'Movies', Film],
            ['series', 'Series', Tv],
            ['livetv', 'Live TV', Radio],
            ['profile', 'Profile', User],
          ] as [AppView, string, typeof Home][]
        ).map(([viewKey, label, Icon]) => {
          const active = !isAdminRoute && currentView === viewKey;
          return (
            <button
              key={viewKey}
              type="button"
              onClick={() => switchView(viewKey)}
              className={`flex flex-col items-center justify-center gap-1 py-1.5 text-[11px] font-semibold transition-colors ${
                active
                  ? 'bg-[#6a0dad]/35 text-[#f0cf65] border-t-2 border-[#d4af37]'
                  : 'text-white/75 hover:text-white'
              }`}
            >
              <Icon className="h-5 w-5" />
              <span>{label}</span>
            </button>
          );
        })}
      </nav>

      {/* MODALS */}
      <MovieDetailsModal
        movie={detailsMovieId ? state.movies.find((m) => m.id === detailsMovieId) || null : null}
        season={detailsSeasonId ? state.seasons.find((s) => s.id === detailsSeasonId) || null : null}
        allSeasons={state.seasons}
        episodes={state.episodes}
        isSubscribed={isSubscribed}
        isAdmin={state.isAdminLoggedIn}
        likeCount={
          (detailsMovieId && state.likes[detailsMovieId]?.count) ||
          (detailsSeasonId && state.likes[detailsSeasonId]?.count) ||
          0
        }
        isLiked={Boolean(
          (detailsMovieId && state.likes[detailsMovieId]?.liked) ||
            (detailsSeasonId && state.likes[detailsSeasonId]?.liked)
        )}
        commentsCount={
          (detailsMovieId && (state.comments[detailsMovieId] || []).length) ||
          (detailsSeasonId && (state.comments[detailsSeasonId] || []).length) ||
          0
        }
        onClose={() => {
          setDetailsMovieId(null);
          setDetailsSeasonId(null);
        }}
        onWatchMovie={handleRequestWatchMovie}
        onDownloadMovie={handleRequestDownloadMovie}
        onWatchEpisode={handleRequestWatchEpisode}
        onDownloadEpisode={handleRequestDownloadEpisode}
        onDownloadEpisodes={handleRequestDownloadSelectedEpisodes}
        onLike={handleToggleLike}
        onShare={handleShareMovie}
        onOpenComments={(id) => setCommentsMovieId(id)}
        onNotify={showToast}
      />

      <AuthModal
        open={authModalOpen}
        onClose={() => {
          setPendingPlansAfterAuth(false);
          setPendingVipTitle(undefined);
          setAuthModalOpen(false);
        }}
        onSubmit={handleAuthSubmit}
      />

      <PlansModal
        open={plansModalOpen}
        plans={paymentPlans}
        onClose={() => setPlansModalOpen(false)}
        onSelectPlan={(plan) => {
          setPlansModalOpen(false);
          setPendingCheckoutMode('momo');
          setPendingPlan(plan);
        }}
        onOpenCheckStatus={() => {
          setPlansModalOpen(false);
          setPendingCheckoutMode('lookup');
          setPendingPlan(
            paymentPlans[0]
              ? {
                  planName: paymentPlans[0].name,
                  amount: Number(paymentPlans[0].price),
                  days: Number(paymentPlans[0].days || 1),
                }
              : null
          );
        }}
      />

      <VipPaymentPopupModal
        open={vipPopupOpen}
        itemTitle={vipPopupTitle}
        plans={paymentPlans}
        onClose={() => setVipPopupOpen(false)}
        onSelectPlanForMomo={(plan) => {
          setVipPopupOpen(false);
          setPendingCheckoutMode('momo');
          setPendingPlan(plan);
        }}
        onSelectPlanForPesapal={(plan) => {
          setVipPopupOpen(false);
          setPendingCheckoutMode('pesapal');
          setPendingPlan(plan);
        }}
        onOpenCheckStatus={() => {
          setVipPopupOpen(false);
          setPendingCheckoutMode('lookup');
          setPendingPlan(
            paymentPlans[0]
              ? {
                  planName: paymentPlans[0].name,
                  amount: Number(paymentPlans[0].price),
                  days: Number(paymentPlans[0].days || 1),
                }
              : null
          );
        }}
      />

      <PaymentCheckoutModal
        open={Boolean(pendingPlan)}
        onClose={() => setPendingPlan(null)}
        plan={pendingPlan}
        currentUser={state.currentUser}
        initialMethod={pendingCheckoutMode}
        targetMediaTitle={pendingTargetMedia?.title || state.movies[0]?.title}
        onSubmitMomoPayment={handleSubmitMomoPayment}
        onPesapalPayment={handlePesapalPayment}
        onPaymentApproved={handlePaymentApproved}
        onOpenVideoPlayer={openUnlockedTargetVideoPlayer}
        onTriggerDownload={triggerUnlockedTargetDownload}
        onNotify={showToast}
      />

      <PlayerModal
        media={activePlayerMedia}
        canDownload={isSubscribed}
        onClose={() => setActivePlayerMedia(null)}
        onNotify={showToast}
        onDownloadMedia={async (media) => {
          await triggerDirectDownload(media.videoUrl, media.fileName, media.title);
        }}
        onRequireVipPay={() => {
          const title = activePlayerMedia?.title;
          setActivePlayerMedia(null);
          setVipPopupTitle(title);
          setVipPopupOpen(true);
        }}
      />

      <CommentsModal
        open={Boolean(commentsMovieId)}
        onClose={() => setCommentsMovieId(null)}
        movieTitle={activeCommentsTitle}
        comments={commentsMovieId ? state.comments[commentsMovieId] || [] : []}
        onPostComment={handlePostComment}
      />

      <InfoModal
        type={infoModalType}
        settings={state.settings}
        onNotify={showToast}
        onClose={() => setInfoModalType(null)}
      />

      <OfflineIndicator />
    </div>
  );
}
