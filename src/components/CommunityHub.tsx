import React, { useState } from 'react';
import { Bell, CheckCircle2, ChevronUp, MessageSquarePlus, Send, Sparkles, X } from 'lucide-react';
import type { AppSettings } from '../types';
import { normalizeSocialUrl, WHATSAPP_NUMBERS } from '../storage';

type PlatformKey = 'whatsapp' | 'telegram' | 'tiktok' | 'facebook' | 'youtube';

interface PlatformMeta {
  key: PlatformKey;
  name: string;
  tagline: string;
  pillClass: string;
  glowClass: string;
  icon: React.ReactNode;
}

const WhatsAppIcon = () => (
  <svg viewBox="0 0 24 24" fill="currentColor" className="h-4 w-4 shrink-0" aria-hidden="true">
    <path d="M12.04 2C6.58 2 2.13 6.45 2.13 11.91c0 1.75.46 3.45 1.32 4.95L2.05 22l5.25-1.38c1.45.79 3.08 1.21 4.74 1.21 5.46 0 9.91-4.45 9.91-9.91C21.95 6.45 17.5 2 12.04 2zm5.77 14.01c-.24.67-1.39 1.28-1.93 1.36-.49.07-1.12.1-1.81-.11-.42-.13-.96-.31-1.65-.61-2.91-1.25-4.81-4.18-4.96-4.38-.14-.19-1.18-1.57-1.18-3 0-1.43.75-2.13 1.02-2.42.27-.29.59-.36.79-.36h.56c.18 0 .42-.07.66.5.24.58.83 2.02.9 2.17.07.14.12.31.02.5-.1.19-.15.31-.29.48-.14.17-.3.38-.43.51-.14.14-.29.3-.13.58.17.29.75 1.24 1.61 2 1.11.99 2.05 1.3 2.34 1.44.29.14.46.12.63-.07.17-.19.72-.84.91-1.13.19-.29.39-.24.65-.14.27.1 1.69.8 1.98.94.29.14.48.22.55.34.07.12.07.69-.17 1.36z" />
  </svg>
);

const TelegramIcon = () => (
  <svg viewBox="0 0 24 24" fill="currentColor" className="h-4 w-4 shrink-0" aria-hidden="true">
    <path d="M11.944 0A12 12 0 0 0 0 12a12 12 0 0 0 12 12 12 12 0 0 0 12-12A12 12 0 0 0 12 0a12 12 0 0 0-.056 0zm4.962 7.224c.1-.002.321.023.465.14a.506.506 0 0 1 .171.325c.016.093.036.306.02.472-.18 1.898-.962 6.502-1.36 8.627-.168.9-.499 1.201-.82 1.23-.696.065-1.225-.46-1.9-.902-1.056-.693-1.653-1.124-2.678-1.8-1.185-.78-.417-1.21.258-1.91.177-.184 3.247-2.977 3.307-3.23.007-.032.014-.15-.056-.212s-.174-.041-.249-.024c-.106.024-1.793 1.14-5.061 3.345-.48.33-.913.49-1.302.48-.428-.008-1.252-.241-1.865-.44-.752-.245-1.349-.374-1.297-.789.027-.216.325-.437.893-.663 3.498-1.524 5.83-2.529 6.998-3.014 3.332-1.386 4.025-1.627 4.476-1.635z" />
  </svg>
);

const TikTokIcon = () => (
  <svg viewBox="0 0 24 24" fill="currentColor" className="h-4 w-4 shrink-0" aria-hidden="true">
    <path d="M19.59 6.69a4.83 4.83 0 0 1-3.77-4.25V2h-3.45v13.67a2.89 2.89 0 0 1-5.2 1.74 2.89 2.89 0 0 1 2.31-4.64 2.93 2.93 0 0 1 .88.13V9.4a6.84 6.84 0 0 0-1-.05A6.33 6.33 0 0 0 5 20.1a6.34 6.34 0 0 0 10.86-4.43v-7a8.16 8.16 0 0 0 4.77 1.52v-3.4a4.85 4.85 0 0 1-1-.1z" />
  </svg>
);

