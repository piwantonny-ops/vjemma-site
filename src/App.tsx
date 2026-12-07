import { useCallback, useEffect, useRef, useState } from 'react';
import { Bell, Bookmark, Film, Home, MessageSquarePlus, Radio, Search, Tv, User } from 'lucide-react';
import { AdminPanel } from './components/AdminPanel';
import {
  HomeView,
  LiveTvView,
  MovieRequestWallView,
  MoviesView,
  MyListView,
  ProfileView,
  SearchView,
  SeriesView,
} from './components/CustomerViews';
import {
  AdminLoginPage,
  AuthModal,
  CommentsModal,
  InfoModal,
  MovieDetailsModal,
  NotificationsModal,
  PaymentCheckoutModal,
  PlansModal,
  PlayerModal,
  VipPaymentPopupModal,
} from './components/Modals';
import { OfflineIndicator } from './components/PWAInstallButton';
import {
  BRAND_LOGO_URL,
  hasUserVvipAccess,
  isFreeItem,
  isVipLabel,
  isVvipItem,
  loadState,
  LOCKED_ADMIN_EMAIL,
  normalizeSocialUrl,
  resolveMediaUrl,
  saveState,
  triggerDirectFileDownload,
  triggerUrlDownloadOnly,
  WHATSAPP_NUMBERS,
} from './storage';
import { checkForAppBuildUpdate, clearOldCachesAndCheckUpdates } from './cacheSync';
import {
  clearPesapalPendingServer,
  createMovieRequestApi,
  deletePaymentRequest,
  fetchAppVersion,
  fetchCurrentMe,
  fetchMoreMovies,
  fetchMovieRequestsApi,
  fetchMyListApi,
  fetchNotificationsApi,
  fetchPaymentRequests,
  fetchPesapalPendingServer,
  fetchPublicCatalog,
  fetchWatchProgressList,
  initiateGosentePayDeposit,
  initiatePesapalPayment,
  insertPaymentRequest,
  loginAdmin,
  loginCustomer,
  logoutAuthSession,
  postCommentApi,
  recordDownloadStatApi,
  requestPresignedDownloadUrl,
  savePesapalPendingServer,
  setUnauthorizedHandler,
  syncStateChangesToServer,
  toggleComingSoonNotifyApi,
  toggleCommentLikeApi,
  toggleMovieRequestLikeApi,
  toggleMyListApi,
  triggerAdminCheckUpdates,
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
  WatchProgressEntry,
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
  const [vipPopupRequiresVvip, setVipPopupRequiresVvip] = useState(false);
  const [pendingPlan, setPendingPlan] = useState<PendingPlan | null>(null);
  const [pendingCheckoutMode, setPendingCheckoutMode] = useState<'momo' | 'pesapal' | 'gosentepay' | 'lookup'>('gosentepay');
  const [pendingTargetMedia, setPendingTargetMedia] = useState<{
    kind: 'movie' | 'episode' | 'livetv';
    id: string;
    title: string;
  } | null>(null);
  const [detailsMovieId, setDetailsMovieId] = useState<string | null>(null);
  const [detailsSeasonId, setDetailsSeasonId] = useState<string | null>(null);
  const [activePlayerMedia, setActivePlayerMedia] = useState<PlayerMedia | null>(null);
  const [commentsMovieId, setCommentsMovieId] = useState<string | null>(null);
  const [notificationsModalOpen, setNotificationsModalOpen] = useState(false);
  const [hasUnreadNotifications, setHasUnreadNotifications] = useState(false);
  const [watchProgressEntries, setWatchProgressEntries] = useState<WatchProgressEntry[]>([]);
  const [comingSoonAlertIds, setComingSoonAlertIds] = useState<string[]>([]);
  const [prefillRequestTitle, setPrefillRequestTitle] = useState('');
  const [appUpdateCountdown, setAppUpdateCountdown] = useState<number | null>(null);
  const [whatsappMenuOpen, setWhatsappMenuOpen] = useState(false);
  const whatsappMenuRef = useRef<HTMLDivElement | null>(null);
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
  const updateTriggeredRef = useRef<boolean>(false);
  const updateCountdownTimerRef = useRef<number | null>(null);

  const startAppUpdateCountdown = useCallback(() => {
    if (typeof window === 'undefined' || updateTriggeredRef.current) return;
    updateTriggeredRef.current = true;
    setAppUpdateCountdown(3);
    let remaining = 3;
    if (updateCountdownTimerRef.current !== null) {
      window.clearInterval(updateCountdownTimerRef.current);
    }
    updateCountdownTimerRef.current = window.setInterval(async () => {
      remaining -= 1;
      if (remaining > 0) {
        setAppUpdateCountdown(remaining);
        return;
      }
      if (updateCountdownTimerRef.current !== null) {
        window.clearInterval(updateCountdownTimerRef.current);
        updateCountdownTimerRef.current = null;
      }
      setAppUpdateCountdown(0);
      await clearOldCachesAndCheckUpdates(true);
      window.location.reload();
    }, 1000);
  }, []);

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

  const refreshEngagementData = useCallback(async () => {
    const [progressList, myListIds, notifRes, reqList] = await Promise.all([
      fetchWatchProgressList(),
      fetchMyListApi(),
      fetchNotificationsApi(),
      fetchMovieRequestsApi(),
    ]);
    setWatchProgressEntries(progressList);
    if (notifRes.comingSoonAlertIds.length > 0) {
      setComingSoonAlertIds(notifRes.comingSoonAlertIds);
    }
    if (notifRes.notifications.length > 0) {
      try {
        const lastSeen = window.sessionStorage.getItem('vjemma_last_seen_notif') || '';
        if (notifRes.notifications[0].id !== lastSeen) {
          setHasUnreadNotifications(true);
        }
      } catch {
        setHasUnreadNotifications(true);
      }
    }
    setState((prev) => {
      const next: AppState = {
        ...prev,
        myListIds,
        notifications: notifRes.notifications,
        requests: reqList,
      };
      latestStateRef.current = next;
      return next;
    });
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
      void refreshEngagementData();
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
  }, [
    isAdminRoute,
    authLoading,
    state.isAdminLoggedIn,
    refreshCatalog,
    refreshPaymentRequests,
    refreshEngagementData,
  ]);

  // GLOBAL FAST AUTO-UPDATE CHECK (IMMEDIATELY ON OPEN, VISIBILITYCHANGE, FOCUS, ONLINE, SW UPDATE, AND EVERY 30s)
  useEffect(() => {
    if (typeof window === 'undefined') return;

    const runBuildCheck = async () => {
      if (updateTriggeredRef.current) return;
      const check = await checkForAppBuildUpdate();
      if (check.updateAvailable && !updateTriggeredRef.current) {
        startAppUpdateCountdown();
      }
    };

    void runBuildCheck();
    const interval = window.setInterval(() => {
      void runBuildCheck();
    }, 30000);
    const onFocusOrOnline = () => {
      void runBuildCheck();
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        void runBuildCheck();
      }
    };
    const onSwUpdateEvent = () => {
      startAppUpdateCountdown();
    };
    window.addEventListener('focus', onFocusOrOnline);
    window.addEventListener('online', onFocusOrOnline);
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('vjemma:sw-update', onSwUpdateEvent);

    return () => {
      window.clearInterval(interval);
      if (updateCountdownTimerRef.current !== null) {
        window.clearInterval(updateCountdownTimerRef.current);
        updateCountdownTimerRef.current = null;
      }
      window.removeEventListener('focus', onFocusOrOnline);
      window.removeEventListener('online', onFocusOrOnline);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('vjemma:sw-update', onSwUpdateEvent);
    };
  }, [startAppUpdateCountdown]);

  // FIX 5: Instant real-time SSE (/api/live) + 10s /api/version fallback polling for zero-delay catalog & build sync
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
        const suppressed = suppressNextLiveToastRef.current;
        if (suppressed) {
          suppressNextLiveToastRef.current = false;
        }
        void checkForAppBuildUpdate().then((check) => {
          if (check.updateAvailable) {
            startAppUpdateCountdown();
          } else if (!suppressed) {
            setToastMessage('New update available - Live content refreshed!');
          }
        });
        refreshCatalog({
          bypassCache: true,
          version: incomingVersion,
          limit: Math.max(20, latestStateRef.current.movies.length || 20),
        });
        void refreshEngagementData();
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
  }, [refreshCatalog, startAppUpdateCountdown]);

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

  useEffect(() => {
    if (!whatsappMenuOpen) return;
    const handleOutside = (ev: MouseEvent) => {
      if (whatsappMenuRef.current && !whatsappMenuRef.current.contains(ev.target as Node)) {
        setWhatsappMenuOpen(false);
      }
    };
    const handleEscape = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') setWhatsappMenuOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [whatsappMenuOpen]);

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

  const handleAdminCheckForUpdates = useCallback(async () => {
    suppressNextLiveToastRef.current = true;
    const serverRes = await triggerAdminCheckUpdates();
    await clearOldCachesAndCheckUpdates(false);
    const buildCheck = await checkForAppBuildUpdate();
    await refreshCatalog({
      bypassCache: true,
      limit: Math.max(20, latestStateRef.current.movies.length || 20),
    });

    if (!serverRes.ok) {
      return {
        ok: false,
        error: serverRes.error || 'Could not trigger live update check.',
      };
    }

    if (buildCheck.updateAvailable) {
      startAppUpdateCountdown();
      return {
        ok: true,
        message: 'New update available - Refreshing site & notifying all online users!',
      };
    }

    return {
      ok: true,
      message: serverRes.message || 'Update signal sent! All online users now get the latest site.',
    };
  }, [refreshCatalog, startAppUpdateCountdown]);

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
          // Never pretend saved in local when Cloudflare R2 write fails: roll back!
          latestStateRef.current = prev;
          saveState(prev);
          setState(prev);
          if (next.isAdminLoggedIn) {
            showToast(`ERROR saving to Cloudflare R2: ${res.error || 'Write failed'}`);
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
            showToast('Saved Live!');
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
          {
            id: 'plan_vvip',
            name: 'VVIP',
            price: Number(state.settings.priceVvip || 50000),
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
            state.currentUser.status === 'approved' &&
            state.currentUser.subscribed &&
            state.currentUser.expiry > nowTs)))
  );

  const hasVvipAccess = hasUserVvipAccess(
    liveCustomerAccount || state.currentUser,
    state.isAdminLoggedIn
  );

  const handleHeaderAction = () => {
    if (isAdminRoute && state.isAdminLoggedIn) {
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

  const handleGosentePayPayment = async (
    phone: string,
    amount: number,
    email = '',
    name?: string
  ): Promise<{ ok: boolean; ref?: string; message?: string; error?: string }> => {
    if (!pendingPlan) {
      return { ok: false, error: 'No subscription plan selected.' };
    }
    const cleanPhone = phone.trim();
    const cleanEmail = email.trim();
    const res = await initiateGosentePayDeposit({
      planName: pendingPlan.planName,
      phone: cleanPhone,
      amount,
      email: cleanEmail || undefined,
      name: name?.trim() || undefined,
    });
    if (!res.ok || !res.ref) {
      const errMsg = res.error || 'Could not start GosentePay payment.';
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

    return {
      ok: true,
      ref: res.ref,
      message: res.message,
    };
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
    }): Promise<{ ok: boolean; ref?: string; error?: string }> => {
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
      return { ok: true, ref: res.ref };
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
    itemTitle?: string,
    itemId?: string
  ) => {
    if (!rawVideoUrl) {
      showToast('No downloadable video source attached.');
      return;
    }
    const trackDownload = () => {
      if (!itemId) return;
      const actorName = state.currentUser?.name || state.currentUser?.email?.split('@')[0];
      void recordDownloadStatApi(itemId, actorName).then((statRes) => {
        if (statRes.downloadCounts || statRes.trendingTodayIds || statRes.topFans) {
          setState((prev) => ({
            ...prev,
            downloadCounts: statRes.downloadCounts || prev.downloadCounts,
            trendingTodayIds: statRes.trendingTodayIds || prev.trendingTodayIds,
            topFans: statRes.topFans || prev.topFans,
          }));
        }
      });
    };

    // Never open PlayerModal when downloading! Resolve presigned R2 attachment link first.
    if (rawVideoUrl.startsWith('blob:')) {
      const localResolved = await resolveMediaUrl(rawVideoUrl);
      if (localResolved) {
        triggerDirectFileDownload(localResolved, fileName);
        trackDownload();
        showToast('Starting download...');
      }
      return;
    }

    showToast('Preparing direct download...');
    const presigned = await requestPresignedDownloadUrl(rawVideoUrl, fileName, itemId);
    if (presigned.ok && presigned.downloadUrl) {
      triggerUrlDownloadOnly(presigned.downloadUrl, fileName);
      trackDownload();
      showToast('Download started!');
      return;
    }

    if (presigned.status === 401 || presigned.status === 403) {
      setVipPopupRequiresVvip(Boolean(presigned.requiresVvip));
      setVipPopupTitle(itemTitle || fileName);
      setVipPopupOpen(true);
      showToast(
        presigned.requiresVvip
          ? 'VVIP Only: Upgrade to VVIP plan to download.'
          : presigned.error || 'Pay to Download — Choose a subscription plan.'
      );
      return;
    }

    // Fallback for external/direct HTTP links if R2 key presign was not applicable
    triggerDirectFileDownload(rawVideoUrl, fileName);
    trackDownload();
    showToast('Starting direct download...');
  };

  const guardPlaybackAccess = (
    label: string,
    isVipPoster = false,
    itemTitle?: string,
    targetMedia?: { kind: 'movie' | 'episode' | 'livetv'; id: string; title: string },
    isVvipPoster = false,
    isFreePoster = false
  ): boolean => {
    if (isFreePoster) {
      return true;
    }
    if (isBlocked) {
      showToast('Your account is blocked by Admin.');
      switchView('profile');
      return false;
    }
    if (isVvipPoster && !hasVvipAccess) {
      if (targetMedia) {
        setPendingTargetMedia(targetMedia);
      }
      setVipPopupRequiresVvip(true);
      setVipPopupTitle(itemTitle);
      setVipPopupOpen(true);
      showToast('VVIP Only! Upgrade to VVIP plan to unlock.');
      return false;
    }
    if (!isSubscribed) {
      if (targetMedia) {
        setPendingTargetMedia(targetMedia);
      }
      setVipPopupRequiresVvip(false);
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
          const parentSeason = state.seasons.find((s) => s.id === ep.seasonId);
          setDetailsSeasonId(null);
          setActivePlayerMedia({
            title: `Ep ${ep.episodeNumber}: ${ep.title}`,
            videoUrl: url,
            description: parentSeason?.description || '',
            fileName: buildDownloadFileName(ep.title, url),
            itemId: ep.id,
            kind: 'episode',
            seasonId: ep.seasonId,
            episodeId: ep.id,
            episodeNumber: Number(ep.episodeNumber || 1),
            poster: parentSeason?.poster,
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
          itemId: ch.id,
          poster: ch.poster,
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
      itemId: chosenMovie.id,
      kind: 'movie',
      poster: chosenMovie.poster,
    });
  };

  const triggerUnlockedTargetDownload = async () => {
    const target = pendingTargetMedia;
    if (target?.kind === 'episode') {
      const ep = state.episodes.find((x) => x.id === target.id);
      const rawEpUrl = (ep?.video || '').trim();
      if (ep && rawEpUrl) {
        await triggerDirectDownload(
          rawEpUrl,
          buildDownloadFileName(ep.title, rawEpUrl),
          ep.title,
          ep.seasonId || ep.id
        );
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
    await triggerDirectDownload(
      rawUrl,
      buildDownloadFileName(chosenMovie.title, rawUrl),
      chosenMovie.title,
      chosenMovie.id
    );
  };

  const handleRequestWatchMovie = async (movieId: string) => {
    const m = state.movies.find((x) => x.id === movieId);
    if (!m) return;
    const isVvipPoster = isVvipItem(m);
    const isFreePoster = !isVvipPoster && isFreeItem(m);
    const isVipPoster = !isVvipPoster && !isFreePoster && isVipLabel(m.label);
    if (
      !guardPlaybackAccess(
        'movies',
        isVipPoster,
        m.title,
        { kind: 'movie', id: m.id, title: m.title },
        isVvipPoster,
        isFreePoster
      )
    ) {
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
      itemId: m.id,
      kind: 'movie',
      poster: m.poster,
    });
  };

  const handleRequestDownloadMovie = async (movieId: string, quality?: string) => {
    const m = state.movies.find((x) => x.id === movieId);
    if (!m) return;
    const isVvipPoster = isVvipItem(m);
    const isFreePoster = !isVvipPoster && isFreeItem(m);
    const isVipPoster = !isVvipPoster && !isFreePoster && isVipLabel(m.label);
    if (
      !guardPlaybackAccess(
        'downloads',
        isVipPoster,
        m.title,
        { kind: 'movie', id: m.id, title: m.title },
        isVvipPoster,
        isFreePoster
      )
    ) {
      return;
    }
    const rawUrl = (m.video || '').trim();
    if (!rawUrl) {
      showToast('No downloadable video source attached to this title.');
      return;
    }
    const labelSuffix = quality ? `_${quality.replace(/\s+/g, '')}` : '';
    await triggerDirectDownload(
      rawUrl,
      buildDownloadFileName(`${m.title}${labelSuffix}`, rawUrl),
      m.title,
      m.id
    );
  };

  const handleRequestWatchEpisode = async (episodeId: string) => {
    const ep = state.episodes.find((x) => x.id === episodeId);
    if (!ep) return;
    const season = state.seasons.find((s) => s.id === ep.seasonId);
    const isVvipSeason = season ? isVvipItem(season) : false;
    const isFreeSeason = season ? !isVvipSeason && isFreeItem(season) : false;
    const isVipSeason = !isVvipSeason && !isFreeSeason && isVipLabel(season?.label);
    const titleLabel = season ? `${season.seriesTitle} · Ep ${ep.episodeNumber}` : ep.title;
    if (
      !guardPlaybackAccess(
        'episodes',
        isVipSeason,
        titleLabel,
        { kind: 'episode', id: ep.id, title: titleLabel },
        isVvipSeason,
        isFreeSeason
      )
    ) {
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
      itemId: ep.id,
      kind: 'episode',
      seasonId: ep.seasonId,
      episodeId: ep.id,
      episodeNumber: Number(ep.episodeNumber || 1),
      poster: season?.poster,
    });
  };

  const handleRequestDownloadEpisode = async (episodeId: string, quality?: string) => {
    const ep = state.episodes.find((x) => x.id === episodeId);
    if (!ep) return;
    const season = state.seasons.find((s) => s.id === ep.seasonId);
    const isVvipSeason = season ? isVvipItem(season) : false;
    const isFreeSeason = season ? !isVvipSeason && isFreeItem(season) : false;
    const isVipSeason = !isVvipSeason && !isFreeSeason && isVipLabel(season?.label);
    const titleLabel = season ? `${season.seriesTitle} · Ep ${ep.episodeNumber}` : ep.title;
    if (
      !guardPlaybackAccess(
        'downloads',
        isVipSeason,
        titleLabel,
        { kind: 'episode', id: ep.id, title: titleLabel },
        isVvipSeason,
        isFreeSeason
      )
    ) {
      return;
    }
    const rawUrl = (ep.video || '').trim();
    if (!rawUrl) {
      showToast('No downloadable video source attached to this episode.');
      return;
    }
    const labelSuffix = quality ? `_${quality.replace(/\s+/g, '')}` : '';
    await triggerDirectDownload(
      rawUrl,
      buildDownloadFileName(`${ep.title}${labelSuffix}`, rawUrl),
      titleLabel,
      season?.id || ep.id
    );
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
    const isVvipSeason = season ? isVvipItem(season) : false;
    const isFreeSeason = season ? !isVvipSeason && isFreeItem(season) : false;
    const isVipSeason = !isVvipSeason && !isFreeSeason && isVipLabel(season?.label);
    const titleLabel = season
      ? `${season.seriesTitle} · Season ${season.seasonNumber}`
      : firstEp.title;

    if (
      !guardPlaybackAccess(
        'downloads',
        isVipSeason,
        titleLabel,
        {
          kind: 'episode',
          id: firstEp.id,
          title: titleLabel,
        },
        isVvipSeason,
        isFreeSeason
      )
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
        `${titleLabel} · Ep ${ep.episodeNumber}`,
        season?.id || ep.id
      );
      if (i < downloadable.length - 1) {
        await new Promise((r) => window.setTimeout(r, 450));
      }
    }
  };

  const handleTapLockedVipSeason = (season: Season) => {
    const firstEp = state.episodes.find((ep) => ep.seasonId === season.id);
    const title = `${season.seriesTitle} · Season ${season.seasonNumber}`;
    const isVvipSeason = isVvipItem(season);
    const isFreeSeason = !isVvipSeason && isFreeItem(season);
    guardPlaybackAccess(
      'episodes',
      !isVvipSeason && !isFreeSeason && isVipLabel(season.label),
      title,
      firstEp ? { kind: 'episode', id: firstEp.id, title } : undefined,
      isVvipSeason,
      isFreeSeason
    );
  };

  const handleResumeWatchEntry = async (entry: WatchProgressEntry) => {
    if (entry.kind === 'episode') {
      const seasonEps = entry.seasonId
        ? state.episodes
            .filter((ep) => ep.seasonId === entry.seasonId)
            .sort((a, b) => Number(a.episodeNumber || 0) - Number(b.episodeNumber || 0))
        : [];
      const pct = entry.durationSec > 0 ? entry.timeSec / entry.durationSec : 0;
      const targetEpNum = pct >= 0.85 ? (entry.episodeNumber || 1) + 1 : entry.episodeNumber || 1;
      const matchedEp =
        seasonEps.find((ep) => Number(ep.episodeNumber || 0) === targetEpNum) ||
        state.episodes.find((ep) => ep.id === (entry.episodeId || entry.itemId));
      if (matchedEp) {
        await handleRequestWatchEpisode(matchedEp.id);
        return;
      }
      if (entry.seasonId) {
        setDetailsSeasonId(entry.seasonId);
        return;
      }
    }
    await handleRequestWatchMovie(entry.itemId);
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
      itemId: channel.id,
      poster: channel.poster,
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

  const handlePostComment = async (author: string, text: string): Promise<void> => {
    if (!commentsMovieId) return;
    const cleanAuthor =
      author.trim() || state.currentUser?.name || state.currentUser?.email?.split('@')[0] || 'Viewer';
    const res = await postCommentApi(commentsMovieId, cleanAuthor, text.trim());
    if (!res.ok) {
      showToast(res.error || 'Could not post comment.');
      return;
    }
    setState((prev) => ({
      ...prev,
      comments: {
        ...prev.comments,
        [commentsMovieId]: res.comments || [],
      },
      topFans: res.topFans && res.topFans.length > 0 ? res.topFans : prev.topFans,
    }));
    showToast('Comment posted!');
  };

  const handleLikeComment = async (commentId?: string, index?: number) => {
    if (!commentsMovieId) return;
    const res = await toggleCommentLikeApi(commentsMovieId, commentId, index);
    if (res.ok && res.comments) {
      setState((prev) => ({
        ...prev,
        comments: {
          ...prev.comments,
          [commentsMovieId]: res.comments!,
        },
      }));
    }
  };

  const handleCreateMovieRequest = async (
    movieName: string,
    message: string,
    requesterName: string
  ): Promise<{ ok: boolean; error?: string }> => {
    const res = await createMovieRequestApi(movieName, message, requesterName);
    if (!res.ok) {
      return { ok: false, error: res.error || 'Could not save request.' };
    }
    setState((prev) => ({
      ...prev,
      requests: res.requests || prev.requests,
    }));
    return { ok: true };
  };

  const handleToggleRequestLike = async (requestId: string) => {
    const res = await toggleMovieRequestLikeApi(requestId);
    if (res.ok && res.requests) {
      setState((prev) => ({
        ...prev,
        requests: res.requests!,
      }));
    }
  };

  const handleToggleMyList = async (itemId: string) => {
    const res = await toggleMyListApi(itemId);
    if (!res.ok) {
      showToast(res.error || 'Could not update My List.');
      return;
    }
    setState((prev) => ({
      ...prev,
      myListIds: res.items || prev.myListIds,
    }));
    showToast(res.saved ? 'Added to My List ❤️' : 'Removed from My List');
  };

  const handleToggleComingSoonNotify = async (itemId: string, title: string) => {
    const res = await toggleComingSoonNotifyApi(itemId, title);
    if (res.ok) {
      setComingSoonAlertIds((prev) =>
        res.comingSoonAlertIds || (prev.includes(itemId) ? prev : [...prev, itemId])
      );
      showToast(
        res.subscribed
          ? `We will notify you when "${title}" drops!`
          : `Removed reminder for "${title}".`
      );
    }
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

  const headerBtnLabel =
    isAdminRoute && state.isAdminLoggedIn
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

  const activeDetailsMovie = detailsMovieId
    ? state.movies.find((m) => m.id === detailsMovieId) || null
    : null;
  const activeDetailsSeason = detailsSeasonId
    ? state.seasons.find((s) => s.id === detailsSeasonId) || null
    : null;

  const openNotificationsDrawer = () => {
    setNotificationsModalOpen(true);
    setHasUnreadNotifications(false);
    const newestId = state.notifications?.[0]?.id;
    if (newestId) {
      try {
        window.sessionStorage.setItem('vjemma_last_seen_notif', newestId);
      } catch {
        // Ignore sessionStorage errors
      }
    }
  };

  const facebookHref = normalizeSocialUrl(state.settings.facebookUrl, 'facebook');
  const tiktokHref = normalizeSocialUrl(state.settings.tiktokUrl, 'tiktok');
  const youtubeHref = normalizeSocialUrl(state.settings.youtubeUrl, 'youtube');

  return (
    <div className="min-h-screen bg-black text-white">
      {/* TOP HEADER: LOGO + VJ EMMA LEFT, 4 SOCIAL ICONS (WHATSAPP, FACEBOOK, TIKTOK, YOUTUBE) + CONTROLS RIGHT */}
      <header className="fixed inset-x-0 top-0 z-[900] flex h-16 items-center justify-between gap-1 sm:gap-2 border-b-2 border-[#6a0dad]/80 bg-gradient-to-r from-[#050507] via-[#130820] to-[#050507] px-1.5 sm:px-3.5 backdrop-blur-md">
        <button
          type="button"
          onClick={() => switchView('home')}
          className="flex min-w-0 shrink-0 items-center gap-1 sm:gap-2 text-left"
        >
          <img
            src={state.settings.logoUrl || BRAND_LOGO_URL}
            alt="VJ EMMA Logo"
            loading="eager"
            fetchPriority="high"
            decoding="async"
            referrerPolicy="no-referrer"
            className="h-7 w-7 sm:h-10 sm:w-10 shrink-0 rounded-full border-2 border-[#d4af37] bg-[#050507] object-cover shadow"
          />
          <span className="whitespace-nowrap font-brand text-[11px] sm:text-lg font-bold tracking-[0.01em] sm:tracking-[0.05em] text-[#f0cf65]">
            {brandTitle}
          </span>
        </button>

        {/* 4 TOP BAR SOCIAL ICONS (VISIBLE ON MOBILE & DESKTOP: WHATSAPP, FACEBOOK, TIKTOK, YOUTUBE) */}
        <nav
          aria-label="Official Social Channels"
          className="flex shrink-0 items-center gap-1 sm:gap-1.5"
        >
          {/* 1. WHATSAPP (CHAT ONLY - NEVER APPROVES ANYONE) */}
          <div ref={whatsappMenuRef} className="relative">
            <button
              type="button"
              onClick={() => setWhatsappMenuOpen((prev) => !prev)}
              aria-label="WhatsApp Chat"
              aria-expanded={whatsappMenuOpen}
              title="WhatsApp Chat (0776043203 / 0779818746)"
              className="flex h-7 w-7 sm:h-9 sm:w-9 items-center justify-center rounded-full border border-[#25D366]/80 bg-[#0d2818] text-[#25D366] transition-transform hover:scale-105 hover:bg-[#133b23] active:scale-95"
            >
              <svg viewBox="0 0 24 24" fill="currentColor" className="h-3.5 w-3.5 sm:h-4 sm:w-4" aria-hidden="true">
                <path d="M12.04 2C6.58 2 2.13 6.45 2.13 11.91c0 1.75.46 3.45 1.32 4.95L2.05 22l5.25-1.38c1.45.79 3.08 1.21 4.74 1.21 5.46 0 9.91-4.45 9.91-9.91C21.95 6.45 17.5 2 12.04 2zm5.77 14.01c-.24.67-1.39 1.28-1.93 1.36-.49.07-1.12.1-1.81-.11-.42-.13-.96-.31-1.65-.61-2.91-1.25-4.81-4.18-4.96-4.38-.14-.19-1.18-1.57-1.18-3 0-1.43.75-2.13 1.02-2.42.27-.29.59-.36.79-.36h.56c.18 0 .42-.07.66.5.24.58.83 2.02.9 2.17.07.14.12.31.02.5-.1.19-.15.31-.29.48-.14.17-.3.38-.43.51-.14.14-.29.3-.13.58.17.29.75 1.24 1.61 2 1.11.99 2.05 1.3 2.34 1.44.29.14.46.12.63-.07.17-.19.72-.84.91-1.13.19-.29.39-.24.65-.14.27.1 1.69.8 1.98.94.29.14.48.22.55.34.07.12.07.69-.17 1.36z" />
              </svg>
            </button>

            {whatsappMenuOpen && (
              <div className="fixed left-3 right-3 top-[68px] z-[960] rounded-xl border border-[#25D366]/70 bg-[#08130e] p-2.5 shadow-2xl sm:absolute sm:left-1/2 sm:right-auto sm:top-full sm:mt-2 sm:w-64 sm:-translate-x-1/2">
                <div className="mb-1.5 px-1 text-[11px] font-bold text-[#25D366]">
                  Chat on WhatsApp
                </div>
                <div className="space-y-1.5">
                  {WHATSAPP_NUMBERS.map((wa) => (
                    <a
                      key={wa.intlDigits}
                      href={wa.href}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => setWhatsappMenuOpen(false)}
                      className="flex min-h-[42px] items-center justify-between gap-2 rounded-lg border border-[#25D366]/40 bg-[#0e2418] px-3 py-2 text-xs font-bold text-white transition-colors hover:border-[#25D366] hover:bg-[#143322]"
                    >
                      <div className="min-w-0">
                        <div className="truncate text-[11px] font-extrabold text-[#25D366]">
                          {wa.label}
                        </div>
                        <div className="text-xs font-black tabular-nums text-white">
                          {wa.displayPhone}
                        </div>
                      </div>
                      <span className="shrink-0 rounded bg-[#25D366] px-2 py-0.5 text-[10px] font-black text-black">
                        Chat
                      </span>
                    </a>
                  ))}
                </div>
                <p className="mt-2 px-1 text-[10px] leading-snug text-white/65">
                  WhatsApp opens support chat only. Payments unlock automatically via GosentePay/Pesapal or Admin approval.
                </p>
              </div>
            )}
          </div>

          {/* 2. FACEBOOK */}
          {facebookHref ? (
            <a
              href={facebookHref}
              target="_blank"
              rel="noopener noreferrer"
              aria-label="Facebook"
              title="Facebook"
              className="flex h-7 w-7 sm:h-9 sm:w-9 items-center justify-center rounded-full border border-[#1877F2]/80 bg-[#0b1930] text-[#4599ff] transition-transform hover:scale-105 hover:bg-[#13294b] active:scale-95"
            >
              <svg viewBox="0 0 24 24" fill="currentColor" className="h-3.5 w-3.5 sm:h-4 sm:w-4" aria-hidden="true">
                <path d="M13.5 22v-8.2h2.75l.41-3.2H13.5V8.56c0-.93.26-1.56 1.59-1.56h1.7V4.14c-.29-.04-1.3-.14-2.47-.14-2.44 0-4.12 1.49-4.12 4.23v2.37H7.45v3.2h2.75V22h3.3z" />
              </svg>
            </a>
          ) : (
            <button
              type="button"
              onClick={() => showToast('Facebook link not set yet. Admin can add it in Settings.')}
              aria-label="Facebook"
              title="Facebook"
              className="flex h-7 w-7 sm:h-9 sm:w-9 items-center justify-center rounded-full border border-[#1877F2]/60 bg-[#0b1930]/80 text-[#4599ff] transition-transform hover:scale-105 active:scale-95"
            >
              <svg viewBox="0 0 24 24" fill="currentColor" className="h-3.5 w-3.5 sm:h-4 sm:w-4" aria-hidden="true">
                <path d="M13.5 22v-8.2h2.75l.41-3.2H13.5V8.56c0-.93.26-1.56 1.59-1.56h1.7V4.14c-.29-.04-1.3-.14-2.47-.14-2.44 0-4.12 1.49-4.12 4.23v2.37H7.45v3.2h2.75V22h3.3z" />
              </svg>
            </button>
          )}

          {/* 3. TIKTOK */}
          {tiktokHref ? (
            <a
              href={tiktokHref}
              target="_blank"
              rel="noopener noreferrer"
              aria-label="TikTok"
              title="TikTok"
              className="flex h-7 w-7 sm:h-9 sm:w-9 items-center justify-center rounded-full border border-[#d4af37]/70 bg-[#181024] text-white transition-transform hover:scale-105 hover:border-[#25f4ee] active:scale-95"
            >
              <svg viewBox="0 0 24 24" fill="currentColor" className="h-3.5 w-3.5 sm:h-4 sm:w-4" aria-hidden="true">
                <path d="M19.59 6.69a4.83 4.83 0 0 1-3.77-4.25V2h-3.45v13.67a2.89 2.89 0 0 1-5.2 1.74 2.89 2.89 0 0 1 2.31-4.64 2.93 2.93 0 0 1 .88.13V9.4a6.84 6.84 0 0 0-1-.05A6.33 6.33 0 0 0 5 20.1a6.34 6.34 0 0 0 10.86-4.43v-7a8.16 8.16 0 0 0 4.77 1.52v-3.4a4.85 4.85 0 0 1-1.04-.1z" />
              </svg>
            </a>
          ) : (
            <button
              type="button"
              onClick={() => showToast('TikTok link not set yet. Admin can add it in Settings.')}
              aria-label="TikTok"
              title="TikTok"
              className="flex h-7 w-7 sm:h-9 sm:w-9 items-center justify-center rounded-full border border-[#d4af37]/50 bg-[#181024]/80 text-white/90 transition-transform hover:scale-105 active:scale-95"
            >
              <svg viewBox="0 0 24 24" fill="currentColor" className="h-3.5 w-3.5 sm:h-4 sm:w-4" aria-hidden="true">
                <path d="M19.59 6.69a4.83 4.83 0 0 1-3.77-4.25V2h-3.45v13.67a2.89 2.89 0 0 1-5.2 1.74 2.89 2.89 0 0 1 2.31-4.64 2.93 2.93 0 0 1 .88.13V9.4a6.84 6.84 0 0 0-1-.05A6.33 6.33 0 0 0 5 20.1a6.34 6.34 0 0 0 10.86-4.43v-7a8.16 8.16 0 0 0 4.77 1.52v-3.4a4.85 4.85 0 0 1-1.04-.1z" />
              </svg>
            </button>
          )}

          {/* 4. YOUTUBE */}
          {youtubeHref ? (
            <a
              href={youtubeHref}
              target="_blank"
              rel="noopener noreferrer"
              aria-label="YouTube"
              title="YouTube"
              className="flex h-7 w-7 sm:h-9 sm:w-9 items-center justify-center rounded-full border border-[#FF0000]/80 bg-[#2a090c] text-[#ff3b3b] transition-transform hover:scale-105 hover:bg-[#410e12] active:scale-95"
            >
              <svg viewBox="0 0 24 24" fill="currentColor" className="h-3.5 w-3.5 sm:h-4 sm:w-4" aria-hidden="true">
                <path d="M23.5 6.19a3.02 3.02 0 0 0-2.12-2.14C19.5 3.5 12 3.5 12 3.5s-7.5 0-9.38.55A3.02 3.02 0 0 0 .5 6.19C0 8.07 0 12 0 12s0 3.93.5 5.81a3.02 3.02 0 0 0 2.12 2.14c1.87.55 9.38.55 9.38.55s7.5 0 9.38-.55a3.02 3.02 0 0 0 2.12-2.14C24 15.93 24 12 24 12s0-3.93-.5-5.81zM9.54 15.57V8.43L15.82 12l-6.28 3.57z" />
              </svg>
            </a>
          ) : (
            <button
              type="button"
              onClick={() => showToast('YouTube link not set yet. Admin can add it in Settings.')}
              aria-label="YouTube"
              title="YouTube"
              className="flex h-7 w-7 sm:h-9 sm:w-9 items-center justify-center rounded-full border border-[#FF0000]/60 bg-[#2a090c]/80 text-[#ff3b3b] transition-transform hover:scale-105 active:scale-95"
            >
              <svg viewBox="0 0 24 24" fill="currentColor" className="h-3.5 w-3.5 sm:h-4 sm:w-4" aria-hidden="true">
                <path d="M23.5 6.19a3.02 3.02 0 0 0-2.12-2.14C19.5 3.5 12 3.5 12 3.5s-7.5 0-9.38.55A3.02 3.02 0 0 0 .5 6.19C0 8.07 0 12 0 12s0 3.93.5 5.81a3.02 3.02 0 0 0 2.12 2.14c1.87.55 9.38.55 9.38.55s7.5 0 9.38-.55a3.02 3.02 0 0 0 2.12-2.14C24 15.93 24 12 24 12s0-3.93-.5-5.81zM9.54 15.57V8.43L15.82 12l-6.28 3.57z" />
              </svg>
            </button>
          )}
        </nav>

        <div className="flex shrink-0 items-center gap-1 sm:gap-2">
          {!isAdminRoute && (
            <button
              type="button"
              onClick={openNotificationsDrawer}
              aria-label="Notifications"
              className="relative flex h-7 w-7 sm:h-9 sm:w-9 items-center justify-center rounded-full border border-[#6a0dad] bg-[#140d22] text-white hover:border-[#d4af37] transition-colors"
            >
              <Bell className="h-3.5 w-3.5 sm:h-4 sm:w-4 text-[#f0cf65]" />
              {hasUnreadNotifications && (
                <span
                  aria-label="Unread notifications"
                  className="absolute right-1 top-1 h-2 w-2 sm:h-2.5 sm:w-2.5 rounded-full bg-red-500 ring-2 ring-[#140d22]"
                />
              )}
            </button>
          )}

          <button
            type="button"
            onClick={() => switchView('search')}
            aria-label="Search movies and series"
            className={`flex h-7 w-7 sm:h-9 sm:w-auto items-center justify-center gap-1 whitespace-nowrap rounded-full border sm:px-3 py-1 text-[11px] sm:text-xs font-semibold transition-colors active:scale-95 ${
              currentView === 'search' && !isAdminRoute
                ? 'border-[#d4af37] bg-[#d4af37] text-black'
                : 'border-[#6a0dad] bg-[#140d22] text-white hover:border-[#d4af37]'
            }`}
          >
            <Search className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
            <span className="hidden sm:inline">Search</span>
          </button>

          <button
            type="button"
            onClick={handleHeaderAction}
            className="h-7 sm:h-9 shrink-0 whitespace-nowrap rounded-full border border-[#d4af37] bg-gradient-to-r from-[#6a0dad] to-[#4a077a] px-2 sm:px-3.5 py-1 text-[10px] sm:text-xs font-semibold text-white shadow transition-transform active:scale-95"
          >
            {headerBtnLabel}
          </button>
        </div>
      </header>

      {/* GLOBAL AUTO-UPDATE COUNTDOWN BANNER */}
      {appUpdateCountdown !== null && (
        <div
          role="status"
          className="fixed inset-x-0 top-16 z-[1550] flex items-center justify-center gap-3 border-b border-[#facc15] bg-[#241804] px-3 py-2 text-xs font-extrabold text-[#fde047] shadow-lg"
        >
          <span>
            New update available - Refresh ({appUpdateCountdown > 0 ? `auto in ${appUpdateCountdown}s` : 'updating...'})
          </span>
          <button
            type="button"
            onClick={async () => {
              if (updateCountdownTimerRef.current !== null) {
                window.clearInterval(updateCountdownTimerRef.current);
                updateCountdownTimerRef.current = null;
              }
              await clearOldCachesAndCheckUpdates(true);
              window.location.reload();
            }}
            className="rounded bg-[#facc15] px-2.5 py-0.5 text-[11px] font-black text-black"
          >
            Refresh
          </button>
        </div>
      )}

      {/* TOAST NOTIFICATION */}
      {toastMessage && (
        <div className="fixed left-1/2 top-[74px] z-[1600] max-w-[90%] -translate-x-1/2 rounded-full border border-[#d4af37] bg-[#6a0dad] px-4 py-2 text-center text-xs font-bold text-white shadow-xl">
          {toastMessage}
        </div>
      )}

      {/* MAIN CONTAINER */}
      <main className="mx-auto min-h-screen w-full max-w-[1200px] pb-[84px] pt-16">
        {!(isAdminRoute || currentView === 'admin') && (
          <div className="flex items-center justify-between gap-2 border-b border-white/10 bg-[#08060d] px-3 py-2">
            <div className="flex items-center gap-2 overflow-x-auto">
              <button
                type="button"
                onClick={() => {
                  setPrefillRequestTitle('');
                  switchView('requests');
                }}
                className={`inline-flex min-h-[34px] shrink-0 items-center gap-1.5 rounded-lg border px-3 py-1 text-xs font-bold transition-colors ${
                  currentView === 'requests'
                    ? 'border-[#10b981] bg-[#10b981] text-[#021717]'
                    : 'border-[#d4af37]/70 bg-[#140e22] text-[#f0cf65] hover:border-[#d4af37]'
                }`}
              >
                <MessageSquarePlus className="h-3.5 w-3.5" />
                <span>Request a Movie</span>
              </button>

              <button
                type="button"
                onClick={() => switchView('mylist')}
                className={`inline-flex min-h-[34px] shrink-0 items-center gap-1.5 rounded-lg border px-3 py-1 text-xs font-bold transition-colors ${
                  currentView === 'mylist'
                    ? 'border-rose-400 bg-rose-500 text-white'
                    : 'border-rose-400/50 bg-[#140e22] text-rose-200 hover:border-rose-400'
                }`}
              >
                <Bookmark className="h-3.5 w-3.5" />
                <span>My List ({(state.myListIds || []).length})</span>
              </button>
            </div>
          </div>
        )}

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
            onCheckForUpdates={handleAdminCheckForUpdates}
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
                myListIds={state.myListIds || []}
                trendingTodayIds={state.trendingTodayIds || []}
                watchProgressEntries={watchProgressEntries}
                comingSoonAlertIds={comingSoonAlertIds}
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
                onToggleMyList={handleToggleMyList}
                onToggleComingSoonNotify={handleToggleComingSoonNotify}
                onResumeWatchEntry={handleResumeWatchEntry}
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
                myListIds={state.myListIds || []}
                onLoadMoreMovies={handleLoadMoreMovies}
                onWatchMovie={handleRequestWatchMovie}
                onOpenMovieDetails={(id) => {
                  setDetailsSeasonId(null);
                  setDetailsMovieId(id);
                }}
                onLikeMovie={handleToggleLike}
                onShareMovie={handleShareMovie}
                onOpenComments={(id) => setCommentsMovieId(id)}
                onToggleMyList={handleToggleMyList}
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
                myListIds={state.myListIds || []}
                onWatchEpisode={handleRequestWatchEpisode}
                onDownloadEpisode={handleRequestDownloadEpisode}
                onOpenSeasonDetails={(id) => {
                  setDetailsMovieId(null);
                  setDetailsSeasonId(id);
                }}
                onTapLockedVipSeason={handleTapLockedVipSeason}
                onToggleMyList={handleToggleMyList}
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

            {currentView === 'requests' && (
              <MovieRequestWallView
                state={state}
                initialMovieName={prefillRequestTitle}
                onSubmitRequest={handleCreateMovieRequest}
                onToggleLikeRequest={handleToggleRequestLike}
                onNotify={showToast}
              />
            )}

            {currentView === 'mylist' && (
              <MyListView
                state={state}
                isSubscribed={isSubscribed}
                myListIds={state.myListIds || []}
                onWatchMovie={handleRequestWatchMovie}
                onOpenMovieDetails={(id) => {
                  setDetailsSeasonId(null);
                  setDetailsMovieId(id);
                }}
                onOpenSeasonDetails={(id) => {
                  setDetailsMovieId(null);
                  setDetailsSeasonId(id);
                }}
                onLikeMovie={handleToggleLike}
                onShareMovie={handleShareMovie}
                onOpenComments={(id) => setCommentsMovieId(id)}
                onToggleMyList={handleToggleMyList}
                onBrowseMovies={() => switchView('movies')}
              />
            )}

            {currentView === 'search' && (
              <SearchView
                state={state}
                isSubscribed={isSubscribed}
                myListIds={state.myListIds || []}
                onWatchMovie={handleRequestWatchMovie}
                onOpenMovieDetails={(id) => {
                  setDetailsSeasonId(null);
                  setDetailsMovieId(id);
                }}
                onOpenSeasonDetails={(id) => {
                  setDetailsMovieId(null);
                  setDetailsSeasonId(id);
                }}
                onWatchEpisode={handleRequestWatchEpisode}
                onLikeMovie={handleToggleLike}
                onShareMovie={handleShareMovie}
                onOpenComments={(id) => setCommentsMovieId(id)}
                onToggleMyList={handleToggleMyList}
                onOpenRequests={(title) => {
                  setPrefillRequestTitle(title || '');
                  switchView('requests');
                }}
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
                onPaymentApproved={handlePaymentApproved}
                onOpenFeaturedVideoPlayer={openUnlockedTargetVideoPlayer}
                onTriggerFeaturedDownload={triggerUnlockedTargetDownload}
                onNotify={showToast}
              />
            )}
          </>
        )}
      </main>

      {/* FIXED BOTTOM NAVIGATION */}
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
        movie={activeDetailsMovie}
        season={activeDetailsSeason}
        allSeasons={state.seasons}
        episodes={state.episodes}
        isSubscribed={isSubscribed}
        hasVvipAccess={hasVvipAccess}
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
        isInMyList={Boolean(
          (detailsMovieId && (state.myListIds || []).includes(detailsMovieId)) ||
            (detailsSeasonId && (state.myListIds || []).includes(detailsSeasonId))
        )}
        isComingSoonAlerted={Boolean(
          (detailsMovieId && comingSoonAlertIds.includes(detailsMovieId)) ||
            (detailsSeasonId && comingSoonAlertIds.includes(detailsSeasonId))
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
        onToggleMyList={handleToggleMyList}
        onToggleComingSoonNotify={handleToggleComingSoonNotify}
        onShare={handleShareMovie}
        onOpenComments={(id) => setCommentsMovieId(id)}
        onRequireVvipUpgrade={(title) => {
          setDetailsMovieId(null);
          setDetailsSeasonId(null);
          setVipPopupRequiresVvip(true);
          setVipPopupTitle(title);
          setVipPopupOpen(true);
        }}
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
        requiresVvip={vipPopupRequiresVvip}
        onClose={() => {
          setPlansModalOpen(false);
          setVipPopupRequiresVvip(false);
        }}
        onSelectPlan={(plan) => {
          setPlansModalOpen(false);
          setVipPopupRequiresVvip(false);
          setPendingCheckoutMode('gosentepay');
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
        requiresVvip={vipPopupRequiresVvip}
        onClose={() => {
          setVipPopupOpen(false);
          setVipPopupRequiresVvip(false);
        }}
        onSelectPlanForMomo={(plan) => {
          setVipPopupOpen(false);
          setVipPopupRequiresVvip(false);
          setPendingCheckoutMode('momo');
          setPendingPlan(plan);
        }}
        onSelectPlanForPesapal={(plan) => {
          setVipPopupOpen(false);
          setVipPopupRequiresVvip(false);
          setPendingCheckoutMode('pesapal');
          setPendingPlan(plan);
        }}
        onSelectPlanForGosentePay={(plan) => {
          setVipPopupOpen(false);
          setVipPopupRequiresVvip(false);
          setPendingCheckoutMode('gosentepay');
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
        onPesapalPayment={handlePesapalPayment}
        onGosentePayPayment={handleGosentePayPayment}
        onPaymentApproved={handlePaymentApproved}
        onOpenVideoPlayer={openUnlockedTargetVideoPlayer}
        onTriggerDownload={triggerUnlockedTargetDownload}
        onNotify={showToast}
      />

      <PlayerModal
        media={activePlayerMedia}
        canDownload={
          activePlayerMedia?.kind === 'movie'
            ? (() => {
                const m = state.movies.find((x) => x.id === activePlayerMedia.itemId);
                if (m && isVvipItem(m)) return hasVvipAccess;
                if (m && isFreeItem(m)) return true;
                return isSubscribed;
              })()
            : activePlayerMedia?.kind === 'episode' && activePlayerMedia.seasonId
              ? (() => {
                  const s = state.seasons.find((x) => x.id === activePlayerMedia.seasonId);
                  if (s && isVvipItem(s)) return hasVvipAccess;
                  if (s && isFreeItem(s)) return true;
                  return isSubscribed;
                })()
              : isSubscribed
        }
        onClose={() => {
          setActivePlayerMedia(null);
          void fetchWatchProgressList().then(setWatchProgressEntries);
        }}
        onNotify={showToast}
        onDownloadMedia={async (media) => {
          await triggerDirectDownload(
            media.videoUrl,
            media.fileName,
            media.title,
            media.seasonId || media.itemId
          );
        }}
        onRequireVipPay={() => {
          const title = activePlayerMedia?.title;
          const m = activePlayerMedia?.itemId
            ? state.movies.find((x) => x.id === activePlayerMedia.itemId)
            : undefined;
          const s = activePlayerMedia?.seasonId
            ? state.seasons.find((x) => x.id === activePlayerMedia.seasonId)
            : undefined;
          setVipPopupRequiresVvip(Boolean((m && isVvipItem(m)) || (s && isVvipItem(s))));
          setActivePlayerMedia(null);
          setVipPopupTitle(title);
          setVipPopupOpen(true);
        }}
      />

      <CommentsModal
        open={Boolean(commentsMovieId)}
        onClose={() => setCommentsMovieId(null)}
        movieTitle={activeCommentsTitle}
        defaultAuthor={state.currentUser?.name || state.currentUser?.email?.split('@')[0] || ''}
        comments={commentsMovieId ? state.comments[commentsMovieId] || [] : []}
        topFanKeys={(state.topFans || []).map((f) => f.userKey)}
        onPostComment={handlePostComment}
        onLikeComment={handleLikeComment}
      />

      <NotificationsModal
        open={notificationsModalOpen}
        notifications={state.notifications || []}
        onClose={() => setNotificationsModalOpen(false)}
        onSelectMovie={(movieId) => {
          const isMovie = state.movies.some((m) => m.id === movieId);
          if (isMovie) {
            setDetailsSeasonId(null);
            setDetailsMovieId(movieId);
          } else {
            setDetailsMovieId(null);
            setDetailsSeasonId(movieId);
          }
        }}
        onOpenRequests={() => {
          setPrefillRequestTitle('');
          switchView('requests');
        }}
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
