#!/usr/bin/env node
// Task 3.11 (v0.24.0) — live test for GET /app/latest (hub-mediated self-update).
// Covers: no device auth → 403 (missing proxy secret / unknown CN); rig → 200
// with the release shape {version, tag, apk_url, size, published_at, notes,
// fetched_at}; matches the LIVE GitHub latest tag + app-release.apk asset URL;
// cache data/app/latest.json written with mode 0600; within-TTL request is
// served from cache (same fetched_at, no GitHub call); stale fallback: an
// invalid repo override + an old cache → 200 stale:true; invalid repo + no
// cache → 502 without crashing; the token never appears in a response.
//
// Self-cleaning: snapshots data/app/latest.json and data/app/repo, restores
// both (or removes them if they did not exist). No WS, no device rows touched.
import { readFileSync, writeFileSync, existsSync, statSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const BASE = process.env.HUB_HTTP || 'http://127.0.0.1:7020';
const env = readFileSync(join(ROOT, '.env'), 'utf8');
const SECRET = (/^MIND_PROXY_SECRET=(.*)$/m.exec(env) || [])[1]?.trim();
if (!SECRET) { console.log(JSON.stringify({ ok: false, error: 'MIND_PROXY_SECRET missing from .env' })); process.exit(1); }

const CACHE = join(ROOT, 'data', 'app', 'latest.json');
const REPO_OVERRIDE = join(ROOT, 'data', 'app', 'repo');
const TOKEN_PATH = join(process.env.HOME || '/home/leo', 'homelab', 'rn-kranium-app', '.secrets', 'gh-token');
const TOKEN = existsSync(TOKEN_PATH) ? readFileSync(TOKEN_PATH, 'utf8').trim() : '';

const results = [];
let failed = 0;
function check(name, cond, detail) {
  results.push({ name, ok: !!cond, ...(detail ? { detail } : {}) });
  if (!cond) failed++;
  console.log(JSON.stringify({ check: name, ok: !!cond, ...(detail ? { detail } : {}) }));
}

async function get(path, { device = null, proxy = true } = {}) {
  const headers = {};
  if (proxy) headers['x-mind-proxy'] = SECRET;
  if (device) headers['x-client-cn'] = `CN=${device}`;
  const res = await fetch(BASE + path, { headers });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: res.status, json, text };
}

async function githubLatest() {
  const headers = { Accept: 'application/vnd.github+json', 'User-Agent': 'mastermind-test' };
  if (TOKEN) headers.Authorization = `Bearer ${TOKEN}`;
  const r = await fetch('https://api.github.com/repos/kranium-pamp/mastermind/releases/latest', { headers });
  if (!r.ok) return null;
  const j = await r.json();
  const asset = (j.assets || []).find(a => a.name === 'app-release.apk');
  return { tag: j.tag_name, url: asset?.browser_download_url || null, size: asset?.size ?? null };
}

const hadCache = existsSync(CACHE);
const cacheSnap = hadCache ? readFileSync(CACHE, 'utf8') : null;
const hadRepo = existsSync(REPO_OVERRIDE);
const repoSpan = hadRepo ? readFileSync(REPO_OVERRIDE, 'utf8') : null;

function restore() {
  try {
    if (hadCache) writeFileSync(CACHE, cacheSnap); else rmSync(CACHE, { force: true });
    if (hadRepo) writeFileSync(REPO_OVERRIDE, repoSpan); else rmSync(REPO_OVERRIDE, { force: true });
  } catch (e) { console.log(JSON.stringify({ restore_error: e.message })); }
}

