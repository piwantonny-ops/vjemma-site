import crypto from 'crypto';
import { normalizeUgandaPhone } from './gosentepay.js';

export type InstaPayMode = 'test' | 'live';

export interface InstaPayConfig {
  apiKey: string;
  apiSecret: string;
  signingKey: string;
  callbackUrl: string;
  baseUrl: string;
  mode: InstaPayMode;
}

export const DEFAULT_INSTAPAY_LIVE_BASE_URL = 'https://ug.api.govbill.africa/v1';
export const DEFAULT_INSTAPAY_SANDBOX_BASE_URL = 'https://sandbox-api.govbill.ug/v1';
export const DEFAULT_INSTAPAY_CALLBACK_URL = 'https://vjemma.site/api/instapay/callback';

export function normalizeInstaPayMode(raw?: unknown): InstaPayMode {
  return String(raw || '').trim().toLowerCase() === 'live' ? 'live' : 'test';
}

export function getDefaultInstaPayBaseUrl(mode: InstaPayMode): string {
  return mode === 'live' ? DEFAULT_INSTAPAY_LIVE_BASE_URL : DEFAULT_INSTAPAY_SANDBOX_BASE_URL;
}

function isAllowedInstaPayHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return (
    host === 'instapay.ug' ||
    host.endsWith('.instapay.ug') ||
    host === 'govbill.ug' ||
    host.endsWith('.govbill.ug') ||
    host === 'govbill.africa' ||
    host.endsWith('.govbill.africa')
  );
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
      error: 'Base URL must be a valid HTTPS InstaPay URL (e.g. https://ug.api.govbill.africa/v1).',
    };
  }

  if (parsed.protocol !== 'https:') {
    return { ok: false, error: 'InstaPay Base URL must use HTTPS.' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: 'InstaPay Base URL must not contain embedded credentials.' };
  }
  if (!isAllowedInstaPayHost(parsed.hostname)) {
    return {
      ok: false,
      error:
        'Base URL host must be an official InstaPay / GovBill domain (*.instapay.ug, *.govbill.ug, or *.govbill.africa).',
    };
  }

  const cleanPath = parsed.pathname.replace(/\/+$/, '');
  const normalized = `${parsed.origin}${cleanPath}`;
  return {
    ok: true,
    baseUrl: normalized,
    displayUrl: normalized,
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
    const cleanPath = u.pathname && u.pathname !== '/' ? u.pathname : '/api/instapay/callback';
    return `${u.origin}${cleanPath}`;
  } catch {
    return DEFAULT_INSTAPAY_CALLBACK_URL;
  }
}

export function validateInstaPayConfig(
  cfg: Partial<InstaPayConfig>,
  opts: { requireSecret?: boolean } = {}
): string | null {
  const apiKey = String(cfg.apiKey || '').trim();
  const apiSecret = String(cfg.apiSecret || '').trim();
  const mode = normalizeInstaPayMode(cfg.mode);

  if (!apiKey || apiKey.length < 6) {
    return 'InstaPay API Key is required.';
  }
  if (opts.requireSecret && (!apiSecret || apiSecret.length < 6)) {
    return 'InstaPay API Secret is required.';
  }
  const baseCheck = validateInstaPayBaseUrl(cfg.baseUrl, mode);
  if (!baseCheck.ok) {
    return baseCheck.error;
  }
  return null;
}

function buildBasicAuthHeader(apiKey: string, apiSecret: string): string {
  const creds = Buffer.from(`${apiKey}:${apiSecret}`, 'utf8').toString('base64');
  return `Basic ${creds}`;
}

export function computeInstaPayRequestSignature(
  signingKey: string,
  merchantRef: string,
  amount: number,
  msisdn: string,
  paymentMethod: string,
  narration: string
): string {
  const cleanKey = String(signingKey || '').trim();
  if (!cleanKey) return '';
  const message = `${merchantRef}:${amount}:${msisdn}:${paymentMethod}:${narration}`;
  return crypto.createHmac('sha256', cleanKey).update(message, 'utf8').digest('base64');
}

