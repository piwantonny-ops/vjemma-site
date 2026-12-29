import crypto from 'crypto';
import { normalizeUgandaPhone } from './gosentepay.js';

export type InstaPayMode = 'test' | 'live';

/**
 * Configuration for IntesaPay (https://intesapay.io/docs/collect).
 * Type/field names keep legacy `InstaPay*` prefixes to minimize churn across the app.
 */
export interface InstaPayConfig {
  /** IntesaPay API Key (`intesapay_...`) — sent in `X-API-Key` header. Secret! */
  apiKey: string;
  /** Optional merchant/shop identifier (`acct_...` or `externalMerchantId`, e.g. `shop-001`). */
  externalMerchantId?: string;
  /** Legacy unused secret kept optional for backwards compatibility with older saved config. */
  apiSecret?: string;
  /** IntesaPay Webhook Signing Secret (`whsec_...`) — optional HMAC-SHA256 verification. */
  signingKey: string;
  /** Public HTTPS webhook endpoint registered in the IntesaPay console. */
  callbackUrl: string;
  /** Official IntesaPay API origin (`https://api-test.intesapay.io` or `https://api.intesapay.io`). */
  baseUrl: string;
  mode: InstaPayMode;
}

export const DEFAULT_INSTAPAY_LIVE_BASE_URL = 'https://api.intesapay.io';
export const DEFAULT_INSTAPAY_SANDBOX_BASE_URL = 'https://api-test.intesapay.io';
export const DEFAULT_INSTAPAY_CALLBACK_URL = 'https://vjemma.site/api/intesapay/callback';

export function normalizeInstaPayMode(raw?: unknown): InstaPayMode {
  return String(raw || '').trim().toLowerCase() === 'live' ? 'live' : 'test';
}

export function getDefaultInstaPayBaseUrl(mode: InstaPayMode): string {
  return mode === 'live' ? DEFAULT_INSTAPAY_LIVE_BASE_URL : DEFAULT_INSTAPAY_SANDBOX_BASE_URL;
}

function isAllowedInstaPayHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return host === 'intesapay.io' || host.endsWith('.intesapay.io');
}

export function validateInstaPayBaseUrl(
  raw?: unknown,
  mode: InstaPayMode = 'test'
): { ok: true; baseUrl: string; displayUrl: string } | { ok: false; error: string } {
  const trimmed = String(raw || '').trim();
  if (!trimmed) {
    const def = getDefaultInstaPayBaseUrl(mode);
    return {
      ok: true,
      baseUrl: def,
      displayUrl: def,
    };
  }

  const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  let parsed: URL;
  try {
    parsed = new URL(withProto);
  } catch {
    return {
      ok: false,
      error: 'Base URL must be a valid HTTPS IntesaPay URL (e.g. https://api-test.intesapay.io).',
    };
  }

  if (parsed.protocol !== 'https:') {
    return { ok: false, error: 'IntesaPay Base URL must use HTTPS.' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: 'IntesaPay Base URL must not contain embedded credentials.' };
  }
  if (!isAllowedInstaPayHost(parsed.hostname)) {
    return {
      ok: false,
      error: 'Base URL must be an official IntesaPay domain (*.intesapay.io).',
    };
  }

  // Normalize to origin only — `/api/v1/...` is always appended explicitly.
  return {
    ok: true,
    baseUrl: parsed.origin,
    displayUrl: parsed.origin,
  };
}

export function normalizeInstaPayCallbackDisplay(raw?: unknown): string {
  const val = String(raw || '').trim();
  if (!val || val === 'vjemma.site' || val === 'https://vjemma.site' || val === 'http://vjemma.site') {
    return DEFAULT_INSTAPAY_CALLBACK_URL;
  }
  const withProto = /^https?:\/\//i.test(val) ? val : `https://${val}`;
  try {
    const u = new URL(withProto);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') {
      return DEFAULT_INSTAPAY_CALLBACK_URL;
    }
    const cleanPath = u.pathname && u.pathname !== '/' ? u.pathname : '/api/intesapay/callback';
    return `${u.origin}${cleanPath}`;
  } catch {
    return DEFAULT_INSTAPAY_CALLBACK_URL;
  }
}

export function validateInstaPayConfig(
  cfg: Partial<InstaPayConfig>,
  _opts: { requireSecret?: boolean } = {}
): string | null {
  const apiKey = String(cfg.apiKey || '').trim();
  const mode = normalizeInstaPayMode(cfg.mode);

  if (!apiKey || apiKey.length < 8) {
    return 'IntesaPay API Key (intesapay_...) is required.';
  }
  const baseCheck = validateInstaPayBaseUrl(cfg.baseUrl, mode);
  if (!baseCheck.ok) {
    return baseCheck.error;
  }
  return null;
}

