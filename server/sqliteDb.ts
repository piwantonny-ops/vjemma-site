import fs from 'fs';
import { createRequire } from 'module';
import path from 'path';

interface SqliteStatement {
  get: (...params: unknown[]) => unknown;
  all: (...params: unknown[]) => unknown[];
  run: (...params: unknown[]) => { changes?: number; lastInsertRowid?: number | bigint };
}

interface SqliteDatabase {
  exec: (sql: string) => void;
  prepare: (sql: string) => SqliteStatement;
}

const require = createRequire(import.meta.url);

let dbInstance: SqliteDatabase | null = null;
let dbInitTried = false;

export function isSqliteEnabled(): boolean {
  if (process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME) {
    return false;
  }
  return getDb() !== null;
}

export function resolveSqliteDbPath(): string {
  const baseDir =
    process.env.STORE_DATA_DIR && process.env.STORE_DATA_DIR.trim()
      ? path.resolve(process.env.STORE_DATA_DIR.trim())
      : path.resolve(process.cwd(), '.data', 'vjemma_store');
  return path.join(baseDir, 'vjemma.db');
}

function getDb(): SqliteDatabase | null {
  if (dbInitTried) return dbInstance;
  dbInitTried = true;

  if (process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME) {
    return null;
  }

  try {
    const sqliteMod = require('node:sqlite') as {
      DatabaseSync?: new (location: string) => SqliteDatabase;
    };
    if (!sqliteMod?.DatabaseSync) return null;

    const dbPath = resolveSqliteDbPath();
    const dir = path.dirname(dbPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }

    const db = new sqliteMod.DatabaseSync(dbPath);
    db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      PRAGMA foreign_keys = ON;
    `);

    const schemaPath = path.resolve(process.cwd(), 'schema.sql');
    if (fs.existsSync(schemaPath)) {
      const schemaSql = fs.readFileSync(schemaPath, 'utf8');
      if (schemaSql.trim()) {
        db.exec(schemaSql);
      }
    }

    db.exec(`
      CREATE TABLE IF NOT EXISTS kv_docs (
        doc_key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS watch_progress (
        owner_key TEXT NOT NULL,
        media_key TEXT NOT NULL,
        time_sec REAL NOT NULL DEFAULT 0,
        duration_sec REAL NOT NULL DEFAULT 0,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (owner_key, media_key)
      );

      CREATE TABLE IF NOT EXISTS user_cart (
        owner_key TEXT PRIMARY KEY,
        data TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS pesapal_pending (
        owner_key TEXT PRIMARY KEY,
        data TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS upload_resumes (
        fingerprint TEXT PRIMARY KEY,
        data TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );
    `);

    dbInstance = db;
    return dbInstance;
  } catch {
    dbInstance = null;
    return null;
  }
}

export function getKvDoc<T>(docKey: string): T | null {
  const db = getDb();
  if (!db) return null;
  try {
    const row = db
      .prepare('SELECT value FROM kv_docs WHERE doc_key = ?')
      .get(docKey) as { value?: string } | undefined;
    if (!row?.value) return null;
    return JSON.parse(row.value) as T;
  } catch {
    return null;
  }
}

export function setKvDoc(docKey: string, value: unknown): boolean {
  const db = getDb();
  if (!db) return false;
  try {
    const json = JSON.stringify(value);
    db.prepare(
      `INSERT INTO kv_docs (doc_key, value, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(doc_key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
    ).run(docKey, json, Date.now());
    return true;
  } catch {
    return false;
  }
}

export function syncUsersSql(
  users: {
    id: string;
    role: string;
    name?: string;
    email?: string;
    phone?: string;
    passwordHash?: string;
    status?: string;
    createdAt?: string;
    updatedAt?: string;
  }[]
): void {
  const db = getDb();
  if (!db) return;
  try {
    db.exec('BEGIN');
    db.prepare('DELETE FROM users').run();
    const stmt = db.prepare(
      `INSERT INTO users (id, role, name, email, phone, password_hash, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const nowIso = new Date().toISOString();
    for (const u of users) {
      stmt.run(
        String(u.id),
        String(u.role || 'customer'),
        String(u.name || ''),
        String(u.email || ''),
        String(u.phone || ''),
        String(u.passwordHash || ''),
        String(u.status || 'approved'),
        String(u.createdAt || nowIso),
        String(u.updatedAt || nowIso)
      );
    }
    db.exec('COMMIT');
  } catch {
    try {
      db.exec('ROLLBACK');
    } catch {
      // Ignore
    }
  }
}

export function syncPaymentsSql(
  rows: {
    id: string;
    client_name?: string | null;
    client_phone?: string;
    email?: string;
    plan?: string;
    amount?: number;
    days?: number;
    method?: string;
    status?: string;
    expiry?: number;
    created_at?: string;
  }[]
): void {
  const db = getDb();
  if (!db) return;
  try {
    db.exec('BEGIN');
    db.prepare('DELETE FROM payment_requests').run();
    const stmt = db.prepare(
      `INSERT INTO payment_requests (id, client_name, client_phone, email, plan, amount, days, method, status, expiry, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const nowIso = new Date().toISOString();
    for (const r of rows) {
      stmt.run(
        String(r.id),
        r.client_name ? String(r.client_name) : null,
        String(r.client_phone || ''),
        String(r.email || ''),
        String(r.plan || 'Subscription'),
        Number(r.amount || 0),
        Math.max(1, Number(r.days || 1)),
        String(r.method || 'momo_pay'),
        String(r.status || 'pending'),
        Number(r.expiry || 0),
        String(r.created_at || nowIso)
      );
    }
    db.exec('COMMIT');
  } catch {
    try {
      db.exec('ROLLBACK');
    } catch {
      // Ignore
    }
  }
}

export function syncMoviesSql(movies: Record<string, unknown>[]): void {
  const db = getDb();
  if (!db) return;
  try {
    db.exec('BEGIN');
    db.prepare('DELETE FROM movies').run();
    const stmt = db.prepare(
      `INSERT INTO movies (id, category, genre, data, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    );
    const nowIso = new Date().toISOString();
    for (const m of movies) {
      const id = String(m.id || '').trim();
      if (!id) continue;
      stmt.run(
        id,
        String(m.category || ''),
        String(m.genre || ''),
        JSON.stringify(m),
        nowIso,
        nowIso
      );
    }
    db.exec('COMMIT');
  } catch {
    try {
      db.exec('ROLLBACK');
    } catch {
      // Ignore
    }
  }
}

export function syncSettingsSql(settings: Record<string, unknown>): void {
  const db = getDb();
  if (!db) return;
  try {
    const nowIso = new Date().toISOString();
    db.prepare(
      `INSERT INTO site_settings (key, value, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
    ).run('public_settings', JSON.stringify(settings), nowIso);
  } catch {
    // Ignore
  }
}

export function getWatchProgress(
  ownerKey: string,
  mediaKey: string
): { timeSec: number; durationSec: number; updatedAt: number } | null {
  const db = getDb();
  if (!db) return null;
  try {
    const row = db
      .prepare(
        'SELECT time_sec, duration_sec, updated_at FROM watch_progress WHERE owner_key = ? AND media_key = ?'
      )
      .get(ownerKey, mediaKey) as
      | { time_sec?: number; duration_sec?: number; updated_at?: number }
      | undefined;
    if (!row) return null;
    return {
      timeSec: Number(row.time_sec || 0),
      durationSec: Number(row.duration_sec || 0),
      updatedAt: Number(row.updated_at || 0),
    };
  } catch {
    return null;
  }
}

export function setWatchProgress(
  ownerKey: string,
  mediaKey: string,
  timeSec: number,
  durationSec: number
): boolean {
  const db = getDb();
  if (!db) return false;
  try {
    if (durationSec > 0 && timeSec >= durationSec - 12) {
      db.prepare('DELETE FROM watch_progress WHERE owner_key = ? AND media_key = ?').run(
        ownerKey,
        mediaKey
      );
      return true;
    }
    db.prepare(
      `INSERT INTO watch_progress (owner_key, media_key, time_sec, duration_sec, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(owner_key, media_key) DO UPDATE SET
         time_sec = excluded.time_sec,
         duration_sec = excluded.duration_sec,
         updated_at = excluded.updated_at`
    ).run(ownerKey, mediaKey, timeSec, durationSec, Date.now());
    return true;
  } catch {
    return false;
  }
}

export function getUserCart<T>(ownerKey: string): T | null {
  const db = getDb();
  if (!db) return null;
  try {
    const row = db
      .prepare('SELECT data FROM user_cart WHERE owner_key = ?')
      .get(ownerKey) as { data?: string } | undefined;
    if (!row?.data) return null;
    return JSON.parse(row.data) as T;
  } catch {
    return null;
  }
}

export function setUserCart(ownerKey: string, data: unknown): boolean {
  const db = getDb();
  if (!db) return false;
  try {
    db.prepare(
      `INSERT INTO user_cart (owner_key, data, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(owner_key) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`
    ).run(ownerKey, JSON.stringify(data), Date.now());
    return true;
  } catch {
    return false;
  }
}

export function getPesapalPending<T>(ownerKey: string): T | null {
  const db = getDb();
  if (!db) return null;
  try {
    const row = db
      .prepare('SELECT data FROM pesapal_pending WHERE owner_key = ?')
      .get(ownerKey) as { data?: string } | undefined;
    if (!row?.data) return null;
    return JSON.parse(row.data) as T;
  } catch {
    return null;
  }
}

export function setPesapalPending(ownerKey: string, data: unknown): boolean {
  const db = getDb();
  if (!db) return false;
  try {
    db.prepare(
      `INSERT INTO pesapal_pending (owner_key, data, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(owner_key) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`
    ).run(ownerKey, JSON.stringify(data), Date.now());
    return true;
  } catch {
    return false;
  }
}

export function deletePesapalPending(ownerKey: string): boolean {
  const db = getDb();
  if (!db) return false;
  try {
    db.prepare('DELETE FROM pesapal_pending WHERE owner_key = ?').run(ownerKey);
    return true;
  } catch {
    return false;
  }
}

export function getUploadResume<T>(fingerprint: string): T | null {
  const db = getDb();
  if (!db) return null;
  try {
    const cutoff = Date.now() - 48 * 60 * 60 * 1000;
    db.prepare('DELETE FROM upload_resumes WHERE updated_at < ?').run(cutoff);
    const row = db
      .prepare('SELECT data FROM upload_resumes WHERE fingerprint = ?')
      .get(fingerprint) as { data?: string } | undefined;
    if (!row?.data) return null;
    return JSON.parse(row.data) as T;
  } catch {
    return null;
  }
}

export function setUploadResume(fingerprint: string, data: unknown): boolean {
  const db = getDb();
  if (!db) return false;
  try {
    db.prepare(
      `INSERT INTO upload_resumes (fingerprint, data, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(fingerprint) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`
    ).run(fingerprint, JSON.stringify(data), Date.now());
    return true;
  } catch {
    return false;
  }
}

export function deleteUploadResume(fingerprint: string): boolean {
  const db = getDb();
  if (!db) return false;
  try {
    db.prepare('DELETE FROM upload_resumes WHERE fingerprint = ?').run(fingerprint);
    return true;
  } catch {
    return false;
  }
}
