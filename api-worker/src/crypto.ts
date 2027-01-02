const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function toHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

export function fromHex(hex: string): Uint8Array<ArrayBuffer> | null {
  const clean = hex.trim().toLowerCase();
  if (!clean || clean.length % 2 !== 0 || !/^[0-9a-f]+$/.test(clean)) return null;
  const out = new Uint8Array(new ArrayBuffer(clean.length / 2));
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

export function fromBase64(b64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(b64);
  const out = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

export function timingSafeEqualStr(a: string, b: string): boolean {
  const aa = encoder.encode(a);
  const bb = encoder.encode(b);
  if (aa.length === 0 || aa.length !== bb.length) return false;
  let diff = 0;
  for (let i = 0; i < aa.length; i++) {
    diff |= aa[i] ^ bb[i];
  }
  return diff === 0;
}

export function randomToken(byteLen = 32): string {
  const buf = new Uint8Array(byteLen);
  crypto.getRandomValues(buf);
  return toHex(buf);
}

export async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(input));
  return toHex(new Uint8Array(digest));
}

export async function hmacSha256Hex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, encoder.encode(message));
  return toHex(new Uint8Array(sig));
}

export async function hmacSha256Base64(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, encoder.encode(message));
  return toBase64(new Uint8Array(sig));
}

export async function hashPassword(password: string): Promise<string> {
  const salt = new Uint8Array(16);
  crypto.getRandomValues(salt);
  const iterations = 100000;
  const keyMat = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, [
    'deriveBits',
  ]);
  const derived = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations },
    keyMat,
    256
  );
  return `pbkdf2$${iterations}$${toHex(salt)}$${toHex(new Uint8Array(derived))}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  if (!password || !stored) return false;
  const parts = stored.split('$');
  let iterations = 100000;
  let saltHex = '';
  let expectedHex = '';
  if (parts.length === 4 && parts[0] === 'pbkdf2') {
    iterations = Number(parts[1]);
    saltHex = parts[2];
    expectedHex = parts[3];
  } else if (parts.length === 3 && parts[0] === 'pbkdf2') {
    // Legacy server/apiApp.ts format: pbkdf2$<saltHex>$<derivedHex> (100,000 iterations)
    iterations = 100000;
    saltHex = parts[1];
    expectedHex = parts[2];
  } else {
    return false;
  }
  const salt = fromHex(saltHex);
  if (!Number.isFinite(iterations) || iterations < 10000 || !salt || !expectedHex) return false;
  const keyMat = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, [
    'deriveBits',
  ]);
  const derived = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations },
    keyMat,
    256
  );
  return timingSafeEqualStr(toHex(new Uint8Array(derived)), expectedHex.toLowerCase());
}

async function deriveAesKey(secret: string): Promise<CryptoKey> {
  const hash = await crypto.subtle.digest('SHA-256', encoder.encode(`vjemma_kv:${secret}`));
  return crypto.subtle.importKey('raw', hash, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

export async function encryptJsonForKv(payload: unknown, secret?: string): Promise<string> {
  const cleanSecret = (secret || '').trim();
  const plain = JSON.stringify(payload);
  if (cleanSecret.length < 16) return plain;
  const key = await deriveAesKey(cleanSecret);
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  const encrypted = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    encoder.encode(plain)
  );
  return JSON.stringify({
    v: 1,
    enc: 'aes-256-gcm',
    iv: toBase64(iv),
    data: toBase64(new Uint8Array(encrypted)),
  });
}

export async function decryptJsonFromKv<T>(raw: string | null, secret?: string): Promise<T | null> {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (parsed && parsed.enc === 'aes-256-gcm' && typeof parsed.iv === 'string' && typeof parsed.data === 'string') {
      const cleanSecret = (secret || '').trim();
      if (cleanSecret.length < 16) return null;
      const key = await deriveAesKey(cleanSecret);
      const plainBuf = await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: fromBase64(parsed.iv) },
        key,
        fromBase64(parsed.data)
      );
      return JSON.parse(decoder.decode(plainBuf)) as T;
    }
    return parsed as T;
  } catch {
    return null;
  }
}

export function isEncryptedR2Envelope(rawObj: unknown): rawObj is {
  v: 1;
  enc: 'aes-256-gcm';
  storeEnc?: boolean;
  iv: string;
  tag: string;
  data: string;
} {
  if (!rawObj || typeof rawObj !== 'object') return false;
  const o = rawObj as Record<string, unknown>;
  return (
    o.v === 1 &&
    o.enc === 'aes-256-gcm' &&
    typeof o.iv === 'string' &&
    typeof o.tag === 'string' &&
    typeof o.data === 'string'
  );
}

/**
 * Decrypts legacy Node AES-256-GCM envelopes `{ v: 1, enc: 'aes-256-gcm', iv, tag, data }`
 * using Web Crypto (which requires the 16-byte auth tag appended to the ciphertext).
 */
export async function decryptLegacyAesGcmEnvelope<T>(
  rawObj: unknown,
  keyMaterial: Uint8Array<ArrayBuffer>,
  prefix: string
): Promise<T | null> {
  if (!isEncryptedR2Envelope(rawObj)) return null;
  try {
    const prefixBytes = encoder.encode(prefix);
    const combinedKeyInput = new Uint8Array(new ArrayBuffer(prefixBytes.length + keyMaterial.length));
    combinedKeyInput.set(prefixBytes, 0);
    combinedKeyInput.set(keyMaterial, prefixBytes.length);

    const keyHash = await crypto.subtle.digest('SHA-256', combinedKeyInput);
    const cryptoKey = await crypto.subtle.importKey('raw', keyHash, { name: 'AES-GCM' }, false, [
      'decrypt',
    ]);

    const iv = fromBase64(rawObj.iv);
    const cipherBytes = fromBase64(rawObj.data);
    const tagBytes = fromBase64(rawObj.tag);
    const cipherWithTag = new Uint8Array(new ArrayBuffer(cipherBytes.length + tagBytes.length));
    cipherWithTag.set(cipherBytes, 0);
    cipherWithTag.set(tagBytes, cipherBytes.length);

    const plainBuf = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv },
      cryptoKey,
      cipherWithTag
    );
    return JSON.parse(decoder.decode(plainBuf)) as T;
  } catch {
    return null;
  }
}

export function utf8Bytes(str: string): Uint8Array<ArrayBuffer> {
  const encoded = encoder.encode(str);
  const copy = new Uint8Array(new ArrayBuffer(encoded.length));
  copy.set(encoded);
  return copy;
}

export function maskSecret(value?: string): string {
  const s = (value || '').trim();
  if (!s) return '';
  if (s.length <= 6) return '••••••';
  return `${s.slice(0, 4)}••••${s.slice(-4)}`;
}
