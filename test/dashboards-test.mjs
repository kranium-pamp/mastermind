#!/usr/bin/env node
// Task 3.9 (v0.22.0) — live test for multi-page dashboards, themes, templates
// and sparkline history. Covers: GET/POST/PATCH/DELETE /pages (last-page
// guard, delete reassigns widgets), GET/PUT /settings/theme + validation,
// GET /templates + apply replace/append, /widgets/data history arrays,
// config.color + config.icon validation, can_enroll gating (huawei 403),
// unauth 403.
//
// Self-cleaning: snapshots pages/widgets/theme at start and restores the exact
// live layout at the end (pages by id/name/icon, widgets re-created in order
// with the same type/title/size/config/page/enabled, theme put back).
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
const sleep = ms => new Promise(r => setTimeout(r, ms));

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
  type: w.type, title: w.title, size: w.size, page: w.page, enabled: w.enabled,
  config: w.config || {},
});
const snapshotLayout = async () => {
  const [p, w, t] = await Promise.all([
    rest('rig', 'GET', '/pages'), rest('rig', 'GET', '/widgets'), rest('rig', 'GET', '/settings/theme'),
  ]);
  return {
    pages: p.json?.pages || [],
    widgets: w.json?.widgets || [],
    theme: t.json?.theme || 'phonebox',
  };
};

async function restoreLayout(snap) {
  // 1) pages: delete extras, then fix names/icons, re-create missing ids in order.
  const cur = (await rest('rig', 'GET', '/pages')).json?.pages || [];
  const wantIds = snap.pages.map(p => p.id);
  for (const p of cur) {
    if (!wantIds.includes(p.id)) await rest('rig', 'DELETE', `/pages/${p.id}`);
  }
  const have = (await rest('rig', 'GET', '/pages')).json?.pages || [];
  for (const want of snap.pages) {
    if (have.some(p => p.id === want.id)) {
      await rest('rig', 'PATCH', `/pages/${want.id}`, { name: want.name, icon: want.icon || '' });
    } else {
      await rest('rig', 'POST', '/pages', { name: want.name, icon: want.icon || '' });
    }
  }
  // 2) widgets: re-create the snapshot in order on their pages. Create with a
  // title that slugs to the original id so the ids stay stable (leo's layout
  // uses type-based ids like 'clip'), then PATCH the real title/size/config.
  const slug = s => String(s || '').toLowerCase()
    .normalize('NFKD').replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '').slice(0, 32).replace(/-+$/g, '');
  const curW = (await rest('rig', 'GET', '/widgets')).json?.widgets || [];
  for (const w of curW) await rest('rig', 'DELETE', `/widgets/${w.id}`);
  const newIds = [];
  for (const w of snap.widgets) {
    const titleForCreate = slug(w.id) === w.id ? w.id : w.title;
    const r = await rest('rig', 'POST', '/widgets', {
      type: w.type, title: titleForCreate, size: w.size, page: w.page, config: w.config || {},
    });
    const id = r.json?.widget?.id;
    if (!id) continue;
    newIds.push(id);
    await rest('rig', 'PATCH', `/widgets/${id}`, {
      title: w.title, size: w.size, config: w.config || {}, enabled: w.enabled,
    });
  }
  if (newIds.length) await rest('rig', 'POST', '/widgets/reorder', { order: newIds });
  // 3) theme back to the snapshot value.
  await rest('rig', 'PUT', '/settings/theme', { theme: snap.theme });
}