const FacebookIcon = () => (
  <svg viewBox="0 0 24 24" fill="currentColor" className="h-4 w-4 shrink-0" aria-hidden="true">
    <path d="M22 12c0-5.52-4.48-10-10-10S2 6.48 2 12c0 4.84 3.44 8.87 8 9.8V15H8v-3h2V9.5C10 7.57 11.57 6 13.5 6H16v3h-2c-.55 0-1 .45-1 1v2h3v3h-3v6.95c5.05-.5 9-4.76 9-9.95z" />
  </svg>
);

const YouTubeIcon = () => (
  <svg viewBox="0 0 24 24" fill="currentColor" className="h-4 w-4 shrink-0" aria-hidden="true">
    <path d="M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z" />
  </svg>
);

const PLATFORMS: PlatformMeta[] = [
  {
    key: 'whatsapp',
    name: 'WhatsApp',
    tagline: 'Instant drops & chat',
    pillClass:
      'from-[#25D366] via-[#1ebe5d] to-[#128C7E] border-[#6ee7a0]/60 text-[#031c0e]',
    glowClass: 'hover:shadow-[0_0_22px_rgba(37,211,102,0.45)]',
    icon: <WhatsAppIcon />,
  },
  {
    key: 'telegram',
    name: 'Telegram',
    tagline: 'Daily movie alerts',
    pillClass:
      'from-[#38bdf8] via-[#229ED9] to-[#0284c7] border-[#bae6fd]/60 text-white',
    glowClass: 'hover:shadow-[0_0_22px_rgba(34,158,217,0.5)]',
    icon: <TelegramIcon />,
  },
  {
    key: 'tiktok',
    name: 'TikTok',
    tagline: 'Clips & Luo trailers',
    pillClass:
      'from-[#1e1b2e] via-[#111018] to-[#0b0a10] border-[#25f4ee]/60 text-white',
    glowClass: 'hover:shadow-[0_0_22px_rgba(254,44,85,0.4)]',
    icon: <TikTokIcon />,
  },
  {
    key: 'facebook',
    name: 'Facebook',
    tagline: 'Community updates',
    pillClass:
      'from-[#3b82f6] via-[#1877F2] to-[#1d4ed8] border-[#93c5fd]/60 text-white',
    glowClass: 'hover:shadow-[0_0_22px_rgba(24,119,242,0.5)]',
    icon: <FacebookIcon />,
  },
  {
    key: 'youtube',
    name: 'YouTube',
    tagline: 'Trailers & premieres',
    pillClass:
      'from-[#ef4444] via-[#FF0000] to-[#b91c1c] border-[#fca5a5]/60 text-white',
    glowClass: 'hover:shadow-[0_0_22px_rgba(255,0,0,0.45)]',
    icon: <YouTubeIcon />,
  },
];

function getPlatformHref(settings: Partial<AppSettings> | undefined, key: PlatformKey): string {
  switch (key) {
    case 'whatsapp':
      return normalizeSocialUrl(settings?.whatsappUrl, 'whatsapp');
    case 'telegram':
      return normalizeSocialUrl(settings?.telegramUrl, 'telegram');
    case 'tiktok':
      return normalizeSocialUrl(settings?.tiktokUrl, 'tiktok');
    case 'facebook':
      return normalizeSocialUrl(settings?.facebookUrl, 'facebook');
    case 'youtube':
      return normalizeSocialUrl(settings?.youtubeUrl, 'youtube');
  }
}

