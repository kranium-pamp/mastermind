#!/usr/bin/env node
// DEV-ONLY mock hub for the Mastermind Studio frontend.
//   node studio/dev/mock-server.mjs            → http://127.0.0.1:3999/studio/#t=devtoken
// Serves studio/ as static files and an in-memory API that mirrors the
// v0.25.0/v0.26.0 contract (widgets w/h, themes CRUD, dashboard.yaml,
// templates, layout, fake /widgets/data). Never used in production.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const STUDIO = path.resolve(HERE, '..');
const require = createRequire(import.meta.url);
const yaml = require(path.join(HERE, 'vendor', 'js-yaml.cjs'));
const PORT = Number(process.env.PORT || 3999);

// ---------------------------------------------------------------- fixtures --
const TYPES = [
  { type: 'connection', name: 'Connection', size: 'md', description: 'Hub link status, device id and app version', requires: 'works on this device only', default_config: {} },
  { type: 'actions', name: 'Actions', size: 'wide', description: 'Quick-run buttons from the actions catalog', requires: 'needs hub on the rig', default_config: {} },
  { type: 'fleet', name: 'Fleet', size: 'md', description: 'Online devices with battery and app version', requires: 'needs other devices online', default_config: {} },
  { type: 'system', name: 'System', size: 'md', description: 'Rig uptime, memory, disk and load', requires: 'needs hub on the rig', default_config: {} },
  { type: 'pm2', name: 'PM2', size: 'md', description: 'PM2 process summary (online / total)', requires: 'needs pm2 on the rig', default_config: {} },
  { type: 'docker', name: 'Docker', size: 'sm', description: 'Running vs total containers', requires: 'needs docker on the rig', default_config: {} },
  { type: 'media', name: 'Now playing', size: 'wide', description: 'Now-playing per device with transport controls', requires: 'phone source must be sharing', default_config: {} },
  { type: 'clip', name: 'Clipboard', size: 'wide', description: 'Latest clip from the shared history', requires: 'needs hub clipboard history', default_config: {} },
  { type: 'notifications', name: 'Notifications', size: 'wide', description: 'The last five mirrored notifications', requires: 'needs notification mirror on source', default_config: {} },
  { type: 'processes', name: 'Processes', size: 'wide', description: 'Top processes by CPU with memory (ps)', requires: 'needs hub on the rig', default_config: {} },
  { type: 'clock', name: 'Clock', size: 'md', description: 'Local time and date (rendered on the device)', requires: 'works offline', default_config: {} },
];
const TYPE_MAP = new Map(TYPES.map(t => [t.type, t]));
const SIZE_TO_WH = { sm: { w: 1, h: 1 }, md: { w: 2, h: 1 }, wide: { w: 4, h: 2 } };

const BUILTIN_THEMES = [
  { id: 'phonebox', name: 'PhoneBox', tokens: { bg: '#0B100E', glowA: '#FF4D8F', glowB: '#3DD6C6', card: '#161C19', cardTint: 6, border: '#232B26', text: '#FFFFFF', muted: '#8B938F', accent: '#FF4D8F', cpu: '#FF4D8F', ram: '#B79CFF', net: '#3DD6C6', disk: '#A9C7FF', blur: 70, radius: 24, glass: 65, shadow: 'soft' } },
  { id: 'amoled', name: 'AMOLED', tokens: { bg: '#000000', glowA: '#FF4D8F', glowB: '#3DD6C6', card: '#0A0A0A', cardTint: 4, border: '#1E1E1E', text: '#FFFFFF', muted: '#9A9AA0', accent: '#FF4D8F', cpu: '#FF4D8F', ram: '#B79CFF', net: '#3DD6C6', disk: '#A9C7FF', blur: 60, radius: 24, glass: 60, shadow: 'soft' } },
  { id: 'neumorphism', name: 'Neumorphism', tokens: { bg: '#E6E9EF', glowA: '#3B82F6', glowB: '#7C3AED', card: '#E6E9EF', cardTint: 100, border: '#FFFFFF', text: '#2A2F36', muted: '#5F6673', accent: '#3B82F6', cpu: '#3B82F6', ram: '#7C3AED', net: '#0D9488', disk: '#2563EB', blur: 0, radius: 24, glass: 0, shadow: 'neumorph' } },
  { id: 'depth', name: 'Depth', tokens: { bg: '#0A1224', glowA: '#22D3EE', glowB: '#A78BFA', card: '#0F1B33', cardTint: 12, border: '#2A3A5C', text: '#F8FAFC', muted: '#94A3B8', accent: '#22D3EE', cpu: '#22D3EE', ram: '#A78BFA', net: '#34D399', disk: '#60A5FA', blur: 70, radius: 24, glass: 70, shadow: 'soft' } },
];
const TOKEN_COLORS = ['bg', 'glowA', 'glowB', 'card', 'border', 'text', 'muted', 'accent', 'cpu', 'ram', 'net', 'disk'];
const HEX = /^#[0-9a-fA-F]{6}$/;

