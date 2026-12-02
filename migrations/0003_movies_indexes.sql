-- Migration 0003: Add category & genre columns and D1 performance indexes on movies
-- Indexes support fast paginated & filtered queries without full-table scans.

ALTER TABLE movies ADD COLUMN category TEXT NOT NULL DEFAULT '';
ALTER TABLE movies ADD COLUMN genre TEXT NOT NULL DEFAULT '';

CREATE INDEX IF NOT EXISTS idx_movies_category
  ON movies (category);

CREATE INDEX IF NOT EXISTS idx_movies_genre
  ON movies (genre);

CREATE INDEX IF NOT EXISTS idx_movies_created_at
  ON movies (created_at DESC);