async function main() {
  // --- auth ---------------------------------------------------------------
  const noAuth = await get('/app/latest', { proxy: false });
  check('no auth → 403', noAuth.status === 403, { status: noAuth.status });
  const wrongSecret = await get('/app/latest', { proxy: false, device: 'rig' });
  check('no proxy secret → 403', wrongSecret.status === 403, { status: wrongSecret.status });
  const unknownCn = await get('/app/latest', { device: 'nobody-xyz' });
  check('unknown CN → 403', unknownCn.status === 403, { status: unknownCn.status });

  // --- happy path ---------------------------------------------------------
  const ok = await get('/app/latest', { device: 'rig' });
  check('rig → 200', ok.status === 200, { status: ok.status });
  const j = ok.json || {};
  check('shape: version+tag+apk_url+size+published_at+notes+fetched_at',
    typeof j.version === 'string' && j.version.length > 0 &&
    typeof j.tag === 'string' && j.tag === 'v' + j.version &&
    typeof j.apk_url === 'string' && /\/app-release\.apk$/.test(j.apk_url) &&
    typeof j.size === 'number' && j.size > 0 &&
    typeof j.published_at === 'string' && typeof j.fetched_at === 'string' &&
    typeof j.notes === 'string',
    { version: j.version, tag: j.tag, size: j.size });
  check('notes ≤ 500 chars', (j.notes || '').length <= 500, { len: (j.notes || '').length });
  if (TOKEN) {
    const gh = await githubLatest();
    check('matches live GitHub latest tag', !!gh && gh.tag === j.tag, { gh: gh?.tag, hub: j.tag });
    check('matches live GitHub asset URL + size',
      !!gh && gh.url === j.apk_url && gh.size === j.size,
      { ghUrl: gh?.url, hubUrl: j.apk_url, ghSize: gh?.size, hubSize: j.size });
  } else {
    console.log(JSON.stringify({ note: 'no PAT — skipped GitHub comparison' }));
  }
  check('token never in response', !TOKEN || !ok.text.includes(TOKEN));

  // --- cache --------------------------------------------------------------
  check('cache file exists', existsSync(CACHE));
  const st = existsSync(CACHE) ? statSync(CACHE) : null;
  check('cache chmod 600', !!st && (st.mode & 0o777) === 0o600, { mode: st ? (st.mode & 0o777).toString(8) : null });
  let cacheJson = null;
  try { cacheJson = JSON.parse(readFileSync(CACHE, 'utf8')); } catch { /* ignore */ }
  check('cache matches response', !!cacheJson && cacheJson.version === j.version && cacheJson.apk_url === j.apk_url);

  // within TTL → served from cache, fetched_at unchanged (no GitHub call)
  const again = await get('/app/latest', { device: 'rig' });
  check('cached within 5 min (same fetched_at, no stale)',
    again.status === 200 && again.json?.fetched_at === j.fetched_at && !again.json?.stale,
    { a: j.fetched_at, b: again.json?.fetched_at });

  // --- stale fallback: invalid repo override + old cache -------------------
  mkdirSync(dirname(CACHE), { recursive: true });
  writeFileSync(REPO_OVERRIDE, 'kranium-pamp/no-such-repo-xyz\n');
  const staleCache = { ...cacheJson, version: '9.9.9', tag: 'v9.9.9', fetched_at: '2020-01-01T00:00:00.000Z' };
  writeFileSync(CACHE, JSON.stringify(staleCache), { mode: 0o600 });
  const stale = await get('/app/latest', { device: 'rig' });
  check('invalid repo + stale cache → 200 stale:true',
    stale.status === 200 && stale.json?.stale === true && stale.json?.version === '9.9.9',
    { status: stale.status, body: stale.json });

  // --- total failure: invalid repo + no cache → 502, hub stays up ----------
  rmSync(CACHE, { force: true });
  const bad = await get('/app/latest', { device: 'rig' });
  check('invalid repo + no cache → 502', bad.status === 502, { status: bad.status, body: bad.json });
  const health = await get('/health', { proxy: false });
  check('hub still healthy after 502', health.status === 200 && health.json?.ok === true);
  const noCacheWritten = !existsSync(CACHE);
  check('failed fetch writes no cache', noCacheWritten);

  // --- restore + fresh fetch ----------------------------------------------
  rmSync(REPO_OVERRIDE, { force: true });
  if (hadRepo) writeFileSync(REPO_OVERRIDE, repoSpan);
  const fresh = await get('/app/latest', { device: 'rig' });
  check('after restore → 200 fresh (not stale)',
    fresh.status === 200 && fresh.json?.version === j.version && !fresh.json?.stale,
    { version: fresh.json?.version, stale: fresh.json?.stale });
}

try {
  await main();
} catch (e) {
  check('test crashed', false, { error: String(e) });
} finally {
  restore();
}
const out = { ok: failed === 0, checks: results.length, failed };
console.log(JSON.stringify(out));
process.exit(failed === 0 ? 0 : 1);