async function main() {
  const snap = await snapshotLayout();
  check('snapshot: page 0 Home exists', snap.pages.some(p => p.id === 0), { pages: snap.pages });

  // --- 1) pages: reads + write gating ------------------------------------
  const pagesHuawei = await rest('huawei', 'GET', '/pages');
  check('GET /pages any-device (huawei) 200 {pages}', pagesHuawei.status === 200 &&
    Array.isArray(pagesHuawei.json?.pages), { status: pagesHuawei.status });
  const pagesNoAuth = await rest('rig', 'GET', '/pages', undefined, { noAuth: true });
  check('GET /pages unauth 403', pagesNoAuth.status === 403, { status: pagesNoAuth.status });
  const fPost = await rest('huawei', 'POST', '/pages', { name: 'x' });
  check('POST /pages non-enroller 403', fPost.status === 403, { status: fPost.status });
  const fPatch = await rest('huawei', 'PATCH', '/pages/0', { name: 'x' });
  check('PATCH /pages/:id non-enroller 403', fPatch.status === 403, { status: fPatch.status });
  const fDel = await rest('huawei', 'DELETE', '/pages/0');
  check('DELETE /pages/:id non-enroller 403', fDel.status === 403, { status: fDel.status });
  const fTheme = await rest('huawei', 'PUT', '/settings/theme', { theme: 'amoled' });
  check('PUT /settings/theme non-enroller 403', fTheme.status === 403, { status: fTheme.status });
  const fTpl = await rest('huawei', 'POST', '/templates/control/apply', { mode: 'append' });
  check('POST /templates/:id/apply non-enroller 403', fTpl.status === 403, { status: fTpl.status });

  // --- 2) pages: CRUD + validation ----------------------------------------
  const badName = await rest('rig', 'POST', '/pages', { name: '   ' });
  check('POST /pages empty name 400', badName.status === 400, { status: badName.status });
  const badIcon = await rest('rig', 'POST', '/pages', { name: 'Test', icon: 'toolongicon' });
  check('POST /pages long icon 400', badIcon.status === 400, { status: badIcon.status });
  const created = await rest('rig', 'POST', '/pages', { name: 'Test Page', icon: '★' });
  const pageId = created.json?.page?.id;
  check('POST /pages 201 {ok,page}', created.status === 201 && created.json?.ok === true &&
    Number.isInteger(pageId) && created.json?.page?.name === 'Test Page' &&
    created.json?.page?.icon === '★', { status: created.status, page: created.json?.page });
  const listed = await rest('rig', 'GET', '/pages');
  check('new page appears in GET /pages', (listed.json?.pages || []).some(p => p.id === pageId));
  const renamed = await rest('rig', 'PATCH', `/pages/${pageId}`, { name: 'Test Renamed' });
  check('PATCH /pages/:id renames', renamed.status === 200 &&
    renamed.json?.page?.name === 'Test Renamed' && renamed.json?.page?.icon === '★',
    { status: renamed.status, page: renamed.json?.page });
  const badPatchName = await rest('rig', 'PATCH', `/pages/${pageId}`, { name: '' });
  check('PATCH /pages/:id empty name 400', badPatchName.status === 400, { status: badPatchName.status });
  const patchUnknown = await rest('rig', 'PATCH', '/pages/9999', { name: 'x' });
  check('PATCH unknown page 404', patchUnknown.status === 404, { status: patchUnknown.status });
  const delUnknown = await rest('rig', 'DELETE', '/pages/9999');
  check('DELETE unknown page 404', delUnknown.status === 404, { status: delUnknown.status });

  // widget on the new page + delete reassigns it to page 0
  const onPage = await rest('rig', 'POST', '/widgets', { type: 'clock', title: 'Page clock', page: pageId });
  const wOnPage = onPage.json?.widget;
  check('POST /widgets on new page 201', onPage.status === 201 && wOnPage?.page === pageId,
    { status: onPage.status, widget: wOnPage });
  const badPage = await rest('rig', 'POST', '/widgets', { type: 'clock', page: 9999 });
  check('POST /widgets unknown page 400', badPage.status === 400, { status: badPage.status });
  const delPage = await rest('rig', 'DELETE', `/pages/${pageId}`);
  check('DELETE /pages/:id 200', delPage.status === 200 && delPage.json?.ok === true,
    { status: delPage.status, moved_to: delPage.json?.moved_to });
  const afterDel = await rest('rig', 'GET', '/widgets');
  const moved = (afterDel.json?.widgets || []).find(w => w.id === wOnPage?.id);
  check('deleted page widgets move to page 0', moved?.page === 0, { movedPage: moved?.page });
  if (wOnPage?.id) await rest('rig', 'DELETE', `/widgets/${wOnPage.id}`);

  // last-page guard: template replace leaves exactly one page → delete 409
  const tplReplace0 = await rest('rig', 'POST', '/templates/control/apply', { mode: 'replace' });
  const onlyPage = (await rest('rig', 'GET', '/pages')).json?.pages || [];
  const delLast = await rest('rig', 'DELETE', `/pages/${onlyPage[0]?.id}`);
  check('DELETE last page 409', tplReplace0.status === 200 && onlyPage.length === 1 &&
    delLast.status === 409, { status: delLast.status, error: delLast.json?.error });

  // --- 3) theme -----------------------------------------------------------
  const themeGet = await rest('rig', 'GET', '/settings/theme');
  check('GET /settings/theme {theme}', themeGet.status === 200 &&
    ['phonebox', 'amoled', 'neumorphism', 'depth'].includes(themeGet.json?.theme),
    { theme: themeGet.json?.theme });
  const badTheme = await rest('rig', 'PUT', '/settings/theme', { theme: 'neon' });
  check('PUT /settings/theme invalid 400', badTheme.status === 400, { status: badTheme.status });
  const missingTheme = await rest('rig', 'PUT', '/settings/theme', {});
  check('PUT /settings/theme missing 400', missingTheme.status === 400, { status: missingTheme.status });
  for (const id of ['amoled', 'neumorphism', 'depth', 'phonebox']) {
    const put = await rest('rig', 'PUT', '/settings/theme', { theme: id });
    const got = await rest('rig', 'GET', '/settings/theme');
    check(`PUT /settings/theme '${id}' persists`, put.status === 200 &&
      put.json?.theme === id && got.json?.theme === id, { status: put.status });
  }
  await rest('rig', 'PUT', '/settings/theme', { theme: snap.theme });

  // --- 4) templates -------------------------------------------------------
  const tpls = await rest('rig', 'GET', '/templates');
  const list = tpls.json?.templates || [];
  check('GET /templates: 4 templates system/media/control/homelab', tpls.status === 200 &&
    ['system', 'media', 'control', 'homelab'].every(id => list.some(t => t.id === id)) && list.length === 4,
    { ids: list.map(t => t.id) });
  check('template shape: id/name/description/pages/widgets', list.length > 0 &&
    list.every(t => typeof t.name === 'string' && t.name.length > 0 &&
      typeof t.description === 'string' && Array.isArray(t.pages) && t.pages.length > 0 &&
      Array.isArray(t.widgets) && t.widgets.length > 0 &&
      t.widgets.every(w => typeof w.type === 'string' && typeof w.title === 'string' &&
        typeof w.page === 'number' && typeof w.size === 'string' &&
        w.config && typeof w.config === 'object')),
    { templates: list.map(t => ({ id: t.id, pages: t.pages, widgets: t.widgets.map(w => w.type) })) });
  const tplUnknown = await rest('rig', 'POST', '/templates/nope/apply', { mode: 'replace' });
  check('apply unknown template 404', tplUnknown.status === 404, { status: tplUnknown.status });
  const tplBadMode = await rest('rig', 'POST', '/templates/control/apply', { mode: 'merge' });
  check('apply bad mode 400', tplBadMode.status === 400, { status: tplBadMode.status });

  const rep = await rest('rig', 'POST', '/templates/control/apply', { mode: 'replace' });
  const repPages = rep.json?.pages || [];
  const repWidgets = rep.json?.widgets || [];
  check('apply replace: pages+widgets replaced', rep.status === 200 &&
    repPages.length === 1 && repPages[0].name === 'Fleet' &&
    repWidgets.length === 3 &&
    ['actions', 'fleet', 'processes'].every(t => repWidgets.some(w => w.type === t)) &&
    repWidgets.every(w => w.page === repPages[0].id),
    { status: rep.status, pages: repPages, types: repWidgets.map(w => w.type) });
  const afterRep = await rest('rig', 'GET', '/widgets');
  check('replace cleared previous widgets', (afterRep.json?.widgets || []).length === 3 &&
    repWidgets.every(w => (afterRep.json?.widgets || []).some(x => x.id === w.id)),
    { count: afterRep.json?.widgets?.length });

  const app = await rest('rig', 'POST', '/templates/media/apply', { mode: 'append' });
  const appPages = app.json?.pages || [];
  const appWidgets = app.json?.widgets || [];
  check('apply append: page added after existing', app.status === 200 &&
    appPages.length === 1 && appPages[0].id > repPages[0].id &&
    appWidgets.length === 4 &&
    ['media', 'clip', 'notifications', 'clock'].every(t => appWidgets.some(w => w.type === t)) &&
    appWidgets.every(w => w.page === appPages[0].id),
    { status: app.status, pages: appPages, types: appWidgets.map(w => w.type) });
  const afterApp = await rest('rig', 'GET', '/widgets');
  check('append keeps existing widgets + adds new', (afterApp.json?.widgets || []).length === 7 &&
    (afterApp.json?.widgets || []).some(w => w.page === repPages[0].id) &&
    (afterApp.json?.widgets || []).some(w => w.page === appPages[0].id),
    { count: afterApp.json?.widgets?.length });
  const appPagesGet = await rest('rig', 'GET', '/pages');
  check('append: two pages ordered', (appPagesGet.json?.pages || []).length === 2 &&
    appPagesGet.json.pages[0].id === repPages[0].id,
    { pages: appPagesGet.json?.pages });

  const rep2 = await rest('rig', 'POST', '/templates/system/apply', { mode: 'replace' });
  check('apply replace system: 1 page, 5 widgets', rep2.status === 200 &&
    (rep2.json?.pages || []).length === 1 &&
    (rep2.json?.pages || [])[0].name === 'System' &&
    (rep2.json?.widgets || []).length === 5 &&
    ['processes', 'system', 'pm2', 'docker', 'clock'].every(t =>
      (rep2.json?.widgets || []).some(w => w.type === t)),
    { pages: rep2.json?.pages, types: (rep2.json?.widgets || []).map(w => w.type) });

  // --- 5) history ring buffers on /widgets/data ---------------------------
  const sysW = (rep2.json?.widgets || []).find(w => w.type === 'system');
  const procW = (rep2.json?.widgets || []).find(w => w.type === 'processes');
  // give the 5s sampler a beat so at least one sample exists
  await sleep(6_000);
  const dataRes = await rest('rig', 'GET', '/widgets/data');
  const d = dataRes.json?.data || {};
  const sys = d[sysW?.id];
  const proc = d[procW?.id];
  const nums = a => Array.isArray(a) && a.length > 0 && a.length <= 30 &&
    a.every(v => typeof v === 'number' && Number.isFinite(v));
  check('system history: mem + load numeric arrays (≤30, non-empty)',
    sys?.history && nums(sys.history.mem) && nums(sys.history.load) &&
    sys.history.mem.length === sys.history.load.length,
    { len: sys?.history?.mem?.length, mem: sys?.history?.mem?.slice(-3),
      load: sys?.history?.load?.slice(-3) });
  check('processes history: cpu numeric array (≤30, non-empty)',
    proc?.history && nums(proc.history.cpu),
    { len: proc?.history?.cpu?.length, cpu: proc?.history?.cpu?.slice(-3) });
  check('history values match live metrics', sys && Math.abs(sys.history.mem[sys.history.mem.length - 1] - sys.mem_used_pct) < 30 &&
    proc && typeof proc.total_cpu === 'number',
    { lastMem: sys?.history?.mem?.slice(-1)[0], liveMem: sys?.mem_used_pct });

  // --- 6) config.color + config.icon validation ---------------------------
  const w0 = (rep2.json?.widgets || [])[0];
  const okColor = await rest('rig', 'PATCH', `/widgets/${w0.id}`, {
    config: { ...(w0.config || {}), color: '#12abEF', icon: '★' },
  });
  check('PATCH config.color/icon valid 200', okColor.status === 200 &&
    okColor.json?.widget?.config?.color === '#12abEF' &&
    okColor.json?.widget?.config?.icon === '★', { status: okColor.status, config: okColor.json?.widget?.config });
  for (const bad of ['red', '#12345', '#GGGGGG', '#1234567', 42]) {
    const r = await rest('rig', 'PATCH', `/widgets/${w0.id}`, { config: { color: bad } });
    check(`PATCH config.color '${bad}' 400`, r.status === 400, { status: r.status, error: r.json?.error });
  }
  const badIcon2 = await rest('rig', 'PATCH', `/widgets/${w0.id}`, { config: { icon: '' } });
  check('PATCH config.icon empty 400', badIcon2.status === 400, { status: badIcon2.status });
  const badIcon3 = await rest('rig', 'PATCH', `/widgets/${w0.id}`, { config: { icon: 'waytoolongglyph' } });
  check('PATCH config.icon too long 400', badIcon3.status === 400, { status: badIcon3.status });
  const badColorPost = await rest('rig', 'POST', '/widgets', { type: 'clock', config: { color: 'nope' } });
  check('POST /widgets bad config.color 400', badColorPost.status === 400, { status: badColorPost.status });

  // --- 7) cleanup: restore the live layout exactly ------------------------
  await restoreLayout(snap);
  const after = await snapshotLayout();
  const samePages = after.pages.length === snap.pages.length &&
    snap.pages.every(s => {
      const f = after.pages.find(p => p.id === s.id);
      return f && f.name === s.name && (f.icon || '') === (s.icon || '');
    });
  const sameWidgets = after.widgets.length === snap.widgets.length &&
    snap.widgets.every((s, i) => {
      const f = after.widgets[i];
      return f && f.id === s.id && JSON.stringify(normWidget(f)) === JSON.stringify(normWidget(s));
    });
  check('cleanup: pages restored (ids/names/icons)', samePages,
    { before: snap.pages, after: after.pages });
  check('cleanup: widgets restored (order/type/title/size/page/config/enabled)', sameWidgets,
    { before: snap.widgets.map(normWidget), after: after.widgets.map(normWidget) });
  check('cleanup: theme restored', after.theme === snap.theme, { theme: after.theme });
}

main().then(() => {
  console.log(JSON.stringify({ ok: failed === 0, checks: results.length, failed }));
  process.exit(failed === 0 ? 0 : 1);
}).catch(async e => {
  console.log(JSON.stringify({ ok: false, error: e.message }));
  process.exit(1);
});
