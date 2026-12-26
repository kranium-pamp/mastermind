-- Task 3.9 (v0.22.0): multi-page dashboards + app-wide theme setting.
-- `pages` names the pager tabs; widgets.page references pages.id (page 0
-- 'Home' is seeded and always present). `settings` is a small key/value table
-- holding `theme` ('phonebox' | 'amoled' | 'neumorphism' | 'depth').
-- The server applies the same CREATE TABLE IF NOT EXISTS + seed in migrate015
-- at every boot — this file documents the shape.
CREATE TABLE IF NOT EXISTS pages (
  id       INTEGER PRIMARY KEY,
  name     TEXT NOT NULL,
  icon     TEXT NOT NULL DEFAULT '',
  position INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

INSERT OR IGNORE INTO pages (id, name, icon, position) VALUES (0, 'Home', '⌂', 0);
INSERT OR IGNORE INTO settings (key, value) VALUES ('theme', 'phonebox');
