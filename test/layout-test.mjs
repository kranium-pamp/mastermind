#!/usr/bin/env node
// Task 3.10 (v0.23.0) — live test for POST /widgets/layout: the atomic save
// behind the on-device edit mode. Covers: can_enroll gate (huawei 403), unauth
// 403, page create + rename via layout (explicit id, no id), widget reorder +
// page move + size change in one request, invalid size 400, unknown widget id
// 404, unknown page 400, config validation 400, "widgets not listed are kept",
// and a full round-trip that restores the snapshot layout.
//
// Self-cleaning: snapshots pages + widgets at start, restores the exact live
// layout (pages by id/name/icon/position, widgets by id/page/position/size/
// config) via layout, deletes any page it created, and re-verifies.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const BASE = process.env.HUB_HTTP || 'http://127.0.0.1:7020';
const env = readFileSync(join(ROOT, '.env'), 'utf8');
const SECRET = (/^MIND_PROXY_SECRET=(.*)$/m.exec(env) || [])[1]?.trim();
if (!SECRET) { console.log(JSON.stringify({ ok: false, error: 'MIND_PROXY_SECRET missing from .env' })); process.exit(1); }

const results = [];
let failed = 0;
function check(name, cond, detail) {
  results.push({ name, ok: !!cond, ...(detail ? { detail } : {}) });
  if (!cond) failed++;
  console.log(JSON.stringify({ check: name, ok: !!cond, ...(detail ? { detail } : {}) }));
}

