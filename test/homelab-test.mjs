#!/usr/bin/env node
// Task 3.14 (v0.27.0) — live test for the HOMELAB widget + status tile.
// Covers: registry (homelab wide, status md); /widgets/data homelab shape
// (machine numerics, docker/pm2 totals, pihole nullable, services booleans+ms,
// backups ages, problems array, status enum); status provider shape; the
// data/homelab-services.json override (unreachable URL → up:false + listed in
// problems, after the 20 s cache expires); template `homelab` in /templates.
//
// Self-cleaning: temp widgets created for the run are deleted, leo's live
// layout is never edited, and any pre-existing override file is restored.
// Alert transitions live in hub memory with no REST surface — documented as
// untested here (the debounce keeps this test's override from pinging phones).
import { readFileSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const BASE = process.env.HUB_HTTP || 'http://127.0.0.1:7020';
const env = readFileSync(join(ROOT, '.env'), 'utf8');
const SECRET = (/^MIND_PROXY_SECRET=(.*)$/m.exec(env) || [])[1]?.trim();
if (!SECRET) { console.log(JSON.stringify({ ok: false, error: 'MIND_PROXY_SECRET missing from .env' })); process.exit(1); }

const OVERRIDE = join(ROOT, 'data', 'homelab-services.json');
const results = [];
let failed = 0;
function check(name, cond, detail) {
  results.push({ name, ok: !!cond, ...(detail ? { detail } : {}) });
  if (!cond) failed++;
  console.log(JSON.stringify({ check: name, ok: !!cond, ...(detail ? { detail } : {}) }));
}

async function rest(device, method, path, body) {
  const headers = { ...(body !== undefined ? { 'content-type': 'application/json' } : {}) };
  headers['x-mind-proxy'] = SECRET;
  headers['x-client-cn'] = `CN=${device}`;
  const res = await fetch(BASE + path, {
    method, headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  let json = null;
  try { json = await res.json(); } catch { /* empty */ }
  return { status: res.status, json };
}

const sleep = ms => new Promise(r => setTimeout(r, ms));
const isNum = v => typeof v === 'number' && Number.isFinite(v);
const isInt = v => Number.isInteger(v);

async function main() {
  const before = await rest('rig', 'GET', '/widgets');
  const snap = before.json?.widgets || [];
  const snapIds = snap.map(w => w.id);
  const types = before.json?.types || [];

  // --- 1) registry --------------------------------------------------------
  const hlDef = types.find(t => t.type === 'homelab');
  const stDef = types.find(t => t.type === 'status');
  check('registry: homelab (wide) + status (md) present',
    !!hlDef && !!stDef && hlDef.size === 'wide' && stDef.size === 'md' &&
    hlDef.name === 'Homelab' && stDef.name === 'Status' &&
    typeof hlDef.description === 'string' && hlDef.description.length > 0 &&
    typeof hlDef.requires === 'string' && hlDef.requires.length > 0 &&
    typeof stDef.requires === 'string' && stDef.requires.length > 0,
    { homelab: hlDef && { size: hlDef.size, requires: hlDef.requires },
      status: stDef && { size: stDef.size, requires: stDef.requires } });

  // --- 2) ensure widgets exist (temp rows, deleted in cleanup) -------------
  const created = [];
  for (const t of ['homelab', 'status']) {
    if (snap.some(w => w.type === t)) continue;
    const r = await rest('rig', 'POST', '/widgets', { type: t, title: `mm-homelab-${t}` });
    if (r.status === 201 && r.json?.widget?.id) created.push(r.json.widget.id);
  }
  const full = (await rest('rig', 'GET', '/widgets')).json?.widgets || [];
  const hId = full.find(w => w.type === 'homelab')?.id;
  const sId = full.find(w => w.type === 'status')?.id;
  check('homelab + status widgets available for the payload check', !!hId && !!sId,
    { hId, sId, created });

  // --- 3) payload shapes ---------------------------------------------------
  const dataRes = await rest('rig', 'GET', '/widgets/data');
  const d = dataRes.json?.data || {};
  const h = d[hId];
  const st = d[sId];
  check('GET /widgets/data 200 with homelab + status payloads',
    dataRes.status === 200 && h && typeof h === 'object' && st && typeof st === 'object',
    { status: dataRes.status });

  const m = h?.machine || {};
  check('machine: hostname string + numeric telemetry',
    typeof m.hostname === 'string' && m.hostname.length > 0 &&
    (m.temp_c === null || isNum(m.temp_c)) &&
    (m.cpu_pct === null || (isNum(m.cpu_pct) && m.cpu_pct >= 0 && m.cpu_pct <= 100)) &&
    isNum(m.mem_used_pct) && isNum(m.disk_used_pct) &&
    isInt(m.uptime_s) && m.uptime_s > 0,
    { hostname: m.hostname, temp_c: m.temp_c, cpu_pct: m.cpu_pct,
      mem: m.mem_used_pct, disk: m.disk_used_pct, uptime_s: m.uptime_s });

  check('docker: running ≤ total, stopped names ≤ 5',
    h?.docker && isInt(h.docker.running) && isInt(h.docker.total) &&
    h.docker.total > 0 && h.docker.running <= h.docker.total &&
    Array.isArray(h.docker.stopped) && h.docker.stopped.length <= 5 &&
    h.docker.stopped.every(n => typeof n === 'string'),
    { docker: h?.docker });

  check('pm2: online ≤ total, stopped names ≤ 5',
    h?.pm2 && isInt(h.pm2.online) && isInt(h.pm2.total) &&
    h.pm2.total > 0 && h.pm2.online <= h.pm2.total &&
    Array.isArray(h.pm2.stopped) && h.pm2.stopped.length <= 5 &&
    h.pm2.stopped.every(n => typeof n === 'string'),
    { pm2: h?.pm2 });

  check('pihole: {blocked_pct, blocking} or null',
    h?.pihole === null ||
    (h?.pihole && isNum(h.pihole.blocked_pct) && h.pihole.blocked_pct >= 0 &&
      h.pihole.blocked_pct <= 100 && typeof h.pihole.blocking === 'boolean'),
    { pihole: h?.pihole });

  const svc = h?.services || [];
  check('services: non-empty, name/url/up/ms per entry',
    Array.isArray(svc) && svc.length > 0 &&
    svc.every(s => typeof s.name === 'string' && s.name.length > 0 &&
      typeof s.url === 'string' && /^https?:\/\//.test(s.url) &&
      typeof s.up === 'boolean' && isNum(s.ms) && s.ms >= 0),
    { count: svc.length, up: svc.filter(s => s.up).length,
      down: svc.filter(s => !s.up).map(s => s.name) });

  const bks = h?.backups || [];
  check('backups: entries with name + age_h (number or null)',
    Array.isArray(bks) && bks.length > 0 &&
    bks.every(b => typeof b.name === 'string' &&
      (b.age_h === null || isNum(b.age_h))),
    { backups: bks });

  check('problems: string array; status enum ok|warn|bad',
    Array.isArray(h?.problems) && h.problems.every(p => typeof p === 'string') &&
    ['ok', 'warn', 'bad'].includes(h?.status),
    { problems: h?.problems, status: h?.status });

  check('status provider shape matches the homelab summary',
    st && typeof st.hostname === 'string' && st.hostname.length > 0 &&
    ['ok', 'warn', 'bad'].includes(st.status) &&
    isInt(st.problems_count) && st.problems_count === (h?.problems || []).length &&
    st.status === h?.status &&
    (st.temp_c === null || isNum(st.temp_c)) &&
    isNum(st.cpu_pct) && isNum(st.mem_used_pct) && isNum(st.disk_used_pct) &&
    st.mem_used_pct === m.mem_used_pct && st.disk_used_pct === m.disk_used_pct,
    { status: st });

  // --- 4) override file: unreachable URL → up:false + in problems ----------
  const hadOverride = existsSync(OVERRIDE);
  const prevOverride = hadOverride ? readFileSync(OVERRIDE, 'utf8') : null;
  let overrideWritten = false;
  try {
    // Warm the 20 s cache with the default list, then drop the override.
    await rest('rig', 'GET', '/widgets/data');
    writeFileSync(OVERRIDE, JSON.stringify([
      { name: 'ok-svc', url: 'http://127.0.0.1:7020/health' },
      { name: 'dead-svc', url: 'http://127.0.0.1:9/' },
    ], null, 2));
    overrideWritten = true;

    const immediate = (await rest('rig', 'GET', '/widgets/data')).json?.data?.[hId];
    check('override: cached payload still served right after the file lands (20 s TTL)',
      !(immediate?.services || []).some(s => s.name === 'dead-svc'),
      { services: (immediate?.services || []).map(s => s.name) });

    let hit = null;
    const t0 = Date.now();
    while (Date.now() - t0 < 26_000) {
      await sleep(500);
      const cur = (await rest('rig', 'GET', '/widgets/data')).json?.data?.[hId];
      if ((cur?.services || []).some(s => s.name === 'dead-svc')) { hit = cur; break; }
    }
    check('override: unreachable URL appears after the cache expires', !!hit,
      { waited_ms: Date.now() - t0 });
    const dead = (hit?.services || []).find(s => s.name === 'dead-svc');
    const ok = (hit?.services || []).find(s => s.name === 'ok-svc');
    check('override: dead-svc up:false, ok-svc up:true',
      dead && dead.up === false && isNum(dead.ms) && ok && ok.up === true,
      { dead, ok });
    check('override: dead-svc listed in problems, status bad',
      (hit?.problems || []).includes('dead-svc down') && hit?.status === 'bad',
      { problems: hit?.problems, status: hit?.status });
    const stAfter = (await rest('rig', 'GET', '/widgets/data')).json?.data?.[sId];
    check('override: status tile reflects bad + problems_count',
      stAfter?.status === 'bad' && stAfter?.problems_count === (hit?.problems || []).length,
      { status: stAfter });
  } finally {
    if (overrideWritten) {
      if (hadOverride) writeFileSync(OVERRIDE, prevOverride);
      else rmSync(OVERRIDE, { force: true });
    }
  }

  // --- 5) template ---------------------------------------------------------
  const tpls = await rest('rig', 'GET', '/templates');
  const list = tpls.json?.templates || [];
  const tpl = list.find(t => t.id === 'homelab');
  check('GET /templates includes homelab (page Homelab: 4x2 + 2x1)',
    tpls.status === 200 && !!tpl &&
    Array.isArray(tpl.pages) && tpl.pages.length === 1 && tpl.pages[0] === 'Homelab' &&
    Array.isArray(tpl.widgets) && tpl.widgets.length === 2 &&
    tpl.widgets[0].type === 'homelab' && tpl.widgets[0].w === 4 && tpl.widgets[0].h === 2 &&
    tpl.widgets[1].type === 'status' && tpl.widgets[1].w === 2 && tpl.widgets[1].h === 1 &&
    tpl.widgets.every(w => w.config && typeof w.config === 'object' && Object.keys(w.config).length === 0),
    { template: tpl });

  // --- 6) cleanup ----------------------------------------------------------
  for (const id of created) await rest('rig', 'DELETE', `/widgets/${id}`);
  const after = (await rest('rig', 'GET', '/widgets')).json?.widgets || [];
  check('cleanup: temp widgets gone, live layout untouched',
    after.length === snap.length &&
    after.map(w => w.id).join(',') === snapIds.join(',') &&
    created.every(id => !after.some(w => w.id === id)),
    { before: snapIds, after: after.map(w => w.id) });
  check('cleanup: override file restored',
    existsSync(OVERRIDE) === hadOverride &&
    (!hadOverride || readFileSync(OVERRIDE, 'utf8') === prevOverride));

  await sleep(100);
}

main().then(() => {
  console.log(JSON.stringify({ ok: failed === 0, checks: results.length, failed }));
  process.exit(failed === 0 ? 0 : 1);
}).catch(async e => {
  console.log(JSON.stringify({ ok: false, error: e.message }));
  try { rmSync(OVERRIDE, { force: true }); } catch { /* */ }
  try {
    const cur = await rest('rig', 'GET', '/widgets');
    for (const w of cur.json?.widgets || []) {
      if (w.id?.startsWith('mm-homelab-')) await rest('rig', 'DELETE', `/widgets/${w.id}`);
    }
  } catch { /* */ }
  process.exit(1);
});
