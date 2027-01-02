import { hmacSha256Base64, hmacSha256Hex, timingSafeEqualStr } from './crypto';

export type PaymentMode = 'test' | 'live';

export interface GosentePayConfig {
  apiKey: string;
  secretKey: string;
  callbackUrl: string;
  baseUrl: string;
  mode: PaymentMode;
}

export interface IntesaPayConfig {
  apiKey: string;
  externalMerchantId: string;
  signingKey: string;
  callbackUrl: string;
  baseUrl: string;
  mode: PaymentMode;
}

export function normalizeUgandaPhone(rawPhone: string): string {
  const digits = String(rawPhone || '').replace(/\D+/g, '');
  if (!digits) return '';
  if (digits.startsWith('256') && digits.length >= 12) return digits.slice(0, 12);
  if (digits.startsWith('0') && digits.length === 10) return `256${digits.slice(1)}`;
  if (digits.length === 9 && digits.startsWith('7')) return `256${digits}`;
  return digits;
}

export function formatUgandaE164(rawPhone: string): string {
  const digits = normalizeUgandaPhone(rawPhone).replace(/\D+/g, '');
  if (!digits) return '';
  return `+${digits}`;
}

export function validateGosentePayUrl(raw?: string): string {
  const fallback = 'https://api.gosentepay.com';
  const trimmed = (raw || '').trim();
  if (!trimmed) return fallback;
  try {
    const u = new URL(/^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
    if (u.protocol === 'https:' && (u.hostname === 'api.gosentepay.com' || u.hostname.endsWith('.gosentepay.com'))) {
      return `https://${u.hostname}`;
    }
  } catch {
    // Fall through
  }
  return fallback;
}

export function validateIntesaPayUrl(raw?: string, mode: PaymentMode = 'test'): string {
  const fallback = mode === 'live' ? 'https://api.intesapay.io' : 'https://api-test.intesapay.io';
  const trimmed = (raw || '').trim();
  if (!trimmed) return fallback;
  try {
    const u = new URL(/^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
    if (u.protocol === 'https:' && (u.hostname === 'intesapay.io' || u.hostname.endsWith('.intesapay.io'))) {
      return u.origin;
    }
  } catch {
    // Fall through
  }
  return fallback;
}

async function fetchJsonWithTimeout(url: string, init: RequestInit, timeoutMs = 18000): Promise<{ status: number; ok: boolean; data: Record<string, unknown>; rawText: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...init, signal: controller.signal });
    const rawText = await res.text().catch(() => '');
    let data: Record<string, unknown> = {};
    try {
      data = rawText ? (JSON.parse(rawText) as Record<string, unknown>) : {};
    } catch {
      data = {};
    }
    return { status: res.status, ok: res.ok, data, rawText };
  } finally {
    clearTimeout(timer);
  }
}

export async function requestGosentePayToken(cfg: GosentePayConfig): Promise<string> {
  const apiKey = cfg.apiKey.trim();
  if (!apiKey || apiKey.length < 6) {
    throw new Error('GosentePay API Key is not configured.');
  }
  const baseUrl = validateGosentePayUrl(cfg.baseUrl);
  const { status, ok, data } = await fetchJsonWithTimeout(`${baseUrl}/v1/authorization_token`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({ api_key: apiKey }),
  }, 15000);
  const nested = (data.data && typeof data.data === 'object' ? data.data : {}) as Record<string, unknown>;
  const token = String(data.token || data.access_token || nested.token || nested.access_token || '').trim();
  const statusLower = String(data.status || '').toLowerCase();
  if (!ok || statusLower === 'error' || statusLower === 'failed' || data.success === false || !token) {
    throw new Error(String(data.message || data.error || nested.message || `GosentePay auth failed (HTTP ${status})`));
  }
  return token;
}