/**
 * Formats Ugandan mobile money numbers to strict E.164 (`+2567XXXXXXXX`),
 * matching IntesaPay's `/api/v1/payments/mobile-money/collect` docs.
 */
export function formatUgandaMsisdnE164(phone: string): string {
  const normalized = normalizeUgandaPhone(phone);
  const digits = normalized.replace(/\D+/g, '');
  if (!digits) return '';
  if (digits.startsWith('256')) {
    return `+${digits}`;
  }
  if (digits.startsWith('0') && digits.length >= 10) {
    return `+256${digits.slice(1)}`;
  }
  return `+${digits}`;
}

function buildIntesaPayHeaders(
  cfg: InstaPayConfig,
  extra: Record<string, string> = {}
): Record<string, string> {
  const headers: Record<string, string> = {
    'X-API-Key': cfg.apiKey.trim(),
    Accept: 'application/json',
    ...extra,
  };
  const merchantId = String(cfg.externalMerchantId || '').trim();
  if (merchantId && merchantId.startsWith('acct_')) {
    headers['X-Account-Id'] = merchantId;
  }
  return headers;
}

function timingSafeMatch(a: string, b: string): boolean {
  const bufA = Buffer.from(String(a || ''), 'utf8');
  const bufB = Buffer.from(String(b || ''), 'utf8');
  if (bufA.length === 0 || bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Verifies incoming IntesaPay webhook HMAC-SHA256 signatures against raw request bytes.
 * Supports plain hex, plain base64, `sha256=<sig>`, and `t=<ts>,v1=<sig>` header formats.
 */
export function verifyInstaPayWebhookSignature(
  rawBody: string,
  signatureHeader: string,
  signingKey: string
): boolean {
  const key = String(signingKey || '').trim();
  const headerVal = String(signatureHeader || '').trim();
  if (!key || !headerVal || !rawBody) return false;

  const expectedHex = crypto.createHmac('sha256', key).update(rawBody, 'utf8').digest('hex');
  const expectedBase64 = crypto.createHmac('sha256', key).update(rawBody, 'utf8').digest('base64');

  const cleaned = headerVal.replace(/^sha256=/i, '');
  if (
    timingSafeMatch(cleaned.toLowerCase(), expectedHex.toLowerCase()) ||
    timingSafeMatch(cleaned, expectedBase64)
  ) {
    return true;
  }

  // Support Stripe-style `t=timestamp,v1=signature` headers if used
  const parts = headerVal.split(',').map((p) => p.trim());
  const tPart = parts.find((p) => p.startsWith('t='));
  const v1Parts = parts.filter((p) => p.startsWith('v1='));
  if (tPart && v1Parts.length > 0) {
    const ts = tPart.slice(2);
    const signedPayload = `${ts}.${rawBody}`;
    const expectedTsHex = crypto
      .createHmac('sha256', key)
      .update(signedPayload, 'utf8')
      .digest('hex');
    const expectedTsB64 = crypto
      .createHmac('sha256', key)
      .update(signedPayload, 'utf8')
      .digest('base64');
    for (const v1 of v1Parts) {
      const sig = v1.slice(3);
      if (
        timingSafeMatch(sig.toLowerCase(), expectedTsHex.toLowerCase()) ||
        timingSafeMatch(sig, expectedTsB64)
      ) {
        return true;
      }
    }
  }

  return false;
}

function mapIntesaPayErrorMessage(code: string, fallback: string): string {
  const c = code.trim().toUpperCase();
  if (c === 'KYC_REQUIRED') {
    return 'IntesaPay Live mode requires KYC approval first. Complete ID + selfie in your IntesaPay console (Your KYC), or switch to Test mode.';
  }
  if (c === 'MERCHANT_SUSPENDED') {
    return 'This IntesaPay account is currently suspended. Contact IntesaPay support.';
  }
  if (c === 'KYC_LIMIT_EXCEEDED') {
    return 'Monthly IntesaPay volume limit reached. Upgrade to Level 2 in your IntesaPay console.';
  }
  if (c === 'CELLULANT_SETTLEMENT_ACCOUNT_REQUIRED') {
    return 'IntesaPay Live rail needs a settlement account configured by IntesaPay ops.';
  }
  return fallback;
}

export async function testInstaPayConnection(
  cfg: InstaPayConfig
): Promise<{ ok: boolean; message: string; details?: string }> {
  const err = validateInstaPayConfig(cfg);
  if (err) {
    return { ok: false, message: err };
  }

  const mode = normalizeInstaPayMode(cfg.mode);
  const baseCheck = validateInstaPayBaseUrl(cfg.baseUrl, mode);
  if (!baseCheck.ok) {
    return { ok: false, message: baseCheck.error };
  }

  const merchantId = String(cfg.externalMerchantId || '').trim();
  const candidates: string[] = [];
  if (merchantId) {
    candidates.push(`${baseCheck.baseUrl}/api/v1/merchants/${encodeURIComponent(merchantId)}`);
  }
  candidates.push(`${baseCheck.baseUrl}/api/v1/merchants`);
  candidates.push(`${baseCheck.baseUrl}/api/v1/payments?limit=1`);

  const headers = buildIntesaPayHeaders(cfg);
  let lastStatus = 0;
  let lastMessage = '';

  for (const url of candidates) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    try {
      const res = await fetch(url, {
        method: 'GET',
        headers,
        signal: controller.signal,
      });

      lastStatus = res.status;
      const text = await res.text().catch(() => '');
      let parsed: Record<string, unknown> = {};
      try {
        parsed = text ? (JSON.parse(text) as Record<string, unknown>) : {};
      } catch {
        parsed = {};
      }
      const errCode = String(parsed.code || parsed.errorCode || '').trim();
      const rawMsg = String(parsed.message || parsed.error || parsed.detail || '').trim();
      lastMessage = mapIntesaPayErrorMessage(errCode, rawMsg);

      if (res.status === 401) {
        return {
          ok: false,
          message: 'IntesaPay rejected your API Key (Unauthorized). Check that you copied the full intesapay_... key for the selected Test/Live mode.',
          details: lastMessage || 'HTTP 401',
        };
      }

      if (res.status === 403) {
        // Key is valid if it's only blocked on account status/KYC/scope; surface the exact reason
        if (errCode === 'KYC_REQUIRED' || errCode === 'MERCHANT_SUSPENDED') {
          return {
            ok: false,
            message: lastMessage,
            details: errCode,
          };
        }
        return {
          ok: false,
          message: lastMessage || 'IntesaPay denied access (HTTP 403). Check your API key permissions and Mode.',
          details: errCode || 'HTTP 403',
        };
      }

      if (res.ok) {
        const nested =
          parsed.data && typeof parsed.data === 'object'
            ? (parsed.data as Record<string, unknown>)
            : parsed;
        const merchantStatus = String(
          nested.merchantStatus || nested.status || ''
        )
          .trim()
          .toUpperCase();
        const statusNote =
          merchantStatus === 'ACTIVE'
            ? ' Account status: ACTIVE.'
            : merchantStatus === 'PENDING_KYC'
              ? ' Account status: PENDING_KYC (Test payments work; finish ID check for Live).'
              : merchantStatus === 'SUSPENDED'
                ? ' Account status: SUSPENDED.'
                : '';
        return {
          ok: true,
          message: `Connected to IntesaPay (${mode.toUpperCase()})!${statusNote}`,
          details: `Verified via ${new URL(url).pathname} (HTTP ${res.status}).`,
        };
      }

      if (res.status === 404) {
        continue;
      }
    } catch (fetchErr) {
      lastMessage =
        fetchErr instanceof Error ? fetchErr.message : 'Network error reaching IntesaPay.';
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    ok: false,
    message:
      lastMessage ||
      `Could not verify IntesaPay (${mode.toUpperCase()}) connection (HTTP ${lastStatus || 0}).`,
    details: 'Confirm the API Key, Merchant / Account ID, API Base URL, and Mode match your IntesaPay console.',
  };
}

export async function submitInstaPayCollection(
  cfg: InstaPayConfig,
  params: {
    phone: string;
    amount: number;
    email: string;
    name?: string;
    ref: string;
    narration: string;
    callbackUrl: string;
  }
): Promise<{
  ok: boolean;
  ref: string;
  message: string;
  transactionId?: string;
  redirectUrl?: string;
}> {
  const err = validateInstaPayConfig(cfg);
  if (err) {
    throw new Error(err);
  }

  const mode = normalizeInstaPayMode(cfg.mode);
  const baseCheck = validateInstaPayBaseUrl(cfg.baseUrl, mode);
  if (!baseCheck.ok) {
    throw new Error(baseCheck.error);
  }

  const amountInt = Math.round(Number(params.amount || 0));
  if (!Number.isFinite(amountInt) || amountInt < 500) {
    throw new Error('Minimum amount for IntesaPay is UGX 500.');
  }

  const msisdn = formatUgandaMsisdnE164(params.phone);
  if (!msisdn || msisdn.replace(/\D+/g, '').length < 11) {
    throw new Error('Enter a valid Ugandan mobile money number (e.g. 0770XXXXXX or +256770XXXXXX).');
  }

  const merchantId = String(cfg.externalMerchantId || '').trim();
  const payload: Record<string, unknown> = {
    ...(merchantId ? { externalMerchantId: merchantId } : {}),
    merchantReference: params.ref,
    amount: amountInt,
    currency: 'UGX',
    msisdn,
    narration: String(params.narration || params.ref).slice(0, 140),
  };

  const url = `${baseCheck.baseUrl}/api/v1/payments/mobile-money/collect`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 25000);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: buildIntesaPayHeaders(cfg, {
        'Content-Type': 'application/json',
        'Idempotency-Key': params.ref,
      }),
      body: JSON.stringify(payload),
      signal: controller.signal,
    });

    const rawText = await res.text().catch(() => '');
    let parsed: Record<string, unknown> = {};
    try {
      parsed = rawText ? (JSON.parse(rawText) as Record<string, unknown>) : {};
    } catch {
      parsed = {};
    }
    const nested =
      parsed.data && typeof parsed.data === 'object'
        ? (parsed.data as Record<string, unknown>)
        : {};

    const errCode = String(parsed.code || parsed.errorCode || nested.code || '').trim();
    const statusLower = String(parsed.status || nested.status || '').trim().toLowerCase();
    const isFailed =
      !res.ok ||
      statusLower === 'error' ||
      statusLower === 'failed' ||
      statusLower === 'cancelled' ||
      statusLower === 'rejected' ||
      parsed.success === false;

    if (isFailed) {
      const rawErr = String(
        parsed.message ||
          parsed.error ||
          nested.message ||
          `IntesaPay request failed (HTTP ${res.status}).`
      ).trim();
      throw new Error(mapIntesaPayErrorMessage(errCode, rawErr));
    }

    const txRef = String(
      parsed.reference ||
        parsed.paymentReference ||
        nested.reference ||
        nested.paymentReference ||
        parsed.id ||
        nested.id ||
        parsed.paymentId ||
        nested.paymentId ||
        ''
    ).trim();

    return {
      ok: true,
      ref: params.ref,
      message: String(
        parsed.message ||
          nested.message ||
          'Payment prompt sent to your phone. Enter your Mobile Money PIN to confirm.'
      ),
      transactionId: txRef || undefined,
      redirectUrl:
        String(
          parsed.redirectUrl ||
            parsed.checkoutUrl ||
            parsed.paymentUrl ||
            nested.redirectUrl ||
            nested.checkoutUrl ||
            nested.paymentUrl ||
            ''
        ).trim() || undefined,
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function checkInstaPayTransactionStatus(
  cfg: InstaPayConfig,
  reference: string
): Promise<{
  verified: boolean;
  completed: boolean;
  failed: boolean;
  amount: number;
  currency: string;
  statusText: string;
  transactionId: string;
}> {
  const cleanRef = String(reference || '').trim();
  const mode = normalizeInstaPayMode(cfg.mode);
  const baseCheck = validateInstaPayBaseUrl(cfg.baseUrl, mode);
  if (!cleanRef || !baseCheck.ok) {
    return {
      verified: false,
      completed: false,
      failed: false,
      amount: 0,
      currency: 'UGX',
      statusText: 'Invalid reference or Base URL',
      transactionId: '',
    };
  }

  const url = `${baseCheck.baseUrl}/api/v1/payments/${encodeURIComponent(cleanRef)}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: buildIntesaPayHeaders(cfg),
      signal: controller.signal,
    });

    if (!res.ok) {
      return {
        verified: false,
        completed: false,
        failed: false,
        amount: 0,
        currency: 'UGX',
        statusText: `HTTP ${res.status}`,
        transactionId: '',
      };
    }

    const parsed = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    const nested =
      parsed.data && typeof parsed.data === 'object'
        ? (parsed.data as Record<string, unknown>)
        : {};

    const statusStr = String(
      nested.status ||
        parsed.status ||
        nested.paymentStatus ||
        parsed.paymentStatus ||
        ''
    )
      .trim()
      .toLowerCase();

    const completed =
      statusStr === 'successful' ||
      statusStr === 'completed' ||
      statusStr === 'success' ||
      statusStr === 'paid';
    const failed =
      statusStr === 'failed' ||
      statusStr === 'cancelled' ||
      statusStr === 'canceled' ||
      statusStr === 'error' ||
      statusStr === 'rejected' ||
      statusStr === 'expired';

    return {
      verified: true,
      completed,
      failed,
      amount: Number(nested.amount ?? parsed.amount ?? 0),
      currency: String(nested.currency || parsed.currency || 'UGX').toUpperCase(),
      statusText: statusStr || 'pending',
      transactionId: String(
        nested.reference ||
          parsed.reference ||
          nested.id ||
          parsed.id ||
          nested.paymentId ||
          parsed.paymentId ||
          cleanRef
      ).trim(),
    };
  } catch {
    return {
      verified: false,
      completed: false,
      failed: false,
      amount: 0,
      currency: 'UGX',
      statusText: 'unreachable',
      transactionId: '',
    };
  } finally {
    clearTimeout(timer);
  }
}