function timingSafeMatch(a: string, b: string): boolean {
  const bufA = Buffer.from(String(a || ''), 'utf8');
  const bufB = Buffer.from(String(b || ''), 'utf8');
  if (bufA.length === 0 || bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function verifyInstaPayWebhookSignature(
  rawBody: string,
  signatureHeader: string,
  signingKey: string
): boolean {
  const key = String(signingKey || '').trim();
  const sig = String(signatureHeader || '').trim().replace(/^sha256=/i, '');
  if (!key || !sig || !rawBody) return false;

  const expectedHex = crypto.createHmac('sha256', key).update(rawBody, 'utf8').digest('hex');
  const expectedBase64 = crypto.createHmac('sha256', key).update(rawBody, 'utf8').digest('base64');
  return timingSafeMatch(sig.toLowerCase(), expectedHex.toLowerCase()) || timingSafeMatch(sig, expectedBase64);
}

function resolveCandidatePaths(baseUrl: string, mode: InstaPayMode, kind: 'collect' | 'enquiry'): string[] {
  const lower = baseUrl.toLowerCase();
  const hasSandboxSegment = lower.includes('sandbox');
  if (kind === 'collect') {
    if (mode === 'test' && !hasSandboxSegment) {
      return [
        `${baseUrl}/sandbox/collections/request`,
        `${baseUrl}/collections/initialize`,
        `${baseUrl}/collections/request`,
      ];
    }
    return [`${baseUrl}/collections/request`, `${baseUrl}/collections/initialize`];
  }
  if (mode === 'test' && !hasSandboxSegment) {
    return [
      `${baseUrl}/sandbox/collections/enquiry`,
      `${baseUrl}/collections/enquiry`,
      `${baseUrl}/collections/status`,
    ];
  }
  return [`${baseUrl}/collections/enquiry`, `${baseUrl}/collections/status`];
}

export async function testInstaPayConnection(
  cfg: InstaPayConfig
): Promise<{ ok: boolean; message: string; details?: string }> {
  const err = validateInstaPayConfig(cfg, { requireSecret: true });
  if (err) {
    return { ok: false, message: err };
  }

  const mode = normalizeInstaPayMode(cfg.mode);
  const baseCheck = validateInstaPayBaseUrl(cfg.baseUrl, mode);
  if (!baseCheck.ok) {
    return { ok: false, message: baseCheck.error };
  }

  const authHeader = buildBasicAuthHeader(cfg.apiKey.trim(), cfg.apiSecret.trim());
  const urls = resolveCandidatePaths(baseCheck.baseUrl, mode, 'enquiry');

  let lastStatus = 0;
  let lastMessage = '';

  for (const url of urls) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          Authorization: authHeader,
          Accept: 'application/json',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          merchantRef: 'VJ-CONN-TEST-0',
          merchant_reference: 'VJ-CONN-TEST-0',
        }),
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
      lastMessage = String(parsed.message || parsed.error || parsed.detail || '').trim();

      if (res.status === 401 || res.status === 403) {
        return {
          ok: false,
          message: 'InstaPay rejected your API Key or API Secret (Unauthorized).',
          details: lastMessage || `HTTP ${res.status}`,
        };
      }

      // 404 on first candidate path may mean the gateway uses the alternate path; continue unless all 404 with non-JSON
      if (res.status === 404 && !parsed.message && !parsed.status && !parsed.error) {
        continue;
      }

      if (res.ok || res.status === 400 || res.status === 404 || res.status === 422) {
        return {
          ok: true,
          message: `Connected to InstaPay (${mode.toUpperCase()}) successfully!`,
          details: lastMessage || `Verified endpoint responded (HTTP ${res.status}).`,
        };
      }
    } catch (fetchErr) {
      lastMessage = fetchErr instanceof Error ? fetchErr.message : 'Network error reaching InstaPay.';
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    ok: false,
    message: lastMessage || `Could not reach InstaPay (${mode.toUpperCase()}) endpoint (HTTP ${lastStatus || 0}).`,
    details: 'Verify the API Base URL and Mode in Admin Settings match your InstaPay dashboard.',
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
  const err = validateInstaPayConfig(cfg, { requireSecret: true });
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
    throw new Error('Minimum amount for InstaPay is UGX 500.');
  }

  const cleanPhone = normalizeUgandaPhone(params.phone);
  if (!cleanPhone || cleanPhone.length < 9) {
    throw new Error('Enter a valid Ugandan phone number (e.g. 0770XXXXXX or 256770XXXXXX).');
  }

  const paymentMethod = 'MOBILE_MONEY';
  const signature = computeInstaPayRequestSignature(
    cfg.signingKey,
    params.ref,
    amountInt,
    cleanPhone,
    paymentMethod,
    params.narration
  );

  const authHeader = buildBasicAuthHeader(cfg.apiKey.trim(), cfg.apiSecret.trim());
  const urls = resolveCandidatePaths(baseCheck.baseUrl, mode, 'collect');

  let lastErr = '';
  for (const url of urls) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20000);
    try {
      const payload: Record<string, unknown> = {
        merchantRef: params.ref,
        merchant_reference: params.ref,
        amount: amountInt,
        currency: 'UGX',
        msisdn: cleanPhone,
        phone: cleanPhone,
        paymentMethod,
        narration: params.narration,
        description: params.narration,
        email: params.email,
        callbackUrl: params.callbackUrl,
        callback_url: params.callbackUrl,
        ...(params.name ? { customerName: params.name } : {}),
        ...(signature ? { signature } : {}),
      };

      const res = await fetch(url, {
        method: 'POST',
        headers: {
          Authorization: authHeader,
          Accept: 'application/json',
          'Content-Type': 'application/json',
          ...(signature ? { 'X-InstaPay-Signature': signature } : {}),
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });

      if (res.status === 404) {
        continue;
      }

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
      const statusLower = String(parsed.status || nested.status || '').trim().toLowerCase();
      const isFailed =
        !res.ok || statusLower === 'error' || statusLower === 'failed' || parsed.success === false;

      if (isFailed) {
        lastErr = String(
          parsed.message || parsed.error || nested.message || `InstaPay request failed (HTTP ${res.status}).`
        ).trim();
        throw new Error(lastErr);
      }

      return {
        ok: true,
        ref: String(
          parsed.merchantRef || parsed.merchant_reference || nested.merchantRef || nested.reference || params.ref
        ),
        message: String(
          parsed.message ||
            nested.message ||
            'Payment prompt sent to your phone. Enter your Mobile Money PIN to confirm.'
        ),
        transactionId:
          String(
            parsed.transactionId ||
              parsed.transaction_id ||
              parsed.id ||
              nested.transactionId ||
              nested.transaction_id ||
              nested.id ||
              ''
          ).trim() || undefined,
        redirectUrl:
          String(
            parsed.redirectUrl ||
              parsed.paymentUrl ||
              nested.redirectUrl ||
              nested.paymentUrl ||
              ''
          ).trim() || undefined,
      };
    } catch (fetchErr) {
      if (fetchErr instanceof Error && fetchErr.message === lastErr) {
        throw fetchErr;
      }
      lastErr = fetchErr instanceof Error ? fetchErr.message : 'InstaPay request failed.';
    } finally {
      clearTimeout(timer);
    }
  }

  throw new Error(lastErr || 'InstaPay payment request failed. Check your InstaPay keys and Base URL.');
}

