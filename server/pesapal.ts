export type PesapalEnv = 'sandbox' | 'live';

export interface PesapalConfig {
  consumerKey: string;
  consumerSecret: string;
  ipnId: string;
  environment: PesapalEnv;
}

export function normalizePesapalEnv(raw?: string): PesapalEnv {
  return String(raw || '').trim().toLowerCase() === 'live' ? 'live' : 'sandbox';
}

export function getPesapalBaseUrl(env: PesapalEnv): string {
  return env === 'live' ? 'https://pay.pesapal.com/v3' : 'https://cybqa.pesapal.com/pesapalv3';
}

export function validatePesapalConfig(
  cfg: Partial<PesapalConfig>,
  opts: { requireIpnId?: boolean } = {}
): string | null {
  const key = (cfg.consumerKey || '').trim();
  const secret = (cfg.consumerSecret || '').trim();
  const ipn = (cfg.ipnId || '').trim();
  if (!key || key.length < 8) {
    return '1. Pesapal Consumer Key is required (Pesapal Dashboard > My Apps).';
  }
  if (!secret || secret.length < 8) {
    return '2. Pesapal Consumer Secret is required (Pesapal Dashboard > My Apps).';
  }
  if (opts.requireIpnId && (!ipn || ipn.length < 8)) {
    return '3. Pesapal IPN ID is required (click Test Pesapal Connection or paste from IPN Settings).';
  }
  return null;
}

export async function requestPesapalToken(cfg: PesapalConfig): Promise<string> {
  const baseUrl = getPesapalBaseUrl(normalizePesapalEnv(cfg.environment));
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);

  try {
    const res = await fetch(`${baseUrl}/api/Auth/RequestToken`, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        consumer_key: cfg.consumerKey.trim(),
        consumer_secret: cfg.consumerSecret.trim(),
      }),
      signal: controller.signal,
    });

    const data = (await res.json().catch(() => ({}))) as {
      token?: string;
      message?: string;
      error?: { message?: string; code?: string };
    };

    if (!res.ok || !data.token) {
      const msg =
        data.error?.message ||
        data.message ||
        `Pesapal authentication failed (HTTP ${res.status}). Check Consumer Key, Secret, and Sandbox/Live setting.`;
      throw new Error(msg);
    }

    return data.token;
  } finally {
    clearTimeout(timer);
  }
}

export async function registerPesapalIpn(
  cfg: PesapalConfig,
  token: string,
  ipnUrl: string
): Promise<{ ipnId: string; url: string }> {
  const baseUrl = getPesapalBaseUrl(normalizePesapalEnv(cfg.environment));
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);

  try {
    const res = await fetch(`${baseUrl}/api/URLSetup/RegisterIPN`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        url: ipnUrl,
        ipn_notification_type: 'GET',
      }),
      signal: controller.signal,
    });

    const data = (await res.json().catch(() => ({}))) as {
      ipn_id?: string;
      url?: string;
      error?: { message?: string };
    };

    if (!res.ok || !data.ipn_id) {
      throw new Error(
        data.error?.message || `Could not register Pesapal IPN URL (HTTP ${res.status}).`
      );
    }

    return {
      ipnId: data.ipn_id,
      url: data.url || ipnUrl,
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function submitPesapalOrder(
  cfg: PesapalConfig,
  token: string,
  order: {
    merchantReference: string;
    amount: number;
    currency?: string;
    description: string;
    callbackUrl: string;
    phoneNumber?: string;
    emailAddress?: string;
    firstName?: string;
  }
): Promise<{
  orderTrackingId: string;
  merchantReference: string;
  redirectUrl: string;
}> {
  const baseUrl = getPesapalBaseUrl(normalizePesapalEnv(cfg.environment));
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);

  try {
    const res = await fetch(`${baseUrl}/api/Transactions/SubmitOrderRequest`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        id: order.merchantReference,
        currency: order.currency || 'UGX',
        amount: Math.round(Number(order.amount || 0)),
        description: order.description.slice(0, 100),
        callback_url: order.callbackUrl,
        notification_id: cfg.ipnId.trim(),
        billing_address: {
          email_address: order.emailAddress || '',
          phone_number: order.phoneNumber || '',
          country_code: 'UG',
          first_name: order.firstName || 'Customer',
          last_name: '',
        },
      }),
      signal: controller.signal,
    });

    const data = (await res.json().catch(() => ({}))) as {
      order_tracking_id?: string;
      merchant_reference?: string;
      redirect_url?: string;
      error?: { message?: string; code?: string };
    };

    if (!res.ok || !data.redirect_url || !data.order_tracking_id) {
      throw new Error(
        data.error?.message || `Pesapal order creation failed (HTTP ${res.status}).`
      );
    }

    return {
      orderTrackingId: data.order_tracking_id,
      merchantReference: data.merchant_reference || order.merchantReference,
      redirectUrl: data.redirect_url,
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function getPesapalTransactionStatus(
  cfg: PesapalConfig,
  token: string,
  orderTrackingId: string
): Promise<{
  completed: boolean;
  failed: boolean;
  statusDescription: string;
  amount: number;
  currency: string;
  merchantReference: string;
  paymentMethod: string;
  confirmationCode: string;
}> {
  const baseUrl = getPesapalBaseUrl(normalizePesapalEnv(cfg.environment));
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);

  try {
    const res = await fetch(
      `${baseUrl}/api/Transactions/GetTransactionStatus?orderTrackingId=${encodeURIComponent(orderTrackingId)}`,
      {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
        },
        signal: controller.signal,
      }
    );

    const data = (await res.json().catch(() => ({}))) as {
      status_code?: number;
      payment_status_description?: string;
      amount?: number;
      currency?: string;
      merchant_reference?: string;
      payment_method?: string;
      confirmation_code?: string;
      error?: { message?: string };
    };

    if (!res.ok) {
      throw new Error(
        data.error?.message || `Could not check Pesapal payment status (HTTP ${res.status}).`
      );
    }

    const desc = String(data.payment_status_description || '').trim();
    const code = Number(data.status_code);
    const completed = code === 1 || desc.toLowerCase() === 'completed';
    const failed =
      code === 2 ||
      code === 3 ||
      desc.toLowerCase() === 'failed' ||
      desc.toLowerCase() === 'reversed' ||
      desc.toLowerCase() === 'invalid';

    return {
      completed,
      failed,
      statusDescription: desc || (completed ? 'Completed' : 'Pending'),
      amount: Number(data.amount || 0),
      currency: String(data.currency || 'UGX'),
      merchantReference: String(data.merchant_reference || ''),
      paymentMethod: String(data.payment_method || ''),
      confirmationCode: String(data.confirmation_code || ''),
    };
  } finally {
    clearTimeout(timer);
  }
}