function tokensError(t) {
  if (!t || typeof t !== 'object' || Array.isArray(t)) return 'tokens must be an object';
  for (const k of TOKEN_COLORS) if (typeof t[k] !== 'string' || !HEX.test(t[k])) return `tokens.${k} must be #rrggbb`;
  for (const [k, lo, hi] of [['cardTint', 0, 100], ['blur', 0, 80], ['radius', 4, 32], ['glass', 0, 100]]) {
    if (!Number.isInteger(t[k]) || t[k] < lo || t[k] > hi) return `tokens.${k} must be an integer ${lo}..${hi}`;
  }
  if (!['soft', 'none', 'neumorph'].includes(t.shadow)) return "tokens.shadow must be 'soft'|'none'|'neumorph'";
  return null;
}

const db = {
  theme: 'phonebox',
  custom: [],
  pages: [
    { id: 0, name: 'Home', icon: '⌂', position: 0 },
    { id: 1, name: 'Media', icon: '♪', position: 1 },
  ],
  widgets: [],
};
const W = (id, type, title, page, position, w, h, cfg = {}) => ({ id, type, title, page, position, w, h, config: cfg });
db.widgets = [
  W('processes', 'processes', 'Processes', 0, 0, 4, 2, { color: '#FF4D8F', icon: '◈' }),
  W('system', 'system', 'System', 0, 1, 2, 2, { color: '#B79CFF', icon: '▤' }),
  W('pm2', 'pm2', 'PM2', 0, 2, 2, 1, { color: '#3DD6C6', icon: '◎' }),
  W('link', 'connection', 'Link', 0, 3, 2, 1, { color: '#FF4D8F', icon: '⇄' }),
  W('clock', 'clock', 'Clock', 0, 4, 2, 1, { icon: '◷' }),
  W('fleet', 'fleet', 'Fleet', 0, 5, 2, 1, { color: '#3DD6C6', icon: '⇉' }),
  W('docker', 'docker', 'Docker', 0, 6, 1, 1, { color: '#A9C7FF', icon: '⬡' }),
  W('actions', 'actions', 'Actions', 0, 7, 3, 1, { color: '#FF4D8F', icon: '⚡' }),
  W('media', 'media', 'Now playing', 1, 0, 4, 2, { color: '#FF4D8F', icon: '♪' }),
  W('clip', 'clip', 'Clipboard', 1, 1, 2, 1, { color: '#A9C7FF', icon: '⎘' }),
  W('notifications', 'notifications', 'Notifications', 1, 2, 2, 1, { color: '#B79CFF', icon: '◔' }),
  W('clock-2', 'clock', 'Clock', 1, 3, 2, 1, { icon: '◷' }),
];

const TEMPLATES = [
  { id: 'system', name: 'System monitor', description: 'Rig health at a glance: processes, memory, pm2, docker and a clock.', pages: [{ name: 'System', icon: '▤' }], widgets: [
    { type: 'processes', title: 'Processes', page: 0, w: 4, h: 2 }, { type: 'system', title: 'System', page: 0, w: 2, h: 1 },
    { type: 'pm2', title: 'PM2', page: 0, w: 2, h: 1 }, { type: 'docker', title: 'Docker', page: 0, w: 1, h: 1 },
    { type: 'clock', title: 'Clock', page: 0, w: 2, h: 1 } ] },
  { id: 'media', name: 'Media wall', description: 'Now playing, the latest clip and mirrored notifications.', pages: [{ name: 'Media', icon: '♪' }], widgets: [
    { type: 'media', title: 'Now playing', page: 0, w: 4, h: 2 }, { type: 'clip', title: 'Clipboard', page: 0, w: 2, h: 1 },
    { type: 'notifications', title: 'Notifications', page: 0, w: 2, h: 1 }, { type: 'clock', title: 'Clock', page: 0, w: 2, h: 1 } ] },
];

