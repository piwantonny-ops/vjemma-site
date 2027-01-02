export interface D1Result<T = Record<string, unknown>> {
  results?: T[];
  success: boolean;
  meta?: Record<string, unknown>;
}

export interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  first<T = Record<string, unknown>>(colName?: string): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<D1Result<T>>;
  run(): Promise<D1Result>;
}

export interface D1Database {
  prepare(query: string): D1PreparedStatement;
  batch<T = unknown>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]>;
  exec(query: string): Promise<{ count: number; duration: number }>;
}

export interface R2HTTPMetadata {
  contentType?: string;
  cacheControl?: string;
  contentDisposition?: string;
}

export interface R2ObjectBody {
  key: string;
  size: number;
  etag: string;
  httpEtag: string;
  httpMetadata?: R2HTTPMetadata;
  body: ReadableStream<Uint8Array>;
  writeHttpMetadata(headers: Headers): void;
}

export interface R2UploadedPart {
  partNumber: number;
  etag: string;
}

export interface R2MultipartUpload {
  key: string;
  uploadId: string;
  uploadPart(partNumber: number, value: ReadableStream<Uint8Array> | ArrayBuffer): Promise<R2UploadedPart>;
  complete(uploadedParts: R2UploadedPart[]): Promise<{ key: string; etag: string }>;
  abort(): Promise<void>;
}

export interface R2Bucket {
  get(
    key: string,
    options?: { range?: { offset?: number; length?: number; suffix?: number } }
  ): Promise<R2ObjectBody | null>;
  head(key: string): Promise<{ key: string; size: number; httpMetadata?: R2HTTPMetadata } | null>;
  put(
    key: string,
    value: ReadableStream<Uint8Array> | ArrayBuffer | ArrayBufferView | string | Blob,
    options?: { httpMetadata?: R2HTTPMetadata }
  ): Promise<{ key: string; etag: string; size: number }>;
  delete(keys: string | string[]): Promise<void>;
  createMultipartUpload(
    key: string,
    options?: { httpMetadata?: R2HTTPMetadata }
  ): Promise<R2MultipartUpload>;
  resumeMultipartUpload(key: string, uploadId: string): R2MultipartUpload;
}

export interface KVNamespace {
  get(key: string, type?: 'text'): Promise<string | null>;
  get<T = unknown>(key: string, type: 'json'): Promise<T | null>;
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
  delete(key: string): Promise<void>;
}

export interface ExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
  passThroughOnException(): void;
}

export interface Env {
  DB: D1Database;
  MEDIA_BUCKET: R2Bucket;
  LEGACY_R2_BUCKET?: R2Bucket;
  SETTINGS_KV: KVNamespace;

  APP_URL?: string;
  ALLOWED_ORIGINS?: string;
  R2_PUBLIC_URL?: string;
  LEGACY_R2_WORKER_URL?: string;
  ADMIN_EMAIL?: string;
  ADMIN_PHONE?: string;
  ADMIN_PASSWORD?: string;
  SESSION_SECRET?: string;
  R2_STORE_SECRET?: string;
  ADMIN_SESSION_SECRET?: string;

  GOSENTEPAY_API_KEY?: string;
  GOSENTEPAY_SECRET_KEY?: string;
  GOSENTEPAY_BASE_URL?: string;
  GOSENTEPAY_MODE?: string;

  INTESAPAY_API_KEY?: string;
  INTESAPAY_MERCHANT_ID?: string;
  INTESAPAY_SIGNING_KEY?: string;
  INTESAPAY_WEBHOOK_SECRET?: string;
  INTENSAPAY_SIGNING_KEY?: string;
  INTESAPAY_BASE_URL?: string;
  INTESAPAY_MODE?: string;
}