export const CommunityHubSection: React.FC<{
  settings?: Partial<AppSettings>;
  onNotify?: (msg: string) => void;
}> = ({ settings, onNotify }) => {
  const [waOpen, setWaOpen] = useState(false);

  return (
    <section className="relative overflow-hidden rounded-2xl border border-[#d4af37]/35 bg-gradient-to-br from-[#130d20] via-[#0b0a12] to-[#0a1216] p-4 sm:p-6 shadow-[0_12px_40px_rgba(0,0,0,0.55)]">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -right-12 -top-12 h-40 w-40 rounded-full bg-[#6a0dad]/25 blur-3xl"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -bottom-12 -left-12 h-40 w-40 rounded-full bg-[#d4af37]/15 blur-3xl"
      />

      <div className="relative flex flex-col items-center text-center">
        <div className="mb-2 inline-flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-[0.14em] text-[#facc15]">
          <Sparkles className="h-3.5 w-3.5" />
          <span>Official Channels</span>
        </div>
        <h2 className="font-display text-lg font-extrabold tracking-tight text-white sm:text-2xl">
          Join VJ Emma Official Community
        </h2>
        <p className="mt-1 max-w-lg text-xs text-white/70 sm:text-sm">
          Get instant alerts for fresh Luo movie drops, trailers, giveaways, and direct support.
        </p>

        <div className="mt-5 flex w-full flex-wrap items-center justify-center gap-2.5 sm:gap-3">
          {PLATFORMS.map((p) => {
            const href = getPlatformHref(settings, p.key);
            const commonCls = `group relative inline-flex min-h-[44px] items-center gap-2 overflow-hidden rounded-full border bg-gradient-to-b px-4 py-2 text-xs font-extrabold tracking-wide shadow-md transition-all duration-200 hover:-translate-y-0.5 active:scale-[0.97] ${p.pillClass} ${p.glowClass}`;
            const inner = (
              <>
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-x-0 top-0 h-1/2 bg-gradient-to-b from-white/25 to-transparent"
                />
                <span className="relative transition-transform duration-200 group-hover:scale-110">
                  {p.icon}
                </span>
                <span className="relative">{p.name}</span>
              </>
            );

            if (p.key === 'whatsapp' && !href) {
              return (
                <button
                  key={p.key}
                  type="button"
                  onClick={() => setWaOpen((v) => !v)}
                  aria-expanded={waOpen}
                  className={commonCls}
                >
                  {inner}
                </button>
              );
            }

            if (href) {
              return (
                <a
                  key={p.key}
                  href={href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={commonCls}
                >
                  {inner}
                </a>
              );
            }

            return (
              <button
                key={p.key}
                type="button"
                onClick={() =>
                  onNotify?.(`${p.name} link not added yet. Paste it in Admin → Settings.`)
                }
                className={`${commonCls} opacity-75 hover:opacity-100`}
              >
                {inner}
              </button>
            );
          })}
        </div>

        {waOpen && (
          <div className="mt-4 grid w-full max-w-md gap-2 rounded-xl border border-[#25D366]/50 bg-[#07160f]/95 p-3 text-left sm:grid-cols-2">
            {WHATSAPP_NUMBERS.map((wa) => (
              <a
                key={wa.intlDigits}
                href={wa.href}
                target="_blank"
                rel="noopener noreferrer"
                className="flex min-h-[42px] items-center justify-between gap-2 rounded-lg border border-[#25D366]/40 bg-[#0d2418] px-3 py-2 text-xs font-bold text-white transition-colors hover:border-[#25D366] hover:bg-[#143322]"
              >
                <div className="min-w-0">
                  <div className="text-[10px] font-bold uppercase text-[#25D366]">{wa.label}</div>
                  <div className="truncate text-xs font-black tabular-nums">{wa.displayPhone}</div>
                </div>
                <span className="shrink-0 rounded bg-[#25D366] px-2 py-0.5 text-[10px] font-black text-black">
                  Chat
                </span>
              </a>
            ))}
          </div>
        )}
      </div>
    </section>
  );
};

export const FloatingCommunityPill: React.FC<{
  settings?: Partial<AppSettings>;
  onOpenNotifications?: () => void;
  hasUnreadNotifications?: boolean;
  onNotify?: (msg: string) => void;
}> = ({ settings, onOpenNotifications, hasUnreadNotifications = false, onNotify }) => {
  const [open, setOpen] = useState(false);

  return (
    <div className="fixed bottom-[76px] right-3 z-[850] flex flex-col items-end gap-2 md:hidden">
      {open && (
        <div className="w-[228px] overflow-hidden rounded-2xl border border-[#d4af37]/50 bg-[#0d0a15]/95 p-2.5 shadow-[0_16px_40px_rgba(0,0,0,0.85)] backdrop-blur-md">
          <div className="mb-2 flex items-center justify-between border-b border-white/10 pb-1.5">
            <span className="text-[11px] font-extrabold uppercase tracking-wider text-[#facc15]">
              Follow &amp; Alerts
            </span>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Close community menu"
              className="flex h-6 w-6 items-center justify-center rounded-full text-white/70 hover:bg-white/10 hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="flex flex-col gap-1.5">
            {PLATFORMS.map((p) => {
              const href =
                p.key === 'whatsapp'
                  ? getPlatformHref(settings, 'whatsapp') || WHATSAPP_NUMBERS[0]?.href || ''
                  : getPlatformHref(settings, p.key);
              const cls = `relative flex min-h-[38px] w-full items-center gap-2 overflow-hidden rounded-full border bg-gradient-to-b px-3.5 py-1.5 text-xs font-extrabold transition-transform active:scale-[0.97] ${p.pillClass}`;
              if (href) {
                return (
                  <a
                    key={`fab-${p.key}`}
                    href={href}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => setOpen(false)}
                    className={cls}
                  >
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-x-0 top-0 h-1/2 bg-gradient-to-b from-white/25 to-transparent"
                    />
                    <span className="relative">{p.icon}</span>
                    <span className="relative">{p.name}</span>
                  </a>
                );
              }
              return (
                <button
                  key={`fab-${p.key}`}
                  type="button"
                  onClick={() => {
                    onNotify?.(`${p.name} link not added yet. Admin can add it in Settings.`);
                    setOpen(false);
                  }}
                  className={`${cls} opacity-75`}
                >
                  <span className="relative">{p.icon}</span>
                  <span className="relative">{p.name}</span>
                </button>
              );
            })}

            {onOpenNotifications && (
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  onOpenNotifications();
                }}
                className="mt-1 flex min-h-[38px] w-full items-center justify-center gap-1.5 rounded-full border border-[#d4af37]/60 bg-[#1a1328] px-3.5 py-1.5 text-xs font-extrabold text-[#facc15]"
              >
                <Bell className="h-3.5 w-3.5" />
                <span>Release Alerts{hasUnreadNotifications ? ' • New' : ''}</span>
              </button>
            )}
          </div>
        </div>
      )}

      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-label="Follow and Alerts"
        className="relative inline-flex min-h-[40px] items-center gap-1.5 rounded-full border border-[#d4af37]/80 bg-gradient-to-r from-[#581c87] via-[#6a0dad] to-[#3b0764] px-3.5 py-2 text-[11px] font-black tracking-wide text-white shadow-[0_6px_22px_rgba(106,13,173,0.55)] transition-transform active:scale-95"
      >
        {hasUnreadNotifications && !open && (
          <span className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full bg-red-500 ring-2 ring-black" />
        )}
        {open ? (
          <>
            <X className="h-3.5 w-3.5 text-[#facc15]" />
            <span>Close</span>
          </>
        ) : (
          <>
            <Bell className="h-3.5 w-3.5 text-[#facc15]" />
            <span>Follow / Alerts</span>
            <ChevronUp className="h-3.5 w-3.5 text-[#facc15]" />
          </>
        )}
      </button>
    </div>
  );
};