export async function submitGosentePayDeposit(
  cfg: GosentePayConfig,
  token: string,
  params: { phone: string; amount: number; email: string; ref: string; callbackUrl: string }
): Promise<{ ok: boolean; ref: string; message: string; transactionId?: string }> {
  if (!cfg.secretKey.trim()) throw new Error('GosentePay Secret Key is not configured.');
  const amountInt = Math.round(Number(params.amount || 0));
  if (!Number.isFinite(amountInt) || amountInt < 500) {
    throw new Error('Minimum amount for GosentePay is UGX 500.');
  }
  const cleanPhone = normalizeUgandaPhone(params.phone);
  if (cleanPhone.length < 9) throw new Error('Enter a valid Ugandan phone number.');
  const baseUrl = validateGosentePayUrl(cfg.baseUrl);
  const { status, ok, data } = await fetchJsonWithTimeout(`${baseUrl}/v1/deposit`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      secret_key: cfg.secretKey.trim(),
      phone: cleanPhone,
      amount: amountInt,
      email: params.email,
      ref: params.ref,
      callback: params.callbackUrl,
      currency: 'UGX',
    }),
  }, 20000);
  const nested = (data.data && typeof data.data === 'object' ? data.data : {}) as Record<string, unknown>;
  const st = String(data.status || nested.status || '').toLowerCase();
  if (!ok || st === 'error' || st === 'failed' || data.success === false) {
    throw new Error(String(data.message || data.error || nested.message || `GosentePay deposit failed (HTTP ${status})`));
  }
  return {
    ok: true,
    ref: String(data.ref || nested.ref || params.ref),
    message: String(data.message || nested.message || 'STK push sent to phone. Enter your Mobile Money PIN to confirm.'),
    transactionId: String(data.transaction_id || data.id || nested.transaction_id || nested.id || '').trim() || undefined,
  };
}

export async function checkGosentePayStatus(
  cfg: GosentePayConfig,
  token: string,
  ref: string
): Promise<{ verified: boolean; completed: boolean; failed: boolean; amount: number; statusText: string; transactionId: string }> {
  const baseUrl = validateGosentePayUrl(cfg.baseUrl);
  try {
    const { ok, data, status } = await fetchJsonWithTimeout(`${baseUrl}/v1/transaction-status`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ ref }),
    }, 12000);
    if (!ok) {
      return { verified: false, completed: false, failed: false, amount: 0, statusText: `HTTP ${status}`, transactionId: '' };
    }
    const nested = (data.data && typeof data.data === 'object' ? data.data : {}) as Record<string, unknown>;
    const st = String(nested.status || data.transaction_status || data.status || '').toLowerCase();
    return {
      verified: true,
      completed: ['successful', 'completed', 'success', 'paid'].includes(st),
      failed: ['failed', 'cancelled', 'canceled', 'error', 'rejected'].includes(st),
      amount: Number(nested.amount ?? data.amount ?? 0),
      statusText: st || 'pending',
      transactionId: String(nested.transaction_id || data.transaction_id || nested.id || data.id || '').trim(),
    };
  } catch {
    return { verified: false, completed: false, failed: false, amount: 0, statusText: 'unreachable', transactionId: '' };
  }
}

function buildIntesaHeaders(cfg: IntesaPayConfig, extra: Record<string, string> = {}): Record<string, string> {
  const headers: Record<string, string> = {
    'X-API-Key': cfg.apiKey.trim(),
    Accept: 'application/json',
    ...extra,
  };
  if (cfg.externalMerchantId.trim().startsWith('acct_')) {
    headers['X-Account-Id'] = cfg.externalMerchantId.trim();
  }
  return headers;
}

