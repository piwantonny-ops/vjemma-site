import React, { useEffect, useRef, useState } from 'react';
import Plyr from 'plyr';
import 'plyr/dist/plyr.css';
import Hls from 'hls.js';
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
} from 'lucide-react';
import { checkAdminServerStatus, requestPresignedDownloadUrl } from '../apiClient';
import {
  getSocialPlatformItems,
  isVipLabel,
  normalizeSocialUrl,
  parseMovieGenres,
  triggerDirectFileDownload,
  triggerUrlDownloadOnly,
  useResolvedMedia,
  WHATSAPP_ADMIN_PHONE,
  WHATSAPP_DISPLAY_PHONE,
} from '../storage';
import type {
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

function openWhatsappTab(whatsappHref: string): void {
  const link = document.createElement('a');
  link.href = whatsappHref;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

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
  onClose: () => void;
  onSelectPlan: (plan: PendingPlan) => void;
}

export const PlansModal: React.FC<PlansModalProps> = ({
  open,
  plans,
  onClose,
  onSelectPlan,
}) => {
  return (
    <ModalShell
      open={open}
      onClose={onClose}
      title="Choose Subscription Plan"
      maxWidthClass="max-w-[760px]"
    >
      <p className="mb-4 text-sm text-white/85">
        One subscription unlocks the <span className="font-bold text-[#f0cf65]">WHOLE site</span> (all movies, series &amp; Live TV). Pay with{' '}
        <span className="font-bold text-[#ffcc00]">MTN MoMo Pay</span> (Merchant Code{' '}
        <span className="font-bold text-white">68724749</span> · VJ EMMA) or{' '}
        <span className="font-bold text-emerald-300">Pesapal</span> (Card / Visa / Mastercard / Airtel Money · instant auto-unlock).
      </p>
      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-3">
        {plans.map((planItem, idx) => {
          const isFeatured = idx === plans.length - 1 && plans.length > 1;
          return (
            <div
              key={planItem.id}
              className={`flex flex-col gap-2.5 rounded-xl border-2 p-4 ${
                isFeatured
                  ? 'border-[#d4af37] bg-gradient-to-b from-[#6a0dad]/40 to-[#110e1a]'
                  : 'border-[#6a0dad] bg-[#0b0912]'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="font-display text-base font-bold text-[#f0cf65]">
                  {planItem.name}
                </div>
                {isFeatured && <Crown className="h-4 w-4 text-[#d4af37]" />}
              </div>
              <div className="text-2xl font-black text-white tabular-nums">
                UGX {Number(planItem.price).toLocaleString()}
              </div>
              <p className="text-xs leading-relaxed text-white/80">
                {planItem.days} {planItem.days === 1 ? 'Day' : 'Days'} full access to whole site.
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
                className="mt-auto min-h-[44px] w-full rounded-lg bg-gradient-to-r from-[#d4af37] to-[#f0cf65] px-3 py-2 text-xs font-black uppercase tracking-wide text-black transition-transform active:scale-[0.98]"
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

const MOMO_MERCHANT_CODE = '68724749';
const MOMO_BUSINESS_NAME = 'VJ EMMA';
const MOMO_USSD_HREF = 'tel:*165*3%23';

interface WhatsappCheckoutModalProps {
  open: boolean;
  onClose: () => void;
  plan: PendingPlan | null;
  currentUser: SessionUser | null;
  initialMethod?: 'momo' | 'pesapal';
  onManualWhatsappPayment: (
    phone: string,
    email?: string,
    method?: string,
    name?: string
  ) => Promise<{ ok: boolean; approveUrl?: string; rejectUrl?: string; error?: string }>;
  onPesapalPayment?: (
    phone: string,
    email?: string,
    name?: string
  ) => Promise<{ ok: boolean; error?: string }>;
  onNotify: (msg: string) => void;
}

export const WhatsappCheckoutModal: React.FC<WhatsappCheckoutModalProps> = ({
  open,
  onClose,
  plan,
  currentUser,
  initialMethod = 'momo',
  onManualWhatsappPayment,
  onPesapalPayment,
  onNotify,
}) => {
  const [selectedMethod, setSelectedMethod] = useState<'momo' | 'pesapal'>(initialMethod);
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [customerName, setCustomerName] = useState('');
  const [copiedCode, setCopiedCode] = useState(false);
  const [manualSubmitted, setManualSubmitted] = useState(false);
  const [manualSubmitting, setManualSubmitting] = useState(false);
  const [pesapalSubmitting, setPesapalSubmitting] = useState(false);
  const [whatsappHref, setWhatsappHref] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setSelectedMethod(initialMethod);
      setPhone(currentUser?.phone || '');
      setEmail(currentUser?.email || '');
      setCustomerName(currentUser?.name || '');
      setCopiedCode(false);
      setManualSubmitted(false);
      setManualSubmitting(false);
      setPesapalSubmitting(false);
      setWhatsappHref('');
      setErrorMsg(null);
    }
  }, [open, currentUser, initialMethod]);

  const handleCopyCode = () => {
    if (navigator.clipboard) {
      navigator.clipboard
        .writeText(MOMO_MERCHANT_CODE)
        .then(() => {
          setCopiedCode(true);
          onNotify('Merchant Code 68724749 copied!');
          window.setTimeout(() => setCopiedCode(false), 2000);
        })
        .catch(() => undefined);
    }
  };

  const handlePaidSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!plan) return;
    const cleanPhone = phone.trim();
    const digitsCount = cleanPhone.replace(/\D+/g, '').length;
    if (!cleanPhone || digitsCount < 9) {
      const msg = 'Enter your valid phone number (e.g. 0776XXXXXX).';
      setErrorMsg(msg);
      onNotify(msg);
      return;
    }

    setManualSubmitting(true);
    setErrorMsg(null);
    setManualSubmitted(false);
    try {
      const res = await onManualWhatsappPayment(
        cleanPhone,
        email.trim() || currentUser?.email || '',
        'momo_pay',
        customerName.trim() || undefined
      );
      if (res.ok) {
        const approveLink = res.approveUrl || `${window.location.origin}/admin`;
        const rejectLink = res.rejectUrl || `${window.location.origin}/admin`;
        const msgLines = [
          'NEW PAYMENT - VJ EMMA',
          `Plan: ${plan.planName}`,
          `Amount: UGX ${Number(plan.amount).toLocaleString()}`,
          `Phone: ${cleanPhone}`,
          `Approve link: ${approveLink}`,
          `Reject link: ${rejectLink}`,
        ].join('\n');
        const waUrl = `https://wa.me/${WHATSAPP_ADMIN_PHONE}?text=${encodeURIComponent(msgLines)}`;
        setWhatsappHref(waUrl);
        setManualSubmitted(true);
        openWhatsappTab(waUrl);
      } else {
        setManualSubmitted(false);
        setErrorMsg(res.error || 'Could not save payment request.');
      }
    } finally {
      setManualSubmitting(false);
    }
  };

  const handlePesapalSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!plan) return;
    const cleanPhone = phone.trim();
    const digitsCount = cleanPhone.replace(/\D+/g, '').length;
    if (!cleanPhone || digitsCount < 9) {
      const msg = 'Enter your valid phone number (e.g. 0750XXXXXX / 0776XXXXXX).';
      setErrorMsg(msg);
      onNotify(msg);
      return;
    }
    if (!onPesapalPayment) {
      setErrorMsg('Pesapal checkout is unavailable right now.');
      return;
    }

    setPesapalSubmitting(true);
    setErrorMsg(null);
    try {
      const res = await onPesapalPayment(
        cleanPhone,
        email.trim() || currentUser?.email || '',
        customerName.trim() || undefined
      );
      if (!res.ok) {
        setErrorMsg(res.error || 'Could not start Pesapal payment.');
      }
    } finally {
      setPesapalSubmitting(false);
    }
  };

  return (
    <ModalShell
      open={open}
      onClose={onClose}
      title={selectedMethod === 'pesapal' ? 'Pay with Pesapal (Auto Unlock)' : 'Pay with MTN MoMo Pay'}
      maxWidthClass="max-w-[540px]"
    >
      {/* TWO CLEAR PAYMENT METHOD BUTTONS: MoMo 1st, Pesapal 2nd */}
      <div className="mb-4 grid grid-cols-1 gap-2 sm:grid-cols-2">
        <button
          type="button"
          onClick={() => {
            setSelectedMethod('momo');
            setErrorMsg(null);
          }}
          className={`flex min-h-[48px] items-center justify-center gap-2 rounded-xl border-2 px-3 py-2 text-xs font-black uppercase tracking-wide transition-all ${
            selectedMethod === 'momo'
              ? 'border-[#ffcc00] bg-[#ffcc00] text-black shadow-lg'
              : 'border-[#ffcc00]/45 bg-[#191408] text-[#ffcc00] hover:border-[#ffcc00]'
          }`}
        >
          <Phone className="h-4 w-4 shrink-0" />
          <span>PAY WITH MTN MoMo</span>
        </button>

        <button
          type="button"
          onClick={() => {
            setSelectedMethod('pesapal');
            setErrorMsg(null);
          }}
          className={`flex min-h-[48px] items-center justify-center gap-2 rounded-xl border-2 px-3 py-2 text-center text-[11px] font-black uppercase leading-tight tracking-wide transition-all ${
            selectedMethod === 'pesapal'
              ? 'border-emerald-400 bg-emerald-500 text-black shadow-lg'
              : 'border-emerald-500/45 bg-[#091c15] text-emerald-300 hover:border-emerald-400'
          }`}
        >
          <CreditCard className="h-4 w-4 shrink-0" />
          <span>PAY WITH PESAPAL (Card / Visa / Mastercard / Airtel Money)</span>
        </button>
      </div>

      {plan && selectedMethod === 'momo' && (
        <div className="mb-3.5 rounded-xl border-2 border-[#ffcc00]/70 bg-gradient-to-br from-[#1d1404] via-[#140e21] to-[#0b0912] p-4">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-extrabold uppercase tracking-wider text-[#ffcc00]">
              MTN MoMo Pay · Full Site Access
            </span>
            <span className="rounded bg-[#6a0dad]/70 px-2 py-0.5 text-[11px] font-bold text-[#f0cf65]">
              {plan.planName} ({plan.days} {plan.days === 1 ? 'Day' : 'Days'})
            </span>
          </div>

          <div className="mt-3 space-y-1.5 text-sm">
            <div className="flex items-center justify-between gap-2">
              <span className="text-white/75">Merchant Code:</span>
              <span className="flex items-center gap-2 font-black text-lg tracking-wider text-[#ffcc00] tabular-nums">
                {MOMO_MERCHANT_CODE}
                <button
                  type="button"
                  onClick={handleCopyCode}
                  aria-label="Copy Merchant Code"
                  className="inline-flex items-center gap-1 rounded border border-[#ffcc00]/50 bg-black/40 px-2 py-0.5 text-[11px] font-bold text-[#ffcc00] hover:bg-black/70"
                >
                  {copiedCode ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                  <span>{copiedCode ? 'Copied' : 'Copy'}</span>
                </button>
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-white/75">Business Name:</span>
              <span className="font-extrabold text-white">{MOMO_BUSINESS_NAME}</span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-white/75">Amount:</span>
              <span className="font-black text-lg text-[#f0cf65] tabular-nums">
                UGX {Number(plan.amount).toLocaleString()}
              </span>
            </div>
          </div>

          <a
            href={MOMO_USSD_HREF}
            className="mt-3.5 flex min-h-[46px] w-full items-center justify-center gap-2 rounded-lg bg-[#ffcc00] px-4 py-2.5 text-sm font-black uppercase tracking-wide text-black shadow-lg transition-transform active:scale-[0.98]"
          >
            <Phone className="h-4 w-4" />
            <span>Pay Now (*165*3#)</span>
          </a>
        </div>
      )}

      {plan && selectedMethod === 'pesapal' && (
        <div className="mb-3.5 rounded-xl border-2 border-emerald-500/70 bg-gradient-to-br from-[#071f17] via-[#100d1f] to-[#0b0912] p-4">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-extrabold uppercase tracking-wider text-emerald-300">
              Pesapal · Instant 24/7 Auto-Unlock
            </span>
            <span className="rounded bg-emerald-600/35 px-2 py-0.5 text-[11px] font-bold text-emerald-200">
              {plan.planName} ({plan.days} {plan.days === 1 ? 'Day' : 'Days'})
            </span>
          </div>
          <div className="mt-2.5 flex items-center justify-between gap-2 text-sm">
            <span className="text-white/75">Total to Pay:</span>
            <span className="font-black text-xl text-emerald-300 tabular-nums">
              UGX {Number(plan.amount).toLocaleString()}
            </span>
          </div>
          <p className="mt-2 text-xs leading-relaxed text-emerald-100/85">
            Supports Visa, Mastercard, Airtel Money, and Mobile Money. Your account unlocks automatically as soon as payment completes — 24/7 even at night.
          </p>
        </div>
      )}

      {errorMsg && (
        <div className="mb-3 rounded-lg border border-rose-500/60 bg-rose-950/60 px-3 py-2 text-xs font-semibold text-rose-200">
          {errorMsg}
        </div>
      )}

      {selectedMethod === 'momo' ? (
        <form onSubmit={handlePaidSubmit} className="space-y-3">
          <div>
            <label className="mb-1.5 block text-xs font-bold text-[#f0cf65]">
              Your Phone Number
            </label>
            <input
              type="tel"
              value={phone}
              onChange={(e) => {
                setPhone(e.target.value);
                setManualSubmitted(false);
              }}
              placeholder="0776XXXXXX"
              required
              className="w-full min-h-[46px] rounded-lg border border-[#6a0dad]/60 bg-[#08070c] px-3 py-2.5 text-base font-semibold text-white placeholder-white/40 focus:border-[#ffcc00] focus:outline-none"
            />
          </div>

          {!manualSubmitted ? (
            <button
              type="submit"
              disabled={manualSubmitting}
              className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-lg border border-emerald-400/70 bg-emerald-600 px-4 py-2.5 text-sm font-black uppercase tracking-wide text-white shadow transition-transform active:scale-[0.98] disabled:opacity-65"
            >
              {manualSubmitting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>Sending...</span>
                </>
              ) : (
                <>
                  <CheckCircle2 className="h-4 w-4" />
                  <span>I Have Paid</span>
                </>
              )}
            </button>
          ) : (
            <div className="space-y-2.5 pt-1">
              <div className="rounded-lg border border-emerald-500/40 bg-emerald-950/50 p-3 text-xs font-semibold leading-relaxed text-emerald-200">
                WhatsApp opened! Tap <span className="font-extrabold text-white">Send</span> to notify Admin (+{WHATSAPP_ADMIN_PHONE}). Your access across the whole site unlocks immediately once Admin taps Approve.
              </div>
              {whatsappHref && (
                <a
                  href={whatsappHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-extrabold text-white"
                >
                  <MessageCircle className="h-4 w-4" />
                  <span>Open WhatsApp ({WHATSAPP_DISPLAY_PHONE})</span>
                </a>
              )}
            </div>
          )}
        </form>
      ) : (
        <form onSubmit={handlePesapalSubmit} className="space-y-3">
          <div>
            <label className="mb-1.5 block text-xs font-bold text-emerald-300">
              Your Phone Number (Required)
            </label>
            <input
              type="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="0750XXXXXX or 0776XXXXXX"
              required
              className="w-full min-h-[46px] rounded-lg border border-emerald-500/60 bg-[#08070c] px-3 py-2.5 text-base font-semibold text-white placeholder-white/40 focus:border-emerald-400 focus:outline-none"
            />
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
                className="w-full min-h-[44px] rounded-lg border border-[#6a0dad]/60 bg-[#08070c] px-3 py-2 text-sm text-white placeholder-white/40 focus:border-emerald-400 focus:outline-none"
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
                className="w-full min-h-[44px] rounded-lg border border-[#6a0dad]/60 bg-[#08070c] px-3 py-2 text-sm text-white placeholder-white/40 focus:border-emerald-400 focus:outline-none"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={pesapalSubmitting}
            className="flex min-h-[50px] w-full items-center justify-center gap-2 rounded-lg bg-gradient-to-r from-emerald-500 to-emerald-400 px-4 py-2.5 text-xs font-black uppercase tracking-wide text-black shadow-lg transition-transform active:scale-[0.98] disabled:opacity-65"
          >
            {pesapalSubmitting ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>Connecting to Pesapal...</span>
              </>
            ) : (
              <>
                <CreditCard className="h-4 w-4 shrink-0" />
                <span>PAY WITH PESAPAL (Card / Visa / Mastercard / Airtel Money)</span>
              </>
            )}
          </button>
        </form>
      )}
    </ModalShell>
  );
};

interface VipPaymentPopupModalProps {
  open: boolean;
  itemTitle?: string;
  plans: PaymentPlan[];
  onClose: () => void;
  onSelectPlanForMomo: (plan: PendingPlan) => void;
  onSelectPlanForPesapal?: (plan: PendingPlan) => void;
}

export const VipPaymentPopupModal: React.FC<VipPaymentPopupModalProps> = ({
  open,
  plans,
  onClose,
  onSelectPlanForMomo,
  onSelectPlanForPesapal,
}) => {
  const [selectedPlanId, setSelectedPlanId] = useState<string>('');

  useEffect(() => {
    if (!open || plans.length === 0) return;
    const vipPlan =
      plans.find((p) => p.name.toLowerCase().includes('vip')) || plans[plans.length - 1] || plans[0];
    setSelectedPlanId(vipPlan.id);
  }, [open, plans]);

  const activePlan =
    plans.find((p) => p.id === selectedPlanId) ||
    plans.find((p) => p.name.toLowerCase().includes('vip')) ||
    plans[0];

  const pendingSelected: PendingPlan | null = activePlan
    ? {
        planName: activePlan.name,
        amount: Number(activePlan.price),
        days: Number(activePlan.days || 1),
      }
    : null;

  return (
    <ModalShell open={open} onClose={onClose} title="Subscription Required" maxWidthClass="max-w-[540px]">
      <div className="space-y-4">
        <div className="flex items-start gap-3 rounded-xl border-2 border-[#d4af37] bg-gradient-to-br from-[#2a0c4a] via-[#170b28] to-[#0b0812] p-4">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-[#d4af37] to-[#f0cf65] text-black shadow">
            <Crown className="h-5 w-5" />
          </div>
          <div>
            <div className="font-display text-sm font-black text-[#f0cf65] sm:text-base">
              Subscribe to unlock the WHOLE site
            </div>
            <p className="mt-1 text-xs font-medium text-white/85">
              One plan gives you unlimited access to all movies, series &amp; Live TV. Pay fast with MTN MoMo Pay (68724749) or Pesapal (auto-unlock 24/7).
            </p>
          </div>
        </div>

        <div>
          <div className="mb-2 text-xs font-extrabold uppercase tracking-wider text-[#f0cf65]">
            Choose Plan
          </div>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
            {plans.map((planItem) => {
              const isSelected = activePlan?.id === planItem.id;
              return (
                <button
                  key={planItem.id}
                  type="button"
                  onClick={() => setSelectedPlanId(planItem.id)}
                  className={`flex flex-col items-start rounded-xl border-2 p-3 text-left transition-all ${
                    isSelected
                      ? 'border-[#d4af37] bg-[#6a0dad]/40 shadow-lg'
                      : 'border-[#6a0dad]/50 bg-[#0b0912] hover:border-[#d4af37]/60'
                  }`}
                >
                  <div className="flex w-full items-center justify-between gap-1">
                    <span className="font-display text-sm font-extrabold text-[#f0cf65]">
                      {planItem.name}
                    </span>
                    {planItem.name.toLowerCase().includes('vip') && (
                      <Crown className="h-3.5 w-3.5 text-[#d4af37]" />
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
              onSelectPlanForMomo(pendingSelected);
            }}
            className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-lg bg-gradient-to-r from-[#d4af37] to-[#f0cf65] px-4 py-2.5 text-sm font-black uppercase tracking-wide text-black shadow transition-transform active:scale-[0.98] disabled:opacity-65"
          >
            <Phone className="h-4 w-4 shrink-0" />
            <span>PAY WITH MTN MoMo</span>
          </button>

          <button
            type="button"
            disabled={!pendingSelected}
            onClick={() => {
              if (!pendingSelected) return;
              onClose();
              if (onSelectPlanForPesapal) {
                onSelectPlanForPesapal(pendingSelected);
              } else {
                onSelectPlanForMomo(pendingSelected);
              }
            }}
            className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-lg border-2 border-emerald-400/80 bg-emerald-600 px-4 py-2.5 text-xs font-black uppercase tracking-wide text-white shadow transition-transform active:scale-[0.98] disabled:opacity-65"
          >
            <CreditCard className="h-4 w-4 shrink-0" />
            <span>PAY WITH PESAPAL (Card / Visa / Mastercard / Airtel Money)</span>
          </button>
        </div>
      </div>
    </ModalShell>
  );
};

interface MovieDetailsModalProps {
  movie: Movie | null;
  season: Season | null;
  episodes: Episode[];
  isSubscribed: boolean;
  isAdmin: boolean;
  likeCount: number;
  isLiked: boolean;
  commentsCount: number;
  onClose: () => void;
  onWatchMovie: (movieId: string) => void;
  onDownloadMovie: (movieId: string) => void;
  onWatchEpisode: (episodeId: string) => void;
  onDownloadEpisode: (episodeId: string) => void;
  onLike: (id: string) => void;
  onShare: (id: string) => void;
  onOpenComments: (id: string) => void;
}

export const MovieDetailsModal: React.FC<MovieDetailsModalProps> = ({
  movie,
  season,
  episodes,
  isSubscribed,
  isAdmin,
  likeCount,
  isLiked,
  commentsCount,
  onClose,
  onWatchMovie,
  onDownloadMovie,
  onWatchEpisode,
  onDownloadEpisode,
  onLike,
  onShare,
  onOpenComments,
}) => {
  const activeItem = movie || season;
  const posterSrc = useResolvedMedia(activeItem?.poster);

  if (!activeItem) return null;

  const isVip = isVipLabel(activeItem.label);
  const isVipLocked = isVip && !isSubscribed && !isAdmin;
  const displayTitle = movie
    ? movie.title
    : `${season!.seriesTitle} — Season ${season!.seasonNumber}`;
  const genres = movie
    ? parseMovieGenres(movie.genres, movie.genre, movie.categories, movie.category)
    : parseMovieGenres(season?.genres, season?.genre, season?.categories, season?.category);
  const year = movie ? movie.year : season?.year;
  const duration = movie ? movie.duration : season?.duration;
  const actors = movie ? movie.actors : season?.actors;
  const description = movie ? movie.description : season?.description;
  const seasonEpisodes = season
    ? episodes
        .filter((ep) => ep.seasonId === season.id)
        .sort((a, b) => Number(a.episodeNumber) - Number(b.episodeNumber))
    : [];

  return (
    <ModalShell
      open={Boolean(activeItem)}
      onClose={onClose}
      title={movie ? 'Movie Details' : 'Series Details'}
      maxWidthClass="max-w-[700px]"
    >
      <div className="flex flex-col gap-4 sm:flex-row">
        <div className="relative aspect-[2/3] w-40 shrink-0 self-center overflow-hidden rounded-xl border-2 border-[#d4af37]/70 bg-[#181228] sm:w-48 sm:self-start">
          {posterSrc ? (
            <img
              src={posterSrc}
              alt={displayTitle}
              referrerPolicy="no-referrer"
              className="h-full w-full object-cover"
            />
          ) : (
            <div className="flex h-full w-full flex-col items-center justify-center gap-2 bg-gradient-to-b from-[#2b0c4e] via-[#150b24] to-[#08060c] p-3 text-center">
              <Film className="h-8 w-8 text-[#d4af37]" />
              <span className="font-display text-xs font-bold text-white">{displayTitle}</span>
            </div>
          )}
          {isVip && (
            <span className="absolute left-2 top-2 inline-flex items-center gap-1 rounded border border-[#f0cf65] bg-gradient-to-r from-[#d4af37] to-[#f0cf65] px-2 py-0.5 text-[10px] font-black uppercase tracking-wider text-black shadow">
              {isVipLocked && <Lock className="h-3 w-3" />}
              <span>VIP</span>
            </span>
          )}
        </div>

        <div className="min-w-0 flex-1 space-y-3">
          <div>
            <h2 className="font-display text-xl font-extrabold text-white">{displayTitle}</h2>
            <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
              {year && (
                <span className="inline-flex items-center gap-1 rounded-md border border-[#d4af37]/50 bg-[#1a1326] px-2 py-1 font-bold text-[#f0cf65] tabular-nums">
                  <Calendar className="h-3.5 w-3.5" />
                  <span>{year}</span>
                </span>
              )}
              {duration && (
                <span className="inline-flex items-center gap-1 rounded-md border border-[#6a0dad]/70 bg-[#140e22] px-2 py-1 font-bold text-white">
                  <Clock className="h-3.5 w-3.5 text-[#d4af37]" />
                  <span>{duration}</span>
                </span>
              )}
              {movie?.rating && (
                <span className="inline-flex items-center rounded-md border border-[#d4af37]/50 bg-black/70 px-2 py-1 font-extrabold text-[#d4af37]">
                  ★ {movie.rating}
                </span>
              )}
            </div>
          </div>

          {genres.length > 0 && (
            <div>
              <div className="mb-1 text-[11px] font-bold uppercase tracking-wider text-[#f0cf65]">
                Genres
              </div>
              <div className="flex flex-wrap gap-1.5">
                {genres.map((g) => (
                  <span
                    key={g}
                    className="rounded-md border border-[#6a0dad] bg-[#6a0dad]/35 px-2.5 py-0.5 text-[11px] font-bold text-white"
                  >
                    {g}
                  </span>
                ))}
              </div>
            </div>
          )}

          {actors && (
            <div className="rounded-lg border border-white/10 bg-[#0a0812] p-2.5">
              <div className="mb-0.5 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[#f0cf65]">
                <Users className="h-3.5 w-3.5" />
                <span>Actors Names</span>
              </div>
              <p className="text-xs font-medium text-white/90">{actors}</p>
            </div>
          )}

          <div className="rounded-lg border border-white/10 bg-[#0a0812] p-2.5">
            <div className="mb-0.5 text-[11px] font-bold uppercase tracking-wider text-[#f0cf65]">
              Description
            </div>
            <p className="text-xs leading-relaxed text-[#e0d8ef]">
              {description || 'No description added yet.'}
            </p>
          </div>

          <div className="grid grid-cols-3 divide-x divide-white/15 overflow-hidden rounded-lg border border-[#6a0dad]/60 bg-[#0b0714]">
            <button
              type="button"
              onClick={() => onLike(activeItem.id)}
              className={`flex min-h-[38px] items-center justify-center gap-1 text-xs font-bold ${
                isLiked ? 'text-[#d4af37]' : 'text-white'
              }`}
            >
              <Heart className={`h-3.5 w-3.5 ${isLiked ? 'fill-[#d4af37]' : ''}`} />
              <span>{likeCount}</span>
            </button>
            <button
              type="button"
              onClick={() => onShare(activeItem.id)}
              className="flex min-h-[38px] items-center justify-center gap-1 text-xs font-bold text-white"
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

          {movie && (
            <div className="grid grid-cols-1 gap-2 pt-1 sm:grid-cols-2">
              <button
                type="button"
                onClick={() => onWatchMovie(movie.id)}
                className="flex min-h-[46px] items-center justify-center gap-2 rounded-lg bg-gradient-to-r from-[#d4af37] via-[#f0cf65] to-[#d4af37] px-4 py-2 text-xs font-black text-black shadow"
              >
                {isVipLocked ? <Lock className="h-4 w-4" /> : <Play className="h-4 w-4 fill-current" />}
                <span>{isVipLocked ? 'VIP · Pay to Watch' : 'Watch Now'}</span>
              </button>
              <button
                type="button"
                onClick={() => onDownloadMovie(movie.id)}
                className="flex min-h-[46px] items-center justify-center gap-2 rounded-lg border border-[#d4af37] bg-gradient-to-br from-[#6a0dad] to-[#4b077e] px-4 py-2 text-xs font-extrabold text-white shadow"
              >
                {isVipLocked ? <Lock className="h-4 w-4" /> : <Download className="h-4 w-4" />}
                <span>{isVipLocked ? 'VIP · Pay to Download' : 'Download'}</span>
              </button>
            </div>
          )}
        </div>
      </div>

      {season && (
        <div className="mt-4 border-t border-white/10 pt-3">
          <div className="mb-2 text-xs font-extrabold uppercase tracking-wider text-[#f0cf65]">
            Episodes ({seasonEpisodes.length})
          </div>
          {seasonEpisodes.length === 0 ? (
            <p className="text-xs text-white/70">No episodes added to this season yet.</p>
          ) : (
            <div className="space-y-2">
              {seasonEpisodes.map((ep) => (
                <div
                  key={ep.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#6a0dad]/50 bg-[#09070f] px-3 py-2"
                >
                  <div className="text-xs font-bold text-white sm:text-sm">
                    Ep {ep.episodeNumber}: {ep.title}
                  </div>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => onWatchEpisode(ep.id)}
                      className="flex min-h-[38px] items-center gap-1 rounded-md bg-gradient-to-r from-[#d4af37] to-[#f0cf65] px-3 py-1.5 text-xs font-black text-black"
                    >
                      {isVipLocked ? <Lock className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5 fill-current" />}
                      <span>Watch</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onDownloadEpisode(ep.id)}
                      className="flex min-h-[38px] items-center gap-1 rounded-md border border-[#d4af37] bg-[#6a0dad] px-3 py-1.5 text-xs font-bold text-white"
                    >
                      {isVipLocked ? <Lock className="h-3.5 w-3.5" /> : <Download className="h-3.5 w-3.5" />}
                      <span>Download</span>
                    </button>
                  </div>
                </div>
              ))}
            </div>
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

const WATCH_POS_STORAGE_KEY = 'vjemma_watch_pos_v1';

function readWatchPosition(mediaUrl: string): number {
  try {
    const raw = localStorage.getItem(WATCH_POS_STORAGE_KEY);
    if (!raw) return 0;
    const map = JSON.parse(raw) as Record<string, { time: number; updatedAt: number }>;
    const entry = map[mediaUrl];
    if (entry && Number.isFinite(entry.time) && entry.time > 5) {
      return entry.time;
    }
  } catch {
    // Ignore storage issues
  }
  return 0;
}

function saveWatchPosition(mediaUrl: string, time: number, duration: number): void {
  try {
    if (!mediaUrl || !Number.isFinite(time) || time < 3) return;
    const raw = localStorage.getItem(WATCH_POS_STORAGE_KEY);
    const map: Record<string, { time: number; updatedAt: number }> = raw ? JSON.parse(raw) : {};
    if (duration > 0 && time >= duration - 12) {
      delete map[mediaUrl];
    } else {
      map[mediaUrl] = { time, updatedAt: Date.now() };
    }
    const keys = Object.keys(map);
    if (keys.length > 60) {
      keys
        .sort((a, b) => (map[a]?.updatedAt || 0) - (map[b]?.updatedAt || 0))
        .slice(0, keys.length - 50)
        .forEach((k) => delete map[k]);
    }
    localStorage.setItem(WATCH_POS_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore
  }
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
  if (url.startsWith('idb://') || url.startsWith('blob:') || url.startsWith('data:')) return true;
  if (/workers\.dev|r2\.dev/i.test(url)) return true;
  return /\.(mp4|mkv|avi|mov|webm|m4v|flv|wmv|3gp|ts|ogg|ogv|mpeg|mpg|m3u8)(\?|#|$)/i.test(url);
}

function isMkvOrAviUrl(url: string): boolean {
  return /\.(mkv|avi)(\?|#|$)/i.test((url || '').trim());
}

function isHlsStreamUrl(url: string): boolean {
  return /\.m3u8(\?|#|$)/i.test((url || '').trim());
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
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const subInputRef = useRef<HTMLInputElement | null>(null);

  const [enlarged, setEnlarged] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [playbackSpeed, setPlaybackSpeed] = useState(1);
  const [videoPlaybackError, setVideoPlaybackError] = useState(false);
  const [isMkvCompatFormat, setIsMkvCompatFormat] = useState(false);
  const [transmuxedUrl, setTransmuxedUrl] = useState<string | null>(null);
  const [transmuxBusy, setTransmuxBusy] = useState(false);
  const [transmuxStatus, setTransmuxStatus] = useState('');
  const [resumedBanner, setResumedBanner] = useState('');
  const [subtitleBlobUrl, setSubtitleBlobUrl] = useState<string>('');
  const [subtitleLabel, setSubtitleLabel] = useState<string>('');
  const [downloadingNow, setDownloadingNow] = useState(false);

  const ytEmbed = media ? getYouTubeEmbedUrl(media.videoUrl) : null;
  const useIframe = Boolean(media && (ytEmbed || (media.isLive && !isDirectVideoFile(media.videoUrl))));
  const iframeSrc = ytEmbed || media?.videoUrl || '';
  const activeVideoSrc = transmuxedUrl || media?.videoUrl || '';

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
    setVideoPlaybackError(false);
    setResumedBanner('');
    setTransmuxStatus('');
    setTransmuxBusy(false);
    setPlaybackSpeed(1);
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
      setIsMkvCompatFormat(false);
      return;
    }

    setIsMkvCompatFormat(isMkvOrAviUrl(media.videoUrl));
  }, [media]);

  useEffect(() => {
    if (!media || useIframe || !canDownload) return;
    const videoEl = videoRef.current;
    if (!videoEl || !activeVideoSrc) return;

    // Clean up previous instances cleanly
    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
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

    if (isHlsStreamUrl(activeVideoSrc)) {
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
            setVideoPlaybackError(true);
            setIsPlaying(false);
          }
        });
      } else if (videoEl.canPlayType('application/vnd.apple.mpegurl')) {
        videoEl.src = activeVideoSrc;
      } else {
        setVideoPlaybackError(true);
      }
    } else {
      videoEl.src = activeVideoSrc;
    }

    let restoredOnce = false;
    let lastSaveAt = 0;

    const onLoadedMetadata = () => {
      setVideoPlaybackError(false);
      setIsMkvCompatFormat(false);
      if (!restoredOnce && !media.isLive) {
        restoredOnce = true;
        const savedPos = readWatchPosition(media.videoUrl);
        const dur = Number(videoEl.duration || 0);
        if (savedPos > 5 && (!dur || savedPos < dur - 12)) {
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

    const onTimeUpdate = () => {
      if (media.isLive) return;
      const now = Date.now();
      if (now - lastSaveAt >= 3000) {
        lastSaveAt = now;
        saveWatchPosition(media.videoUrl, videoEl.currentTime, videoEl.duration || 0);
      }
    };

    const onPlay = () => {
      setVideoPlaybackError(false);
      setIsPlaying(true);
    };

    const onPause = () => {
      setIsPlaying(false);
      if (!media.isLive) {
        saveWatchPosition(media.videoUrl, videoEl.currentTime, videoEl.duration || 0);
      }
    };

    const onError = () => {
      setVideoPlaybackError(true);
      setIsPlaying(false);
    };

    videoEl.addEventListener('loadedmetadata', onLoadedMetadata);
    videoEl.addEventListener('timeupdate', onTimeUpdate);
    videoEl.addEventListener('play', onPlay);
    videoEl.addEventListener('pause', onPause);
    videoEl.addEventListener('error', onError);

    return () => {
      if (!media.isLive && videoEl.currentTime > 3) {
        saveWatchPosition(media.videoUrl, videoEl.currentTime, videoEl.duration || 0);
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
      if (plyrRef.current) {
        try {
          plyrRef.current.destroy();
        } catch {
          // Ignore
        }
        plyrRef.current = null;
      }
    };
  }, [media, useIframe, canDownload, activeVideoSrc]);

  const handleClose = () => {
    const videoEl = videoRef.current;
    if (videoEl) {
      if (media && !media.isLive) {
        saveWatchPosition(media.videoUrl, videoEl.currentTime, videoEl.duration || 0);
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

  const handleFfmpegTransmuxMkv = async () => {
    if (!media?.videoUrl || transmuxBusy) return;
    setTransmuxBusy(true);
    setTransmuxStatus('Loading converter engine...');
    try {
      const [{ FFmpeg }, { fetchFile, toBlobURL }] = await Promise.all([
        import('@ffmpeg/ffmpeg'),
        import('@ffmpeg/util'),
      ]);
      const ffmpeg = new FFmpeg();
      ffmpeg.on('progress', ({ progress }) => {
        const pct = Math.min(99, Math.max(1, Math.round((progress || 0) * 100)));
        setTransmuxStatus(`Converting MKV/AVI to MP4: ${pct}%`);
      });

      const baseURL = 'https://unpkg.com/@ffmpeg/core@0.12.6/dist/esm';
      await ffmpeg.load({
        coreURL: await toBlobURL(`${baseURL}/ffmpeg-core.js`, 'text/javascript'),
        wasmURL: await toBlobURL(`${baseURL}/ffmpeg-core.wasm`, 'application/wasm'),
      });

      setTransmuxStatus('Fetching movie stream for browser conversion...');
      const inExt = isMkvOrAviUrl(media.videoUrl)
        ? media.videoUrl.match(/\.(mkv|avi)/i)?.[0]?.toLowerCase() || '.mkv'
        : '.mkv';
      const inName = `input${inExt}`;
      await ffmpeg.writeFile(inName, await fetchFile(media.videoUrl));

      setTransmuxStatus('Converting video container to MP4...');
      await ffmpeg.exec(['-i', inName, '-c', 'copy', '-movflags', 'faststart', 'output.mp4']);
      const data = await ffmpeg.readFile('output.mp4');
      let mp4Blob: Blob;
      if (data instanceof Uint8Array) {
        const ab = new ArrayBuffer(data.byteLength);
        new Uint8Array(ab).set(data);
        mp4Blob = new Blob([ab], { type: 'video/mp4' });
      } else {
        mp4Blob = new Blob([String(data)], { type: 'video/mp4' });
      }
      const blobUrl = URL.createObjectURL(mp4Blob);
      setTransmuxedUrl(blobUrl);
      setIsMkvCompatFormat(false);
      setVideoPlaybackError(false);
      setTransmuxStatus('');
      onNotify('Converted! Playing video now.');
    } catch {
      setTransmuxStatus('Browser conversion unavailable for this file size/codec. Use VLC / MX Player or Download below.');
    } finally {
      setTransmuxBusy(false);
    }
  };

  const handleDownload = async () => {
    if (!canDownload) {
      onNotify('Pay to Download: Subscribe to unlock downloads.');
      onRequireVipPay?.();
      return;
    }
    if (!media?.videoUrl) {
      onNotify('Download unavailable.');
      return;
    }
    if (getYouTubeEmbedUrl(media.videoUrl)) {
      onNotify('Direct download is only available for uploaded video files.');
      return;
    }
    if (onDownloadMedia) {
      await onDownloadMedia(media);
      return;
    }
    if (downloadingNow) return;
    setDownloadingNow(true);
    try {
      const safeFile = media.fileName || `${media.title || 'vj-emma-video'}.mp4`;
      const res = await requestPresignedDownloadUrl(media.videoUrl, safeFile);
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
      triggerDirectFileDownload(media.videoUrl, safeFile);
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

  const rawVideoUrl = media.videoUrl || '';
  const urlWithoutScheme = rawVideoUrl.replace(/^https?:\/\//i, '');
  const vlcLink = `vlc://${urlWithoutScheme || rawVideoUrl}`;
  const mxIntentLink = `intent://${urlWithoutScheme}#Intent;scheme=${
    rawVideoUrl.startsWith('http://') ? 'http' : 'https'
  };package=com.mxtech.videoplayer.ad;type=video/*;S.title=${encodeURIComponent(media.title)};end`;
  const androidGenericIntent = `intent://${urlWithoutScheme}#Intent;scheme=${
    rawVideoUrl.startsWith('http://') ? 'http' : 'https'
  };type=video/*;end`;

  const showMkvFallbackCard = !useIframe && (videoPlaybackError || isMkvCompatFormat);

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
          <span>{media.isLive ? 'LIVE · VJ EMMA' : 'VJ EMMA'}</span>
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

            {showMkvFallbackCard && (
              <div className="border-t border-[#d4af37]/50 bg-gradient-to-br from-[#230b3f] via-[#120b1f] to-[#0a0811] p-4 text-white">
                <div className="flex items-start gap-2.5">
                  <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-[#f0cf65]" />
                  <div className="min-w-0 flex-1">
                    <div className="font-display text-sm font-black text-[#f0cf65]">
                      {isMkvCompatFormat
                        ? 'MKV / AVI Video Detected — Extra Player Options Ready'
                        : 'Video Format Needs External Player or Direct Download'}
                    </div>
                    <p className="mt-1 text-xs leading-relaxed text-white/85">
                      {transmuxStatus ||
                        'Browsers play MP4/WEBM/HLS natively. For MKV/AVI or unsupported codecs, tap Open in VLC / MX Player, try browser conversion, or Download directly.'}
                    </p>
                  </div>
                </div>

                <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
                  <a
                    href={vlcLink}
                    className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg bg-gradient-to-r from-[#d4af37] to-[#f0cf65] px-3 py-2 text-xs font-black text-black shadow"
                  >
                    <ExternalLink className="h-4 w-4 shrink-0" />
                    <span>Open in VLC Player</span>
                  </a>
                  <a
                    href={mxIntentLink}
                    className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border border-[#d4af37] bg-[#6a0dad] px-3 py-2 text-xs font-extrabold text-white shadow"
                  >
                    <ExternalLink className="h-4 w-4 shrink-0" />
                    <span>Open in MX Player</span>
                  </a>
                  <button
                    type="button"
                    disabled={transmuxBusy}
                    onClick={handleFfmpegTransmuxMkv}
                    className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border border-emerald-400/70 bg-emerald-800/80 px-3 py-2 text-xs font-extrabold text-white disabled:opacity-60"
                  >
                    {transmuxBusy ? (
                      <Loader2 className="h-4 w-4 animate-spin shrink-0" />
                    ) : (
                      <Play className="h-4 w-4 shrink-0" />
                    )}
                    <span>{transmuxBusy ? 'Converting...' : 'Convert to MP4'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleDownload}
                    disabled={downloadingNow}
                    className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border border-white/30 bg-[#1a1326] px-3 py-2 text-xs font-extrabold text-[#f0cf65]"
                  >
                    <Download className="h-4 w-4 shrink-0" />
                    <span>{downloadingNow ? 'Preparing...' : 'Download File'}</span>
                  </button>
                </div>

                <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px] text-white/75">
                  <a
                    href={androidGenericIntent}
                    className="underline decoration-[#d4af37] hover:text-[#f0cf65]"
                  >
                    Android System Video Intent
                  </a>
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
  comments: CommentItem[];
  onPostComment: (text: string) => void;
}

export const CommentsModal: React.FC<CommentsModalProps> = ({
  open,
  onClose,
  movieTitle,
  comments,
  onPostComment,
}) => {
  const [text, setText] = useState('');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = text.trim();
    if (!trimmed) return;
    onPostComment(trimmed);
    setText('');
  };

  return (
    <ModalShell open={open} onClose={onClose} title={movieTitle ? `Comments: ${movieTitle}` : 'Comments'}>
      <div className="mb-3 max-h-[240px] space-y-2 overflow-y-auto pr-1">
        {comments.length === 0 ? (
          <div className="flex items-center gap-2 py-3 text-sm text-[#b0aab8]">
            <MessageSquare className="h-4 w-4 text-[#d4af37]" />
            <span>No comments yet. Be the first to comment!</span>
          </div>
        ) : (
          comments.map((c, idx) => (
            <div
              key={`${c.time}-${idx}`}
              className="rounded-lg border border-[#6a0dad]/35 bg-[#08070d] p-2.5"
            >
              <div className="text-[11px] font-bold text-[#d4af37]">
                {c.author} · {new Date(c.time).toLocaleDateString()}
              </div>
              <div className="mt-1 text-sm text-white">{c.text}</div>
            </div>
          ))
        )}
      </div>
      <form onSubmit={handleSubmit} className="space-y-3">
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Write your comment..."
          className="min-h-[76px] w-full resize-y rounded-lg border border-[#6a0dad]/60 bg-[#08070c] px-3 py-2.5 text-sm text-white placeholder-white/40 focus:border-[#d4af37] focus:outline-none"
        />
        <button
          type="submit"
          className="flex min-h-[44px] w-full items-center justify-center rounded-lg bg-gradient-to-br from-[#d4af37] to-[#b58d1e] px-4 py-2 text-sm font-extrabold text-black"
        >
          Post Comment
        </button>
      </form>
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
      body: 'Reach VJ EMMA - TRUE LIGHT PRODUCTION (T.L.S.P) for subscriptions, media production, and training inquiries on WhatsApp (0776043203), YouTube, Facebook, or TikTok, or visit vjemma.site.',
    },
    terms: {
      title: 'Terms of Service',
      body: 'All content streamed on VJ EMMA - TRUE LIGHT PRODUCTION is for personal viewing only. An active Weekly, Monthly, or VIP subscription is required prior to playback.',
    },
    privacy: {
      title: 'Privacy Policy',
      body: 'We value your privacy. Your phone number and email are used strictly for account access, subscription verification, and WhatsApp payment confirmation.',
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