export const InlineMovieRequestBox: React.FC<{
  onSubmitRequest: (
    movieName: string,
    message: string,
    requesterName: string
  ) => Promise<{ ok: boolean; error?: string }>;
  onOpenRequests?: () => void;
  onNotify?: (msg: string) => void;
  defaultName?: string;
}> = ({ onSubmitRequest, onOpenRequests, onNotify, defaultName = '' }) => {
  const [title, setTitle] = useState('');
  const [details, setDetails] = useState('');
  const [name, setName] = useState(defaultName);
  const [submitting, setSubmitting] = useState(false);
  const [submittedTitle, setSubmittedTitle] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanTitle = title.trim();
    if (!cleanTitle) {
      onNotify?.('Please enter the movie or series title.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await onSubmitRequest(cleanTitle, details.trim(), name.trim() || 'Guest Viewer');
      if (!res.ok) {
        onNotify?.(res.error || 'Could not submit request. Try again.');
        return;
      }
      setSubmittedTitle(cleanTitle);
      setTitle('');
      setDetails('');
      onNotify?.(`Request sent! VJ Emma received "${cleanTitle}".`);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section className="rounded-2xl border border-white/10 bg-gradient-to-br from-[#0e0c15] to-[#08070d] p-4 sm:p-6">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="mb-1 flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-[0.12em] text-emerald-400">
            <MessageSquarePlus className="h-3.5 w-3.5" />
            <span>Request a Movie</span>
          </div>
          <h2 className="font-display text-lg font-extrabold tracking-tight text-white sm:text-xl">
            Want VJ Emma to translate a movie next?
          </h2>
          <p className="mt-0.5 text-xs text-white/65">
            Send your title straight to our admin dashboard and we&apos;ll prioritize the top picks.
          </p>
        </div>
        {onOpenRequests && (
          <button
            type="button"
            onClick={onOpenRequests}
            className="min-h-[34px] shrink-0 text-xs font-bold text-[#facc15] hover:underline"
          >
            View All Requests →
          </button>
        )}
      </div>

      {submittedTitle && (
        <div className="mb-3 flex items-center gap-2 rounded-xl border border-emerald-500/40 bg-emerald-950/40 px-3 py-2 text-xs font-semibold text-emerald-200">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
          <span>
            Received &ldquo;{submittedTitle}&rdquo; — saved straight to VJ Emma&apos;s dashboard!
          </span>
        </div>
      )}

      <form onSubmit={handleSubmit} className="grid grid-cols-1 gap-2.5 sm:grid-cols-12">
        <input
          type="text"
          value={title}
          onChange={(e) => {
            setTitle(e.target.value);
            if (submittedTitle) setSubmittedTitle('');
          }}
          placeholder="Movie or Series title (e.g. Gladiator II)"
          className="min-h-[44px] w-full rounded-xl border border-white/15 bg-[#06050a] px-3.5 text-xs text-white placeholder-white/45 focus:border-[#d4af37] focus:outline-none sm:col-span-5"
          required
        />
        <input
          type="text"
          value={details}
          onChange={(e) => setDetails(e.target.value)}
          placeholder="Year, season, or note (optional)"
          className="min-h-[44px] w-full rounded-xl border border-white/15 bg-[#06050a] px-3.5 text-xs text-white placeholder-white/45 focus:border-[#d4af37] focus:outline-none sm:col-span-4"
        />
        <input
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Your name (optional)"
          className="min-h-[44px] w-full rounded-xl border border-white/15 bg-[#06050a] px-3.5 text-xs text-white placeholder-white/45 focus:border-[#d4af37] focus:outline-none sm:col-span-3"
        />
        <div className="flex sm:col-span-12 sm:justify-end">
          <button
            type="submit"
            disabled={submitting}
            className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#10b981] to-[#06b6d4] px-5 py-2 text-xs font-black tracking-wide text-[#021717] transition-all hover:brightness-110 active:scale-[0.98] disabled:opacity-60 sm:w-auto"
          >
            <Send className="h-3.5 w-3.5" />
            <span>{submitting ? 'Sending...' : 'Submit Movie Request'}</span>
          </button>
        </div>
      </form>
    </section>
  );
};