export async function verifyIntesaPayWebhookSignature(
  rawBody: string,
  signatureHeader: string,
  signingKey: string,
  timestampHeader = ''
): Promise<boolean> {
  const key = signingKey.trim();
  const headerVal = signatureHeader.trim();
  if (!key || !headerVal || !rawBody) return false;

  const expectedHex = await hmacSha256Hex(key, rawBody);
  const expectedB64 = await hmacSha256Base64(key, rawBody);
  const cleaned = headerVal.replace(/^sha256=/i, '').trim();
  if (timingSafeEqualStr(cleaned.toLowerCase(), expectedHex.toLowerCase()) || timingSafeEqualStr(cleaned, expectedB64)) {
    return true;
  }

  const tsHdr = timestampHeader.trim();
  if (tsHdr) {
    const signedHdrPayload = `${tsHdr}.${rawBody}`;
    const hdrHex = await hmacSha256Hex(key, signedHdrPayload);
    const hdrB64 = await hmacSha256Base64(key, signedHdrPayload);
    if (timingSafeEqualStr(cleaned.toLowerCase(), hdrHex.toLowerCase()) || timingSafeEqualStr(cleaned, hdrB64)) {
      return true;
    }
  }

  const parts = headerVal.split(',').map((p) => p.trim());
  const tPart = parts.find((p) => p.startsWith('t='));
  const v1Parts = parts.filter((p) => p.startsWith('v1=') || p.startsWith('s='));
  if (tPart && v1Parts.length > 0) {
    const signedPayload = `${tPart.slice(2)}.${rawBody}`;
    const tsHex = await hmacSha256Hex(key, signedPayload);
    const tsB64 = await hmacSha256Base64(key, signedPayload);
    for (const v1 of v1Parts) {
      const sig = v1.replace(/^(v1|s)=/i, '').trim();
      if (timingSafeEqualStr(sig.toLowerCase(), tsHex.toLowerCase()) || timingSafeEqualStr(sig, tsB64)) {
        return true;
      }
    }
  }
  return false;
}

export async function testIntesaPayConnection(
  cfg: IntesaPayConfig
): Promise<{ ok: boolean; message: string; details?: string }> {
  if (!cfg.apiKey.trim() || cfg.apiKey.trim().length < 8) {
    return { ok: false, message: 'IntesaPay API Key (intesapay_...) is required.' };
  }
  const baseUrl = validateIntesaPayUrl(cfg.baseUrl, cfg.mode);
  const merchantId = cfg.externalMerchantId.trim();
  const urls = [
    ...(merchantId ? [`${baseUrl}/api/v1/merchants/${encodeURIComponent(merchantId)}`] : []),
    `${baseUrl}/api/v1/merchants`,
    `${baseUrl}/api/v1/payments?limit=1`,
  ];
  let lastStatus = 0;
  let lastMsg = '';
  for (const url of urls) {
    try {
      const { status, ok, data } = await fetchJsonWithTimeout(
        url,
        { method: 'GET', headers: buildIntesaHeaders(cfg) },
        12000
      );
      lastStatus = status;
      lastMsg = String(data.message || data.error || data.detail || '').trim();
      if (status === 401) {
        return { ok: false, message: 'IntesaPay rejected your API Key (Unauthorized).', details: lastMsg || 'HTTP 401' };
      }
      if (ok) {
        const nested = (data.data && typeof data.data === 'object' ? data.data : data) as Record<string, unknown>;
        const st = String(nested.merchantStatus || nested.status || '').toUpperCase();
        return {
          ok: true,
          message: `Connected to IntesaPay (${cfg.mode.toUpperCase()})!${st ? ` Status: ${st}.` : ''}`,
          details: `Verified via ${new URL(url).pathname} (HTTP ${status})`,
        };
      }
      if (status === 404) continue;
    } catch (e) {
      lastMsg = e instanceof Error ? e.message : 'Network error';
    }
  }
  return {
    ok: false,
    message: lastMsg || `Could not verify IntesaPay (${cfg.mode.toUpperCase()}) connection (HTTP ${lastStatus}).`,
  };
}

