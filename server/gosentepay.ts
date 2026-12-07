export type GosentePayMode = 'test' | 'live';

export interface GosentePayConfig {
  apiKey: string;
  secretKey: string;
  callbackUrl: string;
  baseUrl: string;
  mode: GosentePayMode;
}

export const DEFAULT_GOSENTEPAY_BASE_URL = 'https://api.gosentepay.com';
export const DEFAULT_GOSENTEPAY_CALLBACK_URL = 'https://vjemma.site/api/gosentepay/callback';

export function normalizeGosentePayMode(raw?: unknown): GosentePayMode {
  return String(raw || '').trim().toLowerCase() === 'live' ? 'live' : 'test';
}

export function validateGosentePayBaseUrl(
  raw?: unknown
): { ok: true; baseUrl: string; displayHost: string } | { ok: false; error: string } {
  const trimmed = String(raw || '').trim();
  if (!trimmed) {
    return {
      ok: true,
      baseUrl: DEFAULT_GOSENTEPAY_BASE_URL,
      displayHost: 'api.gosentepay.com',
    };
  }

  const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  let parsed: URL;
  try {
    parsed = new URL(withProto);
  } catch {
    return { ok: false, error: 'Base URL must be a valid HTTPS domain (e.g. api.gosentepay.com).' };
  }

  if (parsed.protocol !== 'https:') {
    return { ok: false, error: 'Base URL must use HTTPS (e.g. api.gosentepay.com).' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: 'Base URL must not contain embedded credentials.' };
  }

  const host = parsed.hostname.toLowerCase();
  if (host !== 'api.gosentepay.com' && !host.endsWith('.gosentepay.com')) {
    return {
      ok: false,
      error: 'Base URL host must be api.gosentepay.com (or a valid *.gosentepay.com host).',
    };
  }

  return {
    ok: true,
    baseUrl: `https://${host}`,
    displayHost: host,
  };
}

export function normalizeGosentePayCallbackDisplay(raw?: unknown): string {
  const val = String(raw || '').trim();
  if (!val || val === 'vjemma.site' || val === 'https://vjemma.site' || val === 'http://vjemma.site') {
    return DEFAULT_GOSENTEPAY_CALLBACK_URL;
  }
  const withProto = /^https?:\/\//i.test(val) ? val : `https://${val}`;
  try {
    const u = new URL(withProto);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') {
      return DEFAULT_GOSENTEPAY_CALLBACK_URL;
    }
    const cleanPath = u.pathname && u.pathname !== '/' ? u.pathname : '/api/gosentepay/callback';
    return `${u.origin}${cleanPath}`;
  } catch {
    return DEFAULT_GOSENTEPAY_CALLBACK_URL;
  }
}

export function normalizeUgandaPhone(rawPhone: string): string {
  const digits = String(rawPhone || '').replace(/\D+/g, '');
  if (!digits) return '';
  if (digits.startsWith('256') && digits.length >= 12) {
    return digits.slice(0, 12);
  }
  if (digits.startsWith('0') && digits.length === 10) {
    return `256${digits.slice(1)}`;
  }
  if (digits.length === 9 && digits.startsWith('7')) {
    return `256${digits}`;
  }
  return digits;
}

export function validateGosentePayConfig(
  cfg: Partial<GosentePayConfig>,
  opts: { requireSecretKey?: boolean } = {}
): string | null {
  const apiKey = String(cfg.apiKey || '').trim();
  const secretKey = String(cfg.secretKey || '').trim();
  if (!apiKey || apiKey.length < 6) {
    return 'GosentePay API Key is required.';
  }
  if (opts.requireSecretKey && (!secretKey || secretKey.length < 6)) {
    return 'GosentePay Secret Key is required.';
  }
  const baseCheck = validateGosentePayBaseUrl(cfg.baseUrl);
  if (!baseCheck.ok) {
    return baseCheck.error;
  }
  return null;
}

