import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bell,
  Bookmark,
  ChevronLeft,
  ChevronRight,
  Clock,
  Crown,
  Download,
  Film,
  Flame,
  Heart,
  Loader2,
  MessageCircle,
  MessageSquarePlus,
  Play,
  Radio,
  RefreshCw,
  Share2,
  Sparkles,
  Trophy,
} from 'lucide-react';
import {
  getEffectivePosterBadges,
  getSocialPlatformItems,
  HOMEPAGE_SECTIONS_LIST,
  isFreeItem,
  isVipLabel,
  isVvipItem,
  normalizeSocialUrl,
  parseCategoryLine,
  parseGenreLine,
  parseMovieGenres,
  useResolvedMedia,
  WHATSAPP_NUMBERS,
} from '../storage';
import { PosterCornerBadges } from './CatalogPickers';
import { CommunityHubSection, InlineMovieRequestBox } from './CommunityHub';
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
  WatchProgressEntry,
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
      <div className="h-full w-full rounded-lg bg-[radial-gradient(circle_at_center,rgba(106,13,173,0.42)_0%,#050507_78%)]" />
    );
  }
  return (
    <div className="relative h-full w-full overflow-hidden rounded-lg bg-[#0d0818] p-1 sm:p-2">
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-[radial-gradient(circle_at_center,rgba(106,13,173,0.42)_0%,#0d0818_78%)]"
      />
      <img
        aria-hidden="true"
        src={src}
        alt=""
        loading={priority ? 'eager' : 'lazy'}
        decoding="async"
        referrerPolicy="no-referrer"
        className="pointer-events-none absolute inset-0 h-full w-full scale-110 object-cover object-center opacity-35 blur-xl"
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
        className="relative z-10 block h-full w-full rounded-lg object-contain object-center"
      />
    </div>
  );
};

const BannerCarousel: React.FC<{
  banners: Banner[];
  onBannerAction?: () => void;
}> = ({ banners }) => {
  const activeBanners = banners.slice(0, 10);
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
    <div className="w-full border-b border-[#6a0dad]/60 bg-[#07050c] p-2 sm:p-3">
      <div className="relative aspect-[16/9] min-h-[210px] max-h-[520px] w-full overflow-hidden rounded-xl bg-[#0d0a14] sm:min-h-[340px] md:min-h-[420px] lg:min-h-[460px]">
        {activeBanners.length === 0 ? (
          <div className="h-full w-full bg-[radial-gradient(circle_at_center,rgba(106,13,173,0.38)_0%,#050507_78%)]" />
        ) : (
          <>
            <div className="relative h-full w-full">
              {activeBanners.map((b, idx) => {
                const isActive = idx === currentIdx;
                const isPrev =
                  idx === (currentIdx - 1 + activeBanners.length) % activeBanners.length;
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
                  className="absolute left-3 top-1/2 z-20 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full border border-[#d4af37]/80 bg-[#4a077a]/75 text-[#d4af37] hover:bg-[#6a0dad] transition-colors"
                >
                  <ChevronLeft className="h-5 w-5" />
                </button>
                <button
                  type="button"
                  onClick={() => move(1)}
                  aria-label="Next banner"
                  className="absolute right-3 top-1/2 z-20 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full border border-[#d4af37]/80 bg-[#4a077a]/75 text-[#d4af37] hover:bg-[#6a0dad] transition-colors"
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
  isInMyList?: boolean;
  priority?: boolean;
  onWatch: (id: string) => void;
  onOpenDetails?: (id: string) => void;
  onLike: (id: string) => void;
  onShare: (id: string) => void;
  onOpenComments: (id: string) => void;
  onToggleMyList?: (id: string) => void;
  onAdminEdit?: (id: string) => void;
  onAdminDelete?: (id: string) => void;
  extraFooter?: React.ReactNode;
}

const MovieCard: React.FC<MovieCardProps> = ({
  movie,
  settings,
  commentsCount,
  isInMyList = false,
  priority = false,
  onWatch,
  onOpenDetails,
  onShare,
  onOpenComments,
  onToggleMyList,
  extraFooter,
}) => {
  const posterSrc = useResolvedMedia(movie.poster);
  const [posterError, setPosterError] = useState(false);

  useEffect(() => {
    setPosterError(false);
  }, [posterSrc]);

  const showRating = settings.showPosterRating !== false;
  const isVvip = isVvipItem(movie);
  const cornerBadges = getEffectivePosterBadges(movie);
  const hasBottomRating = Boolean(showRating && movie.rating?.trim());

  const handleOpenDetails = () => {
    if (onOpenDetails) {
      onOpenDetails(movie.id);
    } else {
      onWatch(movie.id);
    }
  };

  return (
    <article className="group flex h-full flex-col bg-transparent">
      <div
        className={`relative aspect-[2/3] w-full overflow-hidden rounded-xl bg-[#0e0e14] shadow-md ${
          isVvip ? 'ring-1 ring-[#f59e0b]/90' : 'ring-1 ring-white/[0.06]'
        }`}
      >
        <button
          type="button"
          onClick={handleOpenDetails}
          aria-label={`Open ${movie.title}`}
          className="block h-full w-full text-left focus-visible:outline-2 focus-visible:outline-[#10b981]"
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
              className="block h-full w-full object-cover object-top transition-transform duration-300 group-hover:scale-[1.03]"
            />
          ) : (
            <div className="flex h-full w-full flex-col items-center justify-center gap-1.5 bg-[#0f0f15] p-2 text-center">
              <Film className="h-7 w-7 text-[#facc15]" />
              <span className="font-display text-[11px] font-semibold text-white line-clamp-2">
                {movie.title}
              </span>
            </div>
          )}
        </button>

        <PosterCornerBadges badges={cornerBadges} hasBottomRating={hasBottomRating} />

        {onToggleMyList && (
          <button
            type="button"
            onClick={() => onToggleMyList(movie.id)}
            aria-label={isInMyList ? `Remove ${movie.title} from My List` : `Save ${movie.title} to My List`}
            className={`absolute right-1 top-1 z-20 flex h-7 w-7 items-center justify-center rounded-full bg-black/75 transition-colors ${
              isInMyList ? 'text-rose-400' : 'text-white/85 hover:text-rose-300'
            }`}
          >
            <Heart className={`h-3.5 w-3.5 ${isInMyList ? 'fill-rose-500 text-rose-500' : ''}`} />
          </button>
        )}

        {showRating && movie.rating?.trim() && (
          <span className="pointer-events-none absolute bottom-1.5 left-1.5 z-10 inline-flex items-center rounded bg-black/80 px-1.5 py-0.5 text-[10px] font-bold leading-none text-[#facc15] tabular-nums">
            ★ {movie.rating.trim()}
          </span>
        )}

        {commentsCount > 0 && (
          <span className="pointer-events-none absolute bottom-1.5 right-1.5 z-10 inline-flex items-center rounded bg-black/80 px-1.5 py-0.5 text-[10px] font-bold leading-none text-white tabular-nums">
            💬 {commentsCount}
          </span>
        )}
      </div>

      <button
        type="button"
        onClick={handleOpenDetails}
        title={movie.title}
        className="mt-2 block w-full text-left"
      >
        <h3 className="line-clamp-2 min-h-[2.5em] font-display text-[12px] sm:text-[13px] font-semibold leading-[1.25] text-white">
          {movie.title}
        </h3>
      </button>

      <div className="mt-auto flex items-center gap-1.5 pt-1.5">
        <button
          type="button"
          onClick={handleOpenDetails}
          className="flex min-h-[34px] sm:min-h-[36px] min-w-0 flex-1 items-center justify-center rounded-lg bg-gradient-to-r from-[#10b981] to-[#06b6d4] px-2 py-1.5 text-[10px] sm:text-[11px] font-extrabold tracking-wide text-[#021717] transition-transform active:scale-[0.97] hover:brightness-110 whitespace-nowrap"
        >
          ⬇ DOWNLOAD
        </button>
        <button
          type="button"
          onClick={() => onOpenComments(movie.id)}
          aria-label={`Comments for ${movie.title}`}
          title="Comments"
          className="flex h-[34px] w-[34px] sm:h-[36px] sm:w-[36px] shrink-0 items-center justify-center rounded-lg border border-white/15 bg-[#12101a] text-white/80 transition-colors hover:border-[#d4af37]/70 hover:text-[#facc15]"
        >
          <MessageCircle className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={() => onShare(movie.id)}
          aria-label={`Share ${movie.title}`}
          title="Share"
          className="flex h-[34px] w-[34px] sm:h-[36px] sm:w-[36px] shrink-0 items-center justify-center rounded-lg border border-white/15 bg-[#12101a] text-white/80 transition-colors hover:border-[#d4af37]/70 hover:text-[#facc15]"
        >
          <Share2 className="h-3.5 w-3.5" />
        </button>
      </div>
      {extraFooter}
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
  myListIds?: string[];
  onWatch: (id: string) => void;
  onOpenDetails?: (id: string) => void;
  onLike: (id: string) => void;
  onShare: (id: string) => void;
  onOpenComments: (id: string) => void;
  onToggleMyList?: (id: string) => void;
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
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
      {Array.from({ length: count }).map((_, idx) => (
        <div
          key={`skel-${idx}`}
          className="flex flex-col bg-transparent animate-pulse"
        >
          <div className="aspect-[2/3] w-full rounded-xl bg-[#14141b]" />
          <div className="mt-2 h-3.5 w-4/5 rounded bg-[#1c1c24]" />
          <div className="mt-2 h-8 w-full rounded-lg bg-[#10b981]/25" />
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
  myListIds = [],
  onWatch,
  onOpenDetails,
  onLike,
  onShare,
  onOpenComments,
  onToggleMyList,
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
    <div className="mb-8 grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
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
            isInMyList={myListIds.includes(m.id)}
            priority={idx < 3}
            onWatch={onWatch}
            onOpenDetails={onOpenDetails}
            onLike={onLike}
            onShare={onShare}
            onOpenComments={onOpenComments}
            onToggleMyList={onToggleMyList}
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
  const [waOpen, setWaOpen] = useState(false);
  const platformLinks = getSocialPlatformItems(settings);
  const extraSocials = (settings?.socialLinks || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  return (
    <div>
      <div className={`flex flex-wrap gap-2 ${centered ? 'justify-center' : ''}`}>
        <button
          type="button"
          onClick={() => setWaOpen((prev) => !prev)}
          aria-expanded={waOpen}
          className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-[#25D366]/80 bg-[#0d2818] px-3.5 py-1.5 text-xs font-bold text-[#25D366] transition-colors hover:bg-[#133b23]"
        >
          <svg viewBox="0 0 24 24" fill="currentColor" className="h-3.5 w-3.5" aria-hidden="true">
            <path d="M12.04 2C6.58 2 2.13 6.45 2.13 11.91c0 1.75.46 3.45 1.32 4.95L2.05 22l5.25-1.38c1.45.79 3.08 1.21 4.74 1.21 5.46 0 9.91-4.45 9.91-9.91C21.95 6.45 17.5 2 12.04 2zm5.77 14.01c-.24.67-1.39 1.28-1.93 1.36-.49.07-1.12.1-1.81-.11-.42-.13-.96-.31-1.65-.61-2.91-1.25-4.81-4.18-4.96-4.38-.14-.19-1.18-1.57-1.18-3 0-1.43.75-2.13 1.02-2.42.27-.29.59-.36.79-.36h.56c.18 0 .42-.07.66.5.24.58.83 2.02.9 2.17.07.14.12.31.02.5-.1.19-.15.31-.29.48-.14.17-.3.38-.43.51-.14.14-.29.3-.13.58.17.29.75 1.24 1.61 2 1.11.99 2.05 1.3 2.34 1.44.29.14.46.12.63-.07.17-.19.72-.84.91-1.13.19-.29.39-.24.65-.14.27.1 1.69.8 1.98.94.29.14.48.22.55.34.07.12.07.69-.17 1.36z" />
          </svg>
          <span>WhatsApp</span>
        </button>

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

      {waOpen && (
        <div
          className={`mt-2.5 grid gap-2 rounded-xl border border-[#25D366]/60 bg-[#08130e] p-2.5 text-left sm:grid-cols-2 ${
            centered ? 'mx-auto max-w-md' : 'max-w-md'
          }`}
        >
          {WHATSAPP_NUMBERS.map((wa) => (
            <a
              key={wa.intlDigits}
              href={wa.href}
              target="_blank"
              rel="noopener noreferrer"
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
      )}
    </div>
  );
};

const SiteFooter: React.FC<{
  settings: AppSettings;
  lastUpdatedAt?: number;
  myListCount?: number;
  onOpenRequests?: () => void;
  onOpenMyList?: () => void;
  onOpenInfo: (type: InfoModalType) => void;
  onNotify?: (msg: string) => void;
}> = ({
  settings,
  lastUpdatedAt,
  myListCount = 0,
  onOpenRequests,
  onOpenMyList,
  onOpenInfo,
  onNotify,
}) => {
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
        {(onOpenRequests || onOpenMyList) && (
          <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
            {onOpenRequests && (
              <button
                type="button"
                onClick={onOpenRequests}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-[#d4af37]/70 bg-[#140e22] px-3.5 py-1.5 text-xs font-bold text-[#f0cf65] transition-colors hover:border-[#d4af37] hover:text-white"
              >
                <MessageSquarePlus className="h-3.5 w-3.5" />
                <span>Request a Movie</span>
              </button>
            )}
            {onOpenMyList && (
              <button
                type="button"
                onClick={onOpenMyList}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-rose-400/60 bg-[#140e22] px-3.5 py-1.5 text-xs font-bold text-rose-200 transition-colors hover:border-rose-400 hover:text-white"
              >
                <Bookmark className="h-3.5 w-3.5" />
                <span>My List ({myListCount})</span>
              </button>
            )}
          </div>
        )}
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
   SEASON CARD + HORIZONTAL CATEGORY ROW
-------------------------------------------------------------------------- */
interface SeasonCardItemProps {
  season: Season;
  commentsCount: number;
  isInMyList?: boolean;
  onOpen: (season: Season) => void;
  onToggleMyList?: (id: string) => void;
  extraFooter?: React.ReactNode;
}

const SeasonCardItem: React.FC<SeasonCardItemProps> = ({
  season,
  commentsCount,
  isInMyList = false,
  onOpen,
  onToggleMyList,
  extraFooter,
}) => {
  const isVvip = isVvipItem(season);
  const cornerBadges = getEffectivePosterBadges(season);

  return (
    <article className="group flex h-full flex-col bg-transparent">
      <div
        className={`relative aspect-[2/3] w-full overflow-hidden rounded-xl bg-[#0e0e14] shadow-md ${
          isVvip ? 'ring-1 ring-[#f59e0b]/90' : 'ring-1 ring-white/[0.06]'
        }`}
      >
        <button
          type="button"
          onClick={() => onOpen(season)}
          aria-label={`Open ${season.seriesTitle}`}
          className="block h-full w-full text-left focus-visible:outline-2 focus-visible:outline-[#10b981]"
        >
          <SeasonPoster posterRef={season.poster} title={season.seriesTitle} />
        </button>

        <PosterCornerBadges badges={cornerBadges} />

        {onToggleMyList && (
          <button
            type="button"
            onClick={() => onToggleMyList(season.id)}
            aria-label={isInMyList ? `Remove ${season.seriesTitle} from My List` : `Save ${season.seriesTitle} to My List`}
            className={`absolute right-1 top-1 z-20 flex h-7 w-7 items-center justify-center rounded-full bg-black/75 transition-colors ${
              isInMyList ? 'text-rose-400' : 'text-white/85 hover:text-rose-300'
            }`}
          >
            <Heart className={`h-3.5 w-3.5 ${isInMyList ? 'fill-rose-500 text-rose-500' : ''}`} />
          </button>
        )}

        {commentsCount > 0 && (
          <span className="pointer-events-none absolute bottom-1.5 right-1.5 z-10 inline-flex items-center rounded bg-black/80 px-1.5 py-0.5 text-[10px] font-bold leading-none text-white tabular-nums">
            💬 {commentsCount}
          </span>
        )}
      </div>

      <button
        type="button"
        onClick={() => onOpen(season)}
        title={season.seriesTitle}
        className="mt-2 block w-full text-left"
      >
        <h3 className="line-clamp-2 min-h-[2.5em] font-display text-[12px] sm:text-[13px] font-semibold leading-[1.25] text-white">
          {season.seriesTitle}
        </h3>
      </button>

      <button
        type="button"
        onClick={() => onOpen(season)}
        className="mt-auto flex min-h-[34px] sm:min-h-[38px] w-full items-center justify-center rounded-lg bg-gradient-to-r from-[#10b981] to-[#06b6d4] px-1.5 py-1.5 text-[10px] sm:text-xs font-extrabold tracking-wide text-[#021717] transition-transform active:scale-[0.97] hover:brightness-110 whitespace-nowrap"
      >
        ⬇ DOWNLOAD
      </button>
      {extraFooter}
    </article>
  );
};

interface HorizontalMovieRowProps {
  title: string;
  icon?: React.ReactNode;
  isGold?: boolean;
  movies?: Movie[];
  seasons?: Season[];
  state: AppState;
  isSubscribed: boolean;
  myListIds?: string[];
  comingSoonAlertIds?: string[];
  isComingSoonRow?: boolean;
  onWatchMovie: (id: string) => void;
  onOpenMovieDetails?: (id: string) => void;
  onOpenSeasonDetails?: (id: string) => void;
  onTapLockedVipSeason?: (season: Season) => void;
  onLikeMovie: (id: string) => void;
  onShareMovie: (id: string) => void;
  onOpenComments: (id: string) => void;
  onToggleMyList?: (id: string) => void;
  onToggleComingSoonNotify?: (id: string, title: string) => void;
  onSeeAll?: () => void;
}

const HorizontalMovieRow: React.FC<HorizontalMovieRowProps> = ({
  title,
  icon,
  isGold = false,
  movies = [],
  seasons = [],
  state,
  isSubscribed,
  myListIds = [],
  comingSoonAlertIds = [],
  isComingSoonRow = false,
  onWatchMovie,
  onOpenMovieDetails,
  onOpenSeasonDetails,
  onTapLockedVipSeason,
  onLikeMovie,
  onShareMovie,
  onOpenComments,
  onToggleMyList,
  onToggleComingSoonNotify,
  onSeeAll,
}) => {
  const PAGE_SIZE = 6;
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);

  if (movies.length === 0 && seasons.length === 0) return null;

  const combinedItems: ({ kind: 'movie'; item: Movie; idx: number } | { kind: 'season'; item: Season; idx: number })[] = [
    ...movies.map((item, idx) => ({ kind: 'movie' as const, item, idx })),
    ...seasons.map((item, idx) => ({ kind: 'season' as const, item, idx })),
  ];
  const totalCount = combinedItems.length;
  const shownItems = combinedItems.slice(0, visibleCount);
  const remainingCount = Math.max(0, totalCount - shownItems.length);

  return (
    <section
      className={
        isGold
          ? 'mb-8 sm:mb-10 rounded-2xl border border-[#f59e0b]/45 bg-gradient-to-b from-[#1f1505]/85 via-[#0d0a06]/90 to-[#050508] p-3.5 sm:p-5 shadow-[0_0_28px_rgba(245,158,11,0.12)]'
          : 'mb-8 sm:mb-10'
      }
    >
      <div
        className={`mb-3.5 flex items-center justify-between gap-2 pb-2 ${
          isGold ? 'border-b border-[#f59e0b]/40' : 'border-b border-white/10'
        }`}
      >
        <div className="flex min-w-0 items-center gap-1.5">
          {icon}
          <h2
            className={`truncate font-display text-base sm:text-lg font-extrabold tracking-tight ${
              isGold ? 'text-[#facc15]' : 'text-white'
            }`}
          >
            {title}
          </h2>
          <span className="shrink-0 text-[11px] font-semibold text-white/45 tabular-nums">
            ({totalCount})
          </span>
        </div>
        {onSeeAll && (
          <button
            type="button"
            onClick={onSeeAll}
            className={`min-h-[32px] shrink-0 px-2 text-xs font-bold transition-colors ${
              isGold ? 'text-[#fde047] hover:text-white' : 'text-[#f0cf65] hover:text-white'
            }`}
          >
            View All →
          </button>
        )}
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
        {shownItems.map((entry) => {
          if (entry.kind === 'movie') {
            const m = entry.item;
            const likeInfo = state.likes[m.id] || { count: 0, liked: false };
            const commentsCount = (state.comments[m.id] || []).length;
            const alerted = comingSoonAlertIds.includes(m.id);
            return (
              <MovieCard
                key={`grid-${title}-${m.id}`}
                movie={m}
                settings={state.settings}
                likeCount={likeInfo.count}
                isLiked={likeInfo.liked}
                commentsCount={commentsCount}
                isAdmin={state.isAdminLoggedIn}
                isSubscribed={isSubscribed}
                isInMyList={myListIds.includes(m.id)}
                priority={isGold && entry.idx < 4}
                onWatch={onWatchMovie}
                onOpenDetails={onOpenMovieDetails}
                onLike={onLikeMovie}
                onShare={onShareMovie}
                onOpenComments={onOpenComments}
                onToggleMyList={onToggleMyList}
                extraFooter={
                  isComingSoonRow && onToggleComingSoonNotify ? (
                    <button
                      type="button"
                      onClick={() => onToggleComingSoonNotify(m.id, m.title)}
                      className={`mt-1.5 flex min-h-[32px] w-full items-center justify-center gap-1 rounded-lg border px-1.5 py-1 text-[10px] font-extrabold transition-colors ${
                        alerted
                          ? 'border-emerald-400 bg-emerald-950/70 text-emerald-200'
                          : 'border-[#d4af37]/70 bg-[#1a112a] text-[#f0cf65] hover:bg-[#6a0dad]/50'
                      }`}
                    >
                      <Bell className="h-3 w-3" />
                      <span>{alerted ? 'Notified' : 'Notify Me'}</span>
                    </button>
                  ) : undefined
                }
              />
            );
          }

          const s = entry.item;
          const commentsCount = (state.comments[s.id] || []).length;
          const alerted = comingSoonAlertIds.includes(s.id);
          return (
            <SeasonCardItem
              key={`grid-${title}-sea-${s.id}`}
              season={s}
              commentsCount={commentsCount}
              isInMyList={myListIds.includes(s.id)}
              onToggleMyList={onToggleMyList}
              onOpen={(item) => {
                if (onOpenSeasonDetails) {
                  onOpenSeasonDetails(item.id);
                } else if (onTapLockedVipSeason) {
                  onTapLockedVipSeason(item);
                }
              }}
              extraFooter={
                isComingSoonRow && onToggleComingSoonNotify ? (
                  <button
                    type="button"
                    onClick={() => onToggleComingSoonNotify(s.id, s.seriesTitle)}
                    className={`mt-1.5 flex min-h-[32px] w-full items-center justify-center gap-1 rounded-lg border px-1.5 py-1 text-[10px] font-extrabold transition-colors ${
                      alerted
                        ? 'border-emerald-400 bg-emerald-950/70 text-emerald-200'
                        : 'border-[#d4af37]/70 bg-[#1a112a] text-[#f0cf65] hover:bg-[#6a0dad]/50'
                    }`}
                  >
                    <Bell className="h-3 w-3" />
                    <span>{alerted ? 'Notified' : 'Notify Me'}</span>
                  </button>
                ) : undefined
              }
            />
          );
        })}
      </div>

      {(remainingCount > 0 || (totalCount > PAGE_SIZE && visibleCount > PAGE_SIZE)) && (
        <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">
          {remainingCount > 0 && (
            <button
              type="button"
              onClick={() => setVisibleCount((prev) => prev + PAGE_SIZE)}
              className={`min-h-[38px] rounded-full border px-5 py-1.5 text-xs font-extrabold transition-all active:scale-[0.97] ${
                isGold
                  ? 'border-[#f59e0b]/70 bg-[#241804] text-[#facc15] hover:bg-[#3a2606]'
                  : 'border-white/15 bg-[#12101a] text-white hover:border-[#d4af37]/70 hover:text-[#facc15]'
              }`}
            >
              Load More ({remainingCount} left)
            </button>
          )}
          {onSeeAll && remainingCount > 0 && (
            <button
              type="button"
              onClick={onSeeAll}
              className="min-h-[38px] rounded-full border border-[#d4af37]/60 bg-transparent px-4 py-1.5 text-xs font-bold text-[#f0cf65] transition-colors hover:bg-[#d4af37] hover:text-black"
            >
              View All
            </button>
          )}
          {remainingCount === 0 && totalCount > PAGE_SIZE && (
            <button
              type="button"
              onClick={() => setVisibleCount(PAGE_SIZE)}
              className="min-h-[36px] rounded-full border border-white/15 bg-[#100e17] px-4 py-1 text-xs font-bold text-white/75 hover:text-white"
            >
              Show Less
            </button>
          )}
        </div>
      )}
    </section>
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
  myListIds?: string[];
  trendingTodayIds?: { id: string; count: number }[];
  watchProgressEntries?: WatchProgressEntry[];
  comingSoonAlertIds?: string[];
  onRetry?: () => void;
  onLoadMoreMovies?: () => void;
  onWatchMovie: (id: string) => void;
  onOpenMovieDetails?: (id: string) => void;
  onOpenSeasonDetails?: (id: string) => void;
  onTapLockedVipSeason?: (season: Season) => void;
  onLikeMovie: (id: string) => void;
  onShareMovie: (id: string) => void;
  onOpenComments: (id: string) => void;
  onToggleMyList?: (id: string) => void;
  onToggleComingSoonNotify?: (id: string, title: string) => void;
  onResumeWatchEntry?: (entry: WatchProgressEntry) => void;
  onOpenRequests?: () => void;
  onSubmitRequest?: (
    movieName: string,
    message: string,
    requesterName: string
  ) => Promise<{ ok: boolean; error?: string }>;
  onOpenMyList?: () => void;
  selectedCategoryTag?: string;
  onSelectCategoryTag?: (tag: string) => void;
  onOpenInfo: (type: InfoModalType) => void;
  onBannerAction?: () => void;
  onNotify?: (msg: string) => void;
  onAdminEditMovie?: (id: string) => void;
  onAdminDeleteMovie?: (id: string) => void;
  onRefresh?: () => Promise<void>;
}

const matchesHomeCategoryTag = (
  tag: string,
  itemTagsSource: (string | string[] | undefined)[],
  labelStr: string | undefined,
  isSeasonItem = false,
  badgesArr?: string[],
  sectionsArr?: string[]
): boolean => {
  const sel = tag.trim().toLowerCase();
  if (!sel || sel === 'all') return true;
  const tags = parseMovieGenres(...itemTagsSource).map((t) => t.toLowerCase());
  const badges = (badgesArr || []).map((b) => b.trim().toLowerCase());
  const sections = (sectionsArr || []).map((s) => s.trim().toLowerCase());

  if (tags.includes(sel) || sections.includes(sel) || badges.includes(sel)) return true;
  if (
    sel === 'vvip only' ||
    sel === 'vvip exclusive' ||
    sel === 'vvip early access' ||
    sel === 'vvip members only'
  ) {
    return isVvipItem({ label: labelStr, badges: badgesArr, categories: tags, sections: sectionsArr });
  }
  if (sel === 'free movies' || sel === 'free to watch') {
    return isFreeItem({ label: labelStr, badges: badgesArr, categories: tags, sections: sectionsArr });
  }
  if (sel === 'vj emma exclusives' || sel === 'vj emma exclusive') {
    return (
      sections.includes('vj emma exclusives') ||
      badges.includes('vj emma exclusive') ||
      tags.some((t) => t.includes('vj emma exclusive'))
    );
  }
  if (sel === 'fresh by vj emma') {
    return sections.includes('fresh by vj emma') || tags.includes('fresh drops');
  }
  if (sel === 'just added today') {
    return (
      sections.includes('just added today') ||
      tags.includes('just added today') ||
      badges.includes('new')
    );
  }
  if (sel === 'top 10 this week') {
    return (
      sections.includes('top 10 this week') ||
      tags.includes('top 10 today') ||
      tags.includes('trending now')
    );
  }
  if (sel === 'trending now') {
    return (
      sections.includes('trending now') ||
      badges.includes('trending') ||
      tags.includes('trending now')
    );
  }
  if (sel === 'coming soon') {
    return (
      sections.includes('coming soon') ||
      badges.includes('coming soon') ||
      tags.includes('coming soon')
    );
  }
  if (sel === 'vip only' || sel === 'vip movies') return isVipLabel(labelStr);
  if (sel === 'action movies' && tags.includes('action')) return true;
  if (sel === 'comedy movies' && tags.includes('comedy')) return true;
  if (sel === 'horror movies' && tags.includes('horror')) return true;
  if (sel === 'series & seasons' && isSeasonItem) return true;
  if (
    (sel === 'new releases' || sel === 'new release') &&
    (tags.includes('new releases') || tags.includes('new release') || badges.includes('new'))
  ) {
    return true;
  }
  return false;
};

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
  myListIds = [],
  trendingTodayIds = [],
  watchProgressEntries = [],
  comingSoonAlertIds = [],
  onRetry,
  onLoadMoreMovies,
  onWatchMovie,
  onOpenMovieDetails,
  onOpenSeasonDetails,
  onTapLockedVipSeason,
  onLikeMovie,
  onShareMovie,
  onOpenComments,
  onToggleMyList,
  onToggleComingSoonNotify,
  onResumeWatchEntry,
  onOpenRequests,
  onSubmitRequest,
  onOpenMyList,
  selectedCategoryTag,
  onSelectCategoryTag,
  onOpenInfo,
  onBannerAction,
  onNotify,
  onAdminEditMovie,
  onAdminDeleteMovie,
  onRefresh,
}) => {
  const [pullDistance, setPullDistance] = useState(0);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [internalHomeTag, setInternalHomeTag] = useState('ALL');
  const [showAllHomeFilters, setShowAllHomeFilters] = useState(false);
  const [allLatestVisibleCount, setAllLatestVisibleCount] = useState(12);
  const selectedHomeTag = selectedCategoryTag ?? internalHomeTag;
  const setSelectedHomeTag = (tag: string) => {
    setInternalHomeTag(tag);
    onSelectCategoryTag?.(tag);
  };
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

  const homeCategoryList = useMemo(
    () => parseCategoryLine(state.settings.categoryLine),
    [state.settings.categoryLine]
  );

  const homeFilterOptions = useMemo(() => {
    const homeGenreList = parseGenreLine(state.settings.genreLine);
    return [
      'ALL',
      ...Array.from(
        new Map(
          [...HOMEPAGE_SECTIONS_LIST, ...homeCategoryList, ...homeGenreList]
            .filter((x) => x.trim().toLowerCase() !== 'vj translated')
            .map((x) => [x.toLowerCase(), x])
        ).values()
      ),
    ];
  }, [homeCategoryList, state.settings.genreLine]);

  const sortedMoviesNewest = useMemo(
    () => [...state.movies].sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0)),
    [state.movies]
  );

  const uniqueHomeSeries = useMemo(() => {
    const seen = new Map<string, Season>();
    const sorted = [...state.seasons].sort((a, b) => {
      const ca = Number(a.createdAt || 0);
      const cb = Number(b.createdAt || 0);
      return cb - ca;
    });
    for (const s of sorted) {
      const key = (s.seriesTitle || s.id).trim().toLowerCase();
      if (!seen.has(key)) seen.set(key, s);
    }
    return Array.from(seen.values());
  }, [state.seasons]);

  const freshByVjEmmaMovies = useMemo(() => {
    const explicit = sortedMoviesNewest.filter((m) =>
      matchesHomeCategoryTag(
        'Fresh by VJ Emma',
        [m.genres, m.genre, m.categories, m.category],
        m.label,
        false,
        m.badges,
        m.sections
      )
    );
    const seen = new Set(explicit.map((m) => m.id));
    const combined = [...explicit];
    for (const m of sortedMoviesNewest) {
      if (combined.length >= 12) break;
      if (!seen.has(m.id)) {
        seen.add(m.id);
        combined.push(m);
      }
    }
    return combined.sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0));
  }, [sortedMoviesNewest]);

  const freshByVjEmmaSeasons = useMemo(
    () =>
      uniqueHomeSeries.filter((s) =>
        matchesHomeCategoryTag(
          'Fresh by VJ Emma',
          [s.genres, s.genre, s.categories, s.category],
          s.label,
          true,
          s.badges,
          s.sections
        )
      ),
    [uniqueHomeSeries]
  );

  const justAddedTodayMovies = useMemo(() => {
    const twoDaysAgo = Date.now() - 48 * 60 * 60 * 1000;
    const matched = sortedMoviesNewest.filter(
      (m) =>
        Number(m.createdAt || 0) >= twoDaysAgo ||
        matchesHomeCategoryTag(
          'Just Added Today',
          [m.genres, m.genre, m.categories, m.category],
          m.label,
          false,
          m.badges,
          m.sections
        )
    );
    if (matched.length > 0) return matched.slice(0, 12);
    return sortedMoviesNewest.slice(0, 12);
  }, [sortedMoviesNewest]);

  const justAddedTodaySeasons = useMemo(() => {
    const twoDaysAgo = Date.now() - 48 * 60 * 60 * 1000;
    return uniqueHomeSeries.filter(
      (s) =>
        Number(s.createdAt || 0) >= twoDaysAgo ||
        matchesHomeCategoryTag(
          'Just Added Today',
          [s.genres, s.genre, s.categories, s.category],
          s.label,
          true,
          s.badges,
          s.sections
        )
    );
  }, [uniqueHomeSeries]);

  const vjEmmaExclusiveMovies = useMemo(
    () =>
      sortedMoviesNewest.filter((m) =>
        matchesHomeCategoryTag(
          'VJ Emma Exclusives',
          [m.genres, m.genre, m.categories, m.category],
          m.label,
          false,
          m.badges,
          m.sections
        )
      ),
    [sortedMoviesNewest]
  );

  const vjEmmaExclusiveSeasons = useMemo(
    () =>
      uniqueHomeSeries.filter((s) =>
        matchesHomeCategoryTag(
          'VJ Emma Exclusives',
          [s.genres, s.genre, s.categories, s.category],
          s.label,
          true,
          s.badges,
          s.sections
        )
      ),
    [uniqueHomeSeries]
  );

  const vvipMovies = useMemo(
    () => sortedMoviesNewest.filter((m) => isVvipItem(m)),
    [sortedMoviesNewest]
  );

  const vvipSeasons = useMemo(
    () => uniqueHomeSeries.filter((s) => isVvipItem(s)),
    [uniqueHomeSeries]
  );

  const top10ThisWeekMovies = useMemo(
    () =>
      sortedMoviesNewest
        .filter((m) =>
          matchesHomeCategoryTag(
            'Top 10 This Week',
            [m.genres, m.genre, m.categories, m.category],
            m.label,
            false,
            m.badges,
            m.sections
          )
        )
        .slice(0, 10),
    [sortedMoviesNewest]
  );

  const freeSectionMovies = useMemo(
    () => sortedMoviesNewest.filter((m) => isFreeItem(m)),
    [sortedMoviesNewest]
  );

  const freeSectionSeasons = useMemo(
    () => uniqueHomeSeries.filter((s) => isFreeItem(s)),
    [uniqueHomeSeries]
  );

  const comingSoonMovies = useMemo(
    () =>
      sortedMoviesNewest.filter((m) =>
        matchesHomeCategoryTag(
          'Coming Soon',
          [m.genres, m.genre, m.categories, m.category],
          m.label,
          false,
          m.badges,
          m.sections
        )
      ),
    [sortedMoviesNewest]
  );

  const comingSoonSeasons = useMemo(
    () =>
      uniqueHomeSeries.filter((s) =>
        matchesHomeCategoryTag(
          'Coming Soon',
          [s.genres, s.genre, s.categories, s.category],
          s.label,
          true,
          s.badges,
          s.sections
        )
      ),
    [uniqueHomeSeries]
  );

  const trendingTop10Movies = useMemo(() => {
    const byId = new Map(sortedMoviesNewest.map((m) => [m.id, m]));
    const picked: Movie[] = [];
    const seen = new Set<string>();
    for (const entry of trendingTodayIds) {
      const found = byId.get(entry.id);
      if (found && !seen.has(found.id)) {
        seen.add(found.id);
        picked.push(found);
      }
      if (picked.length >= 10) break;
    }
    if (picked.length < 10) {
      const taggedTrending = sortedMoviesNewest.filter((m) =>
        matchesHomeCategoryTag(
          'Trending Now',
          [m.genres, m.genre, m.categories, m.category],
          m.label,
          false,
          m.badges,
          m.sections
        )
      );
      for (const m of [...taggedTrending, ...sortedMoviesNewest]) {
        if (!seen.has(m.id)) {
          seen.add(m.id);
          picked.push(m);
        }
        if (picked.length >= 10) break;
      }
    }
    return picked;
  }, [sortedMoviesNewest, trendingTodayIds]);

  const filteredMovies = useMemo(() => {
    if (selectedHomeTag === 'ALL') return sortedMoviesNewest;
    return sortedMoviesNewest.filter((m) =>
      matchesHomeCategoryTag(
        selectedHomeTag,
        [m.genres, m.genre, m.categories, m.category],
        m.label,
        false,
        m.badges,
        m.sections
      )
    );
  }, [sortedMoviesNewest, selectedHomeTag]);

  const filteredSeasons = useMemo(() => {
    if (selectedHomeTag === 'ALL') return uniqueHomeSeries;
    return uniqueHomeSeries.filter((s) =>
      matchesHomeCategoryTag(
        selectedHomeTag,
        [s.genres, s.genre, s.categories, s.category],
        s.label,
        true,
        s.badges,
        s.sections
      )
    );
  }, [uniqueHomeSeries, selectedHomeTag]);

  const categoryRows = useMemo(() => {
    const rows: {
      category: string;
      movies: Movie[];
      seasons: Season[];
      isComingSoon: boolean;
    }[] = [];

    const reservedLower = new Set([
      'vvip only',
      'vvip exclusive',
      'vvip early access',
      'vvip members only',
      'fresh by vj emma',
      'just added today',
      'vj emma exclusives',
      'vj emma exclusive',
      'trending now',
      'top 10 this week',
      'free movies',
      'free to watch',
      'coming soon',
      'live tv',
    ]);

    for (const category of homeCategoryList) {
      const lower = category.trim().toLowerCase();
      if (reservedLower.has(lower)) {
        continue;
      }
      const catMovies = sortedMoviesNewest.filter((m) =>
        matchesHomeCategoryTag(
          category,
          [m.genres, m.genre, m.categories, m.category],
          m.label,
          false,
          m.badges,
          m.sections
        )
      );
      const catSeasons = uniqueHomeSeries.filter((s) =>
        matchesHomeCategoryTag(
          category,
          [s.genres, s.genre, s.categories, s.category],
          s.label,
          true,
          s.badges,
          s.sections
        )
      );
      if (catMovies.length > 0 || catSeasons.length > 0) {
        rows.push({
          category,
          movies: catMovies,
          seasons: catSeasons,
          isComingSoon: lower.includes('coming soon'),
        });
      }
    }
    return rows;
  }, [homeCategoryList, sortedMoviesNewest, uniqueHomeSeries]);

  return (
    <div
      className="bg-[#050508]"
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

      <div className="border-b border-[#d4af37]/35 bg-gradient-to-r from-[#4a077a] via-[#6a0dad] to-[#4a077a] px-2 py-1 text-center">
        <p className="truncate font-display text-[10px] font-semibold leading-tight tracking-wide text-[#f0cf65] sm:text-[11px]">
          VJ EMMA TRUE LIGHT PRODUCTION - PRIDE OF LUO PEOPLE
        </p>
      </div>

      <div className="bg-[#050508] px-3 py-5 sm:px-5 sm:py-7 lg:px-6">
        <PWAInstallButton variant="banner" />

        {/* WRAPPING CATEGORIES & GENRES QUICK FILTER BAR (ZERO HORIZONTAL SCROLL) */}
        <div className="mb-7 flex flex-wrap gap-2">
          {(showAllHomeFilters ? homeFilterOptions : homeFilterOptions.slice(0, 9)).map((tag) => {
            const isGoldTag =
              tag.toLowerCase().includes('vvip');
            return (
              <button
                key={`home-tag-${tag}`}
                type="button"
                onClick={() => setSelectedHomeTag(tag)}
                className={`min-h-[36px] rounded-full border px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                  selectedHomeTag === tag
                    ? 'border-[#d4af37] bg-[#d4af37] text-black'
                    : isGoldTag
                      ? 'border-[#f59e0b]/80 bg-[#241804] text-[#facc15] hover:bg-[#3a2606]'
                      : 'border-white/15 bg-[#12101a] text-white/90 hover:border-[#d4af37]/60'
                }`}
              >
                {tag === 'ALL' ? 'All' : tag}
              </button>
            );
          })}
          {homeFilterOptions.length > 9 && (
            <button
              type="button"
              onClick={() => setShowAllHomeFilters((v) => !v)}
              className="min-h-[36px] rounded-full border border-[#d4af37]/60 bg-transparent px-3.5 py-1.5 text-xs font-bold text-[#facc15] hover:bg-[#241804]"
            >
              {showAllHomeFilters ? 'Less Categories −' : `More Categories (${homeFilterOptions.length - 9}) +`}
            </button>
          )}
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

        {selectedHomeTag === 'ALL' ? (
          <>
            {isCatalogLoading && state.movies.length === 0 && state.seasons.length === 0 ? (
              <MoviesSkeletonGrid count={9} label="Loading movies..." />
            ) : state.movies.length === 0 && state.seasons.length === 0 ? (
              <MoviesGrid
                movies={[]}
                isLoading={isCatalogLoading}
                errorText={catalogError}
                retryCooldownSeconds={retryCooldownSeconds}
                onRetry={onRetry || (onRefresh ? () => { onRefresh(); } : undefined)}
                emptyText="No movies available yet. Please check back soon."
                state={state}
                isSubscribed={isSubscribed}
                myListIds={myListIds}
                onWatch={onWatchMovie}
                onOpenDetails={onOpenMovieDetails}
                onLike={onLikeMovie}
                onShare={onShareMovie}
                onOpenComments={onOpenComments}
                onToggleMyList={onToggleMyList}
                onAdminEdit={onAdminEditMovie}
                onAdminDelete={onAdminDeleteMovie}
              />
            ) : (
              <>
                {/* 1. FRESH BY VJ EMMA — VERY TOP, NEWEST FIRST */}
                {(freshByVjEmmaMovies.length > 0 || freshByVjEmmaSeasons.length > 0) && (
                  <HorizontalMovieRow
                    title="Fresh by VJ Emma"
                    icon={<Sparkles className="h-4 w-4 text-[#facc15]" />}
                    movies={freshByVjEmmaMovies}
                    seasons={freshByVjEmmaSeasons}
                    state={state}
                    isSubscribed={isSubscribed}
                    myListIds={myListIds}
                    comingSoonAlertIds={comingSoonAlertIds}
                    onWatchMovie={onWatchMovie}
                    onOpenMovieDetails={onOpenMovieDetails}
                    onOpenSeasonDetails={onOpenSeasonDetails}
                    onTapLockedVipSeason={onTapLockedVipSeason}
                    onLikeMovie={onLikeMovie}
                    onShareMovie={onShareMovie}
                    onOpenComments={onOpenComments}
                    onToggleMyList={onToggleMyList}
                    onSeeAll={() => setSelectedHomeTag('Fresh by VJ Emma')}
                  />
                )}

                {/* 2. JUST ADDED TODAY — NEWEST UPLOADS FIRST */}
                {(justAddedTodayMovies.length > 0 || justAddedTodaySeasons.length > 0) && (
                  <HorizontalMovieRow
                    title="Just Added Today"
                    icon={<Clock className="h-4 w-4 text-[#10b981]" />}
                    movies={justAddedTodayMovies}
                    seasons={justAddedTodaySeasons}
                    state={state}
                    isSubscribed={isSubscribed}
                    myListIds={myListIds}
                    comingSoonAlertIds={comingSoonAlertIds}
                    onWatchMovie={onWatchMovie}
                    onOpenMovieDetails={onOpenMovieDetails}
                    onOpenSeasonDetails={onOpenSeasonDetails}
                    onTapLockedVipSeason={onTapLockedVipSeason}
                    onLikeMovie={onLikeMovie}
                    onShareMovie={onShareMovie}
                    onOpenComments={onOpenComments}
                    onToggleMyList={onToggleMyList}
                    onSeeAll={() => setSelectedHomeTag('Just Added Today')}
                  />
                )}

                {/* 3. CONTINUE WATCHING */}
                {watchProgressEntries.length > 0 && (
                  <section className="mb-8 sm:mb-10">
                    <div className="mb-3.5 flex items-center justify-between border-b border-white/10 pb-2">
                      <div className="flex items-center gap-1.5">
                        <Play className="h-4 w-4 text-[#10b981]" />
                        <h2 className="font-display text-base sm:text-lg font-extrabold tracking-tight text-white">
                          Continue Watching
                        </h2>
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
                      {watchProgressEntries.slice(0, 6).map((entry) => {
                        const pct =
                          entry.durationSec > 0
                            ? Math.min(100, Math.round((entry.timeSec / entry.durationSec) * 100))
                            : 0;
                        const label =
                          entry.kind === 'episode'
                            ? `Continue Ep ${
                                pct >= 85
                                  ? (entry.episodeNumber || 1) + 1
                                  : entry.episodeNumber || 1
                              }`
                            : 'Continue Watching';
                        const matchedMovie =
                          entry.kind === 'movie'
                            ? state.movies.find((m) => m.id === entry.itemId)
                            : undefined;
                        const matchedSeason =
                          entry.kind === 'episode' && entry.seasonId
                            ? state.seasons.find((s) => s.id === entry.seasonId)
                            : undefined;
                        const posterRef =
                          entry.poster || matchedMovie?.poster || matchedSeason?.poster || '';
                        const displayTitle =
                          entry.title ||
                          matchedMovie?.title ||
                          matchedSeason?.seriesTitle ||
                          'Resume';
                        return (
                          <button
                            key={`cw-${entry.mediaKey}`}
                            type="button"
                            onClick={() => onResumeWatchEntry?.(entry)}
                            className="group flex h-full w-full flex-col text-left"
                          >
                            <div className="relative aspect-[2/3] w-full overflow-hidden rounded-xl border border-[#10b981]/50 bg-[#0d0d12]">
                              <SeasonPoster posterRef={posterRef} title={displayTitle} />
                              <div className="absolute inset-x-0 bottom-0 h-1.5 bg-black/80">
                                <div
                                  className="h-full bg-gradient-to-r from-[#10b981] to-[#06b6d4]"
                                  style={{ width: `${Math.max(8, pct)}%` }}
                                />
                              </div>
                            </div>
                            <div className="mt-2 line-clamp-2 min-h-[2.5em] font-display text-[12px] sm:text-[13px] font-semibold leading-[1.25] text-white">
                              {displayTitle}
                            </div>
                            <span className="mt-auto flex min-h-[34px] w-full items-center justify-center rounded-lg bg-gradient-to-r from-[#10b981] to-[#06b6d4] px-1.5 py-1 text-[10px] sm:text-[11px] font-extrabold text-[#021717]">
                              ▶ {label}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </section>
                )}

                {/* 4. VVIP EARLY ACCESS - GOLD COLOR */}
                {(vvipMovies.length > 0 || vvipSeasons.length > 0) && (
                  <HorizontalMovieRow
                    title="VVIP Early Access"
                    icon={<Crown className="h-4 w-4 text-[#facc15]" />}
                    isGold
                    movies={vvipMovies}
                    seasons={vvipSeasons}
                    state={state}
                    isSubscribed={isSubscribed}
                    myListIds={myListIds}
                    comingSoonAlertIds={comingSoonAlertIds}
                    onWatchMovie={onWatchMovie}
                    onOpenMovieDetails={onOpenMovieDetails}
                    onOpenSeasonDetails={onOpenSeasonDetails}
                    onTapLockedVipSeason={onTapLockedVipSeason}
                    onLikeMovie={onLikeMovie}
                    onShareMovie={onShareMovie}
                    onOpenComments={onOpenComments}
                    onToggleMyList={onToggleMyList}
                    onSeeAll={() => setSelectedHomeTag('VVIP Early Access')}
                  />
                )}

                {/* 5. VJ EMMA EXCLUSIVES */}
                {(vjEmmaExclusiveMovies.length > 0 || vjEmmaExclusiveSeasons.length > 0) && (
                  <HorizontalMovieRow
                    title="VJ Emma Exclusives"
                    icon={<Crown className="h-4 w-4 text-[#a855f7]" />}
                    movies={vjEmmaExclusiveMovies}
                    seasons={vjEmmaExclusiveSeasons}
                    state={state}
                    isSubscribed={isSubscribed}
                    myListIds={myListIds}
                    comingSoonAlertIds={comingSoonAlertIds}
                    onWatchMovie={onWatchMovie}
                    onOpenMovieDetails={onOpenMovieDetails}
                    onOpenSeasonDetails={onOpenSeasonDetails}
                    onTapLockedVipSeason={onTapLockedVipSeason}
                    onLikeMovie={onLikeMovie}
                    onShareMovie={onShareMovie}
                    onOpenComments={onOpenComments}
                    onToggleMyList={onToggleMyList}
                    onSeeAll={() => setSelectedHomeTag('VJ Emma Exclusives')}
                  />
                )}

                {/* 6. TRENDING NOW */}
                {trendingTop10Movies.length > 0 && (
                  <HorizontalMovieRow
                    title="Trending Now 🔥"
                    icon={<Flame className="h-4 w-4 text-orange-400" />}
                    movies={trendingTop10Movies}
                    state={state}
                    isSubscribed={isSubscribed}
                    myListIds={myListIds}
                    onWatchMovie={onWatchMovie}
                    onOpenMovieDetails={onOpenMovieDetails}
                    onLikeMovie={onLikeMovie}
                    onShareMovie={onShareMovie}
                    onOpenComments={onOpenComments}
                    onToggleMyList={onToggleMyList}
                    onSeeAll={() => setSelectedHomeTag('Trending Now')}
                  />
                )}

                {/* 7. TOP 10 THIS WEEK */}
                {top10ThisWeekMovies.length > 0 && (
                  <HorizontalMovieRow
                    title="Top 10 This Week"
                    icon={<Trophy className="h-4 w-4 text-[#facc15]" />}
                    movies={top10ThisWeekMovies}
                    state={state}
                    isSubscribed={isSubscribed}
                    myListIds={myListIds}
                    onWatchMovie={onWatchMovie}
                    onOpenMovieDetails={onOpenMovieDetails}
                    onLikeMovie={onLikeMovie}
                    onShareMovie={onShareMovie}
                    onOpenComments={onOpenComments}
                    onToggleMyList={onToggleMyList}
                    onSeeAll={() => setSelectedHomeTag('Top 10 This Week')}
                  />
                )}

                {/* 8. FREE MOVIES */}
                {(freeSectionMovies.length > 0 || freeSectionSeasons.length > 0) && (
                  <HorizontalMovieRow
                    title="Free Movies"
                    movies={freeSectionMovies}
                    seasons={freeSectionSeasons}
                    state={state}
                    isSubscribed={isSubscribed}
                    myListIds={myListIds}
                    comingSoonAlertIds={comingSoonAlertIds}
                    onWatchMovie={onWatchMovie}
                    onOpenMovieDetails={onOpenMovieDetails}
                    onOpenSeasonDetails={onOpenSeasonDetails}
                    onTapLockedVipSeason={onTapLockedVipSeason}
                    onLikeMovie={onLikeMovie}
                    onShareMovie={onShareMovie}
                    onOpenComments={onOpenComments}
                    onToggleMyList={onToggleMyList}
                    onSeeAll={() => setSelectedHomeTag('Free Movies')}
                  />
                )}

                {/* 9. COMING SOON */}
                {(comingSoonMovies.length > 0 || comingSoonSeasons.length > 0) && (
                  <HorizontalMovieRow
                    title="Coming Soon"
                    icon={<Bell className="h-4 w-4 text-amber-400" />}
                    movies={comingSoonMovies}
                    seasons={comingSoonSeasons}
                    state={state}
                    isSubscribed={isSubscribed}
                    myListIds={myListIds}
                    comingSoonAlertIds={comingSoonAlertIds}
                    isComingSoonRow
                    onWatchMovie={onWatchMovie}
                    onOpenMovieDetails={onOpenMovieDetails}
                    onOpenSeasonDetails={onOpenSeasonDetails}
                    onTapLockedVipSeason={onTapLockedVipSeason}
                    onLikeMovie={onLikeMovie}
                    onShareMovie={onShareMovie}
                    onOpenComments={onOpenComments}
                    onToggleMyList={onToggleMyList}
                    onToggleComingSoonNotify={onToggleComingSoonNotify}
                    onSeeAll={() => setSelectedHomeTag('Coming Soon')}
                  />
                )}

                {/* 10. PER-CATEGORY SIDEWAYS SCROLL ROWS */}
                {categoryRows.map((row) => (
                  <HorizontalMovieRow
                    key={`cat-row-${row.category}`}
                    title={row.category}
                    movies={row.movies}
                    seasons={row.seasons}
                    state={state}
                    isSubscribed={isSubscribed}
                    myListIds={myListIds}
                    comingSoonAlertIds={comingSoonAlertIds}
                    isComingSoonRow={row.isComingSoon}
                    onWatchMovie={onWatchMovie}
                    onOpenMovieDetails={onOpenMovieDetails}
                    onOpenSeasonDetails={onOpenSeasonDetails}
                    onTapLockedVipSeason={onTapLockedVipSeason}
                    onLikeMovie={onLikeMovie}
                    onShareMovie={onShareMovie}
                    onOpenComments={onOpenComments}
                    onToggleMyList={onToggleMyList}
                    onToggleComingSoonNotify={onToggleComingSoonNotify}
                    onSeeAll={() => setSelectedHomeTag(row.category)}
                  />
                ))}

                {/* 11. FULL CATALOG VERTICAL GRID (2-3 MOBILE / 5-6 DESKTOP) + LOAD MORE */}
                <div className="mb-3.5 flex items-center justify-between border-b border-white/10 pb-2">
                  <h2 className="font-display text-base sm:text-lg font-extrabold tracking-tight text-white">
                    All Latest Movies
                    <span className="ml-1.5 text-[11px] font-semibold text-white/45 tabular-nums">
                      ({sortedMoviesNewest.length})
                    </span>
                  </h2>
                </div>
                <MoviesGrid
                  movies={sortedMoviesNewest.slice(0, allLatestVisibleCount)}
                  isLoading={isCatalogLoading}
                  skeletonCount={6}
                  errorText={catalogError}
                  retryCooldownSeconds={retryCooldownSeconds}
                  onRetry={onRetry || (onRefresh ? () => { onRefresh(); } : undefined)}
                  emptyText="No movies available yet."
                  state={state}
                  isSubscribed={isSubscribed}
                  myListIds={myListIds}
                  onWatch={onWatchMovie}
                  onOpenDetails={onOpenMovieDetails}
                  onLike={onLikeMovie}
                  onShare={onShareMovie}
                  onOpenComments={onOpenComments}
                  onToggleMyList={onToggleMyList}
                  onAdminEdit={onAdminEditMovie}
                  onAdminDelete={onAdminDeleteMovie}
                />
                {sortedMoviesNewest.length > allLatestVisibleCount && (
                  <div className="mb-8 flex justify-center">
                    <button
                      type="button"
                      onClick={() => setAllLatestVisibleCount((prev) => prev + 12)}
                      className="min-h-[40px] rounded-full border border-[#d4af37]/70 bg-[#14101e] px-6 py-2 text-xs font-extrabold text-[#facc15] transition-colors hover:bg-[#d4af37] hover:text-black"
                    >
                      Load More Movies ({sortedMoviesNewest.length - allLatestVisibleCount} remaining)
                    </button>
                  </div>
                )}

                {uniqueHomeSeries.length > 0 && (
                  <>
                    <div className="mb-3.5 flex items-center justify-between border-b border-white/10 pb-2">
                      <h2 className="font-display text-base sm:text-lg font-extrabold tracking-tight text-white">
                        Series &amp; Seasons
                      </h2>
                    </div>
                    <div className="mb-8 grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
                      {uniqueHomeSeries.map((s) => (
                        <SeasonCardItem
                          key={`home-sea-${s.id}`}
                          season={s}
                          commentsCount={(state.comments[s.id] || []).length}
                          isInMyList={myListIds.includes(s.id)}
                          onToggleMyList={onToggleMyList}
                          onOpen={(item) => {
                            if (onOpenSeasonDetails) {
                              onOpenSeasonDetails(item.id);
                            } else if (onTapLockedVipSeason) {
                              onTapLockedVipSeason(item);
                            }
                          }}
                        />
                      ))}
                    </div>
                  </>
                )}
              </>
            )}
          </>
        ) : (
          <>
            <div className="mb-3 flex items-center justify-between border-b border-[#6a0dad]/50 pb-2">
              <h2 className="font-display text-lg font-semibold tracking-tight text-white">
                {selectedHomeTag}
              </h2>
              <button
                type="button"
                onClick={() => setSelectedHomeTag('ALL')}
                className="text-xs font-bold text-[#f0cf65] hover:underline"
              >
                Show All
              </button>
            </div>
            <MoviesGrid
              movies={filteredMovies}
              isLoading={isCatalogLoading}
              skeletonCount={6}
              errorText={catalogError}
              retryCooldownSeconds={retryCooldownSeconds}
              onRetry={onRetry || (onRefresh ? () => { onRefresh(); } : undefined)}
              emptyText={
                filteredSeasons.length > 0
                  ? ''
                  : `No movies found in "${selectedHomeTag}".`
              }
              state={state}
              isSubscribed={isSubscribed}
              myListIds={myListIds}
              onWatch={onWatchMovie}
              onOpenDetails={onOpenMovieDetails}
              onLike={onLikeMovie}
              onShare={onShareMovie}
              onOpenComments={onOpenComments}
              onToggleMyList={onToggleMyList}
              onAdminEdit={onAdminEditMovie}
              onAdminDelete={onAdminDeleteMovie}
            />
            {filteredSeasons.length > 0 && (
              <div className="mb-8 grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
                {filteredSeasons.map((s) => (
                  <SeasonCardItem
                    key={`filt-sea-${s.id}`}
                    season={s}
                    commentsCount={(state.comments[s.id] || []).length}
                    isInMyList={myListIds.includes(s.id)}
                    onToggleMyList={onToggleMyList}
                    onOpen={(item) => {
                      if (onOpenSeasonDetails) {
                        onOpenSeasonDetails(item.id);
                      } else if (onTapLockedVipSeason) {
                        onTapLockedVipSeason(item);
                      }
                    }}
                  />
                ))}
              </div>
            )}
          </>
        )}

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

        {/* ENGAGEMENT HUB: REQUEST A MOVIE + OFFICIAL COMMUNITY */}
        <div className="mt-10 space-y-6 sm:space-y-8">
          {onSubmitRequest && (
            <InlineMovieRequestBox
              onSubmitRequest={onSubmitRequest}
              onOpenRequests={onOpenRequests}
              onNotify={onNotify}
              defaultName={state.currentUser?.name || ''}
            />
          )}
          <CommunityHubSection settings={state.settings} onNotify={onNotify} />
        </div>
      </div>

      <SiteFooter
        settings={state.settings}
        lastUpdatedAt={lastUpdatedAt}
        myListCount={myListIds.length}
        onOpenRequests={onOpenRequests}
        onOpenMyList={onOpenMyList}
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
  myListIds?: string[];
  onLoadMoreMovies?: () => void;
  onWatchMovie: (id: string) => void;
  onOpenMovieDetails?: (id: string) => void;
  onLikeMovie: (id: string) => void;
  onShareMovie: (id: string) => void;
  onOpenComments: (id: string) => void;
  onToggleMyList?: (id: string) => void;
  onOpenRequests?: () => void;
  onOpenMyList?: () => void;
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
  myListIds = [],
  onLoadMoreMovies,
  onWatchMovie,
  onOpenMovieDetails,
  onLikeMovie,
  onShareMovie,
  onOpenComments,
  onToggleMyList,
  onOpenRequests,
  onOpenMyList,
  onOpenInfo,
  onNotify,
  onAdminEditMovie,
  onAdminDeleteMovie,
}) => {
  const [selectedGenre, setSelectedGenre] = useState('ALL');
  const [showAllGenres, setShowAllGenres] = useState(false);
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
      [...state.movies]
        .sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0))
        .filter((m) =>
          matchesHomeCategoryTag(
            selectedGenre,
            [m.genres, m.genre, m.categories, m.category],
            m.label,
            false,
            m.badges,
            m.sections
          )
        ),
    [state.movies, selectedGenre]
  );

  return (
    <div className="bg-black">
      <div className="px-2.5 py-4 sm:px-4 sm:py-5">
        <div className="mb-3 border-b border-white/15 pb-2">
          <h2 className="font-display text-lg font-semibold text-white">All Movies</h2>
        </div>

        {/* WRAPPING GENRES / CATEGORIES FILTER BAR (ZERO HORIZONTAL SCROLL) */}
        <div className="mb-5 flex flex-wrap gap-2">
          {(showAllGenres ? genreOptions : genreOptions.slice(0, 9)).map((gen) => (
            <button
              key={`gen-${gen}`}
              type="button"
              onClick={() => setSelectedGenre(gen)}
              className={`min-h-[36px] rounded-full border px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                selectedGenre === gen
                  ? 'border-[#d4af37] bg-[#d4af37] text-black'
                  : 'border-white/15 bg-[#12101a] text-white/90 hover:border-[#d4af37]/60'
              }`}
            >
              {gen === 'ALL' ? 'All' : gen}
            </button>
          ))}
          {genreOptions.length > 9 && (
            <button
              type="button"
              onClick={() => setShowAllGenres((v) => !v)}
              className="min-h-[36px] rounded-full border border-[#d4af37]/60 bg-transparent px-3.5 py-1.5 text-xs font-bold text-[#facc15] hover:bg-[#241804]"
            >
              {showAllGenres ? 'Less −' : `More (${genreOptions.length - 9}) +`}
            </button>
          )}
        </div>

        <MoviesGrid
          movies={filteredMovies}
          isLoading={isCatalogLoading}
          skeletonCount={8}
          emptyText="No movies found for the selected genre."
          state={state}
          isSubscribed={isSubscribed}
          myListIds={myListIds}
          onWatch={onWatchMovie}
          onOpenDetails={onOpenMovieDetails}
          onLike={onLikeMovie}
          onShare={onShareMovie}
          onOpenComments={onOpenComments}
          onToggleMyList={onToggleMyList}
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
        myListCount={myListIds.length}
        onOpenRequests={onOpenRequests}
        onOpenMyList={onOpenMyList}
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
        className="relative z-10 block h-full w-full object-cover object-top"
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
  myListIds?: string[];
  onWatchEpisode: (id: string) => void;
  onDownloadEpisode?: (id: string) => void;
  onOpenSeasonDetails?: (id: string) => void;
  onTapLockedVipSeason?: (season: Season) => void;
  onToggleMyList?: (id: string) => void;
  onLike: (id: string) => void;
  onShare: (id: string) => void;
  onOpenComments: (id: string) => void;
  onOpenRequests?: () => void;
  onOpenMyList?: () => void;
  onOpenInfo: (type: InfoModalType) => void;
  onNotify?: (msg: string) => void;
}

export const SeriesView: React.FC<SeriesViewProps> = ({
  state,
  lastUpdatedAt,
  seasons,
  myListIds = [],
  onOpenSeasonDetails,
  onTapLockedVipSeason,
  onToggleMyList,
  onOpenRequests,
  onOpenMyList,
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
          <div className="mb-8 grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
            {uniqueSeries.map((s) => (
              <SeasonCardItem
                key={s.id}
                season={s}
                commentsCount={(state.comments[s.id] || []).length}
                isInMyList={myListIds.includes(s.id)}
                onToggleMyList={onToggleMyList}
                onOpen={(item) => {
                  if (onOpenSeasonDetails) {
                    onOpenSeasonDetails(item.id);
                  } else if (onTapLockedVipSeason) {
                    onTapLockedVipSeason(item);
                  }
                }}
              />
            ))}
          </div>
        )}
      </div>

      <SiteFooter
        settings={state.settings}
        lastUpdatedAt={lastUpdatedAt}
        myListCount={myListIds.length}
        onOpenRequests={onOpenRequests}
        onOpenMyList={onOpenMyList}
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
  onOpenRequests?: () => void;
  onOpenMyList?: () => void;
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
  onOpenRequests,
  onOpenMyList,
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
        myListCount={(state.myListIds || []).length}
        onOpenRequests={onOpenRequests}
        onOpenMyList={onOpenMyList}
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
  initialQuery?: string;
  isSubscribed?: boolean;
  myListIds?: string[];
  onWatchMovie: (id: string) => void;
  onOpenMovieDetails?: (id: string) => void;
  onOpenSeasonDetails?: (id: string) => void;
  onWatchEpisode: (id: string) => void;
  onLikeMovie: (id: string) => void;
  onShareMovie: (id: string) => void;
  onOpenComments: (id: string) => void;
  onToggleMyList?: (id: string) => void;
  onOpenRequests?: (prefillTitle?: string) => void;
  onAdminEditMovie?: (id: string) => void;
  onAdminDeleteMovie?: (id: string) => void;
}

export const SearchView: React.FC<SearchViewProps> = ({
  state,
  initialQuery = '',
  isSubscribed = false,
  myListIds = [],
  onWatchMovie,
  onOpenMovieDetails,
  onOpenSeasonDetails,
  onWatchEpisode,
  onLikeMovie,
  onShareMovie,
  onOpenComments,
  onToggleMyList,
  onOpenRequests,
  onAdminEditMovie,
  onAdminDeleteMovie,
}) => {
  const [query, setQuery] = useState(initialQuery);
  const [debouncedQuery, setDebouncedQuery] = useState(initialQuery);

  useEffect(() => {
    if (initialQuery !== undefined) {
      setQuery(initialQuery);
      setDebouncedQuery(initialQuery);
    }
  }, [initialQuery]);

  // Debounce search by 350ms after user stops typing
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(query);
    }, 350);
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
              parseMovieGenres(m.categories, m.category).join(' ').toLowerCase().includes(trimmed) ||
              parseMovieGenres(m.genres, m.genre).join(' ').toLowerCase().includes(trimmed) ||
              (m.actors || '').toLowerCase().includes(trimmed) ||
              (m.description || '').toLowerCase().includes(trimmed)
          )
        : [],
    [state.movies, trimmed]
  );

  const matchedSeasons = useMemo(() => {
    if (!trimmed) return [];
    const seen = new Map<string, Season>();
    for (const s of state.seasons) {
      const hit =
        s.seriesTitle.toLowerCase().includes(trimmed) ||
        (s.actors || '').toLowerCase().includes(trimmed) ||
        parseMovieGenres(s.categories, s.category).join(' ').toLowerCase().includes(trimmed) ||
        parseMovieGenres(s.genres, s.genre).join(' ').toLowerCase().includes(trimmed) ||
        (s.description || '').toLowerCase().includes(trimmed);
      if (hit) {
        const key = (s.seriesTitle || s.id).trim().toLowerCase();
        if (!seen.has(key)) seen.set(key, s);
      }
    }
    return Array.from(seen.values());
  }, [state.seasons, trimmed]);

  const matchedEpisodes = useMemo(
    () =>
      trimmed ? state.episodes.filter((ep) => ep.title.toLowerCase().includes(trimmed)) : [],
    [state.episodes, trimmed]
  );

  const totalMatches = matchedMovies.length + matchedSeasons.length + matchedEpisodes.length;

  return (
    <div className="px-4 py-5">
      <div className="mb-4 border-b border-[#6a0dad]/50 pb-2">
        <h2 className="font-display text-lg font-extrabold text-white">Search Movies, Series &amp; Actors</h2>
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
          placeholder="Search by movie title, actor, or series..."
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
          Enter a movie, actor, or series name above to search.
        </div>
      ) : totalMatches === 0 ? (
        <div className="rounded-xl border border-dashed border-[#d4af37]/50 bg-[#110e1a] px-4 py-8 text-center">
          <p className="text-sm font-semibold text-white">
            No results found for &ldquo;{debouncedQuery.trim()}&rdquo;.
          </p>
          <p className="mt-1 text-xs text-white/75">
            Want VJ Emma to translate or upload this movie? Send a request right now.
          </p>
          {onOpenRequests && (
            <button
              type="button"
              onClick={() => onOpenRequests(debouncedQuery.trim())}
              className="mt-4 inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-gradient-to-r from-[#10b981] to-[#06b6d4] px-5 py-2 text-xs font-black uppercase text-[#021717]"
            >
              <MessageSquarePlus className="h-4 w-4" />
              <span>Request This Movie</span>
            </button>
          )}
        </div>
      ) : (
        <>
          {matchedMovies.length > 0 && (
            <MoviesGrid
              movies={matchedMovies}
              emptyText=""
              state={state}
              isSubscribed={isSubscribed}
              myListIds={myListIds}
              onWatch={onWatchMovie}
              onOpenDetails={onOpenMovieDetails}
              onLike={onLikeMovie}
              onShare={onShareMovie}
              onOpenComments={onOpenComments}
              onToggleMyList={onToggleMyList}
              onAdminEdit={onAdminEditMovie}
              onAdminDelete={onAdminDeleteMovie}
            />
          )}

          {matchedSeasons.length > 0 && (
            <div className="mt-2 mb-6">
              <div className="mb-3 border-b border-[#6a0dad]/50 pb-2">
                <h3 className="font-display text-base font-extrabold text-white">Matching Series</h3>
              </div>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
                {matchedSeasons.map((s) => (
                  <SeasonCardItem
                    key={`search-sea-${s.id}`}
                    season={s}
                    commentsCount={(state.comments[s.id] || []).length}
                    isInMyList={myListIds.includes(s.id)}
                    onToggleMyList={onToggleMyList}
                    onOpen={(item) => onOpenSeasonDetails?.(item.id)}
                  />
                ))}
              </div>
            </div>
          )}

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
  onPaymentApproved?: (user: UserAccount) => void;
  onOpenFeaturedVideoPlayer?: () => void;
  onTriggerFeaturedDownload?: () => void;
  onOpenRequests?: () => void;
  onOpenMyList?: () => void;
  onNotify?: (msg: string) => void;
}

export const ProfileView: React.FC<ProfileViewProps> = ({
  state,
  isSubscribed,
  onOpenAuth,
  onLogout,
  onOpenFeaturedVideoPlayer,
  onTriggerFeaturedDownload,
  onOpenRequests,
  onOpenMyList,
  onNotify,
}) => {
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
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-display text-base font-extrabold text-[#d4af37]">
              Account Details
            </h3>
            {(state.topFans || []).some((fan) => {
              const fanKey = fan.userKey.toLowerCase();
              const phoneKey = (state.currentUser?.phone || '').toLowerCase();
              const emailKey = (state.currentUser?.email || '').toLowerCase();
              const nameKey = (liveAccount?.name || state.currentUser?.name || '').toLowerCase();
              return (
                (phoneKey && fanKey.includes(phoneKey)) ||
                (emailKey && fanKey === emailKey) ||
                (nameKey && fan.name.toLowerCase() === nameKey)
              );
            }) && (
              <span className="inline-flex items-center gap-1 rounded bg-gradient-to-r from-[#f59e0b] to-[#fde68a] px-2 py-0.5 text-[10px] font-black uppercase text-black">
                <Trophy className="h-3 w-3" />
                TOP FAN
              </span>
            )}
          </div>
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
                  Awaiting Automatic Payment Confirmation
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
            <button
              type="button"
              onClick={onLogout}
              className="min-h-[44px] rounded-lg bg-[#b71c1c] px-4 py-2 text-xs font-bold text-white"
            >
              Sign Out
            </button>
          </div>
          {isSubscribed && (onOpenFeaturedVideoPlayer || onTriggerFeaturedDownload) && (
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
      )}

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
          Connect with VJ EMMA - TRUE LIGHT PRODUCTION on WhatsApp, YouTube, Facebook, and TikTok.
        </p>
        <SocialPlatformsRow settings={state.settings} onNotify={onNotify} />
        {(onOpenRequests || onOpenMyList) && (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {onOpenRequests && (
              <button
                type="button"
                onClick={onOpenRequests}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-[#d4af37]/70 bg-[#140e22] px-3.5 py-1.5 text-xs font-bold text-[#f0cf65] transition-colors hover:border-[#d4af37] hover:text-white"
              >
                <MessageSquarePlus className="h-3.5 w-3.5" />
                <span>Request a Movie</span>
              </button>
            )}
            {onOpenMyList && (
              <button
                type="button"
                onClick={onOpenMyList}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-rose-400/60 bg-[#140e22] px-3.5 py-1.5 text-xs font-bold text-rose-200 transition-colors hover:border-rose-400 hover:text-white"
              >
                <Bookmark className="h-3.5 w-3.5" />
                <span>My List ({(state.myListIds || []).length})</span>
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

/* --------------------------------------------------------------------------
   6. MOVIE REQUEST WALL VIEW
-------------------------------------------------------------------------- */
interface MovieRequestWallViewProps {
  state: AppState;
  initialMovieName?: string;
  onSubmitRequest: (
    movieName: string,
    message: string,
    requesterName: string
  ) => Promise<{ ok: boolean; error?: string }>;
  onToggleLikeRequest: (requestId: string) => Promise<void> | void;
  onNotify?: (msg: string) => void;
}

export const MovieRequestWallView: React.FC<MovieRequestWallViewProps> = ({
  state,
  initialMovieName = '',
  onSubmitRequest,
  onToggleLikeRequest,
  onNotify,
}) => {
  const [movieName, setMovieName] = useState(initialMovieName);
  const [message, setMessage] = useState('');
  const [requesterName, setRequesterName] = useState(
    () => state.currentUser?.name || state.currentUser?.phone || ''
  );
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (initialMovieName) {
      setMovieName(initialMovieName);
    }
  }, [initialMovieName]);

  const requests = useMemo(
    () =>
      [...(state.requests || [])].sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0)),
    [state.requests]
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!movieName.trim()) {
      onNotify?.('Please enter the Movie or Series Name.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await onSubmitRequest(movieName.trim(), message.trim(), requesterName.trim() || 'Viewer');
      if (res.ok) {
        setMovieName('');
        setMessage('');
        onNotify?.('Movie request posted to the wall!');
      } else {
        onNotify?.(res.error || 'Could not post request.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="px-4 py-5">
      <div className="mb-4 border-b border-[#6a0dad]/50 pb-2">
        <div className="flex items-center gap-2">
          <MessageSquarePlus className="h-5 w-5 text-[#f0cf65]" />
          <h2 className="font-display text-lg font-extrabold text-white">Request a Movie</h2>
        </div>
        <p className="mt-1 text-xs text-white/75">
          Ask VJ Emma to translate or upload any movie or series. Like requests from other viewers so Admin prioritizes them.
        </p>
      </div>

      <form
        onSubmit={handleSubmit}
        className="mb-6 space-y-3 rounded-xl border border-[#d4af37]/50 bg-[#110e1a] p-4"
      >
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-bold text-[#f0cf65]">Movie / Series Name</label>
            <input
              type="text"
              value={movieName}
              onChange={(e) => setMovieName(e.target.value)}
              placeholder="e.g. Black Panther 3 or Korean Drama"
              required
              className="w-full min-h-[42px] rounded-lg border border-[#6a0dad] bg-[#08070d] px-3 py-2 text-sm text-white placeholder-white/40 focus:border-[#d4af37] focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-bold text-[#f0cf65]">Your Name</label>
            <input
              type="text"
              value={requesterName}
              onChange={(e) => setRequesterName(e.target.value)}
              placeholder="Your name"
              className="w-full min-h-[42px] rounded-lg border border-[#6a0dad] bg-[#08070d] px-3 py-2 text-sm text-white placeholder-white/40 focus:border-[#d4af37] focus:outline-none"
            />
          </div>
        </div>
        <div>
          <label className="mb-1 block text-xs font-bold text-[#f0cf65]">Message (Optional)</label>
          <textarea
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            placeholder="Season number, Luo translation preference, or details..."
            className="min-h-[68px] w-full rounded-lg border border-[#6a0dad] bg-[#08070d] px-3 py-2 text-sm text-white placeholder-white/40 focus:border-[#d4af37] focus:outline-none"
          />
        </div>
        <button
          type="submit"
          disabled={submitting}
          className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg bg-gradient-to-r from-[#10b981] to-[#06b6d4] px-4 py-2 text-xs font-black uppercase text-[#021717] disabled:opacity-60"
        >
          {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <MessageSquarePlus className="h-4 w-4" />}
          <span>{submitting ? 'Sending Request...' : 'Post Request'}</span>
        </button>
      </form>

      <div className="mb-3 flex items-center justify-between border-b border-white/15 pb-2">
        <h3 className="font-display text-base font-extrabold text-white">
          Public Movie Requests ({requests.length})
        </h3>
      </div>

      {requests.length === 0 ? (
        <div className="rounded-xl border border-dashed border-white/15 bg-[#0a0a0d] px-4 py-8 text-center text-sm text-white/75">
          No requests yet. Be the first to request a movie above!
        </div>
      ) : (
        <div className="space-y-3">
          {requests.map((req) => {
            const statusLabel =
              req.status === 'added'
                ? 'Added ✅'
                : req.status === 'working'
                  ? 'Working On It'
                  : 'Pending';
            const statusStyle =
              req.status === 'added'
                ? 'border-emerald-400/60 bg-emerald-950/60 text-emerald-200'
                : req.status === 'working'
                  ? 'border-amber-400/60 bg-amber-950/60 text-amber-200'
                  : 'border-white/20 bg-white/5 text-white/80';
            const dateStr = req.createdAt ? new Date(req.createdAt).toLocaleDateString() : '';

            const viewerKey = (
              state.currentUser?.phone ||
              state.currentUser?.email ||
              ''
            )
              .trim()
              .toLowerCase();
            const isLikedByMe = Boolean(
              Array.isArray(req.likedBy) &&
                viewerKey &&
                req.likedBy.some((k) => k.toLowerCase().includes(viewerKey))
            );

            return (
              <article
                key={req.id}
                className="rounded-xl border border-[#6a0dad]/60 bg-[#110e1a] p-3.5"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <h4 className="font-display text-sm font-extrabold text-white">
                      {req.title}
                    </h4>
                    <div className="mt-0.5 text-[11px] text-[#b0aab8]">
                      Requested by <span className="font-bold text-[#f0cf65]">{req.requesterName}</span>
                      {dateStr ? ` · ${dateStr}` : ''}
                    </div>
                  </div>
                  <span className={`shrink-0 rounded-md border px-2 py-0.5 text-[10px] font-extrabold ${statusStyle}`}>
                    {statusLabel}
                  </span>
                </div>
                {req.message && (
                  <p className="mt-2 text-xs leading-relaxed text-white/85">{req.message}</p>
                )}
                <div className="mt-2.5 flex items-center justify-end">
                  <button
                    type="button"
                    onClick={() => onToggleLikeRequest(req.id)}
                    className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border px-3 py-1 text-xs font-bold transition-colors ${
                      isLikedByMe
                        ? 'border-rose-400 bg-rose-950/60 text-rose-300'
                        : 'border-white/20 bg-black/50 text-white hover:border-rose-400/60'
                    }`}
                  >
                    <Heart className={`h-3.5 w-3.5 ${isLikedByMe ? 'fill-rose-500 text-rose-500' : ''}`} />
                    <span className="tabular-nums">{req.likesCount || 0}</span>
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
};

/* --------------------------------------------------------------------------
   7. MY LIST VIEW
-------------------------------------------------------------------------- */
interface MyListViewProps {
  state: AppState;
  isSubscribed?: boolean;
  myListIds: string[];
  onWatchMovie: (id: string) => void;
  onOpenMovieDetails?: (id: string) => void;
  onOpenSeasonDetails?: (id: string) => void;
  onLikeMovie: (id: string) => void;
  onShareMovie: (id: string) => void;
  onOpenComments: (id: string) => void;
  onToggleMyList: (id: string) => void;
  onBrowseMovies?: () => void;
}

export const MyListView: React.FC<MyListViewProps> = ({
  state,
  isSubscribed = false,
  myListIds,
  onWatchMovie,
  onOpenMovieDetails,
  onOpenSeasonDetails,
  onLikeMovie,
  onShareMovie,
  onOpenComments,
  onToggleMyList,
  onBrowseMovies,
}) => {
  const savedMovies = useMemo(
    () => state.movies.filter((m) => myListIds.includes(m.id)),
    [state.movies, myListIds]
  );
  const savedSeasons = useMemo(
    () => state.seasons.filter((s) => myListIds.includes(s.id)),
    [state.seasons, myListIds]
  );

  return (
    <div className="px-4 py-5">
      <div className="mb-4 flex items-center gap-2 border-b border-[#6a0dad]/50 pb-2">
        <Bookmark className="h-5 w-5 text-rose-400" />
        <h2 className="font-display text-lg font-extrabold text-white">
          My List ({savedMovies.length + savedSeasons.length})
        </h2>
      </div>

      {savedMovies.length === 0 && savedSeasons.length === 0 ? (
        <div className="rounded-xl border border-dashed border-[#6a0dad] bg-[#110e1a] px-4 py-10 text-center">
          <Heart className="mx-auto mb-2.5 h-8 w-8 text-rose-400" />
          <p className="text-sm font-semibold text-white">Your My List is empty.</p>
          <p className="mt-1 text-xs text-white/75">
            Tap the heart icon on any movie or series poster to save it here for quick access.
          </p>
          {onBrowseMovies && (
            <button
              type="button"
              onClick={onBrowseMovies}
              className="mt-4 inline-flex min-h-[42px] items-center rounded-lg bg-gradient-to-r from-[#10b981] to-[#06b6d4] px-5 py-2 text-xs font-black uppercase text-[#021717]"
            >
              Browse Movies
            </button>
          )}
        </div>
      ) : (
        <>
          {savedMovies.length > 0 && (
            <MoviesGrid
              movies={savedMovies}
              emptyText=""
              state={state}
              isSubscribed={isSubscribed}
              myListIds={myListIds}
              onWatch={onWatchMovie}
              onOpenDetails={onOpenMovieDetails}
              onLike={onLikeMovie}
              onShare={onShareMovie}
              onOpenComments={onOpenComments}
              onToggleMyList={onToggleMyList}
            />
          )}
          {savedSeasons.length > 0 && (
            <div className="mb-8 grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
              {savedSeasons.map((s) => (
                <SeasonCardItem
                  key={`mylist-sea-${s.id}`}
                  season={s}
                  commentsCount={(state.comments[s.id] || []).length}
                  isInMyList
                  onToggleMyList={onToggleMyList}
                  onOpen={(item) => onOpenSeasonDetails?.(item.id)}
                />
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
};

