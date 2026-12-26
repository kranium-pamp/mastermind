-- Task 3.12 (v0.25.0): dashboard config model — w/h widget sizing + custom themes.
-- `widgets.w` (1..4 columns of the 4-col grid) and `widgets.h` (1..3 height
-- units) replace sm|md|wide as the truth; NULL derives from the legacy `size`
-- (sm→1x1, md→2x1, wide→4x2). `size` stays as a derived legacy string.
-- `themes` holds user-authored token palettes; settings.theme may then be
-- 'custom:<id>'. The server applies the same idempotent ALTER/CREATE in
-- migrate016 at every boot — this file documents the shape.
ALTER TABLE widgets ADD COLUMN w INTEGER;
ALTER TABLE widgets ADD COLUMN h INTEGER;

CREATE TABLE IF NOT EXISTS themes (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  tokens     TEXT NOT NULL,
  created_at TEXT NOT NULL
);
