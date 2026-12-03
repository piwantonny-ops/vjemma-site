-- SQL Schema for VJ EMMA - TRUE LIGHT PRODUCTION (Vercel + Node SQLite)

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  role TEXT NOT NULL DEFAULT 'customer',
  name TEXT DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  password_hash TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'approved',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_users_role
  ON users (role);

CREATE INDEX IF NOT EXISTS idx_users_email
  ON users (email);

CREATE INDEX IF NOT EXISTS idx_users_phone
  ON users (phone);

CREATE TABLE IF NOT EXISTS payment_requests (
  id TEXT PRIMARY KEY,
  client_name TEXT,
  client_phone TEXT NOT NULL,
  email TEXT DEFAULT '',
  plan TEXT NOT NULL,
  amount REAL NOT NULL DEFAULT 0,
  days INTEGER NOT NULL DEFAULT 1,
  method TEXT NOT NULL DEFAULT 'momo_pay',
  status TEXT NOT NULL DEFAULT 'pending',
  expiry INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_payment_requests_created_at
  ON payment_requests (created_at DESC);

CREATE TABLE IF NOT EXISTS movies (
  id TEXT PRIMARY KEY,
  category TEXT NOT NULL DEFAULT '',
  genre TEXT NOT NULL DEFAULT '',
  data TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_movies_category
  ON movies (category);

CREATE INDEX IF NOT EXISTS idx_movies_genre
  ON movies (genre);

CREATE INDEX IF NOT EXISTS idx_movies_created_at
  ON movies (created_at DESC);

CREATE TABLE IF NOT EXISTS site_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
