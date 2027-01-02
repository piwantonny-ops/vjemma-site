import React, { useEffect, useRef, useState } from 'react';
import { apiUrl } from '../apiBase';
import Plyr from 'plyr';
import 'plyr/dist/plyr.css';
import Hls from 'hls.js';
import mpegts from 'mpegts.js';
import {
  X,
  Play,
  Pause,
  Download,
  Maximize2,
  Minimize2,
  MessageCircle,
  MessageSquare,
  ShieldCheck,
  CheckCircle2,
  AlertTriangle,
  Loader2,
  Crown,
  Lock,
  Clock,
  Calendar,
  Users,
  Film,
  Heart,
  Share2,
  Phone,
  Copy,
  Check,
  CreditCard,
  RotateCcw,
  RotateCw,
  PictureInPicture2,
  Captions,
  ExternalLink,
  Bell,
  Bookmark,
  ThumbsUp,
  Trophy,
  Mail,
  Send,
} from 'lucide-react';
import {
  checkAdminServerStatus,
  checkPaymentStatusByPhoneAndRef,
  fetchWatchProgress,
  requestPresignedDownloadUrl,
  saveWatchProgress,
} from '../apiClient';
import {
  clearPendingPaymentMemo,
  getSocialPlatformItems,
  isFreeItem,
  isVipLabel,
  getEffectivePosterBadges,
  isVvipItem,
  loadPendingPaymentMemo,
  normalizeSocialUrl,
  parseMovieGenres,
  savePendingPaymentMemo,
  SUPPORT_PHONE,
  triggerDirectFileDownload,
  triggerUrlDownloadOnly,
  useResolvedMedia,
} from '../storage';
import { PosterCornerBadges } from './CatalogPickers';
import { getNetworkSaverHint } from '../r2Upload';
import type {
  AppNotification,
  AppSettings,
  CommentItem,
  Episode,
  InfoModalType,
  Movie,
  PaymentPlan,
  PendingPlan,
  PlayerMedia,
  Season,
  SessionUser,
  UserAccount,
} from '../types';

interface ModalShellProps {
  open: boolean;
  onClose: () => void;
  title: string;
  maxWidthClass?: string;
  children: React.ReactNode;
}

const ModalShell: React.FC<ModalShellProps> = ({
  open,
  onClose,
  title,
  maxWidthClass = 'max-w-[500px]',
  children,
}) => {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[1100] flex items-center justify-center bg-black/85 p-4 pb-20 overflow-y-auto backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className={`w-full ${maxWidthClass} max-h-[84vh] overflow-y-auto rounded-2xl border border-[#d4af37]/70 bg-[#111018] p-5 shadow-2xl`}
      >
        <div className="mb-4 flex items-center justify-between border-b border-white/10 pb-3">
          <h3 className="font-display text-lg font-bold text-[#d4af37]">{title}</h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20 transition-colors focus-visible:outline-2 focus-visible:outline-[#d4af37]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
};

interface AuthModalProps {
  open: boolean;
  onClose: () => void;
  onSubmit: (phone: string, email: string, password: string) => Promise<void> | void;
}

export const AuthModal: React.FC<AuthModalProps> = ({ open, onClose, onSubmit }) => {
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (open) {
      setPassword('');
      setSubmitting(false);
    }
  }, [open]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    try {
      await onSubmit(phone.trim(), email.trim(), password);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <ModalShell open={open} onClose={onClose} title="Customer Sign In">
      <form onSubmit={handleSubmit} className="space-y-3.5">
        <div>
          <label className="mb-1.5 block text-xs font-bold text-[#f0cf65]">
            Phone Number
          </label>
          <input
            type="tel"
            required
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="+256700000000"
            className="w-full min-h-[44px] rounded-lg border border-[#6a0dad]/60 bg-[#08070c] px-3 py-2.5 text-sm text-white placeholder-white/40 focus:border-[#d4af37] focus:outline-none"
          />
        </div>
        <div>
          <label className="mb-1.5 block text-xs font-bold text-[#f0cf65]">Email Address</label>
          <input
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@example.com"
            className="w-full min-h-[44px] rounded-lg border border-[#6a0dad]/60 bg-[#08070c] px-3 py-2.5 text-sm text-white placeholder-white/40 focus:border-[#d4af37] focus:outline-none"
          />
        </div>
        <div>
          <label className="mb-1.5 block text-xs font-bold text-[#f0cf65]">Password</label>
          <input
            type="password"
            required
            minLength={4}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Enter password (min 4 characters)"
            className="w-full min-h-[44px] rounded-lg border border-[#6a0dad]/60 bg-[#08070c] px-3 py-2.5 text-sm text-white placeholder-white/40 focus:border-[#d4af37] focus:outline-none"
          />
        </div>
        <button
          type="submit"
          disabled={submitting}
          className="mt-2 flex min-h-[46px] w-full items-center justify-center rounded-lg bg-gradient-to-br from-[#d4af37] to-[#b58d1e] px-4 py-2.5 text-sm font-extrabold text-black transition-transform active:scale-[0.98] disabled:opacity-65"
        >
          {submitting ? 'Signing In...' : 'Sign In / Create Account'}
        </button>
      </form>
    </ModalShell>
  );
};

interface AdminLoginPageProps {
  onSubmit: (
    email: string,
    password: string,
    phone?: string,
    rememberMe?: boolean
  ) => Promise<void> | void;
  onReturnSite: () => void;
}