async function rest(device, method, path, body, { noAuth = false } = {}) {
  const headers = { ...(body !== undefined ? { 'content-type': 'application/json' } : {}) };
  if (!noAuth) {
    headers['x-mind-proxy'] = SECRET;
    headers['x-client-cn'] = `CN=${device}`;
  }
  const res = await fetch(BASE + path, {
    method, headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  let json = null;
  try { json = await res.json(); } catch { /* empty */ }
  return { status: res.status, json };
}

const normWidget = w => ({
  id: w.id, type: w.type, title: w.title, size: w.size, page: w.page,
  position: w.position, enabled: w.enabled, config: w.config || {},
});
const normPage = p => ({ id: p.id, name: p.name, icon: p.icon || '', position: p.position });

async function snapshot() {
  const [p, w] = await Promise.all([
    rest('rig', 'GET', '/pages'), rest('rig', 'GET', '/widgets'),
  ]);
  return {
    pages: (p.json?.pages || []).map(normPage).sort((a, b) => a.position - b.position || a.id - b.id),
    widgets: (w.json?.widgets || []).map(normWidget),
  };
}

async function main() {
  const snap = await snapshot();
  const testPageId = Math.max(-1, ...snap.pages.map(p => p.id)) + 1;
  const testPagePos = Math.max(-1, ...snap.pages.map(p => p.position)) + 1;
  let createdPage = false;

  const layout = (pages, widgets) => rest('rig', 'POST', '/widgets/layout', { pages, widgets });

  // --- 1) gating ----------------------------------------------------------
  const huawei = await rest('huawei', 'POST', '/widgets/layout', { pages: [], widgets: [] });
  check('POST /widgets/layout non-enroller 403', huawei.status === 403,
    { status: huawei.status, error: huawei.json?.error });
  const noAuth = await rest('rig', 'POST', '/widgets/layout', { pages: [], widgets: [] }, { noAuth: true });
  check('POST /widgets/layout unauth 403', noAuth.status === 403, { status: noAuth.status });

  // --- 2) validation ------------------------------------------------------
  const badSize = await rest('rig', 'POST', '/widgets/layout', {
    pages: [], widgets: [{ id: snap.widgets[0]?.id || 'nope', page: 0, position: 0, size: 'huge' }],
  });
  check('invalid size 400', badSize.status === 400, { status: badSize.status, error: badSize.json?.error });
  const badPage = await rest('rig', 'POST', '/widgets/layout', {
    pages: [], widgets: [{ id: snap.widgets[0]?.id || 'nope', page: 99999, position: 0, size: 'md' }],
  });
  check('unknown page 400', badPage.status === 400, { status: badPage.status, error: badPage.json?.error });
  const unknown = await rest('rig', 'POST', '/widgets/layout', {
    pages: [], widgets: [{ id: 'no-such-widget-xyz', page: 0, position: 0, size: 'md' }],
  });
  check('unknown widget id 404', unknown.status === 404,
    { status: unknown.status, error: unknown.json?.error });
  const badConfig = await rest('rig', 'POST', '/widgets/layout', {
    pages: [], widgets: [{ id: snap.widgets[0]?.id || 'nope', page: 0, position: 0, size: 'md', config: { color: 'red' } }],
  });
  check('invalid config 400', badConfig.status === 400,
    { status: badConfig.status, error: badConfig.json?.error });
  const badPages = await rest('rig', 'POST', '/widgets/layout', { pages: 'nope', widgets: [] });
  check('pages not an array 400', badPages.status === 400, { status: badPages.status });

  // --- 3) page create + rename via layout ---------------------------------
  const mk = await layout(
    [{ id: testPageId, name: 'Layout Test', icon: '⚗', position: testPagePos }],
    [],
  );
  createdPage = mk.status === 200 && (mk.json?.pages || []).some(p => p.id === testPageId);
  check('layout creates a page (explicit id)', createdPage &&
    mk.json?.pages?.find(p => p.id === testPageId)?.name === 'Layout Test' &&
    mk.json?.pages?.find(p => p.id === testPageId)?.icon === '⚗',
    { status: mk.status, page: mk.json?.pages?.find(p => p.id === testPageId) });
  const mkAuto = await layout([{ name: 'Auto Page', icon: '★', position: testPagePos + 1 }], []);
  const autoPage = (mkAuto.json?.pages || []).find(p => p.name === 'Auto Page');
  check('layout creates a page (auto id)', mkAuto.status === 200 && !!autoPage,
    { status: mkAuto.status, page: autoPage });
  if (autoPage) await rest('rig', 'DELETE', `/pages/${autoPage.id}`);
  const ren = await layout(
    [{ id: testPageId, name: 'Layout Renamed', icon: '⚗', position: testPagePos }],
    [],
  );
  check('layout renames an existing page', ren.status === 200 &&
    ren.json?.pages?.find(p => p.id === testPageId)?.name === 'Layout Renamed',
    { status: ren.status, page: ren.json?.pages?.find(p => p.id === testPageId) });

  // --- 4) atomic reorder + page move + size change ------------------------
  const [a, b] = snap.widgets;
  check('snapshot has at least 2 widgets', !!a && !!b,
    { count: snap.widgets.length });
  if (a && b) {
    const newSize = a.size === 'wide' ? 'sm' : 'wide';
    const newPos = 0;
    const movedPage = a.page === testPageId ? (snap.pages[0]?.id ?? 0) : testPageId;
    const r = await layout(
      [{ id: testPageId, name: 'Layout Renamed', icon: '⚗', position: testPagePos }],
      [
        { id: a.id, page: movedPage, position: newPos, size: newSize, config: a.config },
        { id: b.id, page: b.page, position: 0, size: b.size },
      ],
    );
    const gotA = (r.json?.widgets || []).find(w => w.id === a.id);
    const gotB = (r.json?.widgets || []).find(w => w.id === b.id);
    check('layout moves widget page + changes size in one call', r.status === 200 &&
      gotA?.page === movedPage && gotA?.size === newSize && gotA?.position === newPos,
      { status: r.status, got: gotA && normWidget(gotA), want: { page: movedPage, size: newSize, position: newPos } });
    check('layout reorders second widget (position 0)', r.status === 200 && gotB?.position === 0,
      { got: gotB && normWidget(gotB) });
    const afterGet = await rest('rig', 'GET', '/widgets');
    const liveA = (afterGet.json?.widgets || []).find(w => w.id === a.id);
    check('GET /widgets reflects the saved layout', liveA?.page === movedPage &&
      liveA?.size === newSize && liveA?.position === newPos,
      { live: liveA && normWidget(liveA) });
    // widgets not listed in the layout request are kept (no implicit delete)
    const total = (afterGet.json?.widgets || []).length;
    check('layout does not delete unlisted widgets', total === snap.widgets.length,
      { before: snap.widgets.length, after: total });
  }

  // --- 5) round-trip restore ----------------------------------------------
  const restore = await layout(snap.pages, snap.widgets.map(w => ({
    id: w.id, page: w.page, position: w.position, size: w.size, config: w.config,
  })));
  check('layout round-trip restores snapshot 200', restore.status === 200, { status: restore.status });
  if (createdPage) {
    const del = await rest('rig', 'DELETE', `/pages/${testPageId}`);
    check('test page deleted', del.status === 200, { status: del.status });
  }
  const back = await snapshot();
  const pagesSame = back.pages.length === snap.pages.length &&
    snap.pages.every(s => {
      const f = back.pages.find(p => p.id === s.id);
      return f && f.name === s.name && (f.icon || '') === (s.icon || '');
    });
  const widgetsSame = back.widgets.length === snap.widgets.length &&
    snap.widgets.every(s => {
      const f = back.widgets.find(w => w.id === s.id);
      return f && JSON.stringify(normWidget(f)) === JSON.stringify(normWidget(s));
    });
  check('restored pages match snapshot (ids/names/icons)', pagesSame,
    { before: snap.pages, after: back.pages });
  check('restored widgets match snapshot (ids/page/position/size/config)', widgetsSame,
    { before: snap.widgets.map(normWidget), after: back.widgets.map(normWidget) });
}

main().then(() => {
  console.log(JSON.stringify({ ok: failed === 0, checks: results.length, failed }));
  process.exit(failed === 0 ? 0 : 1);
}).catch(async e => {
  console.log(JSON.stringify({ ok: false, error: e.message }));
  process.exit(1);
});