// ------------------------------------------------------------------ helpers --
const nowIso = () => new Date().toISOString();
const slugify = s => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'widget';
const json = (res, code, obj) => { const b = JSON.stringify(obj); res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(b); };
const text = (res, code, body, type = 'text/plain; charset=utf-8') => { res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store' }); res.end(body); };
const widgetJson = w => ({ id: w.id, type: w.type, title: w.title, icon: w.config?.icon || '', color: w.config?.color || '', config: w.config || {}, page: w.page, position: w.position, w: w.w, h: w.h, size: w.w >= 4 ? 'wide' : (w.w === 2 && w.h === 1 ? 'md' : (w.w === 1 && w.h === 1 ? 'sm' : 'custom')) });
const themeJson = t => ({ id: t.id, name: t.name, tokens: t.tokens });
const normWh = (b, def, row) => {
  let w = b.w, h = b.h;
  if (w === undefined && h === undefined) { if (row) return { w: row.w, h: row.h }; const s = SIZE_TO_WH[b.size || def?.size || 'md'] || SIZE_TO_WH.md; return s; }
  w = w === undefined ? (row ? row.w : (SIZE_TO_WH[b.size || def?.size || 'md'] || SIZE_TO_WH.md).w) : w;
  h = h === undefined ? (row ? row.h : (SIZE_TO_WH[b.size || def?.size || 'md'] || SIZE_TO_WH.md).h) : h;
  return { w, h };
};
const whError = ({ w, h }) => (Number.isInteger(w) && w >= 1 && w <= 4 && Number.isInteger(h) && h >= 1 && h <= 3) ? null : 'bad_size';
const configError = c => {
  if (!c || typeof c !== 'object' || Array.isArray(c)) return 'config must be an object';
  if (c.color !== undefined && (typeof c.color !== 'string' || !HEX.test(c.color))) return 'config.color must be #rrggbb';
  if (c.icon !== undefined && (typeof c.icon !== 'string' || [...c.icon.trim()].length > 8)) return 'config.icon must be a short glyph';
  return null;
};

let fake = null;
function fakeData() {
  if (!fake) fake = { mem: Array.from({ length: 30 }, (_, i) => 48 + 14 * Math.sin(i / 5) + Math.random() * 4), load: Array.from({ length: 30 }, () => 0.3 + Math.random() * 0.5), cpu: Array.from({ length: 30 }, () => 22 + Math.random() * 30) };
  fake.mem = [...fake.mem.slice(1), 48 + 14 * Math.sin(Date.now() / 45000) + Math.random() * 5];
  fake.load = [...fake.load.slice(1), 0.3 + Math.random() * 0.6];
  fake.cpu = [...fake.cpu.slice(1), 22 + Math.random() * 32];
  const base = {
    actions: [
      { id: 'restart-rig', label: 'Restart rig', kind: 'shell', target: 'rig', destructive: false },
      { id: 'sync-clips', label: 'Sync clips', kind: 'shell', target: 'hub', destructive: false },
      { id: 'night-mode', label: 'Night mode', kind: 'http', target: 'ha', destructive: false },
      { id: 'backup', label: 'Backup now', kind: 'shell', target: 'rig', destructive: false },
      { id: 'reboot', label: 'Reboot rig', kind: 'shell', target: 'rig', destructive: true },
    ],
    fleet: [
      { id: 'rig', online: true, app_version: '0.25.0', caps: ['ping', 'screen'] },
      { id: 'pixel', online: true, battery: 84, charging: false, app_version: '0.25.0', caps: ['ping', 'notify'] },
      { id: 'workstation', online: true, battery: 100, charging: true, app_version: '0.25.0', caps: ['ping', 'input'] },
      { id: 'huawei', online: false, battery: 41, app_version: '0.21.0', caps: ['ping'] },
    ],
    system: { uptime_s: 284512 + Math.floor(Date.now() / 1000) % 9999, mem_used_pct: Math.round((60 + Math.random() * 6) * 10) / 10, mem_total: 34359738368, disk_used_pct: 43.2, disk_free: 412000000000, load1: Math.round((0.35 + Math.random() * 0.4) * 100) / 100, history: { mem: fake.mem.slice(), load: fake.load.slice() } },
    pm2: { online: 11, total: 12, names: ['mastermind', 'caddy', 'hermes', 'n8n'] },
    docker: { running: 8, total: 9 },
    processes: { ts: Date.now(), total_cpu: Math.round((30 + Math.random() * 12) * 10) / 10, items: [
      { name: 'chrome', cpu: Math.round((16 + Math.random() * 8) * 10) / 10, mem_mb: 1240, count: 12 },
      { name: 'node', cpu: Math.round((7 + Math.random() * 5) * 10) / 10, mem_mb: 420, count: 4 },
      { name: 'hermes', cpu: Math.round((4 + Math.random() * 4) * 10) / 10, mem_mb: 310, count: 2 },
      { name: 'caddy', cpu: 1.2, mem_mb: 88, count: 1 },
      { name: 'postgres', cpu: 0.8, mem_mb: 210, count: 1 },
      { name: 'sshd', cpu: 0.3, mem_mb: 12, count: 3 },
    ], history: { cpu: fake.cpu.slice() } },
    media: [
      { device: 'pixel', app: 'Spotify', title: 'Midnight City', artist: 'M83', playing: true },
      { device: 'workstation', app: 'YouTube', title: 'Lofi beats to build to', artist: '—', playing: false },
    ],
    clip: { id: 41, text: 'ssh rig "pm2 logs mastermind --lines 200"', from: 'workstation', ts: Date.now() - 120000, has_image: false, pinned: true },
    notifications: [
      { app: 'Signal', title: 'Maya', text: 'are you up?', ts: Date.now() - 60000, from: 'pixel' },
      { app: 'GitHub', title: 'kranium-pamp/mastermind', text: 'PR #42 merged into main', ts: Date.now() - 400000, from: 'workstation' },
      { app: 'Home Assistant', title: 'Front door', text: 'Unlocked at 21:04', ts: Date.now() - 900000, from: 'hub' },
      { app: 'Calendar', title: 'Standup', text: 'In 15 minutes', ts: Date.now() - 1500000, from: 'pixel' },
    ],
  };
  const data = {};
  for (const w of db.widgets) {
    if (w.type === 'connection') data[w.id] = { online: true, device: 'pixel', app_version: '0.25.0', hub: 'mind.kranium.me' };
    else if (w.type === 'clock') data[w.id] = null;
    else data[w.id] = base[w.type] ?? null;
  }
  return { ts: Date.now(), data };
}

// --------------------------------------------------------------- yaml emit --
function widgetYaml(w) {
  const out = { id: w.id, type: w.type, title: w.title };
  if (w.config?.icon) out.icon = w.config.icon;
  if (w.config?.color) out.color = w.config.color;
  out.size = { w: w.w, h: w.h };
  const rest = { ...w.config }; delete rest.icon; delete rest.color;
  out.config = rest;
  return out;
}
function dashboardYaml() {
  const doc = {
    theme: db.theme,
    pages: [...db.pages].sort((a, b) => a.position - b.position || a.id - b.id).map(p => ({
      name: p.name, icon: p.icon || '',
      widgets: db.widgets.filter(w => w.page === p.id).sort((a, b) => a.position - b.position || a.id.localeCompare(b.id)).map(widgetYaml),
    })),
  };
  if (db.custom.length) {
    doc.themes = {};
    for (const t of db.custom) doc.themes[t.id] = { name: t.name, ...t.tokens };
  }
  return yaml.dump(doc, { lineWidth: 120, noRefs: true, quotingType: '"', forceQuotes: false });
}

// -------------------------------------------------------------- yaml apply --
function applyDashboardYaml(src) {
  let doc;
  try { doc = yaml.load(src); } catch (e) { return { error: `invalid YAML: ${e.message.split('\n')[0]}` }; }
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return { error: 'document must be a mapping' };
  const newCustom = new Map(db.custom.map(t => [t.id, t]));
  if (doc.themes !== undefined) {
    if (!doc.themes || typeof doc.themes !== 'object' || Array.isArray(doc.themes)) return { error: 'themes must be a mapping', path: 'themes' };
    for (const [slug, t] of Object.entries(doc.themes)) {
      const id = slugify(slug);
      if (!t || typeof t !== 'object') return { error: 'theme must be a mapping', path: `themes.${slug}` };
      const name = typeof t.name === 'string' && t.name.trim() ? t.name.trim() : id;
      const tokens = {}; for (const k of [...TOKEN_COLORS, 'cardTint', 'blur', 'radius', 'glass', 'shadow']) tokens[k] = t[k];
      const err = tokensError(tokens);
      if (err) return { error: err, path: `themes.${slug}` };
      newCustom.set(id, { id, name, tokens });
    }
  }
  let theme = db.theme;
  if (doc.theme !== undefined) {
    if (typeof doc.theme !== 'string') return { error: 'theme must be a string', path: 'theme' };
    const okBuiltin = BUILTIN_THEMES.some(t => t.id === doc.theme);
    const okCustom = doc.theme.startsWith('custom:') && newCustom.has(doc.theme.slice(7));
    if (!okBuiltin && !okCustom) return { error: `unknown theme: ${doc.theme}`, path: 'theme' };
    theme = doc.theme;
  }
  if (!Array.isArray(doc.pages) || !doc.pages.length) return { error: 'pages must be a non-empty list', path: 'pages' };

  // validate everything before touching db
  const pagesIn = [];
  const claimed = new Set();
  let nextPageId = Math.max(-1, ...db.pages.map(p => p.id)) + 1;
  const usedPageIds = new Set();
  for (let pi = 0; pi < doc.pages.length; pi++) {
    const p = doc.pages[pi];
    if (!p || typeof p !== 'object') return { error: 'page must be a mapping', path: `pages[${pi}]` };
    const name = typeof p.name === 'string' ? p.name.trim() : '';
    if (!name || name.length > 40) return { error: 'page name must be 1..40 chars', path: `pages[${pi}].name` };
    const icon = p.icon === undefined ? '' : String(p.icon).trim();
    if ([...icon].length > 8) return { error: 'page icon must be a short glyph', path: `pages[${pi}].icon` };
    const existing = db.pages.find(x => x.name === name && !usedPageIds.has(x.id));
    const id = existing ? existing.id : nextPageId++;
    usedPageIds.add(id);
    const list = p.widgets === undefined ? [] : p.widgets;
    if (!Array.isArray(list)) return { error: 'widgets must be a list', path: `pages[${pi}].widgets` };
    const widgetsIn = [];
    for (let wi = 0; wi < list.length; wi++) {
      const wp = `pages[${pi}].widgets[${wi}]`;
      const raw = list[wi];
      if (!raw || typeof raw !== 'object') return { error: 'widget must be a mapping', path: wp };
      const def = TYPE_MAP.get(raw.type);
      if (!def) return { error: `unknown widget type: ${String(raw.type)}`, path: `${wp}.type` };
      const title = raw.title === undefined ? def.name : String(raw.title).trim();
      if (!title || title.length > 80) return { error: 'widget title must be 1..80 chars', path: `${wp}.title` };
      let w, h;
      if (raw.size && typeof raw.size === 'object') { w = raw.size.w; h = raw.size.h; }
      else { const s = SIZE_TO_WH[raw.size || def.size] || SIZE_TO_WH.md; w = s.w; h = s.h; }
      const err = whError({ w, h });
      if (err) return { error: err, path: `${wp}.size` };
      const cfg = { ...(raw.config && typeof raw.config === 'object' && !Array.isArray(raw.config) ? raw.config : {}) };
      if (raw.icon !== undefined) cfg.icon = String(raw.icon).trim();
      if (raw.color !== undefined) cfg.color = String(raw.color);
      const cErr = configError(cfg);
      if (cErr) return { error: cErr, path: `${wp}.config` };
      const icon = cfg.icon || '';
      let row = raw.id ? db.widgets.find(x => x.id === raw.id && !claimed.has(x.id)) : null;
      if (!row) row = db.widgets.find(x => x.page === id && x.type === raw.type && x.title === title && !claimed.has(x.id));
      if (row) claimed.add(row.id);
      widgetsIn.push({ row, raw, id: row?.id || null, type: raw.type, title, w, h, cfg });
    }
    pagesIn.push({ id, name, icon, list: widgetsIn });
  }
  // apply
  const created = [];
  for (const p of pagesIn) {
    const ex = db.pages.find(x => x.id === p.id);
    if (ex) { ex.name = p.name; ex.icon = p.icon; } else db.pages.push({ id: p.id, name: p.name, icon: p.icon, position: db.pages.length });
  }
  db.pages = db.pages.filter(p => pagesIn.some(x => x.id === p.id));
  db.pages.forEach((p, i) => { p.position = i; });
  let posByPage = new Map();
  for (const p of pagesIn) {
    p.list.forEach((w, idx) => {
      if (w.row) { Object.assign(w.row, { page: p.id, position: idx, w: w.w, h: w.h, title: w.title, config: w.cfg }); }
      else {
        let id = w.id || (w.raw.id ? String(w.raw.id) : slugify(w.title) || w.type);
        let n = 2; while (db.widgets.some(x => x.id === id)) id = `${slugify(w.raw.id || w.title || w.type)}-${n++}`;
        const row = { id, type: w.type, title: w.title, page: p.id, position: idx, w: w.w, h: w.h, config: w.cfg };
        db.widgets.push(row); created.push(row);
      }
    });
  }
  db.widgets = db.widgets.filter(w => claimed.has(w.id) || created.includes(w));
  db.theme = theme; db.custom = [...newCustom.values()];
  return { ok: true, theme: db.theme, pages: db.pages.map(p => ({ ...p })), widgets: db.widgets.map(widgetJson) };
}

// --------------------------------------------------------------- http server --
function readBody(req) {
  return new Promise((resolve, reject) => {
    let b = '';
    req.on('data', c => { b += c; if (b.length > 2_000_000) { reject(new Error('too large')); req.destroy(); } });
    req.on('end', () => resolve(b));
    req.on('error', reject);
  });
}
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.map': 'application/json' };

function serveStatic(req, res, pathname) {
  let rel = pathname.replace(/^\/studio\/?/, '');
  if (rel === '' || rel === 'index.html') rel = 'index.html';
  if (rel === 'vendor/js-yaml.min.js') {
    // Dev mock: the real hub serves node_modules/js-yaml/dist/js-yaml.min.js;
    // this copy is the same library (unminified) vendored for offline dev.
    const f = path.join(HERE, 'vendor', 'js-yaml.cjs');
    res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8' }); res.end(fs.readFileSync(f)); return;
  }
  if (rel.startsWith('dev/')) { text(res, 404, 'not found'); return; }
  const file = path.resolve(STUDIO, rel);
  if (!file.startsWith(STUDIO + path.sep) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { text(res, 404, 'not found'); return; }
  res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' });
  res.end(fs.readFileSync(file));
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  const p = url.pathname;
  try {
    if (req.method === 'GET' && (p === '/studio' || p === '/studio/' || p.startsWith('/studio/')) && p !== '/studio/session') {
      if (p === '/studio') { res.writeHead(302, { location: '/studio/' }); return res.end(); }
      return serveStatic(req, res, p);
    }
    if (p === '/health') return json(res, 200, { ok: true, mock: true });

    // --- auth: every API call carries x-studio-token (except session create) ---
    if (p === '/studio/session' && req.method === 'POST') {
      return json(res, 200, { token: 'devtoken', url: 'http://127.0.0.1:' + PORT + '/studio/#t=devtoken', expires_at: new Date(Date.now() + 2 * 3600e3).toISOString() });
    }
    const tok = req.headers['x-studio-token'];
    if (!tok || tok === 'bad') return json(res, 403, { error: 'bad_studio_token' });
    const body = req.method === 'GET' || req.method === 'HEAD' ? '' : await readBody(req);
    const jbody = () => { try { return JSON.parse(body || '{}'); } catch { return null; } };

    if (p === '/studio/session' && req.method === 'GET') return json(res, 200, { device: 'mock', can_enroll: true, expires_at: new Date(Date.now() + 2 * 3600e3).toISOString() });
    if (p === '/widgets' && req.method === 'GET') return json(res, 200, { types: TYPES, widgets: db.widgets.map(widgetJson) });
    if (p === '/widgets/data' && req.method === 'GET') return json(res, 200, fakeData());
    if (p === '/pages' && req.method === 'GET') return json(res, 200, { pages: [...db.pages].sort((a, b) => a.position - b.position) });
    if (p === '/themes' && req.method === 'GET') return json(res, 200, { builtins: BUILTIN_THEMES.map(themeJson), custom: db.custom.map(themeJson) });
    if (p === '/settings/theme' && req.method === 'GET') return json(res, 200, { theme: db.theme });
    if (p === '/templates' && req.method === 'GET') return json(res, 200, { templates: TEMPLATES });
    if (p === '/dashboard.yaml' && req.method === 'GET') return text(res, 200, dashboardYaml(), 'text/yaml; charset=utf-8');

    if (p === '/settings/theme' && req.method === 'PUT') {
      const b = jbody() || {};
      const ok = BUILTIN_THEMES.some(t => t.id === b.theme) || (typeof b.theme === 'string' && b.theme.startsWith('custom:') && db.custom.some(t => t.id === b.theme.slice(7)));
      if (!ok) return json(res, 404, { error: 'unknown_theme' });
      db.theme = b.theme; return json(res, 200, { ok: true, theme: db.theme });
    }

    if (p === '/themes' && req.method === 'POST') {
      const b = jbody() || {};
      const name = typeof b.name === 'string' ? b.name.trim() : '';
      if (!name || name.length > 40) return json(res, 400, { error: 'name must be 1..40 chars' });
      const err = tokensError(b.tokens); if (err) return json(res, 400, { error: err });
      let id = slugify(name), n = 2; while (db.custom.some(t => t.id === id) || BUILTIN_THEMES.some(t => t.id === id)) id = `${slugify(name)}-${n++}`;
      const t = { id, name, tokens: b.tokens }; db.custom.push(t);
      return json(res, 201, themeJson(t));
    }
    let m;
    if ((m = p.match(/^\/themes\/([^/]+)$/))) {
      const id = decodeURIComponent(m[1]);
      const t = db.custom.find(x => x.id === id);
      if (req.method === 'DELETE') {
        if (!t) return json(res, 404, { error: 'unknown_theme' });
        db.custom = db.custom.filter(x => x.id !== id);
        if (db.theme === 'custom:' + id) db.theme = 'phonebox';
        return json(res, 200, { ok: true, id, theme: db.theme });
      }
      if (req.method === 'PATCH') {
        if (!t) return json(res, 404, { error: 'unknown_theme' });
        const b = jbody() || {};
        if (b.name !== undefined) { if (typeof b.name !== 'string' || !b.name.trim()) return json(res, 400, { error: 'bad name' }); t.name = b.name.trim().slice(0, 40); }
        if (b.tokens !== undefined) { const err = tokensError(b.tokens); if (err) return json(res, 400, { error: err }); t.tokens = b.tokens; }
        return json(res, 200, themeJson(t));
      }
    }

    if (p === '/dashboard.yaml' && req.method === 'PUT') {
      const r = applyDashboardYaml(body);
      return json(res, r.ok ? 200 : 400, r);
    }

    if (p === '/widgets' && req.method === 'POST') {
      const b = jbody() || {}; const def = TYPE_MAP.get(b.type);
      if (!def) return json(res, 400, { error: `unknown widget type: ${String(b.type)}` });
      const title = b.title === undefined ? def.name : String(b.title).trim();
      if (!title || title.length > 80) return json(res, 400, { error: 'bad title' });
      const wh = normWh(b, def, null); const werr = whError(wh); if (werr) return json(res, 400, { error: werr });
      const cfg = b.config === undefined ? { ...def.default_config } : b.config;
      const cerr = configError(cfg); if (cerr) return json(res, 400, { error: cerr });
      const page = b.page === undefined ? 0 : b.page;
      if (!db.pages.some(x => x.id === page)) return json(res, 400, { error: 'page must be an existing page id' });
      let id = slugify(title) || b.type, n = 2; while (db.widgets.some(w => w.id === id)) id = `${slugify(title) || b.type}-${n++}`;
      const pos = Math.max(-1, ...db.widgets.filter(w => w.page === page).map(w => w.position)) + 1;
      const row = { id, type: b.type, title, page, position: pos, w: wh.w, h: wh.h, config: cfg };
      db.widgets.push(row);
      return json(res, 201, { ok: true, widget: widgetJson(row) });
    }
    if ((m = p.match(/^\/widgets\/([^/]+)$/))) {
      const id = decodeURIComponent(m[1]); const row = db.widgets.find(w => w.id === id);
      if (req.method === 'DELETE') { if (!row) return json(res, 404, { error: 'unknown widget' }); db.widgets = db.widgets.filter(w => w.id !== id); return json(res, 200, { ok: true, id }); }
      if (req.method === 'PATCH') {
        if (!row) return json(res, 404, { error: 'unknown widget' });
        const b = jbody() || {};
        if (b.title !== undefined) { const t = String(b.title).trim(); if (!t || t.length > 80) return json(res, 400, { error: 'bad title' }); row.title = t; }
        if (b.config !== undefined) { const err = configError(b.config); if (err) return json(res, 400, { error: err }); row.config = b.config; }
        if (b.w !== undefined || b.h !== undefined) { const wh = normWh(b, null, row); const werr = whError(wh); if (werr) return json(res, 400, { error: werr }); row.w = wh.w; row.h = wh.h; }
        if (b.page !== undefined) { if (!db.pages.some(x => x.id === b.page)) return json(res, 400, { error: 'bad page' }); row.page = b.page; }
        if (b.position !== undefined) row.position = b.position;
        return json(res, 200, { ok: true, widget: widgetJson(row) });
      }
    }

    if (p === '/widgets/layout' && req.method === 'POST') {
      const b = jbody() || {};
      const pagesIn = Array.isArray(b.pages) ? b.pages : [];
      const widgetsIn = Array.isArray(b.widgets) ? b.widgets : [];
      for (const pg of pagesIn) {
        if (!pg || typeof pg !== 'object') return json(res, 400, { error: 'page must be an object' });
        if (pg.id !== undefined && (!Number.isInteger(pg.id) || pg.id < 0 || pg.id > 9999)) return json(res, 400, { error: 'page id must be an integer' });
        const nm = typeof pg.name === 'string' ? pg.name.trim() : '';
        if (!nm || nm.length > 40) return json(res, 400, { error: 'page name must be 1..40 chars' });
        if (pg.icon !== undefined && [...String(pg.icon).trim()].length > 8) return json(res, 400, { error: 'page icon must be a short glyph' });
      }
      for (const w of widgetsIn) {
        if (!w || typeof w !== 'object' || typeof w.id !== 'string' || !w.id) return json(res, 400, { error: 'widget id must be a non-empty string' });
        const row = db.widgets.find(x => x.id === w.id);
        if (!row) return json(res, 404, { error: `unknown widget id: ${w.id}` });
        const wh = normWh(w, null, row); const werr = whError(wh); if (werr) return json(res, 400, { error: werr });
        if (w.config !== undefined) { const err = configError(w.config); if (err) return json(res, 400, { error: err }); }
        if (w.page !== undefined && !db.pages.some(x => x.id === w.page) && !pagesIn.some(x => x.id === w.page)) return json(res, 400, { error: 'page must be an existing page id' });
        w._wh = wh;
      }
      // apply pages
      for (let i = 0; i < pagesIn.length; i++) {
        const pg = pagesIn[i]; const ex = pg.id !== undefined ? db.pages.find(x => x.id === pg.id) : null;
        if (ex) { ex.name = pg.name.trim(); ex.icon = pg.icon !== undefined ? String(pg.icon).trim() : ex.icon; ex.position = Number.isInteger(pg.position) ? pg.position : ex.position; }
        else { const id = pg.id !== undefined ? pg.id : Math.max(-1, ...db.pages.map(x => x.id)) + 1; db.pages.push({ id, name: pg.name.trim(), icon: String(pg.icon ?? '').trim(), position: Number.isInteger(pg.position) ? pg.position : i }); }
      }
      for (const w of widgetsIn) {
        const row = db.widgets.find(x => x.id === w.id);
        if (w.page !== undefined) row.page = w.page;
        if (Number.isInteger(w.position)) row.position = w.position;
        if (w.config !== undefined) row.config = w.config;
        row.w = w._wh.w; row.h = w._wh.h;
      }
      return json(res, 200, { ok: true, pages: [...db.pages].sort((a, b) => a.position - b.position).map(x => ({ ...x })), widgets: db.widgets.map(widgetJson) });
    }

    if ((m = p.match(/^\/templates\/([^/]+)\/apply$/)) && req.method === 'POST') {
      const tpl = TEMPLATES.find(t => t.id === m[1]);
      if (!tpl) return json(res, 404, { error: 'unknown template' });
      const b = jbody() || {}; const mode = b.mode === undefined ? 'replace' : b.mode;
      if (!['replace', 'append'].includes(mode)) return json(res, 400, { error: "mode must be 'replace' or 'append'" });
      if (mode === 'replace') { db.widgets = []; db.pages = []; }
      const createdPages = [];
      const maxPageId = Math.max(-1, ...db.pages.map(x => x.id));
      tpl.pages.forEach((pg, i) => { const p = { id: maxPageId + 1 + i, name: pg.name, icon: pg.icon || '', position: db.pages.length }; db.pages.push(p); createdPages.push(p); });
      const createdWidgets = [];
      for (const w of tpl.widgets) {
        const def = TYPE_MAP.get(w.type); const title = w.title || def.name;
        let id = slugify(title) || w.type, n = 2; while (db.widgets.some(x => x.id === id)) id = `${slugify(title) || w.type}-${n++}`;
        const wh = { w: w.w ?? SIZE_TO_WH[w.size || def.size].w, h: w.h ?? SIZE_TO_WH[w.size || def.size].h };
        const pageId = createdPages[w.page || 0]?.id ?? createdPages[0].id;
        const pos = Math.max(-1, ...db.widgets.filter(x => x.page === pageId).map(x => x.position)) + 1;
        const row = { id, type: w.type, title, page: pageId, position: pos, w: wh.w, h: wh.h, config: w.config || {} };
        db.widgets.push(row); createdWidgets.push(widgetJson(row));
      }
      return json(res, 200, { ok: true, mode, template: tpl.id, pages: createdPages, widgets: createdWidgets });
    }

    return json(res, 404, { error: `no route: ${req.method} ${p}` });
  } catch (e) {
    console.error('[mock] error', e);
    return json(res, 500, { error: String(e?.message || e) });
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`[mock] Mastermind Studio dev hub → http://127.0.0.1:${PORT}/studio/#t=devtoken`);
});
