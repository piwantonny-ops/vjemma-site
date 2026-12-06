import React, { useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2, ChevronLeft, ChevronRight, Download, Film, Heart, Info, Loader2, Lock, MessageCircle, Play, Radio, RefreshCw, Share2 } from 'lucide-react';
import { checkPaymentStatusByPhoneAndRef } from '../apiClient';
import {
  clearPendingPaymentMemo,
  getSocialPlatformItems,
  isVipLabel,
  loadPendingPaymentMemo,
  normalizeSocialUrl,
  parseCategoryLine,
  parseGenreLine,
  parseMovieGenres,
  useResolvedMedia,
} from '../storage';
import { PWAInstallButton } from './PWAInstallButton';
import type {
  AppSettings,
  AppState,
  Banner,
  Episode,
  InfoModalType,
  LiveTvChannel,
  Movie,
  Season,
  UserAccount,
} from '../types';

/* --------------------------------------------------------------------------
   BANNER CAROUSEL - SMOOTH SLIDE/FADE FLIP EVERY 5 SECONDS + BANNER TEXT
-------------------------------------------------------------------------- */
const BannerSlideImage: React.FC<{ imageRef: string; priority?: boolean }> = ({
  imageRef,
  priority = false,
}) => {
  const src = useResolvedMedia(imageRef);
  const [hasError, setHasError] = useState(false);

  useEffect(() => {
    setHasError(false);
  }, [src]);

  if (!src || hasError) {
    return (
      <div className="h-full w-full bg-[radial-gradient(circle_at_center,rgba(106,13,173,0.42)_0%,#050507_78%)]" />
    );
  }
  return (
    <div className="relative h-full w-full overflow-hidden bg-[#120b20]">
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-[radial-gradient(circle_at_center,rgba(106,13,173,0.42)_0%,#0d0818_78%)]"
      />
      <img
        key={src}
        src={src}
        alt=""
        loading={priority ? 'eager' : 'lazy'}
        fetchPriority={priority ? 'high' : 'auto'}
        decoding="async"
        referrerPolicy="no-referrer"
        onError={() => setHasError(true)}
        className="relative z-10 block h-full w-full object-cover"
      />
    </div>
  );
};

const BannerCarousel: React.FC<{
  banners: Banner[];
  onBannerAction?: () => void;
}> = ({ banners, onBannerAction }) => {
  const activeBanners = banners.slice(0, 5);
  const [currentIdx, setCurrentIdx] = useState(0);

  useEffect(() => {
    if (currentIdx >= activeBanners.length) {
      setCurrentIdx(0);
    }
  }, [activeBanners.length, currentIdx]);

  useEffect(() => {
    if (activeBanners.length <= 1) return;
    const timer = window.setInterval(() => {
      setCurrentIdx((prev) => (prev + 1) % activeBanners.length);
    }, 5000);
    return () => window.clearInterval(timer);
  }, [activeBanners.length]);

  const move = (dir: number) => {
    if (activeBanners.length <= 1) return;
    setCurrentIdx((prev) => (prev + dir + activeBanners.length) % activeBanners.length);
  };

  return (
    <div className="relative aspect-[16/9] max-h-[420px] w-full overflow-hidden border-b-2 border-[#6a0dad]/70 bg-[#0d0a14]">
      {activeBanners.length === 0 ? (
        <div className="h-full w-full bg-[radial-gradient(circle_at_center,rgba(106,13,173,0.38)_0%,#050507_78%)]" />
      ) : (
        <>
          <div className="relative h-full w-full">
            {activeBanners.map((b, idx) => {
              const isActive = idx === currentIdx;
              const isPrev =
                idx === (currentIdx - 1 + activeBanners.length) % activeBanners.length;
              const hasCopy = Boolean(
                b.title?.trim() || b.subText?.trim() || b.buttonText?.trim()
              );
              return (
                <div
                  key={b.id}
                  aria-hidden={!isActive}
                  className={`absolute inset-0 h-full w-full bg-[#0a0810] transition-all duration-700 ease-in-out ${
                    isActive
                      ? 'z-10 translate-x-0 scale-100 opacity-100'
                      : isPrev
                        ? 'pointer-events-none z-0 -translate-x-8 scale-[1.01] opacity-0'
                        : 'pointer-events-none z-0 translate-x-8 scale-[1.01] opacity-0'
                  }`}
                >
                  <BannerSlideImage imageRef={b.image} priority={idx === 0} />

                  {hasCopy && (
                    <div className="absolute inset-0 flex flex-col justify-end bg-gradient-to-t from-black/90 via-black/40 to-transparent p-4 sm:p-6">
                      <div className="max-w-xl">
                        {b.title?.trim() && (
                          <h2 className="font-display text-base font-extrabold leading-tight text-white drop-shadow sm:text-2xl">
                            {b.title.trim()}
                          </h2>
                        )}
                        {b.subText?.trim() && (
                          <p className="mt-1 text-xs font-medium text-[#e6dcf5] line-clamp-2 sm:text-sm">
                            {b.subText.trim()}
                          </p>
                        )}
                        {b.buttonText?.trim() && (
                          <button
                            type="button"
                            onClick={onBannerAction}
                            className="mt-2.5 inline-flex min-h-[38px] items-center rounded-lg bg-gradient-to-r from-[#d4af37] via-[#f0cf65] to-[#d4af37] px-4 py-1.5 text-xs font-extrabold text-black shadow transition-transform active:scale-95"
                          >
                            {b.buttonText.trim()}
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {activeBanners.length > 1 && (
            <>
              <button
                type="button"
                onClick={() => move(-1)}
                aria-label="Previous banner"
                className="absolute left-3 top-1/2 z-20 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full border border-[#d4af37] bg-[#4a077a]/80 text-[#d4af37] hover:bg-[#6a0dad] transition-colors"
              >
                <ChevronLeft className="h-5 w-5" />
              </button>
              <button
                type="button"
                onClick={() => move(1)}
                aria-label="Next banner"
                className="absolute right-3 top-1/2 z-20 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full border border-[#d4af37] bg-[#4a077a]/80 text-[#d4af37] hover:bg-[#6a0dad] transition-colors"
              >
                <ChevronRight className="h-5 w-5" />
              </button>
              <div className="absolute bottom-3 left-1/2 z-20 flex -translate-x-1/2 gap-2">
                {activeBanners.map((b, idx) => (
                  <button
                    key={b.id}
                    type="button"
                    onClick={() => setCurrentIdx(idx)}
                    aria-label={`Slide ${idx + 1}`}
                    className={`h-2 rounded-full transition-all ${
                      idx === currentIdx ? 'w-6 bg-[#d4af37]' : 'w-2 bg-white/55'
                    }`}
                  />
                ))}
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
};

/* --------------------------------------------------------------------------
   SHARED POSTER ACTION BAR (LIKE / SHARE / COMMENT)
-------------------------------------------------------------------------- */
const PosterSocialBar: React.FC<{
  itemId: string;
  title: string;
  likeCount: number;
  isLiked: boolean;
  commentsCount: number;
  onLike: (id: string) => void;
  onShare: (id: string) => void;
  onOpenComments: (id: string) => void;
  overlay?: boolean;
}> = ({
  itemId,
  title,
  likeCount,
  isLiked,
  commentsCount,
  onLike,
  onShare,
  onOpenComments,
  overlay = true,
}) => {
  const buttonsRow = (
    <div className="grid grid-cols-3 divide-x divide-white/15 border-t border-[#6a0dad]/60 bg-[#0b0714]/90 backdrop-blur-xs">
      <button
        type="button"
        onClick={() => onLike(itemId)}
        aria-label={`Like ${title}`}
        className={`flex min-h-[40px] items-center justify-center gap-1 px-1 text-[11px] font-bold transition-colors ${
          isLiked ? 'text-[#d4af37]' : 'text-white hover:text-[#d4af37]'
        }`}
      >
        <Heart className={`h-3.5 w-3.5 ${isLiked ? 'fill-[#d4af37] text-[#d4af37]' : ''}`} />
        <span className="tabular-nums">{likeCount}</span>
      </button>
      <button
        type="button"
        onClick={() => onShare(itemId)}
        aria-label={`Share ${title}`}
        className="flex min-h-[40px] items-center justify-center gap-1 px-1 text-[11px] font-bold text-white hover:text-[#d4af37] transition-colors"
      >
        <Share2 className="h-3.5 w-3.5" />
        <span>Share</span>
      </button>
      <button
        type="button"
        onClick={() => onOpenComments(itemId)}
        aria-label={`Comments for ${title}`}
        className="flex min-h-[40px] items-center justify-center gap-1 px-1 text-[11px] font-bold text-white hover:text-[#d4af37] transition-colors"
      >
        <MessageCircle className="h-3.5 w-3.5" />
        <span className="tabular-nums">{commentsCount}</span>
      </button>
    </div>
  );

  if (!overlay) return buttonsRow;

  return (
    <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black via-black/85 to-transparent pt-6">
      {buttonsRow}
    </div>
  );
};

/* --------------------------------------------------------------------------
   MOVIE CARD - PILES APP LOOK (2:3 POSTER, RATING BOTTOM-LEFT, 1-LINE TITLE, GREEN-CYAN DOWNLOAD)
-------------------------------------------------------------------------- */
interface MovieCardProps {
  movie: Movie;
  settings: AppSettings;
  likeCount: number;
  isLiked: boolean;
  commentsCount: number;
  isAdmin: boolean;
  isSubscribed: boolean;
  priority?: boolean;
  onWatch: (id: string) => void;
  onOpenDetails?: (id: string) => void;
  onLike: (id: string) => void;
  onShare: (id: string) => void;
  onOpenComments: (id: string) => void;
  onAdminEdit?: (id: string) => void;
  onAdminDelete?: (id: string) => void;
}

const MovieCard: React.FC<MovieCardProps> = ({
  movie,
  settings,
  priority = false,
  onWatch,
  onOpenDetails,
}) => {
  const posterSrc = useResolvedMedia(movie.poster);
  const [posterError, setPosterError] = useState(false);

  useEffect(() => {
    setPosterError(false);
  }, [posterSrc]);

  const showRating = settings.showPosterRating !== false;

  const handleOpenDetails = () => {
    if (onOpenDetails) {
      onOpenDetails(movie.id);
    } else {
      onWatch(movie.id);
    }
  };

  return (
    <article className="group flex flex-col bg-black">
      <button
        type="button"
        onClick={handleOpenDetails}
        aria-label={`Open ${movie.title}`}
        className="relative aspect-[2/3] w-full overflow-hidden rounded-lg bg-[#0d0d12] text-left focus-visible:outline-2 focus-visible:outline-[#10b981]"
      >
        {posterSrc && !posterError ? (
          <img
            key={posterSrc}
            src={posterSrc}
            alt={movie.title}
            loading={priority ? 'eager' : 'lazy'}
            fetchPriority={priority ? 'high' : 'auto'}
            decoding="async"
            referrerPolicy="no-referrer"
            onError={() => setPosterError(true)}
            className="block h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
          />
        ) : (
          <div className="flex h-full w-full flex-col items-center justify-center gap-1.5 bg-[#0f0f15] p-2 text-center">
            <Film className="h-7 w-7 text-[#facc15]" />
            <span className="font-display text-[11px] font-semibold text-white line-clamp-2">
              {movie.title}
            </span>
          </div>
        )}

        {showRating && movie.rating?.trim() && (
          <span className="pointer-events-none absolute bottom-1.5 left-1.5 z-10 inline-flex items-center rounded bg-black/80 px-1.5 py-0.5 text-[10px] font-bold leading-none text-[#facc15] tabular-nums">
            ★ {movie.rating.trim()}
          </span>
        )}
      </button>

      <button
        type="button"
        onClick={handleOpenDetails}
        title={movie.title}
        className="mt-1.5 block w-full text-left"
      >
        <h3 className="truncate font-display text-[12px] sm:text-[13px] font-semibold leading-tight text-white">
          {movie.title}
        </h3>
      </button>

      <button
        type="button"
        onClick={handleOpenDetails}
        className="mt-1.5 flex min-h-[34px] sm:min-h-[38px] w-full items-center justify-center rounded-md bg-gradient-to-r from-[#10b981] to-[#06b6d4] px-1.5 py-1.5 text-[10px] sm:text-xs font-extrabold tracking-wide text-[#021717] transition-transform active:scale-[0.97] hover:brightness-110 whitespace-nowrap"
      >
        ⬇ DOWNLOAD
      </button>
    </article>
  );
};

interface MoviesGridProps {
  movies: Movie[];
  emptyText: string;
  isLoading?: boolean;
  skeletonCount?: number;
  errorText?: string | null;
  retryCooldownSeconds?: number;
  onRetry?: () => void;
  state: AppState;
  isSubscribed?: boolean;
  onWatch: (id: string) => void;
  onOpenDetails?: (id: string) => void;
  onLike: (id: string) => void;
  onShare: (id: string) => void;
  onOpenComments: (id: string) => void;
  onAdminEdit?: (id: string) => void;
  onAdminDelete?: (id: string) => void;
}

const MoviesSkeletonGrid: React.FC<{ count?: number; label?: string }> = ({
  count = 9,
  label = 'Loading movies...',
}) => (
  <div className="mb-7" role="status" aria-live="polite">
    <div className="mb-3 flex items-center gap-2 text-xs font-bold text-[#f0cf65]">
      <RefreshCw className="h-3.5 w-3.5 animate-spin" />
      <span>{label}</span>
    </div>
    <div className="grid grid-cols-3 gap-2 md:grid-cols-4 md:gap-3">
      {Array.from({ length: count }).map((_, idx) => (
        <div
          key={`skel-${idx}`}
          className="flex flex-col bg-black animate-pulse"
        >
          <div className="aspect-[2/3] w-full rounded-lg bg-[#141418]" />
          <div className="mt-1.5 h-3 w-4/5 rounded bg-[#1c1c22]" />
          <div className="mt-1.5 h-8 w-full rounded-md bg-[#10b981]/25" />
        </div>
      ))}
    </div>
  </div>
);

const MoviesGrid: React.FC<MoviesGridProps> = ({
  movies,
  emptyText,
  isLoading = false,
  skeletonCount = 9,
  errorText,
  retryCooldownSeconds = 0,
  onRetry,
  state,
  isSubscribed = false,
  onWatch,
  onOpenDetails,
  onLike,
  onShare,
  onOpenComments,
  onAdminEdit,
  onAdminDelete,
}) => {
  if (movies.length === 0 && isLoading) {
    return <MoviesSkeletonGrid count={skeletonCount} label="Loading movies..." />;
  }

  if (movies.length === 0) {
    const retryDisabled = retryCooldownSeconds > 0;
    return (
      <div className="mb-6 rounded-xl border border-dashed border-white/15 bg-[#0a0a0d] px-4 py-8 text-center text-sm font-medium text-white/80">
        <p>{errorText || emptyText}</p>
        {onRetry && (
          <button
            type="button"
            disabled={retryDisabled}
            onClick={onRetry}
            className="mt-3 inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-[#d4af37] bg-[#6a0dad] px-4 py-1.5 text-xs font-bold text-[#f0cf65] disabled:cursor-not-allowed disabled:opacity-60"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span>{retryDisabled ? `Wait ${retryCooldownSeconds}s...` : 'Retry'}</span>
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="mb-7 grid grid-cols-3 gap-2 md:grid-cols-4 md:gap-3">
      {movies.map((m, idx) => {
        const likeInfo = state.likes[m.id] || { count: 0, liked: false };
        const commentsCount = (state.comments[m.id] || []).length;
        return (
          <MovieCard
            key={m.id}
            movie={m}
            settings={state.settings}
            likeCount={likeInfo.count}
            isLiked={likeInfo.liked}
            commentsCount={commentsCount}
            isAdmin={state.isAdminLoggedIn}
            isSubscribed={isSubscribed}
            priority={idx < 3}
            onWatch={onWatch}
            onOpenDetails={onOpenDetails}
            onLike={onLike}
            onShare={onShare}
            onOpenComments={onOpenComments}
            onAdminEdit={onAdminEdit}
            onAdminDelete={onAdminDelete}
          />
        );
      })}
    </div>
  );
};

/* --------------------------------------------------------------------------
   FOOTER (SHARED ACROSS HOME, MOVIES, SERIES, LIVE TV)
-------------------------------------------------------------------------- */
export const SocialPlatformsRow: React.FC<{
  settings?: Partial<AppSettings>;
  onNotify?: (msg: string) => void;
  centered?: boolean;
}> = ({ settings, onNotify, centered = false }) => {
  const platformLinks = getSocialPlatformItems(settings);
  const extraSocials = (settings?.socialLinks || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  return (
    <div className={`flex flex-wrap gap-2 ${centered ? 'justify-center' : ''}`}>
      {platformLinks.map((p) =>
        p.href ? (
          <a
            key={p.key}
            href={p.href}
            target="_blank"
            rel="noopener noreferrer"
            className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border px-3.5 py-1.5 text-xs font-bold transition-colors ${p.badgeClass}`}
          >
            <span>{p.name}</span>
          </a>
        ) : (
          <button
            key={p.key}
            type="button"
            onClick={() =>
              onNotify?.(`${p.name} link not set yet. Admin can add it in Settings.`)
            }
            className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border px-3.5 py-1.5 text-xs font-bold opacity-75 transition-opacity hover:opacity-100 ${p.badgeClass}`}
          >
            <span>{p.name}</span>
          </button>
        )
      )}
      {extraSocials.map((link, idx) => (
        <a
          key={`${link}-${idx}`}
          href={normalizeSocialUrl(link)}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex min-h-[38px] items-center rounded-lg border border-[#d4af37]/50 bg-[#140e22] px-3 py-1.5 text-xs font-bold text-[#d4af37] hover:text-white"
        >
          Link {idx + 1}
        </a>
      ))}
    </div>
  );
};

const SiteFooter: React.FC<{
  settings: AppSettings;
  lastUpdatedAt?: number;
  onOpenInfo: (type: InfoModalType) => void;
  onNotify?: (msg: string) => void;
}> = ({ settings, lastUpdatedAt, onOpenInfo, onNotify }) => {
  const formattedLastUpdated =
    lastUpdatedAt && Number.isFinite(lastUpdatedAt)
      ? new Date(lastUpdatedAt).toLocaleTimeString([], {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        })
      : '';
  const fullLastUpdatedTitle =
    lastUpdatedAt && Number.isFinite(lastUpdatedAt)
      ? new Date(lastUpdatedAt).toLocaleString()
      : '';

  return (
    <footer className="mt-6 border-t-2 border-[#6a0dad]/70 bg-[#0a0712] px-4 py-7 text-center">
      <div className="mb-4 flex flex-wrap justify-center gap-4">
        {(
          [
            ['about', 'About Us'],
            ['contacts', 'Contacts'],
            ['terms', 'Terms'],
            ['privacy', 'Privacy'],
          ] as [InfoModalType, string][]
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => onOpenInfo(key)}
            className="min-h-[40px] px-2 text-xs font-bold text-[#d4af37] hover:text-white transition-colors"
          >
            {label}
          </button>
        ))}
      </div>

      <div className="mb-2 text-xs font-extrabold uppercase tracking-wider text-white">
        Our Services
      </div>
      <div className="mb-4 flex flex-wrap items-center justify-center gap-x-2.5 gap-y-1 text-xs font-semibold text-[#e6dcf5]">
        <span>Photography</span>
        <span aria-hidden="true" className="text-[#d4af37]">·</span>
        <span>Videography</span>
        <span aria-hidden="true" className="text-[#d4af37]">·</span>
        <span>Documentary</span>
        <span aria-hidden="true" className="text-[#d4af37]">·</span>
        <span>Secretary</span>
        <span aria-hidden="true" className="text-[#d4af37]">·</span>
        <span>Computer Training</span>
      </div>

      <div className="mb-4">
        <div className="mb-2 text-[11px] font-extrabold uppercase tracking-wider text-[#f0cf65]">
          Follow &amp; Contact Us
        </div>
        <SocialPlatformsRow settings={settings} onNotify={onNotify} centered />
      </div>

      <div className="mb-4 flex justify-center">
        <PWAInstallButton variant="compact" />
      </div>

      <div className="border-t border-white/15 pt-3 text-xs font-medium text-white/80">
        <div>Copyright 2026 VJ EMMA - TRUE LIGHT PRODUCTION.</div>
        {formattedLastUpdated && (
          <div
            title={fullLastUpdatedTitle}
            className="mt-1 text-[11px] font-normal text-[#b0aab8]"
          >
            Last Updated: {formattedLastUpdated}
          </div>
        )}
      </div>
    </footer>
  );
};

/* --------------------------------------------------------------------------
   1. HOME VIEW
-------------------------------------------------------------------------- */
interface HomeViewProps {
  state: AppState;
  lastUpdatedAt?: number;
  isSubscribed?: boolean;
  isCatalogLoading?: boolean;
  hasMoreMovies?: boolean;
  isLoadingMoreMovies?: boolean;
  catalogError?: string | null;
  isOfflineMode?: boolean;
  retryCooldownSeconds?: number;
  onRetry?: () => void;
  onLoadMoreMovies?: () => void;
  onWatchMovie: (id: string) => void;
  onOpenMovieDetails?: (id: string) => void;
  onOpenSeasonDetails?: (id: string) => void;
  onTapLockedVipSeason?: (season: Season) => void;
  onLikeMovie: (id: string) => void;
  onShareMovie: (id: string) => void;
  onOpenComments: (id: string) => void;
  onOpenInfo: (type: InfoModalType) => void;
  onBannerAction?: () => void;
  onNotify?: (msg: string) => void;
  onAdminEditMovie?: (id: string) => void;
  onAdminDeleteMovie?: (id: string) => void;
  onRefresh?: () => Promise<void>;
}

export const HomeView: React.FC<HomeViewProps> = ({
  state,
  lastUpdatedAt,
  isSubscribed = false,
  isCatalogLoading = false,
  hasMoreMovies = false,
  isLoadingMoreMovies = false,
  catalogError = null,
  isOfflineMode = false,
  retryCooldownSeconds = 0,
  onRetry,
  onLoadMoreMovies,
  onWatchMovie,
  onOpenMovieDetails,
  onOpenSeasonDetails,
  onTapLockedVipSeason,
  onLikeMovie,
  onShareMovie,
  onOpenComments,
  onOpenInfo,
  onBannerAction,
  onNotify,
  onAdminEditMovie,
  onAdminDeleteMovie,
  onRefresh,
}) => {
  const [pullDistance, setPullDistance] = useState(0);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [selectedHomeTag, setSelectedHomeTag] = useState('ALL');
  const touchStartYRef = useRef<number | null>(null);
  const touchStartXRef = useRef<number | null>(null);
  const isPullingRef = useRef(false);
  const loadMoreSentinelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!hasMoreMovies || isLoadingMoreMovies || !onLoadMoreMovies) return;
    const node = loadMoreSentinelRef.current;
    if (!node || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          onLoadMoreMovies();
        }
      },
      { rootMargin: '220px 0px' }
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [hasMoreMovies, isLoadingMoreMovies, onLoadMoreMovies]);

  const PULL_THRESHOLD = 64;

  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (!onRefresh || isRefreshing) return;
    if (window.scrollY > 2) return;
    const touch = e.touches[0];
    if (!touch) return;
    touchStartYRef.current = touch.clientY;
    touchStartXRef.current = touch.clientX;
    isPullingRef.current = true;
  };

  const handleTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    if (!isPullingRef.current || touchStartYRef.current === null || touchStartXRef.current === null) {
      return;
    }
    if (window.scrollY > 2) {
      isPullingRef.current = false;
      setPullDistance(0);
      return;
    }
    const touch = e.touches[0];
    if (!touch) return;
    const deltaY = touch.clientY - touchStartYRef.current;
    const deltaX = Math.abs(touch.clientX - touchStartXRef.current);
    if (deltaY <= 0 || deltaX > deltaY) {
      if (pullDistance !== 0) setPullDistance(0);
      return;
    }
    setPullDistance(Math.min(104, Math.round(deltaY * 0.55)));
  };

  const handleTouchEnd = async () => {
    if (!isPullingRef.current) return;
    isPullingRef.current = false;
    touchStartYRef.current = null;
    touchStartXRef.current = null;

    if (pullDistance >= PULL_THRESHOLD && onRefresh && !isRefreshing) {
      setIsRefreshing(true);
      setPullDistance(52);
      try {
        await onRefresh();
      } finally {
        setIsRefreshing(false);
        setPullDistance(0);
      }
    } else {
      setPullDistance(0);
    }
  };

  // Fetch/parse genres & categories lists ONCE and match movies in memory
  const homeFilterOptions = useMemo(() => {
    const homeCategoryList = parseCategoryLine(state.settings.categoryLine);
    const homeGenreList = parseGenreLine(state.settings.genreLine);
    return [
      'ALL',
      ...Array.from(
        new Map([...homeCategoryList, ...homeGenreList].map((x) => [x.toLowerCase(), x])).values()
      ),
    ];
  }, [state.settings.categoryLine, state.settings.genreLine]);

  const matchesTagSelection = (
    itemTagsSource: (string | string[] | undefined)[],
    labelStr: string | undefined,
    isSeasonItem = false
  ): boolean => {
    if (selectedHomeTag === 'ALL') return true;
    const sel = selectedHomeTag.toLowerCase();
    const tags = parseMovieGenres(...itemTagsSource).map((t) => t.toLowerCase());
    if (tags.includes(sel)) return true;
    if (sel === 'vip only' || sel === 'vip movies') return isVipLabel(labelStr);
    if (sel === 'action movies' && tags.includes('action')) return true;
    if (sel === 'comedy movies' && tags.includes('comedy')) return true;
    if (sel === 'horror movies' && tags.includes('horror')) return true;
    if (sel === 'series & seasons' && isSeasonItem) return true;
    return false;
  };

  const trendingMovies = useMemo(
    () =>
      state.movies.filter((m) =>
        matchesTagSelection([m.genres, m.genre, m.categories, m.category], m.label, false)
      ),
    [state.movies, selectedHomeTag]
  );

  const homeSeasons = useMemo(
    () =>
      [...state.seasons]
        .reverse()
        .filter((s) =>
          matchesTagSelection([s.genres, s.genre, s.categories, s.category], s.label, true)
        ),
    [state.seasons, selectedHomeTag]
  );

  const christianMovies = useMemo(
    () =>
      state.movies.filter(
        (m) =>
          (m.category || '').toLowerCase().includes('christian') ||
          (m.category || '').toLowerCase().includes('gospel') ||
          (m.genre || '').toLowerCase().includes('christian') ||
          (m.genre || '').toLowerCase().includes('faith')
      ),
    [state.movies]
  );

  // Split in memory from the same single LIMIT 20 fetch (never a second request)
  const newReleasesMovies = useMemo(() => {
    const taggedNew = state.movies.filter((m) => {
      const tags = parseMovieGenres(m.genres, m.genre, m.categories, m.category).map((t) =>
        t.toLowerCase()
      );
      return (
        tags.includes('new releases') ||
        tags.includes('new release') ||
        String(m.year || '').trim() === '2026'
      );
    });
    const source = taggedNew.length > 0 ? taggedNew : state.movies;
    return [...source]
      .sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0))
      .slice(0, 8);
  }, [state.movies]);

  const uniqueHomeSeries = useMemo(() => {
    const seen = new Map<string, Season>();
    for (const s of homeSeasons) {
      const key = (s.seriesTitle || s.id).trim().toLowerCase();
      if (!seen.has(key)) seen.set(key, s);
    }
    return Array.from(seen.values());
  }, [homeSeasons]);

  return (
    <div
      className="bg-black"
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      onTouchCancel={handleTouchEnd}
    >
      {(pullDistance > 8 || isRefreshing) && (
        <div
          style={{ height: `${Math.max(42, pullDistance)}px` }}
          className="flex items-center justify-center gap-2 overflow-hidden border-b border-[#d4af37]/30 bg-[#140a24] text-xs font-bold text-[#f0cf65] transition-all duration-150"
        >
          <RefreshCw className={`h-4 w-4 ${isRefreshing ? 'animate-spin' : ''}`} />
          <span>
            {isRefreshing
              ? 'Refreshing latest movies & series...'
              : pullDistance >= PULL_THRESHOLD
                ? 'Release to refresh'
                : 'Pull down to refresh'}
          </span>
        </div>
      )}

      <BannerCarousel banners={state.banners} onBannerAction={onBannerAction} />

      <div className="border-b border-[#d4af37]/40 bg-gradient-to-r from-[#4a077a] via-[#6a0dad] to-[#4a077a] px-4 py-4 text-center">
        <p className="font-display text-sm font-bold tracking-wide text-[#f0cf65] text-balance sm:text-base">
          VJ EMMA TRUE LIGHT PRODUCTION · THE PRIDE OF LUO PEOPLE
        </p>
      </div>

      <div className="bg-black px-2.5 py-4 sm:px-4 sm:py-5">
        {/* GENRES & CATEGORIES FILTER BAR ON HOME */}
        <div className="mb-4 flex flex-nowrap gap-2 overflow-x-auto pb-1">
          {homeFilterOptions.map((tag) => (
            <button
              key={`home-tag-${tag}`}
              type="button"
              onClick={() => setSelectedHomeTag(tag)}
              className={`min-h-[38px] shrink-0 whitespace-nowrap rounded-lg border px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                selectedHomeTag === tag
                  ? 'border-[#d4af37] bg-[#d4af37] text-black'
                  : 'border-[#6a0dad] bg-[#140e22] text-white hover:bg-[#6a0dad]/40'
              }`}
            >
              {tag === 'ALL' ? 'All' : tag}
            </button>
          ))}
        </div>

        {isOfflineMode && state.movies.length > 0 && (
          <div
            role="status"
            className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#d4af37]/50 bg-[#140e22] px-3.5 py-2.5 text-xs text-[#f0cf65]"
          >
            <span className="font-semibold">Showing saved movies - offline mode</span>
            {(onRetry || onRefresh) && (
              <button
                type="button"
                disabled={retryCooldownSeconds > 0}
                onClick={onRetry || (() => { onRefresh?.(); })}
                className="inline-flex min-h-[32px] items-center gap-1.5 rounded-lg border border-[#d4af37]/70 bg-[#6a0dad] px-3 py-1 text-[11px] font-bold text-[#f0cf65] disabled:cursor-not-allowed disabled:opacity-60"
              >
                <RefreshCw className="h-3 w-3" />
                <span>
                  {retryCooldownSeconds > 0 ? `Wait ${retryCooldownSeconds}s...` : 'Retry'}
                </span>
              </button>
            )}
          </div>
        )}

        <div className="mb-3 flex items-center justify-between border-b border-[#6a0dad]/50 pb-2">
          <h2 className="font-display text-lg font-semibold tracking-tight text-white">
            {selectedHomeTag === 'ALL' ? 'Trending Now' : selectedHomeTag}
          </h2>
          {selectedHomeTag !== 'ALL' && (
            <button
              type="button"
              onClick={() => setSelectedHomeTag('ALL')}
              className="text-xs font-bold text-[#f0cf65] hover:underline"
            >
              Show All
            </button>
          )}
        </div>
        <MoviesGrid
          movies={trendingMovies}
          isLoading={isCatalogLoading}
          skeletonCount={8}
          errorText={catalogError}
          retryCooldownSeconds={retryCooldownSeconds}
          onRetry={onRetry || (onRefresh ? () => { onRefresh(); } : undefined)}
          emptyText={
            selectedHomeTag === 'ALL'
              ? 'No movies available yet. Please check back soon.'
              : `No movies found in "${selectedHomeTag}".`
          }
          state={state}
          isSubscribed={isSubscribed}
          onWatch={onWatchMovie}
          onOpenDetails={onOpenMovieDetails}
          onLike={onLikeMovie}
          onShare={onShareMovie}
          onOpenComments={onOpenComments}
          onAdminEdit={onAdminEditMovie}
          onAdminDelete={onAdminDeleteMovie}
        />

        {(hasMoreMovies || isLoadingMoreMovies) && (
          <div ref={loadMoreSentinelRef} className="mb-6 flex flex-col items-center justify-center gap-2 py-2">
            {isLoadingMoreMovies ? (
              <div className="flex items-center gap-2 text-xs font-bold text-[#f0cf65]">
                <RefreshCw className="h-4 w-4 animate-spin" />
                <span>Loading more movies...</span>
              </div>
            ) : (
              <button
                type="button"
                onClick={onLoadMoreMovies}
                className="min-h-[42px] rounded-lg border border-[#d4af37]/70 bg-[#140e22] px-5 py-2 text-xs font-bold text-[#f0cf65] hover:bg-[#6a0dad]/40 transition-colors"
              >
                Load More Movies
              </button>
            )}
          </div>
        )}

        {selectedHomeTag === 'ALL' && (isCatalogLoading || newReleasesMovies.length > 0) && (
          <>
            <div className="mb-3 flex items-center justify-between border-b border-[#6a0dad]/50 pb-2">
              <h2 className="font-display text-lg font-semibold tracking-tight text-white">
                New Releases
              </h2>
            </div>
            <MoviesGrid
              movies={newReleasesMovies}
              isLoading={isCatalogLoading}
              skeletonCount={4}
              emptyText="No new releases yet."
              state={state}
              isSubscribed={isSubscribed}
              onWatch={onWatchMovie}
              onOpenDetails={onOpenMovieDetails}
              onLike={onLikeMovie}
              onShare={onShareMovie}
              onOpenComments={onOpenComments}
              onAdminEdit={onAdminEditMovie}
              onAdminDelete={onAdminDeleteMovie}
            />
          </>
        )}

        {uniqueHomeSeries.length > 0 && (
          <>
            <div className="mb-3 flex items-center justify-between border-b border-white/15 pb-2">
              <h2 className="font-display text-lg font-semibold tracking-tight text-white">
                Series &amp; Seasons
              </h2>
            </div>
            <div className="mb-7 grid grid-cols-3 gap-2 md:grid-cols-4 md:gap-3">
              {uniqueHomeSeries.map((s) => {
                const handleOpenSeason = () => {
                  if (onOpenSeasonDetails) {
                    onOpenSeasonDetails(s.id);
                  } else if (onTapLockedVipSeason) {
                    onTapLockedVipSeason(s);
                  }
                };

                return (
                  <article key={`home-sea-${s.id}`} className="group flex flex-col bg-black">
                    <button
                      type="button"
                      onClick={handleOpenSeason}
                      aria-label={`Open ${s.seriesTitle}`}
                      className="relative aspect-[2/3] w-full overflow-hidden rounded-lg bg-[#0d0d12] text-left focus-visible:outline-2 focus-visible:outline-[#10b981]"
                    >
                      <SeasonPoster posterRef={s.poster} title={s.seriesTitle} />
                    </button>

                    <button
                      type="button"
                      onClick={handleOpenSeason}
                      title={s.seriesTitle}
                      className="mt-1.5 block w-full text-left"
                    >
                      <h3 className="truncate font-display text-[12px] sm:text-[13px] font-semibold leading-tight text-white">
                        {s.seriesTitle}
                      </h3>
                    </button>

                    <button
                      type="button"
                      onClick={handleOpenSeason}
                      className="mt-1.5 flex min-h-[34px] sm:min-h-[38px] w-full items-center justify-center rounded-md bg-gradient-to-r from-[#10b981] to-[#06b6d4] px-1.5 py-1.5 text-[10px] sm:text-xs font-extrabold tracking-wide text-[#021717] transition-transform active:scale-[0.97] hover:brightness-110 whitespace-nowrap"
                    >
                      ⬇ DOWNLOAD
                    </button>
                  </article>
                );
              })}
            </div>
          </>
        )}

        <div className="mb-3 flex items-center justify-between border-b border-[#6a0dad]/50 pb-2">
          <h2 className="font-display text-lg font-semibold tracking-tight text-white">
            Christian Movies
          </h2>
        </div>
        <MoviesGrid
          movies={christianMovies}
          isLoading={isCatalogLoading}
          skeletonCount={4}
          emptyText="No Christian movies available yet."
          state={state}
          isSubscribed={isSubscribed}
          onWatch={onWatchMovie}
          onOpenDetails={onOpenMovieDetails}
          onLike={onLikeMovie}
          onShare={onShareMovie}
          onOpenComments={onOpenComments}
          onAdminEdit={onAdminEditMovie}
          onAdminDelete={onAdminDeleteMovie}
        />
      </div>

      <SiteFooter
        settings={state.settings}
        lastUpdatedAt={lastUpdatedAt}
        onOpenInfo={onOpenInfo}
        onNotify={onNotify}
      />
    </div>
  );
};

/* --------------------------------------------------------------------------
   2. MOVIES VIEW (ONE SINGLE HORIZONTAL LINE GENRE / CATEGORY BAR)
-------------------------------------------------------------------------- */
interface MoviesViewProps {
  state: AppState;
  lastUpdatedAt?: number;
  isSubscribed?: boolean;
  isCatalogLoading?: boolean;
  hasMoreMovies?: boolean;
  isLoadingMoreMovies?: boolean;
  onLoadMoreMovies?: () => void;
  onWatchMovie: (id: string) => void;
  onOpenMovieDetails?: (id: string) => void;
  onLikeMovie: (id: string) => void;
  onShareMovie: (id: string) => void;
  onOpenComments: (id: string) => void;
  onOpenInfo: (type: InfoModalType) => void;
  onNotify?: (msg: string) => void;
  onAdminEditMovie?: (id: string) => void;
  onAdminDeleteMovie?: (id: string) => void;
}

export const MoviesView: React.FC<MoviesViewProps> = ({
  state,
  lastUpdatedAt,
  isSubscribed = false,
  isCatalogLoading = false,
  hasMoreMovies = false,
  isLoadingMoreMovies = false,
  onLoadMoreMovies,
  onWatchMovie,
  onOpenMovieDetails,
  onLikeMovie,
  onShareMovie,
  onOpenComments,
  onOpenInfo,
  onNotify,
  onAdminEditMovie,
  onAdminDeleteMovie,
}) => {
  const [selectedGenre, setSelectedGenre] = useState('ALL');
  const moviesSentinelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!hasMoreMovies || isLoadingMoreMovies || !onLoadMoreMovies) return;
    const node = moviesSentinelRef.current;
    if (!node || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          onLoadMoreMovies();
        }
      },
      { rootMargin: '220px 0px' }
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [hasMoreMovies, isLoadingMoreMovies, onLoadMoreMovies]);

  const genreOptions = useMemo(() => {
    const parsedCategories = parseCategoryLine(state.settings.categoryLine);
    const parsedGenres = parseGenreLine(state.settings.genreLine);
    return [
      'ALL',
      ...Array.from(
        new Map([...parsedCategories, ...parsedGenres].map((x) => [x.toLowerCase(), x])).values()
      ),
    ];
  }, [state.settings.categoryLine, state.settings.genreLine]);

  const filteredMovies = useMemo(
    () =>
      state.movies.filter((m) => {
        if (selectedGenre === 'ALL') return true;
        const sel = selectedGenre.toLowerCase();
        const movieTags = parseMovieGenres(m.genres, m.genre, m.categories, m.category).map((g) =>
          g.toLowerCase()
        );

        if (movieTags.includes(sel)) return true;
        if (sel === 'vip only' || sel === 'vip movies') return isVipLabel(m.label);
        if (sel === 'action movies' && movieTags.includes('action')) return true;
        if (sel === 'comedy movies' && movieTags.includes('comedy')) return true;
        if (sel === 'horror movies' && movieTags.includes('horror')) return true;
        if (
          sel === 'christian' &&
          movieTags.some((g) => g.includes('christian') || g.includes('faith') || g.includes('gospel'))
        ) {
          return true;
        }
        return false;
      }),
    [state.movies, selectedGenre]
  );

  return (
    <div className="bg-black">
      <div className="px-2.5 py-4 sm:px-4 sm:py-5">
        <div className="mb-3 border-b border-white/15 pb-2">
          <h2 className="font-display text-lg font-semibold text-white">All Movies</h2>
        </div>

        {/* ONE SINGLE HORIZONTAL LINE OF GENRES / CATEGORIES */}
        <div className="mb-4 flex flex-nowrap gap-2 overflow-x-auto pb-1">
          {genreOptions.map((gen) => (
            <button
              key={`gen-${gen}`}
              type="button"
              onClick={() => setSelectedGenre(gen)}
              className={`min-h-[40px] shrink-0 whitespace-nowrap rounded-lg border px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                selectedGenre === gen
                  ? 'border-[#d4af37] bg-[#d4af37] text-black'
                  : 'border-[#6a0dad] bg-[#140e22] text-white hover:bg-[#6a0dad]/40'
              }`}
            >
              {gen === 'ALL' ? 'All' : gen}
            </button>
          ))}
        </div>

        <MoviesGrid
          movies={filteredMovies}
          isLoading={isCatalogLoading}
          skeletonCount={8}
          emptyText="No movies found for the selected genre."
          state={state}
          isSubscribed={isSubscribed}
          onWatch={onWatchMovie}
          onOpenDetails={onOpenMovieDetails}
          onLike={onLikeMovie}
          onShare={onShareMovie}
          onOpenComments={onOpenComments}
          onAdminEdit={onAdminEditMovie}
          onAdminDelete={onAdminDeleteMovie}
        />

        {(hasMoreMovies || isLoadingMoreMovies) && (
          <div ref={moviesSentinelRef} className="mb-6 flex flex-col items-center justify-center gap-2 py-2">
            {isLoadingMoreMovies ? (
              <div className="flex items-center gap-2 text-xs font-bold text-[#f0cf65]">
                <RefreshCw className="h-4 w-4 animate-spin" />
                <span>Loading next 8 movies...</span>
              </div>
            ) : (
              <button
                type="button"
                onClick={onLoadMoreMovies}
                className="min-h-[42px] rounded-lg border border-[#d4af37]/70 bg-[#140e22] px-5 py-2 text-xs font-bold text-[#f0cf65] hover:bg-[#6a0dad]/40 transition-colors"
              >
                Load More Movies
              </button>
            )}
          </div>
        )}
      </div>

      <SiteFooter
        settings={state.settings}
        lastUpdatedAt={lastUpdatedAt}
        onOpenInfo={onOpenInfo}
        onNotify={onNotify}
      />
    </div>
  );
};

/* --------------------------------------------------------------------------
   3. SERIES VIEW (EVERY SEASON POSTER HAS LIKE / SHARE / COMMENT)
-------------------------------------------------------------------------- */
const SeasonPoster: React.FC<{ posterRef: string; title: string }> = ({ posterRef, title }) => {
  const src = useResolvedMedia(posterRef);
  const [hasError, setHasError] = useState(false);

  useEffect(() => {
    setHasError(false);
  }, [src]);

  if (!src || hasError) {
    return (
      <div className="flex h-full w-full flex-col items-center justify-center gap-1.5 bg-gradient-to-b from-[#2b0c4e] via-[#150b24] to-[#08060c] p-3 text-center">
        <Film className="h-7 w-7 text-[#d4af37]" />
        <span className="font-display text-[11px] font-bold text-white line-clamp-2">{title}</span>
      </div>
    );
  }
  return (
    <div className="relative h-full w-full bg-gradient-to-br from-[#2b124d] via-[#170c2a] to-[#0a0712]">
      <img
        key={src}
        src={src}
        alt={title}
        loading="lazy"
        decoding="async"
        referrerPolicy="no-referrer"
        onError={() => setHasError(true)}
        className="relative z-10 block h-full w-full object-cover"
      />
    </div>
  );
};

interface SeriesViewProps {
  state: AppState;
  lastUpdatedAt?: number;
  seasons: Season[];
  episodes: Episode[];
  socialLinksRaw: string;
  isSubscribed?: boolean;
  onWatchEpisode: (id: string) => void;
  onDownloadEpisode?: (id: string) => void;
  onOpenSeasonDetails?: (id: string) => void;
  onTapLockedVipSeason?: (season: Season) => void;
  onLike: (id: string) => void;
  onShare: (id: string) => void;
  onOpenComments: (id: string) => void;
  onOpenInfo: (type: InfoModalType) => void;
  onNotify?: (msg: string) => void;
}

export const SeriesView: React.FC<SeriesViewProps> = ({
  state,
  lastUpdatedAt,
  seasons,
  onOpenSeasonDetails,
  onTapLockedVipSeason,
  onOpenInfo,
  onNotify,
}) => {
  const uniqueSeries = useMemo(() => {
    const seen = new Map<string, Season>();
    for (const s of seasons) {
      const key = (s.seriesTitle || s.id).trim().toLowerCase();
      if (!seen.has(key)) seen.set(key, s);
    }
    return Array.from(seen.values());
  }, [seasons]);

  return (
    <div className="bg-black">
      <div className="px-2.5 py-4 sm:px-4 sm:py-5">
        <div className="mb-4 border-b border-white/15 pb-2">
          <h2 className="font-display text-lg font-semibold text-white">Series &amp; Seasons</h2>
        </div>

        {uniqueSeries.length === 0 ? (
          <div className="mb-6 rounded-xl border border-dashed border-white/15 bg-[#0a0a0d] px-4 py-8 text-center text-sm font-medium text-white/80">
            No series available yet. Please check back soon.
          </div>
        ) : (
          <div className="mb-7 grid grid-cols-3 gap-2 md:grid-cols-4 md:gap-3">
            {uniqueSeries.map((s) => {
              const handleOpenPopup = () => {
                if (onOpenSeasonDetails) {
                  onOpenSeasonDetails(s.id);
                } else if (onTapLockedVipSeason) {
                  onTapLockedVipSeason(s);
                }
              };

              return (
                <article key={s.id} className="group flex flex-col bg-black">
                  <button
                    type="button"
                    onClick={handleOpenPopup}
                    aria-label={`Open ${s.seriesTitle}`}
                    className="relative aspect-[2/3] w-full overflow-hidden rounded-lg bg-[#0d0d12] text-left focus-visible:outline-2 focus-visible:outline-[#10b981]"
                  >
                    <SeasonPoster posterRef={s.poster} title={s.seriesTitle} />
                  </button>

                  <button
                    type="button"
                    onClick={handleOpenPopup}
                    title={s.seriesTitle}
                    className="mt-1.5 block w-full text-left"
                  >
                    <h3 className="truncate font-display text-[12px] sm:text-[13px] font-semibold leading-tight text-white">
                      {s.seriesTitle}
                    </h3>
                  </button>

                  <button
                    type="button"
                    onClick={handleOpenPopup}
                    className="mt-1.5 flex min-h-[34px] sm:min-h-[38px] w-full items-center justify-center rounded-md bg-gradient-to-r from-[#10b981] to-[#06b6d4] px-1.5 py-1.5 text-[10px] sm:text-xs font-extrabold tracking-wide text-[#021717] transition-transform active:scale-[0.97] hover:brightness-110 whitespace-nowrap"
                  >
                    ⬇ DOWNLOAD
                  </button>
                </article>
              );
            })}
          </div>
        )}
      </div>

      <SiteFooter
        settings={state.settings}
        lastUpdatedAt={lastUpdatedAt}
        onOpenInfo={onOpenInfo}
        onNotify={onNotify}
      />
    </div>
  );
};

/* --------------------------------------------------------------------------
   3B. LIVE TV VIEW
-------------------------------------------------------------------------- */
const LiveTvLogo: React.FC<{ posterRef?: string; name: string }> = ({ posterRef, name }) => {
  const src = useResolvedMedia(posterRef);
  const [hasError, setHasError] = useState(false);

  useEffect(() => {
    setHasError(false);
  }, [src]);

  if (!src || hasError) {
    return (
      <div className="flex h-16 w-20 shrink-0 items-center justify-center rounded-lg border border-[#d4af37]/50 bg-gradient-to-br from-[#4a077a] to-[#120b20]">
        <Radio className="h-7 w-7 text-[#f0cf65]" />
      </div>
    );
  }
  return (
    <div className="relative h-16 w-20 shrink-0 overflow-hidden rounded-lg border border-[#d4af37] bg-[#120b20]">
      <img
        key={src}
        src={src}
        alt={name}
        loading="lazy"
        decoding="async"
        referrerPolicy="no-referrer"
        onError={() => setHasError(true)}
        className="relative z-10 h-full w-full object-cover"
      />
    </div>
  );
};

interface LiveTvViewProps {
  state: AppState;
  lastUpdatedAt?: number;
  onWatchChannel: (channel: LiveTvChannel) => void;
  onLike: (id: string) => void;
  onShare: (id: string) => void;
  onOpenComments: (id: string) => void;
  onOpenInfo: (type: InfoModalType) => void;
  onNotify?: (msg: string) => void;
  onAdminEditChannel?: (id: string) => void;
  onAdminDeleteChannel?: (id: string) => void;
}

export const LiveTvView: React.FC<LiveTvViewProps> = ({
  state,
  lastUpdatedAt,
  onWatchChannel,
  onLike,
  onShare,
  onOpenComments,
  onOpenInfo,
  onNotify,
  onAdminEditChannel,
  onAdminDeleteChannel,
}) => {
  const channels = state.liveTvChannels || [];
  const showSocial = state.settings.showPosterSocialBar !== false;

  return (
    <div>
      <div className="px-4 py-5">
        <div className="mb-4 flex items-center justify-between border-b border-[#6a0dad]/50 pb-2">
          <div className="flex items-center gap-2">
            <Radio className="h-5 w-5 text-[#f0cf65]" />
            <h2 className="font-display text-lg font-semibold text-white">Live TV Channels</h2>
          </div>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-[#d4af37]/60 bg-[#6a0dad]/60 px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wider text-[#f0cf65]">
            <span className="h-2 w-2 rounded-full bg-red-500 animate-pulse" />
            Live
          </span>
        </div>

        {channels.length === 0 ? (
          <div className="mb-6 rounded-xl border border-dashed border-[#6a0dad] bg-[#110e1a] px-4 py-10 text-center">
            <Radio className="mx-auto mb-2.5 h-8 w-8 text-[#d4af37]" />
            <p className="text-sm font-semibold text-white">No Live TV channels added yet.</p>
            <p className="mt-1 text-xs text-white/75">
              Live TV streams added in Admin or Settings will appear here automatically.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
            {channels.map((ch) => {
              const likeInfo = state.likes[ch.id] || { count: 0, liked: false };
              const commentsCount = (state.comments[ch.id] || []).length;
              return (
                <article
                  key={ch.id}
                  className="flex flex-col justify-between gap-3 overflow-hidden rounded-xl border border-[#6a0dad]/70 bg-[#110e1a] shadow-lg transition-colors hover:border-[#d4af37]"
                >
                  <div className="flex flex-col gap-3 p-4 pb-0">
                    <div className="flex items-center gap-3">
                      <LiveTvLogo posterRef={ch.poster} name={ch.name} />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="inline-block h-2 w-2 shrink-0 rounded-full bg-red-500 animate-pulse" />
                          <span className="text-[10px] font-bold uppercase tracking-wider text-[#f0cf65]">
                            Live Broadcast
                          </span>
                        </div>
                        <h3 className="mt-0.5 truncate font-display text-base font-semibold text-white">
                          {ch.name}
                        </h3>
                        <p className="truncate text-xs text-[#e0d8ef]">
                          {ch.category || 'VJ EMMA Live Stream'}
                        </p>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => onWatchChannel(ch)}
                      className="flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-lg bg-gradient-to-r from-[#d4af37] via-[#f0cf65] to-[#d4af37] px-3 py-2 text-xs font-bold tracking-normal text-black shadow transition-transform active:scale-[0.98]"
                    >
                      <Play className="h-3.5 w-3.5 fill-current" />
                      <span>Watch Live TV</span>
                    </button>

                    {state.isAdminLoggedIn && (
                      <div className="grid grid-cols-2 gap-1.5">
                        <button
                          type="button"
                          onClick={() => onAdminEditChannel?.(ch.id)}
                          className="min-h-[38px] rounded-md border border-[#d4af37] bg-[#6a0dad] px-2 py-1 text-[11px] font-bold text-[#f0cf65]"
                        >
                          Edit TV Link
                        </button>
                        <button
                          type="button"
                          onClick={() => onAdminDeleteChannel?.(ch.id)}
                          className="min-h-[38px] rounded-md bg-[#b71c1c] px-2 py-1 text-[11px] font-bold text-white"
                        >
                          Delete
                        </button>
                      </div>
                    )}
                  </div>

                  {showSocial && (
                    <PosterSocialBar
                      itemId={ch.id}
                      title={ch.name}
                      likeCount={likeInfo.count}
                      isLiked={likeInfo.liked}
                      commentsCount={commentsCount}
                      onLike={onLike}
                      onShare={onShare}
                      onOpenComments={onOpenComments}
                      overlay={false}
                    />
                  )}
                </article>
              );
            })}
          </div>
        )}
      </div>

      <SiteFooter
        settings={state.settings}
        lastUpdatedAt={lastUpdatedAt}
        onOpenInfo={onOpenInfo}
        onNotify={onNotify}
      />
    </div>
  );
};

/* --------------------------------------------------------------------------
   4. SEARCH VIEW (ONLY OPENS WHEN TAPPED AT BOTTOM)
-------------------------------------------------------------------------- */
interface SearchViewProps {
  state: AppState;
  isSubscribed?: boolean;
  onWatchMovie: (id: string) => void;
  onOpenMovieDetails?: (id: string) => void;
  onWatchEpisode: (id: string) => void;
  onLikeMovie: (id: string) => void;
  onShareMovie: (id: string) => void;
  onOpenComments: (id: string) => void;
  onAdminEditMovie?: (id: string) => void;
  onAdminDeleteMovie?: (id: string) => void;
}

export const SearchView: React.FC<SearchViewProps> = ({
  state,
  isSubscribed = false,
  onWatchMovie,
  onOpenMovieDetails,
  onWatchEpisode,
  onLikeMovie,
  onShareMovie,
  onOpenComments,
  onAdminEditMovie,
  onAdminDeleteMovie,
}) => {
  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');

  // Debounce search by 500ms after user stops typing
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(query);
    }, 500);
    return () => window.clearTimeout(timer);
  }, [query]);

  const trimmed = debouncedQuery.trim().toLowerCase();
  const isDebouncing = Boolean(query.trim()) && query !== debouncedQuery;

  const matchedMovies = useMemo(
    () =>
      trimmed
        ? state.movies.filter(
            (m) =>
              m.title.toLowerCase().includes(trimmed) ||
              (m.category || '').toLowerCase().includes(trimmed) ||
              (m.genre || '').toLowerCase().includes(trimmed) ||
              (m.actors || '').toLowerCase().includes(trimmed) ||
              (m.description || '').toLowerCase().includes(trimmed)
          )
        : [],
    [state.movies, trimmed]
  );

  const matchedEpisodes = useMemo(
    () =>
      trimmed ? state.episodes.filter((ep) => ep.title.toLowerCase().includes(trimmed)) : [],
    [state.episodes, trimmed]
  );

  return (
    <div className="px-4 py-5">
      <div className="mb-4 border-b border-[#6a0dad]/50 pb-2">
        <h2 className="font-display text-lg font-extrabold text-white">Search Movies & Series</h2>
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          setDebouncedQuery(query);
        }}
        className="mb-5 flex gap-2"
      >
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Type movie, genre, or series title..."
          className="w-full min-h-[44px] rounded-lg border border-[#6a0dad] bg-[#08070d] px-3 py-2.5 text-sm text-white placeholder-white/50 focus:border-[#d4af37] focus:outline-none"
        />
        <button
          type="submit"
          className="min-h-[44px] shrink-0 rounded-lg bg-gradient-to-r from-[#d4af37] to-[#f0cf65] px-5 py-2 text-sm font-black text-black"
        >
          Go
        </button>
      </form>

      {isDebouncing ? (
        <MoviesSkeletonGrid count={4} label="Searching..." />
      ) : !trimmed ? (
        <div className="rounded-xl border border-dashed border-[#6a0dad] bg-[#110e1a] px-4 py-8 text-center text-sm font-medium text-white/80">
          Enter a movie or series name above to search.
        </div>
      ) : (
        <>
          <MoviesGrid
            movies={matchedMovies}
            emptyText="No matching movies found."
            state={state}
            isSubscribed={isSubscribed}
            onWatch={onWatchMovie}
            onOpenDetails={onOpenMovieDetails}
            onLike={onLikeMovie}
            onShare={onShareMovie}
            onOpenComments={onOpenComments}
            onAdminEdit={onAdminEditMovie}
            onAdminDelete={onAdminDeleteMovie}
          />

          {matchedEpisodes.length > 0 && (
            <div className="mt-4">
              <div className="mb-3 border-b border-[#6a0dad]/50 pb-2">
                <h3 className="font-display text-base font-extrabold text-white">Matching Episodes</h3>
              </div>
              <div className="space-y-2">
                {matchedEpisodes.map((ep) => (
                  <div
                    key={ep.id}
                    className="flex items-center justify-between gap-3 rounded-lg border border-[#6a0dad]/50 bg-[#110e1a] px-3 py-2.5"
                  >
                    <div className="text-sm font-bold text-white">
                      Episode {ep.episodeNumber}: {ep.title}
                    </div>
                    <button
                      type="button"
                      onClick={() => onWatchEpisode(ep.id)}
                      className="min-h-[40px] shrink-0 rounded-lg bg-gradient-to-r from-[#d4af37] to-[#f0cf65] px-4 py-2 text-xs font-black text-black"
                    >
                      Watch
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
};

/* --------------------------------------------------------------------------
   5. PROFILE VIEW
-------------------------------------------------------------------------- */
interface ProfileViewProps {
  state: AppState;
  isSubscribed: boolean;
  onOpenAuth: () => void;
  onLogout: () => void;
  onOpenAdmin: () => void;
  onPaymentApproved?: (user: UserAccount) => void;
  onOpenFeaturedVideoPlayer?: () => void;
  onTriggerFeaturedDownload?: () => void;
  onNotify?: (msg: string) => void;
}

export const ProfileView: React.FC<ProfileViewProps> = ({
  state,
  isSubscribed,
  onOpenAuth,
  onLogout,
  onOpenAdmin,
  onPaymentApproved,
  onOpenFeaturedVideoPlayer,
  onTriggerFeaturedDownload,
  onNotify,
}) => {
  const savedMemo = useMemo(() => loadPendingPaymentMemo(), []);
  const [checkPhone, setCheckPhone] = useState(
    () => state.currentUser?.phone || savedMemo?.phone || ''
  );
  const [checkRef, setCheckRef] = useState(() => savedMemo?.ref || '');
  const [checkingStatus, setCheckingStatus] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [statusKind, setStatusKind] = useState<'info' | 'approved' | 'error'>('info');

  const liveAccount = state.currentUser && state.currentUser.role !== 'admin'
    ? state.users.find(
        (u) =>
          (state.currentUser?.id && u.id === state.currentUser.id) ||
          u.email.toLowerCase() === state.currentUser?.email.toLowerCase() ||
          u.phone === state.currentUser?.phone
      )
    : undefined;

  const effectiveExpiry = liveAccount?.expiry || state.currentUser?.expiry || 0;
  const expiryStr = effectiveExpiry ? new Date(effectiveExpiry).toLocaleString() : '-';
  const effectiveStatus = liveAccount?.status || state.currentUser?.status;
  const wasSubscribedExpired = Boolean(
    effectiveStatus !== 'blocked' &&
      !isSubscribed &&
      (liveAccount?.subscribed || state.currentUser?.subscribed) &&
      effectiveExpiry > 0 &&
      effectiveExpiry <= Date.now()
  );

  const handleCheckPaymentStatus = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanPhone = checkPhone.trim();
    const cleanRef = checkRef.trim();
    if (!cleanPhone || !cleanRef) {
      setStatusKind('error');
      setStatusMessage('Enter both your Phone Number and Ref code.');
      return;
    }

    setCheckingStatus(true);
    setStatusMessage(null);
    try {
      const res = await checkPaymentStatusByPhoneAndRef(cleanPhone, cleanRef);
      if (!res.ok) {
        setStatusKind('error');
        setStatusMessage(res.error || 'Could not check payment status.');
        return;
      }
      if (!res.found) {
        setStatusKind('error');
        setStatusMessage(res.error || 'No payment found matching that Phone Number and Ref.');
        return;
      }
      if (res.status === 'approved' && res.user) {
        clearPendingPaymentMemo();
        onPaymentApproved?.(res.user);
        setStatusKind('approved');
        setStatusMessage(
          `APPROVED! ${res.user.plan || 'Subscription'} is active${
            res.user.expiry ? ` until ${new Date(res.user.expiry).toLocaleString()}` : ''
          }.`
        );
        onNotify?.('APPROVED! Full site access is now unlocked.');
        return;
      }
      if (res.status === 'blocked') {
        clearPendingPaymentMemo();
        setStatusKind('error');
        setStatusMessage('This payment was not approved or has been blocked by Admin.');
        return;
      }
      if (res.status === 'expired') {
        setStatusKind('error');
        setStatusMessage('This subscription has expired. Please subscribe again.');
        return;
      }
      setStatusKind('info');
      setStatusMessage('Waiting for Approval... Still pending in Admin.');
    } finally {
      setCheckingStatus(false);
    }
  };

  return (
    <div className="px-4 py-5">
      <div className="mb-3 border-b border-[#6a0dad]/50 pb-2">
        <h2 className="font-display text-lg font-extrabold text-white">My Profile</h2>
      </div>

      {!state.currentUser ? (
        <div className="mb-6 rounded-xl border border-[#6a0dad] bg-[#110e1a] p-4">
          <h3 className="mb-2 font-display text-base font-extrabold text-[#d4af37]">
            Customer Account
          </h3>
          <p className="mb-3.5 text-sm text-white/85">
            Sign in with your Phone, Email, and Password to manage your account and watch movies.
          </p>
          <button
            type="button"
            onClick={onOpenAuth}
            className="min-h-[44px] w-full rounded-lg bg-gradient-to-r from-[#6a0dad] to-[#4a077a] border border-[#d4af37] px-4 py-2.5 text-sm font-extrabold text-white"
          >
            Sign In
          </button>
        </div>
      ) : (
        <div className="mb-6 rounded-xl border border-[#6a0dad] bg-[#110e1a] p-4">
          <h3 className="mb-3 font-display text-base font-extrabold text-[#d4af37]">
            Account Details
          </h3>
          <div className="space-y-1.5 text-sm text-white">
            {(liveAccount?.name || state.currentUser.name) && (
              <div>
                <span className="font-bold text-[#f0cf65]">Name:</span>{' '}
                {liveAccount?.name || state.currentUser.name}
              </div>
            )}
            <div>
              <span className="font-bold text-[#f0cf65]">Phone:</span> {state.currentUser.phone}
            </div>
            <div>
              <span className="font-bold text-[#f0cf65]">Email:</span> {state.currentUser.email}
            </div>
            {(liveAccount?.ref || state.currentUser.ref) && (
              <div>
                <span className="font-bold text-[#f0cf65]">Payment Ref:</span>{' '}
                <span className="font-mono font-bold text-[#ffcc00]">
                  {liveAccount?.ref || state.currentUser.ref}
                </span>
              </div>
            )}
            <div>
              <span className="font-bold text-[#f0cf65]">Subscription:</span>{' '}
              {effectiveStatus === 'blocked' ? (
                <span className="font-bold text-rose-400">Blocked by Admin</span>
              ) : effectiveStatus === 'pending' && !isSubscribed ? (
                <span className="font-bold text-amber-300">
                  Waiting for Approval
                  {liveAccount?.pendingPlan ? ` (${liveAccount.pendingPlan})` : ''}
                </span>
              ) : isSubscribed ? (
                <span className="font-bold text-emerald-400">
                  APPROVED ({liveAccount?.plan || state.currentUser.plan} until {expiryStr})
                </span>
              ) : wasSubscribedExpired ? (
                <span className="font-bold text-amber-300">
                  Expired ({expiryStr}) — Tap any movie poster to subscribe
                </span>
              ) : (
                <span className="font-bold text-rose-400">
                  Not Subscribed — Tap any movie poster to subscribe
                </span>
              )}
            </div>
          </div>
          <div className="mt-4 flex flex-wrap gap-2">
            {state.isAdminLoggedIn && (
              <button
                type="button"
                onClick={onOpenAdmin}
                className="min-h-[44px] rounded-lg border border-[#d4af37] bg-gradient-to-br from-[#6a0dad] to-[#4b077e] px-4 py-2 text-xs font-bold text-white"
              >
                Open Admin Panel
              </button>
            )}
            <button
              type="button"
              onClick={onLogout}
              className="min-h-[44px] rounded-lg bg-[#b71c1c] px-4 py-2 text-xs font-bold text-white"
            >
              Sign Out
            </button>
          </div>
        </div>
      )}

      {/* CHECK PAYMENT STATUS BY PHONE + REF (FOR CUSTOMERS WHO CLOSED PAGE) */}
      <div className="mb-6 rounded-xl border border-[#d4af37]/60 bg-[#110e1a] p-4">
        <h3 className="mb-1.5 font-display text-base font-extrabold text-[#f0cf65]">
          Check Payment Status (Phone + Ref)
        </h3>
        <p className="mb-3 text-xs text-white/80">
          Already paid and closed the page? Enter your Phone Number and Ref code below to unlock the site if Admin approved your payment.
        </p>

        <form onSubmit={handleCheckPaymentStatus} className="space-y-3">
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-bold text-[#f0cf65]">Phone Number</label>
              <input
                type="tel"
                value={checkPhone}
                onChange={(e) => setCheckPhone(e.target.value)}
                placeholder="0776XXXXXX"
                required
                className="w-full min-h-[44px] rounded-lg border border-[#6a0dad]/60 bg-[#08070c] px-3 py-2 text-sm font-semibold text-white placeholder-white/40 focus:border-[#d4af37] focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-bold text-[#f0cf65]">Payment Ref</label>
              <input
                type="text"
                value={checkRef}
                onChange={(e) => setCheckRef(e.target.value)}
                placeholder="e.g. 482910"
                required
                className="w-full min-h-[44px] rounded-lg border border-[#6a0dad]/60 bg-[#08070c] px-3 py-2 font-mono text-sm font-bold uppercase text-white placeholder-white/40 focus:border-[#d4af37] focus:outline-none"
              />
            </div>
          </div>

          {statusMessage && (
            <div
              className={`rounded-lg border px-3 py-2.5 text-xs font-bold ${
                statusKind === 'approved'
                  ? 'border-emerald-400/70 bg-emerald-950/60 text-emerald-200'
                  : statusKind === 'error'
                  ? 'border-rose-500/70 bg-rose-950/60 text-rose-200'
                  : 'border-amber-400/70 bg-amber-950/50 text-amber-200'
              }`}
            >
              {statusMessage}
            </div>
          )}

          <button
            type="submit"
            disabled={checkingStatus}
            className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg bg-gradient-to-r from-[#d4af37] to-[#f0cf65] px-4 py-2 text-xs font-black uppercase tracking-wide text-black disabled:opacity-65"
          >
            {checkingStatus ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <CheckCircle2 className="h-4 w-4" />
            )}
            <span>{checkingStatus ? 'Checking...' : 'Check Status & Open Site'}</span>
          </button>
        </form>

        {(isSubscribed || statusKind === 'approved') &&
          (onOpenFeaturedVideoPlayer || onTriggerFeaturedDownload) && (
            <div className="mt-3 grid grid-cols-1 gap-2 border-t border-white/10 pt-3 sm:grid-cols-2">
              {onOpenFeaturedVideoPlayer && (
                <button
                  type="button"
                  onClick={onOpenFeaturedVideoPlayer}
                  className="flex min-h-[44px] items-center justify-center gap-2 rounded-lg bg-gradient-to-r from-[#d4af37] to-[#f0cf65] px-4 py-2 text-xs font-black uppercase text-black"
                >
                  <Play className="h-4 w-4 fill-current" />
                  <span>Video Player</span>
                </button>
              )}
              {onTriggerFeaturedDownload && (
                <button
                  type="button"
                  onClick={onTriggerFeaturedDownload}
                  className="flex min-h-[44px] items-center justify-center gap-2 rounded-lg border border-emerald-400 bg-emerald-600 px-4 py-2 text-xs font-black uppercase text-white"
                >
                  <Download className="h-4 w-4" />
                  <span>Download Movie</span>
                </button>
              )}
            </div>
          )}
      </div>

      {/* INSTALL APP CARD FOR SMARTPHONES, COMPUTERS & IPHONES */}
      <div className="mb-6 rounded-xl border border-[#d4af37]/50 bg-gradient-to-br from-[#191129] to-[#0f0b17] p-4">
        <h3 className="mb-1.5 font-display text-base font-extrabold text-[#f0cf65]">
          Install VJ EMMA App
        </h3>
        <p className="mb-3 text-xs text-white/85">
          Install directly on your Android smartphone, computer (Windows/Mac), or iPhone/iPad for instant full-screen streaming.
        </p>
        <PWAInstallButton variant="card" />
      </div>

      {/* FOLLOW & CONTACT US ON SOCIAL PLATFORMS */}
      <div className="mb-6 rounded-xl border border-[#6a0dad]/70 bg-[#110e1a] p-4">
        <h3 className="mb-1.5 font-display text-base font-semibold text-[#f0cf65]">
          Follow &amp; Contact Us
        </h3>
        <p className="mb-3 text-xs text-white/80">
          Connect with VJ EMMA - TRUE LIGHT PRODUCTION on YouTube, Facebook, and TikTok.
        </p>
        <SocialPlatformsRow settings={state.settings} onNotify={onNotify} />
      </div>
    </div>
  );
};
