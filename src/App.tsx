import { useCallback, useEffect, useRef, useState } from 'react';
import { Bell, Bookmark, Crown, Film, Home, Menu, MessageSquarePlus, Radio, Search, ShieldCheck, Tv, User, X } from 'lucide-react';
import { AdminPanel } from './components/AdminPanel';
import { FloatingCommunityPill } from './components/CommunityHub';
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
  ShareModal,
  type ShareTargetItem,
  VipPaymentPopupModal,
} from './components/Modals';
import { OfflineIndicator } from './components/PWAInstallButton';
import {
  BRAND_LOGO_URL,
  CATEGORY_GROUPS,
  DEFAULT_GENRES_LIST,
  hasUserVvipAccess,
  HOMEPAGE_SECTIONS_LIST,
  isFreeItem,
  isVipLabel,
  isVvipItem,
  loadState,
  LOCKED_ADMIN_EMAIL,
  resolveMediaUrl,
  saveState,
  triggerDirectFileDownload,
  triggerUrlDownloadOnly,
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
  const [pendingCheckoutMode, setPendingCheckoutMode] = useState<'pesapal' | 'gosentepay'>('gosentepay');
  const [pendingTargetMedia, setPendingTargetMedia] = useState<{
    kind: 'movie' | 'episode' | 'livetv';
    id: string;
    title: string;
  } | null>(null);
  const [detailsMovieId, setDetailsMovieId] = useState<string | null>(null);
  const [detailsSeasonId, setDetailsSeasonId] = useState<string | null>(null);
  const [activePlayerMedia, setActivePlayerMedia] = useState<PlayerMedia | null>(null);
  const [commentsMovieId, setCommentsMovieId] = useState<string | null>(null);
  const [shareTarget, setShareTarget] = useState<ShareTargetItem | null>(null);
  const [pendingOpenSharedId, setPendingOpenSharedId] = useState<string | null>(null);
  const [notificationsModalOpen, setNotificationsModalOpen] = useState(false);
  const [hasUnreadNotifications, setHasUnreadNotifications] = useState(false);
  const [menuDrawerOpen, setMenuDrawerOpen] = useState(false);
  const [drawerFilter, setDrawerFilter] = useState('');
  const [headerSearchQuery, setHeaderSearchQuery] = useState('');
  const [selectedHomeCategoryTag, setSelectedHomeCategoryTag] = useState('ALL');
  const [watchProgressEntries, setWatchProgressEntries] = useState<WatchProgressEntry[]>([]);
  const [comingSoonAlertIds, setComingSoonAlertIds] = useState<string[]>([]);
  const [prefillRequestTitle, setPrefillRequestTitle] = useState('');
  const [appUpdateCountdown, setAppUpdateCountdown] = useState<number | null>(null);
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
    const isCallback = params.get('pesapal_callback') === '1' || Boolean(trackingId);
    if (isCallback) return;

    const pathMatch = window.location.pathname.match(/^\/share\/([^/]+)/i);
    const rawFromQuery =
      params.get('open') ||
      params.get('movie') ||
      params.get('season') ||
      params.get('tv') ||
      '';
    const rawId = pathMatch ? decodeURIComponent(pathMatch[1]) : rawFromQuery.trim();
    if (!rawId) return;

    setPendingOpenSharedId(rawId);
    try {
      window.history.replaceState({}, '', '/');
    } catch {
      // Ignore history API errors
    }
  }, []);

  useEffect(() => {
    if (!pendingOpenSharedId) return;
    const matchedMovie = state.movies.find((m) => m.id === pendingOpenSharedId);
    if (matchedMovie) {
      setDetailsSeasonId(null);
      setDetailsMovieId(matchedMovie.id);
      setPendingOpenSharedId(null);
      return;
    }
    const matchedSeason = state.seasons.find((s) => s.id === pendingOpenSharedId);
    if (matchedSeason) {
      setDetailsMovieId(null);
      setDetailsSeasonId(matchedSeason.id);
      setPendingOpenSharedId(null);
      return;
    }
    const matchedChannel = (state.liveTvChannels || []).find((c) => c.id === pendingOpenSharedId);
    if (matchedChannel) {
      setCurrentView('livetv');
      setPendingOpenSharedId(null);
      return;
    }
    if (!isCatalogLoading) {
      setPendingOpenSharedId(null);
    }
  }, [
    pendingOpenSharedId,
    isCatalogLoading,
    state.movies,
    state.seasons,
    state.liveTvChannels,
  ]);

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
        showToast('Your payment is awaiting automatic confirmation.');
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
        setVipPopupTitle(itemTitle);
        setVipPopupOpen(true);
        showToast('Payment pending confirmation — pay with GosentePay or Pesapal to unlock automatically.');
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
        const dsUrl = ep.dataSaverVideo ? await resolveMediaUrl(ep.dataSaverVideo) : '';
        if (url || dsUrl) {
          const finalUrl = url || dsUrl;
          const parentSeason = state.seasons.find((s) => s.id === ep.seasonId);
          setDetailsSeasonId(null);
          setActivePlayerMedia({
            title: `Ep ${ep.episodeNumber}: ${ep.title}`,
            videoUrl: finalUrl,
            ...(dsUrl && dsUrl !== finalUrl ? { dataSaverVideoUrl: dsUrl } : {}),
            description: parentSeason?.description || '',
            fileName: buildDownloadFileName(ep.title, finalUrl),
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
        : undefined) || state.movies.find((m) => Boolean((m.video || m.dataSaverVideo || '').trim()));
    if (!chosenMovie) {
      showToast('Full site unlocked! Pick any movie to watch.');
      return;
    }
    const url = await resolveMediaUrl(chosenMovie.video);
    const dsUrl = chosenMovie.dataSaverVideo ? await resolveMediaUrl(chosenMovie.dataSaverVideo) : '';
    const finalUrl = url || dsUrl;
    if (!finalUrl) {
      showToast('No video source attached to this title.');
      return;
    }
    setDetailsMovieId(null);
    setActivePlayerMedia({
      title: chosenMovie.title,
      videoUrl: finalUrl,
      ...(dsUrl && dsUrl !== finalUrl ? { dataSaverVideoUrl: dsUrl } : {}),
      description: chosenMovie.description || '',
      fileName: buildDownloadFileName(chosenMovie.title, finalUrl),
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
    const dsUrl = m.dataSaverVideo ? await resolveMediaUrl(m.dataSaverVideo) : '';
    const finalUrl = url || dsUrl;
    if (!finalUrl) {
      showToast('No video source attached to this title.');
      return;
    }
    setDetailsMovieId(null);
    setActivePlayerMedia({
      title: m.title,
      videoUrl: finalUrl,
      ...(dsUrl && dsUrl !== finalUrl ? { dataSaverVideoUrl: dsUrl } : {}),
      description: m.description || '',
      fileName: buildDownloadFileName(m.title, finalUrl),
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
    const preferLowData = quality === 'Data Saver' || quality === '360p';
    const rawUrl = (preferLowData && (m.dataSaverVideo || '').trim()) || (m.video || m.dataSaverVideo || '').trim();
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
    const dsUrl = ep.dataSaverVideo ? await resolveMediaUrl(ep.dataSaverVideo) : '';
    const finalUrl = url || dsUrl;
    if (!finalUrl) {
      showToast('No video source attached to this episode.');
      return;
    }
    setDetailsSeasonId(null);
    setActivePlayerMedia({
      title: `Ep ${ep.episodeNumber}: ${ep.title}`,
      videoUrl: finalUrl,
      ...(dsUrl && dsUrl !== finalUrl ? { dataSaverVideoUrl: dsUrl } : {}),
      description: season?.description || '',
      fileName: buildDownloadFileName(ep.title, finalUrl),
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
    const preferLowData = quality === 'Data Saver' || quality === '360p';
    const rawUrl =
      (preferLowData && (ep.dataSaverVideo || '').trim()) || (ep.video || ep.dataSaverVideo || '').trim();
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

    const preferLowData = quality === 'Data Saver' || quality === '360p';
    const downloadable = targets.filter((ep) => Boolean((ep.video || ep.dataSaverVideo || '').trim()));
    if (downloadable.length === 0) {
      showToast('No downloadable video sources attached to the selected episodes.');
      return;
    }

    showToast(`Downloading ${downloadable.length} episode(s) in ${quality}...`);
    const labelSuffix = quality ? `_${quality.replace(/\s+/g, '')}` : '';
    for (let i = 0; i < downloadable.length; i++) {
      const ep = downloadable[i];
      const rawUrl =
        (preferLowData && (ep.dataSaverVideo || '').trim()) || (ep.video || ep.dataSaverVideo || '').trim();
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
    const rawOrigin =
      typeof window !== 'undefined' && window.location.origin
        ? window.location.origin.replace(/\/+$/, '')
        : 'https://www.vjemma.site';
    const rawHost =
      typeof window !== 'undefined' ? window.location.hostname.toLowerCase() : '';
    const baseOrigin =
      rawOrigin.toLowerCase() === 'https://vjemma.site' || rawHost.endsWith('.run.app')
        ? 'https://www.vjemma.site'
        : rawOrigin;
    const posterRaw = m?.poster || s?.poster || ch?.poster || '';
    let posterHash = 0x811c9dc5;
    for (let i = 0; i < posterRaw.length; i++) {
      posterHash ^= posterRaw.charCodeAt(i);
      posterHash = Math.imul(posterHash, 0x01000193);
    }
    const shareTag = `v4_${(posterHash >>> 0).toString(36)}`;
    const shareUrl = `${baseOrigin}/share/${encodeURIComponent(itemId)}/${shareTag}`;
    const shareText = `Watch "${itemTitle}" on ${state.settings.appName}`;
    setShareTarget({
      id: itemId,
      title: itemTitle,
      appName: state.settings.appName,
      url: shareUrl,
      text: shareText,
      poster: posterRaw,
      description: m?.description || s?.description || '',
    });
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

  return (
    <div className="min-h-screen bg-[#050508] text-white">
      {/* MINIMAL HEADER: LOGO, PROMINENT SEARCH BAR, CATEGORIES & GENRES DRAWER, VVIP BUTTON */}
      <header className="fixed inset-x-0 top-0 z-[900] flex h-16 items-center justify-between gap-2 sm:gap-3 border-b border-white/10 bg-[#08070d]/95 px-2.5 sm:px-5 backdrop-blur-md">
        <button
          type="button"
          onClick={() => {
            setSelectedHomeCategoryTag('ALL');
            setMenuDrawerOpen(false);
            switchView('home');
          }}
          className="flex min-w-0 shrink-0 items-center gap-1.5 sm:gap-2.5 text-left"
        >
          <img
            src={state.settings.logoUrl || BRAND_LOGO_URL}
            alt="vjemma.site Logo"
            loading="eager"
            fetchPriority="high"
            decoding="async"
            referrerPolicy="no-referrer"
            className="h-8 w-8 sm:h-9 sm:w-9 shrink-0 rounded-full border border-[#d4af37]/90 bg-[#050508] object-cover shadow"
          />
          <span className="hidden xs:inline sm:inline whitespace-nowrap font-brand text-sm sm:text-base font-extrabold tracking-[0.02em] text-[#facc15]">
            vjemma.site
          </span>
        </button>

        {/* PROMINENT SEARCH BAR */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            switchView('search');
          }}
          className="relative min-w-0 flex-1 max-w-md"
        >
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 sm:h-4 sm:w-4 -translate-y-1/2 text-white/55" />
          <input
            type="search"
            value={headerSearchQuery}
            onChange={(e) => {
              const val = e.target.value;
              setHeaderSearchQuery(val);
              if (currentView !== 'search' && !isAdminRoute && val.trim().length > 0) {
                switchView('search');
              }
            }}
            onFocus={() => {
              if (!isAdminRoute && currentView !== 'search') {
                switchView('search');
              }
            }}
            placeholder="Search movies, series, actors..."
            aria-label="Search movies, series, and actors"
            className="h-9 sm:h-10 w-full rounded-full border border-white/15 bg-[#12101a] pl-9 pr-3 text-xs sm:text-[13px] text-white placeholder-white/45 transition-colors focus:border-[#d4af37]/80 focus:bg-[#171422] focus:outline-none"
          />
        </form>

        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          <button
            type="button"
            onClick={() => setMenuDrawerOpen(true)}
            aria-label="Open Categories and Genres menu"
            className="relative flex h-9 items-center gap-1.5 rounded-full border border-white/15 bg-[#14111d] px-2.5 sm:px-3 text-xs font-bold text-white transition-colors hover:border-[#d4af37]/70 hover:text-[#facc15]"
          >
            <Menu className="h-4 w-4 shrink-0" />
            <span className="hidden md:inline whitespace-nowrap">Categories</span>
            {hasUnreadNotifications && !isAdminRoute && (
              <span className="absolute right-1 top-1 h-2 w-2 rounded-full bg-red-500 ring-2 ring-[#14111d]" />
            )}
          </button>

          <button
            type="button"
            onClick={() => {
              if (isAdminRoute && state.isAdminLoggedIn) {
                switchView('admin');
                return;
              }
              setPlansModalOpen(true);
            }}
            className="inline-flex h-9 shrink-0 items-center gap-1 whitespace-nowrap rounded-full bg-gradient-to-r from-[#f59e0b] to-[#facc15] px-3 sm:px-4 text-[11px] sm:text-xs font-black text-black shadow-[0_0_16px_rgba(250,204,21,0.28)] transition-transform hover:brightness-110 active:scale-95"
          >
            <Crown className="h-3.5 w-3.5 shrink-0" />
            <span>VVIP</span>
          </button>
        </div>
      </header>

      {/* CATEGORIES & GENRES SLIDE-OUT MENU DRAWER */}
      {menuDrawerOpen && (
        <div
          className="fixed inset-0 z-[1400] flex justify-end bg-black/75 backdrop-blur-xs"
          onClick={() => setMenuDrawerOpen(false)}
        >
          <aside
            className="flex h-full w-full max-w-[330px] flex-col border-l border-[#d4af37]/30 bg-[#0b0a12] shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-white/10 px-4 py-3.5">
              <div>
                <div className="font-display text-sm font-extrabold text-[#facc15]">
                  Categories &amp; Genres
                </div>
                <div className="text-[11px] text-white/55">Browse vjemma.site</div>
              </div>
              <button
                type="button"
                onClick={() => setMenuDrawerOpen(false)}
                aria-label="Close menu drawer"
                className="flex h-8 w-8 items-center justify-center rounded-full border border-white/15 bg-[#151320] text-white/80 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="border-b border-white/10 px-3 py-2.5">
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-white/45" />
                <input
                  type="text"
                  value={drawerFilter}
                  onChange={(e) => setDrawerFilter(e.target.value)}
                  placeholder="Filter categories or genres..."
                  className="h-9 w-full rounded-lg border border-white/15 bg-[#06050a] pl-8 pr-3 text-xs text-white placeholder-white/40 focus:border-[#d4af37]/70 focus:outline-none"
                />
              </div>
            </div>

            <div className="flex-1 overflow-y-auto px-3 py-3 space-y-5">
              {/* QUICK ACCOUNT & SHORTCUTS */}
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setMenuDrawerOpen(false);
                    handleHeaderAction();
                  }}
                  className="flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg border border-white/15 bg-[#14111d] px-2.5 text-xs font-bold text-white hover:border-[#d4af37]/60"
                >
                  <User className="h-3.5 w-3.5 text-[#facc15]" />
                  <span className="truncate">{state.currentUser ? 'Account' : 'Sign In'}</span>
                </button>
                {!isAdminRoute && (
                  <button
                    type="button"
                    onClick={() => {
                      setMenuDrawerOpen(false);
                      openNotificationsDrawer();
                    }}
                    className="relative flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg border border-white/15 bg-[#14111d] px-2.5 text-xs font-bold text-white hover:border-[#d4af37]/60"
                  >
                    <Bell className="h-3.5 w-3.5 text-[#facc15]" />
                    <span>Alerts</span>
                    {hasUnreadNotifications && (
                      <span className="h-2 w-2 rounded-full bg-red-500" />
                    )}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setMenuDrawerOpen(false);
                    setPrefillRequestTitle('');
                    switchView('requests');
                  }}
                  className="flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg border border-emerald-500/35 bg-emerald-950/35 px-2.5 text-xs font-bold text-emerald-300 hover:border-emerald-400"
                >
                  <MessageSquarePlus className="h-3.5 w-3.5" />
                  <span>Request</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMenuDrawerOpen(false);
                    switchView('mylist');
                  }}
                  className="flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg border border-rose-500/35 bg-rose-950/35 px-2.5 text-xs font-bold text-rose-200 hover:border-rose-400"
                >
                  <Bookmark className="h-3.5 w-3.5" />
                  <span>My List ({(state.myListIds || []).length})</span>
                </button>
                {state.isAdminLoggedIn && (
                  <button
                    type="button"
                    onClick={() => {
                      setMenuDrawerOpen(false);
                      switchView('admin');
                    }}
                    className="col-span-2 flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg border border-[#d4af37]/60 bg-[#231438] px-2.5 text-xs font-extrabold text-[#facc15]"
                  >
                    <ShieldCheck className="h-3.5 w-3.5" />
                    <span>Admin Dashboard</span>
                  </button>
                )}
              </div>

              {/* HOMEPAGE SECTIONS */}
              {(() => {
                const q = drawerFilter.trim().toLowerCase();
                const selectTag = (tag: string) => {
                  setSelectedHomeCategoryTag(tag);
                  setMenuDrawerOpen(false);
                  switchView('home');
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                };
                const secItems = HOMEPAGE_SECTIONS_LIST.filter(
                  (s) => !q || s.toLowerCase().includes(q)
                );
                const genreItems = DEFAULT_GENRES_LIST.filter(
                  (g) => !q || g.toLowerCase().includes(q)
                );

                return (
                  <>
                    <div>
                      <button
                        type="button"
                        onClick={() => selectTag('ALL')}
                        className={`mb-2 flex min-h-[36px] w-full items-center justify-between rounded-lg border px-3 text-xs font-extrabold ${
                          selectedHomeCategoryTag === 'ALL'
                            ? 'border-[#d4af37] bg-[#d4af37] text-black'
                            : 'border-white/15 bg-[#14111d] text-white hover:border-[#d4af37]/60'
                        }`}
                      >
                        <span>All Movies &amp; Series</span>
                        <span>→</span>
                      </button>
                    </div>

                    {secItems.length > 0 && (
                      <div>
                        <div className="mb-2 text-[10px] font-extrabold uppercase tracking-wider text-[#facc15]">
                          Featured Sections
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {secItems.map((sec) => (
                            <button
                              key={`drw-sec-${sec}`}
                              type="button"
                              onClick={() => selectTag(sec)}
                              className={`rounded-lg border px-2.5 py-1.5 text-[11px] font-bold transition-colors ${
                                selectedHomeCategoryTag === sec
                                  ? 'border-[#d4af37] bg-[#d4af37] text-black'
                                  : 'border-white/10 bg-[#14111d] text-white/85 hover:border-[#d4af37]/60 hover:text-white'
                              }`}
                            >
                              {sec}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    {genreItems.length > 0 && (
                      <div>
                        <div className="mb-2 text-[10px] font-extrabold uppercase tracking-wider text-[#facc15]">
                          Genres ({genreItems.length})
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {genreItems.map((g) => (
                            <button
                              key={`drw-gen-${g}`}
                              type="button"
                              onClick={() => selectTag(g)}
                              className={`rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold transition-colors ${
                                selectedHomeCategoryTag === g
                                  ? 'border-[#d4af37] bg-[#d4af37] text-black'
                                  : 'border-white/10 bg-[#12101a] text-white/80 hover:border-[#6a0dad] hover:text-white'
                              }`}
                            >
                              {g}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    {CATEGORY_GROUPS.map((grp) => {
                      const items = grp.items.filter(
                        (item) => !q || item.toLowerCase().includes(q) || grp.group.toLowerCase().includes(q)
                      );
                      if (items.length === 0) return null;
                      return (
                        <div key={`drw-grp-${grp.group}`}>
                          <div className="mb-2 text-[10px] font-extrabold uppercase tracking-wider text-[#c4b5fd]">
                            {grp.group}
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {items.map((item) => (
                              <button
                                key={`drw-cat-${item}`}
                                type="button"
                                onClick={() => selectTag(item)}
                                className={`rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold transition-colors ${
                                  selectedHomeCategoryTag === item
                                    ? 'border-[#d4af37] bg-[#d4af37] text-black'
                                    : 'border-white/10 bg-[#12101a] text-white/80 hover:border-[#6a0dad] hover:text-white'
                                }`}
                              >
                                {item}
                              </button>
                            ))}
                          </div>
                        </div>
                      );
                    })}
                  </>
                );
              })()}
            </div>
          </aside>
        </div>
      )}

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
                onOpenRequests={() => {
                  setPrefillRequestTitle('');
                  switchView('requests');
                }}
                onSubmitRequest={handleCreateMovieRequest}
                onOpenMyList={() => switchView('mylist')}
                selectedCategoryTag={selectedHomeCategoryTag}
                onSelectCategoryTag={setSelectedHomeCategoryTag}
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
                onOpenRequests={() => {
                  setPrefillRequestTitle('');
                  switchView('requests');
                }}
                onOpenMyList={() => switchView('mylist')}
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
                onOpenRequests={() => {
                  setPrefillRequestTitle('');
                  switchView('requests');
                }}
                onOpenMyList={() => switchView('mylist')}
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
                onOpenRequests={() => {
                  setPrefillRequestTitle('');
                  switchView('requests');
                }}
                onOpenMyList={() => switchView('mylist')}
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
                initialQuery={headerSearchQuery}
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
                onOpenRequests={() => {
                  setPrefillRequestTitle('');
                  switchView('requests');
                }}
                onOpenMyList={() => switchView('mylist')}
                onNotify={showToast}
              />
            )}
          </>
        )}
      </main>

      {/* FLOATING COLLAPSIBLE COMMUNITY & ALERTS PILL (MOBILE) */}
      {!isAdminRoute && (
        <FloatingCommunityPill
          settings={state.settings}
          onOpenNotifications={openNotificationsDrawer}
          hasUnreadNotifications={hasUnreadNotifications}
          onNotify={showToast}
        />
      )}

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

      <ShareModal
        target={shareTarget}
        onClose={() => setShareTarget(null)}
        onNotify={showToast}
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