export async function checkInstaPayTransactionStatus(
  cfg: InstaPayConfig,
  merchantRef: string
): Promise<{
  verified: boolean;
  completed: boolean;
  failed: boolean;
  amount: number;
  currency: string;
  statusText: string;
  transactionId: string;
}> {
  const mode = normalizeInstaPayMode(cfg.mode);
  const baseCheck = validateInstaPayBaseUrl(cfg.baseUrl, mode);
  if (!baseCheck.ok) {
    return {
      verified: false,
      completed: false,
      failed: false,
      amount: 0,
      currency: 'UGX',
      statusText: 'Invalid Base URL',
      transactionId: '',
    };
  }

  const authHeader = buildBasicAuthHeader(cfg.apiKey.trim(), cfg.apiSecret.trim());
  const urls = resolveCandidatePaths(baseCheck.baseUrl, mode, 'enquiry');

  for (const url of urls) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          Authorization: authHeader,
          Accept: 'application/json',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          merchantRef,
          merchant_reference: merchantRef,
          reference: merchantRef,
        }),
        signal: controller.signal,
      });

      if (res.status === 404) {
        continue;
      }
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
          nested.transactionStatus ||
          nested.transaction_status ||
          parsed.transactionStatus ||
          parsed.transaction_status ||
          parsed.status ||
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
          nested.transactionId ||
            nested.transaction_id ||
            parsed.transactionId ||
            parsed.transaction_id ||
            nested.id ||
            parsed.id ||
            ''
        ).trim(),
      };
    } catch {
      // Try next candidate path
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    verified: false,
    completed: false,
    failed: false,
    amount: 0,
    currency: 'UGX',
    statusText: 'unreachable',
    transactionId: '',
  };
}