export const AdminLoginPage: React.FC<AdminLoginPageProps> = ({ onSubmit, onReturnSite }) => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [rememberMe, setRememberMe] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [needsSetup, setNeedsSetup] = useState(false);

  useEffect(() => {
    let active = true;
    checkAdminServerStatus().then((status) => {
      if (active) setNeedsSetup(!status.configured);
    });
    return () => {
      active = false;
    };
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    try {
      await onSubmit(email.trim(), password, undefined, rememberMe);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="mx-auto max-w-[460px] px-4 py-10">
      <div className="rounded-2xl border-2 border-[#d4af37]/70 bg-[#111018] p-6 shadow-2xl">
        <div className="mb-4 flex items-center gap-2.5 border-b border-white/10 pb-3">
          <ShieldCheck className="h-6 w-6 text-[#d4af37]" />
          <div>
            <h1 className="font-display text-lg font-extrabold text-[#f0cf65]">
              Admin Sign In
            </h1>
            <p className="text-xs text-white/70">
              Sign in with your Admin Email or Phone Number.
            </p>
          </div>
        </div>

        {needsSetup && (
          <div className="mb-4 rounded-xl border border-[#d4af37]/60 bg-[#1a102b] px-3.5 py-2.5 text-xs leading-relaxed text-[#f0cf65]">
            First-time Admin setup: enter your Admin email (or phone) and choose your password (min 4 characters). It will be saved directly to Cloudflare R2 config.
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-3.5">
          <div>
            <label className="mb-1.5 block text-xs font-bold text-[#f0cf65]">
              Admin Email or Phone Number
            </label>
            <input
              type="text"
              autoComplete="username"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="piwantonny@gmail.com or +256776043203"
              required
              className="w-full min-h-[44px] rounded-lg border border-[#6a0dad]/60 bg-[#08070c] px-3 py-2.5 text-sm text-white placeholder-white/40 focus:border-[#d4af37] focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-bold text-[#f0cf65]">
              Admin Password
            </label>
            <input
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={needsSetup ? 'Create admin password (min 4 chars)' : 'Enter admin password'}
              required
              className="w-full min-h-[44px] rounded-lg border border-[#6a0dad]/60 bg-[#08070c] px-3 py-2.5 text-sm text-white placeholder-white/40 focus:border-[#d4af37] focus:outline-none"
            />
          </div>
          <label className="flex cursor-pointer items-center gap-2.5 rounded-lg border border-[#6a0dad]/40 bg-[#08070c] px-3 py-2 text-xs font-semibold text-white/90">
            <input
              type="checkbox"
              checked={rememberMe}
              onChange={(e) => setRememberMe(e.target.checked)}
              className="h-4 w-4 accent-[#d4af37]"
            />
            <span>Stay Logged In / Remember Me (7 Days)</span>
          </label>
          <button
            type="submit"
            disabled={submitting}
            className="mt-2 flex min-h-[46px] w-full items-center justify-center rounded-lg bg-gradient-to-br from-[#d4af37] to-[#b58d1e] px-4 py-2.5 text-sm font-extrabold text-black transition-transform active:scale-[0.98] disabled:opacity-65"
          >
            {submitting ? 'Signing In...' : needsSetup ? 'Save Password & Sign In' : 'Sign In to Admin'}
          </button>
          <button
            type="button"
            onClick={onReturnSite}
            className="flex min-h-[40px] w-full items-center justify-center rounded-lg border border-white/15 bg-white/5 px-4 py-2 text-xs font-bold text-white/80 hover:text-white"
          >
            Back to Site
          </button>
        </form>
      </div>
    </div>
  );
};

interface PlansModalProps {
  open: boolean;
  plans: PaymentPlan[];
  requiresVvip?: boolean;
  onClose: () => void;
  onSelectPlan: (plan: PendingPlan) => void;
}

export const PlansModal: React.FC<PlansModalProps> = ({
  open,
  plans,
  requiresVvip = false,
  onClose,
  onSelectPlan,
}) => {
  return (
    <ModalShell
      open={open}
      onClose={onClose}
      title="Choose Subscription Plan"
      maxWidthClass="max-w-[780px]"
    >
      <p className="mb-4 text-sm text-white/85">
        Any subscription plan unlocks the <span className="font-bold text-[#f0cf65]">WHOLE site</span> (all movies, series, VVIP titles &amp; Live TV). Pay with{' '}
        <span className="font-bold text-teal-300">GosentePay</span> (Mobile Money instant prompt) or{' '}
        <span className="font-bold text-emerald-300">IntesaPay</span> (MTN / Airtel Mobile Money · instant auto-unlock).
      </p>
      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
        {plans.map((planItem, idx) => {
          const isVvipPlan = planItem.name.toLowerCase().includes('vvip');
          const isFeatured = isVvipPlan || (idx === plans.length - 1 && plans.length > 1);
          return (
            <div
              key={planItem.id}
              className={`flex flex-col gap-2.5 rounded-xl border-2 p-4 ${
                isVvipPlan
                  ? 'border-[#f59e0b] bg-gradient-to-b from-[#78350f]/55 via-[#241304] to-[#110e1a] shadow-lg'
                  : isFeatured
                    ? 'border-[#d4af37] bg-gradient-to-b from-[#6a0dad]/40 to-[#110e1a]'
                    : 'border-[#6a0dad] bg-[#0b0912]'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <div
                  className={`font-display text-base font-bold ${
                    isVvipPlan ? 'text-[#fbbf24]' : 'text-[#f0cf65]'
                  }`}
                >
                  {planItem.name}
                </div>
                {isFeatured && (
                  <Crown className={`h-4 w-4 ${isVvipPlan ? 'text-[#fbbf24]' : 'text-[#d4af37]'}`} />
                )}
              </div>
              <div className="text-xl font-black text-white tabular-nums">
                UGX {Number(planItem.price).toLocaleString()}
              </div>
              <p className="text-xs leading-relaxed text-white/80">
                {planItem.days} {planItem.days === 1 ? 'Day' : 'Days'} access to whole site.
              </p>
              <button
                type="button"
                onClick={() =>
                  onSelectPlan({
                    planName: planItem.name,
                    amount: Number(planItem.price),
                    days: Number(planItem.days),
                  })
                }
                className={`mt-auto min-h-[44px] w-full rounded-lg px-3 py-2 text-xs font-black uppercase tracking-wide text-black transition-transform active:scale-[0.98] ${
                  isVvipPlan
                    ? 'bg-gradient-to-r from-[#f59e0b] via-[#fbbf24] to-[#f59e0b]'
                    : 'bg-gradient-to-r from-[#d4af37] to-[#f0cf65]'
                }`}
              >
                Choose Plan
              </button>
            </div>
          );
        })}
      </div>
    </ModalShell>
  );
};

interface PaymentCheckoutModalProps {
  open: boolean;
  onClose: () => void;
  plan: PendingPlan | null;
  currentUser: SessionUser | null;
  initialMethod?: 'instapay' | 'gosentepay';
  targetMediaTitle?: string;
  onInstaPayPayment?: (
    phone: string,
    amount: number,
    email?: string,
    name?: string
  ) => Promise<{ ok: boolean; ref?: string; redirectUrl?: string; message?: string; error?: string }>;
  onGosentePayPayment?: (
    phone: string,
    amount: number,
    email?: string,
    name?: string
  ) => Promise<{ ok: boolean; ref?: string; message?: string; error?: string }>;
  onPaymentApproved: (user: UserAccount) => void;
  onOpenVideoPlayer?: () => void;
  onTriggerDownload?: () => void;
  onNotify: (msg: string) => void;
}

export const PaymentCheckoutModal: React.FC<PaymentCheckoutModalProps> = ({
  open,
  onClose,
  plan,
  currentUser,
  initialMethod = 'gosentepay',
  targetMediaTitle,
  onInstaPayPayment,
  onGosentePayPayment,
  onPaymentApproved,
  onOpenVideoPlayer,
  onTriggerDownload,
  onNotify,
}) => {
  const [viewMode, setViewMode] = useState<'pay' | 'waiting' | 'approved' | 'blocked'>('pay');
  const [selectedMethod, setSelectedMethod] = useState<'gosentepay' | 'instapay'>(
    initialMethod === 'instapay' ? 'instapay' : 'gosentepay'
  );
  const [phone, setPhone] = useState('');
  const [amountInput, setAmountInput] = useState('');
  const [email, setEmail] = useState('');
  const [customerName, setCustomerName] = useState('');
  const [waitingPhone, setWaitingPhone] = useState('');
  const [waitingRef, setWaitingRef] = useState('');
  const [approvedUser, setApprovedUser] = useState<UserAccount | null>(null);
  const [copiedRef, setCopiedRef] = useState(false);
  const [instaPaySubmitting, setInstaPaySubmitting] = useState(false);
  const [gosentePaySubmitting, setGosentePaySubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [lastCheckText, setLastCheckText] = useState<string>('');
  const wasOpenRef = useRef(false);
  const lastInitialMethodRef = useRef(initialMethod);

  useEffect(() => {
    if (!open) {
      wasOpenRef.current = false;
      return;
    }
    const justOpened = !wasOpenRef.current;
    const methodPropChanged = lastInitialMethodRef.current !== initialMethod;
    wasOpenRef.current = true;
    lastInitialMethodRef.current = initialMethod;
    if (!justOpened && !methodPropChanged) return;

    const savedMemo = loadPendingPaymentMemo();
    setSelectedMethod(initialMethod === 'instapay' ? 'instapay' : 'gosentepay');
    setViewMode('pay');
    setPhone(currentUser?.phone || savedMemo?.phone || '');
    setAmountInput(plan ? String(Math.max(500, Number(plan.amount || 500))) : '50000');
    setEmail(currentUser?.email || '');
    setCustomerName(currentUser?.name || '');
    setWaitingPhone(savedMemo?.phone || '');
    setWaitingRef(savedMemo?.ref || '');
    setApprovedUser(null);
    setCopiedRef(false);
    setInstaPaySubmitting(false);
    setGosentePaySubmitting(false);
    setErrorMsg(null);
    setLastCheckText('');
  }, [open, currentUser, initialMethod, plan]);

  useEffect(() => {
    if (!open || viewMode !== 'waiting' || !waitingPhone || !waitingRef) return;
    let cancelled = false;

    const runCheck = async () => {
      const res = await checkPaymentStatusByPhoneAndRef(waitingPhone, waitingRef);
      if (cancelled) return;
      const nowLabel = new Date().toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });
      setLastCheckText(`Waiting for confirmation (${nowLabel})`);

      if (res.ok && res.found && res.status === 'approved' && res.user) {
        clearPendingPaymentMemo();
        setApprovedUser(res.user);
        setViewMode('approved');
        onPaymentApproved(res.user);
        onNotify('APPROVED! Your subscription is now active.');
        return;
      }
      if (res.ok && res.found && res.status === 'failed') {
        clearPendingPaymentMemo();
        const failMsg =
          res.error || 'GosentePay payment was cancelled or failed on your phone. Please try again.';
        setErrorMsg(failMsg);
        setViewMode('pay');
        onNotify(failMsg);
        return;
      }
      if (res.ok && res.found && res.status === 'blocked') {
        clearPendingPaymentMemo();
        setViewMode('blocked');
        onNotify('Payment was not approved.');
      }
    };

    const initialTimer = window.setTimeout(runCheck, 1500);
    const intervalId = window.setInterval(runCheck, 3000);
    return () => {
      cancelled = true;
      window.clearTimeout(initialTimer);
      window.clearInterval(intervalId);
    };
  }, [open, viewMode, waitingPhone, waitingRef, onPaymentApproved, onNotify]);

  const handleCopyRef = () => {
    if (!waitingRef || !navigator.clipboard) return;
    navigator.clipboard
      .writeText(waitingRef)
      .then(() => {
        setCopiedRef(true);
        onNotify(`Ref ${waitingRef} copied!`);
        window.setTimeout(() => setCopiedRef(false), 2000);
      })
      .catch(() => undefined);
  };

  const handleInstaPaySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!plan) return;
    const cleanPhone = phone.trim();
    const digitsCount = cleanPhone.replace(/\D+/g, '').length;
    if (!cleanPhone || digitsCount < 9) {
      const msg = 'Enter your valid MTN or Airtel phone number (e.g. 0750XXXXXX / 0776XXXXXX).';
      setErrorMsg(msg);
      onNotify(msg);
      return;
    }

    const parsedAmount = Math.round(Number(amountInput || plan.amount || 0));
    const minRequired = Math.max(500, Number(plan.amount || 500));
    if (!Number.isFinite(parsedAmount) || parsedAmount < 500) {
      const msg = 'Minimum amount is UGX 500.';
      setErrorMsg(msg);
      onNotify(msg);
      return;
    }
    if (parsedAmount < minRequired) {
      const msg = `${plan.planName} requires at least UGX ${minRequired.toLocaleString()}.`;
      setErrorMsg(msg);
      onNotify(msg);
      return;
    }
    if (!onInstaPayPayment) {
      setErrorMsg('IntesaPay checkout is unavailable right now.');
      return;
    }

    setInstaPaySubmitting(true);
    setErrorMsg(null);
    try {
      const res = await onInstaPayPayment(
        cleanPhone,
        parsedAmount,
        email.trim() || currentUser?.email || '',
        customerName.trim() || undefined
      );
      if (!res.ok) {
        setErrorMsg(res.error || 'Could not start IntesaPay payment.');
        return;
      }
      if (res.redirectUrl) {
        window.location.href = res.redirectUrl;
        return;
      }
      if (!res.ref) {
        setErrorMsg('Could not get IntesaPay payment reference.');
        return;
      }

      savePendingPaymentMemo({
        phone: cleanPhone,
        ref: res.ref,
        planName: plan.planName,
        amount: parsedAmount,
        days: Number(plan.days || 30),
        createdAt: Date.now(),
      });
      setWaitingPhone(cleanPhone);
      setWaitingRef(res.ref);
      setLastCheckText(
        res.message || 'Check your phone and enter your PIN to confirm. Auto-unlocking shortly...'
      );
      setViewMode('waiting');
      onNotify('IntesaPay payment prompt sent! Enter your PIN to confirm.');
    } finally {
      setInstaPaySubmitting(false);
    }
  };

  const handleGosentePaySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!plan) return;
    const cleanPhone = phone.trim();
    const digitsCount = cleanPhone.replace(/\D+/g, '').length;
    if (!cleanPhone || digitsCount < 9) {
      const msg = 'Enter your valid MTN or Airtel phone number (e.g. 0770XXXXXX).';
      setErrorMsg(msg);
      onNotify(msg);
      return;
    }

    const parsedAmount = Math.round(Number(amountInput || plan.amount || 0));
    const minRequired = Math.max(500, Number(plan.amount || 500));
    if (!Number.isFinite(parsedAmount) || parsedAmount < 500) {
      const msg = 'Minimum amount is UGX 500.';
      setErrorMsg(msg);
      onNotify(msg);
      return;
    }
    if (parsedAmount < minRequired) {
      const msg = `${plan.planName} requires at least UGX ${minRequired.toLocaleString()}.`;
      setErrorMsg(msg);
      onNotify(msg);
      return;
    }
    if (!onGosentePayPayment) {
      setErrorMsg('GosentePay checkout is unavailable right now.');
      return;
    }

    setGosentePaySubmitting(true);
    setErrorMsg(null);
    try {
      const res = await onGosentePayPayment(
        cleanPhone,
        parsedAmount,
        email.trim() || currentUser?.email || '',
        customerName.trim() || undefined
      );
      if (!res.ok || !res.ref) {
        setErrorMsg(res.error || 'Could not start GosentePay payment.');
        return;
      }

      savePendingPaymentMemo({
        phone: cleanPhone,
        ref: res.ref,
        planName: plan.planName,
        amount: parsedAmount,
        days: Number(plan.days || 30),
        createdAt: Date.now(),
      });
      setWaitingPhone(cleanPhone);
      setWaitingRef(res.ref);
      setLastCheckText(
        res.message || 'Check your phone and enter your PIN to confirm. Auto-unlocking shortly...'
      );
      setViewMode('waiting');
      onNotify('Payment prompt sent to your phone! Enter your PIN to confirm.');
    } finally {
      setGosentePaySubmitting(false);
    }
  };

  const modalTitle =
    viewMode === 'approved'
      ? 'APPROVED — Full Access Unlocked'
      : viewMode === 'waiting'
        ? 'Confirm Payment on Your Phone'
        : viewMode === 'blocked'
          ? 'Payment Not Approved'
          : selectedMethod === 'gosentepay'
            ? 'Pay with GosentePay'
            : 'Pay with IntesaPay (Auto Unlock)';

  return (
    <ModalShell open={open} onClose={onClose} title={modalTitle} maxWidthClass="max-w-[540px]">
      {viewMode === 'waiting' && (
        <div className="space-y-4 py-1">
          <div className="flex flex-col items-center rounded-xl border-2 border-[#d4af37] bg-gradient-to-br from-[#24133d] via-[#120d1f] to-[#08070d] p-5 text-center">
            <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-full border border-[#d4af37]/60 bg-[#6a0dad]/40 text-[#ffcc00]">
              <Loader2 className="h-6 w-6 animate-spin" />
            </div>
            <h4 className="font-display text-lg font-black text-[#f0cf65]">
              Confirm on Your Phone (Auto-Unlock)
            </h4>
            <p className="mt-1.5 text-sm font-bold text-white">
              Enter your Mobile Money PIN on the prompt sent to your phone.
            </p>
            <p className="mt-2 text-xs leading-relaxed text-white/75">
              Automatic transaction — no admin approval needed. Your account unlocks automatically in a few seconds as soon as you enter your PIN.
            </p>

            <div className="mt-4 w-full space-y-2 rounded-lg border border-white/15 bg-black/50 p-3.5 text-left text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="text-white/70">Phone Number:</span>
                <span className="font-extrabold text-white tabular-nums">{waitingPhone}</span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-white/70">Payment Ref:</span>
                <span className="flex items-center gap-2 font-mono text-sm font-black tracking-wider text-[#ffcc00]">
                  {waitingRef}
                  <button
                    type="button"
                    onClick={handleCopyRef}
                    className="inline-flex items-center gap-1 rounded border border-[#d4af37]/50 bg-[#1a1326] px-2 py-0.5 text-[10px] font-bold text-[#f0cf65]"
                  >
                    {copiedRef ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                    <span>{copiedRef ? 'Copied' : 'Copy'}</span>
                  </button>
                </span>
              </div>
              {plan && (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-white/70">Plan &amp; Amount:</span>
                  <span className="font-bold text-emerald-300 tabular-nums">
                    {plan.planName} · UGX {Number(plan.amount).toLocaleString()}
                  </span>
                </div>
              )}
            </div>

            {lastCheckText && (
              <div className="mt-3 text-[11px] text-white/60">{lastCheckText}</div>
            )}
          </div>

          {errorMsg && (
            <div className="rounded-lg border border-rose-500/60 bg-rose-950/60 px-3 py-2 text-xs font-semibold text-rose-200">
              {errorMsg}
            </div>
          )}

          <button
            type="button"
            onClick={() => {
              setErrorMsg(null);
              setViewMode('pay');
            }}
            className="min-h-[42px] w-full rounded-lg border border-white/15 bg-white/5 px-4 py-2 text-xs font-bold text-white/80 hover:text-white"
          >
            Back / Try Another Method
          </button>
        </div>
      )}

      {viewMode === 'approved' && (
        <div className="space-y-4 py-1">
          <div className="flex flex-col items-center rounded-xl border-2 border-emerald-400 bg-gradient-to-br from-[#082419] via-[#0e1b18] to-[#08070d] p-5 text-center">
            <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-emerald-500 text-black shadow-lg">
              <CheckCircle2 className="h-7 w-7" />
            </div>
            <div className="rounded-full bg-emerald-500/20 px-3 py-1 text-xs font-black uppercase tracking-widest text-emerald-300">
              APPROVED
            </div>
            <h4 className="mt-2 font-display text-lg font-black text-white">
              {targetMediaTitle ? `Ready: ${targetMediaTitle}` : 'Full Site Access Unlocked'}
            </h4>
            <p className="mt-1 text-xs text-emerald-100/85">
              Plan: <span className="font-bold text-white">{approvedUser?.plan || plan?.planName || 'Active'}</span>
              {approvedUser?.expiry
                ? ` · Active until ${new Date(approvedUser.expiry).toLocaleString()}`
                : ''}
            </p>
          </div>

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            {onOpenVideoPlayer && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenVideoPlayer();
                }}
                className="flex min-h-[48px] items-center justify-center gap-2 rounded-lg bg-gradient-to-r from-[#d4af37] to-[#f0cf65] px-4 py-2.5 text-xs font-black uppercase tracking-wide text-black shadow-lg transition-transform active:scale-[0.98]"
              >
                <Play className="h-4 w-4 fill-current" />
                <span>Video Player</span>
              </button>
            )}
            {onTriggerDownload && (
              <button
                type="button"
                onClick={() => {
                  onTriggerDownload();
                }}
                className="flex min-h-[48px] items-center justify-center gap-2 rounded-lg border border-emerald-400 bg-emerald-600 px-4 py-2.5 text-xs font-black uppercase tracking-wide text-white shadow-lg transition-transform active:scale-[0.98]"
              >
                <Download className="h-4 w-4" />
                <span>Download Movie</span>
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={onClose}
            className="flex min-h-[44px] w-full items-center justify-center rounded-lg border border-[#d4af37]/60 bg-[#1a1326] px-4 py-2 text-xs font-bold text-[#f0cf65]"
          >
            Open Whole Site
          </button>
        </div>
      )}

      {viewMode === 'blocked' && (
        <div className="space-y-4 py-1 text-center">
          <div className="rounded-xl border-2 border-rose-500/70 bg-rose-950/40 p-5">
            <AlertTriangle className="mx-auto mb-2 h-10 w-10 text-rose-400" />
            <h4 className="font-display text-base font-black text-rose-200">
              Payment Not Approved
            </h4>
            <p className="mt-1.5 text-xs leading-relaxed text-white/80">
              Your payment request (Ref: {waitingRef}) was marked blocked or rejected by Admin. Call support at {SUPPORT_PHONE} if you believe this is an error.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] w-full rounded-lg border border-white/20 bg-white/10 px-4 py-2 text-xs font-bold text-white"
          >
            Close
          </button>
        </div>
      )}

      {viewMode === 'pay' && (
        <>
          <div className="mb-4 grid grid-cols-1 gap-2 sm:grid-cols-2">
            <button
              type="button"
              onClick={() => {
                setSelectedMethod('gosentepay');
                setErrorMsg(null);
              }}
              className={`flex min-h-[48px] items-center justify-center gap-1.5 rounded-xl border-2 px-3 py-2 text-center text-xs font-black uppercase leading-tight tracking-wide transition-all ${
                selectedMethod === 'gosentepay'
                  ? 'border-teal-300 bg-gradient-to-r from-emerald-500 to-teal-400 text-black shadow-lg'
                  : 'border-emerald-500/45 bg-[#081a17] text-emerald-300 hover:border-teal-400'
              }`}
            >
              <Phone className="h-4 w-4 shrink-0" />
              <span>GosentePay</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setSelectedMethod('instapay');
                setErrorMsg(null);
              }}
              className={`flex min-h-[48px] items-center justify-center gap-1.5 rounded-xl border-2 px-3 py-2 text-center text-xs font-black uppercase leading-tight tracking-wide transition-all ${
                selectedMethod === 'instapay'
                  ? 'border-[#d4af37] bg-gradient-to-r from-[#d4af37] to-[#f0cf65] text-black shadow-lg'
                  : 'border-[#d4af37]/45 bg-[#15111d] text-[#f0cf65] hover:border-[#d4af37]'
              }`}
            >
              <CreditCard className="h-4 w-4 shrink-0" />
              <span>IntesaPay (MTN / Airtel)</span>
            </button>
          </div>

          {plan && selectedMethod === 'gosentepay' && (
            <div className="mb-3.5 rounded-xl border-2 border-teal-400/75 bg-gradient-to-br from-[#06221e] via-[#0e1521] to-[#0b0912] p-4">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-extrabold uppercase tracking-wider text-teal-300">
                  GosentePay · Instant Mobile Money (UGX)
                </span>
                <span className="rounded bg-teal-500/25 px-2 py-0.5 text-[11px] font-bold text-teal-200">
                  {plan.planName} ({plan.days} {plan.days === 1 ? 'Day' : 'Days'})
                </span>
              </div>
              <div className="mt-2.5 flex items-center justify-between gap-2 text-sm">
                <span className="text-white/75">Selected Plan Amount:</span>
                <span className="font-black text-xl text-teal-300 tabular-nums">
                  UGX {Number(plan.amount).toLocaleString()}
                </span>
              </div>
              <p className="mt-2 text-xs leading-relaxed text-teal-100/85">
                Enter your MTN or Airtel phone number and tap PAY WITH GOSENTEPAY. You will receive an instant PIN prompt on your phone and unlock automatically for {plan.days} {plan.days === 1 ? 'day' : 'days'} as soon as you confirm.
              </p>
            </div>
          )}

          {plan && selectedMethod === 'instapay' && (
            <div className="mb-3.5 rounded-xl border-2 border-[#d4af37]/70 bg-gradient-to-br from-[#231906] via-[#120d1f] to-[#0b0912] p-4">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-extrabold uppercase tracking-wider text-[#f0cf65]">
                  IntesaPay · Instant 24/7 Auto-Unlock
                </span>
                <span className="rounded bg-[#d4af37]/25 px-2 py-0.5 text-[11px] font-bold text-[#f0cf65]">
                  {plan.planName} ({plan.days} {plan.days === 1 ? 'Day' : 'Days'})
                </span>
              </div>
              <div className="mt-2.5 flex items-center justify-between gap-2 text-sm">
                <span className="text-white/75">Total to Pay:</span>
                <span className="font-black text-xl text-[#f0cf65] tabular-nums">
                  UGX {Number(plan.amount).toLocaleString()}
                </span>
              </div>
              <p className="mt-2 text-xs leading-relaxed text-amber-100/85">
                Supports MTN MoMo and Airtel Money via IntesaPay. Enter your number to receive a prompt and unlock automatically for {plan.days} {plan.days === 1 ? 'day' : 'days'} once confirmed.
              </p>
            </div>
          )}

          {errorMsg && (
            <div className="mb-3 rounded-lg border border-rose-500/60 bg-rose-950/60 px-3 py-2 text-xs font-semibold text-rose-200">
              {errorMsg}
            </div>
          )}

          {selectedMethod === 'gosentepay' ? (
            <form onSubmit={handleGosentePaySubmit} className="space-y-3">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-xs font-bold text-teal-300">
                    Mobile Money Number (Required)
                  </label>
                  <input
                    type="tel"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="0770XXXXXX or 0750XXXXXX"
                    required
                    className="w-full min-h-[46px] rounded-lg border border-teal-500/60 bg-[#08070c] px-3 py-2.5 text-base font-semibold text-white placeholder-white/40 focus:border-teal-400 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-bold text-teal-300">
                    Amount in UGX (Min 500)
                  </label>
                  <input
                    type="number"
                    min={Math.max(500, Number(plan?.amount || 500))}
                    step={500}
                    value={amountInput}
                    onChange={(e) => setAmountInput(e.target.value)}
                    placeholder="50000"
                    required
                    className="w-full min-h-[46px] rounded-lg border border-teal-500/60 bg-[#08070c] px-3 py-2.5 text-base font-black text-teal-300 placeholder-white/40 focus:border-teal-400 focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-xs font-bold text-white/80">
                    Email Address (Optional)
                  </label>
                  <input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@example.com"
                    className="w-full min-h-[44px] rounded-lg border border-[#6a0dad]/60 bg-[#08070c] px-3 py-2 text-sm text-white placeholder-white/40 focus:border-teal-400 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-bold text-white/80">
                    Your Name (Optional)
                  </label>
                  <input
                    type="text"
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    placeholder="John Doe"
                    className="w-full min-h-[44px] rounded-lg border border-[#6a0dad]/60 bg-[#08070c] px-3 py-2 text-sm text-white placeholder-white/40 focus:border-teal-400 focus:outline-none"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={gosentePaySubmitting}
                className="flex min-h-[50px] w-full items-center justify-center gap-2 rounded-lg bg-gradient-to-r from-emerald-500 to-teal-400 px-4 py-2.5 text-xs font-black uppercase tracking-wide text-black shadow-lg transition-transform active:scale-[0.98] disabled:opacity-65"
              >
                {gosentePaySubmitting ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span>Sending Payment Prompt...</span>
                  </>
                ) : (
                  <>
                    <Phone className="h-4 w-4 shrink-0" />
                    <span>PAY WITH GOSENTEPAY</span>
                  </>
                )}
              </button>
            </form>
          ) : (
            <form onSubmit={handleInstaPaySubmit} className="space-y-3">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-xs font-bold text-[#f0cf65]">
                    Mobile Money Number (Required)
                  </label>
                  <input
                    type="tel"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="0750XXXXXX or 0776XXXXXX"
                    required
                    className="w-full min-h-[46px] rounded-lg border border-[#d4af37]/60 bg-[#08070c] px-3 py-2.5 text-base font-semibold text-white placeholder-white/40 focus:border-[#d4af37] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-bold text-[#f0cf65]">
                    Amount in UGX (Min 500)
                  </label>
                  <input
                    type="number"
                    min={Math.max(500, Number(plan?.amount || 500))}
                    step={500}
                    value={amountInput}
                    onChange={(e) => setAmountInput(e.target.value)}
                    placeholder="50000"
                    required
                    className="w-full min-h-[46px] rounded-lg border border-[#d4af37]/60 bg-[#08070c] px-3 py-2.5 text-base font-black text-[#f0cf65] placeholder-white/40 focus:border-[#d4af37] focus:outline-none"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-xs font-bold text-white/80">
                    Email Address (Optional)
                  </label>
                  <input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@example.com"
                    className="w-full min-h-[44px] rounded-lg border border-[#6a0dad]/60 bg-[#08070c] px-3 py-2 text-sm text-white placeholder-white/40 focus:border-[#d4af37] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-bold text-white/80">
                    Your Name (Optional)
                  </label>
                  <input
                    type="text"
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    placeholder="John Doe"
                    className="w-full min-h-[44px] rounded-lg border border-[#6a0dad]/60 bg-[#08070c] px-3 py-2 text-sm text-white placeholder-white/40 focus:border-[#d4af37] focus:outline-none"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={instaPaySubmitting}
                className="flex min-h-[50px] w-full items-center justify-center gap-2 rounded-lg bg-gradient-to-r from-[#d4af37] to-[#f0cf65] px-4 py-2.5 text-xs font-black uppercase tracking-wide text-black shadow-lg transition-transform active:scale-[0.98] disabled:opacity-65"
              >
                {instaPaySubmitting ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span>Connecting to IntesaPay...</span>
                  </>
                ) : (
                  <>
                    <CreditCard className="h-4 w-4 shrink-0" />
                    <span>PAY WITH INTESAPAY (MTN / Airtel)</span>
                  </>
                )}
              </button>
            </form>
          )}
        </>
      )}
    </ModalShell>
  );
};

interface VipPaymentPopupModalProps {
  open: boolean;
  itemTitle?: string;
  plans: PaymentPlan[];
  requiresVvip?: boolean;
  onClose: () => void;
  onSelectPlanForInstaPay: (plan: PendingPlan) => void;
  onSelectPlanForGosentePay: (plan: PendingPlan) => void;
}

export const VipPaymentPopupModal: React.FC<VipPaymentPopupModalProps> = ({
  open,
  itemTitle,
  plans,
  requiresVvip = false,
  onClose,
  onSelectPlanForInstaPay,
  onSelectPlanForGosentePay,
}) => {
  const [selectedPlanId, setSelectedPlanId] = useState<string>('');

  useEffect(() => {
    if (!open || plans.length === 0) return;
    const preferredPlan = requiresVvip
      ? plans.find((p) => p.name.toLowerCase().includes('vvip')) || plans[plans.length - 1]
      : plans.find((p) => p.name.toLowerCase().includes('vip')) || plans[plans.length - 1] || plans[0];
    setSelectedPlanId(preferredPlan.id);
  }, [open, plans, requiresVvip]);

  const activePlan =
    plans.find((p) => p.id === selectedPlanId) ||
    plans.find((p) => p.name.toLowerCase().includes(requiresVvip ? 'vvip' : 'vip')) ||
    plans[0];

  const pendingSelected: PendingPlan | null = activePlan
    ? {
        planName: activePlan.name,
        amount: Number(activePlan.price),
        days: Number(activePlan.days || 1),
      }
    : null;

  return (
    <ModalShell
      open={open}
      onClose={onClose}
      title="Subscription Required"
      maxWidthClass="max-w-[580px]"
    >
      <div className="space-y-4">
        <div className="flex items-start gap-3 rounded-xl border-2 border-[#d4af37] bg-gradient-to-br from-[#2a0c4a] via-[#170b28] to-[#0b0812] p-4">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-[#d4af37] to-[#f0cf65] text-black shadow">
            <Crown className="h-5 w-5" />
          </div>
          <div>
            <div className="font-display text-sm font-black text-[#f0cf65] sm:text-base">
              {itemTitle ? `Unlock "${itemTitle}"` : 'Subscribe to unlock the WHOLE site'}
            </div>
            <p className="mt-1 text-xs font-medium text-white/85">
              Choose any plan below to unlock all movies, series, VVIP titles &amp; Live TV. Pay fast with GosentePay or IntesaPay (auto-unlock 24/7).
            </p>
          </div>
        </div>

        <div>
          <div className="mb-2 text-xs font-extrabold uppercase tracking-wider text-[#f0cf65]">
            Choose Plan
          </div>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            {plans.map((planItem) => {
              const isSelected = activePlan?.id === planItem.id;
              const isVvipPlan = planItem.name.toLowerCase().includes('vvip');
              return (
                <button
                  key={planItem.id}
                  type="button"
                  onClick={() => setSelectedPlanId(planItem.id)}
                  className={`flex flex-col items-start rounded-xl border-2 p-3 text-left transition-all ${
                    isSelected
                      ? isVvipPlan
                        ? 'border-[#f59e0b] bg-[#78350f]/50 shadow-lg'
                        : 'border-[#d4af37] bg-[#6a0dad]/40 shadow-lg'
                      : 'border-[#6a0dad]/50 bg-[#0b0912] hover:border-[#d4af37]/60'
                  }`}
                >
                  <div className="flex w-full items-center justify-between gap-1">
                    <span
                      className={`font-display text-sm font-extrabold ${
                        isVvipPlan ? 'text-[#fbbf24]' : 'text-[#f0cf65]'
                      }`}
                    >
                      {planItem.name}
                    </span>
                    {planItem.name.toLowerCase().includes('vip') && (
                      <Crown className={`h-3.5 w-3.5 ${isVvipPlan ? 'text-[#fbbf24]' : 'text-[#d4af37]'}`} />
                    )}
                  </div>
                  <div className="mt-1 text-base font-black text-white tabular-nums">
                    UGX {Number(planItem.price).toLocaleString()}
                  </div>
                  <div className="mt-0.5 text-[11px] font-medium text-white/75">
                    {planItem.days} {planItem.days === 1 ? 'Day' : 'Days'} Full Site Access
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        <div className="space-y-2.5">
          <button
            type="button"
            disabled={!pendingSelected}
            onClick={() => {
              if (!pendingSelected) return;
              onClose();
              onSelectPlanForGosentePay(pendingSelected);
            }}
            className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-lg bg-gradient-to-r from-emerald-500 to-teal-400 px-4 py-2.5 text-xs font-black uppercase tracking-wide text-black shadow transition-transform active:scale-[0.98] disabled:opacity-65"
          >
            <Phone className="h-4 w-4 shrink-0" />
            <span>PAY WITH GOSENTEPAY</span>
          </button>

          <button
            type="button"
            disabled={!pendingSelected}
            onClick={() => {
              if (!pendingSelected) return;
              onClose();
              onSelectPlanForInstaPay(pendingSelected);
            }}
            className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-lg border-2 border-[#d4af37]/80 bg-gradient-to-r from-[#d4af37] to-[#f0cf65] px-4 py-2.5 text-xs font-black uppercase tracking-wide text-black shadow transition-transform active:scale-[0.98] disabled:opacity-65"
          >
            <CreditCard className="h-4 w-4 shrink-0" />
            <span>PAY WITH INTESAPAY (MTN / Airtel)</span>
          </button>
        </div>
      </div>
    </ModalShell>
  );
};

interface MovieDetailsModalProps {
  movie: Movie | null;
  season: Season | null;
  allSeasons?: Season[];
  episodes: Episode[];
  isSubscribed: boolean;
  hasVvipAccess?: boolean;
  isAdmin: boolean;
  likeCount: number;
  isLiked: boolean;
  isInMyList?: boolean;
  isComingSoonAlerted?: boolean;
  commentsCount: number;
  onClose: () => void;
  onWatchMovie: (movieId: string) => void;
  onDownloadMovie: (movieId: string, quality?: string) => void;
  onWatchEpisode: (episodeId: string) => void;
  onDownloadEpisode: (episodeId: string, quality?: string) => void;
  onDownloadEpisodes?: (episodeIds: string[], quality: string) => Promise<void> | void;
  onLike: (id: string) => void;
  onToggleMyList?: (id: string) => void;
  onToggleComingSoonNotify?: (id: string, title: string) => void;
  onShare: (id: string) => void;
  onOpenComments: (id: string) => void;
  onRequireVvipUpgrade?: (title: string) => void;
  onNotify?: (msg: string) => void;
}

const QUALITY_OPTIONS = ['360p', '480p', '720p', '1080p', 'Data Saver'] as const;

export const MovieDetailsModal: React.FC<MovieDetailsModalProps> = ({
  movie,
  season,
  allSeasons,
  episodes,
  isSubscribed,
  hasVvipAccess = false,
  isAdmin,
  likeCount,
  isLiked,
  isInMyList = false,
  isComingSoonAlerted = false,
  commentsCount,
  onClose,
  onWatchMovie,
  onDownloadMovie,
  onWatchEpisode,
  onDownloadEpisode,
  onDownloadEpisodes,
  onLike,
  onToggleMyList,
  onToggleComingSoonNotify,
  onShare,
  onOpenComments,
  onRequireVvipUpgrade,
  onNotify,
}) => {
  const [activeSeasonId, setActiveSeasonId] = useState('');
  const [episodeMode, setEpisodeMode] = useState<'download' | 'watch'>('download');
  const [selectedEpIds, setSelectedEpIds] = useState<string[]>([]);
  const [selectedQuality, setSelectedQuality] = useState<string>('720p');
  const [downloadingSelected, setDownloadingSelected] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewEnded, setPreviewEnded] = useState(false);
  const previewVideoRef = useRef<HTMLVideoElement | null>(null);

  const hasLowDataSource = Boolean(
    movie?.dataSaverVideo ||
      (season && episodes.some((ep) => ep.seasonId === season.id && Boolean(ep.dataSaverVideo)))
  );

  useEffect(() => {
    setActiveSeasonId(season?.id || '');
    setEpisodeMode('download');
    setSelectedEpIds([]);
    setDownloadingSelected(false);
    setPreviewOpen(false);
    setPreviewEnded(false);
    setSelectedQuality(hasLowDataSource && getNetworkSaverHint() ? 'Data Saver' : '720p');
  }, [season?.id, movie?.id, hasLowDataSource]);

  const seriesKey = (season?.seriesTitle || '').trim().toLowerCase();
  const matchingSeasons = season
    ? (allSeasons && allSeasons.length > 0 ? allSeasons : [season]).filter(
        (s) => (s.seriesTitle || '').trim().toLowerCase() === seriesKey
      )
    : [];
  const seriesSeasons = (
    matchingSeasons.length > 0 ? matchingSeasons : season ? [season] : []
  ).sort((a, b) => (Number(a.seasonNumber) || 0) - (Number(b.seasonNumber) || 0));

  const currentSeason =
    seriesSeasons.find((s) => s.id === activeSeasonId) || seriesSeasons[0] || season;

  const activeItem = movie || currentSeason;
  const posterSrc = useResolvedMedia(activeItem?.poster);
  const itemIsVvipEarly = activeItem ? isVvipItem(activeItem) : false;
  const itemIsFreeEarly = activeItem ? isFreeItem(activeItem) : false;
  const isVipEarly = activeItem ? !itemIsVvipEarly && isVipLabel(activeItem.label) : false;
  const isLockedForPreview = activeItem
    ? (itemIsVvipEarly && !hasVvipAccess && !isAdmin) ||
      (!itemIsFreeEarly && isVipEarly && !isSubscribed && !isAdmin)
    : false;
  const rawPreviewCandidate = movie
    ? (movie.previewVideo || '').trim() || (!isLockedForPreview ? (movie.video || '').trim() : '')
    : '';
  const previewSrc = useResolvedMedia(rawPreviewCandidate);

  if (!activeItem) return null;

  const itemIsVvip = isVvipItem(activeItem);
  const itemIsFree = isFreeItem(activeItem);
  const isVip = !itemIsVvip && isVipLabel(activeItem.label);
  const isVvipLocked = itemIsVvip && !hasVvipAccess && !isAdmin;
  const isVipLocked = isVvipLocked || (!itemIsFree && isVip && !isSubscribed && !isAdmin);

  const displayTitle = movie
    ? movie.title
    : `${currentSeason!.seriesTitle} — Season ${currentSeason!.seasonNumber}`;
  const genres = movie
    ? parseMovieGenres(movie.genres, movie.genre, movie.categories, movie.category)
    : parseMovieGenres(
        currentSeason?.genres,
        currentSeason?.genre,
        currentSeason?.categories,
        currentSeason?.category
      );
  const isComingSoon = genres.some((g) => g.toLowerCase().includes('coming soon'));
  const year = movie ? movie.year : currentSeason?.year;
  const duration = movie ? movie.duration : currentSeason?.duration;
  const actors = movie ? movie.actors : currentSeason?.actors;
  const description = movie ? movie.description : currentSeason?.description;

  const seasonEpisodes = currentSeason
    ? episodes
        .filter((ep) => ep.seasonId === currentSeason.id)
        .sort((a, b) => (Number(a.episodeNumber) || 0) - (Number(b.episodeNumber) || 0))
    : [];

  const allSelectedInSeason =
    seasonEpisodes.length > 0 && seasonEpisodes.every((ep) => selectedEpIds.includes(ep.id));

  const toggleEpisodeSelection = (epId: string) => {
    setSelectedEpIds((prev) =>
      prev.includes(epId) ? prev.filter((id) => id !== epId) : [...prev, epId]
    );
  };

  const handleBulkSelectToggle = () => {
    if (allSelectedInSeason) {
      setSelectedEpIds([]);
    } else {
      setSelectedEpIds(seasonEpisodes.map((ep) => ep.id));
    }
  };

  const handleDownloadSelectedEpisodes = async () => {
    if (isVvipLocked) {
      onRequireVvipUpgrade?.(displayTitle);
      return;
    }
    if (seasonEpisodes.length === 0) {
      onNotify?.('No episodes in this season yet.');
      return;
    }
    if (selectedEpIds.length === 0) {
      onNotify?.('Tap episode numbers above (or Bulk Select) to choose episodes.');
      return;
    }
    const orderedIds = seasonEpisodes
      .filter((ep) => selectedEpIds.includes(ep.id))
      .map((ep) => ep.id);

    if (onDownloadEpisodes) {
      setDownloadingSelected(true);
      try {
        await onDownloadEpisodes(orderedIds, selectedQuality);
      } finally {
        setDownloadingSelected(false);
      }
      return;
    }

    onDownloadEpisode(orderedIds[0], selectedQuality);
  };

  return (
    <ModalShell
      open={Boolean(activeItem)}
      onClose={onClose}
      title={movie ? 'Movie Details' : 'Download Options'}
      maxWidthClass="max-w-[700px]"
    >
      <div className="flex flex-col gap-4 sm:flex-row">
        <div
          className={`relative aspect-[2/3] w-36 shrink-0 self-center overflow-hidden rounded-xl border bg-[#0d0d12] sm:w-44 sm:self-start ${
            itemIsVvip ? 'border-[#f59e0b]' : 'border-white/20'
          }`}
        >
          {posterSrc ? (
            <img
              src={posterSrc}
              alt={displayTitle}
              referrerPolicy="no-referrer"
              className="h-full w-full object-cover"
            />
          ) : (
            <div className="flex h-full w-full flex-col items-center justify-center gap-2 bg-[#121218] p-3 text-center">
              <Film className="h-8 w-8 text-[#facc15]" />
              <span className="font-display text-xs font-bold text-white">{displayTitle}</span>
            </div>
          )}
          {movie?.rating && (
            <span className="pointer-events-none absolute bottom-1.5 left-1.5 rounded bg-black/85 px-1.5 py-0.5 text-[11px] font-bold text-[#facc15] tabular-nums">
              ★ {movie.rating}
            </span>
          )}
          {(() => {
            const modalBadges = getEffectivePosterBadges(movie || season || undefined);
            if (modalBadges.length > 0) {
              return (
                <PosterCornerBadges
                  badges={modalBadges}
                  hasBottomRating={Boolean(movie?.rating)}
                  compact={false}
                />
              );
            }
            if (itemIsVvip) {
              return (
                <span className="absolute left-2 top-2 inline-flex items-center gap-1 rounded bg-gradient-to-r from-[#f59e0b] to-[#fde68a] px-2 py-0.5 text-[10px] font-black uppercase tracking-wider text-black shadow">
                  {isVvipLocked ? <Lock className="h-3 w-3" /> : <Crown className="h-3 w-3" />}
                  <span>VVIP</span>
                </span>
              );
            }
            if (itemIsFree) {
              return (
                <span className="absolute left-2 top-2 inline-flex items-center gap-1 rounded bg-emerald-500 px-2 py-0.5 text-[10px] font-black uppercase tracking-wider text-black shadow">
                  FREE
                </span>
              );
            }
            if (isVip) {
              return (
                <span className="absolute left-2 top-2 inline-flex items-center gap-1 rounded bg-gradient-to-r from-[#d4af37] to-[#f0cf65] px-2 py-0.5 text-[10px] font-black uppercase tracking-wider text-black shadow">
                  {isVipLocked && <Lock className="h-3 w-3" />}
                  <span>VIP</span>
                </span>
              );
            }
            return null;
          })()}
        </div>

        <div className="min-w-0 flex-1 space-y-3">
          <div>
            <h2 className="font-display text-xl font-extrabold text-white">{displayTitle}</h2>
            {(year || duration || genres.length > 0) && (
              <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-white/75">
                {year && <span className="tabular-nums font-semibold text-[#facc15]">{year}</span>}
                {year && duration && <span aria-hidden="true">·</span>}
                {duration && <span>{duration}</span>}
                {(year || duration) && genres.length > 0 && <span aria-hidden="true">·</span>}
                {genres.length > 0 && <span>{genres.join(', ')}</span>}
              </div>
            )}
          </div>

          {actors && (
            <div className="text-xs text-white/80">
              <span className="font-bold text-white">Actors: </span>
              {actors}
            </div>
          )}

          {description && (
            <p className="text-xs leading-relaxed text-white/75">{description}</p>
          )}

          <div className="grid grid-cols-4 divide-x divide-white/15 overflow-hidden rounded-lg border border-white/15 bg-[#09090d]">
            <button
              type="button"
              onClick={() => onLike(activeItem.id)}
              className={`flex min-h-[38px] items-center justify-center gap-1 text-xs font-bold ${
                isLiked ? 'text-[#facc15]' : 'text-white'
              }`}
            >
              <Heart className={`h-3.5 w-3.5 ${isLiked ? 'fill-[#facc15]' : ''}`} />
              <span>{likeCount}</span>
            </button>
            <button
              type="button"
              onClick={() => onToggleMyList?.(activeItem.id)}
              className={`flex min-h-[38px] items-center justify-center gap-1 text-xs font-bold ${
                isInMyList ? 'text-rose-400' : 'text-white'
              }`}
            >
              <Bookmark className={`h-3.5 w-3.5 ${isInMyList ? 'fill-rose-400' : ''}`} />
              <span>{isInMyList ? 'Saved' : 'My List'}</span>
            </button>
            <button
              type="button"
              onClick={() => onShare(activeItem.id)}
              className="flex min-h-[38px] items-center justify-center gap-1 text-xs font-bold text-emerald-300 hover:text-emerald-200"
            >
              <Share2 className="h-3.5 w-3.5" />
              <span>Share</span>
            </button>
            <button
              type="button"
              onClick={() => onOpenComments(activeItem.id)}
              className="flex min-h-[38px] items-center justify-center gap-1 text-xs font-bold text-white"
            >
              <MessageCircle className="h-3.5 w-3.5" />
              <span>{commentsCount}</span>
            </button>
          </div>

          {isComingSoon && onToggleComingSoonNotify && (
            <button
              type="button"
              onClick={() => onToggleComingSoonNotify(activeItem.id, displayTitle)}
              className={`flex min-h-[40px] w-full items-center justify-center gap-2 rounded-lg border px-3 py-2 text-xs font-extrabold transition-colors ${
                isComingSoonAlerted
                  ? 'border-emerald-400 bg-emerald-950/60 text-emerald-300'
                  : 'border-[#d4af37] bg-[#1e1233] text-[#f0cf65]'
              }`}
            >
              <Bell className="h-4 w-4" />
              <span>{isComingSoonAlerted ? 'Notify Me Active ✓' : 'Notify Me When Added'}</span>
            </button>
          )}

          {movie && (
            <div className="space-y-3 pt-1">
              {previewSrc && (
                <div className="overflow-hidden rounded-xl border border-[#d4af37]/45 bg-[#0c0a13]">
                  <button
                    type="button"
                    onClick={() => {
                      setPreviewEnded(false);
                      setPreviewOpen((v) => !v);
                    }}
                    className="flex min-h-[44px] w-full items-center justify-between gap-2 bg-gradient-to-r from-[#24133b] via-[#170e28] to-[#12101a] px-3.5 py-2.5 text-left transition-colors hover:brightness-110"
                  >
                    <span className="flex min-w-0 items-center gap-2 text-xs font-extrabold text-white">
                      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-[#facc15] to-[#d97706] text-black shadow">
                        <Play className="h-3.5 w-3.5 fill-current" />
                      </span>
                      <span className="truncate">
                        {previewOpen
                          ? 'Hide Free 2-Min Preview'
                          : 'Watch Free 2-Min VJ Emma Preview'}
                      </span>
                    </span>
                    <span className="shrink-0 rounded-md border border-emerald-400/50 bg-emerald-500/20 px-2 py-0.5 text-[10px] font-black uppercase tracking-wide text-emerald-300">
                      Free
                    </span>
                  </button>

                  {previewOpen && (
                    <div className="relative border-t border-white/10 bg-black">
                      <video
                        ref={previewVideoRef}
                        src={previewSrc}
                        poster={posterSrc || undefined}
                        controls
                        playsInline
                        autoPlay
                        preload="metadata"
                        controlsList="nodownload"
                        className="aspect-video w-full bg-black object-contain"
                        onTimeUpdate={(e) => {
                          const el = e.currentTarget;
                          if (el.currentTime >= 120) {
                            el.pause();
                            el.currentTime = 120;
                            setPreviewEnded(true);
                          }
                        }}
                        onEnded={() => setPreviewEnded(true)}
                      />
                      {previewEnded && (
                        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2.5 bg-black/85 p-4 text-center backdrop-blur-xs">
                          <div className="text-sm font-black text-[#facc15]">
                            Free 2-Min Preview Ended
                          </div>
                          <p className="max-w-xs text-xs text-white/80">
                            Enjoyed VJ Emma&apos;s preview? Unlock or download the full movie below.
                          </p>
                          <div className="flex flex-wrap items-center justify-center gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                setPreviewEnded(false);
                                if (previewVideoRef.current) {
                                  previewVideoRef.current.currentTime = 0;
                                  void previewVideoRef.current.play();
                                }
                              }}
                              className="min-h-[36px] rounded-lg border border-white/25 bg-[#1a1824] px-3 py-1.5 text-xs font-bold text-white hover:border-white/50"
                            >
                              Replay Preview
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                if (isVvipLocked && onRequireVvipUpgrade) {
                                  onRequireVvipUpgrade(displayTitle);
                                  return;
                                }
                                onDownloadMovie(movie.id, selectedQuality);
                              }}
                              className="min-h-[36px] rounded-lg bg-gradient-to-r from-[#facc15] to-[#f59e0b] px-3.5 py-1.5 text-xs font-black text-black"
                            >
                              {isVipLocked ? 'Unlock Full Movie' : 'Download Full Movie'}
                            </button>
                          </div>
                        </div>
                      )}
                      <div className="flex items-center justify-between bg-[#09080f] px-3 py-1.5 text-[10px] font-semibold text-white/65">
                        <span>2-minute free preview clip</span>
                        <span>Full quality available below</span>
                      </div>
                    </div>
                  )}
                </div>
              )}

              <div>
                <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 text-xs font-bold text-white/85">
                  <span>Select Quality</span>
                  {hasLowDataSource && (
                    <span className="text-[11px] font-extrabold text-emerald-300">
                      360p / Data Saver file ready
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-5">
                  {QUALITY_OPTIONS.map((q) => {
                    const active = selectedQuality === q;
                    return (
                      <button
                        key={q}
                        type="button"
                        onClick={() => setSelectedQuality(q)}
                        className={`min-h-[36px] rounded-lg border px-2 py-1 text-xs font-bold transition-colors ${
                          active
                            ? 'border-emerald-400 bg-emerald-500 text-black'
                            : 'border-white/15 bg-[#15151b] text-white/85 hover:border-emerald-400/50'
                        }`}
                      >
                        {q}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <button
                  type="button"
                  onClick={() => {
                    if (isVvipLocked && onRequireVvipUpgrade) {
                      onRequireVvipUpgrade(displayTitle);
                      return;
                    }
                    onDownloadMovie(movie.id, selectedQuality);
                  }}
                  className={`flex min-h-[46px] items-center justify-center gap-2 rounded-lg px-4 py-2 text-xs font-black shadow ${
                    isVvipLocked
                      ? 'bg-gradient-to-r from-[#f59e0b] to-[#fbbf24] text-black'
                      : 'bg-gradient-to-r from-[#10b981] to-[#06b6d4] text-[#021717]'
                  }`}
                >
                  {isVvipLocked ? (
                    <Crown className="h-4 w-4" />
                  ) : isVipLocked ? (
                    <Lock className="h-4 w-4" />
                  ) : (
                    <Download className="h-4 w-4" />
                  )}
                  <span>
                    {isVipLocked
                      ? 'Subscribe to Download'
                      : `Download (${selectedQuality})`}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (isVvipLocked && onRequireVvipUpgrade) {
                      onRequireVvipUpgrade(displayTitle);
                      return;
                    }
                    onWatchMovie(movie.id);
                  }}
                  className="flex min-h-[46px] items-center justify-center gap-2 rounded-lg border border-white/25 bg-[#181820] px-4 py-2 text-xs font-extrabold text-white hover:border-[#facc15]"
                >
                  {isVvipLocked ? (
                    <Crown className="h-4 w-4 text-[#fbbf24]" />
                  ) : isVipLocked ? (
                    <Lock className="h-4 w-4" />
                  ) : (
                    <Play className="h-4 w-4 fill-current" />
                  )}
                  <span>
                    {isVipLocked ? 'Subscribe to Watch' : 'Watch Now'}
                  </span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {currentSeason && (
        <div className="mt-4 space-y-4 border-t border-white/10 pt-4">
          {/* MODE TOGGLE: DOWNLOAD OPTIONS OR WATCH EPISODE */}
          <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-[#09090d] p-1 border border-white/10">
            <button
              type="button"
              onClick={() => setEpisodeMode('download')}
              className={`flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg text-xs font-extrabold transition-colors ${
                episodeMode === 'download'
                  ? 'bg-emerald-500 text-black'
                  : 'text-white/75 hover:text-white'
              }`}
            >
              <Download className="h-3.5 w-3.5" />
              <span>Download Options</span>
            </button>
            <button
              type="button"
              onClick={() => setEpisodeMode('watch')}
              className={`flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg text-xs font-extrabold transition-colors ${
                episodeMode === 'watch'
                  ? 'bg-emerald-500 text-black'
                  : 'text-white/75 hover:text-white'
              }`}
            >
              <Play className="h-3.5 w-3.5 fill-current" />
              <span>Watch Episode</span>
            </button>
          </div>

          {/* SEASON DROPDOWN */}
          <div className="flex items-center justify-between gap-3">
            <label htmlFor="popup-season-select" className="text-xs font-bold text-white">
              Select Season
            </label>
            <select
              id="popup-season-select"
              value={currentSeason.id}
              onChange={(e) => {
                setActiveSeasonId(e.target.value);
                setSelectedEpIds([]);
              }}
              className="min-h-[42px] flex-1 max-w-[240px] rounded-lg border border-white/20 bg-[#09090d] px-3 py-2 text-xs font-bold text-white focus:border-emerald-400 focus:outline-none"
            >
              {seriesSeasons.map((s) => (
                <option key={s.id} value={s.id}>
                  Season {s.seasonNumber}
                </option>
              ))}
            </select>
          </div>

          {/* EPISODE NUMBER GRID (5 PER ROW) + BULK SELECT */}
          <div>
            <div className="mb-2 flex items-center justify-between gap-2">
              <div className="text-xs font-bold text-white">
                {episodeMode === 'download'
                  ? `Select Episodes (${seasonEpisodes.length})`
                  : `Pick Episode to Watch (${seasonEpisodes.length})`}
              </div>
              {episodeMode === 'download' && seasonEpisodes.length > 0 && (
                <button
                  type="button"
                  onClick={handleBulkSelectToggle}
                  className={`min-h-[34px] rounded-lg border px-3 py-1 text-xs font-extrabold transition-colors ${
                    allSelectedInSeason
                      ? 'border-emerald-400 bg-emerald-500 text-black'
                      : 'border-emerald-500/60 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25'
                  }`}
                >
                  {allSelectedInSeason ? 'Unselect All' : 'Bulk Select'}
                </button>
              )}
            </div>

            {seasonEpisodes.length === 0 ? (
              <p className="rounded-lg border border-white/10 bg-[#09090d] px-3 py-4 text-center text-xs text-white/70">
                No episodes added to Season {currentSeason.seasonNumber} yet.
              </p>
            ) : (
              <div className="grid grid-cols-5 gap-2">
                {seasonEpisodes.map((ep, idx) => {
                  const epLabel = String(ep.episodeNumber || idx + 1).trim();
                  const isSelected = selectedEpIds.includes(ep.id);

                  if (episodeMode === 'watch') {
                    return (
                      <button
                        key={ep.id}
                        type="button"
                        onClick={() => onWatchEpisode(ep.id)}
                        title={`Watch Episode ${epLabel}: ${ep.title}`}
                        className="flex min-h-[44px] items-center justify-center rounded-lg border border-white/15 bg-[#15151c] text-sm font-bold text-white tabular-nums transition-all hover:border-emerald-400 hover:bg-emerald-500 hover:text-black active:scale-95"
                      >
                        {epLabel}
                      </button>
                    );
                  }

                  return (
                    <button
                      key={ep.id}
                      type="button"
                      onClick={() => toggleEpisodeSelection(ep.id)}
                      title={`Episode ${epLabel}: ${ep.title}`}
                      className={`flex min-h-[44px] items-center justify-center rounded-lg border text-sm font-extrabold tabular-nums transition-all active:scale-95 ${
                        isSelected
                          ? 'border-emerald-400 bg-emerald-500 text-black shadow'
                          : 'border-white/15 bg-[#15151c] text-white hover:border-emerald-400/60'
                      }`}
                    >
                      {epLabel}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {episodeMode === 'download' && (
            <>
              {/* SELECT QUALITY */}
              <div>
                <div className="mb-2 text-xs font-bold text-white">Select Quality</div>
                <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
                  {QUALITY_OPTIONS.map((q) => {
                    const active = selectedQuality === q;
                    return (
                      <button
                        key={q}
                        type="button"
                        onClick={() => setSelectedQuality(q)}
                        className={`min-h-[38px] rounded-lg border px-2 py-1.5 text-xs font-bold transition-colors ${
                          active
                            ? 'border-emerald-400 bg-emerald-500 text-black'
                            : 'border-white/15 bg-[#15151c] text-white/85 hover:border-emerald-400/50'
                        }`}
                      >
                        {q}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* BOTTOM DOWNLOAD SELECTED (X) GREEN BUTTON */}
              <button
                type="button"
                disabled={downloadingSelected}
                onClick={handleDownloadSelectedEpisodes}
                className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-emerald-500 px-4 py-3 text-sm font-extrabold text-black shadow transition-all hover:bg-emerald-400 active:scale-[0.98] disabled:opacity-60"
              >
                {downloadingSelected ? (
                  <Loader2 className="h-4 w-4 animate-spin shrink-0" />
                ) : isVipLocked ? (
                  <Lock className="h-4 w-4 shrink-0" />
                ) : (
                  <Download className="h-4 w-4 shrink-0" />
                )}
                <span>
                  {downloadingSelected
                    ? `Downloading (${selectedEpIds.length})...`
                    : `Download Selected (${selectedEpIds.length})`}
                </span>
              </button>
            </>
          )}
        </div>
      )}
    </ModalShell>
  );
};

interface PlayerModalProps {
  media: PlayerMedia | null;
  canDownload?: boolean;
  onClose: () => void;
  onNotify: (msg: string) => void;
  onRequireVipPay?: () => void;
  onDownloadMedia?: (media: PlayerMedia) => Promise<void> | void;
}


function formatTimeShort(secs: number): string {
  if (!Number.isFinite(secs) || secs <= 0) return '0:00';
  const s = Math.floor(secs);
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
  }
  return `${mins}:${String(rem).padStart(2, '0')}`;
}

function getYouTubeEmbedUrl(url: string): string | null {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.replace(/^www\./, '');
    if (host === 'youtu.be') {
      const id = parsed.pathname.slice(1).split('/')[0];
      return id ? `https://www.youtube.com/embed/${id}?autoplay=1` : null;
    }
    if (host === 'youtube.com' || host === 'm.youtube.com') {
      if (parsed.pathname.startsWith('/embed/')) {
        return url;
      }
      if (parsed.pathname.startsWith('/live/')) {
        const id = parsed.pathname.split('/live/')[1]?.split('/')[0];
        return id ? `https://www.youtube.com/embed/${id}?autoplay=1` : null;
      }
      const v = parsed.searchParams.get('v');
      if (v) {
        return `https://www.youtube.com/embed/${v}?autoplay=1`;
      }
    }
  } catch {
    return null;
  }
  return null;
}

function isDirectVideoFile(url: string): boolean {
  if (!url) return false;
  if (url.startsWith('blob:') || url.startsWith('data:')) return true;
  if (/workers\.dev|r2\.dev/i.test(url)) return true;
  return /\.(mp4|mkv|avi|mov|webm|m4v|flv|wmv|3gp|ts|ogg|ogv|mpeg|mpg|m3u8)(\?|#|$)/i.test(url);
}

function isHlsStreamUrl(url: string): boolean {
  return /\.m3u8(\?|#|$)/i.test((url || '').trim());
}

function isMpegTsOrFlvUrl(url: string): boolean {
  return /\.(flv|ts|m2ts)(\?|#|$)/i.test((url || '').trim());
}

function extractVideoExtForConverter(url: string): string {
  const clean = (url || '').split(/[?#]/)[0].trim().toLowerCase();
  const match = clean.match(/\.(mp4|mkv|avi|mov|webm|m4v|flv|wmv|3gp|ts|m2ts|ogg|ogv|mpeg|mpg)$/);
  return match ? match[0] : '.mkv';
}

function probeBrowserVideoCanPlay(blobUrl: string): Promise<boolean> {
  return new Promise((resolve) => {
    const probe = document.createElement('video');
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      probe.removeAttribute('src');
      probe.load();
      resolve(ok);
    };
    const timer = window.setTimeout(() => finish(false), 6000);
    probe.muted = true;
    probe.preload = 'metadata';
    probe.onloadedmetadata = () => {
      window.clearTimeout(timer);
      finish(probe.videoWidth > 0 || probe.duration > 0);
    };
    probe.onerror = () => {
      window.clearTimeout(timer);
      finish(false);
    };
    probe.src = blobUrl;
  });
}

export const PlayerModal: React.FC<PlayerModalProps> = ({
  media,
  canDownload = false,
  onClose,
  onNotify,
  onRequireVipPay,
  onDownloadMedia,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const plyrRef = useRef<Plyr | null>(null);
  const hlsRef = useRef<Hls | null>(null);
  const mpegtsRef = useRef<ReturnType<typeof mpegts.createPlayer> | null>(null);
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const subInputRef = useRef<HTMLInputElement | null>(null);

  const triedServerStreamRef = useRef(false);
  const triedWasmRef = useRef(false);
  const convertingRef = useRef(false);

  const [enlarged, setEnlarged] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [playbackSpeed, setPlaybackSpeed] = useState(1);
  const [preferDataSaver, setPreferDataSaver] = useState(false);
  const [videoPlaybackError, setVideoPlaybackError] = useState(false);
  const [serverTranscodeUrl, setServerTranscodeUrl] = useState<string | null>(null);
  const [transmuxedUrl, setTransmuxedUrl] = useState<string | null>(null);
  const [transmuxBusy, setTransmuxBusy] = useState(false);
  const [transmuxPct, setTransmuxPct] = useState(0);
  const [transmuxStatus, setTransmuxStatus] = useState('');
  const [resumedBanner, setResumedBanner] = useState('');
  const [subtitleBlobUrl, setSubtitleBlobUrl] = useState<string>('');
  const [subtitleLabel, setSubtitleLabel] = useState<string>('');
  const [downloadingNow, setDownloadingNow] = useState(false);

  const hasDataSaverUrl = Boolean(media?.dataSaverVideoUrl);
  const chosenBaseUrl =
    preferDataSaver && media?.dataSaverVideoUrl ? media.dataSaverVideoUrl : media?.videoUrl || '';

  const ytEmbed = chosenBaseUrl ? getYouTubeEmbedUrl(chosenBaseUrl) : null;
  const useIframe = Boolean(
    media && (ytEmbed || (media.isLive && !isDirectVideoFile(chosenBaseUrl)))
  );
  const iframeSrc = ytEmbed || chosenBaseUrl || '';
  const activeVideoSrc = serverTranscodeUrl || transmuxedUrl || chosenBaseUrl || '';

  useEffect(() => {
    return () => {
      if (transmuxedUrl && transmuxedUrl.startsWith('blob:')) {
        URL.revokeObjectURL(transmuxedUrl);
      }
      if (subtitleBlobUrl && subtitleBlobUrl.startsWith('blob:')) {
        URL.revokeObjectURL(subtitleBlobUrl);
      }
    };
  }, [transmuxedUrl, subtitleBlobUrl]);

  useEffect(() => {
    triedServerStreamRef.current = false;
    triedWasmRef.current = false;
    convertingRef.current = false;

    setVideoPlaybackError(false);
    setResumedBanner('');
    setTransmuxStatus('');
    setTransmuxBusy(false);
    setTransmuxPct(0);
    setPlaybackSpeed(1);
    setServerTranscodeUrl(null);
    setTransmuxedUrl((prev) => {
      if (prev && prev.startsWith('blob:')) URL.revokeObjectURL(prev);
      return null;
    });
    setSubtitleBlobUrl((prev) => {
      if (prev && prev.startsWith('blob:')) URL.revokeObjectURL(prev);
      return '';
    });
    setSubtitleLabel('');

    if (!media) {
      setEnlarged(false);
      setIsPlaying(false);
      setPreferDataSaver(false);
      return;
    }

    setPreferDataSaver(Boolean(media.dataSaverVideoUrl && getNetworkSaverHint()));
  }, [media]);

  const runBrowserFfmpegConvert = async (targetUrl: string) => {
    if (convertingRef.current || !targetUrl) return;
    convertingRef.current = true;
    triedWasmRef.current = true;
    setTransmuxBusy(true);
    setVideoPlaybackError(false);
    setTransmuxPct(4);
    setTransmuxStatus('Preparing video format for direct in-site playback...');

    try {
      const [{ FFmpeg }, { fetchFile, toBlobURL }] = await Promise.all([
        import('@ffmpeg/ffmpeg'),
        import('@ffmpeg/util'),
      ]);
      const ffmpeg = new FFmpeg();
      let passMode: 'copy' | 'transcode' = 'copy';

      ffmpeg.on('progress', ({ progress }) => {
        const raw = Math.min(0.99, Math.max(0.02, progress || 0));
        const mapped =
          passMode === 'copy'
            ? Math.round(25 + raw * 35)
            : Math.round(35 + raw * 62);
        setTransmuxPct(mapped);
        setTransmuxStatus(
          passMode === 'copy'
            ? `Optimizing video container for browser (${mapped}%)...`
            : `Converting video codec for browser (${mapped}%)...`
        );
      });

      setTransmuxPct(10);
      setTransmuxStatus('Loading in-site video decoder...');
      const cdns = [
        'https://unpkg.com/@ffmpeg/core@0.12.6/dist/esm',
        'https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.6/dist/esm',
      ];
      let coreLoaded = false;
      for (const baseURL of cdns) {
        try {
          await ffmpeg.load({
            coreURL: await toBlobURL(`${baseURL}/ffmpeg-core.js`, 'text/javascript'),
            wasmURL: await toBlobURL(`${baseURL}/ffmpeg-core.wasm`, 'application/wasm'),
          });
          coreLoaded = true;
          break;
        } catch {
          // Try next CDN
        }
      }
      if (!coreLoaded) {
        throw new Error('Could not initialize browser video decoder.');
      }

      setTransmuxPct(18);
      setTransmuxStatus('Fetching video stream for in-site playback...');
      let inputBytes: Uint8Array;
      try {
        inputBytes = await fetchFile(targetUrl);
      } catch {
        const proxyUrl = apiUrl(`/api/download?url=${encodeURIComponent(targetUrl)}&filename=stream${extractVideoExtForConverter(targetUrl)}`);
        inputBytes = await fetchFile(proxyUrl);
      }

      const inExt = extractVideoExtForConverter(targetUrl);
      const inName = `input${inExt}`;
      await ffmpeg.writeFile(inName, inputBytes);

      const toMp4BlobUrl = (data: Uint8Array | string): string => {
        if (data instanceof Uint8Array) {
          const ab = new ArrayBuffer(data.byteLength);
          new Uint8Array(ab).set(data);
          return URL.createObjectURL(new Blob([ab], { type: 'video/mp4' }));
        }
        return URL.createObjectURL(new Blob([String(data)], { type: 'video/mp4' }));
      };

      // Pass 1: Fast remux when video/audio codecs are already H.264/AAC
      let playableBlobUrl: string | null = null;
      passMode = 'copy';
      setTransmuxPct(26);
      setTransmuxStatus('Optimizing video container for direct playback...');
      try {
        const copyCode = await ffmpeg.exec([
          '-i',
          inName,
          '-map',
          '0:v:0',
          '-map',
          '0:a:0?',
          '-c',
          'copy',
          '-movflags',
          '+faststart',
          'out_copy.mp4',
        ]);
        if (copyCode === 0) {
          const copyData = await ffmpeg.readFile('out_copy.mp4');
          const candidateUrl = toMp4BlobUrl(copyData);
          const ok = await probeBrowserVideoCanPlay(candidateUrl);
          if (ok) {
            playableBlobUrl = candidateUrl;
          } else {
            URL.revokeObjectURL(candidateUrl);
          }
        }
      } catch {
        // Proceed to full codec conversion
      }

      // Pass 2: Full H.264 + AAC browser transcode for AVI/WMV/FLV/DivX/AC3/DTS/3GP/MPEG
      if (!playableBlobUrl) {
        passMode = 'transcode';
        setTransmuxPct(38);
        setTransmuxStatus('Converting video codec for direct in-site playback...');
        const transCode = await ffmpeg.exec([
          '-i',
          inName,
          '-map',
          '0:v:0',
          '-map',
          '0:a:0?',
          '-c:v',
          'libx264',
          '-preset',
          'ultrafast',
          '-tune',
          'zerolatency',
          '-crf',
          '28',
          '-pix_fmt',
          'yuv420p',
          '-c:a',
          'aac',
          '-b:a',
          '96k',
          '-ac',
          '2',
          '-movflags',
          '+faststart',
          'output.mp4',
        ]);
        if (transCode !== 0) {
          throw new Error('Could not decode this video format in browser.');
        }
        const outData = await ffmpeg.readFile('output.mp4');
        playableBlobUrl = toMp4BlobUrl(outData);
      }

      setTransmuxedUrl((prev) => {
        if (prev && prev.startsWith('blob:')) URL.revokeObjectURL(prev);
        return playableBlobUrl;
      });
      setVideoPlaybackError(false);
      setTransmuxStatus('');
      setTransmuxPct(100);
      onNotify('Video ready! Playing directly in site player.');
    } catch {
      setVideoPlaybackError(true);
      setTransmuxStatus('Could not decode this video stream cleanly. Try Retry or Download below.');
    } finally {
      convertingRef.current = false;
      setTransmuxBusy(false);
    }
  };

  const triggerAutomaticInSiteFallback = async () => {
    if (!media || !chosenBaseUrl || convertingRef.current) return;

    // Tier 1: Server-side instant FFmpeg stream transcode (if host OS has ffmpeg)
    if (
      !triedServerStreamRef.current &&
      !serverTranscodeUrl &&
      !transmuxedUrl &&
      /^https:\/\//i.test(chosenBaseUrl)
    ) {
      triedServerStreamRef.current = true;
      convertingRef.current = true;
      setTransmuxBusy(true);
      setVideoPlaybackError(false);
      setTransmuxPct(15);
      setTransmuxStatus('Adapting video format for direct in-site playback...');
      try {
        let authTok = '';
        try {
          authTok =
            window.localStorage.getItem('vjemma_token') ||
            window.sessionStorage.getItem('vjemma_token') ||
            '';
        } catch {
          authTok = '';
        }
        const checkRes = await fetch(
          apiUrl(`/api/video/stream-check?url=${encodeURIComponent(chosenBaseUrl)}&itemId=${encodeURIComponent(
            media.itemId || ''
          )}`),
          {
            method: 'GET',
            credentials: 'include',
            cache: 'no-store',
            headers: authTok ? { Authorization: `Bearer ${authTok}` } : undefined,
          }
        );
        const checkJson = (await checkRes.json().catch(() => ({}))) as {
          ok?: boolean;
          available?: boolean;
          streamUrl?: string;
        };
        if (checkJson.ok && checkJson.available && checkJson.streamUrl) {
          convertingRef.current = false;
          setTransmuxBusy(false);
          setTransmuxStatus('');
          setServerTranscodeUrl(checkJson.streamUrl);
          return;
        }
      } catch {
        // Proceed straight to browser converter
      }
      convertingRef.current = false;
    }

    // Tier 2: Browser WASM FFmpeg conversion (works on any host/serverless deployment)
    if (!triedWasmRef.current && !transmuxedUrl) {
      await runBrowserFfmpegConvert(chosenBaseUrl);
      return;
    }

    setTransmuxBusy(false);
    setVideoPlaybackError(true);
    setIsPlaying(false);
  };

  useEffect(() => {
    if (!media || useIframe || !canDownload) return;
    const videoEl = videoRef.current;
    if (!videoEl || !activeVideoSrc) return;

    // Clean up previous instances cleanly
    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }
    if (mpegtsRef.current) {
      try {
        mpegtsRef.current.destroy();
      } catch {
        // Ignore
      }
      mpegtsRef.current = null;
    }
    if (plyrRef.current) {
      try {
        plyrRef.current.destroy();
      } catch {
        // Ignore
      }
      plyrRef.current = null;
    }

    const plyr = new Plyr(videoEl, {
      controls: [
        'play-large',
        'rewind',
        'play',
        'fast-forward',
        'progress',
        'current-time',
        'duration',
        'mute',
        'volume',
        'captions',
        'settings',
        'pip',
        'fullscreen',
      ],
      seekTime: 10,
      speed: { selected: 1, options: [0.5, 0.75, 1, 1.25, 1.5, 2] },
      settings: ['captions', 'quality', 'speed', 'loop'],
      tooltips: { controls: true, seek: true },
      captions: { active: true, update: true },
      storage: { enabled: false },
      keyboard: { focused: true, global: true },
    });
    plyrRef.current = plyr;

    const isDirectConverted = Boolean(serverTranscodeUrl || transmuxedUrl);

    if (!isDirectConverted && isHlsStreamUrl(activeVideoSrc)) {
      if (Hls.isSupported()) {
        const hls = new Hls({
          enableWorker: true,
          lowLatencyMode: Boolean(media.isLive),
        });
        hlsRef.current = hls;
        hls.loadSource(activeVideoSrc);
        hls.attachMedia(videoEl);
        hls.on(Hls.Events.ERROR, (_ev, data) => {
          if (data.fatal) {
            setIsPlaying(false);
            void triggerAutomaticInSiteFallback();
          }
        });
      } else if (videoEl.canPlayType('application/vnd.apple.mpegurl')) {
        videoEl.src = activeVideoSrc;
      } else {
        void triggerAutomaticInSiteFallback();
      }
    } else if (!isDirectConverted && isMpegTsOrFlvUrl(activeVideoSrc) && mpegts.isSupported()) {
      try {
        const tsType = /\.flv(\?|#|$)/i.test(activeVideoSrc) ? 'flv' : 'mpegts';
        const player = mpegts.createPlayer(
          { type: tsType, url: activeVideoSrc, isLive: Boolean(media.isLive) },
          { enableWorker: true }
        );
        mpegtsRef.current = player;
        player.attachMediaElement(videoEl);
        player.load();
        player.on(mpegts.Events.ERROR, () => {
          try {
            player.destroy();
          } catch {
            // Ignore
          }
          if (mpegtsRef.current === player) mpegtsRef.current = null;
          setIsPlaying(false);
          void triggerAutomaticInSiteFallback();
        });
      } catch {
        videoEl.src = activeVideoSrc;
      }
    } else {
      videoEl.src = activeVideoSrc;
    }

    let cancelled = false;
    let restoredOnce = false;
    let lastSaveAt = 0;
    const progressKey = media.videoUrl;
    const remoteSavedPromise = !media.isLive ? fetchWatchProgress(progressKey) : Promise.resolve(0);

    const onLoadedMetadata = async () => {
      setVideoPlaybackError(false);
      setTransmuxBusy(false);
      setTransmuxStatus('');
      if (!restoredOnce && !media.isLive) {
        restoredOnce = true;
        const savedPos = await remoteSavedPromise;
        if (cancelled) return;
        const dur = Number(videoEl.duration || 0);
        if (
          Number.isFinite(dur) &&
          videoEl.currentTime < 5 &&
          savedPos > 5 &&
          (!dur || savedPos < dur - 12)
        ) {
          try {
            videoEl.currentTime = savedPos;
            setResumedBanner(`Resumed from ${formatTimeShort(savedPos)}`);
            window.setTimeout(() => setResumedBanner(''), 4000);
          } catch {
            // Ignore seek failure
          }
        }
      }
      videoEl.play().then(() => setIsPlaying(true)).catch(() => setIsPlaying(false));
    };

    const progressMeta = {
      itemId: media.itemId || media.title,
      kind: media.kind || 'movie',
      seasonId: media.seasonId,
      episodeId: media.episodeId,
      episodeNumber: media.episodeNumber,
      title: media.title,
      poster: media.poster,
    };

    const onTimeUpdate = () => {
      if (media.isLive) return;
      const now = Date.now();
      if (now - lastSaveAt >= 5000 && videoEl.currentTime > 3) {
        lastSaveAt = now;
        void saveWatchProgress(progressKey, videoEl.currentTime, videoEl.duration || 0, progressMeta);
      }
    };

    const onPlay = () => {
      setVideoPlaybackError(false);
      setTransmuxBusy(false);
      setIsPlaying(true);
    };

    const onPause = () => {
      setIsPlaying(false);
      if (!media.isLive && videoEl.currentTime > 3) {
        void saveWatchProgress(progressKey, videoEl.currentTime, videoEl.duration || 0, progressMeta);
      }
    };

    const onError = () => {
      if (cancelled) return;
      setIsPlaying(false);
      void triggerAutomaticInSiteFallback();
    };

    videoEl.addEventListener('loadedmetadata', onLoadedMetadata);
    videoEl.addEventListener('timeupdate', onTimeUpdate);
    videoEl.addEventListener('play', onPlay);
    videoEl.addEventListener('pause', onPause);
    videoEl.addEventListener('error', onError);

    return () => {
      cancelled = true;
      if (!media.isLive && videoEl.currentTime > 3) {
        void saveWatchProgress(progressKey, videoEl.currentTime, videoEl.duration || 0, progressMeta);
      }
      videoEl.removeEventListener('loadedmetadata', onLoadedMetadata);
      videoEl.removeEventListener('timeupdate', onTimeUpdate);
      videoEl.removeEventListener('play', onPlay);
      videoEl.removeEventListener('pause', onPause);
      videoEl.removeEventListener('error', onError);
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
      if (mpegtsRef.current) {
        try {
          mpegtsRef.current.destroy();
        } catch {
          // Ignore
        }
        mpegtsRef.current = null;
      }
      if (plyrRef.current) {
        try {
          plyrRef.current.destroy();
        } catch {
          // Ignore
        }
        plyrRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [media, useIframe, canDownload, activeVideoSrc]);

  const handleClose = () => {
    const videoEl = videoRef.current;
    if (videoEl) {
      if (media && !media.isLive && videoEl.currentTime > 3) {
        void saveWatchProgress(media.videoUrl, videoEl.currentTime, videoEl.duration || 0, {
          itemId: media.itemId || media.title,
          kind: media.kind || 'movie',
          seasonId: media.seasonId,
          episodeId: media.episodeId,
          episodeNumber: media.episodeNumber,
          title: media.title,
          poster: media.poster,
        });
      }
      videoEl.pause();
      videoEl.removeAttribute('src');
      videoEl.load();
    }
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    }
    setEnlarged(false);
    setVideoPlaybackError(false);
    onClose();
  };

  const togglePlay = () => {
    const videoEl = videoRef.current;
    if (!videoEl) return;
    if (videoEl.paused) {
      videoEl.play().then(() => setIsPlaying(true)).catch(() => {});
    } else {
      videoEl.pause();
      setIsPlaying(false);
    }
  };

  const skipSeconds = (delta: number) => {
    const videoEl = videoRef.current;
    if (!videoEl) return;
    const dur = Number.isFinite(videoEl.duration) ? videoEl.duration : Infinity;
    videoEl.currentTime = Math.max(0, Math.min(dur, videoEl.currentTime + delta));
  };

  const cyclePlaybackSpeed = () => {
    const speeds = [0.5, 0.75, 1, 1.25, 1.5, 2];
    const nextIdx = (speeds.indexOf(playbackSpeed) + 1) % speeds.length;
    const nextSpeed = speeds[nextIdx];
    setPlaybackSpeed(nextSpeed);
    if (videoRef.current) videoRef.current.playbackRate = nextSpeed;
    if (plyrRef.current) plyrRef.current.speed = nextSpeed;
  };

  const toggleQualityMode = () => {
    if (!media?.dataSaverVideoUrl) return;
    const nextSaver = !preferDataSaver;
    triedServerStreamRef.current = false;
    triedWasmRef.current = false;
    convertingRef.current = false;
    setVideoPlaybackError(false);
    setTransmuxBusy(false);
    setTransmuxStatus('');
    setServerTranscodeUrl(null);
    setTransmuxedUrl((prev) => {
      if (prev && prev.startsWith('blob:')) URL.revokeObjectURL(prev);
      return null;
    });
    setPreferDataSaver(nextSaver);
    onNotify(nextSaver ? 'Switched to Data Saver (360p) mode' : 'Switched to HD video');
  };

  const retryInSitePlayback = () => {
    triedServerStreamRef.current = false;
    triedWasmRef.current = false;
    convertingRef.current = false;
    setVideoPlaybackError(false);
    setTransmuxStatus('');
    setServerTranscodeUrl(null);
    setTransmuxedUrl((prev) => {
      if (prev && prev.startsWith('blob:')) URL.revokeObjectURL(prev);
      return null;
    });
    if (chosenBaseUrl) {
      void runBrowserFfmpegConvert(chosenBaseUrl);
    }
  };

  const togglePictureInPicture = async () => {
    const videoEl = videoRef.current as (HTMLVideoElement & {
      requestPictureInPicture?: () => Promise<void>;
    }) | null;
    if (!videoEl) return;
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
      } else if (typeof videoEl.requestPictureInPicture === 'function') {
        await videoEl.requestPictureInPicture();
      } else {
        onNotify('Picture-in-Picture is not supported on this browser.');
      }
    } catch {
      onNotify('Tap Play first to enable Picture-in-Picture.');
    }
  };

  const handleLoadSubtitleFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      let vttText = text;
      if (/\.srt$/i.test(file.name) || !text.trimStart().startsWith('WEBVTT')) {
        vttText =
          'WEBVTT\n\n' +
          text
            .replace(/\r+/g, '')
            .replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2');
      }
      const blob = new Blob([vttText], { type: 'text/vtt' });
      const blobUrl = URL.createObjectURL(blob);
      setSubtitleBlobUrl((prev) => {
        if (prev && prev.startsWith('blob:')) URL.revokeObjectURL(prev);
        return blobUrl;
      });
      setSubtitleLabel(file.name);
      onNotify(`Subtitles loaded: ${file.name}`);
    } catch {
      onNotify('Could not load subtitle file.');
    }
  };

  const handleDownload = async () => {
    if (!canDownload) {
      onNotify('Pay to Download: Subscribe to unlock downloads.');
      onRequireVipPay?.();
      return;
    }
    const targetUrl = chosenBaseUrl || media?.videoUrl || '';
    if (!targetUrl) {
      onNotify('Download unavailable.');
      return;
    }
    if (getYouTubeEmbedUrl(targetUrl)) {
      onNotify('Direct download is only available for uploaded video files.');
      return;
    }
    if (onDownloadMedia && !preferDataSaver) {
      await onDownloadMedia(media!);
      return;
    }
    if (downloadingNow) return;
    setDownloadingNow(true);
    try {
      const safeFile = media?.fileName || `${media?.title || 'vj-emma-video'}.mp4`;
      const res = await requestPresignedDownloadUrl(targetUrl, safeFile, media?.itemId);
      if (res.ok && res.downloadUrl) {
        triggerUrlDownloadOnly(res.downloadUrl, safeFile);
        onNotify('Starting direct download...');
        return;
      }
      if (res.status === 401 || res.status === 403) {
        onNotify(res.error || 'Pay to Download: Please subscribe first.');
        onRequireVipPay?.();
        return;
      }
      triggerDirectFileDownload(targetUrl, safeFile);
      onNotify('Starting download...');
    } finally {
      setDownloadingNow(false);
    }
  };

  const toggleEnlarge = () => {
    const next = !enlarged;
    setEnlarged(next);
    const wrapper = wrapperRef.current;
    if (next && wrapper?.requestFullscreen) {
      wrapper.requestFullscreen().catch(() => {});
    } else if (!next && document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    }
  };

  if (!media) return null;

  if (!canDownload) {
    return (
      <ModalShell open={Boolean(media)} onClose={handleClose} title={media.title} maxWidthClass="max-w-[520px]">
        <div className="flex flex-col items-center gap-3 rounded-xl border border-[#d4af37]/60 bg-[#08070d] p-6 text-center">
          <Lock className="h-10 w-10 text-[#d4af37]" />
          <div className="font-display text-base font-bold text-[#f0cf65]">
            This is VIP Movie. You need to pay to Watch / Download
          </div>
          <p className="text-xs leading-relaxed text-white/80">
            Watching and downloading are locked until your payment is completed.
          </p>
          {onRequireVipPay && (
            <button
              type="button"
              onClick={() => {
                handleClose();
                onRequireVipPay();
              }}
              className="mt-1 min-h-[44px] rounded-lg bg-gradient-to-r from-[#d4af37] to-[#f0cf65] px-5 py-2 text-xs font-black uppercase text-black"
            >
              View Payment Plans
            </button>
          )}
        </div>
      </ModalShell>
    );
  }

  return (
    <ModalShell open={Boolean(media)} onClose={handleClose} title={media.title} maxWidthClass="max-w-[820px]">
      <div
        ref={wrapperRef}
        className={
          enlarged
            ? 'fixed inset-0 z-[1500] flex flex-col justify-center bg-[#050507]'
            : 'relative w-full overflow-hidden rounded-xl border border-[#d4af37] bg-[#050507]'
        }
      >
        <div className="pointer-events-none absolute right-3 top-3 z-20 flex select-none items-center gap-1.5 rounded-md border border-[#d4af37]/60 bg-black/75 px-2.5 py-1 text-xs font-black tracking-widest text-[#d4af37]">
          {media.isLive && (
            <span className="inline-block h-2 w-2 rounded-full bg-red-500 animate-pulse" />
          )}
          <span>{media.isLive ? 'LIVE · VJ EMMA' : preferDataSaver ? 'VJ EMMA · DATA SAVER' : 'VJ EMMA'}</span>
        </div>

        {resumedBanner && (
          <div className="pointer-events-none absolute left-3 top-3 z-20 rounded-md border border-[#d4af37]/70 bg-[#2a0c4a]/90 px-2.5 py-1 text-[11px] font-bold text-[#f0cf65] shadow">
            {resumedBanner}
          </div>
        )}

        {useIframe ? (
          <iframe
            src={iframeSrc}
            title={media.title}
            allow="autoplay; fullscreen; picture-in-picture; encrypted-media"
            allowFullScreen
            className={
              enlarged
                ? 'h-full max-h-[calc(100vh-76px)] w-full border-0 bg-[#050507]'
                : 'aspect-video w-full border-0 bg-[#050507]'
            }
          />
        ) : (
          <div className="relative w-full bg-[#050507]">
            <video
              ref={videoRef}
              playsInline
              crossOrigin="anonymous"
              preload="metadata"
              className={
                enlarged ? 'h-full max-h-[calc(100vh-84px)] w-full' : 'block max-h-[60vh] w-full'
              }
            >
              {subtitleBlobUrl && (
                <track
                  kind="captions"
                  label={subtitleLabel || 'Subtitles'}
                  srcLang="en"
                  src={subtitleBlobUrl}
                  default
                />
              )}
            </video>

            {transmuxBusy && (
              <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-[#090612]/90 p-5 text-center backdrop-blur-sm">
                <Loader2 className="h-9 w-9 animate-spin text-[#d4af37]" />
                <div className="font-display text-sm font-black text-[#f0cf65]">
                  Preparing Video for Direct Playback
                </div>
                <p className="max-w-md text-xs text-white/85">
                  {transmuxStatus || 'Adapting video format inside the player...'}
                </p>
                <div className="h-2 w-full max-w-xs overflow-hidden rounded-full bg-white/15">
                  <div
                    className="h-full bg-gradient-to-r from-[#6a0dad] to-[#d4af37] transition-all duration-300"
                    style={{ width: `${Math.max(8, transmuxPct)}%` }}
                  />
                </div>
              </div>
            )}

            {!transmuxBusy && videoPlaybackError && (
              <div className="border-t border-[#d4af37]/50 bg-gradient-to-br from-[#230b3f] via-[#120b1f] to-[#0a0811] p-4 text-white">
                <div className="flex items-start gap-2.5">
                  <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-[#f0cf65]" />
                  <div className="min-w-0 flex-1">
                    <div className="font-display text-sm font-black text-[#f0cf65]">
                      Video Playback Interrupted
                    </div>
                    <p className="mt-1 text-xs leading-relaxed text-white/85">
                      {transmuxStatus ||
                        'Could not decode this video stream cleanly on the first pass. Tap Retry In-Site Player or Download File below.'}
                    </p>
                  </div>
                </div>

                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={retryInSitePlayback}
                    className="flex min-h-[42px] items-center justify-center gap-1.5 rounded-lg border border-emerald-400/70 bg-emerald-700/85 px-3.5 py-2 text-xs font-extrabold text-white"
                  >
                    <Play className="h-4 w-4 shrink-0" />
                    <span>Retry In-Site Player</span>
                  </button>
                  {hasDataSaverUrl && !preferDataSaver && (
                    <button
                      type="button"
                      onClick={toggleQualityMode}
                      className="flex min-h-[42px] items-center justify-center gap-1.5 rounded-lg border border-[#d4af37] bg-[#6a0dad] px-3.5 py-2 text-xs font-extrabold text-white"
                    >
                      <span>Switch to Data Saver (360p)</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleDownload}
                    disabled={downloadingNow}
                    className="flex min-h-[42px] items-center justify-center gap-1.5 rounded-lg border border-white/30 bg-[#1a1326] px-3.5 py-2 text-xs font-extrabold text-[#f0cf65]"
                  >
                    <Download className="h-4 w-4 shrink-0" />
                    <span>{downloadingNow ? 'Preparing...' : 'Download File'}</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2 border-t border-[#d4af37]/25 bg-[#0c0a12] p-2.5">
          {!useIframe && (
            <>
              <button
                type="button"
                onClick={togglePlay}
                className="flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg bg-gradient-to-br from-[#d4af37] to-[#b58d1e] px-3.5 py-1.5 text-xs font-extrabold text-black whitespace-nowrap"
              >
                {isPlaying ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
                <span>{isPlaying ? 'Pause' : 'Play'}</span>
              </button>
              <button
                type="button"
                onClick={() => skipSeconds(-10)}
                className="flex min-h-[40px] items-center justify-center gap-1 rounded-lg border border-[#6a0dad] bg-[#160f24] px-2.5 py-1.5 text-xs font-bold text-white"
                title="Rewind 10 seconds"
              >
                <RotateCcw className="h-3.5 w-3.5 text-[#f0cf65]" />
                <span>-10s</span>
              </button>
              <button
                type="button"
                onClick={() => skipSeconds(10)}
                className="flex min-h-[40px] items-center justify-center gap-1 rounded-lg border border-[#6a0dad] bg-[#160f24] px-2.5 py-1.5 text-xs font-bold text-white"
                title="Forward 10 seconds"
              >
                <RotateCw className="h-3.5 w-3.5 text-[#f0cf65]" />
                <span>+10s</span>
              </button>
              <button
                type="button"
                onClick={cyclePlaybackSpeed}
                className="flex min-h-[40px] items-center justify-center rounded-lg border border-[#6a0dad] bg-[#160f24] px-2.5 py-1.5 text-xs font-bold text-[#f0cf65] tabular-nums"
                title="Change speed (0.5x - 2x)"
              >
                {playbackSpeed}x
              </button>
              {hasDataSaverUrl && (
                <button
                  type="button"
                  onClick={toggleQualityMode}
                  className={`flex min-h-[40px] items-center justify-center rounded-lg border px-2.5 py-1.5 text-xs font-extrabold whitespace-nowrap ${
                    preferDataSaver
                      ? 'border-emerald-400 bg-emerald-500/20 text-emerald-300'
                      : 'border-[#6a0dad] bg-[#160f24] text-[#f0cf65]'
                  }`}
                  title="Switch between HD and Data Saver (360p)"
                >
                  {preferDataSaver ? 'Data Saver' : 'HD'}
                </button>
              )}
              <button
                type="button"
                onClick={togglePictureInPicture}
                className="flex min-h-[40px] items-center justify-center gap-1 rounded-lg border border-[#6a0dad] bg-[#160f24] px-2.5 py-1.5 text-xs font-bold text-white"
                title="Picture-in-Picture"
              >
                <PictureInPicture2 className="h-3.5 w-3.5 text-[#f0cf65]" />
                <span className="hidden sm:inline">PiP</span>
              </button>
              <button
                type="button"
                onClick={() => subInputRef.current?.click()}
                className="flex min-h-[40px] items-center justify-center gap-1 rounded-lg border border-[#6a0dad] bg-[#160f24] px-2.5 py-1.5 text-xs font-bold text-white"
                title="Load .srt or .vtt subtitles"
              >
                <Captions className="h-3.5 w-3.5 text-[#f0cf65]" />
                <span className="hidden sm:inline">{subtitleLabel ? 'Subs ✓' : 'Subtitles'}</span>
              </button>
              <input
                ref={subInputRef}
                type="file"
                accept=".vtt,.srt,text/vtt"
                onChange={handleLoadSubtitleFile}
                className="hidden"
              />
            </>
          )}
          {!media.isLive && (
            <button
              type="button"
              onClick={handleDownload}
              disabled={downloadingNow}
              className="flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg border border-[#d4af37] bg-gradient-to-br from-[#6a0dad] to-[#4b077e] px-3.5 py-1.5 text-xs font-bold text-white whitespace-nowrap disabled:opacity-65"
            >
              {downloadingNow ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : canDownload ? (
                <Download className="h-4 w-4" />
              ) : (
                <Lock className="h-4 w-4" />
              )}
              <span>{downloadingNow ? 'Preparing...' : 'Download'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={toggleEnlarge}
            className="flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg border border-[#d4af37] bg-gradient-to-br from-[#6a0dad] to-[#4b077e] px-3 py-1.5 text-xs font-bold text-white whitespace-nowrap"
          >
            {enlarged ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
            <span>{enlarged ? 'Shrink' : 'Fullscreen'}</span>
          </button>
        </div>
      </div>
      {media.description && (
        <p className="mt-3 text-sm leading-relaxed text-[#b0aab8]">{media.description}</p>
      )}
    </ModalShell>
  );
};

interface CommentsModalProps {
  open: boolean;
  onClose: () => void;
  movieTitle: string;
  defaultAuthor?: string;
  comments: CommentItem[];
  topFanKeys?: string[];
  onPostComment: (author: string, text: string) => Promise<void> | void;
  onLikeComment?: (commentId?: string, index?: number) => void;
}

export const CommentsModal: React.FC<CommentsModalProps> = ({
  open,
  onClose,
  movieTitle,
  defaultAuthor = '',
  comments,
  topFanKeys = [],
  onPostComment,
  onLikeComment,
}) => {
  const [authorName, setAuthorName] = useState(defaultAuthor);
  const [text, setText] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (open && defaultAuthor && !authorName) {
      setAuthorName(defaultAuthor);
    }
  }, [open, defaultAuthor, authorName]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = text.trim();
    const cleanAuthor = authorName.trim() || defaultAuthor || 'Guest';
    if (!trimmed || submitting) return;
    setSubmitting(true);
    try {
      await onPostComment(cleanAuthor, trimmed);
      setText('');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <ModalShell open={open} onClose={onClose} title={movieTitle ? `Comments: ${movieTitle}` : 'Comments'}>
      <div className="mb-3 max-h-[260px] space-y-2 overflow-y-auto pr-1">
        {comments.length === 0 ? (
          <div className="flex items-center gap-2 py-3 text-sm text-[#b0aab8]">
            <MessageSquare className="h-4 w-4 text-[#d4af37]" />
            <span>No comments yet. Be the first to comment!</span>
          </div>
        ) : (
          comments.map((c, idx) => {
            const isTopFan = Boolean(c.userKey && topFanKeys.includes(c.userKey));
            const formattedTime = c.time
              ? new Date(c.time).toLocaleString([], {
                  month: 'short',
                  day: 'numeric',
                  hour: '2-digit',
                  minute: '2-digit',
                })
              : '';
            return (
              <div
                key={c.id || `${c.time}-${idx}`}
                className="rounded-lg border border-[#6a0dad]/35 bg-[#08070d] p-2.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-bold text-[#d4af37]">
                    <span>{c.author}</span>
                    {isTopFan && (
                      <span className="inline-flex items-center gap-0.5 rounded bg-gradient-to-r from-[#f59e0b] to-[#fde68a] px-1.5 py-0.5 text-[9px] font-black uppercase text-black">
                        <Trophy className="h-2.5 w-2.5" />
                        TOP FAN
                      </span>
                    )}
                    {formattedTime && (
                      <span className="font-normal text-white/55">· {formattedTime}</span>
                    )}
                  </div>
                  {onLikeComment && (
                    <button
                      type="button"
                      onClick={() => onLikeComment(c.id, idx)}
                      aria-label="Like comment"
                      className="inline-flex min-h-[28px] items-center gap-1 rounded border border-white/15 bg-white/5 px-2 py-0.5 text-[11px] font-bold text-white/85 hover:border-[#d4af37] hover:text-[#f0cf65]"
                    >
                      <ThumbsUp className="h-3 w-3" />
                      <span className="tabular-nums">{c.likesCount || 0}</span>
                    </button>
                  )}
                </div>
                <div className="mt-1 text-sm text-white">{c.text}</div>
              </div>
            );
          })
        )}
      </div>
      <form onSubmit={handleSubmit} className="space-y-2.5">
        <div>
          <label className="mb-1 block text-xs font-bold text-[#f0cf65]">Your Name</label>
          <input
            type="text"
            value={authorName}
            onChange={(e) => setAuthorName(e.target.value)}
            placeholder="Enter your name"
            maxLength={60}
            className="min-h-[42px] w-full rounded-lg border border-[#6a0dad]/60 bg-[#08070c] px-3 py-2 text-sm text-white placeholder-white/40 focus:border-[#d4af37] focus:outline-none"
          />
        </div>
        <div>
          <label className="mb-1 block text-xs font-bold text-[#f0cf65]">Comment</label>
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Write your comment..."
            required
            className="min-h-[76px] w-full resize-y rounded-lg border border-[#6a0dad]/60 bg-[#08070c] px-3 py-2.5 text-sm text-white placeholder-white/40 focus:border-[#d4af37] focus:outline-none"
          />
        </div>
        <button
          type="submit"
          disabled={submitting}
          className="flex min-h-[44px] w-full items-center justify-center rounded-lg bg-gradient-to-br from-[#d4af37] to-[#b58d1e] px-4 py-2 text-sm font-extrabold text-black disabled:opacity-60"
        >
          {submitting ? 'Saving...' : 'Post Comment'}
        </button>
      </form>
    </ModalShell>
  );
};

interface NotificationsModalProps {
  open: boolean;
  notifications: AppNotification[];
  onClose: () => void;
  onSelectMovie?: (movieId: string) => void;
  onOpenRequests?: () => void;
}

export const NotificationsModal: React.FC<NotificationsModalProps> = ({
  open,
  notifications,
  onClose,
  onSelectMovie,
  onOpenRequests,
}) => {
  return (
    <ModalShell open={open} onClose={onClose} title="Notifications" maxWidthClass="max-w-[520px]">
      {notifications.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-2 py-8 text-center text-white/75">
          <Bell className="h-8 w-8 text-[#d4af37]" />
          <p className="text-sm font-semibold">No new alerts right now.</p>
          <p className="text-xs text-white/60">
            New movies, added requests, and updates will appear here.
          </p>
        </div>
      ) : (
        <div className="max-h-[60vh] space-y-2.5 overflow-y-auto pr-1">
          {notifications.map((n) => (
            <button
              key={n.id}
              type="button"
              onClick={() => {
                if (n.movieId && onSelectMovie) {
                  onClose();
                  onSelectMovie(n.movieId);
                } else if (n.requestId && onOpenRequests) {
                  onClose();
                  onOpenRequests();
                }
              }}
              className="flex w-full items-start gap-3 rounded-xl border border-[#6a0dad]/50 bg-[#0b0912] p-3 text-left transition-colors hover:border-[#d4af37]"
            >
              <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#6a0dad]/50 text-[#f0cf65]">
                <Bell className="h-4 w-4" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-xs font-extrabold text-[#f0cf65]">{n.title}</div>
                <div className="mt-0.5 text-xs font-semibold text-white">{n.message}</div>
                <div className="mt-1 text-[10px] text-white/55">
                  {new Date(n.createdAt).toLocaleString([], {
                    month: 'short',
                    day: 'numeric',
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </div>
              </div>
            </button>
          ))}
        </div>
      )}
    </ModalShell>
  );
};

interface InfoModalProps {
  type: InfoModalType | null;
  settings?: AppSettings;
  onNotify?: (msg: string) => void;
  onClose: () => void;
}

export const InfoModal: React.FC<InfoModalProps> = ({ type, settings, onNotify, onClose }) => {
  const content: Record<InfoModalType, { title: string; body: string }> = {
    about: {
      title: 'About Us',
      body: 'VJ EMMA - TRUE LIGHT PRODUCTION brings the world home in Luo. We deliver translated movies, Christian films, series, and professional media services including Photography, Videography, Documentary, Secretary, and Computer Training.',
    },
    contacts: {
      title: 'Contacts',
      body: `Reach VJ EMMA - TRUE LIGHT PRODUCTION (T.L.S.P) for subscriptions, media production, and training inquiries on ${SUPPORT_PHONE}, YouTube, Facebook, or TikTok, or visit vjemma.site.`,
    },
    terms: {
      title: 'Terms of Service',
      body: 'All content streamed on VJ EMMA - TRUE LIGHT PRODUCTION is for personal viewing only. An active Weekly, Monthly, or VIP subscription is required prior to playback.',
    },
    privacy: {
      title: 'Privacy Policy',
      body: 'We value your privacy. Your phone number and email are used strictly for account access, subscription verification, and payment approval confirmation.',
    },
  };

  const active = type ? content[type] : null;
  const socialPlatforms = getSocialPlatformItems(settings);
  const extraSocials = (settings?.socialLinks || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  return (
    <ModalShell open={Boolean(active)} onClose={onClose} title={active?.title || 'Info'}>
      <p className="text-sm leading-relaxed text-[#e5e2ec]">{active?.body}</p>
      {type === 'contacts' && (
        <div className="mt-4 border-t border-white/10 pt-4">
          <div className="mb-2.5 text-xs font-bold uppercase tracking-wider text-[#f0cf65]">
            Official Channels
          </div>
          <div className="flex flex-wrap gap-2">
            {socialPlatforms.map((p) =>
              p.href ? (
                <a
                  key={p.key}
                  href={p.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={`inline-flex min-h-[40px] items-center rounded-lg border px-3.5 py-2 text-xs font-bold transition-colors ${p.badgeClass}`}
                >
                  {p.name}
                </a>
              ) : (
                <button
                  key={p.key}
                  type="button"
                  onClick={() =>
                    onNotify?.(`${p.name} link not set yet. Admin can add it in Settings.`)
                  }
                  className={`inline-flex min-h-[40px] items-center rounded-lg border px-3.5 py-2 text-xs font-bold opacity-75 transition-opacity hover:opacity-100 ${p.badgeClass}`}
                >
                  {p.name}
                </button>
              )
            )}
            {extraSocials.map((link, idx) => (
              <a
                key={`${link}-${idx}`}
                href={normalizeSocialUrl(link)}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-[40px] items-center rounded-lg border border-[#d4af37]/50 bg-[#140e22] px-3 py-2 text-xs font-bold text-[#d4af37] hover:text-white"
              >
                Link {idx + 1}
              </a>
            ))}
          </div>
        </div>
      )}
    </ModalShell>
  );
};

export interface ShareTargetItem {
  id: string;
  title: string;
  appName: string;
  url: string;
  text: string;
  poster?: string;
  description?: string;
}

interface ShareModalProps {
  target: ShareTargetItem | null;
  onClose: () => void;
  onNotify: (msg: string) => void;
}

export const ShareModal: React.FC<ShareModalProps> = ({ target, onClose, onNotify }) => {
  const [copied, setCopied] = useState(false);
  const [posterFile, setPosterFile] = useState<File | null>(null);
  const [posterObjectUrl, setPosterObjectUrl] = useState<string | null>(null);
  const [isPreparingPoster, setIsPreparingPoster] = useState(false);
  const resolvedPoster = useResolvedMedia(target?.poster);

  useEffect(() => {
    setCopied(false);
    setPosterFile(null);
    setPosterObjectUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
    if (!target?.id || !target?.poster) {
      setIsPreparingPoster(false);
      return;
    }
    let cancelled = false;
    setIsPreparingPoster(true);
    const safeName = `${target.title.replace(/[^a-z0-9]+/gi, '_').replace(/^_+|_+$/g, '').slice(0, 40) || 'movie'}_poster.jpg`;

    const buildCanvasPosterFile = (imgSrc: string): Promise<File | null> =>
      new Promise((resolve) => {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        const timer = window.setTimeout(() => resolve(null), 6000);
        img.onload = () => {
          window.clearTimeout(timer);
          try {
            const natW = img.naturalWidth || img.width || 480;
            const natH = img.naturalHeight || img.height || 720;
            const scale = natW < 600 ? 640 / natW : Math.min(1, 900 / natW);
            const canvas = document.createElement('canvas');
            canvas.width = Math.max(1, Math.round(natW * scale));
            canvas.height = Math.max(1, Math.round(natH * scale));
            const ctx = canvas.getContext('2d');
            if (!ctx) {
              resolve(null);
              return;
            }
            ctx.fillStyle = '#050507';
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            ctx.imageSmoothingEnabled = true;
            ctx.imageSmoothingQuality = 'high';
            ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
            canvas.toBlob(
              (blob) => {
                if (!blob || blob.size === 0) {
                  resolve(null);
                  return;
                }
                resolve(new File([blob], safeName, { type: 'image/jpeg' }));
              },
              'image/jpeg',
              0.9
            );
          } catch {
            resolve(null);
          }
        };
        img.onerror = () => {
          window.clearTimeout(timer);
          resolve(null);
        };
        img.src = imgSrc;
      });

    const loadPosterFile = async () => {
      try {
        const posterApiUrl = `/share-poster/${encodeURIComponent(target.id)}.jpg?mode=poster`;
        const res = await fetch(posterApiUrl);
        const contentType = (res.headers.get('content-type') || '').toLowerCase();
        if (res.ok && contentType.startsWith('image/')) {
          const blob = await res.blob();
          if (blob && blob.size > 0) {
            return new File([blob], safeName, {
              type: contentType.includes('jpeg') ? 'image/jpeg' : blob.type || 'image/jpeg',
            });
          }
        }
      } catch {
        // Fallback to direct client-side canvas JPEG conversion below
      }
      if (resolvedPoster) {
        return await buildCanvasPosterFile(resolvedPoster);
      }
      return null;
    };

    loadPosterFile()
      .then((file) => {
        if (cancelled) return;
        if (file) {
          setPosterFile(file);
          setPosterObjectUrl(URL.createObjectURL(file));
        }
        setIsPreparingPoster(false);
      })
      .catch(() => {
        if (!cancelled) setIsPreparingPoster(false);
      });

    return () => {
      cancelled = true;
    };
  }, [target?.id, target?.url, target?.poster, target?.title, resolvedPoster]);

  useEffect(() => {
    return () => {
      if (posterObjectUrl) URL.revokeObjectURL(posterObjectUrl);
    };
  }, [posterObjectUrl]);

  if (!target) return null;

  const contactNote =
    'For VIP access, more movies & inquiries, WhatsApp or Call us on 0776043203 / 0779818746.';
  const fullMessage = `${target.text}\n\n${contactNote}\n\n${target.url}`;
  const socialQuote = `${target.text} ${contactNote}`;
  const encodedFull = encodeURIComponent(fullMessage);
  const encodedUrl = encodeURIComponent(target.url);
  const encodedTitle = encodeURIComponent(`Watch "${target.title}" on ${target.appName}`);
  const encodedText = encodeURIComponent(socialQuote);
  const supportsNativeShare =
    typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  const handleSavePoster = () => {
    if (!posterFile || !posterObjectUrl) {
      if (resolvedPoster) {
        const a = document.createElement('a');
        a.href = resolvedPoster;
        a.download = `${target.title.replace(/[^a-z0-9]+/gi, '_').replace(/^_+|_+$/g, '').slice(0, 40) || 'movie'}_poster.jpg`;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        document.body.appendChild(a);
        a.click();
        a.remove();
        onNotify('Opening poster image to save.');
      } else {
        onNotify('Poster image is still loading. Please try again in a moment.');
      }
      return;
    }
    const a = document.createElement('a');
    a.href = posterObjectUrl;
    a.download = posterFile.name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      navigator.clipboard.writeText(fullMessage).catch(() => {});
    }
    onNotify('Poster saved and share message copied!');
  };

  const handleNativeShare = async () => {
    if (!supportsNativeShare) {
      handleCopyLink();
      return;
    }
    if (posterFile && typeof navigator.canShare === 'function') {
      const payloads: ShareData[] = [
        { files: [posterFile], text: fullMessage },
        { title: target.title, text: fullMessage, files: [posterFile] },
        { files: [posterFile] },
      ];
      for (const payload of payloads) {
        if (!navigator.canShare(payload)) continue;
        try {
          await navigator.share(payload);
          if (!payload.text && typeof navigator.clipboard !== 'undefined') {
            navigator.clipboard.writeText(fullMessage).catch(() => {});
            onNotify('Poster shared! Message copied to paste as caption.');
          }
          onClose();
          return;
        } catch (err) {
          if (err instanceof Error && err.name === 'AbortError') return;
        }
      }
    }
    try {
      await navigator.share({
        title: target.title,
        text: socialQuote,
        url: target.url,
      });
      onClose();
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') return;
      handleCopyLink();
    }
  };

  const handleCopyLink = () => {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      navigator.clipboard
        .writeText(fullMessage)
        .then(() => {
          setCopied(true);
          onNotify('Link copied! You can paste and share anywhere.');
          window.setTimeout(() => setCopied(false), 2200);
        })
        .catch(() => onNotify('Could not copy link automatically.'));
    } else {
      onNotify(fullMessage);
    }
  };

  const shareOptions = [
    {
      key: 'whatsapp-app',
      label: 'WhatsApp Business / App',
      href: `whatsapp://send?text=${encodedFull}`,
      className: 'border-emerald-400/70 bg-emerald-950/60 text-emerald-200 hover:bg-emerald-900/70',
      icon: <MessageCircle className="h-4 w-4 shrink-0" />,
      sameTab: true,
    },
    {
      key: 'whatsapp-web',
      label: 'WhatsApp Web',
      href: `https://api.whatsapp.com/send?text=${encodedFull}`,
      className: 'border-green-400/60 bg-green-950/50 text-green-200 hover:bg-green-900/60',
      icon: <MessageCircle className="h-4 w-4 shrink-0" />,
      sameTab: false,
    },
    {
      key: 'facebook',
      label: 'Facebook',
      href: `https://www.facebook.com/sharer/sharer.php?u=${encodedUrl}&quote=${encodedText}`,
      className: 'border-blue-400/60 bg-blue-950/50 text-blue-200 hover:bg-blue-900/60',
      icon: <Share2 className="h-4 w-4 shrink-0" />,
      sameTab: false,
    },
    {
      key: 'telegram',
      label: 'Telegram',
      href: `https://t.me/share/url?url=${encodedUrl}&text=${encodedText}`,
      className: 'border-sky-400/60 bg-sky-950/50 text-sky-200 hover:bg-sky-900/60',
      icon: <Send className="h-4 w-4 shrink-0" />,
      sameTab: false,
    },
    {
      key: 'x',
      label: 'X / Twitter',
      href: `https://twitter.com/intent/tweet?text=${encodedText}&url=${encodedUrl}`,
      className: 'border-white/30 bg-white/10 text-white hover:bg-white/20',
      icon: <ExternalLink className="h-4 w-4 shrink-0" />,
      sameTab: false,
    },
    {
      key: 'email',
      label: 'Email',
      href: `mailto:?subject=${encodedTitle}&body=${encodedFull}`,
      className: 'border-amber-400/60 bg-amber-950/50 text-amber-200 hover:bg-amber-900/60',
      icon: <Mail className="h-4 w-4 shrink-0" />,
      sameTab: true,
    },
    {
      key: 'sms',
      label: 'SMS / Messages',
      href: `sms:?body=${encodedFull}`,
      className: 'border-purple-400/60 bg-purple-950/50 text-purple-200 hover:bg-purple-900/60',
      icon: <MessageSquare className="h-4 w-4 shrink-0" />,
      sameTab: true,
    },
  ];

  return (
    <ModalShell
      open={Boolean(target)}
      onClose={onClose}
      title={`Share: ${target.title}`}
      maxWidthClass="max-w-[480px]"
    >
      <div className="space-y-4">
        <div className="flex items-start gap-3 rounded-xl border border-[#6a0dad]/60 bg-[#0b0814] p-3 text-xs text-white/85">
          {resolvedPoster && (
            <img
              src={resolvedPoster}
              alt={target.title}
              className="h-20 w-14 shrink-0 rounded-lg border border-[#d4af37]/60 object-cover"
            />
          )}
          <div className="min-w-0 flex-1">
            <div className="font-bold text-[#f0cf65]">{target.title}</div>
            {target.description && (
              <div className="mt-0.5 line-clamp-2 text-[11px] text-white/75">{target.description}</div>
            )}
            <div className="mt-1.5 whitespace-pre-line break-words text-[11px] leading-relaxed text-white/70">
              {fullMessage}
            </div>
          </div>
        </div>

        {supportsNativeShare && (
          <div className="space-y-1.5">
            <button
              type="button"
              disabled={isPreparingPoster}
              onClick={handleNativeShare}
              className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#d4af37] to-[#f0cf65] px-4 py-2.5 text-xs font-black uppercase tracking-wide text-black shadow-lg transition-transform active:scale-[0.98] disabled:cursor-wait disabled:opacity-75"
            >
              {isPreparingPoster ? (
                <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
              ) : (
                <Share2 className="h-4 w-4 shrink-0" />
              )}
              <span>
                {isPreparingPoster
                  ? 'Preparing Poster Image...'
                  : posterFile
                    ? 'Share With Poster Image (WhatsApp Business & More)'
                    : 'Share via Phone Apps (WhatsApp Business & More)'}
              </span>
            </button>
            <p className="text-center text-[10px] text-white/60">
              {posterFile
                ? 'Gold button attaches the poster photo directly. Buttons below share a link with poster preview.'
                : 'Links below display a poster preview card automatically when sent.'}
            </p>
          </div>
        )}

        <div className="grid grid-cols-2 gap-2.5">
          {shareOptions.map((opt) => (
            <a
              key={opt.key}
              href={opt.href}
              target={opt.sameTab ? undefined : '_blank'}
              rel={opt.sameTab ? undefined : 'noopener noreferrer'}
              onClick={() => {
                if (!opt.sameTab) {
                  window.setTimeout(onClose, 150);
                }
              }}
              className={`flex min-h-[46px] items-center justify-center gap-2 rounded-xl border px-3 py-2 text-center text-xs font-extrabold transition-colors ${opt.className}`}
            >
              {opt.icon}
              <span>{opt.label}</span>
            </a>
          ))}

          <button
            type="button"
            onClick={handleCopyLink}
            className="flex min-h-[46px] items-center justify-center gap-2 rounded-xl border border-[#d4af37]/70 bg-[#1a1326] px-3 py-2 text-xs font-extrabold text-[#f0cf65] hover:bg-[#261b38]"
          >
            {copied ? <Check className="h-4 w-4 shrink-0" /> : <Copy className="h-4 w-4 shrink-0" />}
            <span>{copied ? 'Copied!' : 'Copy Link'}</span>
          </button>

          <button
            type="button"
            onClick={handleSavePoster}
            disabled={isPreparingPoster}
            className="col-span-2 flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-[#d4af37]/50 bg-[#120d1d] px-3 py-2 text-xs font-extrabold text-[#f0cf65] hover:bg-[#1f1630] disabled:opacity-60"
          >
            <Download className="h-4 w-4 shrink-0" />
            <span>{isPreparingPoster ? 'Preparing Poster...' : 'Save Poster Image & Copy Message'}</span>
          </button>
        </div>
      </div>
    </ModalShell>
  );
};