export async function requestGosentePayToken(cfg: GosentePayConfig): Promise<string> {
  const baseCheck = validateGosentePayBaseUrl(cfg.baseUrl);
  if (!baseCheck.ok) {
    throw new Error(baseCheck.error);
  }
  const apiKey = String(cfg.apiKey || '').trim();
  if (!apiKey || apiKey.length < 6) {
    throw new Error('GosentePay API Key is required.');
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);

  try {
    const res = await fetch(`${baseCheck.baseUrl}/v1/authorization_token`, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        api_key: apiKey,
      }),
      signal: controller.signal,
    });

    const rawText = await res.text().catch(() => '');
    let parsed: Record<string, unknown> = {};
    try {
      parsed = rawText ? (JSON.parse(rawText) as Record<string, unknown>) : {};
    } catch {
      parsed = {};
    }

    const nestedData =
      parsed.data && typeof parsed.data === 'object'
        ? (parsed.data as Record<string, unknown>)
        : {};

    const token = String(
      parsed.token ||
        parsed.access_token ||
        nestedData.token ||
        nestedData.access_token ||
        ''
    ).trim();

    const statusLower = String(parsed.status || '').trim().toLowerCase();
    const isErrorStatus =
      statusLower === 'error' || statusLower === 'failed' || parsed.success === false;

    if (!res.ok || isErrorStatus || !token) {
      const apiMsg = String(parsed.message || parsed.error || nestedData.message || '').trim();
      throw new Error(
        apiMsg || `GosentePay authorization failed (HTTP ${res.status}). Check your API Key.`
      );
    }

    return token;
  } finally {
    clearTimeout(timer);
  }
}

export async function submitGosentePayDeposit(
  cfg: GosentePayConfig,
  token: string,
  params: {
    phone: string;
    amount: number;
    email: string;
    ref: string;
    callbackUrl: string;
  }
): Promise<{
  ok: boolean;
  ref: string;
  message: string;
  transactionId?: string;
}> {
  const baseCheck = validateGosentePayBaseUrl(cfg.baseUrl);
  if (!baseCheck.ok) {
    throw new Error(baseCheck.error);
  }
  const secretKey = String(cfg.secretKey || '').trim();
  if (!secretKey || secretKey.length < 6) {
    throw new Error('GosentePay Secret Key is missing on server. Save it in Admin Settings.');
  }

  const amountInt = Math.round(Number(params.amount || 0));
  if (!Number.isFinite(amountInt) || amountInt < 500) {
    throw new Error('Minimum amount for GosentePay is UGX 500.');
  }

  const cleanPhone = normalizeUgandaPhone(params.phone);
  if (!cleanPhone || cleanPhone.length < 9) {
    throw new Error('Enter a valid Ugandan phone number (e.g. 0770XXXXXX or 256770XXXXXX).');
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20000);

  try {
    const res = await fetch(`${baseCheck.baseUrl}/v1/deposit`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        secret_key: secretKey,
        phone: cleanPhone,
        amount: amountInt,
        email: params.email,
        ref: params.ref,
        callback: params.callbackUrl,
        currency: 'UGX',
      }),
      signal: controller.signal,
    });

    const parsed = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    const nestedData =
      parsed.data && typeof parsed.data === 'object'
        ? (parsed.data as Record<string, unknown>)
        : {};
    const statusLower = String(parsed.status || nestedData.status || '').trim().toLowerCase();
    const isFailed =
      !res.ok || statusLower === 'error' || statusLower === 'failed' || parsed.success === false;

    if (isFailed) {
      const errMsg = String(
        parsed.message || parsed.error || nestedData.message || ''
      ).trim();
      throw new Error(
        errMsg || `GosentePay STK push failed (HTTP ${res.status}). Please check keys and try again.`
      );
    }

    return {
      ok: true,
      ref: String(parsed.ref || nestedData.ref || params.ref),
      message: String(
        parsed.message || nestedData.message || 'STK push sent to phone. Enter your MoMo PIN to confirm.'
      ),
      transactionId: String(
        parsed.transaction_id || parsed.id || nestedData.transaction_id || nestedData.id || ''
      ).trim() || undefined,
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function checkGosentePayTransactionStatus(
  cfg: GosentePayConfig,
  token: string,
  ref: string
): Promise<{
  verified: boolean;
  completed: boolean;
  failed: boolean;
  amount: number;
  currency: string;
  statusText: string;
  transactionId: string;
}> {
  const baseCheck = validateGosentePayBaseUrl(cfg.baseUrl);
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

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);

  try {
    const res = await fetch(`${baseCheck.baseUrl}/v1/transaction-status`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ ref }),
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
      nested.status || parsed.transaction_status || parsed.status || ''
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
      statusStr === 'rejected';

    return {
      verified: true,
      completed,
      failed,
      amount: Number(nested.amount ?? parsed.amount ?? 0),
      currency: String(nested.currency || parsed.currency || 'UGX').toUpperCase(),
      statusText: statusStr || 'pending',
      transactionId: String(
        nested.transaction_id || parsed.transaction_id || nested.id || parsed.id || ''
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