export async function submitIntesaPayCollection(
  cfg: IntesaPayConfig,
  params: { phone: string; amount: number; email: string; name?: string; ref: string; narration: string }
): Promise<{ ok: boolean; ref: string; message: string; transactionId?: string; redirectUrl?: string }> {
  if (!cfg.apiKey.trim()) throw new Error('IntesaPay API Key is not configured.');
  const amountInt = Math.round(Number(params.amount || 0));
  if (!Number.isFinite(amountInt) || amountInt < 500) {
    throw new Error('Minimum amount for IntesaPay is UGX 500.');
  }
  const msisdn = formatUgandaE164(params.phone);
  if (msisdn.replace(/\D+/g, '').length < 11) {
    throw new Error('Enter a valid Ugandan mobile money number (e.g. +256770XXXXXX).');
  }
  const baseUrl = validateIntesaPayUrl(cfg.baseUrl, cfg.mode);
  const payload: Record<string, unknown> = {
    ...(cfg.externalMerchantId.trim() ? { externalMerchantId: cfg.externalMerchantId.trim() } : {}),
    merchantReference: params.ref,
    amount: amountInt,
    currency: 'UGX',
    msisdn,
    narration: params.narration.slice(0, 140),
  };

  const { status, ok, data } = await fetchJsonWithTimeout(`${baseUrl}/api/v1/payments/mobile-money/collect`, {
    method: 'POST',
    headers: buildIntesaHeaders(cfg, {
      'Content-Type': 'application/json',
      'Idempotency-Key': params.ref,
    }),
    body: JSON.stringify(payload),
  }, 25000);

  const nested = (data.data && typeof data.data === 'object' ? data.data : {}) as Record<string, unknown>;
  const st = String(data.status || nested.status || '').toLowerCase();
  if (!ok || ['error', 'failed', 'cancelled', 'rejected'].includes(st) || data.success === false) {
    throw new Error(String(data.message || data.error || nested.message || `IntesaPay request failed (HTTP ${status}).`));
  }
  return {
    ok: true,
    ref: params.ref,
    message: String(data.message || nested.message || 'Payment prompt sent to your phone. Enter your Mobile Money PIN to confirm.'),
    transactionId: String(data.reference || data.paymentReference || nested.reference || nested.paymentReference || data.id || nested.id || '').trim() || undefined,
    redirectUrl: String(data.redirectUrl || data.checkoutUrl || data.paymentUrl || nested.redirectUrl || nested.checkoutUrl || nested.paymentUrl || '').trim() || undefined,
  };
}

export async function checkIntesaPayStatus(
  cfg: IntesaPayConfig,
  reference: string
): Promise<{ verified: boolean; completed: boolean; failed: boolean; amount: number; statusText: string; transactionId: string }> {
  const cleanRef = reference.trim();
  if (!cleanRef) return { verified: false, completed: false, failed: false, amount: 0, statusText: 'missing', transactionId: '' };
  const baseUrl = validateIntesaPayUrl(cfg.baseUrl, cfg.mode);
  try {
    const { ok, status, data } = await fetchJsonWithTimeout(`${baseUrl}/api/v1/payments/${encodeURIComponent(cleanRef)}`, {
      method: 'GET',
      headers: buildIntesaHeaders(cfg),
    }, 12000);
    if (!ok) {
      return { verified: false, completed: false, failed: false, amount: 0, statusText: `HTTP ${status}`, transactionId: '' };
    }
    const nested = (data.data && typeof data.data === 'object' ? data.data : {}) as Record<string, unknown>;
    const st = String(nested.status || data.status || nested.paymentStatus || data.paymentStatus || '').toLowerCase();
    return {
      verified: true,
      completed: ['successful', 'completed', 'success', 'paid'].includes(st),
      failed: ['failed', 'cancelled', 'canceled', 'error', 'rejected', 'expired'].includes(st),
      amount: Number(nested.amount ?? data.amount ?? 0),
      statusText: st || 'pending',
      transactionId: String(nested.reference || data.reference || nested.id || data.id || cleanRef).trim(),
    };
  } catch {
    return { verified: false, completed: false, failed: false, amount: 0, statusText: 'unreachable', transactionId: '' };
  }
}
